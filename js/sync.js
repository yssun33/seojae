// 온라인 저장소 두 가지. 둘 다 같은 모양의 함수들을 내준다.
const safe = k => k.replace(/[^\w:.~-]/g, '~');

/* 1) claude.ai 아티팩트로 열었을 때: 아티팩트에 딸린 저장소 */
export async function claudeAdapter() {
  let db = null, assets = null;
  try { db = await window.claude?.use?.('db'); assets = db && await window.claude.use('assets'); } catch {}
  if (!db) return null;
  let stop;
  const oops = e => { throw Error({quota_exceeded: '온라인 저장 공간이 가득 찼어요', quota_or_state: '온라인 저장 공간이 가득 찼어요', too_large: '파일이 너무 커요'}[e?.code] || '온라인 저장소에 연결하지 못했어요'); };
  return {
    name: 'Claude', id: 'claude', kind: 'c', max: 32 * 1048576, delay: 1500,
    start(cb) {
      const t = setTimeout(() => cb.error('저장소 응답이 늦어지고 있어요'), 10000);
      stop = db.collection('lib').onSnapshot(s => {
        cb.recs(s.docChanges().filter(c => c.type !== 'removed').map(c => c.doc.data())).then(() => {
          if (!s.metadata.fromCache) { clearTimeout(t); cb.ready(); }
        });
      }, () => { clearTimeout(t); cb.error('온라인 저장소와 연결이 끊겼어요. 앱을 다시 열어 주세요'); });
    },
    stop: () => stop?.(),
    async push(recs) { for (const r of recs) await db.doc('lib/' + safe(r.k)).set(JSON.parse(JSON.stringify(r))).catch(oops); },
    putBlob: (k, o) => db.doc('big/' + k).set(o),
    getBlob: async k => { const s = await db.doc('big/' + k).get(); return s.exists ? s.data() : null; },
    async putFile(id, blob, type) {
      if (!assets) throw Error('이 화면에서는 책 파일을 올릴 수 없어요');
      return (await assets.upload(blob, {type: type === 'txt' ? 'text/plain' : 'application/pdf'}).catch(oops)).id;
    },
    async getFile(id, ref, type) {
      const r = await fetch('/_blob/' + encodeURIComponent(ref)); if (!r.ok) throw Error('책 파일을 내려받지 못했어요');
      return new Blob([await r.arrayBuffer()], {type: type === 'txt' ? 'text/plain' : 'application/pdf'});
    },
    delFile: async (id, ref) => { await assets?.delete(ref); },
  };
}

/* 2) 직접 설치한 앱: 본인의 비공개 GitHub 저장소 */
const b64 = blob => new Promise((ok, no) => { const f = new FileReader(); f.onload = () => ok(f.result.split(',')[1]); f.onerror = no; f.readAsDataURL(blob); });
const jblob = o => new Blob([JSON.stringify(o)]);
export function githubAdapter({repo, token}) {
  const base = `https://api.github.com/repos/${repo}/contents/`;
  const call = async (path, o = {}) => {
    let r;
    try { r = await fetch(base + path, {cache: 'no-store', ...o, headers: {Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', ...o.headers}}); }
    catch { throw Object.assign(Error('인터넷에 연결되면 다시 맞출게요'), {net: true}); }
    if (r.status === 401) throw Error('동기화 열쇠가 맞지 않거나 기한이 지났어요');
    if (r.status === 403) throw Error('이 열쇠로는 저장소에 쓸 수 없어요');
    return r;
  };
  const raw = p => call(p, {headers: {Accept: 'application/vnd.github.raw+json'}});
  const names = async dir => { const r = await call(dir); if (r.status === 404) return []; if (!r.ok) throw Error('저장소를 읽지 못했어요'); return r.json(); };
  const write = (p, content, sha) => call(p, {method: 'PUT', body: JSON.stringify({message: 'seojae', content, ...(sha && {sha})})});
  // 책과 메모가 공개되지 않도록 비공개 저장소만 받는다
  const priv = async () => {
    let r; try { r = await fetch(`https://api.github.com/repos/${repo}`, {cache: 'no-store', headers: {Authorization: 'Bearer ' + token}}); } catch { throw Object.assign(Error('인터넷에 연결되면 다시 맞출게요'), {net: true}); }
    if (r.status === 401) throw Error('동기화 열쇠가 맞지 않거나 기한이 지났어요');
    if (!r.ok) throw Error('저장소를 찾지 못했어요. 이름과 열쇠를 확인해 주세요');
    if ((await r.json()).private !== true) throw Error('공개 저장소예요. 책이 누구에게나 보이지 않도록 비공개(Private) 저장소를 연결해 주세요');
  };
  let cb, timer, seen = null, first = true;
  const read = async () => {
    const e = (await names('')).find(x => x.name === 'state.json'); if (!e) return {sha: null, recs: {}};
    const r = await raw('state.json'); if (!r.ok) throw Error('저장소를 읽지 못했어요');
    return {sha: e.sha, recs: await r.json()};
  };
  // 목록이 돌려준 버전(sha)과 내용이 어긋나면 쓰기가 409로 거절되어 다시 읽는다
  const pull = async () => {
    try {
      if (first) await priv();
      const e = (await names('')).find(x => x.name === 'state.json');
      if (e && e.sha !== seen) { const s = await read(); await cb.recs(Object.values(s.recs)); seen = s.sha; }
      first = false; cb.ready();
    } catch (e) { cb.error(e.message); }
  };
  const vis = () => { if (!document.hidden) pull(); };
  const putAny = async (p, blob) => {
    const c = await b64(blob); let r = await write(p, c);
    if (r.status === 422 || r.status === 409) { const [d, n] = p.split('/'); r = await write(p, c, (await names(d)).find(x => x.name === n)?.sha); }
    if (!r.ok) throw Error('저장소에 올리지 못했어요');
  };
  const fn = (id, type) => `books/${id}.${type === 'txt' ? 'txt' : 'pdf'}`;
  return {
    name: 'GitHub', id: 'gh:' + repo, kind: 'g:' + repo, max: 70 * 1048576, delay: 20000, pull: () => pull(),
    async test() { await priv(); await call(''); },
    start(c) { cb = c; pull(); timer = setInterval(vis, 60000); document.addEventListener('visibilitychange', vis); addEventListener('online', vis); },
    stop() { clearInterval(timer); document.removeEventListener('visibilitychange', vis); removeEventListener('online', vis); },
    async push(recs) {
      for (let i = 0; i < 4; i++) {
        const s = await read(); await cb.recs(Object.values(s.recs));
        for (const r of recs) if (!(s.recs[r.k]?.u >= r.u)) s.recs[r.k] = r;
        const w = await write('state.json', await b64(jblob(s.recs)), s.sha);
        if (w.ok) { seen = (await w.json()).content?.sha; return; }
        if (w.status !== 409 && w.status !== 422) throw Error('저장소에 쓰지 못했어요');
        await new Promise(r => setTimeout(r, 400 * (i + 1) + Math.random() * 600));
      }
      throw Error('다른 기기와 저장이 겹쳤어요. 곧 다시 시도합니다');
    },
    putBlob: (k, o) => putAny(`ocr/${k}.json`, jblob(o)),
    getBlob: async k => { const r = await raw(`ocr/${k}.json`); return r.ok ? r.json() : null; },
    putFile: async (id, blob, type) => { await putAny(fn(id, type), blob); return 1; },
    getFile: async (id, ref, type) => { const r = await raw(fn(id, type)); if (!r.ok) throw Error('책 파일을 내려받지 못했어요'); return new Blob([await r.arrayBuffer()], {type: type === 'txt' ? 'text/plain' : 'application/pdf'}); },
    async delFile(id, ref, type) {
      const [d, n] = fn(id, type).split('/'), e = (await names(d)).find(x => x.name === n);
      if (e) { const r = await call(fn(id, type), {method: 'DELETE', body: JSON.stringify({message: 'seojae', sha: e.sha})}); if (!r.ok && r.status !== 404) throw Error('책 파일을 지우지 못했어요'); }
    },
  };
}
