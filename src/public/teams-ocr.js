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
    s = s.replace(/^[“”"](\w+)[“”"™](?=\s)/, "^$1^");
    s = s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[—–]/g, "-");
    var tok = s.split(/\s+/).filter(function (t) { return /[A-Za-z0-9]/.test(t); });
    // 最後（名前）以外の 2 文字以下はアイコンの読み間違いとみなす
    tok = tok.filter(function (t, i) { return i === tok.length - 1 || t.length > 2; });
    var out = tok.join(" ").slice(0, 32);
    var alnum = out.replace(/[^A-Za-z0-9]/g, "").length;
    return alnum >= 3 ? out : "";
  }

  // ゲーム画面の見出しなど、名前ではない行
  var NOT_NAME = /player\s*list|battle\s+is\s+already|in\s+progress|^\s*send\s*$/i;

  function median(a) { var b = a.slice().sort(function (x, y) { return x - y; }); return b.length ? b[b.length >> 1] : 0; }

  // Snipping Tool で切り抜いたプレイヤーリストには、名前の左に「チームのアイコン・国旗」、
  // 右に「状態のアイコン」も写る。単語の位置（bbox）を使って名前の列だけを残す。
  //  - 名前は全行で同じ x から始まる（左揃え）。行の先頭の単語の x がいちばん多くの行でそろう位置を名前の列とみなし、
  //    それより左の単語（アイコン・国旗の読み間違い）を捨てる。同じ数なら右の方（国旗の列より名前の列が右）
  //  - 右端のアイコンは名前から大きく離れているので、行の高さの 2.5 倍より広い隙間から右を捨てる
  function trimToNameColumn(lines) {
    var withWords = (lines || []).filter(function (l) { return l && Array.isArray(l.words) && l.words.length; });
    if (withWords.length < 3) return lines;
    var hs = [];
    withWords.forEach(function (l) { l.words.forEach(function (w) { if (w.bbox) hs.push(w.bbox.y1 - w.bbox.y0); }); });
    var h = Math.max(4, median(hs)), tol = h * 0.6;
    var xs = [];
    withWords.forEach(function (l) { l.words.forEach(function (w) { if (w.bbox) xs.push(w.bbox.x0); }); });
    var best = null, bestN = 0;
    xs.forEach(function (x) {
      var n = withWords.filter(function (l) { return l.words.some(function (w) { return w.bbox && Math.abs(w.bbox.x0 - x) <= tol; }); }).length;
      if (n > bestN || (n === bestN && best !== null && x > best)) { best = x; bestN = n; }
    });
    // 名前の列がはっきりしない（半分の行にもない）ときは位置で切らない
    var colX = bestN >= Math.ceil(withWords.length / 2) ? best : null;
    return (lines || []).map(function (l) {
      if (!l || !Array.isArray(l.words) || !l.words.length) return l;
      var ws = l.words.filter(function (w) { return w.bbox; }).sort(function (a, b) { return a.bbox.x0 - b.bbox.x0; });
      if (colX !== null) ws = ws.filter(function (w) { return w.bbox.x0 >= colX - tol; });
      var keep = [];
      for (var i = 0; i < ws.length; i++) {
        if (i && ws[i].bbox.x0 - ws[i - 1].bbox.x1 > h * 2.5) break;
        keep.push(ws[i]);
      }
      // 自信の度合いは残した単語だけで出す（捨てたアイコンの読み間違いで下がらないように）
      // （cleanLine で捨てる 2 文字以下のコントローラーアイコンも除く）
      var cs = keep.filter(function (w, i) { return typeof w.confidence === "number" && (i === keep.length - 1 || String(w.text).length > 2); }).map(function (w) { return w.confidence; });
      var conf = cs.length ? Math.min.apply(null, cs) : l.confidence;
      return { text: keep.map(function (w) { return w.text; }).join(" "), confidence: conf };
    });
  }

  // OCR の行の配列（{ text, confidence, words? }）から名前の候補を作る。同じ名前は 1 つにまとめる
  function namesFromLines(lines, minConfidence) {
    var min = typeof minConfidence === "number" ? minConfidence : 70;
    var seen = {}, out = [];
    trimToNameColumn((lines || []).filter(function (l) { return l && !NOT_NAME.test(l.text || ""); })).forEach(function (l) {
      var name = cleanLine(l && l.text);
      if (!name) return;
      var key = name.toLowerCase().replace(/\s+/g, "");
      if (seen[key]) return;
      seen[key] = true;
      out.push({ name: name, unsure: typeof l.confidence === "number" && l.confidence < min });
    });
    return out;
  }

  return { cleanLine: cleanLine, namesFromLines: namesFromLines, trimToNameColumn: trimToNameColumn };
});
