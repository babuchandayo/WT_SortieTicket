"use strict";
// ローカル専用の HTTP サーバー。
//   GET  /           … OBS のブラウザソースに貼るオーバーレイ
//   GET  /control    … 操作画面（アプリのウィンドウ、または普通のブラウザ／OBSドックでも開ける）
//   GET  /events     … 状態の配信（Server-Sent Events）
//   GET  /api/state  … 現在の状態
//   PUT  /api/state  … 状態の更新（操作画面から）
//   GET  /counter                 … 勝敗カウンターのオーバーレイ
//   GET  /api/counter             … 勝敗カウンターの現在の状態
//   POST /api/counter/action      … 勝ち/負け/引分の追加・取り消し・リセット
//   PUT  /api/counter/settings    … 勝敗カウンターの表示設定・ホットキー
//   GET  /promo                   … 告知スライドショーのオーバーレイ
//   GET  /api/promo               … 告知スライドショーの現在の状態
//   PUT  /api/promo               … 告知スライドショーの更新（操作画面から）
//   POST /api/promo/image         … 画像のアップロード（本文は画像そのもの）
//   POST /api/promo/show          … 指定したスライドを今すぐ表示
//   GET  /promo-img/<name>        … アップロードした画像
//   GET  /slot                    … スロット告知のオーバーレイ
//   GET  /api/slot                … スロット告知の現在の状態
//   PUT  /api/slot                … スロット告知の更新（操作画面から）
//   POST /api/slot/spin           … リールを回す（結果はサーバーが抽選して配信する）
//   GET  /api/subs                … 登録者カウンターの現在の状態
//   PUT  /api/subs                … 登録者カウンターの設定（取り方・手入力の数・目標）
//   POST /api/subs/reading        … Chrome 拡張機能から、YouTube Studio に表示されている登録者数を受け取る
//   POST /api/subs/base           … 増加数の基準を今の数にする
//   GET  /caption                 … 翻訳字幕のオーバーレイ
//   GET  /mic                     … マイクページ（普段の Chrome で開き、音声認識と翻訳を行う）
//   GET  /api/caption             … 翻訳字幕の設定
//   PUT  /api/caption             … 翻訳字幕の設定の更新（操作画面から）
//   POST /api/caption/line        … 字幕1行（マイクページ、または操作画面のテスト表示から）
//   PUT  /api/caption/key         … AI 補正（Gemini）の API キーの保存（キーそのものは配信しない）
//   POST /api/caption/mic         … マイクページの状態（聞き取り中か・翻訳の準備状況。数秒ごとに届く）
const http = require("http");
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { sanitizeState, defaultState } = require("./state");
const { sanitizeCounter, sanitizeCounterSettings, defaultCounter, applyAction } = require("./counter");
const { sanitizePromo, defaultPromo, imageExt, usedImages, IMAGE_RE, LIMITS: PROMO_LIMITS } = require("./promo");
const { sanitizeSlot, defaultSlot, pickNext, usedSlotImages } = require("./slot");
const { sanitizeCaption, defaultCaption, sanitizeCaptionSettings, sanitizeLine, sanitizeMicStatus } = require("./caption");
const { refineWithGemini } = require("./refine");
const { sanitizeSubs, defaultSubs, applySubsSettings, ensureBase, publicSubs, currentCount, dayOf, subsStatus, count: subsCount, pageUrl: subsPageUrl } = require("./subs");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".woff2": "font/woff2",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

// root 配下にあるファイルだけを返す（パスの抜け出しを防ぐ）
function safeJoin(root, rel) {
  const p = path.normalize(path.join(root, rel));
  return p.startsWith(root + path.sep) ? p : null;
}

function createServer(opts) {
  const port = opts.port;
  const host = opts.host || "127.0.0.1";
  const publicDir = opts.publicDir || path.join(__dirname, "public");
  const stateFile = opts.dataDir ? path.join(opts.dataDir, "state.json") : null;

  let rev = 0;
  let state = defaultState();
  if (stateFile) {
    try { state = sanitizeState(JSON.parse(fs.readFileSync(stateFile, "utf8"))); } catch (e) { /* 初回起動など */ }
  }

  const counterFile = opts.dataDir ? path.join(opts.dataDir, "counter.json") : null;
  let crev = 0;
  let counter = defaultCounter();
  if (counterFile) {
    try { counter = sanitizeCounter(JSON.parse(fs.readFileSync(counterFile, "utf8"))); } catch (e) { /* 初回起動など */ }
  }

  const promoFile = opts.dataDir ? path.join(opts.dataDir, "promo.json") : null;
  const imageDir = opts.dataDir ? path.join(opts.dataDir, "promo-images") : fs.mkdtempSync(path.join(os.tmpdir(), "sortie-img-"));
  let prev = 0;
  let promo = defaultPromo();
  if (promoFile) {
    try { promo = sanitizePromo(JSON.parse(fs.readFileSync(promoFile, "utf8"))); } catch (e) { /* 初回起動など */ }
  }
  const slotFile = opts.dataDir ? path.join(opts.dataDir, "slot.json") : null;
  let srev = 0;
  let slot = defaultSlot();
  if (slotFile) {
    try { slot = sanitizeSlot(JSON.parse(fs.readFileSync(slotFile, "utf8"))); } catch (e) { /* 初回起動など */ }
  }
  const subsFile = opts.dataDir ? path.join(opts.dataDir, "subs.json") : null;
  let subrev = 0;
  let subs = defaultSubs();
  if (subsFile) {
    try { subs = sanitizeSubs(JSON.parse(fs.readFileSync(subsFile, "utf8"))); } catch (e) { /* 初回起動など */ }
  }
  const captionFile = opts.dataDir ? path.join(opts.dataDir, "caption.json") : null;
  let caprev = 0;
  let caption = defaultCaption();
  if (captionFile) {
    try { caption = sanitizeCaption(JSON.parse(fs.readFileSync(captionFile, "utf8"))); } catch (e) { /* 初回起動など */ }
  }
  // AI 補正の API キー（設定とは別のファイル。SSE で配る設定には含めない）
  const keyFile = opts.dataDir ? path.join(opts.dataDir, "caption-key.json") : null;
  let geminiKey = "";
  if (keyFile) {
    try { const k = JSON.parse(fs.readFileSync(keyFile, "utf8")).gemini; if (typeof k === "string") geminiKey = k; } catch (e) { /* 未設定 */ }
  }
  const refineImpl = opts.refineImpl || refineWithGemini;
  let refineStatus = null;   // { ok, error, ms, at }（直近の AI 補正の結果）
  const recentSources = [];  // 直前に確定した文（AI に文脈として渡す）
  let lineSeq = 0;
  let micStatus = null;   // { listening, error, engines }（保存はしない）
  const micClients = new Set();
  // どのスライドからも使われなくなった画像は起動時に片付ける（告知スライドとスロット告知で同じフォルダを使う）
  // （起動中は消さない。削除したスライドを作り直したときなどに残っていた方が安全なため）
  try {
    const used = usedImages(promo);
    for (const f of usedSlotImages(slot)) used.add(f);
    for (const f of fs.readdirSync(imageDir)) if (IMAGE_RE.test(f) && !used.has(f)) fs.unlinkSync(path.join(imageDir, f));
  } catch (e) { /* フォルダがまだない */ }

  function writeNow(file, data) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fs.renameSync(tmp, file);
  }
  const timers = {};
  function saveLater(file, get) {
    if (!file) return;
    clearTimeout(timers[file] && timers[file].t);
    timers[file] = { get, t: setTimeout(() => { delete timers[file]; writeNow(file, get()); }, 200) };
  }
  function flushSaves() {
    for (const file of Object.keys(timers)) { clearTimeout(timers[file].t); writeNow(file, timers[file].get()); delete timers[file]; }
  }
  function persist() { saveLater(stateFile, () => state); }
  function persistCounter() { saveLater(counterFile, () => counter); }
  function persistPromo() { saveLater(promoFile, () => promo); }
  function persistSlot() { saveLater(slotFile, () => slot); }
  function persistSubs() { saveLater(subsFile, () => subs); }
  function persistCaption() { saveLater(captionFile, () => caption); }

  const clients = new Set();
  function payload() { return JSON.stringify({ rev, state }); }
  function counterPayload() { return JSON.stringify({ rev: crev, counter }); }
  function promoPayload() { return JSON.stringify({ rev: prev, promo }); }
  function subsPayload() { return JSON.stringify({ rev: subrev, subs, view: publicSubs(subs), status: subsStatus(subs, Date.now()), now: Date.now() }); }
  function slotPayload() { return JSON.stringify({ rev: srev, slot, spin: lastSpin, now: Date.now() }); }
  function captionPayload() { return JSON.stringify({ rev: caprev, caption, keySet: !!geminiKey, refine: refineStatus }); }
  // 言い終わった文を AI で補正して、同じ id の字幕として配り直す（失敗したら Chrome の訳のまま）
  function refineLine(line) {
    const st = caption.settings;
    const context = recentSources.slice();
    recentSources.push(line.source); if (recentSources.length > 3) recentSources.shift();
    if (!st.refine || !geminiKey || !line.source || !st.langs.length) return;
    const t0 = Date.now();
    Promise.resolve()
      .then(() => refineImpl({ key: geminiKey, model: st.refineModel, source: line.source, langs: st.langs, context, notes: st.refineNotes }))
      .then((r) => {
        const fixed = sanitizeLine({ id: line.id, final: true, source: r.source, tr: r.tr });
        if (!fixed || !caption.settings.on) return;
        fixed.refined = true; fixed.seq = ++lineSeq; fixed.at = Date.now();
        sendAll("caption-line", JSON.stringify(fixed));
        refineStatus = { ok: true, error: "", ms: Date.now() - t0, at: Date.now() };
      }, (e) => {
        refineStatus = { ok: false, error: String(e && e.message || e).slice(0, 200), ms: Date.now() - t0, at: Date.now() };
      })
      .then(() => sendAll("caption", captionPayload()));
  }
  // connected = マイクページが開いている（/events?mic につながっている）
  function micPayload() { return JSON.stringify({ connected: micClients.size > 0, mic: micClients.size ? micStatus : null }); }
  function sendAll(event, data) {
    const msg = "event: " + event + "\ndata: " + data + "\n\n";
    for (const res of clients) res.write(msg);
  }
  function broadcast() {
    const msg = "event: state\ndata: " + payload() + "\n\n";
    for (const res of clients) res.write(msg);
  }
  const counterListeners = new Set();
  function setCounter(next) {
    const hotkeysChanged = JSON.stringify(next.settings.hotkeys) !== JSON.stringify(counter.settings.hotkeys);
    counter = next; crev++;
    persistCounter();
    const msg = "event: counter\ndata: " + counterPayload() + "\n\n";
    for (const res of clients) res.write(msg);
    for (const fn of counterListeners) { try { fn(counter, { hotkeysChanged }); } catch (e) { /* 通知先の不具合で止めない */ } }
  }
  function counterAction(action, src) {
    const next = applyAction(counter, action, src);
    if (!next) return false;
    setCounter(next);
    return true;
  }

  // ---- スロット告知 ----
  // 抽選はサーバーで行い、結果をすべてのオーバーレイ（OBS・プレビュー）に同じものとして配る
  let lastSpin = null;   // { seq, id, at, spinMs }（直近に回したとき。保存はしない）
  let spinSeq = 0;
  let autoTimer = null;
  const slotListeners = new Set();
  function setSlot(next) {
    const hotkeyChanged = next.settings.hotkey !== slot.settings.hotkey;
    const autoChanged = next.settings.autoEvery !== slot.settings.autoEvery || next.settings.on !== slot.settings.on;
    slot = next; srev++;
    persistSlot();
    sendAll("slot", slotPayload());
    if (autoChanged) scheduleAuto();
    for (const fn of slotListeners) { try { fn(slot, { hotkeyChanged }); } catch (e) { /* 通知先の不具合で止めない */ } }
  }
  function spinning() { return !!(lastSpin && Date.now() < lastSpin.at + lastSpin.spinMs); }
  // 回す。回っている最中・配信オフ・対象なしのときは null
  function spinSlot(rnd) {
    if (!slot.settings.on || spinning()) return null;
    const s = pickNext(slot.slides, slot.last, rnd);
    if (!s) return null;
    lastSpin = { seq: ++spinSeq, id: s.id, at: Date.now(), spinMs: slot.settings.spinSec * 1000 };
    slot = Object.assign({}, slot, { last: s.id }); srev++;
    persistSlot();
    sendAll("slot-spin", JSON.stringify(lastSpin));
    sendAll("slot", slotPayload());
    scheduleAuto();
    return lastSpin;
  }
  function scheduleAuto() {
    clearTimeout(autoTimer); autoTimer = null;
    const every = slot.settings.autoEvery;
    if (!every || !slot.settings.on) return;
    // 直前に回した時刻から数える（設定を変えるたびに最初から数え直さない）
    const since = lastSpin ? Date.now() - lastSpin.at : 0;
    autoTimer = setTimeout(function tick() {
      if (spinning()) { autoTimer = setTimeout(tick, 500); return; }
      if (!spinSlot()) scheduleAuto();
    }, Math.max(1000, every * 1000 - since));
  }
  scheduleAuto();

  // ---- 登録者カウンター ----
  const subsListeners = new Set();
  let lastStatus = "";
  function statusKey() { return subsStatus(subs, Date.now()).state; }
  function setSubs(next, info) {
    const before = JSON.stringify(publicSubs(subs));
    subs = ensureBase(next, Date.now());
    // 届いた数は毎回保存すると書き込みが多いので、数が変わったときと設定を変えたときだけ保存する
    const changed = before !== JSON.stringify(publicSubs(subs));
    if (changed || (info && info.force)) persistSubs();
    const st = statusKey();
    if (changed || st !== lastStatus || (info && info.force)) { lastStatus = st; subrev++; sendAll("subs", subsPayload()); }
    for (const fn of subsListeners) { try { fn(subs, info || {}); } catch (e) { /* 通知先の不具合で止めない */ } }
  }
  // Studio から読めた数（Chrome 拡張機能から届く）
  // url: 数を読んだページ（拡張機能が送ってくる）。登録者数ページの URL として覚える
  function setSubsReading(n, url) {
    const u = subsPageUrl(url);
    const next = Object.assign({}, subs, { read: n, readAt: Date.now() });
    const urlChanged = !!u && u !== subs.pageUrl;
    if (urlChanged) next.pageUrl = u;
    setSubs(next, { reading: true, force: urlChanged });
  }
  // 日付が変わったら増加数の基準を取り直す。数が届かなくなったら状態の表示を変える
  lastStatus = statusKey();
  const dayTimer = setInterval(() => {
    const n = ensureBase(subs, Date.now());
    if (n !== subs || statusKey() !== lastStatus) setSubs(n);
  }, 15000);

  function readJson(req, res, cb) {
    if (!originOk(req)) return send(res, 403, "forbidden");
    if (!/^application\/json/.test(req.headers["content-type"] || "")) return send(res, 415, "json only");
    let body = "";
    req.on("data", (c) => { body += c; if (body.length > 256 * 1024) req.destroy(); });
    req.on("end", () => {
      let j;
      try { j = JSON.parse(body); } catch (e) { return send(res, 400, "bad request"); }
      cb(j);
    });
  }

  // 他のWebサイトからの書き換えを防ぐため、Origin は自分自身だけ許可する
  function originOk(req) {
    const o = req.headers.origin;
    if (!o) return true;
    return o === "http://127.0.0.1:" + port || o === "http://localhost:" + port;
  }

  function send(res, code, body, type) {
    res.writeHead(code, { "Content-Type": type || "text/plain; charset=utf-8", "Cache-Control": "no-store" });
    res.end(body);
  }

  function serveFile(res, file) {
    if (!file) return send(res, 404, "not found");
    fs.readFile(file, (err, buf) => {
      if (err) return send(res, 404, "not found");
      send(res, 200, buf, MIME[path.extname(file)] || "application/octet-stream");
    });
  }

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    const p = url.pathname;

    if (p === "/events" && req.method === "GET") {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
      res.write("retry: 2000\n");
      res.write("event: state\ndata: " + payload() + "\n\n");
      res.write("event: counter\ndata: " + counterPayload() + "\n\n");
      res.write("event: promo\ndata: " + promoPayload() + "\n\n");
      res.write("event: slot\ndata: " + slotPayload() + "\n\n");
      res.write("event: subs\ndata: " + subsPayload() + "\n\n");
      res.write("event: caption\ndata: " + captionPayload() + "\n\n");
      res.write("event: caption-mic\ndata: " + micPayload() + "\n\n");
      clients.add(res);
      // マイクページは自分の接続で「開いている」ことを知らせる（バックグラウンドのタブではタイマーが間引かれるため、定期送信に頼らない）
      const isMic = url.searchParams.has("mic");
      if (isMic) { micClients.add(res); sendAll("caption-mic", micPayload()); }
      req.on("close", () => {
        clients.delete(res);
        if (isMic && micClients.delete(res)) sendAll("caption-mic", micPayload());
      });
      return;
    }

    if (p === "/api/state") {
      if (req.method === "GET") return send(res, 200, payload(), "application/json");
      if (req.method === "PUT") {
        return readJson(req, res, (j) => {
          let next;
          try { next = sanitizeState(j.state); } catch (e) { return send(res, 400, "bad request"); }
          state = next; rev++;
          persist(); broadcast();
          send(res, 200, JSON.stringify({ rev }), "application/json");
        });
      }
      return send(res, 405, "method not allowed");
    }

    if (p === "/api/counter") {
      if (req.method === "GET") return send(res, 200, counterPayload(), "application/json");
      return send(res, 405, "method not allowed");
    }
    if (p === "/api/counter/action") {
      if (req.method !== "POST") return send(res, 405, "method not allowed");
      return readJson(req, res, (j) => {
        if (!j || !counterAction(String(j.action), "button")) return send(res, 400, "bad request");
        send(res, 200, JSON.stringify({ rev: crev }), "application/json");
      });
    }
    if (p === "/api/counter/settings") {
      if (req.method !== "PUT") return send(res, 405, "method not allowed");
      return readJson(req, res, (j) => {
        if (!j || !j.settings || typeof j.settings !== "object") return send(res, 400, "bad request");
        setCounter(Object.assign({}, counter, { settings: sanitizeCounterSettings(j.settings) }));
        send(res, 200, JSON.stringify({ rev: crev }), "application/json");
      });
    }

    if (p === "/api/promo") {
      if (req.method === "GET") return send(res, 200, promoPayload(), "application/json");
      if (req.method === "PUT") {
        return readJson(req, res, (j) => {
          let next;
          try { next = sanitizePromo(j.promo); } catch (e) { return send(res, 400, "bad request"); }
          promo = next; prev++;
          persistPromo(); sendAll("promo", promoPayload());
          send(res, 200, JSON.stringify({ rev: prev }), "application/json");
        });
      }
      return send(res, 405, "method not allowed");
    }
    if (p === "/api/promo/show") {
      if (req.method !== "POST") return send(res, 405, "method not allowed");
      return readJson(req, res, (j) => {
        const id = j && typeof j.id === "string" ? j.id : "";
        if (!promo.slides.some((s) => s.id === id)) return send(res, 404, "not found");
        sendAll("promo-show", JSON.stringify({ id }));
        send(res, 200, "{}", "application/json");
      });
    }
    if (p === "/api/slot") {
      if (req.method === "GET") return send(res, 200, slotPayload(), "application/json");
      if (req.method === "PUT") {
        return readJson(req, res, (j) => {
          let next;
          try { next = sanitizeSlot(j.slot); } catch (e) { return send(res, 400, "bad request"); }
          // 直前の結果はサーバーが持っている方を使う（操作画面の古い値で上書きしない）
          next.last = next.slides.some((s) => s.id === slot.last) ? slot.last : null;
          setSlot(next);
          send(res, 200, JSON.stringify({ rev: srev }), "application/json");
        });
      }
      return send(res, 405, "method not allowed");
    }
    if (p === "/api/slot/spin") {
      if (req.method !== "POST") return send(res, 405, "method not allowed");
      return readJson(req, res, () => {
        if (!slot.settings.on) return send(res, 409, "off");
        if (spinning()) return send(res, 409, "spinning");
        const r = spinSlot();
        if (!r) return send(res, 409, "no slides");
        send(res, 200, JSON.stringify(r), "application/json");
      });
    }
    if (p === "/api/subs") {
      if (req.method === "GET") return send(res, 200, subsPayload(), "application/json");
      if (req.method === "PUT") {
        return readJson(req, res, (j) => {
          if (!j || !j.settings || typeof j.settings !== "object") return send(res, 400, "bad request");
          const next = applySubsSettings(subs, j.settings);
          const sourceChanged = next.source !== subs.source;
          // 数の取り方を変えたら、増加数は新しい取り方の数から数え直す
          if (sourceChanged) next.base = null;
          setSubs(next, { force: true, sourceChanged });
          send(res, 200, JSON.stringify({ rev: subrev }), "application/json");
        });
      }
      return send(res, 405, "method not allowed");
    }
    if (p === "/api/subs/reading") {
      if (req.method !== "POST") return send(res, 405, "method not allowed");
      // 送ってくるのは Chrome 拡張機能（Origin が chrome-extension://…）。普通の Web サイトからは受け付けない
      const o = req.headers.origin;
      if (o && !/^chrome-extension:\/\/[a-p]{32}$/.test(o) && !originOk(req)) return send(res, 403, "forbidden");
      if (!/^application\/json/.test(req.headers["content-type"] || "")) return send(res, 415, "json only");
      let body = "";
      req.on("data", (c) => { body += c; if (body.length > 1024) req.destroy(); });
      req.on("end", () => {
        let j;
        try { j = JSON.parse(body); } catch (e) { return send(res, 400, "bad request"); }
        const n = j && Number.isInteger(j.count) ? subsCount(j.count) : null;
        if (n === null) return send(res, 400, "bad request");
        setSubsReading(n, j.url);
        send(res, 200, "{}", "application/json");
      });
      return;
    }
    if (p === "/api/subs/base") {
      if (req.method !== "POST") return send(res, 405, "method not allowed");
      return readJson(req, res, () => {
        const c = currentCount(subs);
        if (c === null) return send(res, 409, "no count");
        const now = Date.now();
        setSubs(Object.assign({}, subs, { base: { count: c, at: now, day: dayOf(now) } }), { force: true });
        send(res, 200, JSON.stringify({ rev: subrev }), "application/json");
      });
    }
    if (p === "/api/caption") {
      if (req.method === "GET") return send(res, 200, captionPayload(), "application/json");
      if (req.method === "PUT") {
        return readJson(req, res, (j) => {
          if (!j || !j.settings || typeof j.settings !== "object") return send(res, 400, "bad request");
          caption = Object.assign({}, caption, { settings: sanitizeCaptionSettings(j.settings) }); caprev++;
          persistCaption(); sendAll("caption", captionPayload());
          send(res, 200, JSON.stringify({ rev: caprev }), "application/json");
        });
      }
      return send(res, 405, "method not allowed");
    }
    if (p === "/api/caption/line") {
      if (req.method !== "POST") return send(res, 405, "method not allowed");
      return readJson(req, res, (j) => {
        const line = sanitizeLine(j);
        if (!line) return send(res, 400, "bad request");
        // 字幕オフの間は配らない（マイクページ側でも止めているが、念のため）
        if (!caption.settings.on) return send(res, 409, "off");
        line.seq = ++lineSeq; line.at = Date.now();
        sendAll("caption-line", JSON.stringify(line));
        if (line.final) refineLine(line);
        send(res, 200, JSON.stringify({ seq: line.seq }), "application/json");
      });
    }
    if (p === "/api/caption/key") {
      if (req.method !== "PUT") return send(res, 405, "method not allowed");
      return readJson(req, res, (j) => {
        const k = j && typeof j.key === "string" ? j.key.trim() : null;
        if (k === null || k.length > 200 || /[\s"'<>]/.test(k)) return send(res, 400, "bad request");
        geminiKey = k;
        if (keyFile) {
          try { if (k) writeNow(keyFile, { gemini: k }); else fs.rmSync(keyFile, { force: true }); } catch (e) { return send(res, 500, "save failed"); }
        }
        refineStatus = null; caprev++;
        sendAll("caption", captionPayload());
        send(res, 200, JSON.stringify({ keySet: !!geminiKey }), "application/json");
      });
    }
    if (p === "/api/caption/mic") {
      if (req.method !== "POST") return send(res, 405, "method not allowed");
      return readJson(req, res, (j) => {
        const next = sanitizeMicStatus(j);
        const changed = JSON.stringify(next) !== JSON.stringify(micStatus);
        micStatus = next;
        if (changed) sendAll("caption-mic", micPayload());
        send(res, 200, "{}", "application/json");
      });
    }
    if (p === "/api/promo/image") {
      if (req.method !== "POST") return send(res, 405, "method not allowed");
      if (!originOk(req)) return send(res, 403, "forbidden");
      if (!/^image\//.test(req.headers["content-type"] || "")) return send(res, 415, "image only");
      const chunks = []; let size = 0, tooBig = false;
      req.on("data", (c) => { size += c.length; if (size > PROMO_LIMITS.imageBytes) { tooBig = true; chunks.length = 0; } else if (!tooBig) chunks.push(c); });
      req.on("end", () => {
        if (tooBig) return send(res, 413, "too large");
        const buf = Buffer.concat(chunks);
        const ext = imageExt(buf);
        if (!ext) return send(res, 415, "unsupported image");
        const name = crypto.createHash("sha256").update(buf).digest("hex").slice(0, 16) + "." + ext;
        try {
          fs.mkdirSync(imageDir, { recursive: true });
          const file = path.join(imageDir, name);
          if (!fs.existsSync(file)) fs.writeFileSync(file, buf);
        } catch (e) { return send(res, 500, "save failed"); }
        send(res, 200, JSON.stringify({ name }), "application/json");
      });
      return;
    }

    if (req.method !== "GET") return send(res, 405, "method not allowed");
    if (p.indexOf("/promo-img/") === 0) {
      const name = p.slice("/promo-img/".length);
      if (!IMAGE_RE.test(name)) return send(res, 404, "not found");
      return fs.readFile(path.join(imageDir, name), (err, buf) => {
        if (err) return send(res, 404, "not found");
        // 中身のハッシュが名前なので、内容は変わらない。キャッシュしてよい
        res.writeHead(200, { "Content-Type": MIME[path.extname(name)], "Cache-Control": "max-age=31536000, immutable", "X-Content-Type-Options": "nosniff" });
        res.end(buf);
      });
    }
    if (p === "/caption") return serveFile(res, path.join(publicDir, "caption.html"));
    if (p === "/mic") return serveFile(res, path.join(publicDir, "mic.html"));
    if (p === "/promo") return serveFile(res, path.join(publicDir, "promo.html"));
    if (p === "/slot") return serveFile(res, path.join(publicDir, "slot.html"));
    if (p === "/" || p === "/overlay") return serveFile(res, path.join(publicDir, "overlay.html"));
    if (p === "/control") return serveFile(res, path.join(publicDir, "control.html"));
    if (p === "/counter") return serveFile(res, path.join(publicDir, "counter.html"));
    return serveFile(res, safeJoin(publicDir, decodeURIComponent(p.slice(1))));
  });

  // プロキシ等で切られないよう、定期的に空行を送る
  const ping = setInterval(() => { for (const res of clients) res.write(": ping\n\n"); }, 15000);

  return {
    server,
    get url() { return "http://127.0.0.1:" + port + "/"; },
    getState: () => ({ rev, state }),
    getCounter: () => ({ rev: crev, counter }),
    getPromo: () => ({ rev: prev, promo }),
    getSlot: () => ({ rev: srev, slot, spin: lastSpin }),
    spinSlot,
    getSubs: () => ({ rev: subrev, subs, view: publicSubs(subs), status: subsStatus(subs, Date.now()) }),
    setSubsReading,
    getCaption: () => ({ rev: caprev, caption, mic: micStatus }),
    onSubsChange(fn) { subsListeners.add(fn); return () => subsListeners.delete(fn); },
    onSlotChange(fn) { slotListeners.add(fn); return () => slotListeners.delete(fn); },
    counterAction,
    onCounterChange(fn) { counterListeners.add(fn); return () => counterListeners.delete(fn); },
    listen() {
      return new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, host, () => { server.off("error", reject); resolve(); });
      });
    },
    close() {
      clearInterval(ping);
      clearTimeout(autoTimer);
      clearInterval(dayTimer);
      for (const res of clients) res.end();
      clients.clear();
      flushSaves();
      return new Promise((r) => { server.close(() => r()); server.closeAllConnections(); });
    },
  };
}

module.exports = { createServer };

// `npm run serve` で Electron なしでも動かせる（開発・確認用）
if (require.main === module) {
  const port = Number(process.env.PORT) || 4630;
  const s = createServer({ port, dataDir: path.join(__dirname, "..", ".data") });
  s.listen().then(() => {
    console.log("overlay: " + s.url);
    console.log("control: " + s.url + "control");
  }, (e) => { console.error(e.message); process.exit(1); });
}
