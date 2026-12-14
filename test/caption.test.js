"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const { createServer } = require("../src/server");
const { sanitizeCaptionSettings, sanitizeLine, sanitizeMicStatus, defaultCaptionSettings } = require("../src/caption");

const PORT = 47637;
const base = "http://127.0.0.1:" + PORT;

// SSE を読み、イベント名ごとにコールバックする
function readSSE(query, onEvent) {
  return new Promise((resolve) => {
    const req = http.get(base + "/events" + (query || ""), (res) => {
      let buf = "";
      res.setEncoding("utf8");
      res.on("data", (c) => {
        buf += c;
        let i;
        while ((i = buf.indexOf("\n\n")) >= 0) {
          const block = buf.slice(0, i); buf = buf.slice(i + 2);
          const ev = (block.split("\n").find((l) => l.startsWith("event: ")) || "").slice(7);
          const data = block.split("\n").filter((l) => l.startsWith("data: ")).map((l) => l.slice(6)).join("\n");
          if (ev && data) onEvent(ev, JSON.parse(data));
        }
      });
      resolve(req);
    });
  });
}
function json(method, p, body, headers) {
  return fetch(base + p, { method, headers: Object.assign({ "Content-Type": "application/json" }, headers || {}), body: JSON.stringify(body) });
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test("sanitizeCaptionSettings は不正な値を補正し、言語は決まった順に並べる", () => {
  const s = sanitizeCaptionSettings({ on: "yes", langs: ["ko", "xx", "en", "ko"], mode: "marquee", fontSize: 999, holdSec: 0, cycleSec: 3.4, align: "right", liveTranslate: false });
  assert.deepStrictEqual(s, Object.assign(defaultCaptionSettings(), { langs: ["en", "ko"], fontSize: 72, holdSec: 2, cycleSec: 3, align: "right", liveTranslate: false }));
  assert.deepStrictEqual(sanitizeCaptionSettings({ langs: [] }).langs, []);
  assert.deepStrictEqual(sanitizeCaptionSettings(null), defaultCaptionSettings());
});

test("sanitizeLine: 改行をまとめ、知らない言語は捨て、空なら null", () => {
  assert.deepStrictEqual(sanitizeLine({ id: "a1", final: false, source: " こんにちは\n世界 ", tr: { en: "Hello world", fr: "Bonjour", ru: 5 } }),
    { id: "a1", final: false, source: "こんにちは 世界", tr: { en: "Hello world" } });
  assert.strictEqual(sanitizeLine({ source: "  ", tr: {} }), null);
  assert.strictEqual(sanitizeLine({ id: "<x>", source: "a" }).id, "");
  assert.strictEqual(sanitizeLine({ source: "a" }).final, true);
  assert.strictEqual(sanitizeLine({ source: "あ".repeat(1000) }).source.length, 400);
});

test("sanitizeMicStatus", () => {
  assert.deepStrictEqual(sanitizeMicStatus({ listening: true, error: 3, engines: { en: "ready", ru: "bogus", zh: "pivot" } }),
    { listening: true, error: "", engines: { en: "ready", zh: "pivot" } });
});

test("翻訳字幕: 設定の保存・字幕の配信・オフ時の拒否・マイクページの接続状態", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sortie-cap-"));
  const srv = createServer({ port: PORT, dataDir: dir });
  await srv.listen();
  t.after(() => srv.close());

  for (const p of ["/caption", "/mic"]) {
    const r = await fetch(base + p);
    assert.strictEqual(r.status, 200);
    assert.match(r.headers.get("content-type"), /text\/html/);
  }

  const got = [];
  const viewer = await readSSE("", (ev, d) => got.push([ev, d]));
  await wait(100);
  assert.ok(got.some(([ev, d]) => ev === "caption" && d.caption.settings.on === true));
  assert.ok(got.some(([ev, d]) => ev === "caption-mic" && d.connected === false));

  // マイクページが開く → connected
  got.length = 0;
  const mic = await readSSE("?mic", () => {});
  await wait(100);
  assert.ok(got.some(([ev, d]) => ev === "caption-mic" && d.connected === true));

  // 状態の報告
  got.length = 0;
  assert.strictEqual((await json("POST", "/api/caption/mic", { listening: true, engines: { en: "ready" } })).status, 200);
  await wait(100);
  const st = got.find(([ev]) => ev === "caption-mic");
  assert.ok(st && st[1].mic.listening === true && st[1].mic.engines.en === "ready");

  // 字幕1行
  got.length = 0;
  const r = await json("POST", "/api/caption/line", { id: "u1", final: false, source: "テスト", tr: { en: "Test" } });
  assert.strictEqual(r.status, 200);
  await wait(100);
  const line = got.find(([ev]) => ev === "caption-line");
  assert.ok(line);
  assert.strictEqual(line[1].source, "テスト");
  assert.strictEqual(line[1].final, false);
  assert.strictEqual(line[1].tr.en, "Test");
  assert.strictEqual((await json("POST", "/api/caption/line", { source: "" })).status, 400);
  // 他のサイトからは送れない
  assert.strictEqual((await json("POST", "/api/caption/line", { source: "x" }, { Origin: "https://example.com" })).status, 403);

  // 設定の更新（オフにすると字幕は配らない）
  const put = await json("PUT", "/api/caption", { settings: { on: false, langs: ["ru"] } });
  assert.strictEqual(put.status, 200);
  assert.strictEqual((await json("POST", "/api/caption/line", { source: "x" })).status, 409);

  // マイクページが閉じる → connected: false
  got.length = 0;
  mic.destroy();
  await wait(150);
  assert.ok(got.some(([ev, d]) => ev === "caption-mic" && d.connected === false && d.mic === null));
  viewer.destroy();

  // 再起動しても設定が残る
  await srv.close();
  const srv2 = createServer({ port: PORT, dataDir: dir });
  await srv2.listen();
  const s2 = await (await fetch(base + "/api/caption")).json();
  assert.strictEqual(s2.caption.settings.on, false);
  assert.deepStrictEqual(s2.caption.settings.langs, ["ru"]);
  await srv2.close();
});

test("AI 補正: キーは配信に含めず保存し、確定した文だけ補正して同じ id で配り直す", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sortie-cap2-"));
  const calls = [];
  let fail = false;
  const refineImpl = async (a) => {
    calls.push(a);
    if (fail) throw new Error("Gemini の無料枠の回数制限に達しました");
    return { source: a.source.replace("走行", "装甲"), tr: { en: "The T20 has great armor.", ru: "У T20 отличная броня." } };
  };
  const srv = createServer({ port: PORT, dataDir: dir, refineImpl });
  await srv.listen();
  t.after(() => srv.close());
  const got = [];
  const viewer = await readSSE("", (ev, d) => got.push([ev, d]));
  t.after(() => viewer.destroy());

  // キー未設定なら補正しない
  await json("PUT", "/api/caption", { settings: { refine: true, langs: ["en", "ru"] } });
  await json("POST", "/api/caption/line", { id: "a", final: true, source: "T20の走行の厚さ" });
  await wait(100);
  assert.strictEqual(calls.length, 0);

  assert.strictEqual((await json("PUT", "/api/caption/key", { key: "bad key" })).status, 400);
  assert.strictEqual((await json("PUT", "/api/caption/key", { key: "AIzaTEST" }, { Origin: "https://example.com" })).status, 403);
  assert.strictEqual((await json("PUT", "/api/caption/key", { key: "AIzaTEST" })).status, 200);
  const pub = await (await fetch(base + "/api/caption")).text();
  assert.ok(!pub.includes("AIzaTEST"));
  assert.strictEqual(JSON.parse(pub).keySet, true);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, "caption-key.json"), "utf8")).gemini, "AIzaTEST");

  // 途中経過は補正しない・確定は補正する
  got.length = 0;
  await json("POST", "/api/caption/line", { id: "b", final: false, source: "T20の" });
  await json("POST", "/api/caption/line", { id: "b", final: true, source: "T20の走行の厚さ", tr: { en: "running" } });
  await wait(150);
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(calls[0].key, "AIzaTEST");
  assert.deepStrictEqual(calls[0].langs, ["en", "ru"]);
  assert.deepStrictEqual(calls[0].context, ["T20の走行の厚さ"]);   // 直前の文が文脈として渡る
  const lines = got.filter(([ev]) => ev === "caption-line").map(([, d]) => d);
  assert.strictEqual(lines.length, 3);
  assert.strictEqual(lines[2].id, "b");
  assert.strictEqual(lines[2].refined, true);
  assert.strictEqual(lines[2].source, "T20の装甲の厚さ");
  assert.strictEqual(lines[2].tr.ru, "У T20 отличная броня.");
  assert.ok(got.some(([ev, d]) => ev === "caption" && d.refine && d.refine.ok === true));

  // 失敗したらエラーを知らせ、補正した字幕は出さない
  fail = true; got.length = 0;
  await json("POST", "/api/caption/line", { id: "c", final: true, source: "x" });
  await wait(150);
  assert.strictEqual(got.filter(([ev]) => ev === "caption-line").length, 1);
  assert.ok(got.some(([ev, d]) => ev === "caption" && d.refine && d.refine.ok === false && /回数制限/.test(d.refine.error)));

  // キーの削除
  assert.strictEqual((await json("PUT", "/api/caption/key", { key: "" })).status, 200);
  assert.ok(!fs.existsSync(path.join(dir, "caption-key.json")));
});

test("refineWithGemini: リクエストの形と返答の読み取り・エラーの日本語化", async () => {
  const { refineWithGemini } = require("../src/refine");
  let req = null;
  const ok = async (url, init) => {
    req = { url, init, body: JSON.parse(init.body) };
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ ja: "装甲です。", en: "Armor.", zh: "" }) }] } }] }), { status: 200 });
  };
  const r = await refineWithGemini({ key: "K", model: "gemini-x", source: "走行です", langs: ["en", "zh"], context: ["前の文"], notes: "メモ", fetchImpl: ok });
  assert.deepStrictEqual(r, { source: "装甲です。", tr: { en: "Armor." } });
  assert.match(req.url, /models\/gemini-x:generateContent$/);
  assert.strictEqual(req.init.headers["x-goog-api-key"], "K");
  assert.deepStrictEqual(req.body.generationConfig.responseSchema.required, ["ja", "en", "zh"]);
  assert.match(req.body.contents[0].parts[0].text, /前の文[\s\S]*走行です/);
  assert.match(req.body.systemInstruction.parts[0].text, /メモ/);

  const err = (status, message) => async () => new Response(JSON.stringify({ error: { message } }), { status });
  await assert.rejects(refineWithGemini({ key: "K", model: "m", source: "a", langs: ["en"], fetchImpl: err(429, "quota") }), /回数制限/);
  await assert.rejects(refineWithGemini({ key: "K", model: "m", source: "a", langs: ["en"], fetchImpl: err(400, "API key not valid") }), /API キーが正しくありません/);
  await assert.rejects(refineWithGemini({ key: "K", model: "m", source: "a", langs: ["en"], fetchImpl: err(404, "not found") }), /モデル名/);
  await assert.rejects(refineWithGemini({ key: "K", model: "m", source: "a", langs: ["en"], fetchImpl: async () => { throw new TypeError("fetch failed"); } }), /接続できません/);
});
