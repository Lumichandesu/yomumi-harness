//! Verify Node JUnit and Node test-runner events collected by one owned invocation.
use super::{bounded, count_value, detail, node, relative_file, request, wait_for_runner, Compared, ScopedReport};
use serde_json::{json, Value};
use std::{
    fmt::Write,
    io::Read,
    path::Path,
    process::{Command, Stdio},
    time::Duration,
};

const REPORTER: &str = r#"export default async function* (source) {
  for await (const { type, data } of source) {
    if (type === 'test:summary') {
      yield JSON.stringify({ file: data.file, success: data.success, counts: data.counts }) + '\n';
    }
  }
}"#;

fn reporter_arg() -> String {
    let mut arg = "--test-reporter=data:text/javascript,".to_owned();
    for byte in REPORTER.bytes() {
        write!(&mut arg, "%{byte:02X}").expect("write to string");
    }
    arg
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct RunSummary {
    pub(crate) tests: usize,
    pub(crate) passed: usize,
    pub(crate) failed: usize,
    pub(crate) skipped: usize,
    pub(crate) todo: usize,
    pub(crate) cancelled: usize,
    pub(crate) success: bool,
}

fn read_summaries(path: &Path, expected_file: &Path) -> Compared<RunSummary> {
    let file = std::fs::File::open(path).map_err(|_| "node_summary_unavailable")?;
    let mut text = String::new();
    file.take(16_385)
        .read_to_string(&mut text)
        .map_err(|_| "node_summary_invalid")?;
    if text.is_empty() || text.len() > 16_384 {
        return Err("node_summary_invalid");
    }
    parse_summaries(&text, expected_file)
}

fn parse_summaries(text: &str, expected_file: &Path) -> Compared<RunSummary> {
    let (mut scoped, mut aggregate) = (None, None);
    for line in text.lines() {
        let row: Value = serde_json::from_str(line).map_err(|_| "node_summary_invalid")?;
        let counts = row.get("counts").ok_or("node_summary_invalid")?;
        let n = |key| {
            counts.get(key).and_then(Value::as_u64)
                .and_then(|v| usize::try_from(v).ok())
                .filter(|&v| v <= 1_000_000)
                .ok_or("node_summary_invalid")
        };
        let s = RunSummary {
            tests: n("tests")?,
            passed: n("passed")?,
            failed: n("failed")?,
            skipped: n("skipped")?,
            todo: n("todo")?,
            cancelled: n("cancelled")?,
            success: row.get("success").and_then(Value::as_bool).ok_or("node_summary_invalid")?,
        };
        if s.tests != s.passed + s.failed + s.skipped + s.todo + s.cancelled {
            return Err("node_summary_invalid");
        }
        let target = match row.get("file") {
            None => &mut aggregate,
            Some(Value::String(path)) => {
                let file = Path::new(path);
                if !file.is_absolute() || file.canonicalize().ok().as_deref() != Some(expected_file) {
                    return Err("node_summary_file_mismatch");
                }
                &mut scoped
            }
            _ => return Err("node_summary_invalid"),
        };
        if target.replace(s).is_some() {
            return Err("node_summary_duplicate");
        }
    }
    let scoped = scoped.ok_or("node_per_file_summary_missing")?;
    if aggregate != Some(scoped) {
        return Err("node_summary_aggregate_mismatch");
    }
    Ok(scoped)
}

pub(crate) fn run(mut args: impl Iterator<Item = String>) -> Compared<(Value, i32)> {
    let (mut count, mut file, mut timeout) = (None, None, None);
    let mut with_detail = false;
    while let Some(flag) = args.next() {
        if flag == "--detail" && !with_detail {
            with_detail = true;
            continue;
        }
        let value = args.next().ok_or("invalid_arguments")?;
        match flag.as_str() {
            "--expect-file" if file.is_none() => {
                file = Some(relative_file(&value).ok_or("invalid_arguments")?);
            }
            "--expect-tests" if count.is_none() => {
                count = Some(count_value(&value).ok().filter(|&n| n > 0).ok_or("invalid_arguments")?);
            }
            "--timeout-seconds" if timeout.is_none() => {
                timeout = Some(count_value(&value).ok().filter(|n| (1..=3600).contains(n)).ok_or("invalid_arguments")?);
            }
            _ => return Err("invalid_arguments"),
        }
    }
    let (file, count) = (file.ok_or("invalid_arguments")?, count.ok_or("invalid_arguments")?);
    let root = std::env::current_dir().and_then(|p| p.canonicalize())
        .map_err(|_| "project_directory_unavailable")?;
    let expected = root.join(&file).canonicalize().map_err(|_| "expected_file_unavailable")?;
    if !expected.starts_with(&root) || !expected.is_file() {
        return Err("expected_file_unavailable");
    }
    let temp = ScopedReport::create().map_err(|_| "report_directory_unavailable")?;
    let report = temp.path();
    let summary = temp.0.join("node-summary.jsonl");
    let destination = |path: &Path| {
        let mut arg = std::ffi::OsString::from("--test-reporter-destination=");
        arg.push(path);
        arg
    };
    let secs = timeout.unwrap_or(300) as u64;
    let child = Command::new("node")
        .args(["--test", "--test-concurrency=1", "--test-reporter=junit"])
        .arg(destination(&report))
        .arg(reporter_arg())
        .arg(destination(&summary))
        .arg(format!("--test-timeout={}", secs * 1_000))
        .arg("--")
        .arg(format!("./{file}"))
        .current_dir(&root)
        .env_remove("NODE_OPTIONS")
        .env_remove("NODE_TEST_CONTEXT")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "node_start_failed")?;
    let exit = wait_for_runner(child, Duration::from_secs(secs + 2), ["node_timeout","node_stop_failed","node_wait_failed"])?
        .code().ok_or("node_exit_unavailable")?;
    let observed = read_summaries(&summary, &expected)?;
    let bytes = bounded(&report).map_err(|_| "node_report_unavailable")?;
    let req = request(6, false, Some(exit), std::slice::from_ref(&file), Some(count))
        .map_err(|_| "invalid_arguments")?;
    let (mut output, code) = node::compact_owned(&bytes, &file, &req, observed)?;
    output["evidenceSource"] = json!("same_node_invocation");
    if with_detail && code == 1 {
        let page = node::detail(&bytes, Some(&file), &detail::Options::default()).map_err(|()| "node_report_invalid")?;
        output["detail"] = detail::nested(page);
    }
    Ok((output, code))
}


#[cfg(test)]
mod tests {
    use super::*;

    fn row(path: Option<&Path>, tests: u64) -> Value {
        let mut value = json!({
            "success": true,
            "counts": {"tests": tests, "passed": tests, "failed": 0, "skipped": 0,
                       "todo": 0, "cancelled": 0}
        });
        if let Some(path) = path {
            value["file"] = json!(path);
        }
        value
    }

    #[test]
    fn same_run_requires_distinct_matching_file_and_aggregate() {
        let path = Path::new(file!()).canonicalize().unwrap();
        let other = Path::new("src/main.rs").canonicalize().unwrap();
        let file = row(Some(&path), 2);
        let process = row(None, 2);
        assert_eq!(parse_summaries(&format!("{file}\n{process}"), &path).unwrap().tests, 2);
        assert_eq!(parse_summaries(&process.to_string(), &path), Err("node_per_file_summary_missing"));
        assert_eq!(parse_summaries(&format!("{file}\n{file}\n{process}"), &path), Err("node_summary_duplicate"));
        assert_eq!(parse_summaries(&format!("{}\n{process}", row(Some(&other), 2)), &path), Err("node_summary_file_mismatch"));
        assert_eq!(parse_summaries(&format!("{file}\n{}", row(None, 3)), &path), Err("node_summary_aggregate_mismatch"));
    }
}

