// 組み分け：スクショの OCR 結果（1 行ずつ）からプレイヤー名を取り出す。
// 操作画面（ブラウザ）とテスト（Node）の両方から使う。
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.SortieTeamsOcr = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // WT のプレイヤーリストの 1 行は「[クランタグ] (コントローラーのアイコン) 名前」。
  // アイコンは OCR で「G3」「63」「(3」「&」のような短いゴミになるので取り除く。
  function cleanLine(text) {
    var s = String(text || "").replace(/[\r\n]+/g, " ").trim();
    // ^TAG^ は「“TAG"」のように読まれやすいので戻す
    s = s.replace(/^[“”"](\w+)[“”"](?=\s)/, "^$1^");
    s = s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[—–]/g, "-");
    var tok = s.split(/\s+/).filter(function (t) { return /[A-Za-z0-9]/.test(t); });
    // 最後（名前）以外の 2 文字以下はアイコンの読み間違いとみなす
    tok = tok.filter(function (t, i) { return i === tok.length - 1 || t.length > 2; });
    var out = tok.join(" ").slice(0, 32);
    var alnum = out.replace(/[^A-Za-z0-9]/g, "").length;
    return alnum >= 3 ? out : "";
  }

  // OCR の行の配列（{ text, confidence }）から名前の候補を作る。同じ名前は 1 つにまとめる
  function namesFromLines(lines, minConfidence) {
    var min = typeof minConfidence === "number" ? minConfidence : 70;
    var seen = {}, out = [];
    (lines || []).forEach(function (l) {
      var name = cleanLine(l && l.text);
      if (!name) return;
      var key = name.toLowerCase().replace(/\s+/g, "");
      if (seen[key]) return;
      seen[key] = true;
      out.push({ name: name, unsure: typeof l.confidence === "number" && l.confidence < min });
    });
    return out;
  }

  return { cleanLine: cleanLine, namesFromLines: namesFromLines };
});
