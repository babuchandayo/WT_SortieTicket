"use strict";
// ウェルカム演出（初見・再訪・メンバー加入）の設定と判定。
// わんコメのプラグイン（plugins/onecomme/sortieticket-welcome）がコメントの必要な項目だけを POST /api/welcome/event に送り、
// ここで「出すかどうか・どの種類か」を決める。配信側（/welcome）は届いた順に札を積み上げる。
//
// わんコメの型定義（OneSDK）には値の説明がないため、次の対応は名前からの推測（実際の配信で受け取った値で確かめる）:
//   YouTube giftType: subscribe=新規加入 / milestonechat=継続 / sponsorgift=ギフトを贈った / giftreceived=ギフトを受け取った
//   共通 isFirstTime=この配信で最初のコメント / isRepeater=前にも来たことがある（再訪の人は両方付く。2026-12-30 実配信で確認）
// Twitch の subType（sub / resub / subgift / submysterygift / giftpaidupgrade / anongiftpaidupgrade）は IRC の値と明記されている。

const { IMAGE_RE } = require("./promo");

const KINDS = ["first", "back", "member"];
const IMAGE_MODES = ["latestMember", "latest", "fixed"];
const BACK_RULES = ["session", "flag"];
const LABEL_NAMES = ["first", "back", "memberJoin", "memberContinue", "memberGift", "memberGiftReceived"];
const LIMITS = { label: 30, name: 60, regulars: 2000, log: 30, minSize: 40, maxSize: 200, minInset: 0, maxInset: 400, minHold: 2, maxHold: 60, minGap: 0, maxGap: 10000, minPlates: 1, maxPlates: 6, minWidth: 500, maxWidth: 1400 };

function defaultLabels() {
  return {
    first: "はじめまして！",
    back: "おかえりなさい！",
    memberJoin: "メンバー加入ありがとう！",
    memberContinue: "メンバー継続ありがとう！",
    memberGift: "メンバーギフトありがとう！",
    memberGiftReceived: "ギフトでメンバー加入！",
  };
}

function defaultWelcomeSettings() {
  return {
    imageMode: "latestMember",  // 種類が混ざったときの立ち絵: latestMember=新しい人に合わせる（メンバーの札がある間はメンバー優先）/ latest / fixed=いつも初見用
    images: { first: null, back: null, member: null },   // promo-images に置いた画像の名前。未設定の種類は初見用→どれか、の順で代わりを使う
    size: 100,        // 立ち絵の大きさ（%）。100 で高さ 444px（1920×1080 の画面で）
    inset: 190,       // 帯の左端を立ち絵の体の後ろに差し込む幅（px）
    width: 880,       // 帯の幅（px）。積み上げたときも全部この幅にそろえる
    holdSec: 8,       // 1 枚の札を出しておく秒数
    maxPlates: 4,     // 同時に積み上げる札の最大数（超えたら古い札から消す）
    gapMs: 500,       // 続けて来たとき、次の札を出すまでの間隔（ミリ秒）
    backRule: "session",   // 再訪の出し方: session=その配信で初めてコメントした人は全員 / flag=わんコメの再訪の印がある人だけ
    labels: defaultLabels(),
  };
}

function defaultWelcome() {
  return { on: true, settings: defaultWelcomeSettings(), regulars: [] };
}

function int(v, min, max, dflt) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return dflt;
  return Math.max(min, Math.min(max, n));
}
function pick(v, list, dflt) { return list.indexOf(v) >= 0 ? v : dflt; }
function line(v, max) {
  return typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "";
}

// 常連リストや名前の突き合わせ用。@ を外して小文字に、空白を詰める
function normName(s) {
  return line(String(s == null ? "" : s), LIMITS.name).replace(/^@/, "").replace(/\s+/g, "").toLowerCase();
}

function sanitizeWelcomeSettings(st) {
  const d = defaultWelcomeSettings();
  const s = st && typeof st === "object" ? st : {};
  const im = s.images && typeof s.images === "object" ? s.images : {};
  const images = {};
  for (const k of KINDS) images[k] = typeof im[k] === "string" && IMAGE_RE.test(im[k]) ? im[k] : null;
  const lb = s.labels && typeof s.labels === "object" ? s.labels : {};
  const labels = {};
  for (const k of LABEL_NAMES) labels[k] = typeof lb[k] === "string" ? line(lb[k], LIMITS.label) : d.labels[k];
  return {
    imageMode: pick(s.imageMode, IMAGE_MODES, d.imageMode),
    images,
    size: int(s.size, LIMITS.minSize, LIMITS.maxSize, d.size),
    inset: int(s.inset, LIMITS.minInset, LIMITS.maxInset, d.inset),
    width: int(s.width, LIMITS.minWidth, LIMITS.maxWidth, d.width),
    holdSec: int(s.holdSec, LIMITS.minHold, LIMITS.maxHold, d.holdSec),
    maxPlates: int(s.maxPlates, LIMITS.minPlates, LIMITS.maxPlates, d.maxPlates),
    gapMs: int(s.gapMs, LIMITS.minGap, LIMITS.maxGap, d.gapMs),
    backRule: pick(s.backRule, BACK_RULES, d.backRule),
    labels,
  };
}

function sanitizeWelcome(w) {
  if (!w || typeof w !== "object") throw new Error("welcome must be an object");
  const seen = new Set();
  const regulars = (Array.isArray(w.regulars) ? w.regulars : [])
    .map((r) => line(r, LIMITS.name))
    .filter((r) => r && !seen.has(normName(r)) && seen.add(normName(r)))
    .slice(0, LIMITS.regulars);
  return { on: w.on !== false, settings: sanitizeWelcomeSettings(w.settings), regulars };
}

// プラグインから届いた 1 件を、判定に使う項目だけに絞る（それ以外は受け取っても捨てる）
function pickEvent(e) {
  if (!e || typeof e !== "object") return null;
  const service = line(e.service, 20).toLowerCase();
  const userId = line(e.userId, 100);
  const name = line(e.name, LIMITS.name);
  if (!service || !userId || !name) return null;
  const b = (v) => v === true;
  return {
    service, userId, name,
    screenName: line(e.screenName, LIMITS.name),
    displayName: line(e.displayName, LIMITS.name),
    isFirstTime: b(e.isFirstTime),
    isRepeater: b(e.isRepeater),
    isMember: b(e.isMember),
    giftType: line(e.giftType, 30),
    subType: line(e.subType, 30),
    isSponsorshipGiftSender: b(e.isSponsorshipGiftSender),
    isSponsorshipGiftReceiver: b(e.isSponsorshipGiftReceiver),
    giftCount: Number.isFinite(Number(e.giftCount)) && Number(e.giftCount) > 0 ? Math.min(9999, Math.round(Number(e.giftCount))) : 0,
  };
}

// メンバー（YouTube メンバーシップ / Twitch サブスク）の出来事なら、どのラベルを使うかを返す
function memberLabel(ev) {
  if (ev.service === "youtube") {
    if (ev.giftType === "subscribe") return "memberJoin";
    if (ev.giftType === "milestonechat") return "memberContinue";
    if (ev.giftType === "sponsorgift" || ev.isSponsorshipGiftSender) return "memberGift";
    if (ev.giftType === "giftreceived" || ev.isSponsorshipGiftReceiver) return "memberGiftReceived";
    return null;
  }
  if (ev.service === "twitch") {
    if (ev.subType === "sub") return "memberJoin";
    if (ev.subType === "resub" || ev.subType === "giftpaidupgrade" || ev.subType === "anongiftpaidupgrade") return "memberContinue";
    if (ev.subType === "subgift" || ev.subType === "submysterygift") return "memberGift";
    return null;
  }
  return null;
}

// 1 件を判定する。出すなら { kind, labelKey, name, count }、出さないなら null。
// seen はこの配信ですでに迎えた人（service:userId）。判定した人は seen に足す（呼び出し側の Set を書き換える）
function classify(ev, welcome, seen) {
  const shownName = ev.displayName || ev.name;   // わんコメで呼び名を付けていればそちらを出す
  const key = ev.service + ":" + ev.userId;
  const mem = memberLabel(ev);
  if (mem) {
    seen.add(key);
    // Twitch のまとめてギフト（submysterygift）は、続けて 1 人ずつの subgift も届くので、まとめの方だけ出す
    if (ev.service === "twitch" && ev.subType === "subgift" && ev.giftCount === 0 && seen.has("mystery:" + ev.userId)) return null;
    if (ev.subType === "submysterygift") seen.add("mystery:" + ev.userId);
    return { kind: "member", labelKey: mem, name: shownName, count: mem === "memberGift" ? ev.giftCount : 0 };
  }
  if (seen.has(key)) return null;
  seen.add(key);
  const regular = welcome.regulars.some((r) => { const n = normName(r); return n && [ev.name, ev.screenName, ev.displayName].some((x) => x && normName(x) === n); });
  // わんコメの印は「初コメ（isFirstTime）＝この配信で最初のコメント」「再訪（isRepeater）＝前にも来たことがある」で、
  // 再訪の人は初コメの印も同時に付く（2026-12-30 実配信で確認）。なので初見は「初コメで、再訪の印がない人」
  if (ev.isFirstTime && !ev.isRepeater && !regular) return { kind: "first", labelKey: "first", name: shownName, count: 0 };
  if (welcome.settings.backRule === "flag" && !ev.isRepeater && !regular) return null;
  return { kind: "back", labelKey: "back", name: shownName, count: 0 };
}

function usedWelcomeImages(w) {
  return new Set(KINDS.map((k) => w.settings.images[k]).filter(Boolean));
}

module.exports = {
  KINDS, LABEL_NAMES, LIMITS, defaultWelcome, defaultWelcomeSettings, sanitizeWelcome, sanitizeWelcomeSettings,
  pickEvent, memberLabel, classify, normName, usedWelcomeImages,
};
