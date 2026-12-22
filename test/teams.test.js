"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createServer } = require("../src/server");
const { sanitizeTeams, shuffleTeams, targetCounts } = require("../src/teams");
const { cleanLine, namesFromLines } = require("../src/public/teams-ocr");

const PORT = 47636;
const base = "http://127.0.0.1:" + PORT;
const json = (body, method) => ({ method: method || "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
function seeded(seed) { let x = seed >>> 0; return () => { x = (x * 1664525 + 1013904223) >>> 0; return x / 4294967296; }; }
const mem = (id, team, fixed) => ({ id, name: "P_" + id, team: team || "none", fixed: !!fixed });

test("sanitizeTeams は不正な値を補正し、同じ名前を 1 人にまとめる", () => {
  const t = sanitizeTeams({
    members: [
      { id: "a", name: "  Brian\nD1228  ", team: "star", fixed: true },
      { id: "b", name: "briand1228", team: "plus" },       // 大文字小文字違いの同名
      { id: "a", name: "Other" },                           // 同じ id
      { id: "c", name: "", team: "plus" },
      { id: "<d>", name: "x".repeat(50), team: "??", fixed: true },
    ],
    settings: { visible: "yes", design: "Z", starName: " 逃げ\t ", plusName: 5, auto: false, starCount: 99, plusCount: -3, hotkey: "T" },
  });
  assert.deepStrictEqual(t.members, [
    { id: "a", name: "BrianD1228", team: "star", fixed: true },
    { id: "d", name: "x".repeat(32), team: "none", fixed: false },   // 未割り当ては固定できない
  ]);
  assert.deepStrictEqual(t.settings, { visible: false, design: "A", starName: "逃げ", plusName: "", auto: false, starCount: 64, plusCount: 0, hotkey: "Ctrl+Alt+T" });
  assert.throws(() => sanitizeTeams(null));
  const many = sanitizeTeams({ members: Array.from({ length: 80 }, (_, i) => mem("m" + i)) });
  assert.strictEqual(many.members.length, 64);
});

test("targetCounts: 自動は 1:1（奇数は★が 1 人多い）、指定はその人数", () => {
  const t = sanitizeTeams({ members: [mem("a"), mem("b"), mem("c")] });
  assert.deepStrictEqual(targetCounts(t), { star: 2, plus: 1 });
  t.settings.auto = false; t.settings.starCount = 1; t.settings.plusCount = 5;
  assert.deepStrictEqual(targetCounts(t), { star: 1, plus: 5 });
});

test("shuffleTeams: 固定の人はチームから動かず、残りを空き枠に振り分ける", () => {
  const members = [mem("host", "plus", true), mem("s1", "star", true)];
  for (let i = 0; i < 14; i++) members.push(mem("p" + i, i % 3 === 0 ? "star" : i % 3 === 1 ? "plus" : "none"));
  const t = sanitizeTeams({ members });
  for (let seed = 1; seed <= 30; seed++) {
    const r = shuffleTeams(t, seeded(seed));
    const star = r.members.filter((m) => m.team === "star"), plus = r.members.filter((m) => m.team === "plus");
    assert.strictEqual(star.length, 8); assert.strictEqual(plus.length, 8);
    assert.strictEqual(r.members.find((m) => m.id === "host").team, "plus");
    assert.strictEqual(r.members.find((m) => m.id === "host").fixed, true);
    assert.strictEqual(r.members.find((m) => m.id === "s1").team, "star");
    assert.strictEqual(new Set(r.members.map((m) => m.id)).size, 16);
  }
  // 乱数で結果が変わる（固定以外の人がどちらのチームにも入りうる）
  const seen = { star: 0, plus: 0 };
  for (let seed = 1; seed <= 40; seed++) seen[shuffleTeams(t, seeded(seed)).members.find((m) => m.id === "p0").team]++;
  assert.ok(seen.star > 5 && seen.plus > 5, JSON.stringify(seen));
});

test("shuffleTeams: 指定人数からあふれた人は未割り当てに残る／固定が枠より多くても外さない", () => {
  const t = sanitizeTeams({ members: [mem("a", "star", true), mem("b", "star", true), mem("c"), mem("d"), mem("e")], settings: { auto: false, starCount: 1, plusCount: 2 } });
  const r = shuffleTeams(t, seeded(3));
  const by = (k) => r.members.filter((m) => m.team === k).map((m) => m.id);
  assert.deepStrictEqual(by("star").sort(), ["a", "b"]);
  assert.strictEqual(by("plus").length, 2);
  assert.strictEqual(by("none").length, 1);
});

test("OCR の行から名前を取り出す（アイコンのゴミを除き、^TAG^ を戻す）", () => {
  // 実際のロビーのスクショ（2560x1080）を tesseract.js で読んだ結果
  assert.strictEqual(cleanLine("(3 BrianD1228\n\n"), "BrianD1228");
  assert.strictEqual(cleanLine("[TRoV] 6 beachpounder"), "[TRoV] beachpounder");
  assert.strictEqual(cleanLine("=ArRz= ( Raket_thunder-"), "=ArRz= Raket_thunder-");
  assert.strictEqual(cleanLine("[BRCM] & lipritas_curuja"), "[BRCM] lipritas_curuja");
  assert.strictEqual(cleanLine("“RUSKS\" Cycy#3"), "^RUSKS^ Cycy#3");
  assert.strictEqual(cleanLine("-RUDC- PhongYun"), "-RUDC- PhongYun");
  assert.strictEqual(cleanLine("  ? "), "");
  assert.strictEqual(cleanLine("ab"), "");
  const n = namesFromLines([{ text: "-RUDC- PhongYun", confidence: 82 }, { text: "SWRPCTF ZILC 1", confidence: 48 }, { text: "-rudc-  phongyun", confidence: 90 }]);
  assert.deepStrictEqual(n, [{ name: "-RUDC- PhongYun", unsure: false }, { name: "SWRPCTF ZILC 1", unsure: true }]);
});

test("組み分けの API（保存・表示切替・ランダム）", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sortie-"));
  const srv = createServer({ port: PORT, dataDir: dir });
  await srv.listen();
  t.after(() => srv.close());

  assert.strictEqual((await fetch(base + "/teams")).status, 200);
  assert.strictEqual((await fetch(base + "/teams-control.js")).status, 200);
  assert.strictEqual((await fetch(base + "/api/teams/shuffle", json())).status, 409);   // メンバーなし

  const teams = { members: [mem("host", "plus", true), mem("a"), mem("b"), mem("c")], settings: { starName: "逃げ", plusName: "追い", design: "B", visible: true } };
  const r = await fetch(base + "/api/teams", json({ teams }, "PUT"));
  assert.strictEqual(r.status, 200);
  let cur = (await (await fetch(base + "/api/teams")).json()).teams;
  assert.strictEqual(cur.settings.design, "B");
  assert.strictEqual(cur.settings.visible, false);    // 表示は PUT では変えない

  let v = await (await fetch(base + "/api/teams/toggle", json())).json();
  assert.strictEqual(v.visible, true);
  v = await (await fetch(base + "/api/teams/toggle", json({ visible: true }))).json();
  assert.strictEqual(v.visible, true);
  assert.strictEqual(srv.toggleTeams(), false);       // ホットキーからの切り替え

  const s = await (await fetch(base + "/api/teams/shuffle", json())).json();
  const by = (k) => s.teams.members.filter((m) => m.team === k);
  assert.strictEqual(by("star").length, 2);
  assert.strictEqual(by("plus").length, 2);
  assert.ok(by("plus").some((m) => m.id === "host"));
  assert.strictEqual(s.teams.settings.starName, "逃げ");

  assert.strictEqual((await fetch(base + "/api/teams", json({ teams: null }, "PUT"))).status, 400);

  await srv.close();
  const saved = JSON.parse(fs.readFileSync(path.join(dir, "teams.json"), "utf8"));
  assert.strictEqual(saved.members.length, 4);
  assert.strictEqual(saved.settings.plusName, "追い");
});
