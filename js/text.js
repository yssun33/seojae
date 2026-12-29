// PDF·TXT에서 문장을 꺼낸다. 쪽마다 [{t:문장, r:[[x,y,w,h]...] (쪽 크기의 1/1000), k:종류, h:제목, n:새 문단}]
// 종류 k: 'h' 머리말·꼬리말, 'n' 쪽 번호, 'f' 각주, 'r' 참고문헌
import {idb, pushOcr, pullOcr} from './store.js';
const V = 1, url = p => new URL('../vendor/' + p, import.meta.url).href;
const un64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
let lib; const packs = {};
const pack = n => packs[n] ||= fetch(url(n)).then(r => r.json());
export async function pdfjs() {
  if (!lib) { lib = await import('../vendor/pdf.js'); lib.GlobalWorkerOptions.workerPort = new Worker(url('pdf.worker.js'), {type: 'module'}); }
  return lib;
}
class CMaps { async fetch({name}) { const d = (await pack('cmaps.json'))[name]; if (!d) throw Error(name); return {cMapData: un64(d), isCompressed: true}; } }
class Fonts { async fetch({filename}) { const d = (await pack('stdfonts.json'))[filename]; if (!d) throw Error(filename); return un64(d); } }

export async function openPdf(buf) {
  const L = await pdfjs();
  const t = L.getDocument({data: new Uint8Array(buf.slice(0)), CMapReaderFactory: CMaps, StandardFontDataFactory: Fonts, cMapUrl: 'x/', standardFontDataUrl: 'x/', useWorkerFetch: false, isEvalSupported: false});
  try { return await t.promise; } catch (e) {
    throw Error(e.name === 'PasswordException' ? '암호가 걸린 PDF예요. 암호를 푼 파일로 넣어 주세요.' : 'PDF를 열지 못했어요. 파일이 깨졌을 수 있어요.');
  }
}
export function decodeTxt(buf) {
  const u = new Uint8Array(buf);
  if (u[0] === 0xff && u[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf);
  if (u[0] === 0xfe && u[1] === 0xff) return new TextDecoder('utf-16be').decode(buf);
  try { return new TextDecoder('utf-8', {fatal: true}).decode(buf); } catch { return new TextDecoder('euc-kr').decode(buf); }
}
export function splitTxt(text) {
  const out = []; let cur = [], n = 0;
  for (const p of text.replace(/\r\n?/g, '\n').split('\n').map(s => s.trim()).filter(Boolean)) {
    if (n && (n + p.length > 1400 || (n > 500 && CH.test(p)))) { out.push(cur); cur = []; n = 0; }
    cur.push(p); n += p.length;
  }
  if (cur.length) out.push(cur); return out.length ? out : [['(빈 파일)']];
}
export const CH = /^(제\s*)?\d{1,3}\s*[장부편화막](?=\s|[.:]|$).{0,40}$|^(프롤로그|에필로그|머리말|서문|들어가며|나가며|맺음말|작가의 말|chapter\s+\d+).{0,40}$/i;

/* ---------- 문장 나누기: 어느 기기에서나 같은 결과가 나와야 한다 ---------- */
export function sentences(t) {
  const out = []; let a = 0;
  for (let i = 0; i < t.length; i++) {
    if (!'.!?…。'.includes(t[i])) continue;
    let j = i + 1; while (j < t.length && '.!?…。'.includes(t[j])) j++;
    while (j < t.length && '"\'”’)」』〉》]'.includes(t[j])) j++;
    const end = j >= t.length, sp = /\s/.test(t[j] || ''), body = t.slice(a, i).trim();
    let cut = end || sp || (/[다요죠까]/.test(t[i - 1]) && /[가-힣“"‘「]/.test(t[j]));
    if (cut && !end && t[i] === '.' && (/^[\d.]+$/.test(body) || /(^|\s)([A-Za-z]|vol|no|pp?|Mr|Mrs|Dr|St|cf|vs|al|Fig)$/i.test(body))) cut = false;
    if (cut && sp && /^\s*(하고|라고|라며|라는|이라고|하며|하는)(\s|$)/.test(t.slice(j, j + 8))) cut = false;
    if (cut) { out.push([a, j]); while (j < t.length && /\s/.test(t[j])) j++; a = j; }
    i = j - 1;
  }
  if (a < t.length && t.slice(a).trim()) out.push([a, t.length]);
  return out;
}

/* ---------- 한 권 ---------- */
export class Text {
  constructor(book, pdf, txt) { Object.assign(this, {id: book.id, pdf, txt, n: pdf ? pdf.numPages : txt.length, raw: new Map(), mem: new Map(), ocr: new Map(), asked: new Set()}); }

  async lines(p) {                       // 줄 단위 원재료
    if (p < 1 || p > this.n) return null;
    if (!this.raw.has(p)) {
      this.raw.set(p, this._lines(p)); if (this.raw.size > 60) this.raw.delete(this.raw.keys().next().value);
    }
    return this.raw.get(p);
  }
  async _lines(p) {
    const pg = await this.pdf.getPage(p), vp = pg.getViewport({scale: 1}), c = await pg.getTextContent();
    const W = vp.width, H = vp.height, L = []; let l = null;
    for (const it of c.items) {
      if (it.str === undefined) continue;
      const m = lib.Util.transform(vp.transform, it.transform), sz = Math.hypot(m[2], m[3]) || it.height, x = m[4], y = m[5];
      if (Math.abs(m[1]) > Math.abs(m[0])) continue;           // 돌아간 글자(워터마크 등)
      if (it.str && it.str.trim()) {
        const w = it.width, gap = l && x - l.x1 * W;
        if (!l || Math.abs(y - l.y * H) > Math.max(sz, l.sz) * .5 || gap > sz * 6 || gap < -sz * 2) { l = {t: '', x: [], y: y / H, sz, x0: x / W, x1: x / W}; L.push(l); }
        else if (gap > sz * .18 && !/\s$/.test(l.t)) { l.t += ' '; l.x.push(l.x1); }
        const s = it.str.normalize('NFC');
        for (let i = 0; i < s.length; i++) { l.t += s[i]; l.x.push((x + w * i / s.length) / W); }
        l.x1 = Math.max(l.x1, (x + w) / W); if (sz > l.sz && s.length > 1) l.sz = sz;
      } else if (it.str && l && Math.abs(y - l.y * H) < l.sz * .5 && !/\s$/.test(l.t)) { l.t += ' '; l.x.push(l.x1); }
    }
    for (const q of L) { q.sp = /\s$/.test(q.t); q.t = q.t.replace(/\s+$/, ''); q.y0 = q.y - q.sz * .88 / H; q.h = q.sz * 1.15 / H; q.sz = q.sz / H; }
    pg.cleanup();
    const all = L.map(q => q.t).join(''), bad = (all.match(/[\ue000-\uf8ff\ufffd\u0000-\u0008]/g) || []).length;
    const R = L.filter(q => q.t.trim());
    R.scan = all.replace(/\s/g, '').length < 12 || bad > all.length * .3;      // 글자가 거의 없거나 깨졌다 = 사진
    return R;
  }

  // 결과: 문장 배열. scan이면 글자 인식이 필요하다는 표시로 null
  async page(p) {
    if (p < 1 || p > this.n) return [];
    if (this.mem.has(p)) return this.mem.get(p);
    if (this.txt) { const s = this.txt[p - 1].flatMap(t => sentences(t).map(([a, b], i) => ({t: t.slice(a, b), r: [], n: i ? 0 : 1, h: CH.test(t) ? 1 : 0}))); this.mem.set(p, s); return s; }
    const key = `${this.id}:${p}`, c = await idb.get('text', key);
    if (c?.v === V) { this.mem.set(p, c.s); return c.s; }
    const L = await this.lines(p); let s;
    if (L.scan) {
      const n = Math.floor((p - 1) / 20), got = !this.asked.has(n) && (this.asked.add(n), await pullOcr(this.id, n));
      if (got) for (const [q, v] of Object.entries(got)) { this.mem.set(+q, v); await idb.set('text', `${this.id}:${q}`, {v: V, s: v, o: 1}); }
      return this.mem.get(p) || null;
    }
    s = await this.shape(p, L);
    this.mem.set(p, s); idb.set('text', key, {v: V, s}); return s;
  }

  async shape(p, L, ocr) {
    const near = ocr ? [] : (await Promise.all([p - 2, p - 1, p + 1, p + 2].map(q => this.lines(q)))).filter(Boolean);
    const norm = s => s.replace(/[\d\s\-–—|·.]/g, '').slice(0, 40);
    const sizes = {}; for (const l of [...near.flat(), ...L]) { const k = Math.round(l.sz * 500); sizes[k] = (sizes[k] || 0) + l.t.length; }
    const body = +Object.entries(sizes).sort((a, b) => b[1] - a[1])[0]?.[0] / 500 || .015;
    const edge = l => l.y < .11 || l.y > .89;
    const rep = new Set(near.flatMap(q => q.filter(edge).map(l => norm(l.t))).filter(Boolean));
    let foot = false, ref = false;
    const byY = [...L].sort((a, b) => a.y - b.y), topmost = new Set([...byY.slice(0, 2), ...byY.slice(-2)]);
    for (const l of L) {
      const t = l.t.trim();
      if (edge(l) && topmost.has(l) && /^[\-–—\s|·]*(\d{1,4}|[ivxlc]{1,6})[\-–—\s|·]*$/i.test(t)) l.k = 'n';
      else if (edge(l) && topmost.has(l) && norm(t) && rep.has(norm(t))) l.k = 'h';
      else if (!ocr && l.y > .5 && l.sz < body * .88 && (foot || /^(\d{1,3}[).\s]|[*†‡※]|\[\d+\])/.test(t) || /^\d{1,3}(?=[가-힣A-Z「『“])/.test(t))) { l.k = 'f'; foot = true; }
      else { if (l.sz >= body * .95) foot = false; if (ref) l.k = 'r'; }
      if (/^[\d.\sⅠ-Ⅹ]*(참\s*고\s*문\s*헌|references|bibliography)$/i.test(t)) { ref = true; l.k = 'r'; }
    }
    // 앞쪽에서 시작한 참고문헌이 이어지는지: 연도가 든 줄이 많으면 그렇다고 본다
    if (!ref) { const main = L.filter(l => !l.k), y = main.filter(l => /\(?(19|20)\d\d[a-z]?\)?/.test(l.t)).length; if (main.length > 8 && y > main.length * .3 && /참\s*고\s*문\s*헌|references|bibliography/i.test(near.flat().map(l => l.t).join('\n'))) main.forEach(l => l.k = 'r'); }

    // 줄 끝에서 낱말이 끊겼는지 판단할 낱말 모음
    const vocab = new Set(); for (const l of [...near.flat(), ...L]) l.t.split(/\s+/).slice(1, -1).forEach(w => vocab.add(w.replace(/[.,!?'"“”‘’]/g, '')));
    const anySp = L.filter(l => l.sp).length > L.length * .15;
    const glue = (a, b, sp) => {
      if (sp) return ' ';
      const x = a.match(/\S+$/)?.[0] || '', y = b.match(/^\S+/)?.[0] || '';
      if (/[A-Za-z]-$/.test(x) && /^[a-z]/.test(y)) return null;                      // 영어 하이픈
      if (!/[가-힣]$/.test(x) || !/^[가-힣]/.test(y)) return ' ';
      if (anySp) return '';
      const yy = y.replace(/[.,!?'"“”‘’]+$/, '');
      if (vocab.has(x + yy)) return ''; if (vocab.has(x) || /(은|는|을|를|의|에|에서|에게|으로|로|와|과|도|만|고|며|면|서|지|게|던|한|된|할|될|하는|있는|없는|이다|다)$/.test(x) && x.length > 1) return ' ';
      return ocr ? ' ' : '';
    };
    // 문단으로 묶기
    const P = []; let cur = null, pre = null;
    for (const l of L) {
      const big = !ocr ? l.sz > body * 1.18 : l.sz > body * 1.5, k = l.k || '';
      const col = L.filter(q => !q.k && Math.abs(q.x0 - l.x0) < .12), x0 = Math.min(...col.map(q => q.x0), l.x0), x1 = Math.max(...col.map(q => q.x1), l.x1);
      const brk = !cur || cur.k !== k || cur.big !== big || k === 'h' || k === 'n' || (l.x0 - x0 > l.sz * .6 && Math.abs(l.x0 - pre.x0) > l.sz * .5)
        || pre.x1 < x1 - (x1 - x0) * .14 && l.y > pre.y || (l.y - pre.y > Math.max(l.sz, pre.sz) * 2.6) || (k === 'f' && /^(\d{1,3}[).\s]|[*†‡※])/.test(l.t));
      if (brk) P.push(cur = {t: '', c: [], k, big});
      if (cur.t) { const g = glue(cur.t, l.t, pre.sp); if (g === null) { cur.t = cur.t.slice(0, -1); cur.c.pop(); } else if (g) { cur.t += ' '; cur.c.push(null); } }
      const li = L.indexOf(l), xs = l.x;
      for (let i = 0; i < l.t.length; i++) { cur.t += l.t[i]; cur.c.push([li, xs[i], xs[i + 1] ?? l.x1]); }
      pre = l;
    }
    const out = [], m = v => Math.round(v * 1000);
    for (const q of P) sentences(q.t).forEach(([a, b], i) => {
      const box = {};
      for (const c of q.c.slice(a, b)) if (c) { const o = box[c[0]] ||= [c[1], c[2]]; o[0] = Math.min(o[0], c[1]); o[1] = Math.max(o[1], c[2]); }
      const s = {t: q.t.slice(a, b).replace(/\s+/g, ' ').trim(), r: Object.entries(box).map(([li, [x, z]]) => [m(x), m(L[li].y0), m(z - x), m(L[li].h)])};
      if (!s.t) return; if (!i) s.n = 1; if (q.k) s.k = q.k; if (q.big && q.t.length < 80) s.h = 1; out.push(s);
    });
    return out;
  }

  /* ---------- 스캔본 글자 인식 ---------- */
  async recognize(p, onProgress) {
    if (this.ocr.has(p)) return this.ocr.get(p);
    const job = this._ocr(p, onProgress).finally(() => this.ocr.delete(p)); this.ocr.set(p, job); return job;
  }
  async _ocr(p) {
    const w = await ocrWorker(), pg = await this.pdf.getPage(p), v1 = pg.getViewport({scale: 1}), vp = pg.getViewport({scale: Math.min(4, 1700 / v1.width)});
    const cv = document.createElement('canvas'); cv.width = vp.width; cv.height = vp.height;
    const g = cv.getContext('2d', {willReadFrequently: true}); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height);
    await pg.render({canvasContext: g, viewport: vp}).promise; pg.cleanup();
    const {data} = await w.recognize(cv), W = cv.width, H = cv.height, L = [];
    // 낱말 사이 간격의 기준: 이 쪽의 간격들을 늘어놓았을 때 가장 크게 벌어지는 곳
    const gaps = []; for (const l of data.lines || []) { const e = median(l.words.map(x => (x.bbox.x1 - x.bbox.x0) / [...x.text].length).filter(Boolean)); l.words.forEach((x, i, a) => { if (i) gaps.push((x.bbox.x0 - a[i - 1].bbox.x1) / e); }); }
    let cut = .4, best = 0; gaps.sort((a, b) => a - b).forEach((x, i, a) => { const m = (x + a[i - 1]) / 2; if (i && m > .25 && m < .55 && x - a[i - 1] > best) { best = x - a[i - 1]; cut = m; } });
    for (const l of data.lines || []) {
      const words = l.words.filter(x => x.text.trim() && x.confidence > 25); if (!words.length) continue;
      const q = {t: '', x: [], x0: words[0].bbox.x0 / W, x1: words.at(-1).bbox.x1 / W, y0: l.bbox.y0 / H, h: (l.bbox.y1 - l.bbox.y0) / H, sz: (l.bbox.y1 - l.bbox.y0) / H, y: l.bbox.y1 / H};
      // 한국어 인식은 글자마다 띄어 놓는 일이 많다. 실제 간격이 좁으면 붙인다
      const em = median(words.map(x => (x.bbox.x1 - x.bbox.x0) / [...x.text].length).filter(Boolean)) || q.h * W; let pw = null;
      for (const x of words) { const gap = pw && x.bbox.x0 - pw.bbox.x1; if (q.t && (gap > em * cut || !/[가-힣]$/.test(q.t) && gap > em * .2)) { q.t += ' '; q.x.push(x.bbox.x0 / W); } pw = x; [...x.text].forEach((ch, i, a) => { q.t += ch; for (let z = 0; z < ch.length; z++) q.x.push((x.bbox.x0 + (x.bbox.x1 - x.bbox.x0) * i / a.length) / W); }); }
      L.push(q);
    }
    cv.width = cv.height = 0;
    const s = await this.shape(p, L, true);
    this.mem.set(p, s); await idb.set('text', `${this.id}:${p}`, {v: V, s, o: 1}); this.share(Math.floor((p - 1) / 20)); return s;
  }
  share(n) {                             // 인식 결과를 다른 기기와 나눈다
    clearTimeout(this['t' + n]); this['t' + n] = setTimeout(async () => {
      const o = {}; for (let q = n * 20 + 1; q <= Math.min(this.n, n * 20 + 20); q++) { const c = await idb.get('text', `${this.id}:${q}`); if (c?.o) o[q] = c.s; }
      pushOcr(this.id, n, o);
    }, 8000);
  }
}

const median = a => a.sort((x, y) => x - y)[a.length >> 1];
let ow;
function ocrWorker() {
  return ow ||= (async () => {
    if (!window.Tesseract) await new Promise((ok, no) => { const s = document.createElement('script'); s.src = url('tesseract.min.js'); s.onload = ok; s.onerror = () => no(Error('글자 인식 도구를 불러오지 못했어요')); document.head.append(s); });
    const {gz} = await (await fetch(url('kor.json'))).json();
    return Tesseract.createWorker([{code: 'kor', data: un64(gz)}], 1, {workerPath: url('tesseract.worker.js'), corePath: url('').replace(/\/$/, ''), cacheMethod: 'none'});
  })().catch(e => { ow = null; throw e; });
}
