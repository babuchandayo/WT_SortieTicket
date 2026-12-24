"use strict";
// 画像表示（保存した画像・スライドを選んで配信に出す）の状態と操作。
// 画像は告知スライドと同じフォルダ（promo-images）に置き、gallery.json には並び順・名前・設定だけを保存する。
// 「いま出している画像（current）」と「表示中か（visible）」はサーバーだけが変える（ボタン・ホットキーの両方から操作するため）。

const { sanitizeHotkey } = require("./counter");
const { IMAGE_RE } = require("./promo");

const TRANSITIONS = ["fade", "slide", "none"];
const H_ALIGN = ["left", "center", "right"];
const V_ALIGN = ["top", "middle", "bottom"];
const HOTKEY_NAMES = ["toggle", "next", "prev"];
const LIMITS = { maxItems: 100, name: 40, minSize: 10, maxSize: 100 };

function defaultHotkeys() {
  return { toggle: "Ctrl+Alt+I", next: "Ctrl+Alt+N", prev: "Ctrl+Alt+B" };
}

function defaultGallerySettings() {
  return {
    size: 100,             // 画面（ブラウザソース）に対する大きさ（%）。縦横比は保ったまま収める
    hAlign: "center",
    vAlign: "middle",
    frame: false,          // 白フチと影
    transition: "fade",    // 切り替え方
    hotkeys: defaultHotkeys(),
  };
}

function defaultGallery() {
  return { items: [], current: null, visible: false, settings: defaultGallerySettings() };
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

function sanitizeItem(it) {
  if (!it || typeof it !== "object") return null;
  const id = String(it.id || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40);
  if (!id || typeof it.image !== "string" || !IMAGE_RE.test(it.image)) return null;
  return { id, name: line(it.name, LIMITS.name), image: it.image };
}

function sanitizeGallerySettings(st) {
  const d = defaultGallerySettings();
  const s = st && typeof st === "object" ? st : {};
  const hk = s.hotkeys && typeof s.hotkeys === "object" ? s.hotkeys : {};
  const hotkeys = {};
  const seen = new Set();
  for (const name of HOTKEY_NAMES) {
    let k = hk[name] === undefined ? d.hotkeys[name] : sanitizeHotkey(hk[name]);
    if (k === null) k = d.hotkeys[name];
    // この機能の中で同じキーを 2 つに割り当てない（後の方を外す）
    if (k && seen.has(k)) k = "";
    if (k) seen.add(k);
    hotkeys[name] = k;
  }
  return {
    size: int(s.size, LIMITS.minSize, LIMITS.maxSize, d.size),
    hAlign: pick(s.hAlign, H_ALIGN, d.hAlign),
    vAlign: pick(s.vAlign, V_ALIGN, d.vAlign),
    frame: typeof s.frame === "boolean" ? s.frame : d.frame,
    transition: pick(s.transition, TRANSITIONS, d.transition),
    hotkeys,
  };
}

function sanitizeGallery(g) {
  if (!g || typeof g !== "object") throw new Error("gallery must be an object");
  const seen = new Set();
  const items = (Array.isArray(g.items) ? g.items : [])
    .map(sanitizeItem)
    .filter((it) => it && !seen.has(it.id) && seen.add(it.id))
    .slice(0, LIMITS.maxItems);
  const current = typeof g.current === "string" && items.some((it) => it.id === g.current) ? g.current : null;
  return { items, current, visible: current !== null && g.visible === true, settings: sanitizeGallerySettings(g.settings) };
}

// 指定した画像を出す（id がなければ null）
function showItem(g, id) {
  if (!g.items.some((it) => it.id === id)) return null;
  return Object.assign({}, g, { current: id, visible: true });
}

// 前後の画像へ。隠しているときは今の画像をそのまま出し直す（いきなり飛ばない）。端では止まる
function stepItem(g, dir) {
  if (!g.items.length) return null;
  let i = g.items.findIndex((it) => it.id === g.current);
  if (i < 0) i = dir > 0 ? 0 : g.items.length - 1;
  else if (g.visible) i = Math.max(0, Math.min(g.items.length - 1, i + (dir > 0 ? 1 : -1)));
  return Object.assign({}, g, { current: g.items[i].id, visible: true });
}

// 表示/非表示（visible を省くと反転）。出す画像が決まっていなければ先頭を出す
function toggleGallery(g, visible) {
  const v = typeof visible === "boolean" ? visible : !g.visible;
  if (!v) return Object.assign({}, g, { visible: false });
  if (!g.items.length) return null;
  const current = g.items.some((it) => it.id === g.current) ? g.current : g.items[0].id;
  return Object.assign({}, g, { current, visible: true });
}

function usedGalleryImages(g) {
  return new Set(g.items.map((it) => it.image));
}

module.exports = {
  HOTKEY_NAMES, LIMITS, defaultGallery, defaultGallerySettings, defaultHotkeys,
  sanitizeGallery, sanitizeGallerySettings, showItem, stepItem, toggleGallery, usedGalleryImages,
};
