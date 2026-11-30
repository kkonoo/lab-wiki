#!/usr/bin/env node
/*
 * HaLab Library 목록 → library/catalog.json
 *
 *   cd wiki/site && node tools/build-library.js
 *
 * sources/의 학생 공유 범위(CLAUDE.md §1) 중 논문 폴더만 훑어 PDF 목록을 만든다.
 * 서지(제목·저널·연도)는 파일명 `[연도] [저널] 제목.pdf`에서, 약칭과 DOI는 wiki/papers.md의 같은 경로 행에서 가져온다.
 *
 * 공개 목록이므로 서지와 폴더 위치만 싣는다. papers.md의 한 줄 요약·근거 신호·conf는 싣지 않는다(§11.1).
 * PDF 자체는 이 파일에 없다. 학생이 코드를 넣으면 Worker가 드라이브 sources/의 같은 경로에서 꺼내 준다
 * (tools/worker/README.md). 그래서 드라이브 폴더 구조가 서버 sources/와 같아야 한다.
 */
"use strict";
const fs = require("fs");
const path = require("path");

const SITE = path.resolve(__dirname, "..");
const LAB = path.resolve(SITE, "../..");                   // lab-wiki/
const SOURCES = path.join(LAB, "sources");
const PAPERS = path.join(LAB, "wiki/papers.md");
const OUT = path.join(SITE, "library/catalog.json");

/* 목록에 넣는 폴더. 05·06·08은 공유하지 않는다(§1). 07_textbooks/published(교재 원본)는 2026-11-30 결정으로 뺐다.
   넣으려면 여기에 "07_textbooks/published"를 더하고, Worker의 DRIVE_FOLDERS에도 그 폴더 ID를 더한다 */
const SCOPE = [
  ["01_GWAS", "GWAS"],
  ["02_omics_methods", "Omics methods"],
  ["03_integration", "Integration"],
  ["04_disease_domain", "Diseases"],
  ["09_bench_methods", "Bench methods"],
];

if (!fs.existsSync(SOURCES) || !fs.existsSync(PAPERS)) {
  console.error("✗ sources/ 또는 wiki/papers.md를 찾지 못했습니다. 배포 저장소가 아니라 lab-wiki/wiki/site에서 실행하고, 만든 library/catalog.json을 배포 저장소로 복사합니다.");
  process.exit(1);
}

/* papers.md: 첫 칸 = 약칭, 둘째 칸 = 저널·연도, 마지막 칸 = `sources/…pdf` · DOI */
const ledger = new Map(), ledgerByName = new Map();
fs.readFileSync(PAPERS, "utf8").split("\n").forEach((line) => {
  if (!line.startsWith("|") || line.indexOf("`sources/") < 0) return;
  const cells = line.split("|");
  const label = (cells[1] || "").trim(), last = cells[cells.length - 2] || "";
  const doi = (last.match(/\b10\.\d{4,9}\/[^\s`·|;,]+/) || [""])[0].replace(/[.)\]]+$/, "");
  for (const m of last.matchAll(/`sources\/([^`]+?\.pdf)`/gi)) {
    const row = { label, doi };
    ledger.set(m[1], row);
    ledgerByName.set(path.basename(m[1]), row);
  }
});

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith(".")) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.pdf$/i.test(e.name)) out.push(p);
  }
  return out;
}

const items = [], seen = new Set();
let fromLedger = 0, byName = 0;
for (const [top, label] of SCOPE) {
  for (const abs of walk(path.join(SOURCES, top)).sort()) {
    const rel = path.relative(SOURCES, abs).split(path.sep).join("/");
    const name = path.basename(rel);
    if (seen.has(name)) continue;                           // 같은 파일이 두 폴더에 있으면 처음 것만
    seen.add(name);
    const m = name.match(/^\[(\d{4})\]\s*\[([^\]}]+)[\]}]\s*(.+)\.pdf$/i);
    let row = ledger.get(rel);
    if (row) fromLedger++; else if ((row = ledgerByName.get(name))) byName++;
    const folder = path.dirname(rel).split("/").slice(1).filter((s) => s && s !== "#general").map((s) => s.replace(/^#/, "").replace(/^(\d+_)+/, ""));
    items.push({
      p: rel,                                               // 드라이브 sources/ 기준 경로(Worker가 이것으로 찾는다)
      t: m ? m[3].trim() : name.replace(/\.pdf$/i, ""),
      y: m ? +m[1] : null,
      j: m ? m[2].trim() : "",
      a: row && row.label ? row.label : "",
      doi: row && row.doi ? row.doi : "",
      c: label,
      f: folder.join(" › "),
      mb: +(fs.statSync(abs).size / 1048576).toFixed(1),
    });
  }
}
items.sort((x, y) => (y.y || 0) - (x.y || 0) || x.t.localeCompare(y.t));

fs.mkdirSync(path.dirname(OUT), { recursive: true });
const generated = new Date().toISOString().slice(0, 10);
fs.writeFileSync(OUT, JSON.stringify({ generated, scope: SCOPE.map((s) => s[1]), items }));
const byC = {}; items.forEach((i) => (byC[i.c] = (byC[i.c] || 0) + 1));
console.log(`✓ library/catalog.json · ${items.length}편 (대장 경로 ${fromLedger} · 파일명 ${byName} · 대장 밖 ${items.length - fromLedger - byName}) · DOI ${items.filter((i) => i.doi).length} · ` +
  Object.entries(byC).map(([k, v]) => k + " " + v).join(" · ") + ` · ${(fs.statSync(OUT).size / 1024).toFixed(0)} KB`);
