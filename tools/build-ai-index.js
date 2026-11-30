#!/usr/bin/env node
/*
 * AI 질문창(ask/)이 찾아 읽는 위키 발췌 색인 → assets/ai/
 *
 *   cd wiki/site && node tools/build-ai-index.js
 *   (node tools/build-search-index.js 가 끝에서 이 파일도 부른다)
 *
 * 만드는 것
 *   assets/ai/index.json     브라우저가 내려받아 질문과 맞는 발췌를 고르는 전체 목록
 *   assets/ai/c/<doc>.json   문서 하나의 발췌. Worker는 브라우저가 고른 발췌 번호만 받고,
 *                            글은 이 파일에서 다시 읽어 모델에 넘긴다. 그래서 모델이 받는 글은
 *                            언제나 사이트에 실제로 배포된 글이다.
 *
 * 읽는 형식은 build-search-index.js와 같다. 본문까지 읽는 점만 다르다.
 *   1) HTML 안의 const articles / articleRows     (gwas·omics·single-cell·multi-omics·질문형 질환 페이지)
 *   2) data.js 의 window.DISEASE                  (disease-page.js 질환 페이지)
 *   3) data.js 의 window.IMMUNOLOGY               (전용 문서가 없는 면역학 카드)
 *   4) <article class="article"> 정적 문서        (시각 페이지 — h2 절마다 자른다)
 * 그림 안 글자(SVG)·스크립트·aside의 관련 문서 목록은 넣지 않는다. Key papers는 넣는다.
 *
 * 관련 논문: library/catalog.json(node tools/build-library.js)이 있으면 Library에 있는 논문만 골라 붙인다.
 *   발췌 r   = 발췌 본문에 "저자 연도"로 나온 논문(Library에서 한 편으로만 맞는 것)
 *   docs[문서] = 그 문서에 DOI로 걸린 논문(Key papers·papers 칸·본문 링크)
 *   열쇠는 catalog의 DOI(없으면 경로 p). 답 아래 "관련 논문"이 이것으로 PDF·DOI 버튼을 단다(assets/js/ask.js).
 * 의존성 없음(Node 18+).
 */
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const crypto = require("crypto");

const ROOT = path.resolve(__dirname, "..");
const OUT = path.join(ROOT, "assets/ai");
const MAX_CHARS = 1200;     // 발췌 하나의 목표 길이. 넘으면 문단 경계에서 자른다
const DOMAINS = [
  ["gwas", "GWAS"], ["omics", "Omics"], ["single-cell", "Single-cell"], ["multi-omics", "Multi-omics"], ["disease", "Disease"],
];

const chunks = [];
const docPapers = {};                    // 문서 열쇠 → Library 논문 열쇠 집합

/* ── Library 목록으로 논문 맞추기 ── */
const CATALOG = path.join(ROOT, "library/catalog.json");
const byDoi = new Map(), byAuthorYear = new Map();
const paperKey = (it) => (it.doi ? it.doi.toLowerCase() : it.p);
if (fs.existsSync(CATALOG)) {
  const seen = new Map();
  JSON.parse(fs.readFileSync(CATALOG, "utf8")).items.forEach((it) => {
    if (it.doi) byDoi.set(it.doi.toLowerCase(), paperKey(it));
    const m = String(it.a || "").match(/^([A-Z][A-Za-z'\-]+)(?:\s+(?:&|and)\s+[A-Z][A-Za-z'\-]+|\s+et al\.?)?\s+((?:19|20)\d\d)\b/);
    if (m) { const k = m[1].toLowerCase() + " " + m[2]; seen.set(k, (seen.get(k) || 0) + 1); byAuthorYear.set(k, paperKey(it)); }
  });
  for (const [k, n] of seen) if (n > 1) byAuthorYear.delete(k);   // 같은 저자·연도가 여러 편이면 쓰지 않는다
}
const DOI_RE = /10\.\d{4,9}\/[^\s"'<>)\]]+/g;
function doisIn(src) {
  const out = new Set();
  for (const m of String(src || "").matchAll(DOI_RE)) {
    const k = byDoi.get(m[0].replace(/[.,;:]+$/, "").toLowerCase());
    if (k) out.add(k);
  }
  return [...out];
}
function mentionsIn(text) {
  const out = [];
  for (const m of String(text).matchAll(/\b([A-Z][a-z][A-Za-z'\-]+)(?: et al\.?| & [A-Z][a-z]+| and [A-Z][a-z]+)? ((?:19|20)\d\d)\b/g)) {
    const k = byAuthorYear.get(m[1].toLowerCase() + " " + m[2]);
    if (k && !out.includes(k)) out.push(k);
  }
  return out;
}
const log = [];

/* ── 유틸 ── */
const rel = (abs) => path.relative(ROOT, abs).split(path.sep).join("/");
const domainOf = (r) => (DOMAINS.find(([k]) => r === k || r.startsWith(k + "/")) || DOMAINS[4])[1];
const ENT = { nbsp: " ", lt: "<", gt: ">", quot: '"', apos: "'", amp: "&", middot: "·", ndash: "–", mdash: "—", rarr: "→", larr: "←", times: "×", le: "≤", ge: "≥", alpha: "α", beta: "β", gamma: "γ", kappa: "κ" };
const decode = (s) => String(s)
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
  .replace(/&([a-z]+);/gi, (m, n) => (n.toLowerCase() in ENT ? ENT[n.toLowerCase()] : m));
const strip = (html) => String(html || "")
  .replace(/<!--[\s\S]*?-->/g, " ")
  .replace(/<(script|style|svg|button|template|noscript)\b[\s\S]*?<\/\1>/gi, " ");
/* 글자 안 태그(<sub>·<b>·<a>…)는 공백 없이 지운다. 공백으로 바꾸면 "F<sub>ST</sub>"가 "F ST"로 끊긴다 */
const INLINE_TAG = /<\/?(a|abbr|b|strong|i|em|sub|sup|span|small|mark|code|dfn|kbd|q|s|u|var|cite|time|wbr)\b[^>]*>/gi;
/* 블록 경계를 줄바꿈으로 남기고 태그를 지운다. 표 칸은 " | "로 잇는다 */
const blockText = (html) => decode(strip(html)
  .replace(/<(td|th)\b[^>]*>/gi, " | ")
  .replace(/<li\b[^>]*>/gi, "\n• ")
  .replace(/<br\s*\/?>/gi, "\n")
  .replace(/<\/(p|div|li|tr|h[1-6]|figcaption|caption|dd|dt|summary|blockquote|section|table|ul|ol)>/gi, "\n")
  .replace(INLINE_TAG, "")
  .replace(/<[^>]+>/g, " "))
  .split("\n").map((l) => l.replace(/\s+/g, " ").replace(/^\s*\|\s*/, "").trim()).filter(Boolean).join("\n");
const inline = (html) => decode(strip(html).replace(INLINE_TAG, "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
const tag = (html, t) => { const m = html.match(new RegExp("<" + t + "\\b[^>]*>([\\s\\S]*?)</" + t + ">", "i")); return m ? inline(m[1]) : ""; };
const cleanTitle = (t) => inline(t).replace(/\s*·\s*(HaLab Wiki|Immunology|General Neuro)\s*$/i, "").trim();
const list = (a) => (Array.isArray(a) ? a.filter(Boolean).map(String) : a ? [String(a)] : []);
const docKey = (u) => crypto.createHash("sha1").update(u).digest("hex").slice(0, 10);

/* 같은 문서(doc)의 발췌는 한 파일(c/<docKey>.json)에 모인다. url은 문서 안의 위치(#절)까지 */
function addChunks(o) {
  const paras = String(o.text || "").split("\n").map((s) => s.trim()).filter(Boolean);
  if (!paras.length) return 0;
  const key = docKey(o.doc);
  if (o.dois && o.dois.length) {
    const set = (docPapers[key] = docPapers[key] || new Set());
    o.dois.forEach((d) => set.add(d));
  }
  const parts = [];
  let cur = "";
  for (const p of paras) {
    if (cur && cur.length + p.length + 1 > MAX_CHARS) { parts.push(cur); cur = ""; }
    if (p.length > MAX_CHARS * 1.5) {                          // 아주 긴 문단은 문장 끝에서 자른다
      const sents = p.split(/(?<=[.。!?])\s+|(?<=함\.|음\.|임\.|됨\.)\s*/);
      for (const s of sents) {
        if (cur && cur.length + s.length + 1 > MAX_CHARS) { parts.push(cur); cur = ""; }
        cur = cur ? cur + " " + s : s;
      }
      continue;
    }
    cur = cur ? cur + "\n" + p : p;
  }
  if (cur) parts.push(cur);
  const start = chunks.filter((c) => c.f === key).length;
  parts.forEach((x, n) => {
    const c = { i: key + "-" + (start + n), f: key, t: o.title, h: o.heading || "", u: o.url, d: o.domain, k: list(o.keywords).join(" · ").slice(0, 600), x };
    const r = mentionsIn(x);
    if (r.length) c.r = r.slice(0, 8);
    chunks.push(c);
  });
  return parts.length;
}

/* JS 리터럴 꺼내기: `const NAME = {` 또는 `[` 부터 짝이 맞는 괄호까지 (문자열·주석 건너뜀) */
function literal(src, name) {
  const m = src.match(new RegExp("(?:const|let|var)\\s+" + name + "\\s*=\\s*([\\[{])"));
  if (!m) return undefined;
  let i = m.index + m[0].length - 1, depth = 0, q = null;
  for (let j = i; j < src.length; j++) {
    const ch = src[j], nx = src[j + 1];
    if (q) { if (ch === "\\") { j++; continue; } if (ch === q) q = null; continue; }
    if (ch === "/" && nx === "/") { j = src.indexOf("\n", j); if (j < 0) break; continue; }
    if (ch === "/" && nx === "*") { j = src.indexOf("*/", j + 2) + 1; continue; }
    if (ch === '"' || ch === "'" || ch === "`") { q = ch; continue; }
    if (ch === "{" || ch === "[") depth++;
    else if (ch === "}" || ch === "]") { depth--; if (depth === 0) return vm.runInNewContext("(" + src.slice(i, j + 1) + ")", {}, { timeout: 2000 }); }
  }
  return undefined;
}
function loadWindow(files) {
  const ctx = { window: {} };
  vm.createContext(ctx);
  files.filter((f) => fs.existsSync(f)).forEach((f) => vm.runInContext(fs.readFileSync(f, "utf8"), ctx, { filename: f, timeout: 2000 }));
  return ctx.window;
}

/* 카드 본문 [[소제목, [항목…]], …] → 글 */
function bodyText(body) {
  return (body || []).map((b) => {
    if (!Array.isArray(b)) return inline(b);
    const [h, items] = b;
    return [inline(h)].concat(list(items).map((it) => "• " + inline(it))).join("\n");
  }).join("\n");
}
function paperText(papers) {
  const p = (papers || []).map((x) => (Array.isArray(x) ? inline(x[0]) : inline(x))).filter(Boolean);
  return p.length ? "Key papers: " + p.join(" · ") : "";
}

/* ── 1) 인라인 articles / articleRows ── */
function inlinePage(abs, html) {
  const r = rel(abs), D = domainOf(r);
  let articles = literal(html, "articles");
  const rows = literal(html, "articleRows");
  if (rows && (!articles || typeof articles !== "object")) {
    articles = Object.fromEntries(rows.map((row) => [row[0], { title: row[1], aliases: row[2], section: row[3], summary: row[4], body: row[5] }]));
  }
  const sections = literal(html, "sections") || {};
  const pageTitle = cleanTitle(tag(html, "title"));
  const links = Object.assign({}, literal(html, "paperLinks") || {}, literal(html, "sourceLinks") || {});
  let n = 0;
  Object.entries(articles || {}).forEach(([id, a]) => {
    const sec = sections[a.section] || {};
    const u = r + "#article/" + id;
    n += addChunks({
      doc: u, url: u, domain: D, title: inline(a.title), heading: [pageTitle, sec.title].filter(Boolean).join(" › "),
      keywords: list(a.aliases), text: [inline(a.summary), bodyText(a.body), paperText(a.papers)].filter(Boolean).join("\n"),
      dois: doisIn(JSON.stringify(a) + JSON.stringify((links || {})[id] || "")),
    });
  });
  log.push(`inline   ${r}  발췌 ${n}`);
}

/* ── 2) window.DISEASE ── */
function diseasePage(abs, html) {
  const r = rel(abs), D = domainOf(r);
  const X = loadWindow([path.join(path.dirname(abs), "data.js")]).DISEASE;
  if (!X) return false;
  const pageTitle = cleanTitle((X.meta && X.meta.title) || tag(html, "title"));
  const secs = X.sections || {};
  let n = 0;
  (X.articles || []).forEach((a) => {
    const sec = secs[a.section] || {};
    const facts = (a.facts || []).map((f) => "• " + inline(f[0]) + ": " + inline(f[1]) + (f[2] && f[2] !== "—" ? " (출처: " + inline(f[2]) + ")" : "")).join("\n");
    const u = r + "#article/" + a.id;
    n += addChunks({
      doc: u, url: u, domain: D, title: inline(a.title), heading: [pageTitle, sec.title].filter(Boolean).join(" › "),
      keywords: list(a.aliases), text: [inline(a.summary), facts, bodyText(a.body), paperText(a.papers)].filter(Boolean).join("\n"),
      dois: doisIn(JSON.stringify(a)),
    });
  });
  log.push(`disease  ${r}  발췌 ${n}`);
  return true;
}

/* ── 3) window.IMMUNOLOGY — 전용 문서(articlePages)가 없는 카드만. 전용 문서는 4)에서 읽는다 ── */
function immunology(dirAbs) {
  const base = rel(dirAbs), D = domainOf(base);
  const W0 = loadWindow([path.join(dirAbs, "01-basics/data.js"), path.join(dirAbs, "data.js")]);
  const I = W0.IMMUNOLOGY || {};
  const routes = I.sectionRoutes || {};
  const articleRoute = String(I.articleRoute || "./01-basics/index.html").replace(/^\.\//, "");
  const rows = {}, pages = Object.assign({}, I.articlePages || {}), secTitle = {};
  (I.articleRows || []).forEach((row) => (rows[row[0]] = row));
  Object.entries(routes).forEach(([key, route]) => {
    const SI = loadWindow([path.join(dirAbs, path.dirname(route), "data.js")]).IMMUNOLOGY || {};
    (SI.articleRows || []).forEach((row) => (rows[row[0]] = row));
    Object.assign(pages, SI.articlePages || {});
    const S = (SI.sections && SI.sections[key]) || (I.sections || {})[key];
    if (S) secTitle[key] = S.number ? S.number + " " + S.title : S.title;
  });
  let n = 0;
  Object.values(rows).forEach((row) => {
    if (pages[row[0]]) return;
    const u = base + "/" + articleRoute + "#article/" + row[0];
    n += addChunks({
      doc: u, url: u, domain: D, title: inline(row[1]), heading: ["Immunology", secTitle[row[3]]].filter(Boolean).join(" › "),
      keywords: list(row[2]), text: [inline(row[4]), bodyText(row[5])].filter(Boolean).join("\n"),
    });
  });
  log.push(`immuno   ${base}  카드 발췌 ${n} · 전용 문서 ${Object.keys(pages).length}`);
}

/* ── 4) 정적 문서: <article class="article"> 안을 h2 절로 자른다 ── */
function staticDoc(abs, html) {
  const r = rel(abs), D = domainOf(r);
  const m = html.match(/<article\b[^>]*class="[^"]*\barticle\b[^"]*"[^>]*>([\s\S]*?)<\/article>/i);
  if (!m) return false;
  let body = m[1];
  const h1 = tag(body, "h1") || cleanTitle(tag(html, "title"));
  const pbox = (html.match(/<div class="aside-box paper-box">([\s\S]*?)<\/div>\s*<\/div>/i) || [])[1] || "";
  const dois = doisIn(body + pbox);
  /* 별칭·약어 접이식은 본문이 아니라 검색 낱말로 */
  const kw = [];
  body = body.replace(/<details\b[^>]*class="[^"]*aliases-fold[^"]*"[^>]*>([\s\S]*?)<\/details>/gi, (_, inner) => { kw.push(inline(inner.replace(/<summary[\s\S]*?<\/summary>/i, ""))); return " "; });
  const aliases = (html.match(/<p class="aliases">([\s\S]*?)<\/p>/i) || [])[1];
  if (aliases) kw.push(inline(aliases).replace(/^Aliases:\s*/i, ""));
  body = body.replace(/<h1\b[\s\S]*?<\/h1>/i, " ");
  /* h2 경계로 나눈다. 첫 h2 앞의 글은 문서 머리말 */
  const pieces = body.split(/(?=<h2\b)/i);
  let n = 0;
  pieces.forEach((piece) => {
    const hm = piece.match(/^<h2\b([^>]*)>([\s\S]*?)<\/h2>/i);
    const id = hm ? (hm[1].match(/id="([^"]+)"/) || [])[1] : "";
    const small = hm ? tag(hm[2], "small") : "";
    const heading = hm ? inline(hm[2].replace(/<small[\s\S]*?<\/small>/gi, "")) + (small ? " (" + small + ")" : "") : "";
    const text = blockText(hm ? piece.slice(hm[0].length) : piece);
    if (!text) return;
    n += addChunks({ doc: r, url: id ? r + "#" + id : r, domain: D, title: h1, heading, keywords: kw, text, dois });
  });
  /* aside의 Key papers */
  const pb = html.match(/<div class="aside-box paper-box">([\s\S]*?)<\/div>\s*<\/div>/i);
  if (pb) {
    const papers = blockText(pb[1].replace(/<h3[\s\S]*?<\/h3>/i, "")).split("\n").filter(Boolean);
    if (papers.length) n += addChunks({ doc: r, url: r, domain: D, title: h1, heading: "Key papers", keywords: kw, text: "이 문서의 Key papers:\n" + papers.join("\n") });
  }
  log.push(`static   ${r}  발췌 ${n}`);
  return true;
}

/* ── 순회 ── */
function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith(".") || ["tools", "assets", "_schema", "ask", "library", "glossary"].includes(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else if (e.name.endsWith(".html")) out.push(p);
  }
  return out;
}

const immDir = path.join(ROOT, "disease/immunology");
if (fs.existsSync(immDir)) immunology(immDir);
for (const abs of walk(ROOT).sort()) {
  const r = rel(abs);
  if (r === "index.html" || /\.old\.html$/.test(r)) continue;
  const html = fs.readFileSync(abs, "utf8");
  if (/http-equiv="refresh"/i.test(html)) continue;
  if (/const\s+(articles|articleRows)\s*=\s*[\[{]/.test(html)) { inlinePage(abs, html); continue; }
  if (/disease-page\.js/.test(html) && fs.existsSync(path.join(path.dirname(abs), "data.js")) && diseasePage(abs, html)) continue;
  if (r.startsWith("disease/immunology/") && /IMMUNOLOGY|immunology\.js/.test(html) && !/<h2\b[^>]*id=/.test(html)) continue;   // SPA 셸
  staticDoc(abs, html);
}

/* ── 쓰기 ── */
fs.rmSync(path.join(OUT, "c"), { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, "c"), { recursive: true });
const byDoc = {};
chunks.forEach((c) => ((byDoc[c.f] = byDoc[c.f] || {})[c.i] = { t: c.t, h: c.h, u: c.u, x: c.x }));
Object.entries(byDoc).forEach(([f, obj]) => fs.writeFileSync(path.join(OUT, "c", f + ".json"), JSON.stringify(obj)));
const generated = new Date().toISOString().slice(0, 10);
const docs = {};
Object.entries(docPapers).forEach(([k, set]) => { if (set.size) docs[k] = [...set].slice(0, 12); });
fs.writeFileSync(path.join(OUT, "index.json"), JSON.stringify({ generated, chunks: chunks.map(({ f, ...c }) => c), docs }));

if (process.argv.includes("-v")) console.log(log.join("\n"));
const chars = chunks.reduce((s, c) => s + c.x.length, 0);
const byD = {}; chunks.forEach((c) => (byD[c.d] = (byD[c.d] || 0) + 1));
console.log(`✓ assets/ai · 발췌 ${chunks.length} · 문서 ${Object.keys(byDoc).length} · 본문 ${(chars / 1000).toFixed(0)}k자 · index.json ${(fs.statSync(path.join(OUT, "index.json")).size / 1024).toFixed(0)} KB · ` +
  Object.entries(byD).map(([k, v]) => k + " " + v).join(" · "));
if (!byDoi.size) console.log("⚠ library/catalog.json이 없어 관련 논문을 붙이지 못했습니다 — node tools/build-library.js 먼저");
else console.log(`  관련 논문: 문서 ${Object.keys(docs).length}곳에 DOI로 · 발췌 ${chunks.filter((c) => c.r).length}개에 저자·연도로 (Library ${byDoi.size}편 기준)`);
