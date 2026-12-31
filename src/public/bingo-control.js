// 操作画面の「ビンゴ」タブ（control.html から読み込む）。
// n×n のマスに内容と「いま/目標」を入れ、/api/bingo に丸ごと保存する。配信側（/bingo）は /events で受け取って描き直す。
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var MIN = 2, MAX = 7, GOAL_MAX = 9999;

  function toast(msg) { var t = $("toast"); if (!t) return; t.textContent = msg; t.classList.add("show"); clearTimeout(toast.t); toast.t = setTimeout(function () { t.classList.remove("show"); }, 1800); }
  function blank() { return { text: "", cur: 0, goal: 1 }; }
  function filled(c) { return c.cur >= c.goal; }
  function lines(n) {
    var out = [], r, c, l;
    for (r = 0; r < n; r++) { l = []; for (c = 0; c < n; c++) l.push(r * n + c); out.push(l); }
    for (c = 0; c < n; c++) { l = []; for (r = 0; r < n; r++) l.push(r * n + c); out.push(l); }
    l = []; for (r = 0; r < n; r++) l.push(r * n + r); out.push(l);
    l = []; for (r = 0; r < n; r++) l.push(r * n + (n - 1 - r)); out.push(l);
    return out;
  }

  var bingo = null, brev = -1, inflight = 0, pending = null, saveT = null;

  // ---- サーバーとのやり取り ----
  function put() {
    clearTimeout(saveT); saveT = null;
    inflight++;
    return fetch("/api/bingo", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ bingo: bingo }) })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (d) { if (d.rev > brev) brev = d.rev; })
      .catch(function () { toast("保存できませんでした。アプリが起動しているか確認してください"); })
      .then(function () { inflight--; if (!inflight && pending) { var p = pending; pending = null; receive(p); } });
  }
  // 文字入力は打つたびに送らず、少し止まってから保存する
  function putLater() { clearTimeout(saveT); saveT = setTimeout(put, 300); }
  function commit(mut, later) {
    if (!bingo) { toast("読み込み中です"); return; }
    mut(bingo);
    render();
    if (later) putLater(); else put();
  }
  function receive(d) {
    if (inflight > 0 || saveT) { if (!pending || d.rev > pending.rev) pending = d; return; }
    if (d.rev < brev) return;
    brev = d.rev; bingo = d.bingo;
    render();
  }
  var es = window.sortieEvents || new EventSource("/events");
  es.addEventListener("bingo", function (ev) {
    var d; try { d = JSON.parse(ev.data); } catch (e) { return; }
    receive(d);
  });
  // 接続は操作画面の本体が先に作っているので、つないだ直後に届く最初の状態は、このファイルの読み込みが遅いと取りこぼす。
  // 最初の状態は自分で取りに行く（届かないとマスもマス数も空のまま止まる）
  function load(tries) {
    fetch("/api/bingo").then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (d) { if (!bingo) receive(d); })
      .catch(function () { if (!bingo && tries < 20) setTimeout(function () { load(tries + 1); }, 1000); });
  }
  load(0);

  // ---- 表示 ----
  function showPreview() {
    if (!bingo) return;
    try { $("bgPreview").contentWindow.postMessage({ type: "bingo-state", bingo: bingo }, location.origin); } catch (e) {}
  }
  function render() {
    if (!bingo) return;
    showPreview();
    var n = bingo.size, st = bingo.settings;
    $("bgShow").textContent = bingo.visible ? "表示中（隠す）" : "非表示（出す）";
    $("bgShow").classList.toggle("live", bingo.visible);

    var sz = $("bgSize");
    if (!sz.children.length) {
      for (var k = MIN; k <= MAX; k++) { var b = document.createElement("button"); b.dataset.v = k; b.textContent = k + "×" + k; sz.appendChild(b); }
    }
    Array.prototype.forEach.call(sz.children, function (b) { b.classList.toggle("on", Number(b.dataset.v) === n); });
    document.querySelectorAll("#bgStyle button").forEach(function (b) { b.classList.toggle("on", b.dataset.v === st.style); });
    document.querySelectorAll("#bgWeight button").forEach(function (b) { b.classList.toggle("on", Number(b.dataset.v) === st.weight); });
    $("bgWidth").textContent = st.width + "%";

    var onLine = {}, nLines = 0;
    lines(n).forEach(function (l) { if (l.every(function (i) { return filled(bingo.cells[i]); })) { nLines++; l.forEach(function (i) { onLine[i] = true; }); } });
    var nFilled = bingo.cells.filter(filled).length;
    $("bgInfo").textContent = "埋まったマス " + nFilled + " / " + n * n + "　揃ったライン " + nLines;

    var g = $("bgGrid");
    g.style.gridTemplateColumns = "repeat(" + n + ", minmax(0, 1fr))";
    if (g.children.length !== n * n) {
      g.innerHTML = "";
      for (var i = 0; i < n * n; i++) {
        var el = document.createElement("div");
        el.className = "bg-cell"; el.dataset.i = i;
        el.innerHTML = '<textarea placeholder="内容" maxlength="60"></textarea>' +
          '<div class="bg-cnt"><button data-d="-1" title="1 減らす">−</button><span class="cur"></span><button data-d="1" title="1 増やす">＋</button>' +
          '<span class="muted">/</span><input type="number" min="1" max="' + GOAL_MAX + '" title="目標の数"></div>';
        g.appendChild(el);
      }
    }
    bingo.cells.forEach(function (c, i) {
      var el = g.children[i];
      el.className = "bg-cell" + (onLine[i] ? " line" : filled(c) ? " fill" : "");
      var ta = el.querySelector("textarea"), gi = el.querySelector("input");
      // 入力中の欄は書き換えない（打っている途中の文字が消えないように）
      if (document.activeElement !== ta && ta.value !== c.text) ta.value = c.text;
      if (document.activeElement !== gi) gi.value = c.goal;
      el.querySelector(".cur").textContent = c.cur;
    });
  }

  // ---- 操作 ----
  $("bgShow").onclick = function () { commit(function (b) { b.visible = !b.visible; }); };
  $("bgSize").addEventListener("click", function (ev) {
    var v = ev.target.dataset && Number(ev.target.dataset.v); if (!v || !bingo || v === bingo.size) return;
    var from = bingo.size;
    // 小さくすると右と下のマスが消えるので、中身があれば確かめる
    var lost = bingo.cells.some(function (c, i) { return (Math.floor(i / from) >= v || i % from >= v) && (c.text || c.cur); });
    if (lost && !confirm(v + "×" + v + " にすると、右と下のはみ出すマスの内容が消えます。よろしいですか？")) return;
    commit(function (b) {
      b.cells = Array.from({ length: v * v }, function (_, i) {
        var r = Math.floor(i / v), c = i % v;
        return r < from && c < from ? b.cells[r * from + c] : blank();
      });
      b.size = v;
    });
  });
  $("bgReset").onclick = function () {
    if (!bingo || !confirm("すべてのマスの「いま」の数を 0 に戻します（内容と目標はそのまま）。よろしいですか？")) return;
    commit(function (b) { b.cells.forEach(function (c) { c.cur = 0; }); });
  };
  $("bgClear").onclick = function () {
    if (!bingo || !confirm("すべてのマスの内容・数を消します。よろしいですか？")) return;
    commit(function (b) { b.cells = b.cells.map(blank); });
  };
  $("bgGrid").addEventListener("click", function (ev) {
    var btn = ev.target.closest("button[data-d]"); if (!btn) return;
    var i = Number(btn.closest(".bg-cell").dataset.i), d = Number(btn.dataset.d);
    commit(function (b) { var c = b.cells[i]; c.cur = Math.max(0, Math.min(c.goal, c.cur + d)); });
  });
  $("bgGrid").addEventListener("input", function (ev) {
    var cell = ev.target.closest(".bg-cell"); if (!cell || !bingo) return;
    var i = Number(cell.dataset.i);
    if (ev.target.tagName === "TEXTAREA") {
      // 4 行目以降は入れさせない
      var rows = ev.target.value.split("\n");
      if (rows.length > 3) { ev.target.value = rows.slice(0, 3).join("\n"); }
      var v = ev.target.value;
      commit(function (b) { b.cells[i].text = v; }, true);
    } else if (ev.target.tagName === "INPUT") {
      var g = Math.round(Number(ev.target.value));
      if (!Number.isFinite(g) || g < 1) return;   // 空欄など（入力途中）は保存しない
      g = Math.min(GOAL_MAX, g);
      commit(function (b) { var c = b.cells[i]; c.goal = g; c.cur = Math.min(c.cur, g); }, true);
    }
  });
  // 入力欄から離れたら表示をサーバー側の整った値に合わせる
  $("bgGrid").addEventListener("focusout", function () { setTimeout(render, 0); });
  document.querySelectorAll("#bgStyle button").forEach(function (b) {
    b.onclick = function () { commit(function (x) { x.settings.style = b.dataset.v; }); };
  });
  document.querySelectorAll("#bgWeight button").forEach(function (b) {
    b.onclick = function () { commit(function (x) { x.settings.weight = Number(b.dataset.v); }); };
  });
  document.querySelectorAll("[data-bgw]").forEach(function (b) {
    b.onclick = function () { commit(function (x) { x.settings.width = Math.max(20, Math.min(100, x.settings.width + Number(b.dataset.bgw))); }); };
  });

  // ---- プレビュー ----
  function fit() {
    var w = $("bgPvWrap").clientWidth; if (!w) return;
    var s = w / 1920;
    $("bgPreview").style.transform = "scale(" + s + ")";
    $("bgPvWrap").style.height = Math.round(1080 * s) + "px";
  }
  window.sortieBingoFit = function () { fit(); showPreview(); };
  window.addEventListener("resize", fit);
  $("bgPreview").addEventListener("load", function () { fit(); showPreview(); });
  fit();

  // ---- URL ----
  $("bgUrl").textContent = location.origin + "/bingo";
  $("copyBgUrl").onclick = function () {
    (navigator.clipboard ? navigator.clipboard.writeText(location.origin + "/bingo") : Promise.reject()).then(function () { toast("URL をコピーしました"); }, function () { toast("コピーできませんでした"); });
  };
})();
