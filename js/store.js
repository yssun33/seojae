// 저장소: 모든 기록은 먼저 이 기기(IndexedDB)에 저장하고, 연결된 온라인 저장소와 맞춘다.
// 기록 하나 = {k:열쇠, u:고친 시각, x:지움 표시, ...}. 같은 열쇠는 나중에 고친 쪽이 이긴다.
import {claudeAdapter, githubAdapter} from './sync.js';

const req = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
let db;
export async function openDB() {
  const r = indexedDB.open('seojae', 1);
  r.onupgradeneeded = () => {
    r.result.createObjectStore('rec', {keyPath: 'k'});
    for (const s of ['file', 'text', 'kv']) r.result.createObjectStore(s);
  };
  db = await req(r);
}
const os = (s, w) => db.transaction(s, w ? 'readwrite' : 'readonly').objectStore(s);
export const idb = {
  get: (s, k) => req(os(s).get(k)),
  set: (s, k, v) => req(os(s, 1).put(v, k)),
  del: (s, k) => req(os(s, 1).delete(k)),
  keys: s => req(os(s).getAllKeys()),
  delPrefix: (s, p) => req(os(s, 1).delete(IDBKeyRange.bound(p, p + '\uffff'))),
};

export const R = new Map();
export const bus = new EventTarget();
const emit = (type, detail) => bus.dispatchEvent(new CustomEvent(type, {detail}));
export const on = (t, f) => bus.addEventListener(t, e => f(e.detail));

export async function loadAll() { for (const r of await req(os('rec').getAll())) R.set(r.k, r); }
export const get = k => { const r = R.get(k); return r && !r.x ? r : null; };
export const list = p => [...R.values()].filter(r => !r.x && r.k.startsWith(p));
const clean = ({_d, ...r}) => r;

export async function put(k, patch) {
  const old = R.get(k), r = {...(old && !old.x ? old : {}), ...patch, k, u: Math.max(Date.now(), (old?.u || 0) + 1), _d: 1};
  delete r.x; R.set(k, r); emit('change', {k, local: true});
  await req(os('rec', 1).put(r)); soon(); return r;
}
export async function remove(k) {
  const old = R.get(k); if (!old) return;
  const r = {k, u: Math.max(Date.now(), old.u + 1), x: 1, _d: 1};
  R.set(k, r); emit('change', {k, local: true}); await req(os('rec', 1).put(r)); soon();
}
// 밖에서 온 기록(백업, 온라인)은 모양을 확인하고 받는다: 이 값들은 화면에 그대로 들어간다
function checked(q) {
  if (!q) return null; const r = {...q}; if (r.sec) r.sec = {...r.sec};      // 받은 것은 고칠 수 없는 객체일 수 있어 베껴 쓴다
  if (typeof r.k !== 'string' || typeof r.u !== 'number' || !/^(book|pos|mark|hl|rev|day|cfg|cover|ref|ocr):[\w:.-]*$/.test(r.k)) return null;
  for (const f of ['pages', 'p', 's', 'stars', 'min', ...(r.k.startsWith('hl:') ? ['c'] : [])]) if (f in r) r[f] = +r[f] || 0;      // ref의 c는 파일 위치라 건드리지 않는다
  if (r.sec) for (const f in r.sec) r.sec[f] = +r.sec[f] || 0;
  return r.x || !r.k.startsWith('book:') || /^[0-9a-f]+$/.test(r.id) && r.k === 'book:' + r.id ? r : null;
}
async function merge(recs) {
  const got = [];
  for (const q of recs) {
    const r = checked(q); if (!r) continue;
    const o = R.get(r.k); if (o && o.u >= r.u) continue;
    R.set(r.k, clean(r)); got.push(r.k); await req(os('rec', 1).put(clean(r)));
    if (r.x && r.k.startsWith('book:')) await dropLocal(r.k.slice(5)).catch(() => {});      // 다른 기기에서 뺀 책
  }
  if (got.length) { got.forEach(k => emit('change', {k})); emit('remote', got); files(); }
}

/* ---------- 이 기기에만 두는 설정 ---------- */
const LS = 'seojae:';
export const local = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(LS + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(LS + k, JSON.stringify(v)); } catch {} },
};
export const device = local.get('device') || (() => { const d = Math.random().toString(36).slice(2, 8); local.set('device', d); return d; })();

/* ---------- 동기화 ---------- */
let A = null, ready = false, tm, flushing = false, again = false;
export const sync = {state: 'off', msg: '', at: 0, get name() { return A?.name; }};
const status = (state, msg = '') => { sync.state = state; sync.msg = msg; if (state === 'ok') sync.at = Date.now(); emit('sync'); };
const soon = (ms = A?.delay || 1500) => { if (!A) return; clearTimeout(tm); tm = setTimeout(flush, ms); };

export async function startSync() {
  A?.stop?.(); A = null; ready = false;
  const gh = local.get('github');
  A = gh ? githubAdapter(gh) : await claudeAdapter();
  if (!A) return status('off');
  // 저장소를 바꾸면 모든 기록을 새 저장소에 올린다
  if (local.get('synced') !== A.id) { for (const r of R.values()) if (!r._d) { r._d = 1; await req(os('rec', 1).put(r)); } }
  status('busy');
  A.start({
    recs: merge,
    ready() { local.set('synced', A.id); ready = true; flush(); files(); },
    error: m => status('error', m),
  });
}
export async function flush() {
  if (!A || !ready) return;
  if (flushing) { again = true; return; }
  flushing = true; clearTimeout(tm);
  try {
    do {
      again = false;
      const d = [...R.values()].filter(r => r._d);
      if (!d.length) break;
      status('busy');
      await A.push(d.map(clean));
      for (const r of d) if (R.get(r.k) === r) { delete r._d; await req(os('rec', 1).put(r)); }
    } while (again);
    status('ok');
  } catch (e) { status('error', e.message || '연결하지 못했어요'); tm = setTimeout(flush, 30000); }
  flushing = false;
}
export const pull = () => A?.pull?.();

/* ---------- 책 파일 ---------- */
export const hasFile = new Set();
export const failed = new Map();
let filing = false, fagain = false;
export async function saveFile(id, blob) {
  await idb.set('file', id, {type: blob.type, buf: await blob.arrayBuffer()}); hasFile.add(id); files();
}
export async function fileBlob(id) { const f = await idb.get('file', id); return f && new Blob([f.buf], {type: f.type}); }
// 올려 둔 표시는 저장소마다 따로다. 예전 표시(g)는 파일이 없는 기기가 받아 올 때만 믿는다
const refOf = id => { const r = get('ref:' + id), v = r?.[A?.kind]; return v ?? (A?.kind.startsWith('g:') && r?.g && !hasFile.has(id) ? 1 : undefined); };
async function clearOld() {              // 인터넷이 없어 지우지 못한 파일
  for (const d of local.get('todel', [])) if (d.kind === A.kind) {
    try { if (!get('book:' + d.id)) await A.delFile(d.id, d.ref, d.type); } catch { continue; }
    local.set('todel', local.get('todel', []).filter(x => x.id !== d.id || x.kind !== d.kind));
  }
}
export async function files() {
  if (!A || !ready) return; if (filing) { fagain = true; return; }
  filing = true; await clearOld().catch(() => {});
  do {
    fagain = false;
    for (const b of list('book:')) {
      const id = b.id, ref = refOf(id);
      if (failed.get(id)?.n >= 2) continue;
      try {
        if (hasFile.has(id) && !ref) {
          const f = await fileBlob(id);
          if (f.size > A.max) { failed.set(id, {n: 9, m: `파일이 ${Math.floor(A.max / 1048576)}MB보다 커서 다른 기기로 보내지 못했어요. 그 기기에 같은 파일을 직접 넣으면 기록이 이어집니다.`}); emit('files'); continue; }
          const r = await A.putFile(id, f, b.type); await put('ref:' + id, {[A.kind]: r}); failed.delete(id); emit('files');
        } else if (!hasFile.has(id) && ref) {
          const f = await A.getFile(id, ref, b.type);
          if (await hash(await f.arrayBuffer()) !== id) throw Error('받은 파일이 온전하지 않아요');
          await saveFile(id, f); failed.delete(id); emit('files', id);
        }
      } catch (e) { failed.set(id, {n: (failed.get(id)?.n || 0) + (e.net || e instanceof TypeError ? 0 : 1), m: e.message || '파일을 옮기지 못했어요'}); emit('files'); }
    }
  } while (fagain);
  filing = false;
}
export const retryFiles = () => { failed.clear(); return files(); };
export async function hash(buf) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', buf));
  return [...h.slice(0, 10)].map(x => x.toString(16).padStart(2, '0')).join('');
}
export async function deleteBook(id) {
  const old = get('ref:' + id), ref = A && (old?.[A.kind] ?? (A.kind.startsWith('g:') ? old?.g : undefined)), type = get('book:' + id)?.type;
  if (ref) await A.delFile(id, ref, type).catch(() => local.set('todel', [...local.get('todel', []), {id, ref, type, kind: A.kind}]));
  for (const r of [...R.values()]) if (!r.x && r.k.split(':')[1] === id) await remove(r.k);
  await dropLocal(id);
}
export async function dropLocal(id) { hasFile.delete(id); await idb.del('file', id); await idb.delPrefix('text', id + ':'); await idb.del('kv', 'cover:' + id); await idb.del('kv', 'heads:' + id); }

/* ---------- 글자 인식 결과: 스무 쪽씩 묶어 나눈다 ---------- */
export async function pushOcr(id, n, pages) {
  if (!A || !ready) return;
  try { await A.putBlob(`ocr-${id}-${n}`, {p: pages}); await put('ocr:' + id, {['c' + n]: Date.now()}); } catch {}
}
export async function pullOcr(id, n) {
  if (!A || !get('ocr:' + id)?.['c' + n]) return null;
  try { return (await A.getBlob(`ocr-${id}-${n}`))?.p || null; } catch { return null; }
}

/* ---------- 백업 ---------- */
export const exportAll = () => JSON.stringify({app: 'seojae', v: 1, at: new Date().toISOString(), recs: [...R.values()].map(clean)});
export async function importAll(text) {
  const d = JSON.parse(text); if (d.app !== 'seojae' || !Array.isArray(d.recs)) throw Error('서재 백업 파일이 아니에요');
  await merge(d.recs);
  for (const r of d.recs) { const o = R.get(r?.k); if (o && !o._d) { o._d = 1; await req(os('rec', 1).put(o)); } }
  soon(); return d.recs.length;
}
export async function initFiles() { for (const k of await idb.keys('file')) hasFile.add(k); }
