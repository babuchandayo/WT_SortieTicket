"use strict";
// ビンゴ表示（n×n のマスに「内容」と「いま/目標」を入れ、埋まったマスと揃ったラインに色を付ける）の状態。
// 操作画面だけが書き換えるので、状態は丸ごと PUT で保存する。
// マスは左上から右へ、行ごとに並べた 1 次元の配列（size*size 個）。

const STYLES = ["A", "B", "C"];
const WEIGHTS = [700, 900];
const LIMITS = { minSize: 2, maxSize: 7, text: 60, goal: 9999, minWidth: 20, maxWidth: 100 };

function blankCell() { return { text: "", cur: 0, goal: 1 }; }

function defaultBingoSettings() {
  return {
    style: "A",       // A 白地＋赤線 / B ダークタイル＋進捗バー / C 透過・縁取り文字
    weight: 700,      // Noto Sans JP の太さ（700=Bold / 900=Black）
    width: 60,        // ブラウザソースの幅に対するボードの幅（%）。高さはマスが正方形に近くなるよう自動
  };
}

function defaultBingo() {
  return { size: 3, cells: Array.from({ length: 9 }, blankCell), visible: true, settings: defaultBingoSettings() };
}

function int(v, min, max, dflt) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return dflt;
  return Math.max(min, Math.min(max, n));
}
// 改行は 3 行まで残す（マスの中で折り返したい位置を自分で決められるように）
function text(v) {
  if (typeof v !== "string") return "";
  const rows = v.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ")
    .split("\n").map((s) => s.replace(/ +/g, " ").trim()).filter(Boolean);
  return rows.slice(0, 3).join("\n").slice(0, LIMITS.text);
}

function sanitizeCell(c) {
  const o = c && typeof c === "object" ? c : {};
  const goal = int(o.goal, 1, LIMITS.goal, 1);
  return { text: text(o.text), cur: int(o.cur, 0, goal, 0), goal };
}

function sanitizeBingoSettings(st) {
  const d = defaultBingoSettings();
  const s = st && typeof st === "object" ? st : {};
  return {
    style: STYLES.indexOf(s.style) >= 0 ? s.style : d.style,
    weight: WEIGHTS.indexOf(Number(s.weight)) >= 0 ? Number(s.weight) : d.weight,
    width: int(s.width, LIMITS.minWidth, LIMITS.maxWidth, d.width),
  };
}

function sanitizeBingo(b) {
  if (!b || typeof b !== "object") throw new Error("bingo must be an object");
  const size = int(b.size, LIMITS.minSize, LIMITS.maxSize, 3);
  const src = Array.isArray(b.cells) ? b.cells : [];
  const cells = Array.from({ length: size * size }, (_, i) => sanitizeCell(src[i]));
  return { size, cells, visible: b.visible !== false, settings: sanitizeBingoSettings(b.settings) };
}

// 並べ方の大きさを変える。今あるマスは行・列の位置を保ったまま残す（はみ出した分は消える）
function resizeCells(cells, from, to) {
  return Array.from({ length: to * to }, (_, i) => {
    const r = Math.floor(i / to), c = i % to;
    return r < from && c < from && cells[r * from + c] ? cells[r * from + c] : blankCell();
  });
}

// 揃ったライン（横・縦・斜め 2 本）。マスの番号の配列を返す
function lines(size) {
  const out = [];
  for (let r = 0; r < size; r++) out.push(Array.from({ length: size }, (_, c) => r * size + c));
  for (let c = 0; c < size; c++) out.push(Array.from({ length: size }, (_, r) => r * size + c));
  out.push(Array.from({ length: size }, (_, i) => i * size + i));
  out.push(Array.from({ length: size }, (_, i) => i * size + (size - 1 - i)));
  return out;
}
function filled(c) { return c.cur >= c.goal; }
function completedLines(b) {
  return lines(b.size).filter((l) => l.every((i) => filled(b.cells[i])));
}

module.exports = { STYLES, LIMITS, defaultBingo, defaultBingoSettings, sanitizeBingo, resizeCells, lines, completedLines, filled };
