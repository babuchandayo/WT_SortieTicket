"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const { createServer } = require("../src/server");
const { sanitizeWelcome, defaultWelcome, pickEvent, classify, normName } = require("../src/welcome");
const PORT = 47642;
process.env.SORTIETICKET_PORT = String(PORT);   // プラグインの送り先をテスト用のポートに
const plugin = require("../plugins/onecomme/sortieticket-welcome/plugin");
const base = "http://127.0.0.1:" + PORT;
const json = (body, method) => ({ method: method || "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
const ev = (o) => pickEvent(Object.assign({ service: "youtube", userId: "u1", name: "@kuu539" }, o));

test("sanitizeWelcome は不正な値を補正する", () => {
  const w = sanitizeWelcome({
    on: "yes",
    settings: { imageMode: "x", images: { first: "../a.png", back: "0123456789abcdef.png" }, size: 999, inset: -5, holdSec: "3", maxPlates: 0, gapMs: 99999, backRule: "z", labels: { first: "  ようこそ\n！ ", back: 3 } },
    regulars: ["@Fuku", "fuku", "  ", "白銀天狗 でかちち"],
  });
  assert.strictEqual(w.on, true);
  assert.deepStrictEqual(w.settings.images, { first: null, back: "0123456789abcdef.png", member: null });
  assert.deepStrictEqual([w.settings.imageMode, w.settings.size, w.settings.inset, w.settings.holdSec, w.settings.maxPlates, w.settings.backRule], ["latestMember", 200, 0, 3, 1, "session"]);
  assert.strictEqual(w.settings.gapMs, 10000);
  assert.strictEqual(w.settings.labels.first, "ようこそ ！");
  assert.strictEqual(w.settings.labels.back, "おかえりなさい！");
  assert.deepStrictEqual(w.regulars, ["@Fuku", "白銀天狗 でかちち"]);   // @・大文字小文字の違いは同じ人
  assert.throws(() => sanitizeWelcome(null));
  assert.strictEqual(normName(" @Fuku Taro "), "fukutaro");
});

test("classify: 初見・再訪・常連・メンバー、同じ人は 1 配信 1 回", () => {
  const w = sanitizeWelcome({ regulars: ["@Fukutaroh_Satake"] });
  const seen = new Set();
  assert.deepStrictEqual(classify(ev({ isFirstTime: true }), w, seen), { kind: "first", labelKey: "first", name: "@kuu539", count: 0 });
  assert.strictEqual(classify(ev({ isFirstTime: false }), w, seen), null);                 // 2 回目のコメントは出さない
  assert.strictEqual(classify(ev({ userId: "u2", name: "だいちゃん" }), w, seen).kind, "back");
  // わんコメは再訪の人にも初コメの印を付ける。再訪の印があれば初見ではなく再訪
  assert.strictEqual(classify(ev({ userId: "u6", name: "@寝鈴ばぶ", isFirstTime: true, isRepeater: true }), w, seen).kind, "back");
  // 常連リストにいれば、わんコメで初コメ扱いでも再訪
  assert.strictEqual(classify(ev({ userId: "u3", name: "@fukutaroh_satake", isFirstTime: true }), w, seen).kind, "back");
  // メンバー加入は、迎えた後でも出す
  assert.deepStrictEqual(classify(ev({ giftType: "subscribe" }), w, seen), { kind: "member", labelKey: "memberJoin", name: "@kuu539", count: 0 });
  assert.strictEqual(classify(ev({ giftType: "milestonechat" }), w, seen).labelKey, "memberContinue");
  assert.strictEqual(classify(ev({ giftType: "sponsorgift", giftCount: 5 }), w, seen).count, 5);
  assert.strictEqual(classify(ev({ giftType: "giftreceived", userId: "u9" }), w, seen).labelKey, "memberGiftReceived");
  assert.strictEqual(classify(ev({ giftType: "superchat", userId: "u4" }), w, seen).kind, "back");   // スパチャは普通のコメント扱い
  // 呼び名があればそちらを出す
  assert.strictEqual(classify(ev({ userId: "u5", name: "@abc", displayName: "あべし" }), w, seen).name, "あべし");
  // サイトが違えば別の人
  assert.strictEqual(classify(ev({ service: "twitch" }), w, seen).kind, "back");
});

test("classify: Twitch のサブスク、再訪を印のある人だけにする設定", () => {
  const w = sanitizeWelcome({ settings: { backRule: "flag" } });
  const seen = new Set();
  const t = (o) => ev(Object.assign({ service: "twitch" }, o));
  assert.strictEqual(classify(t({ subType: "sub" }), w, seen).labelKey, "memberJoin");
  assert.strictEqual(classify(t({ subType: "resub" }), w, seen).labelKey, "memberContinue");
  assert.deepStrictEqual(classify(t({ subType: "submysterygift", giftCount: 3, userId: "g" }), w, seen), { kind: "member", labelKey: "memberGift", name: "@kuu539", count: 3 });
  assert.strictEqual(classify(t({ subType: "subgift", userId: "g" }), w, seen), null);   // まとめてギフトの 1 人ずつの分は出さない
  assert.strictEqual(classify(t({ userId: "a" }), w, seen), null);                        // 印がなければ再訪にしない
  assert.strictEqual(classify(t({ userId: "b", isRepeater: true }), w, seen).kind, "back");
  assert.strictEqual(pickEvent({ service: "youtube", name: "x" }), null);                  // ユーザー ID がないものは捨てる
});

test("ウェルカムの API とわんコメのプラグイン（通し）", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sortie-"));
  const srv = createServer({ port: PORT, dataDir: dir });
  await srv.listen();
  t.after(() => srv.close());

  assert.strictEqual((await fetch(base + "/welcome")).status, 200);
  assert.strictEqual((await fetch(base + "/welcome-control.js")).status, 200);
  let w = (await (await fetch(base + "/api/welcome")).json()).welcome;
  assert.deepStrictEqual(w, defaultWelcome());
  w.regulars = ["@b0chan00"];
  w.settings.holdSec = 5;
  assert.strictEqual((await fetch(base + "/api/welcome", json({ welcome: w }, "PUT"))).status, 200);
  assert.strictEqual((await fetch(base + "/api/welcome", json({ welcome: 1 }, "PUT"))).status, 400);
  // Web サイトからのコメント送り込みは断る
  const bad = json({ comments: [] }); bad.headers.Origin = "https://example.com";
  assert.strictEqual((await fetch(base + "/api/welcome/event", bad)).status, 403);

  // SSE で出す札を受け取る
  const shows = [];
  const es = http.get(base + "/events", (res) => {
    res.setEncoding("utf8");
    let buf = "";
    res.on("data", (c) => {
      buf += c;
      let i;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const block = buf.slice(0, i); buf = buf.slice(i + 2);
        if (/^event: welcome-show$/m.test(block)) shows.push(JSON.parse(block.match(/^data: (.*)$/m)[1]));
      }
    });
  });
  t.after(() => es.destroy());
  await new Promise((r) => setTimeout(r, 100));

  // プラグインに、わんコメから届く形のコメントを渡す
  plugin.init({}, {});
  // わんコメ本体と同じく { comments: [...], userNameMap, options } に包んで渡す
  plugin.subscribe("comments", { userNameMap: {}, options: {}, comments: [
    { id: "1", service: "youtube", name: "@b0chan00", data: { userId: "UC1", name: "@b0chan00", comment: "こんばんは（本文は送られない）", isFirstTime: true } },
    { id: "2", service: "youtube", name: "@new", data: { userId: "UC2", name: "@new", comment: "初見です", isFirstTime: true } },
    { id: "3", service: "youtube", name: "@new", data: { userId: "UC2", name: "@new", comment: "2回目" } },
    { id: "4", service: "twitch", name: "sub", data: { userId: "T1", name: "subber", subType: "sub" } },
  ] });
  await new Promise((r) => setTimeout(r, 300));
  assert.deepStrictEqual(shows.map((s) => [s.kind, s.label, s.name]), [
    ["back", "おかえりなさい！", "@b0chan00"],     // 常連リストにいる
    ["first", "はじめまして！", "@new"],
    ["member", "メンバー加入ありがとう！", "subber"],
  ]);
  const got = await (await fetch(base + "/api/welcome")).json();
  assert.strictEqual(got.seen, 3);
  assert.strictEqual(got.log.length, 4);
  assert.ok(!JSON.stringify(got.log).includes("本文"));             // 本文は受け取っていない
  assert.strictEqual((await plugin.request({ method: "GET" })).response.ok, true);

  // テスト出力・リセット・記録の消去
  const tst = await (await fetch(base + "/api/welcome/test", json({ kind: "member", labelKey: "memberGift", name: "テスト" }))).json();
  assert.deepStrictEqual([tst.kind, tst.label, tst.count, tst.test], ["member", "メンバーギフトありがとう！", 5, true]);
  assert.strictEqual((await fetch(base + "/api/welcome/reset", json())).status, 200);
  assert.strictEqual((await fetch(base + "/api/welcome/log/clear", json())).status, 200);
  const after = await (await fetch(base + "/api/welcome")).json();
  assert.deepStrictEqual([after.seen, after.log.length], [0, 0]);
  // オフのときは出さない（記録は残す）
  w = after.welcome; w.on = false;
  await fetch(base + "/api/welcome", json({ welcome: w }, "PUT"));
  const r = await (await fetch(base + "/api/welcome/event", json({ comments: [{ service: "youtube", userId: "Z", name: "z", isFirstTime: true }] }))).json();
  assert.strictEqual(r.shown, 0);

  // 再起動後も設定が残る
  await srv.close();
  await new Promise((r) => setTimeout(r, 100));
  const srv2 = createServer({ port: PORT, dataDir: dir });
  await srv2.listen();
  t.after(() => srv2.close());
  const w2 = (await (await fetch(base + "/api/welcome")).json()).welcome;
  assert.deepStrictEqual([w2.on, w2.regulars, w2.settings.holdSec], [false, ["@b0chan00"], 5]);
});
