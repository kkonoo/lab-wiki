/* AI 질문창의 발췌 찾기 — assets/ai/index.json에서 질문과 맞는 발췌를 BM25로 고른다.
   브라우저(window.AskSearch)와 Node(require, 시험용) 양쪽에서 돈다. 의존성 없음.
   한국어는 두 글자씩(bigram) 끊고, 영어·숫자는 낱말로 끊는다. 제목·소제목·별칭은 본문보다 무겁게 센다.
   고른 발췌의 번호만 Worker로 보내고, Worker는 글을 사이트에서 다시 읽는다(tools/worker/README.md). */
(function (root) {
  "use strict";

  var K1 = 1.2, B = 0.75;
  var W_TITLE = 3, W_KEY = 2, W_TEXT = 1;
  var PICK = 8, PER_DOC = 2, CHAR_BUDGET = 9000, MIN_RATIO = 0.22;

  var STOP = {};
  ("the a an of and or in on to is are be for with by as at from that this it its into vs " +
   "what how why which when who does do 무엇 어떻 떻게 어떤 뭐야 뭔가 뭐지 알려 려줘 설명 명해 해줘 해주 주세 세요 " +
   "인가 인지 하는 있는 없는 에서 에게 대해 해서 하나 하면 되나 되는 이야 니까 나요 까요 는지 은지 차이 이는")
    .split(" ").forEach(function (w) { STOP[w] = 1; });

  /* 낱말 끝의 조사를 뗀다. "마커는"의 "커는"이 엉뚱한 문서와 맞지 않게.
     짧은 낱말은 그대로 둔다("차이"의 "이"는 조사가 아니다) */
  var JOSA2 = /(에서|으로|에게|까지|부터|이란|이나|처럼|보다|이야|인가|인지|와의|과의|에는|에도|로는)$/;
  var JOSA1 = /[은는이가을를의에와과도만로란]$/;
  var VERB = /(해줘|해요|하나요|하나|하는|할까|하면|해서|했나|되나|되는|해)$/;
  function stripJosa(w) {
    if (w.length >= 3 && VERB.test(w)) return w.replace(VERB, "");
    if (w.length >= 4 && JOSA2.test(w)) return w.replace(JOSA2, "");
    if (w.length >= 3 && JOSA1.test(w)) return w.slice(0, -1);
    return w;
  }
  /* 영어는 끝의 복수 s만 맞춘다(doublets = doublet). 양쪽에 같게 적용하므로 analysis → analysi여도 맞는다 */
  function stem(w) { return w.length > 3 && /[^su]s$/.test(w) ? w.slice(0, -1) : w; }

  /* weighted: 질문 쪽에서만 true → [낱말, 무게]. 한국어 낱말 하나가 bigram 여러 개로 불어나
     영어 낱말보다 무거워지는 것을 맞춘다 */
  function tokens(s, weighted) {
    s = String(s || "").toLowerCase();
    if (s.normalize) s = s.normalize("NFKC");
    var out = [], m, w, i;
    function push(t, wt) { out.push(weighted ? [t, wt] : t); }
    var lat = /[a-z0-9α-ω]+(?:[-'][a-z0-9α-ω]+)*/g;
    while ((m = lat.exec(s))) {
      w = m[0];
      if ((w.length > 1 || /\d/.test(w)) && !STOP[w]) push(stem(w), 1.5);
      if (w.indexOf("-") > 0) w.split("-").forEach(function (p) { if (p.length > 1 && !STOP[p]) push(stem(p), 0.7); });
    }
    var han = /[가-힣]+/g;
    while ((m = han.exec(s))) {
      w = stripJosa(m[0]);
      if (w.length === 1) continue;
      var wt = 1 / Math.sqrt(w.length - 1);
      for (i = 0; i < w.length - 1; i++) { var bg = w.slice(i, i + 2); if (!STOP[bg]) push(bg, wt); }
    }
    return out;
  }

  function addTf(tf, list, weight) {
    for (var i = 0; i < list.length; i++) tf[list[i]] = (tf[list[i]] || 0) + weight;
    return list.length * weight;
  }

  /* chunks: index.json의 chunks 배열 [{i,t,h,u,d,k,x}] */
  function build(chunks) {
    var post = {}, lens = [], total = 0;
    for (var n = 0; n < chunks.length; n++) {
      var c = chunks[n], tf = {}, len = 0;
      len += addTf(tf, tokens(c.t + " " + c.h), W_TITLE);
      len += addTf(tf, tokens(c.k), W_KEY);
      len += addTf(tf, tokens(c.x), W_TEXT);
      for (var t in tf) (post[t] = post[t] || []).push(n, tf[t]);
      lens.push(len); total += len;
    }
    return { chunks: chunks, post: post, lens: lens, avg: total / Math.max(1, chunks.length) };
  }

  /* question: 지금 질문. prev: 바로 앞 질문(대명사로 이어 묻는 경우를 위해 가볍게 더한다) */
  function search(idx, question, prev) {
    var q = {};
    tokens(question, true).forEach(function (t) { q[t[0]] = (q[t[0]] || 0) + t[1]; });
    if (prev) tokens(prev, true).forEach(function (t) { q[t[0]] = (q[t[0]] || 0) + 0.35 * t[1]; });
    var N = idx.chunks.length, score = {};
    for (var t in q) {
      var p = idx.post[t];
      if (!p) continue;
      var df = p.length / 2;
      var idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
      for (var j = 0; j < p.length; j += 2) {
        var d = p[j], f = p[j + 1];
        var s = idf * (f * (K1 + 1)) / (f + K1 * (1 - B + B * idx.lens[d] / idx.avg));
        score[d] = (score[d] || 0) + s * Math.min(q[t], 3);
      }
    }
    var ranked = Object.keys(score).map(Number).sort(function (a, b) { return score[b] - score[a]; });
    if (!ranked.length) return [];
    var top = score[ranked[0]], perDoc = {}, picked = [], chars = 0;
    for (var r = 0; r < ranked.length && picked.length < PICK; r++) {
      var c = idx.chunks[ranked[r]];
      if (score[ranked[r]] < top * MIN_RATIO) break;
      var doc = c.i.split("-")[0];
      if ((perDoc[doc] || 0) >= PER_DOC) continue;
      if (picked.length && chars + c.x.length > CHAR_BUDGET) continue;
      perDoc[doc] = (perDoc[doc] || 0) + 1;
      chars += c.x.length;
      picked.push({ chunk: c, score: score[ranked[r]] });
    }
    return picked;
  }

  var api = { tokens: tokens, build: build, search: search };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.AskSearch = api;
})(this);
