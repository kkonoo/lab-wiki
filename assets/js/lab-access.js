/* 연구실 코드가 필요한 기능(AI 질문 · Library PDF)의 공용 설정과 호출.
   서버는 Cloudflare Worker 하나다. 코드·배포 순서는 tools/worker/README.md.
   코드는 이 탭(sessionStorage)에만 둔다. 탭을 닫으면 다시 넣는다. */
(function () {
  "use strict";
  // 배포한 Worker 주소(끝의 / 없이). 비어 있으면 AI 질문창과 PDF 버튼이 "준비 중"으로 보인다.
  var WORKER_URL = "https://halab-wiki.eh0129s.workers.dev";
  var KEY = "halab-lab-code";

  function getCode() { try { return sessionStorage.getItem(KEY) || ""; } catch (e) { return ""; } }
  function setCode(v) { try { if (v) sessionStorage.setItem(KEY, v); else sessionStorage.removeItem(KEY); } catch (e) {} }

  /* call("/ask", { code, body }) → Promise<{ ok, status, data }>. 연결 실패는 status 0 */
  function call(path, opt) {
    opt = opt || {};
    var init = { method: opt.body ? "POST" : "GET", headers: { "X-Lab-Code": opt.code || "" } };
    if (opt.body) { init.headers["Content-Type"] = "application/json"; init.body = JSON.stringify(opt.body); }
    if (window.AbortSignal && AbortSignal.timeout) init.signal = AbortSignal.timeout(opt.timeout || 120000);
    return fetch(WORKER_URL + path, init).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (res.status === 401) setCode("");
        return { ok: res.ok, status: res.status, data: data };
      });
    }, function () { return { ok: false, status: 0, data: {} }; });
  }

  function errorText(r, what) {
    var e = (r.data && r.data.error) || "";
    if (r.status === 0) return "연결하지 못했습니다. 인터넷 연결을 확인하고 다시 해 주세요.";
    if (r.status === 401) return "연구실 코드가 맞지 않습니다.";
    if (e === "daily_limit") return what === "pdf"
      ? "오늘 PDF 받기 한도를 다 썼습니다. 내일 다시 받아 주세요."
      : "오늘 질문 100회(연구실 전체)를 다 썼습니다. 한국 시간 자정이 지나면 다시 쓸 수 있습니다.";
    if (r.status === 413) return "글이 너무 깁니다. 새 대화에서 짧게 나눠 물어 주세요.";
    if (r.status === 503) return "지금 요청이 많습니다. 잠시 뒤에 다시 보내 주세요.";
    if (r.status === 400) return "요청을 처리하지 못했습니다. 새 대화로 다시 해 보세요.";
    if (e === "not_configured") return "서버 설정이 아직 끝나지 않았습니다. 연구실에 알려 주세요.";
    return "서버에서 오류가 났습니다" + (r.data && r.data.detail ? " (" + r.data.detail + ")" : "") + ".";
  }

  /* PDF 열기 — Library 목록과 AI 답의 "관련 논문"이 같이 쓴다. path는 catalog.json의 p.
     새 탭은 클릭 순간에 먼저 연다(응답을 기다린 뒤 열면 팝업 차단에 걸린다). done(오류 문구 또는 "") */
  function openPdf(path, code, done) {
    done = done || function () {};
    if (!code) { done("PDF를 받으려면 연구실 코드를 넣어 주세요."); return; }
    var w = window.open("", "_blank");
    if (w) w.document.write('<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,"><title>HaLab Library</title><p style="font-family:system-ui,sans-serif;margin:2rem">PDF를 여는 중…</p>');
    call("/pdf-link", { code: code, body: { path: path }, timeout: 20000 }).then(function (r) {
      if (!r.ok || !r.data.url) { if (w) w.close(); done(errorText(r, "pdf"), r); return; }
      setCode(code);
      if (w) w.location.href = r.data.url; else location.href = r.data.url;
      done("", r);
    });
  }

  window.LabAccess = { ready: !!WORKER_URL, getCode: getCode, setCode: setCode, call: call, errorText: errorText, openPdf: openPdf };
})();
