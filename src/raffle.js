"use strict";
// 抽選会（名前ルーレット）の状態と検査。
// 参加者の名前を円盤に並べ、サーバーで 1 人を抽選する。一度当たった人は won になり、次からは抽選に入らない
// （円盤にはグレーのマスとして残る）。景品は固定の 1 つを常に表示する。
// 抽選のたびに「時刻・名前・景品」をログに残す（raffle.json と、テキストの raffle-log.txt）。
// 抽選後に出す「当選者リスト」は、人が手で入力した文字をそのまま表示する（ログから下書きを作ることもできる）。

const { sanitizeHotkey } = require("./counter");

const LIMITS = {
  maxEntries: 200,
  name: 40,
  prize: 40,
  maxLog: 1000,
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
    prize: "",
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
  return {
    entries,
    prize: line(p.prize, LIMITS.prize),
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

// 抽選の結果を反映した次の状態（当選者を won にし、ログに足す）
function applyWin(r, id, at) {
  const e = r.entries.find((x) => x.id === id);
  if (!e) return r;
  const entries = r.entries.map((x) => (x.id === id ? Object.assign({}, x, { won: true }) : x));
  const log = r.log.concat([{ at, name: e.name, prize: r.prize }]).slice(-LIMITS.maxLog);
  return Object.assign({}, r, { entries, log });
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
  remaining, pickWinner, applyWin, logLine, timeText, splitListLine,
};
