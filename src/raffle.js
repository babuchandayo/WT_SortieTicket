"use strict";
// 抽選会（名前ルーレット）の状態と検査。
// 参加者の名前を円盤に並べ、サーバーで 1 人を抽選する。一度当たった人は won になり、次からは抽選に入らない
// （円盤にはグレーのマスとして残る）。景品は複数種類を個数付きで持ち、配信には縦に並べて常に表示する。
// 回すときは「今の景品」（current。なくなったら次に残っている景品）を当てる。
// 抽選のたびに「時刻・名前・景品」をログに残す（raffle.json と、テキストの raffle-log.txt）。
// 抽選後に出す「当選者リスト」は、人が手で入力した文字をそのまま表示する（ログから下書きを作ることもできる）。

const { sanitizeHotkey } = require("./counter");

const LIMITS = {
  maxEntries: 200,
  name: 40,
  prize: 40,
  maxLog: 1000,
  maxPrizes: 12,
  maxCount: 99,
  listTitle: 30,
  listText: 6000,
  listLines: 60,
  minSpin: 3, maxSpin: 20,
};

function defaultRaffleSettings() {
  return {
    on: true,             // 配信に出す
    spinSec: 8,           // 回っている時間（秒）
    sound: true,          // 効果音
    volume: 70,           // 0〜100
    cheer: true,          // 当選時の歓声
    hotkey: "Ctrl+Alt+R", // 回すホットキー（"" = なし）
  };
}

function defaultRaffle() {
  return {
    entries: [],          // { id, name, won }
    prizes: [],           // { id, name, count, given }（上から順。given = 当たった数）
    current: null,        // 次に回す景品の id
    log: [],              // { at, name, prize }（古い順）
    list: { visible: false, title: "当選者一覧", text: "" },
    settings: defaultRaffleSettings(),
  };
}

function int(v, min, max, dflt) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return dflt;
  return Math.max(min, Math.min(max, n));
}
function line(v, max) {
  return typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "";
}
function cleanId(v) { return String(v || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40); }

// 複数行の文字（当選者リスト）。改行とタブは残し、他の制御文字は消す
function multiline(v, maxLen, maxLines) {
  if (typeof v !== "string") return "";
  return v.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "")
    .split("\n").slice(0, maxLines).map((l) => l.replace(/\s+$/, "")).join("\n").slice(0, maxLen);
}

function sanitizeRaffleSettings(st) {
  const d = defaultRaffleSettings();
  const s = st && typeof st === "object" ? st : {};
  const hk = sanitizeHotkey(s.hotkey);
  return {
    on: typeof s.on === "boolean" ? s.on : d.on,
    spinSec: int(s.spinSec, LIMITS.minSpin, LIMITS.maxSpin, d.spinSec),
    sound: typeof s.sound === "boolean" ? s.sound : d.sound,
    volume: int(s.volume, 0, 100, d.volume),
    cheer: typeof s.cheer === "boolean" ? s.cheer : d.cheer,
    hotkey: hk === null ? d.hotkey : hk,
  };
}

function sanitizeRaffle(p) {
  if (!p || typeof p !== "object") throw new Error("raffle must be an object");
  const seenId = new Set();
  const entries = [];
  for (const e of Array.isArray(p.entries) ? p.entries : []) {
    if (!e || typeof e !== "object") continue;
    const id = cleanId(e.id), name = line(e.name, LIMITS.name);
    if (!id || !name || seenId.has(id)) continue;
    seenId.add(id);
    entries.push({ id, name, won: e.won === true });
    if (entries.length >= LIMITS.maxEntries) break;
  }
  const log = (Array.isArray(p.log) ? p.log : [])
    .filter((l) => l && typeof l === "object" && Number.isFinite(l.at) && line(l.name, LIMITS.name))
    .map((l) => ({ at: Math.round(l.at), name: line(l.name, LIMITS.name), prize: line(l.prize, LIMITS.prize) }))
    .slice(-LIMITS.maxLog);
  const li = p.list && typeof p.list === "object" ? p.list : {};
  const seenP = new Set();
  let prizes = [];
  for (const x of Array.isArray(p.prizes) ? p.prizes : []) {
    if (!x || typeof x !== "object") continue;
    const id = cleanId(x.id), name = line(x.name, LIMITS.prize);
    if (!id || !name || seenP.has(id)) continue;
    seenP.add(id);
    const count = int(x.count, 1, LIMITS.maxCount, 1);
    prizes.push({ id, name, count, given: int(x.given, 0, count, 0) });
    if (prizes.length >= LIMITS.maxPrizes) break;
  }
  // 前の版（景品 1 つの prize）から
  if (!Array.isArray(p.prizes) && line(p.prize, LIMITS.prize)) prizes = [{ id: "p1", name: line(p.prize, LIMITS.prize), count: 1, given: 0 }];
  const current = typeof p.current === "string" && prizes.some((x) => x.id === p.current) ? p.current : null;
  return {
    entries,
    prizes,
    current: nextPrizeId({ prizes, current }),
    log,
    list: {
      visible: li.visible === true,
      title: typeof li.title === "string" ? line(li.title, LIMITS.listTitle) : "当選者一覧",
      text: multiline(li.text, LIMITS.listText, LIMITS.listLines),
    },
    settings: sanitizeRaffleSettings(p.settings),
  };
}

// まだ当たっていない人
function remaining(r) { return r.entries.filter((e) => !e.won); }

// 次に回す景品の id。current が残っていればそれ、なければ上から順に残っているもの。全部なくなったら null
function nextPrizeId(r) {
  const left = (x) => x.given < x.count;
  const cur = r.prizes.find((x) => x.id === r.current);
  if (cur && left(cur)) return cur.id;
  const n = r.prizes.find(left);
  return n ? n.id : null;
}
function currentPrize(r) { const id = nextPrizeId(r); return r.prizes.find((x) => x.id === id) || null; }

// 1 人を抽選する。当選者がいなければ null。
// offset は止まる位置のずれ（マスの幅に対する割合、-0.35〜0.35）。毎回ど真ん中に止まると作り物っぽいため
function pickWinner(r, rnd) {
  const rand = typeof rnd === "function" ? rnd : Math.random;
  const pool = remaining(r);
  if (!pool.length) return null;
  const w = pool[Math.min(pool.length - 1, Math.floor(rand() * pool.length))];
  const offset = Math.round((rand() * 0.7 - 0.35) * 1000) / 1000;
  return { id: w.id, name: w.name, offset };
}

// 抽選の結果を反映した次の状態（当選者を won にし、今の景品を 1 つ減らし、ログに足す）
function applyWin(r, id, at) {
  const e = r.entries.find((x) => x.id === id);
  if (!e) return r;
  const pz = currentPrize(r);
  const entries = r.entries.map((x) => (x.id === id ? Object.assign({}, x, { won: true }) : x));
  const prizes = r.prizes.map((x) => (pz && x.id === pz.id ? Object.assign({}, x, { given: x.given + 1 }) : x));
  const log = r.log.concat([{ at, name: e.name, prize: pz ? pz.name : "" }]).slice(-LIMITS.maxLog);
  const next = Object.assign({}, r, { entries, prizes, log });
  next.current = nextPrizeId(Object.assign({}, next, { current: pz ? pz.id : r.current }));
  return next;
}

function pad(n) { return String(n).padStart(2, "0"); }
function timeText(at) {
  const d = new Date(at);
  return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) + " " + pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":" + pad(d.getSeconds());
}
// テキストのログ 1 行（タブ区切り：時刻 / 名前 / 景品）
function logLine(l) { return timeText(l.at) + "\t" + l.name + "\t" + (l.prize || "（景品なし）"); }

// 当選者リストの 1 行を「名前」と「景品」に分ける（タブか「／」か「 / 」で区切る。なければ名前だけ）
function splitListLine(s) {
  const m = /^(.*?)\s*(?:\t|／|\s\/\s)\s*(.*)$/.exec(s);
  return m ? { name: m[1].trim(), prize: m[2].trim() } : { name: s.trim(), prize: "" };
}

module.exports = {
  LIMITS, defaultRaffle, defaultRaffleSettings, sanitizeRaffle, sanitizeRaffleSettings,
  remaining, nextPrizeId, currentPrize, pickWinner, applyWin, logLine, timeText, splitListLine,
};
