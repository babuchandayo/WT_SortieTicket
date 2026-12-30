// わんコメ（OneComme 5.2 以上）用プラグイン: SortieTicket のウェルカム演出にコメントを渡す。
//
// - 受け取るのは "comments"（コメント）だけ。わんコメの公開プラグイン機構だけを使い、DB や設定ファイルには触れない
// - 送るのは判定に使う項目だけ（サイト・ユーザーID・名前・初コメ/再訪の印・メンバー/サブスクの種類）。コメント本文は送らない
// - 送り先は同じ PC の SortieTicket（http://127.0.0.1:4630）だけ。外部には送らない。保存もしない
// - SortieTicket が起動していなければ何もしない（エラーにもしない）
//
// 状態の確認: http://localhost:11180/api/plugins/sortieticket-welcome （最後に送れたか・失敗の理由）
const http = require("http");

const HOST = "127.0.0.1";
const PORT = Number(process.env.SORTIETICKET_PORT) || 4630;   // 普段は 4630 固定（環境変数はテスト用）
const PATH = "/api/welcome/event";

const last = { sentAt: null, ok: null, error: "", count: 0 };

// わんコメのコメント（Comment）から必要な項目だけを取り出す
function pick(c) {
  if (!c || typeof c !== "object" || !c.data || typeof c.data !== "object") return null;
  const d = c.data;
  return {
    service: c.service,
    userId: d.userId,
    name: d.name || c.name,
    displayName: d.displayName,
    screenName: d.screenName,
    isFirstTime: d.isFirstTime === true,
    isRepeater: d.isRepeater === true,
    isMember: d.isMember === true,
    giftType: d.giftType,
    subType: d.subType,
    isSponsorshipGiftSender: d.isSponsorshipGiftSender === true,
    isSponsorshipGiftReceiver: d.isSponsorshipGiftReceiver === true,
    giftCount: d.giftCount,
  };
}

// わんコメは subscribe("comments", { comments: [...], userNameMap, options }) の形で渡してくる。
// 念のため、配列や 1 件だけの形で来ても拾う
function collect(args) {
  const out = [];
  const walk = (v) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") {
      if (Array.isArray(v.comments)) walk(v.comments);
      else if (v.data && typeof v.data === "object") out.push(v);
    }
  };
  args.forEach(walk);
  return out;
}

function send(list) {
  const body = JSON.stringify({ comments: list });
  const req = http.request({ host: HOST, port: PORT, path: PATH, method: "POST", timeout: 3000,
    headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) } }, (res) => {
    res.resume();
    last.sentAt = new Date().toISOString(); last.ok = res.statusCode === 200; last.error = last.ok ? "" : "HTTP " + res.statusCode;
    if (last.ok) last.count += list.length;
  });
  req.on("timeout", () => req.destroy(new Error("timeout")));
  req.on("error", (e) => { last.sentAt = new Date().toISOString(); last.ok = false; last.error = e.code || e.message; });
  req.end(body);
}

const plugin = {
  name: "SortieTicket ウェルカム連携",
  uid: "sortieticket-welcome",
  version: "0.1.1",
  author: "babuchandayo",
  permissions: ["comments"],
  defaultState: {},
  init() {
    console.info("[sortieticket-welcome] 有効になりました。送り先 http://" + HOST + ":" + PORT + PATH);
  },
  subscribe(type, ...args) {
    if (type !== "comments") return;
    const list = collect(args).map(pick).filter((x) => x && x.service && x.userId && x.name);
    if (list.length) send(list);
  },
  async request(req) {
    if (req.method === "GET") return { code: 200, response: last };
    return { code: 404, response: { error: "not found" } };
  },
  destroy() {},
};

module.exports = plugin;
