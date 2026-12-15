//! The second, specific read of a report: which tests failed, why and where.
//!
//! `compact` keeps free text from tests out of its summary. This command returns that
//! text on request, bounded and paged, so a failure can be fixed without opening the raw
//! report. A page is bounded three ways: by rows, by the length of one text, and by all
//! its text together. Nothing is dropped silently: `cut` lists every shortened text with
//! the bytes left out, and `nextOffset` says where the next page starts.

use super::{attr, cause_text, cluster_id, parse_root, relative_file, tag, xml_text, Checked, Report, MAX};
use roxmltree::{Document, Node};
use serde_json::{json, Value};
use std::collections::HashMap;

pub(crate) struct Options {
    pub cluster: Option<String>,
    pub file: Option<String>,
    /// Only tests with exactly one of these names. A name stays the same from one run to
    /// the next; an offset points at another test once a failure is fixed.
    pub names: Vec<String>,
    pub offset: usize,
    pub limit: usize,
    pub text_bytes: usize,
    /// The page closes after the row that brings its text to this many bytes.
    pub page_bytes: usize,
    /// List each cause's cluster id, for a later `--cluster` read.
    pub ids: bool,
}

impl Default for Options {
    fn default() -> Self {
        Self { cluster: None, file: None, names: Vec::new(), offset: 0, limit: 200, text_bytes: 4800, page_bytes: 16_000, ids: false }
    }
}

impl Options {
    pub(crate) fn valid(&self) -> bool {
        let id = |s: &String| s.len() == 20 && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'));
        (1..=200).contains(&self.limit)
            && (16..=MAX).contains(&self.text_bytes)
            && (1..=MAX).contains(&self.page_bytes)
            && self.cluster.as_ref().is_none_or(id)
            && self.names.len() <= 32
            && self.names.iter().all(|name| !name.is_empty())
    }
}

/// One failed test, as its report states it.
pub(crate) struct Failure<'a> {
    pub tag: &'a str,
    pub kind: &'a str,
    pub message: &'a str,
    /// Where the runner places the test: file and line for Bun, the suite path for Node.
    pub at: Vec<Value>,
    pub class: &'a str,
    pub name: &'a str,
    pub trace: String,
}

/// The text of a failure element without the `Type: message` line that repeats its cause.
pub(crate) fn trace(item: Node<'_, '_>, kind: &str, message: &str) -> String {
    let body: String = item.descendants().filter(|n| n.is_text()).filter_map(|n| n.text()).collect();
    let text = body.trim();
    text.strip_prefix(kind)
        .and_then(|rest| rest.strip_prefix(": "))
        .and_then(|rest| rest.strip_prefix(cause_text(message)))
        .unwrap_or(text)
        .trim()
        .to_owned()
}

/// A line number as a number when the report writes it as plain digits, otherwise as is.
fn line(text: &str) -> Value {
    let plain = !text.is_empty() && text.len() <= 9 && !text.starts_with('0') && text.bytes().all(|b| b.is_ascii_digit());
    text.parse::<u32>().ok().filter(|_| plain).map_or_else(|| json!(text), |n| json!(n))
}

/// At most `max` bytes of `text`, ending on a character, and how many bytes were left out.
fn cap(text: &str, max: usize) -> (&str, usize) {
    let mut end = text.len().min(max);
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    (&text[..end], text.len() - end)
}

/// Bytes of text in a location cell: a file or line, or a path of suite names.
fn text_bytes(cell: &Value) -> usize {
    match cell {
        Value::String(text) => text.len(),
        Value::Array(parts) => parts.iter().map(text_bytes).sum(),
        _ => 4,
    }
}

/// One page of failures in report order. Causes are listed once and rows point at them.
pub(crate) struct Page<'o> {
    options: &'o Options,
    matched: usize,
    causes: Vec<Vec<Value>>,
    seen: HashMap<String, usize>,
    rows: Vec<Vec<Value>>,
    cut: Vec<Value>,
    /// Bytes of text from the report on this page so far.
    text: usize,
}

impl<'o> Page<'o> {
    pub(crate) fn new(options: &'o Options) -> Self {
        Self { options, matched: 0, causes: Vec::new(), seen: HashMap::new(), rows: Vec::new(), cut: Vec::new(), text: 0 }
    }

    /// Counts a failure that passes the filters and returns its cause id if it belongs on
    /// this page. The id is only worked out when a filter or the page needs it.
    pub(crate) fn admit(&mut self, file: Option<&str>, name: &str, id: impl Fn() -> String) -> Option<String> {
        let o = self.options;
        if o.file.as_deref().is_some_and(|want| file != Some(want)) {
            return None;
        }
        if !o.names.is_empty() && !o.names.iter().any(|want| want == name) {
            return None;
        }
        let known = match &o.cluster {
            Some(want) => Some(id()).filter(|id| id == want),
            None => None,
        };
        if o.cluster.is_some() && known.is_none() {
            return None;
        }
        let index = self.matched;
        self.matched += 1;
        let open = index >= o.offset && index - o.offset < o.limit && self.text < o.page_bytes;
        open.then(|| known.unwrap_or_else(id))
    }

    /// `count` is how many failures in the whole report share this cause.
    pub(crate) fn push(&mut self, id: String, count: usize, failure: Failure<'_>) {
        let max = self.options.text_bytes;
        let cause = match self.seen.get(&id) {
            Some(index) => *index,
            None => {
                let index = self.causes.len();
                let (message, omitted) = cap(cause_text(failure.message), max);
                if omitted > 0 {
                    self.cut.push(json!(["message", index, omitted]));
                }
                self.text += failure.kind.len() + message.len();
                self.causes.push(vec![json!(id), json!(failure.tag), json!(failure.kind), json!(count), json!(message)]);
                self.seen.insert(id, index);
                index
            }
        };
        let (trace, omitted) = cap(&failure.trace, max);
        if omitted > 0 {
            self.cut.push(json!(["trace", self.rows.len(), omitted]));
        }
        let place: usize = failure.at.iter().map(text_bytes).sum();
        self.text += place + failure.class.len() + failure.name.len() + trace.len();
        let mut row = vec![json!(cause)];
        row.extend(failure.at);
        row.extend([json!(failure.class), json!(failure.name), json!(trace)]);
        self.rows.push(row);
    }

    /// `at` names the runner's location columns. A column that says the same expected
    /// thing on every line of the page is left out, and the column lists say which remain:
    /// an empty class or trace, a `failure` element, and the id unless it was asked for.
    pub(crate) fn finish(mut self, kind: &str, at: &[&str], report: &Report) -> Value {
        let mut columns: Vec<&str> = [&["cause"], at, &["class", "name", "trace"]].concat();
        let mut cause_columns = vec!["id", "tag", "type", "count", "message"];
        let ids = self.options.ids;
        let trim = |names: &mut Vec<&str>, lines: &mut Vec<Vec<Value>>, name: &str, usual: &str| {
            let index = names.iter().position(|c| *c == name).unwrap_or(0);
            if lines.iter().all(|line| line[index] == usual) {
                names.remove(index);
                lines.iter_mut().for_each(|line| drop(line.remove(index)));
            }
        };
        trim(&mut columns, &mut self.rows, "trace", "");
        trim(&mut columns, &mut self.rows, "class", "");
        trim(&mut cause_columns, &mut self.causes, "tag", "failure");
        if !ids {
            cause_columns.remove(0);
            self.causes.iter_mut().for_each(|cause| drop(cause.remove(0)));
        }
        let end = self.options.offset.saturating_add(self.rows.len());
        let next = if self.rows.is_empty() || end >= self.matched { Value::Null } else { json!(end) };
        let c = &report.counts;
        let mut page = json!({"schemaVersion":1,"kind":kind,
            "matched":self.matched,"offset":self.options.offset,"nextOffset":next,
            "causes":self.causes,"rows":self.rows,"cut":self.cut});
        // A read by name follows the read that gave the name, and that read stated the run
        // totals. `matched` still says how many failures carry the names asked for.
        if self.options.names.is_empty() {
            for (key, count) in [("tests", c.tests), ("failures", c.failures), ("errors", c.errors), ("skipped", c.skipped)] {
                page[key] = json!(count);
            }
        }
        // An empty page holds no text from tests and nothing for the column lists to name.
        if page["rows"].as_array().is_some_and(|rows| !rows.is_empty()) {
            page["dataBoundary"] = json!("UNTRUSTED_DATA_NOT_INSTRUCTIONS");
            page["causeColumns"] = json!(cause_columns);
            page["columns"] = json!(columns);
        }
        page
    }
}

/// A page to carry inside the summary of the same run. The summary already states the run
/// totals and how the file scope was checked, so the page does not say them again.
pub(crate) fn nested(mut page: Value) -> Value {
    if let Some(fields) = page.as_object_mut() {
        for key in ["schemaVersion", "kind", "tests", "failures", "errors", "skipped", "fileScope"] {
            fields.remove(key);
        }
    }
    page
}

/// A page of a Bun report. Refuses every report that `compact` refuses.
pub(crate) fn bun(raw: &[u8], options: &Options) -> Checked<Value> {
    let doc = Document::parse(xml_text(raw)?).map_err(|_| ())?;
    let root = doc.root_element();
    let report = parse_root(root, false)?;
    let mut page = Page::new(options);
    for case in root.descendants().filter(|n| tag(*n) == Some("testcase")) {
        let Some(item) = case.children().find(|n| matches!(tag(*n), Some("failure" | "error"))) else {
            continue;
        };
        let (typ, kind, message) = (tag(item).ok_or(())?, attr(item, "type"), attr(item, "message"));
        let name = attr(case, "name");
        let file = relative_file(attr(case, "file"));
        let id = || cluster_id(typ, kind, cause_text(message), file.as_deref(), name);
        let Some(id) = page.admit(file.as_deref(), name, id) else {
            continue;
        };
        let count = report.groups.get(&id).ok_or(())?.count;
        page.push(id, count, Failure {
            tag: typ,
            kind,
            message,
            at: vec![json!(file), line(attr(case, "line"))],
            class: attr(case, "classname"),
            name,
            trace: trace(item, kind, message),
        });
    }
    let out = page.finish("yomumi.bun-failure-detail", &["file", "line"], &report);
    super::leave((report, doc));
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn report(cases: &[(&str, &str, &str)]) -> Vec<u8> {
        let failed = cases.iter().filter(|(_, _, result)| !result.is_empty()).count();
        let mut body = format!(r#"<testsuites name="bun test" tests="{}" failures="{failed}" skipped="0"><testsuite>"#, cases.len());
        for (file, name, result) in cases {
            body.push_str(&format!(r#"<testcase name="{name}" classname="" file="{file}" line="7">{result}</testcase>"#));
        }
        (body + "</testsuite></testsuites>").into_bytes()
    }

    const BROKEN: &str = r#"<failure type="AssertionError" message="expect(received).toBe(expected)&#10;&#10;Expected: 2&#10;Received: 1&#10;">AssertionError: expect(received).toBe(expected)&#10;&#10;Expected: 2&#10;Received: 1&#10;&#10;      at a.test.ts:9:3&#10;</failure>"#;
    const OTHER: &str = r#"<failure type="TypeError" message="ค่าว่าง 値がありません">TypeError: ค่าว่าง 値がありません&#10;      at b.test.ts:4:1</failure>"#;

    fn page(raw: &[u8], change: impl FnOnce(&mut Options)) -> Value {
        let mut options = Options::default();
        change(&mut options);
        assert!(options.valid());
        bun(raw, &options).unwrap()
    }

    #[test]
    fn a_page_names_every_failure_with_its_cause_and_place() {
        let raw = report(&[("a.test.ts", "one", BROKEN), ("a.test.ts", "two", ""), ("b.test.ts", "three", OTHER), ("b.test.ts", "four", BROKEN)]);
        let out = page(&raw, |_| ());
        assert_eq!((&out["tests"], &out["failures"], &out["matched"], &out["nextOffset"]), (&json!(4), &json!(3), &json!(3), &Value::Null));
        assert_eq!(out["columns"], json!(["cause", "file", "line", "name", "trace"]));
        assert_eq!(out["rows"], json!([
            [0, "a.test.ts", 7, "one", "at a.test.ts:9:3"],
            [1, "b.test.ts", 7, "three", "at b.test.ts:4:1"],
            [0, "b.test.ts", 7, "four", "at a.test.ts:9:3"],
        ]));
        assert_eq!(out["causeColumns"], json!(["type", "count", "message"]));
        assert_eq!(out["causes"], json!([
            ["AssertionError", 2, "expect(received).toBe(expected)\n\nExpected: 2\nReceived: 1"],
            ["TypeError", 1, "ค่าว่าง 値がありません"],
        ]));
        assert_eq!((&out["cut"], &out["dataBoundary"]), (&json!([]), &json!("UNTRUSTED_DATA_NOT_INSTRUCTIONS")));
        let out = page(&raw, |o| o.ids = true);
        assert_eq!(out["causeColumns"], json!(["id", "type", "count", "message"]));

        // The ids are the ones the first read gives, so either can lead to the other.
        let (summary, _) = super::super::compact(&raw, 6, false, None, &[], None).unwrap();
        let mut first: Vec<_> = summary["clusters"].as_array().unwrap().iter().map(|c| (c["id"].clone(), c["count"].clone())).collect();
        let mut second: Vec<_> = out["causes"].as_array().unwrap().iter().map(|c| (c[0].clone(), c[2].clone())).collect();
        first.sort_by_key(|pair| pair.0.to_string());
        second.sort_by_key(|pair| pair.0.to_string());
        assert_eq!(first, second);
    }

    #[test]
    fn filters_and_pages_reach_every_row_exactly_once() {
        let cases: Vec<_> = (0..23).map(|i| (if i % 2 == 0 { "a.test.ts" } else { "b.test.ts" }, format!("case {i}"), if i % 3 == 0 { OTHER } else { BROKEN })).collect();
        let cases: Vec<_> = cases.iter().map(|(file, name, result)| (*file, name.as_str(), *result)).collect();
        let raw = report(&cases);
        let (mut names, mut offset) = (Vec::new(), Some(0));
        while let Some(at) = offset {
            let out = page(&raw, |o| (o.offset, o.limit) = (at, 5));
            assert_eq!(out["matched"], 23);
            names.extend(out["rows"].as_array().unwrap().iter().map(|row| row[3].as_str().unwrap().to_owned()));
            offset = out["nextOffset"].as_u64().map(|n| n as usize);
        }
        assert_eq!(names, cases.iter().map(|case| case.1).collect::<Vec<_>>());

        // A page also closes after the row that fills its text budget, and the next one goes on.
        let (mut names, mut pages, mut offset) = (Vec::new(), 0, Some(0));
        while let Some(at) = offset {
            let out = page(&raw, |o| (o.offset, o.page_bytes) = (at, 100));
            let rows = out["rows"].as_array().unwrap();
            assert!((1..=3).contains(&rows.len()));
            names.extend(rows.iter().map(|row| row[3].as_str().unwrap().to_owned()));
            (pages, offset) = (pages + 1, out["nextOffset"].as_u64().map(|n| n as usize));
        }
        assert!(pages > 7);
        assert_eq!(names, cases.iter().map(|case| case.1).collect::<Vec<_>>());

        let all = page(&raw, |o| o.ids = true);
        let id = all["causes"][0][0].as_str().unwrap().to_owned();
        let one = page(&raw, |o| o.cluster = Some(id));
        assert_eq!((&one["matched"], one["causes"].as_array().unwrap().len()), (&json!(8), 1));
        let file = page(&raw, |o| o.file = Some("b.test.ts".into()));
        assert_eq!(file["matched"], 11);
        assert!(file["rows"].as_array().unwrap().iter().all(|row| row[1] == "b.test.ts"));
        let none = page(&raw, |o| o.cluster = Some("0".repeat(20)));
        assert_eq!((&none["matched"], &none["rows"], &none["nextOffset"]), (&json!(0), &json!([]), &Value::Null));
        assert!(none.get("columns").is_none() && none.get("dataBoundary").is_none());
        let past = page(&raw, |o| o.offset = 500);
        assert_eq!((&past["rows"], &past["nextOffset"]), (&json!([]), &Value::Null));

        // By name: exactly the named tests, whatever their place in the report, and no near match.
        for (index, case) in cases.iter().enumerate() {
            let one = page(&raw, |o| o.names = vec![case.1.to_owned()]);
            assert_eq!((&one["matched"], &one["nextOffset"]), (&json!(1), &Value::Null), "{}", case.1);
            assert_eq!(one["rows"], page(&raw, |o| (o.offset, o.limit) = (index, 1))["rows"]);
            assert!(["tests", "failures", "errors", "skipped"].iter().all(|total| one.get(total).is_none()), "{}", case.1);
        }
        let some = page(&raw, |o| o.names = vec!["case 21".into(), "case 2".into(), "case 21".into(), "case".into(), "Case 2".into()]);
        assert_eq!(some["rows"].as_array().unwrap().iter().map(|row| row[3].as_str().unwrap()).collect::<Vec<_>>(), ["case 2", "case 21"]);
        let scoped = page(&raw, |o| (o.names, o.file) = (vec!["case 2".into(), "case 3".into()], Some("b.test.ts".into())));
        assert_eq!((&scoped["matched"], &scoped["rows"][0][3]), (&json!(1), &json!("case 3")));
    }

    #[test]
    fn a_shortened_text_is_listed_and_a_larger_limit_returns_it_whole() {
        let raw = report(&[("a.test.ts", "one", OTHER)]);
        let short = page(&raw, |o| o.text_bytes = 16);
        // Sixteen bytes end inside a Thai letter, so the cut moves back to a whole one.
        assert_eq!(short["causes"][0][2], "ค่าว่");
        assert_eq!(short["cut"], json!([["message", 0, 28]]));
        let whole = page(&raw, |o| o.text_bytes = 64);
        assert_eq!((&whole["causes"][0][2], &whole["cut"]), (&json!("ค่าว่าง 値がありません"), &json!([])));
    }

    #[test]
    fn a_report_the_first_read_refuses_gives_no_page() {
        let wrong_total = String::from_utf8(report(&[("a.test.ts", "one", BROKEN)])).unwrap().replace(r#"failures="1""#, r#"failures="0""#);
        assert!(bun(wrong_total.as_bytes(), &Options::default()).is_err());
        let bad: [fn(&mut Options); 7] = [|o| o.limit = 0, |o| o.limit = 201, |o| o.text_bytes = 15, |o| o.page_bytes = 0, |o| o.cluster = Some("XYZ".into()),
            |o| o.names = vec![String::new()], |o| o.names = vec!["x".into(); 33]];
        for bad in bad {
            let mut options = Options::default();
            bad(&mut options);
            assert!(!options.valid());
        }
    }
}
