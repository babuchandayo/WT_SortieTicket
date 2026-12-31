"use strict";
// 翻訳字幕の「AI 補正」。言い終わった1文を Gemini API に送り、
// 音声認識の聞き間違いの補正と、英・露・中・韓への翻訳を1回のリクエストでまとめて行う。
// API キーはアプリ（サーバー）だけが持ち、ブラウザ側（SSE）には流さない。

const ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models/";
const LANG_DESC = { en: "English", ru: "Russian", zh: "Simplified Chinese", ko: "Korean" };
const TIMEOUT_MS = 10000;

function systemPrompt(notes) {
  return [
    "You translate live-stream subtitles for a Japanese streamer who plays War Thunder (a WWII-to-modern military vehicle game: tanks, planes, ships).",
    "The input is Japanese produced by speech recognition. It has no punctuation and may contain recognition errors (wrong kanji for words that sound alike).",
    "1. Fix only obvious recognition errors using the game context (for example 走行の厚さ -> 装甲の厚さ when talking about armor; ティーガー is the Tiger tank). Do not add or remove meaning. Add natural Japanese punctuation.",
    "2. Translate the corrected Japanese into each requested language as short, natural, spoken-style subtitles.",
    "Use the names the War Thunder community uses in each language for vehicles and terms (Tiger: Tiger / «Тигр» / 虎式 / 티거; 弾 fired by tanks: shell / снаряд / 炮弹 / 포탄; 装甲: armor / броня / 装甲 / 장갑; BR: BR).",
    "Keep vehicle designations like T20, IS-2, Bf 109 as they are. Do not translate the streamer's or viewers' names.",
    notes ? "Notes from the streamer (glossary, names, style):\n" + notes : "",
    "Return only JSON with the keys requested.",
  ].filter(Boolean).join("\n");
}

function userPrompt(source, context) {
  const ctx = (context || []).filter(Boolean);
  return (ctx.length ? "Previous lines (for context only, do not translate):\n" + ctx.map((c) => "- " + c).join("\n") + "\n\n" : "") +
    "Japanese (speech recognition):\n" + source;
}

function schema(langs) {
  const props = { ja: { type: "STRING", description: "Corrected Japanese" } };
  for (const l of langs) props[l] = { type: "STRING", description: LANG_DESC[l] + " translation" };
  return { type: "OBJECT", properties: props, required: ["ja"].concat(langs), propertyOrdering: ["ja"].concat(langs) };
}

// 返り値: { source, tr: { en, ... } }。失敗したら例外（message は操作画面に出す日本語）
async function refineWithGemini({ key, model, source, langs, context, notes, fetchImpl }) {
  const f = fetchImpl || fetch;
  const body = {
    systemInstruction: { parts: [{ text: systemPrompt(notes) }] },
    contents: [{ role: "user", parts: [{ text: userPrompt(source, context) }] }],
    generationConfig: { temperature: 0.2, responseMimeType: "application/json", responseSchema: schema(langs) },
  };
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), TIMEOUT_MS);
  let res;
  try {
    res = await f(ENDPOINT + encodeURIComponent(model) + ":generateContent", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify(body),
      signal: ac.signal,
    });
  } catch (e) {
    throw new Error(e && e.name === "AbortError" ? "Gemini の応答が " + TIMEOUT_MS / 1000 + " 秒以内に返りませんでした" : "Gemini に接続できません（インターネット接続を確認してください）");
  } finally {
    clearTimeout(timer);
  }
  const text = await res.text();
  if (!res.ok) {
    let msg = "";
    try { msg = JSON.parse(text).error.message; } catch (e) { /* 本文が JSON でない */ }
    if (res.status === 429) throw new Error("Gemini の無料枠の回数制限に達しました（しばらくすると戻ります）");
    if (res.status === 400 && /API key/i.test(msg)) throw new Error("Gemini の API キーが正しくありません");
    if (res.status === 403) throw new Error("Gemini の API キーが使えません（権限・無効化を確認してください）");
    if (res.status === 404) throw new Error("Gemini のモデル名が見つかりません: " + model);
    throw new Error("Gemini のエラー（" + res.status + "）" + (msg ? ": " + msg.slice(0, 160) : ""));
  }
  let out;
  try {
    const j = JSON.parse(text);
    const parts = j.candidates[0].content.parts;
    out = JSON.parse(parts.map((p) => p.text || "").join(""));
  } catch (e) {
    throw new Error("Gemini の返答を読み取れませんでした");
  }
  const tr = {};
  for (const l of langs) if (typeof out[l] === "string" && out[l].trim()) tr[l] = out[l].trim();
  return { source: typeof out.ja === "string" && out.ja.trim() ? out.ja.trim() : source, tr };
}

module.exports = { refineWithGemini, systemPrompt, userPrompt, schema };
