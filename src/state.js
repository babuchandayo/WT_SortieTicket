"use strict";
// 状態の形と、外から来た値の検査・補正

const LIMITS = { maxEntries: 20, maxSlots: 3, maxGames: 9 };

function defaultSettings() {
  return {
    showLegend: true,   // 左端に「見方」枠を出す
    defaultGames: 2,    // 新しい区分の試合数
    defaultSlots: 3,    // 新しい区分の残参加枠（配信者を除いて最大3）
    telop: defaultTelop(), // 待機列の代わりに出すテロップ（待機列を使わない企画用）
  };
}

// テロップ: on のあいだは待機列（見方枠・区分）を隠して、同じ場所にテロップを出す
const TELOP_COLORS = ["air", "ground", "event", "wot", "dark"];
const TELOP_MAX = 120, TELOP_PRESETS_MAX = 20;
function defaultTelop() {
  return { on: false, text: "", color: "dark", presets: [] };
}
function telopText(v) {
  return typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, TELOP_MAX) : "";
}
function sanitizeTelop(t) {
  const d = defaultTelop();
  if (!t || typeof t !== "object") return d;
  const seen = new Set();
  const presets = (Array.isArray(t.presets) ? t.presets : [])
    .map(telopText)
    .filter((x) => x && !seen.has(x) && seen.add(x))
    .slice(0, TELOP_PRESETS_MAX);
  return {
    on: t.on === true,
    text: telopText(t.text),
    color: TELOP_COLORS.includes(t.color) ? t.color : d.color,
    presets,
  };
}

function defaultState() {
  return { queue: [], settings: defaultSettings() };
}

function int(v, min, max, dflt) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return dflt;
  return Math.max(min, Math.min(max, n));
}

function fmtBR(v) {
  const n = parseFloat(String(v).replace(",", "."));
  if (!Number.isFinite(n) || n <= 0 || n > 30) return null;
  return n.toFixed(1);
}

const KINDS = ["air", "ground", "event", "wot"];
// World of Tanks は BR の代わりに Tier（I〜XI）
const MAX_TIER = 11;
const ROMAN = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI"];
function tierRoman(t) { return ROMAN[t] || ""; }
function fmtTier(v) {
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= MAX_TIER ? n : null;
}

function sanitizeEntry(e) {
  if (!e || typeof e !== "object") return null;
  const kind = KINDS.includes(e.kind) ? e.kind : "air";
  // イベントには BR の概念がない。空/陸に戻したときのために、正しい BR が入っていれば残しておく
  // WoT も BR は使わない（Tier を使う）。空/陸に戻したときのために正しい BR は残す
  const br = kind === "event" || kind === "wot" ? fmtBR(e.br) || "" : fmtBR(e.br);
  if (br === null) return null;
  // Tier は WoT のとき必須（不正なら X）。他の区分でも正しい値なら残す
  const tier = fmtTier(e.tier) || (kind === "wot" ? 10 : null);
  const id = String(e.id || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40);
  if (!id) return null;
  const games = int(e.games, 1, LIMITS.maxGames, 2);
  const out = {
    id,
    kind,
    br,
    slots: int(e.slots, 0, LIMITS.maxSlots, 0),
    games,
    played: int(e.played, 0, games - 1, 0),
    live: e.live === true,
    memo: typeof e.memo === "string" ? e.memo.replace(/[\u0000-\u001f]/g, "").trim().slice(0, 60) : "",
  };
  if (tier) out.tier = tier;
  return out;
}

function sanitizeState(s) {
  if (!s || typeof s !== "object") throw new Error("state must be an object");
  const d = defaultSettings();
  const st = s.settings && typeof s.settings === "object" ? s.settings : {};
  const seen = new Set();
  const queue = (Array.isArray(s.queue) ? s.queue : [])
    .map(sanitizeEntry)
    .filter((e) => e && !seen.has(e.id) && seen.add(e.id))
    .slice(0, LIMITS.maxEntries);
  return {
    queue,
    settings: {
      showLegend: typeof st.showLegend === "boolean" ? st.showLegend : d.showLegend,
      defaultGames: int(st.defaultGames, 1, LIMITS.maxGames, d.defaultGames),
      defaultSlots: int(st.defaultSlots, 0, LIMITS.maxSlots, d.defaultSlots),
      telop: sanitizeTelop(st.telop),
    },
  };
}

module.exports = { TELOP_COLORS, TELOP_MAX, TELOP_PRESETS_MAX, LIMITS, KINDS, MAX_TIER, defaultState, defaultSettings, sanitizeState, fmtBR, fmtTier, tierRoman };
