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

test("切り抜いたプレイヤーリスト：名前の左右のアイコン・国旗の読み間違いを単語の位置で取り除く", () => {
  // Snipping Tool で切り抜いたプレイヤーリスト（見出しとアイコンを含む）を tesseract.js で読んだ単語と位置
  // [文字, x0, x1, 自信]。y は行ごとに 30px の高さとして作る
  const rows = [[["Player", 30, 140, 96], ["List", 156, 218, 94], ["(60/64)", 232, 374, 94], ["wx", 2492, 2544, 28], ["+", 2574, 2626, 82]], [["(3", 136, 169, 58], ["BrianD1228", 183, 360, 91]], [["“=", 76, 126, 11], ["[TRoV]", 138, 230, 71], ["6", 244, 268, 38], ["beachpounder", 289, 508, 91]], [["==", 76, 126, 85], ["-RUDC-", 138, 242, 84], ["PhongYun", 257, 405, 86], ["xX", 2574, 2618, 40]], [["&", 22, 64, 22], ["DX", 76, 126, 32], ["=HATK2=", 138, 261, 36], ["RRR_S_", 275, 383, 36]], [["a", 22, 64, 22], ["IO", 76, 126, 33], ["\"RUSKS™", 138, 268, 28], ["Cycy#3", 282, 379, 85], ["xX", 2574, 2618, 76]], [["WW", 22, 64, 31], ["=", 76, 126, 28], ["-ZAHAL-", 138, 254, 74], ["guyrot2012", 267, 439, 92]], [["We", 22, 64, 0], ["==", 76, 126, 75], ["SWRP(TF", 137, 315, 66], ["ZLC_1", 327, 411, 61], ["xX", 2574, 2618, 34]], [["?", 92, 110, 81], ["RUSK", 139, 214, 96], ["MOD", 228, 296, 96], ["ACC", 308, 362, 96]], [["<=", 76, 126, 35], ["=ArRz=", 138, 233, 57], ["(2", 245, 277, 71], ["Raket_thunder-", 291, 522, 91]], [["Wy", 22, 64, 0], ["=", 76, 126, 67], ["=HATk=", 138, 241, 88], ["mslp", 255, 326, 91], ["xX", 2574, 2618, 44]], [["WW", 22, 64, 48], ["21%", 76, 126, 41], ["-ZAHAL-", 138, 254, 56], ["Alpie_the_Avali", 266, 496, 89], ["xX", 2574, 2618, 72]], [["2%", 76, 126, 43], ["[BRCM]", 138, 238, 94], ["6", 249, 267, 27], ["lipritas_curuja", 297, 512, 86], ["xX", 2574, 2618, 43]]];
  const lines = rows.map((ws, i) => ({
    text: ws.map((w) => w[0]).join(" "),
    confidence: 50,
    words: ws.map((w) => ({ text: w[0], confidence: w[3], bbox: { x0: w[1], x1: w[2], y0: i * 50, y1: i * 50 + 30 } })),
  }));
  const names = namesFromLines(lines).map((n) => n.name);
  assert.deepStrictEqual(names, [
    "BrianD1228", "[TRoV] beachpounder", "-RUDC- PhongYun", "=HATK2= RRR_S_", "^RUSKS^ Cycy#3", "-ZAHAL- guyrot2012",
    "SWRP(TF ZLC_1", "RUSK MOD ACC", "=ArRz= Raket_thunder-", "=HATk= mslp", "-ZAHAL- Alpie_the_Avali", "[BRCM] lipritas_curuja",
  ]);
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
