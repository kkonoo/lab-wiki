/* HaLab Library(library/index.html). 목록은 library/catalog.json(node tools/build-library.js).
   DOI 링크는 누구나 열 수 있다. PDF는 연구실 코드를 넣어야 Worker가 10분짜리 링크를 준다.
   주소에 ?q=검색어 를 붙이면 그 검색어로 열린다(위키 본문의 논문 인용에서 링크할 때). */
(function () {
  "use strict";
  var A = window.LabAccess;
  var PAGE = 40;
  var $ = function (id) { return document.getElementById(id); };
  var q = $("libQ"), clearBtn = $("libClear"), chips = $("libChips"), list = $("libList"), count = $("libCount"), msg = $("libMsg");
  var codeInput = $("labCode"), codeState = $("codeState");
  var items = [], filter = "all", page = 1, hits = [];

  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function say(text, warn) { msg.textContent = text || ""; msg.hidden = !text; msg.classList.toggle("warn", !!warn); }

  if (A && A.ready) {
    codeInput.value = A.getCode();
    if (codeInput.value) { codeState.textContent = "코드 입력됨"; }
    codeInput.addEventListener("input", function () { codeState.textContent = ""; codeState.classList.remove("ok"); });
  } else {
    $("codeRow").hidden = true;
    $("pdfNote").textContent = "PDF 받기는 준비 중입니다. 지금은 DOI 링크로 출판사 페이지를 열 수 있습니다.";
  }

  function norm(s) { s = String(s || "").toLowerCase(); return s.normalize ? s.normalize("NFKC") : s; }

  function search(text) {
    var toks = norm(text).split(/\s+/).filter(Boolean);
    var pool = filter === "all" ? items : items.filter(function (it) { return it.c === filter; });
    if (!toks.length) return pool;
    var out = [];
    pool.forEach(function (it) {
      var s = 0;
      for (var i = 0; i < toks.length; i++) {
        var tk = toks[i], v = 0;
        if (it._a.indexOf(tk) > -1) v = 6;
        if (it._t.indexOf(tk) > -1) v = Math.max(v, 5);
        if (it._j.indexOf(tk) > -1 || it._y === tk) v = Math.max(v, 3);
        if (it._d.indexOf(tk) > -1) v = Math.max(v, 3);
        if (it._f.indexOf(tk) > -1) v = Math.max(v, 1);
        if (!v) return;                                    // 모든 낱말이 어딘가에 있어야 한다
        s += v;
      }
      out.push({ it: it, s: s });
    });
    out.sort(function (a, b) { return b.s - a.s || (b.it.y || 0) - (a.it.y || 0); });
    return out.map(function (o) { return o.it; });
  }

  function renderChips() {
    var counts = {};
    items.forEach(function (it) { counts[it.c] = (counts[it.c] || 0) + 1; });
    chips.hidden = false;
    chips.innerHTML = '<button class="chip' + (filter === "all" ? " active" : "") + '" data-f="all">전체<span class="n">' + items.length + "</span></button>" +
      Object.keys(counts).map(function (c) {
        return '<button class="chip' + (filter === c ? " active" : "") + '" data-f="' + esc(c) + '">' + esc(c) + '<span class="n">' + counts[c] + "</span></button>";
      }).join("");
  }

  function row(it, i) {
    var meta = [];
    if (it.a) meta.push('<span class="lib-src">' + esc(it.a) + "</span>");
    meta.push(esc([it.j, it.y].filter(Boolean).join(" · ")));
    meta.push('<span class="lib-folder">' + esc([it.c, it.f].filter(Boolean).join(" › ")) + "</span>");
    var acts = "";
    if (A && A.ready) acts += '<button class="btn btn-sm btn-primary" type="button" data-pdf="' + i + '" title="' + esc(it.mb + " MB") + '">PDF</button>';
    if (it.doi) acts += '<a class="btn btn-sm" href="https://doi.org/' + esc(it.doi) + '" target="_blank" rel="noopener" title="출판사 페이지">DOI</a>';
    return '<div class="lib-item"><div class="lib-body"><p class="lib-title">' + esc(it.t) + '</p><div class="lib-meta">' + meta.join(" · ") + "</div></div>" +
      '<div class="lib-actions">' + acts + "</div></div>";
  }

  function render() {
    var text = q.value.trim();
    clearBtn.style.display = text ? "block" : "none";
    hits = search(text);
    renderChips();
    count.textContent = (text ? "“" + text + "” " : "") + hits.length + "편";
    var pages = Math.max(1, Math.ceil(hits.length / PAGE));
    if (page > pages) page = pages;
    if (!hits.length) {
      list.innerHTML = '<div class="lib-empty">맞는 논문이 없습니다. 저자 약칭(예: Tam 2019), 제목 낱말, 저널 이름, DOI로 찾아 보세요.</div>';
      pager.hidden = true;
      return;
    }
    var start = (page - 1) * PAGE;
    list.innerHTML = hits.slice(start, start + PAGE).map(function (it, i) { return row(it, start + i); }).join("");
    renderPager(pages);
  }

  /* 쪽 번호: 처음 · 끝 · 지금 쪽 앞뒤 2쪽만 숫자로, 나머지는 … */
  var pager = $("libPager");
  function renderPager(pages) {
    pager.hidden = pages <= 1;
    if (pages <= 1) { pager.innerHTML = ""; return; }
    var nums = [];
    for (var n = 1; n <= pages; n++) if (n === 1 || n === pages || Math.abs(n - page) <= 2) nums.push(n);
    var html = '<button type="button" class="pg" data-page="' + (page - 1) + '"' + (page === 1 ? " disabled" : "") + ' aria-label="이전 쪽">‹ 이전</button>';
    nums.forEach(function (n, i) {
      if (i && n - nums[i - 1] > 1) html += '<span class="pg-gap">…</span>';
      html += '<button type="button" class="pg' + (n === page ? " on" : "") + '" data-page="' + n + '"' + (n === page ? ' aria-current="page"' : "") + ">" + n + "</button>";
    });
    html += '<button type="button" class="pg" data-page="' + (page + 1) + '"' + (page === pages ? " disabled" : "") + ' aria-label="다음 쪽">다음 ›</button>';
    pager.innerHTML = html;
  }
  /* 주소에 검색어와 쪽을 남긴다(뒤로 가기·링크 공유에서 같은 쪽이 열리게) */
  function syncUrl() {
    var ps = [], t = q.value.trim();
    if (t) ps.push("q=" + encodeURIComponent(t));
    if (page > 1) ps.push("page=" + page);
    try { history.replaceState(null, "", ps.length ? "?" + ps.join("&") : location.pathname); } catch (e) {}
  }

  var timer = null;
  q.addEventListener("input", function () {
    page = 1;
    clearTimeout(timer);
    timer = setTimeout(function () { render(); syncUrl(); }, 120);
  });
  $("libForm").addEventListener("submit", function (e) { e.preventDefault(); });
  clearBtn.addEventListener("click", function () { q.value = ""; page = 1; render(); syncUrl(); q.focus(); });
  chips.addEventListener("click", function (e) {
    var b = e.target.closest(".chip");
    if (!b) return;
    filter = b.getAttribute("data-f"); page = 1; render(); syncUrl();
  });
  pager.addEventListener("click", function (e) {
    var b = e.target.closest("[data-page]");
    if (!b || b.disabled) return;
    page = +b.getAttribute("data-page");
    render(); syncUrl();
    var top = chips.getBoundingClientRect().top + window.scrollY - 92;   /* 고정 머리(72px) 아래로 */
    window.scrollTo({ top: top, behavior: "smooth" });
  });

  /* PDF: 새 창을 클릭 순간에 먼저 열어 둔다(응답을 기다린 뒤 열면 팝업 차단에 걸린다) */
  list.addEventListener("click", function (e) {
    var b = e.target.closest("[data-pdf]");
    if (!b) return;
    var it = hits[+b.getAttribute("data-pdf")], code = codeInput.value.trim();
    if (!it) return;
    if (!code) { say("PDF를 받으려면 위에 연구실 코드를 넣어 주세요.", true); codeInput.focus(); return; }
    b.disabled = true;
    say("");
    A.openPdf(it.p, code, function (err, r) {
      b.disabled = false;
      if (err) {
        say(err, true);
        if (r && r.status === 401) { codeState.textContent = ""; codeInput.focus(); }
        return;
      }
      codeState.textContent = "코드 확인됨"; codeState.classList.add("ok");
    });
  });

  fetch("./catalog.json").then(function (r) { return r.json(); }).then(function (j) {
    items = j.items;
    items.forEach(function (it) {
      it._t = norm(it.t); it._a = norm(it.a); it._j = norm(it.j); it._y = String(it.y || "");
      it._d = norm(it.doi); it._f = norm(it.c + " " + it.f);
    });
    $("libUpdated").textContent = "목록 " + j.generated + " 기준 · " + items.length + "편";
    var sp = new URLSearchParams(location.search), p = sp.get("q");
    page = Math.max(1, parseInt(sp.get("page"), 10) || 1);
    if (p) q.value = p;
    render();
  }).catch(function () {
    list.innerHTML = '<div class="lib-empty">목록을 불러오지 못했습니다. 페이지를 새로 고쳐 주세요.</div>';
  });

  document.addEventListener("keydown", function (e) {
    if (e.key === "/" && document.activeElement !== q && !/input|textarea/i.test(document.activeElement.tagName)) { e.preventDefault(); q.focus(); }
  });
})();
