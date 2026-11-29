/* 日計帳 サービスワーカー（電波がなくてもアプリを開けるようにする）
 *
 * ■ アプリを更新したとき（index.html・アイコン・manifest を変えたとき）
 *   下の CACHE の番号を 1 つ上げる（例："nikkeicho-v1" → "nikkeicho-v2"）。
 *   次にアプリを開いたとき新しい sw.js が入り、古い "nikkeicho-" の置き場所は自動で消えます。
 *   ※ index.html は毎回まずネットから最新を取りに行くので、番号を上げ忘れても画面は新しくなります。
 *     アイコン・manifest は置いてあるものを使うため、変えたときは必ず番号を上げてください。
 *
 * ■ 記録データ（localStorage / IndexedDB）はここでは一切扱いません。
 */
const CACHE = "nikkeicho-v1";
const PRECACHE = ["./", "./index.html", "./manifest.webmanifest", "./icon-180.png", "./icon-192.png", "./icon-512.png"];
const INDEX = "./index.html";
const NET_TIMEOUT = 3500;   // 画面（index.html）をネットから取るのを待つ時間（ミリ秒）
const BASE = new URL("./", self.location).pathname;   // 例 "/nikkeicho/"

// リダイレクトを経た応答をそのまま画面に返すと Safari でエラーになるため、作り直す
const clean = res => res.redirected
  ? res.blob().then(b => new Response(b, { status: res.status, statusText: res.statusText, headers: res.headers }))
  : Promise.resolve(res);
// キャッシュしてよい応答：同じサイトからの正常な応答だけ（opaque・エラーは置かない）
const good = res => !!res && res.ok && res.type === "basic";

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE)
    .then(c => Promise.all(PRECACHE.map(u =>
      fetch(new Request(u, { cache: "reload" }))
        .then(r => good(r) ? clean(r).then(x => c.put(u, x)) : null)
        .catch(() => null))))            // 1つ取れなくても入れる
    .then(() => self.skipWaiting()));
});

self.addEventListener("activate", e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith("nikkeicho-") && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

async function fromCache() {
  const c = await caches.open(CACHE);
  return (await c.match(INDEX)) || (await c.match("./"));
}

// 画面：ネット優先（NET_TIMEOUT まで待つ）→ だめなら置いてあるもの
function page(e) {
  let put = null;
  const net = fetch(e.request.url, { cache: "no-cache", credentials: "same-origin" }).then(res => {
    if (good(res) && (res.headers.get("content-type") || "").includes("text/html")) {
      const copy = res.clone();
      put = caches.open(CACHE).then(c => clean(copy).then(x => c.put(INDEX, x)));
    }
    return res;
  });
  e.waitUntil(net.then(() => put).catch(() => null));   // 時間切れのあとに届いても置き場所は更新する
  const timer = new Promise(r => setTimeout(() => r(null), NET_TIMEOUT));
  return Promise.race([net, timer]).then(async res => {
    if (res && res.ok) return clean(res);
    const hit = await fromCache();
    if (hit) return hit;
    return clean(res || await net);       // 置いてあるものがない（初回）ときはネットを待つ
  }).catch(async () => (await fromCache()) || new Response(
    "<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width'><p style='font:16px sans-serif;padding:24px'>電波がないため開けません。電波のある所でもう一度開いてください。</p>",
    { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } }));
}

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (req.mode === "navigate" || url.pathname === BASE || url.pathname === BASE + "index.html") {
    e.respondWith(page(e));
    return;
  }
  // アイコン・manifest など：置いてあるものを使い、なければネットから取って置く
  e.respondWith(caches.match(req, { ignoreSearch: true }).then(hit => hit || fetch(req).then(res => {
    if (good(res)) {
      const copy = res.clone(), p = caches.open(CACHE).then(c => c.put(req, copy)).catch(() => null);
      try { e.waitUntil(p); } catch (err) { /* 置き場所の更新だけなので失敗しても画面には影響させない */ }
    }
    return res;
  })));
});
