/* AI 질문 페이지(ask/index.html). 모양은 AI_Sci_Writing_KNUmed의 AI 실습 창을 따른다.
   흐름: 질문 → 이 브라우저가 assets/ai/index.json에서 발췌를 고름(ask-search.js) → 발췌 번호와 질문을 Worker로
   → Worker가 발췌 글을 사이트에서 다시 읽어 Claude에 보냄 → 인용이 달린 답을 그린다.
   답(content)은 Worker가 돌려준 그대로 다음 질문에 되돌려 보낸다. */
(function () {
  "use strict";
  var A = window.LabAccess, S = window.AskSearch;
  var MAX_Q = 5;                                     // Worker의 MAX_QUESTIONS와 같게

  var $ = function (id) { return document.getElementById(id); };
  var lab = $("ai-lab"), log = lab.querySelector(".ai-lab-log");
  var codeInput = $("labCode"), codeState = $("codeState"), input = $("askInput");
  var sendBtn = $("askSend"), resetBtn = $("askReset"), status = $("askStatus");

  function setStatus(msg, warn) { status.textContent = msg || ""; status.classList.toggle("warn", !!warn); }

  if (!A || !A.ready) {
    $("notReady").hidden = false;
    [codeInput, input, sendBtn, resetBtn].forEach(function (el) { el.disabled = true; });
    return;
  }

  codeInput.value = A.getCode();
  function showRemaining(n) { codeState.textContent = "코드 확인됨 · 오늘 남은 질문 " + n + "회"; codeState.classList.add("ok"); }
  if (codeInput.value) {
    A.call("/usage", { code: codeInput.value, timeout: 15000 }).then(function (r) {
      if (r.ok) showRemaining(Math.max(0, r.data.ask.limit - r.data.ask.used));
      else if (r.status === 401) { codeInput.value = ""; codeState.textContent = ""; }
    });
  }

  /* 위키 발췌 색인 */
  var idx = null;
  setStatus("위키 색인을 불러오는 중…");
  fetch("../assets/ai/index.json").then(function (r) { return r.json(); }).then(function (j) {
    idx = S.build(j.chunks);
    setStatus("");
  }).catch(function () { setStatus("위키 색인을 불러오지 못했습니다. 페이지를 새로 고쳐 주세요.", true); });

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }

  /* 답 블록 → { html, plain, sources }.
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
    var inline = function (line) { return esc(line).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/\u0001(\d+)\u0002/g, cite); };
    var html = "", list = [], para = [];
    function flushPara() { if (para.length) { html += "<p>" + para.map(inline).join("<br>") + "</p>"; para = []; } }
    function flushList() { if (list.length) { html += "<ul>" + list.map(function (l) { return "<li>" + inline(l) + "</li>"; }).join("") + "</ul>"; list = []; } }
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

  function addTurn(isUser, payload) {
    var turn = el("div", "ai-lab-turn " + (isUser ? "user" : "ai"));
    var who = el("div", "ai-lab-who");
    who.appendChild(el("span", "", isUser ? "나" : "AI"));
    turn.appendChild(who);
    if (isUser) {
      turn.appendChild(el("div", "ai-lab-text", payload));
    } else {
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
    }
    log.appendChild(turn);
    return turn;
  }

  var history = [], lastQ = "", asked = 0, busy = false;

  function setBusy(on) {
    busy = on;
    sendBtn.disabled = on || asked >= MAX_Q;
    resetBtn.disabled = on;
    input.readOnly = on;
    if (on) setStatus("위키에서 찾아 답을 쓰는 중… (10초 안팎)");
  }

  function send() {
    var q = input.value.trim(), code = codeInput.value.trim();
    if (!q || busy) return;
    if (!code) { setStatus("연구실 코드를 넣어 주세요.", true); codeInput.focus(); return; }
    if (!idx) { setStatus("위키 색인을 아직 불러오는 중입니다. 잠시 뒤에 보내 주세요."); return; }
    if (asked >= MAX_Q) { setStatus("한 대화에서는 " + MAX_Q + "번까지 물을 수 있습니다. 새 대화를 눌러 주세요.", true); return; }

    var picked = S.search(idx, q, lastQ);
    if (!picked.length) {
      addTurn(true, q);
      addTurn(false, { html: "<p>위키에서 이 질문과 맞는 낱말을 찾지 못했습니다. 영어 용어나 약어(예: PRS, coloc, LD)로 바꿔 물어 보세요.</p>", meta: "AI를 부르지 않았습니다 · 횟수에 세지 않음" });
      input.value = "";
      return;
    }
    var messages = history.concat([{ role: "user", content: q, refs: picked.map(function (p) { return p.chunk.i; }) }]);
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
      history = messages.concat([{ role: "assistant", content: d.content }]);
      lastQ = q; asked++;
      var ans = renderAnswer(d.content);
      var meta = ["모델: " + d.model, "오늘 남은 질문 " + d.remaining + "회"];
      if (d.stop_reason === "max_tokens") meta.push("답이 길이 상한에서 끊겼습니다");
      ans.meta = meta.join(" · ");
      addTurn(true, q);
      addTurn(false, ans);
      showRemaining(d.remaining);
      input.value = "";
      setStatus(asked >= MAX_Q ? "이 대화에서 물을 수 있는 " + MAX_Q + "번을 다 썼습니다. 이어서 물으려면 새 대화를 눌러 주세요." : "");
      sendBtn.disabled = asked >= MAX_Q;
    });
  }

  sendBtn.addEventListener("click", send);
  input.addEventListener("keydown", function (e) {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send(); }
  });
  resetBtn.addEventListener("click", function () {
    history = []; lastQ = ""; asked = 0;
    log.replaceChildren();
    sendBtn.disabled = false;
    setStatus("");
    input.focus();
  });
  codeInput.addEventListener("input", function () { codeState.textContent = ""; codeState.classList.remove("ok"); });
  document.querySelectorAll("[data-example]").forEach(function (b) {
    b.addEventListener("click", function () { input.value = b.textContent.trim(); input.focus(); });
  });
})();
