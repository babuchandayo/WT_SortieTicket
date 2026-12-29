"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createServer } = require("../src/server");
const { sanitizeBingo, resizeCells, completedLines } = require("../src/bingo");

const PORT = 47641;
const base = "http://127.0.0.1:" + PORT;
const json = (body, method) => ({ method: method || "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });

test("sanitizeBingo は不正な値を補正する", () => {
  const b = sanitizeBingo({
    size: 12,
    cells: [{ text: "  ボトムで\r\n\n 味方1位 \n3\n4行目", cur: 9, goal: 3 }, { text: 5, cur: -2, goal: 0 }, null],
    visible: "no",
    settings: { style: "Z", weight: "900", width: 3 },
  });
  assert.strictEqual(b.size, 7);
  assert.strictEqual(b.cells.length, 49);
  assert.deepStrictEqual(b.cells[0], { text: "ボトムで\n味方1位\n3", cur: 3, goal: 3 });   // 3 行まで・いまは目標まで
  assert.deepStrictEqual(b.cells[1], { text: "", cur: 0, goal: 1 });
  assert.deepStrictEqual(b.cells[2], { text: "", cur: 0, goal: 1 });
  assert.strictEqual(b.visible, true);              // false 以外は表示
  assert.deepStrictEqual(b.settings, { style: "A", weight: 900, width: 20 });
  assert.strictEqual(sanitizeBingo({ size: 1 }).size, 2);
  assert.throws(() => sanitizeBingo(null));
});

test("completedLines: 横・縦・斜めが揃ったら返す / resizeCells は位置を保つ", () => {
  const done = { text: "", cur: 1, goal: 1 }, no = { text: "", cur: 0, goal: 1 };
  const b = sanitizeBingo({ size: 3, cells: [done, done, done, no, done, no, no, no, done] });
  assert.deepStrictEqual(completedLines(b), [[0, 1, 2], [0, 4, 8]]);
  const cells = Array.from({ length: 9 }, (_, i) => ({ text: String(i), cur: 0, goal: 1 }));
  const big = resizeCells(cells, 3, 4);
  assert.deepStrictEqual(big.map((c) => c.text), ["0", "1", "2", "", "3", "4", "5", "", "6", "7", "8", "", "", "", "", ""]);
  assert.deepStrictEqual(resizeCells(big, 4, 2).map((c) => c.text), ["0", "1", "3", "4"]);
});

test("ビンゴの API（保存・配信・再起動後も残る）", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sortie-"));
  const srv = createServer({ port: PORT, dataDir: dir });
  await srv.listen();
  t.after(() => srv.close());

  assert.strictEqual((await fetch(base + "/bingo")).status, 200);
  assert.strictEqual((await fetch(base + "/bingo-control.js")).status, 200);
  let b = (await (await fetch(base + "/api/bingo")).json()).bingo;
  assert.deepStrictEqual([b.size, b.cells.length, b.settings.style], [3, 9, "A"]);

  b.cells[0] = { text: "核撃墜", cur: 1, goal: 1 };
  b.settings.style = "C";
  assert.strictEqual((await fetch(base + "/api/bingo", json({ bingo: b }, "PUT"))).status, 200);
  assert.strictEqual((await fetch(base + "/api/bingo", json({ bingo: "x" }, "PUT"))).status, 400);
  assert.strictEqual((await fetch(base + "/api/bingo", json({}))).status, 405);
  assert.strictEqual(srv.getBingo().bingo.cells[0].text, "核撃墜");

  await srv.close();
  const saved = JSON.parse(fs.readFileSync(path.join(dir, "bingo.json"), "utf8"));
  assert.strictEqual(saved.cells[0].text, "核撃墜");
  const srv2 = createServer({ port: PORT, dataDir: dir });
  await srv2.listen();
  t.after(() => srv2.close());
  b = srv2.getBingo().bingo;
  assert.deepStrictEqual([b.cells[0].text, b.settings.style], ["核撃墜", "C"]);
});
