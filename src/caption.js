"use strict";
// 翻訳字幕（マイクの音声を認識・翻訳して字幕に出す）の設定と、字幕1行分のデータ。
// 音声認識と翻訳は「マイクページ」（/mic、普段の Chrome で開く）が行い、結果だけをアプリに送ってくる。
// Electron の中では Chrome の音声認識（Web Speech API）が使えないため。

const LANGS = ["en", "ru", "zh", "ko"];           // 翻訳先（表示順もこの順）
const MODES = ["stack", "cycle"];                  // stack = 全言語を縦に並べる / cycle = 1言語ずつ切り替える
const ALIGNS = ["left", "center", "right"];
const MODEL_RE = /^[a-z0-9][a-z0-9.-]{0,63}$/;
const DEFAULT_MODEL = "gemini-3.5-flash-lite";
const LIMITS = { notes: 2000, source: 400, text: 1000, minFont: 16, maxFont: 72, minHold: 2, maxHold: 60, minCycle: 2, maxCycle: 15 };

function defaultCaptionSettings() {
  return {
    on: true,             // 字幕を出す（オフにするとマイクページも聞き取りを止める）
    langs: LANGS.slice(), // 表示する翻訳先
    showSource: true,     // 日本語（認識した原文）も出す
    showInterim: true,    // 話している途中の日本語も出す
    liveTranslate: true,  // 話している途中も翻訳して出す（反応は速いが、言い終わると訳が入れ替わる）
    mode: "stack",
    cycleSec: 4,          // cycle のとき 1言語を出す秒数
    fontSize: 32,
    holdSec: 8,           // 最後の字幕からこの秒数たったら消す
    align: "center",
    refine: false,        // 言い終わった文を AI（Gemini）で補正・翻訳し直す（API キーが必要）
    refineModel: DEFAULT_MODEL,
    refineNotes: "",      // AI に渡す用語メモ（例: 「ばぶ」は名前なので訳さない）
  };
}

function int(v, min, max, dflt) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return dflt;
  return Math.max(min, Math.min(max, n));
}

function sanitizeCaptionSettings(st) {
  const d = defaultCaptionSettings();
  const s = st && typeof st === "object" ? st : {};
  const bool = (k) => (typeof s[k] === "boolean" ? s[k] : d[k]);
  const langs = Array.isArray(s.langs) ? LANGS.filter((l) => s.langs.indexOf(l) >= 0) : d.langs;
  return {
    on: bool("on"),
    langs,
    showSource: bool("showSource"),
    showInterim: bool("showInterim"),
    liveTranslate: bool("liveTranslate"),
    mode: MODES.indexOf(s.mode) >= 0 ? s.mode : d.mode,
    cycleSec: int(s.cycleSec, LIMITS.minCycle, LIMITS.maxCycle, d.cycleSec),
    fontSize: int(s.fontSize, LIMITS.minFont, LIMITS.maxFont, d.fontSize),
    holdSec: int(s.holdSec, LIMITS.minHold, LIMITS.maxHold, d.holdSec),
    align: ALIGNS.indexOf(s.align) >= 0 ? s.align : d.align,
    refine: bool("refine"),
    refineModel: typeof s.refineModel === "string" && MODEL_RE.test(s.refineModel.trim()) ? s.refineModel.trim() : d.refineModel,
    refineNotes: typeof s.refineNotes === "string" ? s.refineNotes.replace(/\r\n?/g, "\n").slice(0, LIMITS.notes) : "",
  };
}

function defaultCaption() {
  return { settings: defaultCaptionSettings() };
}

function sanitizeCaption(c) {
  const s = c && typeof c === "object" ? c : {};
  return { settings: sanitizeCaptionSettings(s.settings) };
}

function cleanText(v, max) {
  if (typeof v !== "string") return "";
  // 改行・制御文字は空白にまとめる
  return v.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

// マイクページから届いた字幕1行。不正なら null
//   { id, final, source, tr: { en, ru, zh, ko } }
function sanitizeLine(j) {
  if (!j || typeof j !== "object") return null;
  const source = cleanText(j.source, LIMITS.source);
  const tr = {};
  const t = j.tr && typeof j.tr === "object" ? j.tr : {};
  for (const l of LANGS) {
    const v = cleanText(t[l], LIMITS.text);
    if (v) tr[l] = v;
  }
  if (!source && !Object.keys(tr).length) return null;
  const id = typeof j.id === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(j.id) ? j.id : "";
  return { id, final: j.final !== false, source, tr };
}

// マイクページの状態（聞き取り中か、エラー、各言語の翻訳エンジンの準備状況）
const ENGINE_STATES = ["ready", "downloading", "pivot", "unavailable", "unsupported", "error", "idle", "needclick"];
function sanitizeMicStatus(j) {
  const s = j && typeof j === "object" ? j : {};
  const engines = {};
  const e = s.engines && typeof s.engines === "object" ? s.engines : {};
  for (const l of LANGS) if (ENGINE_STATES.indexOf(e[l]) >= 0) engines[l] = e[l];
  return {
    listening: s.listening === true,
    error: cleanText(s.error, 200),
    engines,
  };
}

module.exports = {
  LANGS, MODES, ALIGNS, LIMITS, DEFAULT_MODEL,
  defaultCaption, defaultCaptionSettings, sanitizeCaption, sanitizeCaptionSettings, sanitizeLine, sanitizeMicStatus,
};
