// 操作画面の「組み分け」タブ（control.html から読み込む）。
// ★チーム（青）/ ✚チーム（赤）/ 未割り当て の 3 つのリストを編集し、/api/teams に丸ごと保存する。
// 表示/非表示とランダム振り分けはサーバー側で行う（ホットキーからも動かすため）。
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var LIMIT = 64, NAME_MAX = 32;
  var TEAM_LABEL = { star: "★", plus: "✚", none: "未割り当て" };

  function toast(msg) { var t = $("toast"); if (!t) return; t.textContent = msg; t.classList.add("show"); clearTimeout(toast.t); toast.t = setTimeout(function () { t.classList.remove("show"); }, 1800); }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function key(name) { return String(name).toLowerCase().replace(/\s+/g, ""); }
  function clean(name) { return String(name || "").replace(/[\u0000-\u001f\u007f]/g, "").replace(/\s+/g, " ").trim().slice(0, NAME_MAX); }
  function loadLocal(k, d) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
  function saveLocal(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function tabActive() { var p = $("tab-teams"); return p && !p.hidden; }

  var teams = null, trev = -1, inflight = 0, pending = null, hkStatus = null;

  // ---- サーバーとのやり取り ----
  function put() {
    inflight++;
    return fetch("/api/teams", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ teams: teams }) })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (d) { if (d.rev > trev) trev = d.rev; })
      .catch(function () { toast("保存できませんでした。アプリが起動しているか確認してください"); })
      .then(function () { inflight--; if (!inflight && pending) { var p = pending; pending = null; receive(p); } });
  }
  function post(url, body) {
    return fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); });
  }
  function commit(mut) {
    if (!teams) { toast("読み込み中です"); return; }
    mut(teams);
    render();
    put();
  }
  function receive(d) {
    if (inflight > 0) { if (!pending || d.rev > pending.rev) pending = d; return; }
    if (d.rev < trev) return;
    trev = d.rev; teams = d.teams;
    window.sortieTeamsHotkey = teams.settings.hotkey;
    render();
  }
  var es = new EventSource("/events");
  es.addEventListener("teams", function (ev) {
    var d; try { d = JSON.parse(ev.data); } catch (e) { return; }
    // 表示/非表示はホットキーからも変わるので、保存中でもすぐ反映する
    if (teams && inflight > 0) { teams.settings.visible = d.teams.settings.visible; drawTop(); showPreview(); }
    receive(d);
  });

  // ---- 表示 ----
  function byTeam(t) { return teams.members.filter(function (m) { return m.team === t; }); }
  function counts() {
    var st = teams.settings, n = teams.members.length;
    return st.auto ? { star: Math.ceil(n / 2), plus: Math.floor(n / 2) } : { star: st.starCount, plus: st.plusCount };
  }

  function drawTop() {
    var st = teams.settings, b = $("tmShow");
    b.classList.toggle("on", st.visible);
    b.textContent = st.visible ? "● 表示中（クリックで隠す）" : "○ 非表示（クリックで表示）";
    $("tmHkInfo").textContent = st.hotkey ? "ホットキー " + st.hotkey : "";
    document.querySelectorAll("#tmDesigns [data-tdesign]").forEach(function (x) { x.classList.toggle("on", x.dataset.tdesign === st.design); });
  }

  function itemHtml(m) {
    var ops;
    if (m.team === "none") {
      ops = '<button class="go-star" data-top="star" title="★チームへ">★</button><button class="go-plus" data-top="plus" title="✚チームへ">✚</button>';
    } else {
      ops = '<button data-top="pin" class="' + (m.fixed ? "pin-on" : "") + '" title="ランダム振り分けでこのチームに固定">📌' + (m.fixed ? "固定" : "") + "</button>" +
        '<button data-top="swap" title="' + (m.team === "star" ? "✚" : "★") + 'チームへ">⇄</button>' +
        '<button data-top="none" title="未割り当てに戻す">↩</button>';
    }
    return '<li draggable="true" data-id="' + m.id + '" class="' + (m.fixed ? "fixed" : "") + '"><span class="nm" title="ダブルクリックで修正">' + esc(m.name) + "</span>" + ops +
      '<button class="del" data-top="del" title="削除">✕</button></li>';
  }

  var editing = null;   // 名前を修正中のメンバー id
  function drawLists() {
    // 名前を修正中は作り直さない（打っている文字が消えるため）。人数だけ更新する
    if (!editing) ["star", "plus", "none"].forEach(function (t) {
      var ol = document.querySelector('[data-tlist="' + t + '"]');
      var list = byTeam(t);
      ol.innerHTML = list.length ? list.map(itemHtml).join("") : '<li class="empty muted" draggable="false">' + (t === "none" ? "未割り当ての人はいません" : "ここにドラッグ／上の欄から追加") + "</li>";
    });
    $("tmStarN").textContent = byTeam("star").length + "人";
    $("tmPlusN").textContent = byTeam("plus").length + "人";
    $("tmNoneN").textContent = "（" + byTeam("none").length + "人）";
  }

  function drawRandom() {
    var st = teams.settings, c = counts();
    var a = $("tmAuto");
    a.classList.toggle("on", st.auto);
    a.textContent = st.auto ? "人数: 自動 1:1" : "人数: 指定";
    var sc = $("tmStarCount"), pc = $("tmPlusCount");
    if (document.activeElement !== sc) sc.value = c.star;
    if (document.activeElement !== pc) pc.value = c.plus;
    sc.disabled = pc.disabled = st.auto;
    var fs = teams.members.filter(function (m) { return m.fixed && m.team === "star"; }).length;
    var fp = teams.members.filter(function (m) { return m.fixed && m.team === "plus"; }).length;
    var n = teams.members.length, over = Math.max(0, n - Math.max(c.star, fs) - Math.max(c.plus, fp));
    $("tmRandHelp").textContent = "全 " + n + " 人（両チーム＋未割り当て）を ★" + c.star + " ／ ✚" + c.plus + " に振り分けます。" +
      (fs || fp ? "📌固定: ★" + fs + "人・✚" + fp + "人はそのまま。" : "") +
      (over ? "枠に入らない " + over + " 人は未割り当てに残ります。" : "") +
      (st.auto ? "（奇数のときは★が 1 人多くなります）" : "");
    $("tmShuffle").disabled = !n;
  }

  function drawNames() {
    var sn = $("tmStarName"), pn = $("tmPlusName");
    if (document.activeElement !== sn) sn.value = teams.settings.starName;
    if (document.activeElement !== pn) pn.value = teams.settings.plusName;
  }

  function render() {
    if (!teams) return;
    drawTop(); drawNames(); drawLists(); drawRandom(); drawHotkey(); drawCands();
    showPreview();
  }

  // ---- プレビュー ----
  function showPreview() {
    if (!teams) return;
    try { $("tpreview").contentWindow.postMessage({ type: "teams-state", teams: teams }, location.origin); } catch (e) {}
  }
  function fit() {
    var w = $("tpvWrap").clientWidth; if (!w) return;
    var s = w / 1920;
    $("tpreview").style.transform = "scale(" + s + ")";
    $("tpvWrap").style.height = Math.round(1080 * s) + "px";
  }
  window.sortieTeamsFit = function () { fit(); showPreview(); };
  window.addEventListener("resize", fit);
  $("tpreview").addEventListener("load", function () { fit(); showPreview(); });
  if (tabActive()) fit();

  // ---- 上の操作 ----
  $("tmShow").onclick = function () {
    post("/api/teams/toggle", {}).catch(function () { toast("切り替えられませんでした"); });
  };
  document.querySelectorAll("#tmDesigns [data-tdesign]").forEach(function (b) {
    b.onclick = function () { commit(function (t) { t.settings.design = b.dataset.tdesign; }); };
  });
  function nameInput(inp, k) {
    inp.addEventListener("input", function () {
      // 打っている途中もプレビューと配信に出す（少し待ってから保存）
      clearTimeout(inp.t);
      inp.t = setTimeout(function () { commit(function (t) { t.settings[k] = clean(inp.value).slice(0, 16); }); }, 250);
    });
    inp.addEventListener("keydown", function (ev) { if (ev.key === "Enter") inp.blur(); });
  }
  nameInput($("tmStarName"), "starName");
  nameInput($("tmPlusName"), "plusName");
  $("tmSwapNames").onclick = function () { commit(function (t) { var a = t.settings.starName; t.settings.starName = t.settings.plusName; t.settings.plusName = a; }); };
  $("tmUnpinAll").onclick = function () { commit(function (t) { t.members.forEach(function (m) { m.fixed = false; }); }); };
  $("tmClearTeams").onclick = function () {
    if (!teams || !teams.members.some(function (m) { return m.team !== "none"; })) { toast("チームに人がいません"); return; }
    commit(function (t) { t.members.forEach(function (m) { m.team = "none"; m.fixed = false; }); });
  };
  $("tmClearNone").onclick = function () {
    var n = teams ? byTeam("none").length : 0;
    if (!n) { toast("未割り当ては空です"); return; }
    if (!confirm("未割り当ての " + n + " 人を削除しますか？")) return;
    commit(function (t) { t.members = t.members.filter(function (m) { return m.team !== "none"; }); });
  };

  // ---- 手入力で追加 ----
  // 戻り値: 追加した人数。同じ名前がいるときはその人は飛ばす
  function addNames(names, team) {
    var added = 0, dup = [], full = false;
    commit(function (t) {
      var have = {};
      t.members.forEach(function (m) { have[key(m.name)] = true; });
      names.forEach(function (raw) {
        var n = clean(raw); if (!n) return;
        if (have[key(n)]) { dup.push(n); return; }
        if (t.members.length >= LIMIT) { full = true; return; }
        have[key(n)] = true;
        t.members.push({ id: uid(), name: n, team: team, fixed: false });
        added++;
      });
    });
    if (full) toast("登録できるのは " + LIMIT + " 人までです");
    else if (dup.length) toast("登録済みのため飛ばしました: " + dup.slice(0, 3).join(", ") + (dup.length > 3 ? " ほか" : ""));
    return added;
  }
  function addFrom(team) {
    var inp = document.querySelector('[data-tadd="' + team + '"]');
    var v = inp.value;
    var names = team === "none" ? v.split(/[,，、\t\n]+/) : [v];
    if (!clean(v)) { inp.focus(); return; }
    addNames(names, team);
    inp.value = ""; inp.focus();
  }
  document.querySelectorAll("[data-tadd]").forEach(function (inp) {
    inp.addEventListener("keydown", function (ev) { if (ev.key === "Enter" && !ev.isComposing) { ev.preventDefault(); addFrom(inp.dataset.tadd); } });
  });
  document.querySelectorAll("[data-taddbtn]").forEach(function (b) { b.onclick = function () { addFrom(b.dataset.taddbtn); }; });

  // ---- リストの操作（ボタン） ----
  function find(id) { for (var i = 0; i < teams.members.length; i++) if (teams.members[i].id === id) return i; return -1; }
  // メンバーを team の末尾（または before の人の前）へ動かす
  function moveTo(t, id, team, beforeId) {
    var i = find(id); if (i < 0) return;
    var m = t.members.splice(i, 1)[0];
    if (m.team !== team) { m.team = team; if (team === "none") m.fixed = false; }
    var at = beforeId ? find(beforeId) : -1;
    if (at < 0) {
      // そのチームの最後の人の後ろ（いなければ配列の最後）
      at = t.members.length;
      for (var j = t.members.length - 1; j >= 0; j--) if (t.members[j].team === team) { at = j + 1; break; }
    }
    t.members.splice(at, 0, m);
  }
  document.addEventListener("click", function (ev) {
    var b = ev.target.closest(".tm-list li button[data-top]"); if (!b || !teams) return;
    var id = b.closest("li").dataset.id, op = b.dataset.top, i = find(id); if (i < 0) return;
    var m = teams.members[i];
    if (op === "del") { commit(function (t) { t.members.splice(find(id), 1); }); return; }
    if (op === "pin") { commit(function (t) { t.members[find(id)].fixed = !m.fixed; }); return; }
    if (op === "swap") { commit(function (t) { moveTo(t, id, m.team === "star" ? "plus" : "star"); }); return; }
    if (op === "star" || op === "plus" || op === "none") commit(function (t) { moveTo(t, id, op); });
  });

  // ---- 名前の修正（ダブルクリック） ----
  function startEdit(id) {
    var li = document.querySelector('.tm-list li[data-id="' + id + '"]'); if (!li) { editing = null; return; }
    var i = find(id); if (i < 0) { editing = null; return; }
    editing = id;
    var span = li.querySelector(".nm");
    var inp = document.createElement("input");
    inp.className = "nm-in"; inp.maxLength = NAME_MAX; inp.value = teams.members[i].name;
    span.replaceWith(inp);
    li.draggable = false;
    inp.focus(); inp.select();
    var done = false;
    function finish(save) {
      if (done) return; done = true; editing = null;
      var n = clean(inp.value), j = find(id);
      if (save && j >= 0 && n && n !== teams.members[j].name) {
        var clash = teams.members.some(function (m) { return m.id !== id && key(m.name) === key(n); });
        if (clash) { toast(n + " はすでに登録されています"); render(); return; }
        commit(function (t) { t.members[find(id)].name = n; });
      } else render();
    }
    inp.addEventListener("keydown", function (ev) {
      if (ev.key === "Enter" && !ev.isComposing) { ev.preventDefault(); finish(true); }
      else if (ev.key === "Escape") { ev.preventDefault(); finish(false); }
    });
    inp.addEventListener("blur", function () { finish(true); });
  }
  document.addEventListener("dblclick", function (ev) {
    var s = ev.target.closest(".tm-list li .nm"); if (!s || !teams) return;
    startEdit(s.closest("li").dataset.id);
  });

  // ---- ドラッグで移動・並べ替え ----
  var dragId = null;
  document.addEventListener("dragstart", function (ev) {
    var li = ev.target.closest && ev.target.closest(".tm-list li[data-id]"); if (!li) return;
    dragId = li.dataset.id; li.classList.add("drag");
    ev.dataTransfer.effectAllowed = "move";
    try { ev.dataTransfer.setData("text/plain", li.querySelector(".nm") ? li.querySelector(".nm").textContent : ""); } catch (e) {}
  });
  document.addEventListener("dragend", function () {
    dragId = null;
    document.querySelectorAll(".tm-list .drag, .tm-list.over").forEach(function (x) { x.classList.remove("drag"); x.classList.remove("over"); });
  });
  function listAt(ev) { return ev.target.closest && ev.target.closest(".tm-team, .tm-none"); }
  document.addEventListener("dragover", function (ev) {
    if (!dragId) return;
    var box = listAt(ev); if (!box) return;
    ev.preventDefault(); ev.dataTransfer.dropEffect = "move";
    document.querySelectorAll(".tm-list.over").forEach(function (x) { x.classList.remove("over"); });
    box.querySelector(".tm-list").classList.add("over");
  });
  document.addEventListener("drop", function (ev) {
    if (!dragId) return;
    var box = listAt(ev); if (!box) return;
    ev.preventDefault();
    var ol = box.querySelector(".tm-list"), team = ol.dataset.tlist, id = dragId;
    // マウスの位置より下にある最初の人の前に入れる
    var before = null, items = ol.querySelectorAll("li[data-id]");
    for (var i = 0; i < items.length; i++) {
      var r = items[i].getBoundingClientRect();
      if (ev.clientY < r.top + r.height / 2) { before = items[i].dataset.id; break; }
    }
    if (before === id) return;
    commit(function (t) { moveTo(t, id, team, before); });
  });

  // ---- ランダム ----
  $("tmAuto").onclick = function () {
    commit(function (t) {
      if (t.settings.auto) { var c = counts(); t.settings.starCount = c.star; t.settings.plusCount = c.plus; }
      t.settings.auto = !t.settings.auto;
    });
  };
  [["tmStarCount", "starCount"], ["tmPlusCount", "plusCount"]].forEach(function (p) {
    $(p[0]).addEventListener("change", function () {
      var n = Math.max(0, Math.min(LIMIT, Math.round(Number($(p[0]).value)) || 0));
      commit(function (t) { t.settings[p[1]] = n; });
    });
  });
  $("tmShuffle").onclick = function () {
    if (!teams || !teams.members.length) { toast("メンバーがいません"); return; }
    var b = $("tmShuffle"); b.disabled = true;
    // 編集の保存が終わってから振り分ける
    (function wait() {
      if (inflight) { setTimeout(wait, 50); return; }
      post("/api/teams/shuffle", {}).then(function () { toast("ランダムに振り分けました"); }, function () { toast("振り分けできませんでした"); })
        .then(function () { b.disabled = false; });
    })();
  };

  // ---- ホットキー（表示/非表示） ----
  var capturing = false;
  function drawHotkey() {
    if (!teams) return;
    var k = teams.settings.hotkey, inp = $("tmHk"), td = $("tmHkSt");
    window.sortieTeamsHotkey = k;
    if (!capturing) inp.value = k || "（なし）";
    var info = hkStatus && hkStatus.teamsToggle;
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
    // 勝敗カウンター・スロット告知・抽選会・画像表示に割り当て済みのキー（重なると片方しか動かないため）
    return Promise.all([
      fetch("/api/counter").then(function (r) { return r.json(); }).then(function (d) { var h = d.counter.settings.hotkeys, o = {}; for (var k in h) if (h[k]) o[h[k]] = "勝敗カウンター"; return o; }),
      fetch("/api/slot").then(function (r) { return r.json(); }).then(function (d) { var o = {}; if (d.slot.settings.hotkey) o[d.slot.settings.hotkey] = "スロット告知"; return o; }),
      fetch("/api/raffle").then(function (r) { return r.json(); }).then(function (d) { var o = {}; if (d.raffle.settings.hotkey) o[d.raffle.settings.hotkey] = "抽選会"; return o; }),
      fetch("/api/gallery").then(function (r) { return r.json(); }).then(function (d) { var h = d.gallery.settings.hotkeys, o = {}; for (var k in h) if (h[k]) o[h[k]] = "画像表示"; return o; }),
    ]).then(function (a) { return Object.assign({}, a[0], a[1], a[2], a[3]); }, function () { return {}; });
  }
  (function () {
    var inp = $("tmHk");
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
        if (ev.key === "Backspace" || ev.key === "Delete") { commit(function (t) { t.settings.hotkey = ""; }); inp.blur(); return; }
      }
      var a = accelOf(ev);
      if (!a) { toast("このキーは使えません"); return; }
      if (!a.hasMod && !a.fkey) { toast("Ctrl / Alt / Shift のどれかと組み合わせてください（F1〜F24 は単独でも可）"); return; }
      inp.blur();
      otherHotkeys().then(function (o) {
        if (o[a.accel]) { toast(a.accel + " は" + o[a.accel] + "に割り当て済みです"); return; }
        commit(function (t) { t.settings.hotkey = a.accel; });
      });
    });
    if (window.sortieApp && window.sortieApp.getHotkeyStatus) {
      window.sortieApp.getHotkeyStatus().then(function (s) { hkStatus = s; drawHotkey(); });
      window.sortieApp.onHotkeyStatus(function (s) { hkStatus = s; drawHotkey(); });
      $("tmHkHelp").textContent = "SortieTicket のウィンドウが前面になくても（ゲーム中でも）反応します。" + $("tmHkHelp").textContent;
    } else {
      $("tmHkHelp").textContent = "このページ（ブラウザ／OBS ドック）では、ページを操作している間だけホットキーが効きます。ゲーム中も使うには SortieTicket アプリのウィンドウを起動しておいてください。" + $("tmHkHelp").textContent;
      document.addEventListener("keydown", function (ev) {
        if (!teams || capturing || !teams.settings.hotkey) return;
        var a = accelOf(ev);
        if (a && a.accel === teams.settings.hotkey) { ev.preventDefault(); $("tmShow").click(); }
      }, true);
    }
  })();

  var url = location.origin + "/teams";
  $("tmUrl").textContent = url;
  $("copyTmUrl").onclick = function () {
    (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject()).then(function () { toast("URL をコピーしました"); }, function () { toast("コピーできませんでした"); });
  };

  // ==== スクショから取り込み（OCR） ====
  // 読み取る範囲は画像に対する割合で持ち、次に貼った画像にも同じ範囲を使う（同じ解像度・同じ画面なら位置は同じ）
  var DEFAULT_RECT = { x: 0.346, y: 0.165, w: 0.474, h: 0.56 };   // 2560x1080 のロビー画面の名前の列（ユーザーのスクショで確認）
  var rect = loadLocal("sortie-teams-rect", DEFAULT_RECT);
  var shots = [];       // { id, url, w, h, st: "" | "busy" | "done" | "err" }
  var cands = [];       // { name, unsure, on }
  function drawShots() {
    $("tmShots").innerHTML = shots.map(function (s, i) {
      return '<div class="tm-shot st-' + s.st + '" data-shot="' + s.id + '" style="aspect-ratio:' + s.w + " / " + s.h + '"><img src="' + s.url + '" alt="">' +
        '<div class="box" style="left:' + rect.x * 100 + "%;top:" + rect.y * 100 + "%;width:" + rect.w * 100 + "%;height:" + rect.h * 100 + '%"></div>' +
        '<span class="no">' + (i + 1) + (s.st === "done" ? " ✓" : s.st === "busy" ? " …" : s.st === "err" ? " ✕" : "") + '</span><button class="x" data-shotdel="' + s.id + '" title="この画像を外す">✕</button></div>';
    }).join("");
  }
  function addImage(blob) {
    var u = URL.createObjectURL(blob), img = new Image();
    img.onload = function () { shots.push({ id: uid(), url: u, w: img.naturalWidth, h: img.naturalHeight, st: "" }); drawShots(); $("tmOcrSt").textContent = shots.length + " 枚"; };
    img.onerror = function () { URL.revokeObjectURL(u); toast("画像を読み込めませんでした"); };
    img.src = u;
  }
  function imagesOf(dt) {
    var out = [];
    if (!dt) return out;
    for (var i = 0; i < (dt.files ? dt.files.length : 0); i++) if (/^image\//.test(dt.files[i].type)) out.push(dt.files[i]);
    if (!out.length && dt.items) for (var j = 0; j < dt.items.length; j++) if (dt.items[j].kind === "file" && /^image\//.test(dt.items[j].type)) { var f = dt.items[j].getAsFile(); if (f) out.push(f); }
    return out;
  }
  document.addEventListener("paste", function (ev) {
    if (!tabActive()) return;
    var imgs = imagesOf(ev.clipboardData);
    if (!imgs.length) return;   // 文字の貼り付けは邪魔しない
    ev.preventDefault();
    imgs.forEach(addImage);
  });
  var drop = $("tmDrop");
  drop.addEventListener("click", function () { drop.focus(); });
  drop.addEventListener("dragover", function (ev) { if (dragId) return; ev.preventDefault(); drop.classList.add("over"); });
  drop.addEventListener("dragleave", function () { drop.classList.remove("over"); });
  drop.addEventListener("drop", function (ev) { if (dragId) return; ev.preventDefault(); drop.classList.remove("over"); imagesOf(ev.dataTransfer).forEach(addImage); });
  $("tmShots").addEventListener("click", function (ev) {
    var b = ev.target.closest("[data-shotdel]"); if (!b) return;
    shots = shots.filter(function (s) { if (s.id === b.dataset.shotdel) { URL.revokeObjectURL(s.url); return false; } return true; });
    drawShots();
  });
  $("tmShotsClear").onclick = function () { shots.forEach(function (s) { URL.revokeObjectURL(s.url); }); shots = []; drawShots(); $("tmOcrSt").textContent = ""; };

  // 画像の上をドラッグして読み取る範囲を描き直す
  (function () {
    var from = null, el = null;
    function pos(ev) {
      var r = el.getBoundingClientRect();
      return { x: Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)), y: Math.max(0, Math.min(1, (ev.clientY - r.top) / r.height)) };
    }
    $("tmShots").addEventListener("mousedown", function (ev) {
      if (ev.button !== 0 || ev.target.closest("button")) return;
      el = ev.target.closest(".tm-shot"); if (!el) return;
      ev.preventDefault(); from = pos(ev);
    });
    window.addEventListener("mousemove", function (ev) {
      if (!from) return;
      var p = pos(ev);
      rect = { x: Math.min(from.x, p.x), y: Math.min(from.y, p.y), w: Math.abs(p.x - from.x), h: Math.abs(p.y - from.y) };
      document.querySelectorAll(".tm-shot .box").forEach(function (b) {
        b.style.left = rect.x * 100 + "%"; b.style.top = rect.y * 100 + "%"; b.style.width = rect.w * 100 + "%"; b.style.height = rect.h * 100 + "%";
      });
    });
    window.addEventListener("mouseup", function () {
      if (!from) return;
      from = null;
      if (rect.w < 0.03 || rect.h < 0.03) { rect = loadLocal("sortie-teams-rect", DEFAULT_RECT); toast("範囲が小さすぎます"); }
      else saveLocal("sortie-teams-rect", rect);
      drawShots();
    });
  })();

  // tesseract.js は使うときに初めて読み込む（アプリに同梱。ネットにはつながない）
  var workerP = null;
  function loadScript(src) {
    return new Promise(function (ok, ng) { var s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = ng; document.head.appendChild(s); });
  }
  function getWorker() {
    if (!workerP) {
      workerP = (window.Tesseract ? Promise.resolve() : loadScript("/ocr/tesseract.min.js")).then(function () {
        return window.Tesseract.createWorker("eng", 1, {
          workerPath: "/ocr/worker.min.js", corePath: "/ocr/tesseract-core-simd-lstm.wasm.js", langPath: "/ocr",
          gzip: true, cacheMethod: "none", workerBlobURL: false,
        });
      });
      workerP.catch(function () { workerP = null; });
    }
    return workerP;
  }
  // 範囲を切り出し、2倍に拡大してから明暗を反転する（暗い背景に明るい文字なので、文字を黒にする）
  function prepare(s) {
    return new Promise(function (ok, ng) {
      var img = new Image();
      img.onload = function () {
        var sx = Math.round(rect.x * s.w), sy = Math.round(rect.y * s.h), sw = Math.max(1, Math.round(rect.w * s.w)), sh = Math.max(1, Math.round(rect.h * s.h));
        var k = Math.min(2, 3000 / sw);
        var c = document.createElement("canvas");
        c.width = Math.round(sw * k); c.height = Math.round(sh * k);
        var g = c.getContext("2d");
        g.imageSmoothingQuality = "high";
        g.drawImage(img, sx, sy, sw, sh, 0, 0, c.width, c.height);
        var d = g.getImageData(0, 0, c.width, c.height), p = d.data;
        // 反転して文字を黒にし、暗い背景を白へ寄せてコントラストを上げる。
        // ロビーのスクショ（2560x1080）で「反転だけ」「しきい値 130/150」などと比べて、この式が一番よく読めた
        for (var i = 0; i < p.length; i += 4) {
          var y = p[i] * 0.299 + p[i + 1] * 0.587 + p[i + 2] * 0.114;
          p[i] = p[i + 1] = p[i + 2] = 255 - Math.max(0, Math.min(255, (y - 60) * 1.6));
        }
        g.putImageData(d, 0, 0);
        ok(c);
      };
      img.onerror = ng;
      img.src = s.url;
    });
  }
  function linesOf(data) {
    var out = [];
    (data.blocks || []).forEach(function (b) { (b.paragraphs || []).forEach(function (p) { (p.lines || []).forEach(function (l) { out.push({ text: l.text, confidence: l.confidence }); }); }); });
    if (!out.length && data.text) data.text.split("\n").forEach(function (t) { out.push({ text: t }); });
    return out;
  }
  $("tmOcr").onclick = function () {
    if (!shots.length) { toast("先にスクショを貼り付けてください"); drop.focus(); return; }
    var b = $("tmOcr"), st = $("tmOcrSt");
    b.disabled = true; st.textContent = "読み取りの準備中…";
    var lines = [];
    getWorker().then(function (w) {
      var i = 0;
      function next() {
        if (i >= shots.length) return null;
        var s = shots[i++];
        s.st = "busy"; drawShots();
        st.textContent = "読み取り中… " + i + " / " + shots.length;
        return prepare(s).then(function (c) { return w.recognize(c, {}, { blocks: true, text: true }); })
          .then(function (r) { lines = lines.concat(linesOf(r.data)); s.st = "done"; }, function () { s.st = "err"; })
          .then(function () { drawShots(); return next(); });
      }
      return next();
    }).then(function () {
      var found = window.SortieTeamsOcr.namesFromLines(lines);
      var have = {};
      if (teams) teams.members.forEach(function (m) { have[key(m.name)] = TEAM_LABEL[m.team]; });
      var known = {};
      cands.forEach(function (c) { known[key(c.name)] = true; });
      found.forEach(function (f) { if (!known[key(f.name)]) cands.push({ name: f.name, unsure: f.unsure, on: !have[key(f.name)] }); });
      st.textContent = found.length + " 人を読み取りました。間違いは下の欄で直してから追加してください";
      drawCands();
    }, function () {
      st.textContent = "読み取りに失敗しました";
      toast("OCR を起動できませんでした");
    }).then(function () { b.disabled = false; });
  };
  function drawCands() {
    var ol = $("tmCands"); if (!ol) return;
    var have = {};
    if (teams) teams.members.forEach(function (m) { have[key(m.name)] = TEAM_LABEL[m.team]; });
    // 入力中の欄は作り直さない
    if (ol.contains(document.activeElement)) return;
    ol.innerHTML = cands.map(function (c, i) {
      var tag = have[key(c.name)] ? "登録済み（" + have[key(c.name)] + "）" : c.unsure ? "要確認" : "";
      return '<li class="' + (have[key(c.name)] ? "dup" : "") + '"><input type="checkbox" data-cand-on="' + i + '"' + (c.on ? " checked" : "") + '>' +
        '<input type="text" maxlength="32" data-cand-name="' + i + '" value="' + esc(c.name) + '"><span class="tag">' + tag + '</span><button data-cand-del="' + i + '" title="消す">✕</button></li>';
    }).join("");
    $("tmCandOps").hidden = !cands.length;
  }
  $("tmCands").addEventListener("change", function (ev) {
    var t = ev.target;
    if (t.dataset.candOn) cands[+t.dataset.candOn].on = t.checked;
    if (t.dataset.candName) { cands[+t.dataset.candName].name = clean(t.value); setTimeout(drawCands, 0); }
  });
  $("tmCands").addEventListener("click", function (ev) {
    var b = ev.target.closest("[data-cand-del]"); if (!b) return;
    cands.splice(+b.dataset.candDel, 1); drawCands();
  });
  $("tmCandAdd").onclick = function () {
    var pick = cands.filter(function (c) { return c.on && c.name; });
    if (!pick.length) { toast("チェックした人がいません"); return; }
    var n = addNames(pick.map(function (c) { return c.name; }), "none");
    if (n) toast(n + " 人を未割り当てに追加しました");
    cands = cands.filter(function (c) { return !(c.on && c.name); });
    drawCands();
  };
  $("tmCandClear").onclick = function () { cands = []; drawCands(); };
})();
