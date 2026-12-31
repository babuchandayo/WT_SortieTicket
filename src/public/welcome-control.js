// 操作画面の「ウェルカム」タブ（control.html から読み込む）。
// 設定・立ち絵・文言・常連リストを /api/welcome に丸ごと保存する。テスト出力は /api/welcome/test。
// 配信側（/welcome）は /events で受け取る。プレビューの iframe には postMessage で渡す（同時接続数の上限にかからないように）。
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var LIM = { size: [40, 200], inset: [0, 400], width: [500, 1400], holdSec: [2, 60], maxPlates: [1, 6], gapMs: [0, 10000] };
  var UNIT = { size: "%", inset: "px", width: "px", holdSec: "秒", maxPlates: "枚", gapMs: "秒" };
  var KIND_NAME = { first: "初見", back: "再訪", memberJoin: "メンバー加入", memberContinue: "メンバー継続", memberGift: "ギフト", memberGiftReceived: "ギフト受取" };
  var SERVICE_NAME = { youtube: "YouTube", twitch: "Twitch" };

  function toast(msg) { var t = $("toast"); if (!t) return; t.textContent = msg; t.classList.add("show"); clearTimeout(toast.t); toast.t = setTimeout(function () { t.classList.remove("show"); }, 1800); }
  function post(url, body) {
    return fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); });
  }

  var W = null, wrev = -1, data = null, inflight = 0, pending = null, saveT = null;

  // ---- サーバーとのやり取り ----
  function put() {
    clearTimeout(saveT); saveT = null;
    inflight++;
    return fetch("/api/welcome", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ welcome: W }) })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (d) { if (d.rev > wrev) wrev = d.rev; })
      .catch(function () { toast("保存できませんでした。アプリが起動しているか確認してください"); })
      .then(function () { inflight--; if (!inflight && pending) { var p = pending; pending = null; receive(p); } });
  }
  function putLater() { clearTimeout(saveT); saveT = setTimeout(put, 400); }
  function commit(mut, later) {
    if (!W) { toast("読み込み中です"); return; }
    mut(W);
    render();
    if (later) putLater(); else put();
  }
  function receive(d) {
    data = d;
    renderLog();
    if (inflight > 0 || saveT) { if (!pending || d.rev > pending.rev) pending = d; return; }
    if (d.rev < wrev) return;
    wrev = d.rev; W = d.welcome;
    render();
  }
  var es = window.sortieEvents || new EventSource("/events");
  es.addEventListener("welcome", function (ev) {
    var d; try { d = JSON.parse(ev.data); } catch (e) { return; }
    receive(d);
  });
  // 最初の状態は自分でも取りに行く（このファイルの読み込みが遅いと、つないだ直後に届く状態を取りこぼすため）
  (function load(tries) {
    fetch("/api/welcome").then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (d) { if (!W) receive(d); })
      .catch(function () { if (!W && tries < 20) setTimeout(function () { load(tries + 1); }, 1000); });
  })(0);
  es.addEventListener("welcome-show", function (ev) {
    var it; try { it = JSON.parse(ev.data); } catch (e) { return; }
    try { $("wlPreview").contentWindow.postMessage({ type: "welcome-show", item: it }, location.origin); } catch (e) {}
  });

  // ---- 表示 ----
  function showPreview() {
    if (!data) return;
    try { $("wlPreview").contentWindow.postMessage({ type: "welcome-state", data: { rev: wrev, welcome: W } }, location.origin); } catch (e) {}
  }
  function render() {
    if (!W) return;
    showPreview();
    var st = W.settings;
    $("wlOn").textContent = W.on ? "オン（止める）" : "オフ（動かす）";
    $("wlOn").classList.toggle("live", W.on);
    $("wlInfo").textContent = "この配信で迎えた人 " + (data ? data.seen : 0) + " 人";
    Object.keys(LIM).forEach(function (k) { $("wl-" + k).textContent = (k === "gapMs" ? (st[k] / 1000).toFixed(1) : st[k]) + UNIT[k]; });
    document.querySelectorAll("#wlMode button").forEach(function (b) { b.classList.toggle("on", b.dataset.v === st.imageMode); });
    document.querySelectorAll("#wlBack button").forEach(function (b) { b.classList.toggle("on", b.dataset.v === st.backRule); });
    document.querySelectorAll("[data-wllabel]").forEach(function (inp) {
      if (document.activeElement !== inp) inp.value = st.labels[inp.dataset.wllabel] || "";
    });
    var ta = $("wlRegulars");
    if (document.activeElement !== ta) ta.value = W.regulars.join("\n");
    document.querySelectorAll(".wl-img").forEach(function (box) {
      var name = st.images[box.dataset.kind], th = box.querySelector(".th");
      var want = name ? "/promo-img/" + name : "";
      if (th.dataset.src === want) return;
      th.dataset.src = want;
      th.innerHTML = "";
      if (want) { var im = document.createElement("img"); im.src = want; im.alt = ""; th.appendChild(im); }
      else th.textContent = "未登録";
      box.querySelector("[data-wldel]").hidden = !name;
    });
  }
  function two(n) { return (n < 10 ? "0" : "") + n; }
  function renderLog() {
    var tb = $("wlLog"); tb.innerHTML = "";
    var log = data && data.log ? data.log.slice().reverse() : [];
    if (!log.length) { var tr0 = document.createElement("tr"); tr0.innerHTML = '<td colspan="7" class="muted">まだ届いていません</td>'; tb.appendChild(tr0); return; }
    log.forEach(function (e) {
      var tr = document.createElement("tr"), d = new Date(e.at);
      var kind = e.service === "twitch" ? e.subType : e.giftType;
      var cells = [two(d.getHours()) + ":" + two(d.getMinutes()) + ":" + two(d.getSeconds()), SERVICE_NAME[e.service] || e.service, e.name + (e.screenName && e.screenName !== e.name ? "（" + e.screenName + "）" : ""),
        e.isFirstTime ? "○" : "", e.isRepeater ? "○" : "", kind || "", e.result ? KIND_NAME[e.result] || e.result : "—"];
      cells.forEach(function (c, i) {
        var td = document.createElement("td"); td.textContent = c;
        if (i === 2) td.className = "nm";
        if (i === 6 && e.result) td.className = "r-" + (/^member/.test(e.result) ? "member" : e.result);
        tr.appendChild(td);
      });
      tb.appendChild(tr);
    });
  }

  // ---- 操作 ----
  $("wlOn").onclick = function () { commit(function (w) { w.on = !w.on; }); };
  $("wlReset").onclick = function () {
    if (!confirm("この配信で迎えた人の記録を消します。次にコメントした人をもう一度迎えます。よろしいですか？")) return;
    post("/api/welcome/reset").then(function () { toast("リセットしました"); }, function () { toast("リセットできませんでした"); });
  };
  function test(kind, label, name) {
    return post("/api/welcome/test", { kind: kind, labelKey: label, name: name }).catch(function () { toast("テスト出力できませんでした"); });
  }
  document.querySelectorAll("[data-wltest]").forEach(function (b) {
    b.onclick = function () { test(b.dataset.wltest, b.dataset.label, $("wlTestName").value); };
  });
  $("wlTestMany").onclick = function () {
    var list = [["back", "", "シンデンマン"], ["first", "", "@kuu539"], ["member", "memberJoin", "白銀天狗 でかちち"], ["back", "", "War Thunder大好き陸RB専門おじさん@毎日配信"], ["first", "", "とても長い名前のリスナーさんですよろしくお願いしますThunderLover2026"]];
    list.forEach(function (x, i) { setTimeout(function () { test(x[0], x[1], x[2]); }, i * 150); });
  };
  document.querySelectorAll("[data-wlstep]").forEach(function (b) {
    b.onclick = function () {
      var k = b.dataset.wlstep, d = Number(b.dataset.d);
      commit(function (w) { w.settings[k] = Math.max(LIM[k][0], Math.min(LIM[k][1], w.settings[k] + d)); });
    };
  });
  document.querySelectorAll("#wlMode button").forEach(function (b) { b.onclick = function () { commit(function (w) { w.settings.imageMode = b.dataset.v; }); }; });
  document.querySelectorAll("#wlBack button").forEach(function (b) { b.onclick = function () { commit(function (w) { w.settings.backRule = b.dataset.v; }); }; });
  $("wlLabels").addEventListener("input", function (ev) {
    var k = ev.target.dataset && ev.target.dataset.wllabel; if (!k) return;
    var v = ev.target.value;
    commit(function (w) { w.settings.labels[k] = v; }, true);
  });
  $("wlLabels").addEventListener("focusout", function () { setTimeout(render, 0); });
  $("wlRegulars").addEventListener("input", function () {
    var v = $("wlRegulars").value.split("\n").map(function (s) { return s.trim(); }).filter(Boolean);
    commit(function (w) { w.regulars = v; }, true);
  });
  $("wlRegulars").addEventListener("blur", function () { setTimeout(render, 0); });
  $("wlLogClear").onclick = function () { post("/api/welcome/log/clear").catch(function () { toast("消せませんでした"); }); };

  // ---- 立ち絵の登録（告知スライドと同じ画像置き場に送る） ----
  var target = null;
  function upload(kind, file) {
    if (!file || !/^image\//.test(file.type)) return;
    fetch("/api/promo/image", { method: "POST", headers: { "Content-Type": file.type }, body: file })
      .then(function (r) {
        if (r.status === 413) throw new Error("10MB までの画像にしてください");
        if (!r.ok) throw new Error("画像を保存できませんでした");
        return r.json();
      })
      .then(function (d) { commit(function (w) { w.settings.images[kind] = d.name; }); toast("立ち絵を登録しました"); })
      .catch(function (e) { toast(e.message); });
  }
  document.querySelectorAll(".wl-img").forEach(function (box) {
    var kind = box.dataset.kind;
    box.addEventListener("click", function (ev) {
      if (ev.target.closest("[data-wldel]")) return;
      target = kind; $("wlFile").value = ""; $("wlFile").click();
    });
    box.addEventListener("keydown", function (ev) { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); target = kind; $("wlFile").click(); } });
    box.addEventListener("dragover", function (ev) { ev.preventDefault(); box.classList.add("over"); });
    box.addEventListener("dragleave", function () { box.classList.remove("over"); });
    box.addEventListener("drop", function (ev) {
      ev.preventDefault(); box.classList.remove("over");
      upload(kind, ev.dataTransfer.files && ev.dataTransfer.files[0]);
    });
    box.addEventListener("paste", function (ev) {
      var items = ev.clipboardData ? ev.clipboardData.items : [];
      for (var i = 0; i < items.length; i++) if (items[i].kind === "file") { ev.preventDefault(); ev.stopPropagation(); upload(kind, items[i].getAsFile()); return; }
    });
    box.querySelector("[data-wldel]").onclick = function () { commit(function (w) { w.settings.images[kind] = null; }); };
  });
  $("wlFile").addEventListener("change", function () { if (target) upload(target, $("wlFile").files[0]); });

  // ---- プレビュー ----
  function fit() {
    var w = $("wlPvWrap").clientWidth; if (!w) return;
    var s = w / 1920;
    $("wlPreview").style.transform = "scale(" + s + ")";
    $("wlPvWrap").style.height = Math.round(1080 * s) + "px";
  }
  window.sortieWelcomeFit = function () { fit(); showPreview(); };
  window.addEventListener("resize", fit);
  $("wlPreview").addEventListener("load", function () { fit(); showPreview(); });
  fit();

  // ---- URL ----
  $("wlUrl").textContent = location.origin + "/welcome";
  $("copyWlUrl").onclick = function () {
    (navigator.clipboard ? navigator.clipboard.writeText(location.origin + "/welcome") : Promise.reject()).then(function () { toast("URL をコピーしました"); }, function () { toast("コピーできませんでした"); });
  };
})();
