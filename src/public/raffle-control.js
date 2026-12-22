// 操作画面の「抽選会」タブ（control.html から読み込む）。
// 参加者・景品・当選者リスト・設定を編集して /api/raffle に丸ごと保存する。
// 抽選・当選済みの管理・ログはサーバー側で行う（ホットキーからも回すため）。
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var MAX = 200, NAME_MAX = 40;

  function toast(msg) { var t = $("toast"); if (!t) return; t.textContent = msg; t.classList.add("show"); clearTimeout(toast.t); toast.t = setTimeout(function () { t.classList.remove("show"); }, 1800); }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function key(name) { return String(name).toLowerCase().replace(/\s+/g, ""); }
  function clean(name) { return String(name || "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, NAME_MAX); }
  function pad(n) { return String(n).padStart(2, "0"); }
  function timeText(at) { var d = new Date(at); return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) + " " + pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":" + pad(d.getSeconds()); }
  function tabActive() { var p = $("tab-raffle"); return p && !p.hidden; }

  var raffle = null, rrev = -1, inflight = 0, pending = null, spin = null, skew = 0, hkStatus = null;
  function now() { return Date.now() + skew; }
  function spinning() { return !!(spin && now() < spin.at + spin.spinMs); }

  // ---- サーバーとのやり取り ----
  function put() {
    inflight++;
    return fetch("/api/raffle", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ raffle: raffle }) })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (d) { if (d.rev > rrev) rrev = d.rev; })
      .catch(function () { toast("保存できませんでした。アプリが起動しているか確認してください"); })
      .then(function () { inflight--; if (!inflight && pending) { var p = pending; pending = null; receive(p); } });
  }
  function post(url, body) {
    return fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) })
      .then(function (r) { if (!r.ok) return r.text().then(function (t) { var e = new Error(t); e.status = r.status; throw e; }); return r.json(); });
  }
  function commit(mut) {
    if (!raffle) { toast("読み込み中です"); return; }
    mut(raffle);
    render();
    put();
  }
  var saveT = null;
  function commitLater(mut) {   // 文字入力は少しまとめて保存する
    if (!raffle) return;
    mut(raffle);
    clearTimeout(saveT);
    saveT = setTimeout(function () { saveT = null; render(); put(); }, 300);
  }
  function receive(d) {
    spin = d.spin || spin;
    if (inflight > 0) { if (!pending || d.rev > pending.rev) pending = d; drawTop(); drawLog(); drawEntries(); return; }
    if (d.rev < rrev) return;
    rrev = d.rev; raffle = d.raffle;
    window.sortieRaffleHotkey = raffle.settings.hotkey;
    render();
  }
  // 接続は操作画面のものを使い回す（ブラウザは同じサーバーへの同時接続が 6 本までのため）。
  // プレビューの iframe にも自分では接続させず、ここから postMessage で届ける
  var es = window.sortieEvents || new EventSource("/events");
  var lastRaw = null;
  function forward(event, data) {
    ["rfPreview", "rfListPreview"].forEach(function (id) {
      var f = $(id);
      try { if (f && f.contentWindow) f.contentWindow.postMessage({ type: "sortie-sse", event: event, data: data }, location.origin); } catch (e) {}
    });
  }
  ["rfPreview", "rfListPreview"].forEach(function (id) {
    $(id).addEventListener("load", function () { if (lastRaw) forward("raffle", lastRaw); });
  });
  es.addEventListener("raffle", function (ev) {
    lastRaw = ev.data; forward("raffle", ev.data);
    var d; try { d = JSON.parse(ev.data); } catch (e) { return; }
    if (typeof d.now === "number") skew = d.now - Date.now();
    // 当選・ログ・リストの表示はサーバーだけが変えるので、保存中でもすぐ反映する
    if (raffle && inflight > 0) {
      var won = {}; d.raffle.entries.forEach(function (e) { won[e.id] = e.won; });
      raffle.entries.forEach(function (e) { if (e.id in won) e.won = won[e.id]; });
      raffle.log = d.raffle.log; raffle.list.visible = d.raffle.list.visible;
      var given = {}; d.raffle.prizes.forEach(function (x) { given[x.id] = x.given; });
      raffle.prizes.forEach(function (x) { if (x.id in given) x.given = Math.min(x.count, given[x.id]); });
      raffle.current = d.raffle.current;
    }
    receive(d);
  });
  es.addEventListener("raffle-spin", function (ev) {
    forward("raffle-spin", ev.data);
    var d; try { d = JSON.parse(ev.data); } catch (e) { return; }
    spin = d; drawTop();
    // 止まったら結果とログを出す（止まる前に操作画面で結果が見えないように）
    setTimeout(function () { drawTop(); drawLog(); drawEntries(); drawPrizes(); }, d.spinMs + 100);
  });

  // ---- 表示 ----
  function visibleLog() {
    // 回っている最中の結果はまだ出さない
    return raffle.log.filter(function (l) { return !(spinning() && l.at === spin.at); });
  }
  function drawTop() {
    if (!raffle) return;
    var st = raffle.settings, left = raffle.entries.filter(function (e) { return !e.won || (spinning() && e.id === spin.id); }).length;
    var b = $("rfOn");
    b.classList.toggle("on", st.on);
    b.textContent = st.on ? "配信に表示: オン" : "配信に表示: オフ";
    var cp = raffle.prizes.filter(function (x) { return x.id === raffle.current; })[0];
    $("rfInfo").textContent = "抽選対象 " + left + " 人" + (raffle.prizes.length ? "　次の景品: " + (cp ? cp.name : "なし（残っていません）") : "") + (st.hotkey ? "　ホットキー " + st.hotkey : "");
    var sb = $("rfSpin");
    sb.classList.toggle("busy", spinning());
    var noPrize = raffle.prizes.length > 0 && !raffle.current && !spinning();
    sb.disabled = spinning() || !left || !st.on || noPrize;
    var last = $("rfLast");
    if (spinning()) last.innerHTML = "回転中…";
    else if (spin) last.innerHTML = "当選: <b>" + esc(spin.name) + "</b>" + (spin.prize ? "　景品: " + esc(spin.prize) : "");
    else last.textContent = "";
  }
  function drawEntries() {
    if (!raffle) return;
    var list = $("rfEntries");
    if (list.contains(document.activeElement) && document.activeElement.tagName === "INPUT") return;   // 名前の修正中は作り直さない
    var hide = spinning() ? spin.id : null;
    list.innerHTML = raffle.entries.map(function (e) {
      var won = e.won && e.id !== hide;
      return '<li data-id="' + e.id + '" class="' + (won ? "won" : "") + '"><span class="nm" title="ダブルクリックで修正">' + esc(e.name) + "</span>" +
        (won ? '<button data-rfop="unwon" title="抽選対象に戻す">戻す</button>' : '<button data-rfop="won" title="当選済みにする（抽選から外す）">除外</button>') +
        '<button data-rfop="del" title="削除">✕</button></li>';
    }).join("");
    var w = raffle.entries.filter(function (e) { return e.won && e.id !== hide; }).length;
    $("rfCount").textContent = raffle.entries.length + " 人（当選済 " + w + "）";
  }
  function drawLog() {
    if (!raffle) return;
    var l = visibleLog();
    $("rfLogN").textContent = l.length ? l.length + " 件" : "";
    $("rfLog").innerHTML = l.slice().reverse().map(function (x) {
      return '<li><span class="t">' + timeText(x.at) + '</span><span>' + esc(x.name) + '</span><span class="pz">' + esc(x.prize || "（景品なし）") + "</span></li>";
    }).join("") || '<li class="muted" style="display:block">まだ抽選していません</li>';
  }
  function drawPrizes() {
    if (!raffle) return;
    var ol = $("rfPrizes");
    if (ol.contains(document.activeElement) && document.activeElement.tagName === "INPUT") return;   // 入力中は作り直さない
    // 回っている間は、回したときの景品を「今」として、当たった分はまだ減らさずに見せる
    var sp = spinning() ? spin : null;
    var cur = sp ? sp.prizeId : raffle.current;
    var n = raffle.prizes.length;
    ol.innerHTML = raffle.prizes.map(function (x, i) {
      var given = sp && x.id === sp.prizeId ? Math.max(0, x.given - 1) : x.given;
      var left = x.count - given;
      return '<li data-pz="' + x.id + '" class="' + (x.id === cur ? "cur" : left <= 0 ? "done" : "") + '">' +
        '<button class="curb" data-pzop="cur" title="次にこの景品を回す">▶</button>' +
        '<input type="text" maxlength="40" data-pzname value="' + esc(x.name) + '" placeholder="景品の名前">' +
        '<span class="lab">個数</span><span class="stepper"><button data-pzop="count:-1">−</button><output>' + x.count + '</output><button data-pzop="count:1">＋</button></span>' +
        '<span class="lab">残り</span><span class="stepper"><button data-pzop="left:-1">−</button><output>' + Math.max(0, left) + '</output><button data-pzop="left:1">＋</button></span>' +
        '<button data-pzop="up"' + (i ? "" : " disabled") + ' title="上へ">▲</button><button data-pzop="down"' + (i < n - 1 ? "" : " disabled") + ' title="下へ">▼</button>' +
        '<button data-pzop="del" title="削除">✕</button></li>';
    }).join("") || '<li class="muted" style="display:block">景品がありません（なしでも回せます。その場合ログの景品は空になります）</li>';
  }
  function setVal(id, v) { var e = $(id); if (document.activeElement !== e && e.value !== v) e.value = v; }
  function render() {
    if (!raffle) return;
    var st = raffle.settings;
    drawTop(); drawEntries(); drawLog(); drawPrizes();
    setVal("rfListTitle", raffle.list.title);
    setVal("rfListText", raffle.list.text);
    var ls = $("rfListShow");
    ls.classList.toggle("on", raffle.list.visible);
    ls.textContent = raffle.list.visible ? "● 表示中（クリックで隠す）" : "○ 非表示（クリックで表示）";
    $("rfSpinSec").textContent = st.spinSec + " 秒";
    $("rfVol").textContent = st.volume;
    $("rfSound").classList.toggle("on", st.sound); $("rfSound").textContent = st.sound ? "効果音: オン" : "効果音: オフ";
    $("rfCheer").classList.toggle("on", st.cheer); $("rfCheer").textContent = st.cheer ? "当選時の歓声: オン" : "当選時の歓声: オフ";
    drawHotkey();
  }
  setInterval(function () { if (raffle && tabActive()) drawTop(); }, 500);

  // ---- プレビューの大きさ ----
  function fitOne(wrap, frame) {
    var w = $(wrap).clientWidth; if (!w) return;
    var s = w / 1920;
    $(frame).style.transform = "scale(" + s + ")";
    $(wrap).style.height = Math.round(1080 * s) + "px";
  }
  function fit() { fitOne("rfPvWrap", "rfPreview"); fitOne("rfLpvWrap", "rfListPreview"); }
  window.sortieRaffleFit = fit;
  window.addEventListener("resize", fit);
  $("rfPreview").addEventListener("load", fit);
  if (tabActive()) fit();

  // ---- 回す ----
  $("rfSpin").onclick = function () {
    if (!raffle) return;
    var b = $("rfSpin"); b.disabled = true;
    (function wait() {
      if (inflight) { setTimeout(wait, 50); return; }
      post("/api/raffle/spin", {}).catch(function (e) {
        toast(e.message === "no entries" ? "抽選できる人がいません（全員当選済みか、参加者がいません）" : e.message === "no prizes" ? "景品が残っていません（個数か残りを増やしてください）" : e.message === "off" ? "「配信に表示」がオフです" : e.message === "spinning" ? "回転中です" : "回せませんでした");
      }).then(drawTop);
    })();
  };
  $("rfOn").onclick = function () { commit(function (r) { r.settings.on = !r.settings.on; }); };

  // ---- 景品 ----
  function pzById(r, id) { return r.prizes.filter(function (x) { return x.id === id; })[0]; }
  $("rfPzAdd").onclick = function () {
    if (!raffle) return;
    if (raffle.prizes.length >= 12) { toast("景品は 12 種類までです"); return; }
    var id = "p" + uid();
    commit(function (r) { r.prizes.push({ id: id, name: "景品 " + (r.prizes.length + 1), count: 1, given: 0 }); if (!r.current) r.current = id; });
    var inp = document.querySelector('#rfPrizes [data-pz="' + id + '"] input');
    if (inp) { inp.focus(); inp.select(); }
  };
  $("rfPrizes").addEventListener("input", function (ev) {
    var t = ev.target; if (!t.hasAttribute("data-pzname")) return;
    var id = t.closest("li").dataset.pz, v = clean(t.value);
    if (!v) return;   // 空のままでは保存しない（消すときは ✕）
    commitLater(function (r) { var x = pzById(r, id); if (x) x.name = v; });
  });
  $("rfPrizes").addEventListener("focusout", function () { setTimeout(drawPrizes, 0); });
  $("rfPrizes").addEventListener("click", function (ev) {
    var b = ev.target.closest("[data-pzop]"); if (!b || !raffle) return;
    var id = b.closest("li").dataset.pz, op = b.dataset.pzop;
    if (spinning() && op !== "up" && op !== "down") { toast("回転中です。止まってから操作してください"); return; }
    var x = pzById(raffle, id); if (!x) return;
    if (op === "left:-1" || op === "left:1") {
      var g = x.given + (op === "left:1" ? -1 : 1);
      post("/api/raffle/prize", { id: id, given: Math.max(0, Math.min(x.count, g)) }).catch(function () { toast("変更できませんでした"); });
      return;
    }
    commit(function (r) {
      var i = r.prizes.indexOf(pzById(r, id)), p = r.prizes[i];
      if (op === "cur") r.current = id;
      else if (op === "count:-1") { p.count = Math.max(1, p.count - 1); p.given = Math.min(p.given, p.count); }
      else if (op === "count:1") p.count = Math.min(99, p.count + 1);
      else if (op === "up" && i > 0) { r.prizes.splice(i, 1); r.prizes.splice(i - 1, 0, p); }
      else if (op === "down" && i < r.prizes.length - 1) { r.prizes.splice(i, 1); r.prizes.splice(i + 1, 0, p); }
      else if (op === "del") { r.prizes.splice(i, 1); if (r.current === id) r.current = null; }
    });
  });

  // ---- 参加者 ----
  function parseNames(text) { return String(text).split(/\r?\n/).map(clean).filter(Boolean); }
  function addNames(names, replace) {
    var added = 0, skipped = 0;
    commit(function (r) {
      if (replace) r.entries = [];
      var have = {}; r.entries.forEach(function (e) { have[key(e.name)] = true; });
      names.forEach(function (n) {
        if (have[key(n)]) { skipped++; return; }
        if (r.entries.length >= MAX) { skipped++; return; }
        have[key(n)] = true; r.entries.push({ id: uid() + added, name: n, won: false }); added++;
      });
    });
    return { added: added, skipped: skipped };
  }
  $("rfAdd").onclick = function () {
    var names = parseNames($("rfPaste").value);
    if (!names.length) { toast("名前を入力してください"); return; }
    var r = addNames(names, false);
    $("rfPaste").value = "";
    toast(r.added + " 人を追加しました" + (r.skipped ? "（" + r.skipped + " 人は登録済みか上限のため追加せず）" : ""));
  };
  var armed = {};
  function twice(id, label, fn) {   // 消す操作は 2 回押しで確定
    var b = $(id);
    b.onclick = function () {
      if (armed[id]) { clearTimeout(armed[id]); armed[id] = 0; b.textContent = label; fn(); return; }
      b.textContent = "もう一度押すと実行"; armed[id] = setTimeout(function () { armed[id] = 0; b.textContent = label; }, 2500);
    };
  }
  twice("rfReplace", $("rfReplace").textContent, function () {
    var names = parseNames($("rfPaste").value);
    if (!names.length) { toast("名前を入力してください"); return; }
    var r = addNames(names, true);
    $("rfPaste").value = "";
    toast(r.added + " 人に入れ替えました");
  });
  twice("rfClear", "全員削除", function () { commit(function (r) { r.entries = []; }); toast("参加者を全員削除しました"); });
  twice("rfResetWon", "当選済みを全員戻す", function () { post("/api/raffle/won", { all: false }).then(function () { toast("全員を抽選対象に戻しました"); }, function () { toast("戻せませんでした"); }); });
  $("rfEntries").addEventListener("click", function (ev) {
    var b = ev.target.closest("[data-rfop]"); if (!b) return;
    var id = b.closest("li").dataset.id, op = b.dataset.rfop;
    if (op === "del") { commit(function (r) { r.entries = r.entries.filter(function (e) { return e.id !== id; }); }); return; }
    if (spinning() && id === spin.id) { toast("回転中の当選者です。止まってから操作してください"); return; }
    post("/api/raffle/won", { id: id, won: op === "won" }).catch(function () { toast("変更できませんでした"); });
  });
  $("rfEntries").addEventListener("dblclick", function (ev) {
    var nm = ev.target.closest(".nm"); if (!nm) return;
    var li = nm.closest("li"), id = li.dataset.id;
    var e = raffle.entries.filter(function (x) { return x.id === id; })[0]; if (!e) return;
    var inp = document.createElement("input");
    inp.type = "text"; inp.maxLength = NAME_MAX; inp.value = e.name; inp.style.cssText = "flex:1 1 auto;width:0;font-size:13px;padding:2px 6px";
    nm.replaceWith(inp); inp.focus(); inp.select();
    var done = false;
    function end(save) {
      if (done) return; done = true;
      var v = clean(inp.value);
      inp.blur();
      if (save && v && v !== e.name) commit(function () { e.name = v; }); else drawEntries();
    }
    inp.addEventListener("keydown", function (k) { if (k.key === "Enter") end(true); else if (k.key === "Escape") end(false); });
    inp.addEventListener("blur", function () { end(true); });
  });

  // ---- ログ ----
  $("rfLogCopy").onclick = function () {
    if (!raffle) return;
    var text = visibleLog().map(function (l) { return timeText(l.at) + "\t" + l.name + "\t" + (l.prize || "（景品なし）"); }).join("\n");
    if (!text) { toast("ログがありません"); return; }
    (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(function () { toast("ログをコピーしました"); }, function () { toast("コピーできませんでした"); });
  };
  twice("rfLogClear", "ログを消す", function () { post("/api/raffle/log/clear", {}).then(function () { toast("ログを消しました"); }, function () { toast("消せませんでした"); }); });

  // ---- 当選者リスト ----
  $("rfListShow").onclick = function () { post("/api/raffle/list", {}).catch(function () { toast("切り替えられませんでした"); }); };
  $("rfListTitle").addEventListener("input", function () { var v = $("rfListTitle").value; commitLater(function (r) { r.list.title = v.slice(0, 30); }); });
  $("rfListText").addEventListener("input", function () { var v = $("rfListText").value; commitLater(function (r) { r.list.text = v; }); });
  $("rfListFromLog").onclick = function () {
    if (!raffle) return;
    var l = visibleLog();
    if (!l.length) { toast("ログがありません"); return; }
    var text = l.map(function (x) { return x.name + (x.prize ? " ／ " + x.prize : ""); }).join("\n");
    $("rfListText").value = text;
    commit(function (r) { r.list.text = text; });
    toast("ログから " + l.length + " 行を入れました。必要なら手で直してください");
  };

  // ---- 設定 ----
  var LIM = { spinSec: [3, 20], volume: [0, 100] };
  document.querySelectorAll("[data-rfset]").forEach(function (b) {
    b.onclick = function () {
      var p = b.dataset.rfset.split(":"), k = p[0], d = Number(p[1]);
      commit(function (r) { r.settings[k] = Math.max(LIM[k][0], Math.min(LIM[k][1], r.settings[k] + d)); });
    };
  });
  $("rfSound").onclick = function () { commit(function (r) { r.settings.sound = !r.settings.sound; }); };
  $("rfCheer").onclick = function () { commit(function (r) { r.settings.cheer = !r.settings.cheer; }); };

  // ---- ホットキー（回す） ----
  var capturing = false;
  function drawHotkey() {
    if (!raffle) return;
    var k = raffle.settings.hotkey, inp = $("rfHk"), td = $("rfHkSt");
    window.sortieRaffleHotkey = k;
    if (!capturing) inp.value = k || "（なし）";
    var info = hkStatus && hkStatus.raffleSpin;
    if (!window.sortieApp) { td.className = "hk-st"; td.textContent = ""; return; }
    if (!k) { td.className = "hk-st"; td.textContent = "割り当てなし"; return; }
    if (!info || info.key !== k) { td.className = "hk-st"; td.textContent = "登録中…"; return; }
    td.className = "hk-st " + (info.ok ? "ok" : "ng");
    td.textContent = info.ok ? "✓ 有効" : "✕ 他のアプリが使用中";
  }
  var CODE_KEY = { Minus: "-", Equal: "=", BracketLeft: "[", BracketRight: "]", Backslash: "\\", Semicolon: ";", Quote: "'", Comma: ",", Period: ".", Slash: "/", Backquote: "`",
    ArrowUp: "Up", ArrowDown: "Down", ArrowLeft: "Left", ArrowRight: "Right", Home: "Home", End: "End", PageUp: "PageUp", PageDown: "PageDown", Insert: "Insert", Delete: "Delete",
    Backspace: "Backspace", Tab: "Tab", Space: "Space", NumpadAdd: "numadd", NumpadSubtract: "numsub", NumpadMultiply: "nummult", NumpadDivide: "numdiv", NumpadDecimal: "numdec" };
  function accelOf(ev) {
    var code = ev.code, m, k = null;
    if ((m = /^Key([A-Z])$/.exec(code))) k = m[1];
    else if ((m = /^Digit([0-9])$/.exec(code))) k = m[1];
    else if ((m = /^Numpad([0-9])$/.exec(code))) k = "num" + m[1];
    else if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) k = code;
    else k = CODE_KEY[code] || null;
    if (!k) return null;
    var mods = [];
    if (ev.ctrlKey) mods.push("Ctrl");
    if (ev.altKey) mods.push("Alt");
    if (ev.shiftKey) mods.push("Shift");
    if (ev.metaKey) mods.push("Super");
    return { accel: mods.concat(k).join("+"), hasMod: mods.length > 0, fkey: /^F\d+$/.test(k) };
  }
  function otherHotkeys() {
    // 他の機能に割り当て済みのキー（重なると片方しか動かないため）
    var j = function (u) { return fetch(u).then(function (r) { return r.json(); }); };
    return Promise.all([
      j("/api/counter").then(function (d) { var h = d.counter.settings.hotkeys, o = {}; for (var k in h) if (h[k]) o[h[k]] = "勝敗カウンター"; return o; }),
      j("/api/slot").then(function (d) { var o = {}; if (d.slot.settings.hotkey) o[d.slot.settings.hotkey] = "スロット告知"; return o; }),
      j("/api/teams").then(function (d) { var o = {}; if (d.teams.settings.hotkey) o[d.teams.settings.hotkey] = "組み分け"; return o; }),
    ]).then(function (a) { return Object.assign({}, a[0], a[1], a[2]); }, function () { return {}; });
  }
  (function () {
    var inp = $("rfHk");
    function stop() {
      if (!capturing) return;
      capturing = false; inp.classList.remove("capturing");
      if (window.sortieApp && window.sortieApp.pauseHotkeys) window.sortieApp.pauseHotkeys(false);
      drawHotkey();
    }
    inp.addEventListener("focus", function () {
      capturing = true; inp.classList.add("capturing"); inp.value = "キーを押してください…";
      if (window.sortieApp && window.sortieApp.pauseHotkeys) window.sortieApp.pauseHotkeys(true);
    });
    inp.addEventListener("blur", stop);
    inp.addEventListener("keydown", function (ev) {
      ev.preventDefault(); ev.stopPropagation();
      if (["Control", "Alt", "Shift", "Meta"].indexOf(ev.key) >= 0) return;
      if (!ev.ctrlKey && !ev.altKey && !ev.shiftKey && !ev.metaKey) {
        if (ev.key === "Escape") { inp.blur(); return; }
        if (ev.key === "Backspace" || ev.key === "Delete") { commit(function (r) { r.settings.hotkey = ""; }); inp.blur(); return; }
      }
      var a = accelOf(ev);
      if (!a) { toast("このキーは使えません"); return; }
      if (!a.hasMod && !a.fkey) { toast("Ctrl / Alt / Shift のどれかと組み合わせてください（F1〜F24 は単独でも可）"); return; }
      inp.blur();
      otherHotkeys().then(function (o) {
        if (o[a.accel]) { toast(a.accel + " は" + o[a.accel] + "に割り当て済みです"); return; }
        commit(function (r) { r.settings.hotkey = a.accel; });
      });
    });
    if (window.sortieApp && window.sortieApp.getHotkeyStatus) {
      window.sortieApp.getHotkeyStatus().then(function (s) { hkStatus = s; drawHotkey(); });
      window.sortieApp.onHotkeyStatus(function (s) { hkStatus = s; drawHotkey(); });
    } else {
      document.addEventListener("keydown", function (ev) {
        if (!raffle || capturing || !raffle.settings.hotkey) return;
        var a = accelOf(ev);
        if (a && a.accel === raffle.settings.hotkey) { ev.preventDefault(); $("rfSpin").click(); }
      }, true);
    }
  })();

  // ---- URL ----
  $("rfUrl").textContent = location.origin + "/raffle";
  $("rfListUrl").textContent = location.origin + "/raffle-list";
  document.querySelectorAll("[data-rfcopy]").forEach(function (b) {
    b.onclick = function () {
      var url = $(b.dataset.rfcopy).textContent;
      (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject()).then(function () { toast("URL をコピーしました"); }, function () { toast("コピーできませんでした"); });
    };
  });
})();
