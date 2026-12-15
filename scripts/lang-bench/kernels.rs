//! The hot steps of `yomumi-evidence`, each alone, to compare with the same steps in C++
//! (`kernels.cpp`). Both print one JSON line per step; `check` must agree between them.
//!
//! Usage: cargo run --release --example lang-kernels -- REPORT [RUNS]

use roxmltree::Document;
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, hint::black_box, time::Instant};

fn time(step: &str, unit: &str, units: usize, runs: usize, mut run: impl FnMut() -> u64) {
    let mut ns = Vec::with_capacity(runs);
    let mut check = 0;
    for _ in 0..runs {
        let start = Instant::now();
        check = black_box(run());
        ns.push(start.elapsed().as_nanos());
    }
    ns.sort_unstable();
    let (min, median) = (ns[0], ns[runs / 2]);
    let per = |ns: u128| ns as f64 / units as f64;
    println!(
        "{{\"step\":\"{step}\",\"check\":{check},\"minNs\":{min},\"medianNs\":{median},\"unit\":\"{unit}\",\"minNsPerUnit\":{:.4},\"medianNsPerUnit\":{:.4}}}",
        per(min),
        per(median)
    );
}

/// Counts `<testcase ` tags and adds up the bytes of each one's `name` value, with plain
/// loops and no library search, so the two compilers get the same work.
fn scan(raw: &[u8]) -> u64 {
    const TAG: &[u8] = b"<testcase ";
    const NAME: &[u8] = b" name=\"";
    let (mut i, mut sum) = (0, 0u64);
    while i + TAG.len() <= raw.len() {
        if raw[i] == b'<' && &raw[i..i + TAG.len()] == TAG {
            sum += 1 << 32;
            let mut j = i + TAG.len() - 1;
            while j + NAME.len() <= raw.len() && raw[j] != b'>' {
                if &raw[j..j + NAME.len()] == NAME {
                    let mut k = j + NAME.len();
                    while k < raw.len() && raw[k] != b'"' {
                        k += 1;
                    }
                    sum += (k - j - NAME.len()) as u64;
                    break;
                }
                j += 1;
            }
            i = j;
        }
        i += 1;
    }
    sum
}

/// The same count through the XML library the tool uses: a whole tree, then a walk.
fn tree(text: &str) -> u64 {
    let doc = Document::parse(text).expect("the report parses");
    doc.descendants()
        .filter(|n| n.has_tag_name("testcase"))
        .map(|n| (1u64 << 32) + n.attribute("name").map_or(0, str::len) as u64)
        .sum()
}

fn sha(raw: &[u8]) -> u64 {
    let digest = Sha256::digest(raw);
    u64::from_be_bytes(digest[..8].try_into().expect("eight bytes"))
}

/// An ordered map with four-string keys, filled and walked, as failure clusters are.
fn map(keys: usize) -> u64 {
    let mut clusters: BTreeMap<[String; 4], u64> = BTreeMap::new();
    for i in 0..keys {
        let key = [
            "failure".to_owned(),
            "AssertionError".to_owned(),
            format!("expect(received).toBe(expected) {}", i * 7919 % (keys / 4)),
            format!("examples/file-{}.test.ts", i % 50),
        ];
        *clusters.entry(key).or_default() += 1;
    }
    clusters.iter().map(|(key, count)| (key[2].len() + key[3].len()) as u64 * count).sum()
}

fn main() {
    let mut args = std::env::args().skip(1);
    let path = args.next().expect("usage: lang-kernels REPORT [RUNS]");
    let runs: usize = args.next().map_or(31, |n| n.parse().expect("RUNS is a number"));
    let raw = std::fs::read(path).expect("the report can be read");
    let text = std::str::from_utf8(&raw).expect("the report is UTF-8");
    time("scan", "byte", raw.len(), runs, || scan(black_box(&raw)));
    time("xml", "byte", raw.len(), runs, || tree(black_box(text)));
    time("sha256", "byte", raw.len(), runs, || sha(black_box(&raw)));
    time("map", "key", 20_000, runs, || map(black_box(20_000)));
}
