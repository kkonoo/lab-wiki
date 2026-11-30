/* 대문(index.html) 검색창의 "AI 질문" 탭. 실습 창(AI_Sci_Writing_KNUmed)의 대화 방식을 따른다.
   흐름: 질문 → 이 브라우저가 assets/ai/index.json에서 발췌를 고름(ask-search.js) → 발췌 번호와 질문을 Worker로
   → Worker가 발췌 글을 사이트에서 다시 읽어 Claude에 보냄 → 인용이 달린 답 + 근거 문서 + 관련 논문(Library PDF).
   답(content)은 Worker가 돌려준 그대로 다음 질문에 되돌려 보낸다.
   발췌 색인(약 2 MB)과 Library 목록은 AI 탭을 처음 열 때 받는다. 주소 #ask로 열면 AI 탭이 열린 채 시작한다. */
(function () {
  "use strict";
  var A = window.LabAccess, S = window.AskSearch;
  var MAX_Q = 5;                                     // Worker의 MAX_QUESTIONS와 같게
  var MAX_PAPERS = 5;
  var $ = function (id) { return document.getElementById(id); };
  var tabSearch = $("modeSearch"), tabAsk = $("modeAsk");
  var searchForm = $("searchForm"), hint = $("hint"), askForm = $("askForm"), askHint = $("askHint");
  var input = $("askQ"), sendBtn = $("askSend"), codeInput = $("labCode"), codeState = $("codeState"), status = $("askStatus");
  var panel = $("askPanel"), log = panel.querySelector(".ai-lab-log"), resetBtn = $("askReset"), grid = $("grid");
  var moreForm = $("askMore"), moreInput = $("askMoreQ"), moreBtn = $("askMoreSend"), moreStatus = $("askMoreStatus");   // 답 아래 이어서 묻기
  if (!tabAsk || !input) return;

  function setStatus(msg, warn) {
    [status, moreStatus].forEach(function (n) { n.textContent = msg || ""; n.classList.toggle("warn", !!warn); });
  }
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }

  /* ── 탭 ── */
  var loaded = false, ready = !!(A && A.ready);
  function setMode(ask, focus) {
    document.body.classList.toggle("ask-mode", ask);
    tabSearch.setAttribute("aria-selected", String(!ask));
    tabAsk.setAttribute("aria-selected", String(ask));
    searchForm.hidden = ask; hint.hidden = ask;
    askForm.hidden = !ask || !ready; askHint.hidden = !ask;
    panel.hidden = !ask || !log.children.length;
    if (ask) { grid.classList.remove("off"); if (ready) load(); else setStatus("AI 질문은 준비 중입니다. 서버 연결이 끝나면 열립니다."); }
    else $("q").dispatchEvent(new Event("input"));     // 검색 결과를 다시 그린다
    try { history.replaceState(null, "", ask ? "#ask" : location.pathname + location.search); } catch (e) {}
    if (focus) (ask ? input : $("q")).focus();
  }
  tabSearch.addEventListener("click", function () { setMode(false, true); });
  tabAsk.addEventListener("click", function () { setMode(true, true); });

  if (!ready) { codeInput.closest(".ask-code").hidden = true; if (location.hash === "#ask") setMode(true, false); return; }

  /* ── 색인·목록 ── */
  var idx = null, DOCS = {}, PAPERS = null;
  function load() {
    if (loaded) return;
    loaded = true;
    setStatus("위키 색인을 불러오는 중…");
    fetch("./assets/ai/index.json").then(function (r) { return r.json(); }).then(function (j) {
      idx = S.build(j.chunks); DOCS = j.docs || {};
      setStatus("");
    }).catch(function () { loaded = false; setStatus("위키 색인을 불러오지 못했습니다. 페이지를 새로 고쳐 주세요.", true); });
    fetch("./library/catalog.json").then(function (r) { return r.json(); }).then(function (j) {
      PAPERS = {};
      j.items.forEach(function (it) { PAPERS[it.doi ? it.doi.toLowerCase() : it.p] = it; });
    }).catch(function () { PAPERS = {}; });
    codeInput.value = A.getCode();
    if (codeInput.value) {
      A.call("/usage", { code: codeInput.value, timeout: 15000 }).then(function (r) {
        if (r.ok) showRemaining(Math.max(0, r.data.ask.limit - r.data.ask.used));
        else if (r.status === 401) { codeInput.value = ""; codeState.textContent = ""; }
      });
    }
  }
  function showRemaining(n) { codeState.textContent = "오늘 남은 질문 " + n + "회"; codeState.classList.add("ok"); }

  /* ── 답 그리기 ──
     인용이 달린 text 블록 뒤에 번호를 붙인다. 다음 블록이 낱말 한가운데서 이어지면("…나타남" + "니다.")
     번호를 그 낱말 끝으로 옮긴다. */
  function renderAnswer(content) {
    var srcs = [], titles = {}, out = "", pending = "";
    (content || []).forEach(function (b) {
      if (b.type !== "text") return;
      var t = b.text || "";
      if (pending) {
        if (/^[A-Za-z0-9가-힣]/.test(t)) {
          var j = t.search(/[\s.,!?;:·)\]]/);
          if (j < 0) j = t.length;
          t = t.slice(0, j) + pending + t.slice(j);
        } else t = pending + t;
        pending = "";
      }
      out += t;
      var marks = [];
      (b.citations || []).forEach(function (c) {
        var key = c.source || c.url;
        if (!key) return;
        var n = srcs.indexOf(key);
        if (n < 0) { srcs.push(key); titles[key] = c.title || key; n = srcs.length - 1; }
        if (marks.indexOf(n) < 0) marks.push(n);
      });
      pending = marks.map(function (n) { return "\u0001" + n + "\u0002"; }).join("");
    });
    out += pending;

    var plain = out.replace(/\u0001(\d+)\u0002/g, function (_, n) { return "[" + (+n + 1) + "]"; });
    if (srcs.length) plain += "\n\n근거 문서\n" + srcs.map(function (s, i) { return (i + 1) + ". " + titles[s] + " — " + s; }).join("\n");

    var cite = function (_, n) {
      var s = srcs[+n];
      return '<sup class="cite"><a href="' + esc(s) + '" target="_blank" rel="noopener" title="' + esc(titles[s]) + '">[' + (+n + 1) + "]</a></sup>";
    };
    var inl = function (line) { return esc(line).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/\u0001(\d+)\u0002/g, cite); };
    var html = "", list = [], para = [];
    function flushPara() { if (para.length) { html += "<p>" + para.map(inl).join("<br>") + "</p>"; para = []; } }
    function flushList() { if (list.length) { html += "<ul>" + list.map(function (l) { return "<li>" + inl(l) + "</li>"; }).join("") + "</ul>"; list = []; } }
    out.split("\n").forEach(function (raw) {
      var line = raw.replace(/\s+$/, "");
      var m = line.match(/^\s*(?:[-*•]|\d+\.)\s+(.*)$/);
      if (m) { flushPara(); list.push(m[1]); return; }
      flushList();
      if (!line.trim()) { flushPara(); return; }
      para.push(line.replace(/^#+\s*/, ""));
    });
    flushPara(); flushList();
    return { html: html, plain: plain, sources: srcs.map(function (s) { return { url: s, title: titles[s] }; }) };
  }

  /* 관련 논문: 인용한 발췌 본문에 나온 논문(r) → 그 문서에 걸린 논문(docs) 순. Library에 있는 것만 */
  function relatedPapers(sources, sent) {
    if (!PAPERS) return [];
    var byUrl = {};
    sent.forEach(function (c) { (byUrl[c.u] = byUrl[c.u] || []).push(c); });
    var used = sources.map(function (s) { return byUrl[s.url.replace(/^https?:\/\/[^/]+\//, "")] || []; });
    var keys = [];
    function add(k) { if (k && keys.indexOf(k) < 0 && PAPERS[k]) keys.push(k); }
    used.forEach(function (cs) { cs.forEach(function (c) { (c.r || []).forEach(add); }); });
    used.forEach(function (cs) { cs.forEach(function (c) { (DOCS[c.i.split("-")[0]] || []).forEach(add); }); });
    return keys.slice(0, MAX_PAPERS).map(function (k) { return PAPERS[k]; });
  }

  function addTurn(isUser, payload) {
    var turn = el("div", "ai-lab-turn " + (isUser ? "user" : "ai"));
    var who = el("div", "ai-lab-who");
    who.appendChild(el("span", "", isUser ? "나" : "AI"));
    turn.appendChild(who);
    if (isUser) { turn.appendChild(el("div", "ai-lab-text", payload)); log.appendChild(turn); return turn; }

    var body = el("div", "ai-lab-text");
    body.innerHTML = payload.html || "<p>(글로 된 답이 없습니다)</p>";
    turn.appendChild(body);
    if (payload.sources && payload.sources.length) {
      var box = el("div", "ai-lab-src");
      box.appendChild(el("b", "", "근거 문서"));
      var ol = el("ol");
      payload.sources.forEach(function (s) {
        var li = el("li"), a = el("a", "", s.title);
        a.href = s.url; a.target = "_blank"; a.rel = "noopener";
        li.appendChild(a); ol.appendChild(li);
      });
      box.appendChild(ol);
      turn.appendChild(box);
    }
    if (payload.papers && payload.papers.length) {
      var pbox = el("div", "ai-lab-src ai-lab-papers");
      pbox.appendChild(el("b", "", "관련 논문 · HaLab Library"));
      var ul = el("ul");
      payload.papers.forEach(function (it) {
        var li = el("li"), txt = el("span", "pp-text");
        if (it.a) txt.appendChild(el("span", "pp-label", it.a));
        txt.appendChild(el("span", "pp-title", it.t));
        var acts = el("span", "pp-acts");
        var pdf = el("button", "btn btn-sm btn-primary", "PDF");
        pdf.type = "button"; pdf.title = it.mb + " MB";
        pdf.addEventListener("click", function () {
          pdf.disabled = true;
          A.openPdf(it.p, codeInput.value.trim(), function (err) { pdf.disabled = false; if (err) setStatus(err, true); });
        });
        acts.appendChild(pdf);
        if (it.doi) {
          var d = el("a", "btn btn-sm", "DOI");
          d.href = "https://doi.org/" + it.doi; d.target = "_blank"; d.rel = "noopener";
          acts.appendChild(d);
        }
        li.appendChild(txt); li.appendChild(acts); ul.appendChild(li);
      });
      pbox.appendChild(ul);
      turn.appendChild(pbox);
    }
    if (payload.meta) turn.appendChild(el("div", "ai-lab-meta", payload.meta));
    if (payload.plain) {
      var copy = el("button", "btn btn-sm", "복사");
      copy.type = "button";
      copy.addEventListener("click", function () {
        navigator.clipboard.writeText(payload.plain).then(function () {
          copy.textContent = "복사함";
          setTimeout(function () { copy.textContent = "복사"; }, 1500);
        });
      });
      who.appendChild(copy);
    }
    log.appendChild(turn);
    return turn;
  }

  /* ── 보내기 ── */
  var convo = [], lastQ = "", asked = 0, busy = false;   // 이름을 history로 두면 window.history를 가린다
  function setBusy(on) {
    busy = on;
    sendBtn.disabled = moreBtn.disabled = on || asked >= MAX_Q;
    resetBtn.disabled = on;
    input.readOnly = moreInput.readOnly = on;
    if (on) setStatus("위키에서 찾아 답을 쓰는 중… (10초 안팎)");
  }
  function showPanel() { panel.hidden = false; }
  /* 이어서 묻기 칸: 남은 횟수를 칸 안에 보이고, 다 쓰면 칸을 감춘다(상태 줄이 새 대화를 안내) */
  function updateMore() {
    var left = MAX_Q - asked;
    moreForm.hidden = left <= 0;
    moreInput.placeholder = "이어서 묻기 · 이 대화에서 " + left + "번 더";
  }

  function send(src) {
    var q = src.value.trim(), code = codeInput.value.trim();
    if (!q || busy) return;
    if (!code) { setStatus("연구실 코드를 넣어 주세요.", true); codeInput.focus(); return; }
    if (!idx) { setStatus("위키 색인을 아직 불러오는 중입니다. 잠시 뒤에 보내 주세요."); return; }
    if (asked >= MAX_Q) { setStatus("한 대화에서는 " + MAX_Q + "번까지 물을 수 있습니다. 새 대화를 눌러 주세요.", true); return; }

    var picked = S.search(idx, q, lastQ).map(function (p) { return p.chunk; });
    if (!picked.length) {
      showPanel();
      addTurn(true, q);
      addTurn(false, { html: "<p>위키에서 이 질문과 맞는 낱말을 찾지 못했습니다. 영어 용어나 약어(예: PRS, coloc, LD)로 바꿔 물어 보세요.</p>", meta: "AI를 부르지 않았습니다 · 횟수에 세지 않음" });
      src.value = "";
      return;
    }
    var messages = convo.concat([{ role: "user", content: q, refs: picked.map(function (c) { return c.i; }) }]);
    setBusy(true);
    A.call("/ask", { code: code, body: { messages: messages } }).then(function (r) {
      setBusy(false);
      if (!r.ok) {
        setStatus(A.errorText(r, "ask"), true);
        if (r.status === 401) { codeState.textContent = ""; codeState.classList.remove("ok"); codeInput.focus(); }
        return;
      }
      A.setCode(code);
      var d = r.data;
      if (d.stop_reason === "refusal") { setStatus("AI가 이 질문에 답하지 않았습니다. 질문을 바꿔 다시 보내 주세요.", true); return; }
      convo = messages.concat([{ role: "assistant", content: d.content }]);
      lastQ = q; asked++;
      var ans = renderAnswer(d.content);
      ans.papers = relatedPapers(ans.sources, picked);
      var meta = ["모델: " + d.model, "오늘 남은 질문 " + d.remaining + "회"];
      if (d.stop_reason === "max_tokens") meta.push("답이 길이 상한에서 끊겼습니다");
      ans.meta = meta.join(" · ");
      showPanel();
      addTurn(true, q);
      var turn = addTurn(false, ans);
      showRemaining(d.remaining);
      src.value = "";
      updateMore();
      setStatus(asked >= MAX_Q ? "이 대화에서 물을 수 있는 " + MAX_Q + "번을 다 썼습니다. 이어서 물으려면 새 대화를 눌러 주세요." : "");
      sendBtn.disabled = moreBtn.disabled = asked >= MAX_Q;
      if (turn.getBoundingClientRect().top > window.innerHeight * 0.6) turn.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }

  askForm.addEventListener("submit", function (e) { e.preventDefault(); send(input); });
  moreForm.addEventListener("submit", function (e) { e.preventDefault(); send(moreInput); });
  resetBtn.addEventListener("click", function () {
    convo = []; lastQ = ""; asked = 0;
    log.replaceChildren();
    panel.hidden = true;
    sendBtn.disabled = moreBtn.disabled = false;
    moreInput.value = "";
    updateMore();
    setStatus("");
    input.focus();
  });
  codeInput.addEventListener("input", function () { codeState.textContent = ""; codeState.classList.remove("ok"); });
  updateMore();

  if (location.hash === "#ask") setMode(true, false);
})();
