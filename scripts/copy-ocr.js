"use strict";
// 組み分けのスクショ読み取り（OCR）に使う tesseract.js 一式を src/public/ocr へコピーする。
// ネットにつながずに動かすため、英語の学習データ（best_int 版）と SIMD 版のエンジン 1 つだけを同梱する。
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const out = path.join(root, "src", "public", "ocr");
const dir = (pkg) => path.dirname(require.resolve(pkg + "/package.json", { paths: [root] }));
const files = [
  [path.join(dir("tesseract.js"), "dist", "tesseract.min.js"), "tesseract.min.js"],
  [path.join(dir("tesseract.js"), "dist", "worker.min.js"), "worker.min.js"],
  [path.join(dir("tesseract.js-core"), "tesseract-core-simd-lstm.wasm.js"), "tesseract-core-simd-lstm.wasm.js"],
  [path.join(dir("@tesseract.js-data/eng"), "4.0.0_best_int", "eng.traineddata.gz"), "eng.traineddata.gz"],
];
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
for (const [src, name] of files) fs.copyFileSync(src, path.join(out, name));
console.log("ocr: " + files.length + " files");
