// AI 목소리: 한 번 내려받아 두고 기기 안에서 만든다
import {FILES} from './ai.files.js';
const CACHE = 'ai-voice-1', key = n => new URL('/ai/' + n, location.origin).href, CDN = ['https://cdn.jsdelivr.net/npm/', 'https://unpkg.com/'];
export const SIZE = 200, NAMES = ['여자 1', '여자 2', '여자 3', '여자 4', '여자 5', '남자 1', '남자 2', '남자 3', '남자 4', '남자 5'];
export const able = typeof WebAssembly === 'object' && 'caches' in self && typeof Worker === 'function' && location.protocol !== 'file:';
export let ready = false, loading = null;                // loading: 받는 중이면 0~1
export async function check() { try { const c = await caches.open(CACHE); ready = !!await c.match(key('done')); } catch {} return ready; }

async function part(p, stop) {
  let er; for (let i = 0; i < 4; i++) try {
    const r = await fetch(CDN[i % 2] + p, {signal: stop, cache: 'no-store'}); if (!r.ok) throw Error(r.status);
    const t = await r.text(), s = atob(t.slice(t.indexOf('"') + 1, t.lastIndexOf('"'))), u = new Uint8Array(s.length); for (let k = 0; k < s.length; k++) u[k] = s.charCodeAt(k); return u;
  } catch (e) { er = e; if (stop.aborted) throw e; await new Promise(f => setTimeout(f, 600 * (i + 1))); }
  throw er;
}
let ab;
export async function install(on) {
  if (loading !== null) return; loading = 0; ab = new AbortController(); const total = Object.values(FILES).reduce((a, f) => a + f.size, 0) + 14848852; let got = 0; const add = n => { got += n; loading = got / total; on?.(loading); };
  try {
    navigator.storage?.persist?.(); const c = await caches.open(CACHE);
    if (!await c.match(key('ort.wasm'))) { const r = await fetch(new URL('../vendor/ort.wasm', import.meta.url), {signal: ab.signal}); if (!r.ok) throw Error('ort'); await c.put(key('ort.wasm'), new Response(await r.arrayBuffer())); } add(14848852);
    for (const [n, f] of Object.entries(FILES)) {
      if (await c.match(key(n))) { add(f.size); continue; }          // 받다가 끊겼으면 이어서
      const ps = []; for (const p of f.parts) { const u = await part(p, ab.signal); ps.push(u); add(u.length); }
      const buf = await new Blob(ps).arrayBuffer(), h = [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].map(b => b.toString(16).padStart(2, '0')).join('');
      if (h !== f.sha) throw Error('내려받은 파일이 온전하지 않아요');
      await c.put(key(n), new Response(buf));
    }
    await c.put(key('done'), new Response('1')); ready = true;
  } finally { loading = null; }
}
export const cancel = () => ab?.abort();
export async function uninstall() { ready = false; w?.terminate(); w = null; cache.clear(); queue = []; busy = false; await caches.delete(CACHE); }

/* ---------- 만들기: 지금 읽을 것을 먼저, 남는 시간에 다음 문장을 미리 ---------- */
let w = null, boot, seq = 0, steps = 5, busy = false, queue = []; const wait = new Map(), cache = new Map();
export let slow = false, trouble = '';                   // trouble: 마지막으로 실패한 까닭
let safe = false; try { safe = localStorage.getItem('seojae:aisafe') === '1'; } catch {}      // 한 번 실패한 기기에서는 코어 하나로만 돈다
const small = matchMedia('(pointer:coarse)').matches;
const ask = d => new Promise((ok, no) => { const id = ++seq; wait.set(id, [ok, no]); w.postMessage({...d, id}); });
function start() {
  if (w) return boot;
  w = new Worker(new URL('./ai.worker.js', import.meta.url), {type: 'module'}); const me = w;
  const fall = m => { if (w !== me) return; w.terminate(); w = null; for (const [, no] of wait.values()) no(Error(m)); wait.clear(); };
  w.onmessage = ({data: d}) => { const q = wait.get(d.id); wait.delete(d.id); d.err ? q?.[1](Error(d.err)) : q?.[0](d); }; w.onerror = e => fall(e.message || 'worker');
  return boot = ask({init: 1, safe, small, cache: CACHE, models: Object.keys(FILES).filter(n => n.endsWith('.onnx')).sort((a, b) => FILES[b].size - FILES[a].size)}).catch(e => { fall(e.message); throw e; });
}
const kof = (t, v) => v + '|' + t;
async function pump() {
  if (busy || !queue.length) return; busy = true; const j = queue.shift();
  try {
    let r; for (let i = 0; ; i++) try { await start(); r = await ask({text: j.t, v: j.v, steps}); break; } catch (e) {
      trouble = `${e.message} · ${safe ? 1 : 2}/${navigator.hardwareConcurrency || '?'}/${navigator.deviceMemory || '?'}${self.crossOriginIsolated ? 'i' : ''}`.slice(0, 220);
      w?.terminate(); w = null; wait.clear(); if (i || !ready) throw e; safe = true;      // 새로 켜서 한 번 더
    }
    if (safe) try { localStorage.setItem('seojae:aisafe', '1'); } catch {}
    const q = r.ms / 1000 / r.dur; if (steps === 5 && q < .33) steps = 8; else if (steps === 8 && q > .75) steps = 5; slow = steps === 5 && q > 1.05; j.ok(new Blob([r.buf], {type: 'audio/wav'})); }
  catch (e) { cache.delete(kof(j.t, j.v)); j.no(e); }
  busy = false; pump();
}
function want(t, v, first) {
  const k = kof(t, v), old = cache.get(k); if (old) { cache.delete(k); cache.set(k, old); if (first) { const i = queue.findIndex(q => kof(q.t, q.v) === k); if (i >= 0) { queue[i].now = true; queue.unshift(queue.splice(i, 1)[0]); } } return old; }
  const p = new Promise((ok, no) => queue[first ? 'unshift' : 'push']({t, v, ok, no, now: first})); p.catch(() => {}); cache.set(k, p); for (const x of cache.keys()) { if (cache.size <= 24) break; if (!queue.some(q => kof(q.t, q.v) === x)) cache.delete(x); } pump(); return p;
}
export const get = (t, v) => want(t, v, true);
export const release = () => queue.forEach(q => { q.now = false; });
export function prepare(ts, v) {                         // 더는 필요 없는 예약은 지운다. 지금 읽으려고 기다리는 것(now)은 남긴다
  const keep = new Set(ts.map(t => kof(t, v))); queue = queue.filter(q => { const k = kof(q.t, q.v); if (q.now || keep.has(k)) return true; cache.delete(k); q.no(Error('skip')); return false; }); ts.forEach(t => want(t, v));
}
export const index = uri => +uri.slice(3) || 0;
check();
