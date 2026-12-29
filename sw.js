// 처음 열 때 앱 전체를 기기에 담아 두어 인터넷 없이도 열린다. 앱을 고치면 V를 바꾼다.
const V = 'seojae-6';
const CORE = ['./', 'style.css', 'manifest.webmanifest', 'js/app.js', 'js/ui.js', 'js/store.js', 'js/sync.js', 'js/text.js', 'js/voice.js', 'js/say.js', 'js/ai.js', 'js/ai.files.js', 'js/ai.worker.js', 'vendor/ort.js', 'js/reader.js', 'vendor/pdf.js', 'vendor/pdf.worker.js', 'vendor/cmaps.json', 'vendor/stdfonts.json', 'icons/shelves.jpg', 'icons/icon-192.png', 'icons/icon-180.png',
  ...['batang-korean-400', 'batang-latin-400', 'batang-korean-700', 'batang-latin-700', 'pretendard-400', 'pretendard-700'].map(f => `fonts/${f}.woff2`)];
const OCR = ['vendor/tesseract.min.js', 'vendor/tesseract.worker.js', 'vendor/tesseract-core-simd-lstm.wasm.js', 'vendor/kor.json'];
self.addEventListener('install', e => e.waitUntil(caches.open(V).then(c => c.addAll([...CORE, ...OCR].map(u => new Request(u, {cache: 'reload'})))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x.startsWith('seojae-') && x !== V).map(x => caches.delete(x)))).then(() => self.clients.claim())));
// AI 목소리가 여러 코어를 쓰려면 페이지가 바깥과 분리돼 있다는 표시가 필요하다
function iso(r) { if (!r.ok || r.type === 'opaque') return r; const h = new Headers(r.headers); h.set('Cross-Origin-Opener-Policy', 'same-origin'); h.set('Cross-Origin-Embedder-Policy', 'require-corp'); h.set('Cross-Origin-Resource-Policy', 'same-origin'); return new Response(r.body, {status: r.status, statusText: r.statusText, headers: h}); }
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(caches.open(V).then(async c => (await c.match(e.request.mode === 'navigate' ? './' : e.request, {ignoreSearch: true})) || fetch(e.request)).then(iso));
});
