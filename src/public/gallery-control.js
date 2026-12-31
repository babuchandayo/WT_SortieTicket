// 操作画面の「画像表示」タブ（control.html から読み込む）。
// 画像を貼り付け・ドロップで保存し、選んだ 1 枚を /gallery に出す。
// 並び・名前・設定は /api/gallery に丸ごと保存し、出す画像と表示/非表示は show / step / toggle で操作する
// （ホットキーからも操作するため、サーバーが持つ方が正しい）。
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var MAX = 100, IMG_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
  var HK = ["toggle", "next", "prev"];
  var HK_LABEL = { toggle: "表示/非表示", next: "次へ", prev: "前へ" };
  var HK_STATUS = { toggle: "galleryToggle", next: "galleryNext", prev: "galleryPrev" };

  function toast(msg) { var t = $("toast"); if (!t) return; t.textContent = msg; t.classList.add("show"); clearTimeout(toast.t); toast.t = setTimeout(function () { t.classList.remove("show"); }, 1800); }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function tabActive() { var p = $("tab-gallery"); return p && !p.hidden; }

  var gallery = null, grev = -1, inflight = 0, pending = null, hkStatus = null;

  // ---- サーバーとのやり取り ----
  function put() {
    inflight++;
    return fetch("/api/gallery", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ gallery: gallery }) })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (d) { if (d.rev > grev) grev = d.rev; })
      .catch(function () { toast("保存できませんでした。アプリが起動しているか確認してください"); })
      .then(function () { inflight--; if (!inflight && pending) { var p = pending; pending = null; receive(p); } });
  }
  function post(url, body) {
    return fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) })
      .then(function (r) { if (!r.ok) { var e = new Error(r.status); e.status = r.status; throw e; } return r.json(); });
  }
  function commit(mut) {
    if (!gallery) { toast("読み込み中です"); return; }
    mut(gallery);
    render();
    put();
  }
  function receive(d) {
    if (inflight > 0) {
      // 出す画像・表示/非表示はサーバーだけが変えるので、保存中でもすぐ反映する
      if (!pending || d.rev > pending.rev) pending = d;
      if (gallery) { gallery.current = d.gallery.current; gallery.visible = d.gallery.visible; drawTop(); drawList(); showPreview(); }
      return;
    }
    if (d.rev < grev) return;
    grev = d.rev; gallery = d.gallery;
    render();
  }
  var es = window.sortieEvents || new EventSource("/events");
  es.addEventListener("gallery", function (ev) {
    var d; try { d = JSON.parse(ev.data); } catch (e) { return; }
    receive(d);
  });
  // 最初の状態は自分でも取りに行く（このファイルの読み込みが遅いと、つないだ直後に届く状態を取りこぼすため）
  (function load(tries) {
    fetch("/api/gallery").then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (d) { if (!gallery) receive(d); })
      .catch(function () { if (!gallery && tries < 20) setTimeout(function () { load(tries + 1); }, 1000); });
  })(0);

  function idx() { return gallery ? gallery.items.findIndex(function (it) { return it.id === gallery.current; }) : -1; }
  function render() {
    if (!gallery) return;
    window.sortieGalleryHotkeys = HK.map(function (k) { return gallery.settings.hotkeys[k]; }).filter(Boolean);
    drawTop(); drawList(); drawSettings(); drawHotkeys();
    showPreview();
  }

  // ---- 上の操作 ----
  function drawTop() {
    var n = gallery.items.length, i = idx();
    var b = $("glShow");
    b.textContent = gallery.visible ? "■ 隠す" : "▶ 表示";
    b.classList.toggle("live", gallery.visible);
    b.disabled = !n;
    $("glPrev").disabled = !n || (gallery.visible && i <= 0);
    $("glNext").disabled = !n || (gallery.visible && i >= n - 1);
    var it = i >= 0 ? gallery.items[i] : null;
    $("glNow").innerHTML = !n ? '<span class="muted">まだ画像がありません</span>'
      : it ? (gallery.visible ? "<b>配信中</b> " : '<span class="muted">隠しています</span> ') + (i + 1) + " / " + n + "　" + esc(it.name || "（名前なし）")
      : '<span class="muted">隠しています（「表示」で 1 枚目を出します）</span>';
    var hk = gallery.settings.hotkeys;
    var keys = HK.filter(function (k) { return hk[k]; }).map(function (k) { return HK_LABEL[k] + " " + hk[k]; });
    $("glInfo").textContent = keys.length ? "ホットキー: " + keys.join("　") : "";
  }
  $("glShow").onclick = function () { post("/api/gallery/toggle", {}).catch(function () { toast("画像がありません"); }); };
  $("glPrev").onclick = function () { post("/api/gallery/step", { dir: -1 }).catch(function () { toast("画像がありません"); }); };
  $("glNext").onclick = function () { post("/api/gallery/step", { dir: 1 }).catch(function () { toast("画像がありません"); }); };

  // ---- 一覧 ----
  function drawList() {
    var list = $("glList"), n = gallery.items.length;
    $("glCount").textContent = n ? "（" + n + " / " + MAX + " 枚）" : "";
    $("glClear").disabled = !n;
    // 名前を入力中は作り直さない（入力が途切れるため）。枠の色だけ変える
    var editing = document.activeElement && document.activeElement.dataset && document.activeElement.dataset.glname;
    if (editing && list.children.length === n) {
      Array.prototype.forEach.call(list.children, function (li) { mark(li); });
      return;
    }
    if (!n) { list.innerHTML = '<li class="empty">上の枠に画像を貼り付けると、ここに並びます</li>'; return; }
    list.innerHTML = gallery.items.map(function (it, i) {
      return '<li draggable="true" data-id="' + esc(it.id) + '">' +
        '<div class="th" data-glshow="' + esc(it.id) + '" title="クリックで配信に出す"><img src="/promo-img/' + esc(it.image) + '" alt="" loading="lazy"><span class="no">' + (i + 1) + '</span><span class="air" hidden>ON AIR</span></div>' +
        '<div class="ft"><input type="text" maxlength="40" placeholder="名前（メモ）" data-glname="' + esc(it.id) + '" value="' + esc(it.name) + '">' +
        '<button class="del" data-gldel="' + esc(it.id) + '" title="削除">✕</button></div></li>';
    }).join("");
    Array.prototype.forEach.call(list.children, mark);
  }
  function mark(li) {
    var cur = li.dataset.id === gallery.current;
    var live = cur && gallery.visible;
    li.classList.toggle("cur", cur && !live);
    li.classList.toggle("live", live);
    var a = li.querySelector(".air"); if (a) a.hidden = !live;
  }
  $("glList").addEventListener("click", function (ev) {
    var s = ev.target.closest("[data-glshow]");
    if (s) {
      var id = s.dataset.glshow;
      // 出している画像をもう一度押したら隠す
      if (gallery.visible && gallery.current === id) post("/api/gallery/toggle", { visible: false }).catch(function () {});
      else post("/api/gallery/show", { id: id }).catch(function () { toast("出せませんでした"); });
      return;
    }
    var d = ev.target.closest("[data-gldel]");
    if (d) {
      var it = gallery.items.find(function (x) { return x.id === d.dataset.gldel; });
      if (!it || !confirm("「" + (it.name || "この画像") + "」を削除しますか？")) return;
      commit(function (g) { g.items = g.items.filter(function (x) { return x.id !== it.id; }); });
    }
  });
  var nameT = null;
  $("glList").addEventListener("input", function (ev) {
    var id = ev.target.dataset.glname; if (!id) return;
    var it = gallery.items.find(function (x) { return x.id === id; }); if (!it) return;
    it.name = ev.target.value.slice(0, 40);
    clearTimeout(nameT);
    nameT = setTimeout(function () { nameT = null; drawTop(); put(); }, 300);
  });
  $("glList").addEventListener("keydown", function (ev) { if (ev.key === "Enter" && ev.target.dataset.glname) ev.target.blur(); });
  $("glClear").onclick = function () {
    if (!gallery.items.length || !confirm("保存した画像 " + gallery.items.length + " 枚をすべて削除しますか？")) return;
    commit(function (g) { g.items = []; });
  };

  // 並べ替え（ドラッグ）
  var dragId = null;
  $("glList").addEventListener("dragstart", function (ev) {
    var li = ev.target.closest && ev.target.closest("li[data-id]"); if (!li) return;
    dragId = li.dataset.id; li.classList.add("drag");
    ev.dataTransfer.effectAllowed = "move";
    try { ev.dataTransfer.setData("text/plain", dragId); } catch (e) {}
  });
  $("glList").addEventListener("dragend", function () {
    dragId = null;
    document.querySelectorAll("#glList li").forEach(function (li) { li.classList.remove("drag", "dropto"); });
  });
  $("glList").addEventListener("dragover", function (ev) {
    if (!dragId) return;
    var li = ev.target.closest("li[data-id]"); if (!li) return;
    ev.preventDefault();
    document.querySelectorAll("#glList li.dropto").forEach(function (x) { if (x !== li) x.classList.remove("dropto"); });
    if (li.dataset.id !== dragId) li.classList.add("dropto");
  });
  $("glList").addEventListener("drop", function (ev) {
    if (!dragId) return;
    ev.preventDefault();
    var li = ev.target.closest("li[data-id]"); var from = dragId; dragId = null;
    if (!li || li.dataset.id === from) { drawList(); return; }
    var to = li.dataset.id;
    commit(function (g) {
      var a = g.items.findIndex(function (x) { return x.id === from; });
      var item = g.items.splice(a, 1)[0];
      var b = g.items.findIndex(function (x) { return x.id === to; });
      // 後ろへ動かしたときは落とした画像の後ろ、前へ動かしたときは前に入れる
      g.items.splice(a <= b ? b + 1 : b, 0, item);
    });
  });

  // ---- 追加（貼り付け・ドロップ・ファイル選択） ----
  var queue = Promise.resolve();
  function baseName(f) {
    var n = f.name && !/^image\.(png|jpe?g|gif|webp)$/i.test(f.name) ? f.name.replace(/\.[^.]+$/, "") : "";
    if (n) return n.slice(0, 40);
    var d = new Date(), p = function (x) { return String(x).padStart(2, "0"); };
    return "貼り付け " + p(d.getMonth() + 1) + "/" + p(d.getDate()) + " " + p(d.getHours()) + ":" + p(d.getMinutes());
  }
  function addImage(file) {
    if (IMG_TYPES.indexOf(file.type) < 0) { toast("PNG・JPEG・GIF・WebP の画像を選んでください"); return; }
    if (file.size > 10 * 1024 * 1024) { toast("画像が大きすぎます（10MB まで）"); return; }
    var name = baseName(file);
    // 順番どおりに並ぶよう 1 枚ずつ送る
    queue = queue.then(function () {
      if (!gallery) { toast("読み込み中です"); return; }
      if (gallery.items.length >= MAX) { toast("画像は " + MAX + " 枚までです"); return; }
      toast("画像を保存中…");
      return fetch("/api/promo/image", { method: "POST", headers: { "Content-Type": file.type }, body: file })
        .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
        .then(function (j) {
          commit(function (g) { g.items.push({ id: uid(), name: name, image: j.name }); });
          toast("画像を追加しました（" + gallery.items.length + " 枚目）");
        })
        .catch(function () { toast("画像を保存できませんでした"); });
    });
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
    if (!imgs.length) { if (!(ev.target && ev.target.dataset && ev.target.dataset.glname)) toast("クリップボードに画像がありません"); return; }
    ev.preventDefault();
    imgs.forEach(addImage);
  });
  var drop = $("glDrop");
  drop.addEventListener("click", function (ev) {
    drop.focus();
    if (ev.target.tagName === "U") $("glFile").click();
  });
  drop.addEventListener("keydown", function (ev) { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); $("glFile").click(); } });
  $("glFile").addEventListener("change", function () {
    Array.prototype.forEach.call(this.files, addImage);
    this.value = "";
  });
  drop.addEventListener("dragover", function (ev) { if (dragId) return; ev.preventDefault(); drop.classList.add("over"); });
  drop.addEventListener("dragleave", function () { drop.classList.remove("over"); });
  drop.addEventListener("drop", function (ev) {
    if (dragId) return;
    ev.preventDefault(); drop.classList.remove("over");
    var imgs = imagesOf(ev.dataTransfer);
    if (!imgs.length) { toast("画像ファイルをドロップしてください"); return; }
    imgs.forEach(addImage);
  });

  // ---- 表示設定 ----
  var ALIGN_LABEL = { top: "上", middle: "中", bottom: "下", left: "左", center: "中", right: "右" };
  (function () {
    var h = "";
    ["top", "middle", "bottom"].forEach(function (v) { ["left", "center", "right"].forEach(function (hh) { h += '<button data-glal="' + hh + ":" + v + '" title="' + ALIGN_LABEL[v] + ALIGN_LABEL[hh] + '"></button>'; }); });
    $("glAlign").innerHTML = h;
  })();
  function drawSettings() {
    var st = gallery.settings;
    $("glSize").textContent = st.size + "%";
    document.querySelectorAll("#glAlign button").forEach(function (b) { var on = b.dataset.glal === st.hAlign + ":" + st.vAlign; b.classList.toggle("on", on); b.textContent = on ? "●" : ""; });
    $("glFrame").textContent = st.frame ? "あり" : "なし";
    $("glFrame").classList.toggle("on", st.frame);
    document.querySelectorAll("#glTrans button").forEach(function (b) { b.classList.toggle("on", b.dataset.v === st.transition); });
  }
  document.querySelectorAll("[data-glsize]").forEach(function (b) {
    b.onclick = function () { var d = Number(b.dataset.glsize); commit(function (g) { g.settings.size = Math.max(10, Math.min(100, g.settings.size + d)); }); };
  });
  $("glAlign").addEventListener("click", function (ev) {
    var b = ev.target.closest("button[data-glal]"); if (!b) return;
    var a = b.dataset.glal.split(":");
    commit(function (g) { g.settings.hAlign = a[0]; g.settings.vAlign = a[1]; });
  });
  $("glFrame").onclick = function () { commit(function (g) { g.settings.frame = !g.settings.frame; }); };
  $("glTrans").addEventListener("click", function (ev) {
    var b = ev.target.closest("button[data-v]"); if (!b) return;
    commit(function (g) { g.settings.transition = b.dataset.v; });
  });

  // ---- プレビュー ----
  function showPreview() {
    if (!gallery) return;
    try { $("glPreview").contentWindow.postMessage({ type: "gallery-state", gallery: gallery }, location.origin); } catch (e) {}
  }
  function fit() {
    var w = $("glPvWrap").clientWidth; if (!w) return;
    var s = w / 1920;
    $("glPreview").style.transform = "scale(" + s + ")";
    $("glPvWrap").style.height = Math.round(1080 * s) + "px";
  }
  window.sortieGalleryFit = function () { fit(); showPreview(); };
  window.addEventListener("resize", fit);
  $("glPreview").addEventListener("load", function () { fit(); showPreview(); });
  if (tabActive()) fit();

  // ---- ホットキー ----
  var capturing = null;
  function drawHotkeys() {
    if (!gallery) return;
    var hk = gallery.settings.hotkeys;
    HK.forEach(function (name) {
      var inp = document.querySelector('[data-glhk="' + name + '"]'), td = document.querySelector('[data-glhkst="' + name + '"]');
      var k = hk[name];
      if (capturing !== name) inp.value = k || "（なし）";
      var info = hkStatus && hkStatus[HK_STATUS[name]];
      if (!window.sortieApp) { td.className = "hk-st"; td.textContent = ""; return; }
      if (!k) { td.className = "hk-st"; td.textContent = "割り当てなし"; return; }
      if (!info || info.key !== k) { td.className = "hk-st"; td.textContent = "登録中…"; return; }
      td.className = "hk-st " + (info.ok ? "ok" : "ng");
      td.textContent = info.ok ? "✓ 有効" : "✕ 他のアプリが使用中";
    });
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
      j("/api/raffle").then(function (d) { var o = {}; if (d.raffle.settings.hotkey) o[d.raffle.settings.hotkey] = "抽選会"; return o; }),
    ]).then(function (a) { return Object.assign({}, a[0], a[1], a[2], a[3]); }, function () { return {}; });
  }
  document.querySelectorAll("[data-glhk]").forEach(function (inp) {
    var name = inp.dataset.glhk;
    function stop() {
      if (capturing !== name) return;
      capturing = null; inp.classList.remove("capturing");
      if (window.sortieApp && window.sortieApp.pauseHotkeys) window.sortieApp.pauseHotkeys(false);
      drawHotkeys();
    }
    inp.addEventListener("focus", function () {
      capturing = name; inp.classList.add("capturing"); inp.value = "キーを押してください…";
      if (window.sortieApp && window.sortieApp.pauseHotkeys) window.sortieApp.pauseHotkeys(true);
    });
    inp.addEventListener("blur", stop);
    inp.addEventListener("keydown", function (ev) {
      ev.preventDefault(); ev.stopPropagation();
      if (["Control", "Alt", "Shift", "Meta"].indexOf(ev.key) >= 0) return;
      if (!ev.ctrlKey && !ev.altKey && !ev.shiftKey && !ev.metaKey) {
        if (ev.key === "Escape") { inp.blur(); return; }
        if (ev.key === "Backspace" || ev.key === "Delete") { commit(function (g) { g.settings.hotkeys[name] = ""; }); inp.blur(); return; }
      }
      var a = accelOf(ev);
      if (!a) { toast("このキーは使えません"); return; }
      if (!a.hasMod && !a.fkey) { toast("Ctrl / Alt / Shift のどれかと組み合わせてください（F1〜F24 は単独でも可）"); return; }
      inp.blur();
      var hk = gallery.settings.hotkeys;
      for (var i = 0; i < HK.length; i++) if (HK[i] !== name && hk[HK[i]] === a.accel) { toast(a.accel + " は「" + HK_LABEL[HK[i]] + "」に割り当て済みです"); return; }
      otherHotkeys().then(function (o) {
        if (o[a.accel]) { toast(a.accel + " は" + o[a.accel] + "に割り当て済みです"); return; }
        commit(function (g) { g.settings.hotkeys[name] = a.accel; });
      });
    });
  });
  if (window.sortieApp && window.sortieApp.getHotkeyStatus) {
    window.sortieApp.getHotkeyStatus().then(function (s) { hkStatus = s; drawHotkeys(); });
    window.sortieApp.onHotkeyStatus(function (s) { hkStatus = s; drawHotkeys(); });
  } else {
    $("glHkHelp").textContent = "このページ（ブラウザ／OBS ドック）では、ページを操作している間だけホットキーが効きます。ゲーム中も使うには SortieTicket アプリのウィンドウを起動しておいてください。" + $("glHkHelp").textContent;
    document.addEventListener("keydown", function (ev) {
      if (!gallery || capturing) return;
      var a = accelOf(ev); if (!a) return;
      var hk = gallery.settings.hotkeys;
      if (a.accel === hk.toggle) { ev.preventDefault(); $("glShow").click(); }
      else if (a.accel === hk.next) { ev.preventDefault(); $("glNext").click(); }
      else if (a.accel === hk.prev) { ev.preventDefault(); $("glPrev").click(); }
    }, true);
  }

  // ---- URL ----
  $("glUrl").textContent = location.origin + "/gallery";
  $("copyGlUrl").onclick = function () {
    (navigator.clipboard ? navigator.clipboard.writeText(location.origin + "/gallery") : Promise.reject()).then(function () { toast("URL をコピーしました"); }, function () { toast("コピーできませんでした"); });
  };
})();
