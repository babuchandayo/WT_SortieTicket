"use strict";
// カスタムバトルの組み分け（★チーム＝青 / ✚チーム＝赤）の状態と操作。
// メンバーは 1 本の配列で持ち、各自が team（star / plus / none）と fixed（ランダム時に動かさない）を持つ。
// 並び順は配列の順。teams.json に保存する。

const { sanitizeHotkey } = require("./counter");

const TEAMS = ["star", "plus", "none"];
const DESIGNS = ["A", "B", "C"];
const LIMITS = { maxMembers: 64, name: 32, teamName: 16, maxCount: 64 };

function defaultTeamsSettings() {
  return {
    visible: false,          // 配信に出している
    design: "A",             // A ボード / B スキュー・プレート / C 上部バナー
    starName: "",            // ★チームの名前（自由入力。例: 逃げ）
    plusName: "",            // ✚チームの名前（例: 追い）
    auto: true,              // ランダム時の人数を 1:1 で自動にする
    starCount: 8,            // auto がオフのときの★の人数
    plusCount: 8,            // auto がオフのときの✚の人数
    hotkey: "Ctrl+Alt+T",    // 表示/非表示のホットキー（"" = なし）
  };
}

function defaultTeams() {
  return { members: [], settings: defaultTeamsSettings() };
}

function int(v, min, max, dflt) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return dflt;
  return Math.max(min, Math.min(max, n));
}
function pick(v, list, dflt) { return list.indexOf(v) >= 0 ? v : dflt; }
function line(v, max) {
  return typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, "").replace(/\s+/g, " ").trim().slice(0, max) : "";
}
// 同じ人かどうかは大文字小文字と空白を無視して比べる
function nameKey(name) { return String(name).toLowerCase().replace(/\s+/g, ""); }

function sanitizeMember(m) {
  if (!m || typeof m !== "object") return null;
  const id = String(m.id || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40);
  const name = line(m.name, LIMITS.name);
  if (!id || !name) return null;
  const team = pick(m.team, TEAMS, "none");
  return { id, name, team, fixed: team !== "none" && m.fixed === true };
}

function sanitizeTeamsSettings(st) {
  const d = defaultTeamsSettings();
  const s = st && typeof st === "object" ? st : {};
  const hk = sanitizeHotkey(s.hotkey);
  return {
    visible: typeof s.visible === "boolean" ? s.visible : d.visible,
    design: pick(s.design, DESIGNS, d.design),
    starName: typeof s.starName === "string" ? line(s.starName, LIMITS.teamName) : d.starName,
    plusName: typeof s.plusName === "string" ? line(s.plusName, LIMITS.teamName) : d.plusName,
    auto: typeof s.auto === "boolean" ? s.auto : d.auto,
    starCount: int(s.starCount, 0, LIMITS.maxCount, d.starCount),
    plusCount: int(s.plusCount, 0, LIMITS.maxCount, d.plusCount),
    hotkey: hk === null ? d.hotkey : hk,
  };
}

function sanitizeTeams(p) {
  if (!p || typeof p !== "object") throw new Error("teams must be an object");
  const ids = new Set(), names = new Set();
  const members = [];
  for (const raw of Array.isArray(p.members) ? p.members : []) {
    const m = sanitizeMember(raw);
    if (!m || ids.has(m.id) || names.has(nameKey(m.name))) continue;
    ids.add(m.id); names.add(nameKey(m.name));
    members.push(m);
    if (members.length >= LIMITS.maxMembers) break;
  }
  return { members, settings: sanitizeTeamsSettings(p.settings) };
}

// ランダム時の各チームの人数。auto は全員（未割り当てを含む）を 1:1、奇数のときは★が 1 人多い
function targetCounts(teams) {
  const st = teams.settings;
  if (!st.auto) return { star: st.starCount, plus: st.plusCount };
  const n = teams.members.length;
  return { star: Math.ceil(n / 2), plus: Math.floor(n / 2) };
}

function shuffle(a, rnd) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    const t = a[i]; a[i] = a[j]; a[j] = t;
  }
  return a;
}

// ランダムに振り分ける。固定（📌）の人はそのチームのまま、残りの全員（両チーム＋未割り当て）を混ぜて
// 各チームの空き枠に入れる。枠からあふれた人は未割り当てに残す。
// 固定の人数が枠より多いときは、固定の人はそのまま（枠を超えても外さない）。
function shuffleTeams(teams, rnd) {
  const r = typeof rnd === "function" ? rnd : Math.random;
  const want = targetCounts(teams);
  const fixedStar = teams.members.filter((m) => m.fixed && m.team === "star");
  const fixedPlus = teams.members.filter((m) => m.fixed && m.team === "plus");
  const pool = shuffle(teams.members.filter((m) => !m.fixed), r);
  const nStar = Math.max(0, want.star - fixedStar.length);
  const nPlus = Math.max(0, want.plus - fixedPlus.length);
  const star = pool.slice(0, nStar).map((m) => Object.assign({}, m, { team: "star", fixed: false }));
  const plus = pool.slice(nStar, nStar + nPlus).map((m) => Object.assign({}, m, { team: "plus", fixed: false }));
  const rest = pool.slice(nStar + nPlus).map((m) => Object.assign({}, m, { team: "none", fixed: false }));
  // 並び: ★（固定→抽選）、✚（固定→抽選）、未割り当て
  const members = fixedStar.concat(star, fixedPlus, plus, rest);
  return { members, settings: teams.settings };
}

module.exports = {
  TEAMS, DESIGNS, LIMITS,
  defaultTeams, defaultTeamsSettings, sanitizeTeams, sanitizeTeamsSettings, sanitizeMember,
  targetCounts, shuffleTeams, nameKey,
};
