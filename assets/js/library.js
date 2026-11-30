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
  var items = [], filter = "all", shown = PAGE, hits = [];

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
    if (it.doi) acts += '<a class="btn btn-sm" href="https://doi.org/' + esc(it.doi) + '" target="_blank" rel="noopener" title="출판사 페이지">DOI</a>';
    if (A && A.ready) acts += '<button class="btn btn-sm btn-primary" type="button" data-pdf="' + i + '" title="' + esc(it.mb + " MB") + '">PDF</button>';
    return '<div class="lib-item"><div class="lib-body"><p class="lib-title">' + esc(it.t) + '</p><div class="lib-meta">' + meta.join(" · ") + "</div></div>" +
      '<div class="lib-actions">' + acts + "</div></div>";
  }

  function render() {
    var text = q.value.trim();
    clearBtn.style.display = text ? "block" : "none";
    hits = search(text);
    renderChips();
    count.textContent = (text ? "“" + text + "” " : "") + hits.length + "편";
    if (!hits.length) {
      list.innerHTML = '<div class="lib-empty">맞는 논문이 없습니다. 저자 약칭(예: Tam 2019), 제목 낱말, 저널 이름, DOI로 찾아 보세요.</div>';
      $("libMore").hidden = true;
      return;
    }
    list.innerHTML = hits.slice(0, shown).map(row).join("");
    $("libMore").hidden = hits.length <= shown;
  }

  var timer = null;
  q.addEventListener("input", function () {
    shown = PAGE;
    clearTimeout(timer);
    timer = setTimeout(function () {
      render();
      try { history.replaceState(null, "", q.value.trim() ? "?q=" + encodeURIComponent(q.value.trim()) : location.pathname); } catch (e) {}
    }, 120);
  });
  $("libForm").addEventListener("submit", function (e) { e.preventDefault(); });
  clearBtn.addEventListener("click", function () { q.value = ""; shown = PAGE; render(); q.focus(); try { history.replaceState(null, "", location.pathname); } catch (e) {} });
  chips.addEventListener("click", function (e) {
    var b = e.target.closest(".chip");
    if (!b) return;
    filter = b.getAttribute("data-f"); shown = PAGE; render();
  });
  $("libMore").addEventListener("click", function () { shown += PAGE; render(); });

  /* PDF: 새 창을 클릭 순간에 먼저 열어 둔다(응답을 기다린 뒤 열면 팝업 차단에 걸린다) */
  list.addEventListener("click", function (e) {
    var b = e.target.closest("[data-pdf]");
    if (!b) return;
    var it = hits[+b.getAttribute("data-pdf")], code = codeInput.value.trim();
    if (!it) return;
    if (!code) { say("PDF를 받으려면 위에 연구실 코드를 넣어 주세요.", true); codeInput.focus(); return; }
    var w = window.open("", "_blank");
    if (w) w.document.write('<!doctype html><meta charset="utf-8"><title>HaLab Library</title><p style="font-family:system-ui,sans-serif;margin:2rem">PDF를 여는 중…</p>');
    b.disabled = true;
    say("");
    A.call("/pdf-link", { code: code, body: { path: it.p }, timeout: 20000 }).then(function (r) {
      b.disabled = false;
      if (!r.ok || !r.data.url) {
        if (w) w.close();
        say(A.errorText(r, "pdf"), true);
        if (r.status === 401) { codeState.textContent = ""; codeInput.focus(); }
        return;
      }
      A.setCode(code);
      codeState.textContent = "코드 확인됨"; codeState.classList.add("ok");
      if (w) w.location.href = r.data.url; else location.href = r.data.url;
    });
  });

  fetch("./catalog.json").then(function (r) { return r.json(); }).then(function (j) {
    items = j.items;
    items.forEach(function (it) {
      it._t = norm(it.t); it._a = norm(it.a); it._j = norm(it.j); it._y = String(it.y || "");
      it._d = norm(it.doi); it._f = norm(it.c + " " + it.f);
    });
    $("libUpdated").textContent = "목록 " + j.generated + " 기준 · " + items.length + "편";
    var p = new URLSearchParams(location.search).get("q");
    if (p) q.value = p;
    render();
  }).catch(function () {
    list.innerHTML = '<div class="lib-empty">목록을 불러오지 못했습니다. 페이지를 새로 고쳐 주세요.</div>';
  });

  document.addEventListener("keydown", function (e) {
    if (e.key === "/" && document.activeElement !== q && !/input|textarea/i.test(document.activeElement.tagName)) { e.preventDefault(); q.focus(); }
  });
})();
