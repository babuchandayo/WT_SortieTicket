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
//   GET  /teams                   … 組み分け（★/✚チーム）のオーバーレイ
//   GET  /api/teams               … 組み分けの現在の状態
//   PUT  /api/teams               … 組み分けの更新（操作画面から）
//   POST /api/teams/toggle        … 表示/非表示の切り替え（{ visible } で指定、なければ反転）
//   POST /api/teams/shuffle       … ランダムに振り分ける（固定の人は動かさない）
//   GET  /raffle                  … 抽選会（名前ルーレット）のオーバーレイ
//   GET  /raffle-list             … 抽選会の当選者リスト（手入力）のオーバーレイ
//   GET  /api/raffle              … 抽選会の現在の状態
//   PUT  /api/raffle              … 抽選会の更新（参加者・景品・リスト・設定。当選とログはサーバーが持つ方を使う）
//   POST /api/raffle/spin         … ルーレットを回す（結果はサーバーが抽選し、当選者を除外してログに残す）
//   POST /api/raffle/won          … 当選済みの取り消し／付け直し（{ id, won } または { all: false }）
//   POST /api/raffle/log/clear    … ログを消す（テキストのログファイルは残す）
//   POST /api/raffle/list         … 当選者リストの表示/非表示（{ visible } で指定、なければ反転）
//   GET  /gallery                 … 画像表示（保存した画像・スライド）のオーバーレイ
//   GET  /api/gallery             … 画像表示の現在の状態
//   PUT  /api/gallery             … 画像表示の更新（並び・名前・設定。表示中の画像と表示/非表示はサーバーが持つ方を使う）
//   POST /api/gallery/show        … 指定した画像を出す（{ id }）
//   POST /api/gallery/step        … 前/次の画像を出す（{ dir: 1 | -1 }）
//   POST /api/gallery/toggle      … 表示/非表示の切り替え（{ visible } で指定、なければ反転）
//   GET  /bingo                   … ビンゴ表示のオーバーレイ
//   GET  /api/bingo               … ビンゴの現在の状態
//   PUT  /api/bingo               … ビンゴの更新（マス・大きさ・表示/非表示・見た目をまとめて）
//   GET  /welcome                 … ウェルカム演出（初見・再訪・メンバー加入）のオーバーレイ
//   GET  /api/welcome             … ウェルカム演出の設定・常連リスト・直近に届いたコメントの記録
//   PUT  /api/welcome             … ウェルカム演出の設定・常連リストの更新（操作画面から）
//   POST /api/welcome/event       … わんコメのプラグインからコメントを受け取る（{ comments: [...] }、必要な項目だけ）
//   POST /api/welcome/test        … テスト出力（{ kind, name }）
//   POST /api/welcome/reset       … この配信で迎えた人の記録を消す（次のコメントでもう一度迎える）
//   POST /api/welcome/log/clear   … 直近に届いたコメントの記録を消す
//   画像のアップロードは告知スライドと同じ POST /api/promo/image、配信は /promo-img/<name>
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
const { sanitizeTeams, defaultTeams, shuffleTeams } = require("./teams");
const { sanitizeRaffle, defaultRaffle, pickWinner, applyWin, logLine } = require("./raffle");
const { sanitizeGallery, defaultGallery, showItem, stepItem, toggleGallery, usedGalleryImages } = require("./gallery");
const { sanitizeBingo, defaultBingo } = require("./bingo");
const { sanitizeWelcome, defaultWelcome, pickEvent, classify, usedWelcomeImages, KINDS: WELCOME_KINDS, LIMITS: WELCOME_LIMITS } = require("./welcome");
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
  ".mp3": "audio/mpeg",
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
  const teamsFile = opts.dataDir ? path.join(opts.dataDir, "teams.json") : null;
  let trev = 0;
  let teams = defaultTeams();
  if (teamsFile) {
    try { teams = sanitizeTeams(JSON.parse(fs.readFileSync(teamsFile, "utf8"))); } catch (e) { /* 初回起動など */ }
  }
  const raffleFile = opts.dataDir ? path.join(opts.dataDir, "raffle.json") : null;
  const raffleLogFile = opts.dataDir ? path.join(opts.dataDir, "raffle-log.txt") : null;
  let rrev = 0;
  let raffle = defaultRaffle();
  if (raffleFile) {
    try { raffle = sanitizeRaffle(JSON.parse(fs.readFileSync(raffleFile, "utf8"))); } catch (e) { /* 初回起動など */ }
  }
  const galleryFile = opts.dataDir ? path.join(opts.dataDir, "gallery.json") : null;
  let grev = 0;
  let gallery = defaultGallery();
  if (galleryFile) {
    try { gallery = sanitizeGallery(JSON.parse(fs.readFileSync(galleryFile, "utf8"))); } catch (e) { /* 初回起動など */ }
  }
  const bingoFile = opts.dataDir ? path.join(opts.dataDir, "bingo.json") : null;
  let brev = 0;
  let bingo = defaultBingo();
  if (bingoFile) {
    try { bingo = sanitizeBingo(JSON.parse(fs.readFileSync(bingoFile, "utf8"))); } catch (e) { /* 初回起動など */ }
  }
  const welcomeFile = opts.dataDir ? path.join(opts.dataDir, "welcome.json") : null;
  let wrev = 0;
  let welcome = defaultWelcome();
  if (welcomeFile) {
    try { welcome = sanitizeWelcome(JSON.parse(fs.readFileSync(welcomeFile, "utf8"))); } catch (e) { /* 初回起動など */ }
  }
  // どのスライドからも使われなくなった画像は起動時に片付ける（告知スライド・スロット告知・画像表示で同じフォルダを使う）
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
  // （起動中は消さない。削除したスライドを作り直したときなどに残っていた方が安全なため）
  try {
    const used = usedImages(promo);
    for (const f of usedSlotImages(slot)) used.add(f);
    for (const f of usedGalleryImages(gallery)) used.add(f);
    for (const f of usedWelcomeImages(welcome)) used.add(f);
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
  function persistTeams() { saveLater(teamsFile, () => teams); }
  function persistRaffle() { saveLater(raffleFile, () => raffle); }
  function persistGallery() { saveLater(galleryFile, () => gallery); }
  function persistBingo() { saveLater(bingoFile, () => bingo); }
  function persistWelcome() { saveLater(welcomeFile, () => welcome); }
  function persistCaption() { saveLater(captionFile, () => caption); }

  const clients = new Set();
  function payload() { return JSON.stringify({ rev, state }); }
  function counterPayload() { return JSON.stringify({ rev: crev, counter }); }
  function promoPayload() { return JSON.stringify({ rev: prev, promo }); }
  function subsPayload() { return JSON.stringify({ rev: subrev, subs, view: publicSubs(subs), status: subsStatus(subs, Date.now()), now: Date.now() }); }
  function teamsPayload() { return JSON.stringify({ rev: trev, teams }); }
  function rafflePayload() { return JSON.stringify({ rev: rrev, raffle, spin: raffleSpin, now: Date.now() }); }
  function galleryPayload() { return JSON.stringify({ rev: grev, gallery }); }
  function bingoPayload() { return JSON.stringify({ rev: brev, bingo }); }
  function welcomePayload() { return JSON.stringify({ rev: wrev, welcome, log: welcomeLog, seen: welcomeSeen.size }); }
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

  // ---- 組み分け ----
  const teamsListeners = new Set();
  function setTeams(next) {
    const hotkeyChanged = next.settings.hotkey !== teams.settings.hotkey;
    teams = next; trev++;
    persistTeams();
    sendAll("teams", teamsPayload());
    for (const fn of teamsListeners) { try { fn(teams, { hotkeyChanged }); } catch (e) { /* 通知先の不具合で止めない */ } }
  }
  function toggleTeams(visible) {
    const v = typeof visible === "boolean" ? visible : !teams.settings.visible;
    setTeams({ members: teams.members, settings: Object.assign({}, teams.settings, { visible: v }) });
    return v;
  }

  // ---- 抽選会（名前ルーレット） ----
  // 抽選はサーバーで行い、結果をすべてのオーバーレイ（OBS・プレビュー）に同じものとして配る。
  // 回した時点で当選者を除外してログに残す（止まるまでの間に操作画面を触っても結果は変わらない）
  let raffleSpin = null;   // { seq, id, name, prize, offset, at, spinMs, wheel: [{ id, name, won }] }（直近に回したとき。保存はしない）
  let raffleSeq = 0;
  const raffleListeners = new Set();
  function setRaffle(next) {
    const hotkeyChanged = next.settings.hotkey !== raffle.settings.hotkey;
    raffle = next; rrev++;
    persistRaffle();
    sendAll("raffle", rafflePayload());
    for (const fn of raffleListeners) { try { fn(raffle, { hotkeyChanged }); } catch (e) { /* 通知先の不具合で止めない */ } }
  }
  function raffleSpinning() { return !!(raffleSpin && Date.now() < raffleSpin.at + raffleSpin.spinMs); }
  // 回す。回っている最中・配信オフ・残りなしのときは null
  function spinRaffle(rnd) {
    if (!raffle.settings.on || raffleSpinning()) return null;
    const w = pickWinner(raffle, rnd);
    if (!w) return null;
    const at = Date.now();
    raffleSpin = {
      seq: ++raffleSeq, id: w.id, name: w.name, prize: raffle.prize, offset: w.offset, at, spinMs: raffle.settings.spinSec * 1000,
      wheel: raffle.entries.map((e) => ({ id: e.id, name: e.name, won: e.won })),   // 回す前の円盤（当選者はまだ色付き）
    };
    const next = applyWin(raffle, w.id, at);
    if (raffleLogFile) {
      try {
        fs.mkdirSync(path.dirname(raffleLogFile), { recursive: true });
        fs.appendFileSync(raffleLogFile, logLine(next.log[next.log.length - 1]) + "\n");
      } catch (e) { /* ログが書けなくても抽選は止めない */ }
    }
    sendAll("raffle-spin", JSON.stringify(raffleSpin));
    setRaffle(next);
    return raffleSpin;
  }
  function toggleRaffleList(visible) {
    const v = typeof visible === "boolean" ? visible : !raffle.list.visible;
    setRaffle(Object.assign({}, raffle, { list: Object.assign({}, raffle.list, { visible: v }) }));
    return v;
  }

  // ---- 画像表示 ----
  const galleryListeners = new Set();
  function setGallery(next) {
    const hotkeysChanged = JSON.stringify(next.settings.hotkeys) !== JSON.stringify(gallery.settings.hotkeys);
    gallery = next; grev++;
    persistGallery();
    sendAll("gallery", galleryPayload());
    for (const fn of galleryListeners) { try { fn(gallery, { hotkeysChanged }); } catch (e) { /* 通知先の不具合で止めない */ } }
  }
  // 出す画像・表示/非表示の操作。変えられなければ null
  function galleryShow(id) { const n = showItem(gallery, id); if (n) setGallery(n); return n; }
  function galleryStep(dir) { const n = stepItem(gallery, dir); if (n) setGallery(n); return n; }
  function galleryToggle(visible) { const n = toggleGallery(gallery, visible); if (n) setGallery(n); return n; }

  // ---- ウェルカム演出 ----
  // 迎えた人の記録（welcomeSeen）と、直近に届いたコメントの記録（welcomeLog）はメモリだけに持つ（アプリを閉じれば消える）。
  // 記録は判定に使った項目だけで、コメント本文は受け取らない
  const welcomeSeen = new Set();
  let welcomeLog = [];
  let welcomeSeq = 0;
  function setWelcome(next) { welcome = next; wrev++; persistWelcome(); sendAll("welcome", welcomePayload()); }
  function welcomeShow(item) {
    const label = welcome.settings.labels[item.labelKey] || "";
    const shown = { seq: ++welcomeSeq, kind: item.kind, label, name: item.name, count: item.count || 0, test: !!item.test, at: Date.now() };
    sendAll("welcome-show", JSON.stringify(shown));
    return shown;
  }
  function welcomeEvents(list) {
    const out = [];
    for (const raw of list) {
      const ev = pickEvent(raw);
      if (!ev) continue;
      const r = welcome.on ? classify(ev, welcome, welcomeSeen) : null;
      welcomeLog.push(Object.assign({ at: Date.now(), result: r ? r.labelKey : "" }, ev));
      if (r) out.push(welcomeShow(r));
    }
    if (welcomeLog.length > WELCOME_LIMITS.log) welcomeLog = welcomeLog.slice(-WELCOME_LIMITS.log);
    wrev++; sendAll("welcome", welcomePayload());
    return out;
  }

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
      res.write("event: teams\ndata: " + teamsPayload() + "\n\n");
      res.write("event: raffle\ndata: " + rafflePayload() + "\n\n");
      res.write("event: gallery\ndata: " + galleryPayload() + "\n\n");
      res.write("event: bingo\ndata: " + bingoPayload() + "\n\n");
      res.write("event: welcome\ndata: " + welcomePayload() + "\n\n");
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
    if (p === "/api/teams") {
      if (req.method === "GET") return send(res, 200, teamsPayload(), "application/json");
      if (req.method === "PUT") {
        return readJson(req, res, (j) => {
          let next;
          try { next = sanitizeTeams(j.teams); } catch (e) { return send(res, 400, "bad request"); }
          // 表示/非表示は toggle（ボタン・ホットキー）だけで変える。操作画面の古い値で上書きしない
          next.settings.visible = teams.settings.visible;
          setTeams(next);
          send(res, 200, JSON.stringify({ rev: trev }), "application/json");
        });
      }
      return send(res, 405, "method not allowed");
    }
    if (p === "/api/teams/toggle") {
      if (req.method !== "POST") return send(res, 405, "method not allowed");
      return readJson(req, res, (j) => {
        const v = toggleTeams(j ? j.visible : undefined);
        send(res, 200, JSON.stringify({ rev: trev, visible: v }), "application/json");
      });
    }
    if (p === "/api/teams/shuffle") {
      if (req.method !== "POST") return send(res, 405, "method not allowed");
      return readJson(req, res, () => {
        if (!teams.members.length) return send(res, 409, "no members");
        setTeams(shuffleTeams(teams));
        send(res, 200, teamsPayload(), "application/json");
      });
    }
    if (p === "/api/raffle") {
      if (req.method === "GET") return send(res, 200, rafflePayload(), "application/json");
      if (req.method === "PUT") {
        return readJson(req, res, (j) => {
          let next;
          try { next = sanitizeRaffle(j.raffle); } catch (e) { return send(res, 400, "bad request"); }
          // 当選済み・ログ・リストの表示/非表示はサーバーが持つ方を使う（操作画面の古い値で上書きしない）
          const won = new Set(raffle.entries.filter((e) => e.won).map((e) => e.id));
          next.entries = next.entries.map((e) => Object.assign(e, { won: won.has(e.id) }));
          next.log = raffle.log;
          next.list.visible = raffle.list.visible;
          setRaffle(next);
          send(res, 200, JSON.stringify({ rev: rrev }), "application/json");
        });
      }
      return send(res, 405, "method not allowed");
    }
    if (p === "/api/raffle/spin") {
      if (req.method !== "POST") return send(res, 405, "method not allowed");
      return readJson(req, res, () => {
        if (!raffle.settings.on) return send(res, 409, "off");
        if (raffleSpinning()) return send(res, 409, "spinning");
        const r = spinRaffle();
        if (!r) return send(res, 409, "no entries");
        send(res, 200, JSON.stringify(r), "application/json");
      });
    }
    if (p === "/api/raffle/won") {
      if (req.method !== "POST") return send(res, 405, "method not allowed");
      return readJson(req, res, (j) => {
        if (!j || typeof j !== "object") return send(res, 400, "bad request");
        let entries;
        if (j.all === false) entries = raffle.entries.map((e) => Object.assign({}, e, { won: false }));
        else {
          if (typeof j.id !== "string" || typeof j.won !== "boolean" || !raffle.entries.some((e) => e.id === j.id)) return send(res, 400, "bad request");
          entries = raffle.entries.map((e) => (e.id === j.id ? Object.assign({}, e, { won: j.won }) : e));
        }
        setRaffle(Object.assign({}, raffle, { entries }));
        send(res, 200, JSON.stringify({ rev: rrev }), "application/json");
      });
    }
    if (p === "/api/raffle/log/clear") {
      if (req.method !== "POST") return send(res, 405, "method not allowed");
      return readJson(req, res, () => {
        setRaffle(Object.assign({}, raffle, { log: [] }));
        send(res, 200, JSON.stringify({ rev: rrev }), "application/json");
      });
    }
    if (p === "/api/raffle/list") {
      if (req.method !== "POST") return send(res, 405, "method not allowed");
      return readJson(req, res, (j) => {
        const v = toggleRaffleList(j ? j.visible : undefined);
        send(res, 200, JSON.stringify({ rev: rrev, visible: v }), "application/json");
      });
    }
    if (p === "/api/gallery") {
      if (req.method === "GET") return send(res, 200, galleryPayload(), "application/json");
      if (req.method === "PUT") {
        return readJson(req, res, (j) => {
          let next;
          try { next = sanitizeGallery(j.gallery); } catch (e) { return send(res, 400, "bad request"); }
          // 表示中の画像と表示/非表示はサーバーが持つ方を使う（操作画面の古い値で上書きしない）。
          // 表示中の画像が消されたら隠す
          const keep = next.items.some((it) => it.id === gallery.current);
          next.current = keep ? gallery.current : null;
          next.visible = keep && gallery.visible;
          setGallery(next);
          send(res, 200, JSON.stringify({ rev: grev }), "application/json");
        });
      }
      return send(res, 405, "method not allowed");
    }
    if (p === "/api/gallery/show") {
      if (req.method !== "POST") return send(res, 405, "method not allowed");
      return readJson(req, res, (j) => {
        if (!galleryShow(j && typeof j.id === "string" ? j.id : "")) return send(res, 404, "not found");
        send(res, 200, JSON.stringify({ rev: grev }), "application/json");
      });
    }
    if (p === "/api/gallery/step") {
      if (req.method !== "POST") return send(res, 405, "method not allowed");
      return readJson(req, res, (j) => {
        const dir = j && (j.dir === 1 || j.dir === -1) ? j.dir : 0;
        if (!dir) return send(res, 400, "bad request");
        if (!galleryStep(dir)) return send(res, 409, "no images");
        send(res, 200, JSON.stringify({ rev: grev, current: gallery.current }), "application/json");
      });
    }
    if (p === "/api/gallery/toggle") {
      if (req.method !== "POST") return send(res, 405, "method not allowed");
      return readJson(req, res, (j) => {
        if (!galleryToggle(j ? j.visible : undefined)) return send(res, 409, "no images");
        send(res, 200, JSON.stringify({ rev: grev, visible: gallery.visible }), "application/json");
      });
    }
    if (p === "/api/bingo") {
      if (req.method === "GET") return send(res, 200, bingoPayload(), "application/json");
      if (req.method === "PUT") {
        return readJson(req, res, (j) => {
          let next;
          try { next = sanitizeBingo(j.bingo); } catch (e) { return send(res, 400, "bad request"); }
          bingo = next; brev++;
          persistBingo();
          sendAll("bingo", bingoPayload());
          send(res, 200, JSON.stringify({ rev: brev }), "application/json");
        });
      }
      return send(res, 405, "method not allowed");
    }
    if (p === "/api/welcome") {
      if (req.method === "GET") return send(res, 200, welcomePayload(), "application/json");
      if (req.method === "PUT") {
        return readJson(req, res, (j) => {
          let next;
          try { next = sanitizeWelcome(j.welcome); } catch (e) { return send(res, 400, "bad request"); }
          setWelcome(next);
          send(res, 200, JSON.stringify({ rev: wrev }), "application/json");
        });
      }
      return send(res, 405, "method not allowed");
    }
    if (p === "/api/welcome/event") {
      if (req.method !== "POST") return send(res, 405, "method not allowed");
      // 送ってくるのはわんコメのプラグイン（Node.js なので Origin なし）。Web サイトからは readJson の Origin 確認で断る
      return readJson(req, res, (j) => {
        const list = j && Array.isArray(j.comments) ? j.comments.slice(0, 200) : null;
        if (!list) return send(res, 400, "bad request");
        const shown = welcomeEvents(list);
        send(res, 200, JSON.stringify({ shown: shown.length }), "application/json");
      });
    }
    if (p === "/api/welcome/test") {
      if (req.method !== "POST") return send(res, 405, "method not allowed");
      return readJson(req, res, (j) => {
        const kind = j && WELCOME_KINDS.indexOf(j.kind) >= 0 ? j.kind : "first";
        const name = (j && typeof j.name === "string" ? j.name : "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, WELCOME_LIMITS.name) || "テストさん";
        const labelKey = kind === "member" ? (j && /^member(Join|Continue|Gift|GiftReceived)$/.test(j.labelKey) ? j.labelKey : "memberJoin") : kind;
        const shown = welcomeShow({ kind, labelKey, name, count: labelKey === "memberGift" ? 5 : 0, test: true });
        send(res, 200, JSON.stringify(shown), "application/json");
      });
    }
    if (p === "/api/welcome/reset") {
      if (req.method !== "POST") return send(res, 405, "method not allowed");
      return readJson(req, res, () => {
        welcomeSeen.clear(); wrev++; sendAll("welcome", welcomePayload());
        send(res, 200, "{}", "application/json");
      });
    }
    if (p === "/api/welcome/log/clear") {
      if (req.method !== "POST") return send(res, 405, "method not allowed");
      return readJson(req, res, () => {
        welcomeLog = []; wrev++; sendAll("welcome", welcomePayload());
        send(res, 200, "{}", "application/json");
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
    if (p === "/gallery") return serveFile(res, path.join(publicDir, "gallery.html"));
    if (p === "/bingo") return serveFile(res, path.join(publicDir, "bingo.html"));
    if (p === "/welcome") return serveFile(res, path.join(publicDir, "welcome.html"));
    if (p === "/teams") return serveFile(res, path.join(publicDir, "teams.html"));
    if (p === "/raffle") return serveFile(res, path.join(publicDir, "raffle.html"));
    if (p === "/raffle-list") return serveFile(res, path.join(publicDir, "raffle-list.html"));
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
    getTeams: () => ({ rev: trev, teams }),
    toggleTeams,
    onTeamsChange(fn) { teamsListeners.add(fn); return () => teamsListeners.delete(fn); },
    getRaffle: () => ({ rev: rrev, raffle, spin: raffleSpin }),
    spinRaffle,
    toggleRaffleList,
    onRaffleChange(fn) { raffleListeners.add(fn); return () => raffleListeners.delete(fn); },
    getGallery: () => ({ rev: grev, gallery }),
    galleryShow,
    galleryStep,
    galleryToggle,
    onGalleryChange(fn) { galleryListeners.add(fn); return () => galleryListeners.delete(fn); },
    getBingo: () => ({ rev: brev, bingo }),
    getWelcome: () => ({ rev: wrev, welcome, log: welcomeLog, seen: welcomeSeen.size }),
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
