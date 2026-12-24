"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createServer } = require("../src/server");
const { sanitizeGallery, stepItem, toggleGallery } = require("../src/gallery");

const PORT = 47639;
const base = "http://127.0.0.1:" + PORT;
const json = (body, method) => ({ method: method || "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
const IMG = (n) => String(n).repeat(16).slice(0, 16) + ".png";
const item = (id, n) => ({ id, name: "img " + id, image: IMG(n) });
// 最小の PNG（1x1）
const PNG = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000" + "1f15c4890000000d49444154789c6300010000050001" + "0d0a2db40000000049454e44ae426082", "hex");

test("sanitizeGallery は不正な値を補正する", () => {
  const g = sanitizeGallery({
    items: [item("a", 1), { id: "a", image: IMG(2) }, { id: "b", image: "../x.png" }, { id: "<c>", name: " 説明\nスライド ", image: IMG(3) }],
    current: "zzz", visible: true,
    settings: { size: 500, hAlign: "?", frame: "yes", transition: "spin", hotkeys: { toggle: "Ctrl+Alt+N", next: "Ctrl+Alt+N", prev: "bad" } },
  });
  assert.deepStrictEqual(g.items.map((it) => it.id), ["a", "c"]);
  assert.strictEqual(g.items[1].name, "説明 スライド");
  assert.strictEqual(g.current, null);
  assert.strictEqual(g.visible, false);              // 出す画像がなければ表示しない
  assert.deepStrictEqual(g.settings, {
    size: 100, hAlign: "center", vAlign: "middle", frame: false, transition: "fade",
    hotkeys: { toggle: "Ctrl+Alt+N", next: "", prev: "Ctrl+Alt+B" },   // 同じキーは後の方を外す・不正は既定に戻す
  });
  assert.throws(() => sanitizeGallery(null));
  assert.strictEqual(sanitizeGallery({ items: Array.from({ length: 150 }, (_, i) => item("i" + i, i % 10)) }).items.length, 100);
});

test("stepItem / toggleGallery: 端で止まり、隠しているときは今の画像を出し直す", () => {
  let g = sanitizeGallery({ items: [item("a", 1), item("b", 2), item("c", 3)] });
  assert.strictEqual(toggleGallery(sanitizeGallery({ items: [] })), null);
  g = stepItem(g, 1);
  assert.deepStrictEqual([g.current, g.visible], ["a", true]);
  g = stepItem(stepItem(stepItem(g, 1), 1), 1);
  assert.strictEqual(g.current, "c");               // 最後で止まる
  g = toggleGallery(g);
  assert.deepStrictEqual([g.current, g.visible], ["c", false]);
  g = stepItem(g, -1);
  assert.deepStrictEqual([g.current, g.visible], ["c", true]);   // 隠していたら同じ画像を出す
  g = stepItem(g, -1);
  assert.strictEqual(g.current, "b");
  assert.strictEqual(stepItem(sanitizeGallery({ items: [item("a", 1), item("b", 2)] }), -1).current, "b");  // 未選択で前へは最後
});

test("画像表示の API（保存・表示・前後・削除で隠す）", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sortie-"));
  const srv = createServer({ port: PORT, dataDir: dir });
  await srv.listen();
  t.after(() => srv.close());

  assert.strictEqual((await fetch(base + "/gallery")).status, 200);
  assert.strictEqual((await fetch(base + "/gallery-control.js")).status, 200);
  assert.strictEqual((await fetch(base + "/api/gallery/toggle", json())).status, 409);   // 画像なし

  const up = await (await fetch(base + "/api/promo/image", { method: "POST", headers: { "Content-Type": "image/png" }, body: PNG })).json();
  const items = [{ id: "a", name: "ルール", image: up.name }, { id: "b", name: "マップ", image: up.name }];
  assert.strictEqual((await fetch(base + "/api/gallery", json({ gallery: { items, current: "a", visible: true, settings: { size: 80 } } }, "PUT"))).status, 200);
  let g = (await (await fetch(base + "/api/gallery")).json()).gallery;
  assert.strictEqual(g.settings.size, 80);
  assert.deepStrictEqual([g.current, g.visible], [null, false]);   // 表示は PUT では変えない

  assert.strictEqual((await fetch(base + "/api/gallery/show", json({ id: "nope" }))).status, 404);
  assert.strictEqual((await fetch(base + "/api/gallery/show", json({ id: "b" }))).status, 200);
  assert.strictEqual((await (await fetch(base + "/api/gallery/step", json({ dir: -1 }))).json()).current, "a");
  assert.strictEqual((await fetch(base + "/api/gallery/step", json({ dir: 2 }))).status, 400);
  assert.strictEqual((await (await fetch(base + "/api/gallery/toggle", json())).json()).visible, false);
  srv.galleryToggle();                               // ホットキーから
  assert.strictEqual(srv.getGallery().gallery.visible, true);

  // 表示中の画像を消したら隠す
  await fetch(base + "/api/gallery", json({ gallery: { items: [items[1]], settings: g.settings } }, "PUT"));
  g = (await (await fetch(base + "/api/gallery")).json()).gallery;
  assert.deepStrictEqual([g.items.length, g.current, g.visible], [1, null, false]);

  await srv.close();
  const saved = JSON.parse(fs.readFileSync(path.join(dir, "gallery.json"), "utf8"));
  assert.strictEqual(saved.items[0].name, "マップ");

  // 起動時の片付けで、画像表示が使っている画像は消さない
  const srv2 = createServer({ port: PORT, dataDir: dir });
  assert.ok(fs.existsSync(path.join(dir, "promo-images", up.name)));
  await srv2.listen(); await srv2.close();
});
