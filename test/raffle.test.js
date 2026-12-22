"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createServer } = require("../src/server");
const { sanitizeRaffle, pickWinner, applyWin, splitListLine, logLine } = require("../src/raffle");

const PORT = 47638;
const base = "http://127.0.0.1:" + PORT;
const json = (body, method) => ({ method: method || "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
function seeded(seed) { let x = seed >>> 0; return () => { x = (x * 1664525 + 1013904223) >>> 0; return x / 4294967296; }; }
const ent = (id, name, won) => ({ id, name: name || "P_" + id, won: !!won });

test("sanitizeRaffle は不正な値を補正する", () => {
  const r = sanitizeRaffle({
    entries: [ent("a", "  '=VOICE=ぴろりん\t "), ent("a", "dup"), ent("<b>", "x".repeat(60), true), { id: "c", name: " " }, null],
    prizes: [{ id: "g", name: " Steamギフト\n3000円 ", count: 3, given: 9 }, { id: "g", name: "dup" }, { id: "h", name: "" }, { id: "k", name: "キーボード", count: 0 }],
    current: "zzz",
    log: [{ at: 1, name: "a", prize: "p" }, { at: "x", name: "b" }],
    list: { visible: "yes", title: 5, text: "A\r\nB\u0007\tギフト\n" },
    settings: { spinSec: 99, volume: -5, sound: "no", hotkey: "R" },
  });
  assert.deepStrictEqual(r.entries, [{ id: "a", name: "'=VOICE=ぴろりん", won: false }, { id: "b", name: "x".repeat(40), won: true }]);
  assert.deepStrictEqual(r.prizes, [{ id: "g", name: "Steamギフト 3000円", count: 3, given: 3 }, { id: "k", name: "キーボード", count: 1, given: 0 }]);
  assert.strictEqual(r.current, "k");   // 指定がない／なくなった景品は、上から残っているもの
  // 前の版（景品 1 つ）から
  assert.deepStrictEqual(sanitizeRaffle({ prize: "ギフト" }).prizes, [{ id: "p1", name: "ギフト", count: 1, given: 0 }]);
  assert.deepStrictEqual(r.log, [{ at: 1, name: "a", prize: "p" }]);
  assert.deepStrictEqual(r.list, { visible: false, title: "当選者一覧", text: "A\nB\tギフト\n" });
  assert.deepStrictEqual(r.settings, { on: true, spinSec: 20, sound: true, volume: 0, cheer: true, hotkey: "Ctrl+Alt+R" });
  assert.throws(() => sanitizeRaffle(null));
});

test("pickWinner は当選済みの人を選ばず、全員当選済みなら null", () => {
  const r = sanitizeRaffle({ entries: [ent("a", "", true), ent("b"), ent("c", "", true), ent("d")] });
  const seen = {};
  const rnd = seeded(7);
  for (let s = 1; s <= 60; s++) {
    const w = pickWinner(r, rnd);
    seen[w.id] = (seen[w.id] || 0) + 1;
    assert.ok(w.offset >= -0.35 && w.offset <= 0.35);
  }
  assert.deepStrictEqual(Object.keys(seen).sort(), ["b", "d"]);
  assert.strictEqual(pickWinner(sanitizeRaffle({ entries: [ent("a", "", true)] })), null);
});

test("applyWin は当選者を除外し、今の景品を 1 つ減らしてログに残す。なくなったら次の景品へ", () => {
  const r = sanitizeRaffle({ entries: [ent("a", "Satake_F"), ent("b"), ent("c"), ent("d")], prizes: [{ id: "x", name: "ギフト", count: 2 }, { id: "y", name: "マウス", count: 1 }, { id: "z", name: "シール", count: 1 }], current: "y" });
  let n = applyWin(r, "a", 1000);
  assert.strictEqual(n.entries[0].won, true);
  assert.deepStrictEqual(n.log, [{ at: 1000, name: "Satake_F", prize: "マウス" }]);
  assert.match(logLine(n.log[0]), /\tSatake_F\tマウス$/);
  assert.strictEqual(n.current, "x");   // マウスがなくなったので上から残っているもの
  n = applyWin(n, "b", 2000); n = applyWin(n, "c", 3000);
  assert.deepStrictEqual(n.log.map((l) => l.prize), ["マウス", "ギフト", "ギフト"]);
  assert.strictEqual(n.current, "z");
  n = applyWin(n, "d", 4000);
  assert.strictEqual(n.current, null);
  // 景品なしでも回せる（ログの景品は空）
  const e = applyWin(sanitizeRaffle({ entries: [ent("a")] }), "a", 1);
  assert.strictEqual(e.log[0].prize, "");
});

test("当選者リストの行を名前と景品に分ける", () => {
  assert.deepStrictEqual(splitListLine("Satake_F ／ ギフト 3000円"), { name: "Satake_F", prize: "ギフト 3000円" });
  assert.deepStrictEqual(splitListLine("[KANRU]ToriP\tギフト"), { name: "[KANRU]ToriP", prize: "ギフト" });
  assert.deepStrictEqual(splitListLine("'=Jet2= yosshiy4416"), { name: "'=Jet2= yosshiy4416", prize: "" });
});

test("抽選会の API（回す・除外・ログ・リスト）", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sortie-"));
  const srv = createServer({ port: PORT, dataDir: dir });
  await srv.listen();
  t.after(() => srv.close());

  for (const u of ["/raffle", "/raffle-list", "/raffle-control.js", "/sounds/raffle-tick.mp3", "/sounds/raffle-win.mp3", "/sounds/raffle-cheer.mp3"]) {
    assert.strictEqual((await fetch(base + u)).status, 200, u);
  }
  assert.strictEqual((await fetch(base + "/sounds/raffle-win.mp3")).headers.get("content-type"), "audio/mpeg");
  assert.strictEqual((await fetch(base + "/api/raffle/spin", json())).status, 409);   // 参加者なし

  const raffle = { entries: [ent("a", "Satake_F"), ent("b", "加古"), ent("c", "yogakunn")], prizes: [{ id: "x", name: "ギフト", count: 1 }, { id: "y", name: "マウス", count: 1 }], settings: { spinSec: 3 }, list: { visible: true, title: "当選者", text: "" } };
  assert.strictEqual((await fetch(base + "/api/raffle", json({ raffle }, "PUT"))).status, 200);
  let cur = (await (await fetch(base + "/api/raffle")).json()).raffle;
  assert.strictEqual(cur.list.visible, false);   // 表示は PUT では変えない

  const s1 = await (await fetch(base + "/api/raffle/spin", json())).json();
  assert.ok(["a", "b", "c"].includes(s1.id));
  assert.strictEqual(s1.prize, "ギフト");
  assert.strictEqual(s1.prizeId, "x");
  assert.strictEqual(s1.wheel.find((e) => e.id === s1.id).won, false);   // 回す前の円盤
  assert.strictEqual((await fetch(base + "/api/raffle/spin", json())).status, 409);  // 回転中
  cur = (await (await fetch(base + "/api/raffle")).json()).raffle;
  assert.strictEqual(cur.entries.find((e) => e.id === s1.id).won, true);
  assert.strictEqual(cur.log.length, 1);

  // 操作画面の古い値（当選前・ログなし・景品の数そのまま）で PUT しても、当選・景品の数・ログは消えない
  assert.strictEqual((await fetch(base + "/api/raffle", json({ raffle }, "PUT"))).status, 200);
  cur = (await (await fetch(base + "/api/raffle")).json()).raffle;
  assert.strictEqual(cur.entries.find((e) => e.id === s1.id).won, true);
  assert.strictEqual(cur.log.length, 1);
  assert.strictEqual(cur.prizes[0].given, 1);
  assert.strictEqual(cur.current, "y");

  // 回転が終わったら次を回せる。景品がなくなったら、人が残っていても回さない
  srv.getRaffle().spin.at -= 5000;
  const s2 = srv.spinRaffle();
  assert.notStrictEqual(s2.id, s1.id);
  assert.strictEqual(s2.prize, "マウス");
  srv.getRaffle().spin.at -= 5000;
  assert.strictEqual(srv.spinRaffle(), null);
  assert.strictEqual(await (await fetch(base + "/api/raffle/spin", json())).text(), "no prizes");
  // 残りを直すと回せる
  assert.strictEqual((await fetch(base + "/api/raffle/prize", json({ id: "x", given: 0 }))).status, 200);
  assert.strictEqual(srv.getRaffle().raffle.current, "x");
  assert.strictEqual(srv.spinRaffle().prize, "ギフト");
  srv.getRaffle().spin.at -= 5000;
  assert.strictEqual((await fetch(base + "/api/raffle/prize", json({ id: "y", given: 0 }))).status, 200);
  assert.strictEqual(srv.spinRaffle(), null);   // 全員当選済み
  assert.strictEqual(await (await fetch(base + "/api/raffle/spin", json())).text(), "no entries");

  // 当選済みを戻す
  assert.strictEqual((await fetch(base + "/api/raffle/won", json({ id: s1.id, won: false }))).status, 200);
  assert.strictEqual(srv.getRaffle().raffle.entries.find((e) => e.id === s1.id).won, false);
  assert.strictEqual((await fetch(base + "/api/raffle/won", json({ all: false }))).status, 200);
  assert.ok(srv.getRaffle().raffle.entries.every((e) => !e.won));
  assert.strictEqual((await fetch(base + "/api/raffle/won", json({ id: "zzz", won: true }))).status, 400);

  // リストの表示切替
  let v = await (await fetch(base + "/api/raffle/list", json())).json();
  assert.strictEqual(v.visible, true);
  assert.strictEqual(srv.toggleRaffleList(), false);

  // テキストのログ（ログを消してもファイルは残る）
  const txt = fs.readFileSync(path.join(dir, "raffle-log.txt"), "utf8").trim().split("\n");
  assert.strictEqual(txt.length, 3);
  assert.match(txt[0], /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\t(Satake_F|加古|yogakunn)\tギフト$/);
  assert.strictEqual((await fetch(base + "/api/raffle/log/clear", json())).status, 200);
  assert.strictEqual(srv.getRaffle().raffle.log.length, 0);
  assert.ok(fs.existsSync(path.join(dir, "raffle-log.txt")));

  assert.strictEqual((await fetch(base + "/api/raffle", json({ raffle: null }, "PUT"))).status, 400);

  await srv.close();
  const saved = JSON.parse(fs.readFileSync(path.join(dir, "raffle.json"), "utf8"));
  assert.strictEqual(saved.prizes.length, 2);
  assert.strictEqual(saved.entries.length, 3);
});
