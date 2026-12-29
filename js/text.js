// PDF·TXT에서 문장을 꺼낸다. 쪽마다 [{t:문장, r:[[x,y,w,h]...] (쪽 크기의 1/1000), k:종류, h:제목(2는 소제목), n:새 문단}]
// 종류 k: 'h' 머리말·꼬리말, 'n' 쪽 번호, 'f' 각주, 'r' 참고문헌
import {idb, get, list, put, remove, pushOcr, pullOcr} from './store.js';
export const V = 3;
const url = p => new URL('../vendor/' + p, import.meta.url).href;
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
  const L = await pdfjs(); let t;
  // 앞 책을 치우는 중이면 잠깐 기다린다. 너무 오래 걸리면 일꾼을 새로 둔다
  for (let i = 0; ; i++) try { t = load(L, buf); break; } catch (e) { if (i > 60 || !/being destroyed/.test(e.message)) throw e; if (i === 40) { L.GlobalWorkerOptions.workerPort.terminate(); L.GlobalWorkerOptions.workerPort = new Worker(url('pdf.worker.js'), {type: 'module'}); } await new Promise(r => setTimeout(r, 50)); }
  try { return await t.promise; } catch (e) {
    throw Error(e.name === 'PasswordException' ? '암호가 걸린 PDF예요. 암호를 푼 파일로 넣어 주세요.' : 'PDF를 열지 못했어요. 파일이 깨졌을 수 있어요.');
  }
}
const load = (L, buf) => L.getDocument({data: new Uint8Array(buf.slice(0)), CMapReaderFactory: CMaps, StandardFontDataFactory: Fonts, cMapUrl: 'x/', standardFontDataUrl: 'x/', useWorkerFetch: false, isEvalSupported: false});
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

/* ---------- 글자 다듬기 ---------- */
// 워드로 만든 책은 숫자·영어와 한글 사이가 벌어져 ‘2006 년’처럼 나온다
const UNIT = '년대|년|월|일|쪽|장|절|시간|시|분|초|명|개국|개월|개|권|번째|번|세기|세|살|퍼센트|달러|원|만|억|천|차|회|주|배|가지|편|부|호|층|단계', JOSA = '은|는|가|을|를|의|에|에서|에게|와|과|로|으로|도|까지|부터|이라는|라는|이다';
const AFTER_NO = new RegExp(`^(?:(?:${UNIT})(?:${JOSA}|간|경|쯤|이|만|씩|째)?|${JOSA})(?![가-힣])`), AFTER_EN = new RegExp(`^(?:${JOSA})(?![가-힣])`);
const loose = t => { const o = []; for (let i = t.indexOf(' '); i > 0; i = t.indexOf(' ', i + 1)) { const p = t[i - 1], r = t.slice(i + 1, i + 12); if (/\d/.test(p) ? AFTER_NO.test(r) : /[A-Za-z]/.test(p) ? AFTER_EN.test(r) : p === '제' && /^\d/.test(r) && (i < 2 || /\s/.test(t[i - 2]))) o.push(i); } return o; };
const drop = (l, is) => { if (!is.length) return; const k = new Set(is); l.t = [...Array(l.t.length).keys()].filter(i => !k.has(i)).map(i => l.t[i]).join(''); l.x = l.x.filter((_, i) => !k.has(i)); };
function tidy(l) {
  drop(l, loose(l.t));
  if (/^([가-힣] +){2,}[가-힣]$/.test(l.t)) drop(l, [...l.t.matchAll(/ /g)].map(m => m.index));       // 머 리 말
}
// 쪽이 바뀌며 끊긴 문장을 이을 때 넣을 글자
// e: 앞줄 끝에 빈칸이 있었는지(1/0). 모르면 조사로 짐작한다
export const seam = (a, b, e) => !/[가-힣]$/.test(a) || !/^[가-힣]/.test(b) ? ' ' : e !== undefined ? (e ? ' ' : '') : !/(은|는|을|를|의|에|에서|로|와|과|도|고|며|면|서|지|게|한|할|된|될|하는|있는|없는)$/.test(a) ? '' : ' ';
const key = t => t.replace(/[^가-힣A-Za-z]/g, '');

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
        const w = it.width, gap = l && x - l.x1 * W, no = it.str.trim();
        // 위로 올라간 작은 번호는 각주 표시: 본문에서는 빼고 번호만 기억한다
        if (/^(\d{1,3}\)?|[*†‡]+)$/.test(no) && l && l.t.trim() && sz < l.sz * .8 && l.y * H - y > l.sz * .12 && l.y * H - y < l.sz * .8 && gap < sz * 2 && gap > -sz && !/(\d|(^|[\s\d])[a-z]{1,2})$/i.test(l.t)) { (l.ref ||= []).push(no); l.x1 = Math.max(l.x1, (x + w) / W); continue; }
        if (l && !l.big && /^\s*(\d{1,3}\)?|[*†‡]+)\s*$/.test(l.t) && l.sz < sz * .8 && y - l.y * H > sz * .12) { l.mark = l.t.trim(); l.y = y / H; l.sz = sz; }
        if (!l || Math.abs(y - l.y * H) > Math.max(sz, l.sz) * .5 || gap > sz * 6 || gap < -sz * 2) { l = {t: '', x: [], y: y / H, sz, x0: x / W, x1: x / W}; L.push(l); }
        else if (gap > sz * .18 && !/\s$/.test(l.t)) { l.t += ' '; l.x.push(l.x1); }
        const s = it.str.normalize('NFC'), ko = (s.match(/[가-힣]/g) || []).length; if (ko) (l.fs ||= {})[it.fontName] = (l.fs[it.fontName] || 0) + ko;
        for (let i = 0; i < s.length; i++) { l.t += s[i]; l.x.push((x + w * i / s.length) / W); }
        l.x1 = Math.max(l.x1, (x + w) / W); if (sz > l.sz && s.length > 1) l.sz = sz;
      } else if (it.str && l && Math.abs(y - l.y * H) < l.sz * .5 && !/\s$/.test(l.t)) { l.t += ' '; l.x.push(l.x1); }
    }
    for (const q of L) { tidy(q); q.sp = /\s$/.test(q.t); q.t = q.t.replace(/\s+$/, ''); q.y0 = q.y - q.sz * .88 / H; q.h = q.sz * 1.15 / H; q.sz = q.sz / H; }
    pg.cleanup();
    const all = L.map(q => q.t).join(''), bad = (all.match(/[\ue000-\uf8ff\ufffd\u0000-\u0008]/g) || []).length;
    const R = L.filter(q => q.t.trim());
    R.bad = bad > all.length * .3; R.scan = all.replace(/\s/g, '').length < 12 || R.bad;      // 글자가 거의 없거나 깨졌다 = 사진
    return R;
  }

  // 글자가 든 책인지, 통째로 찍은 책인지: 몇 쪽을 골라 본다
  typed() {
    return this._typed ||= (async () => { const k = Math.min(9, this.n), ps = [...new Set(Array.from({length: k}, (_, i) => 1 + Math.round(i * (this.n - 1) / Math.max(1, k - 1))))], r = (await Promise.all(ps.map(q => this.lines(q).catch(() => null)))).filter(Boolean); return r.filter(L => !L.scan).length * 2 > r.length; })();
  }
  async drawn(p) {                       // 글자 없는 쪽에 그림이 있는지
    const pg = await this.pdf.getPage(p), f = (await pg.getOperatorList()).fnArray, O = lib.OPS;
    return f.some(x => [O.paintImageXObject, O.paintInlineImageXObject, O.paintImageMaskXObject, O.paintImageXObjectRepeat].includes(x)) ? 2 : f.filter(x => x === O.constructPath).length > 12 ? 1 : 0;
  }
  async keep(p, s) { this.mem.set(p, s); await this.refit(p, s).catch(() => {}); return s; }
  // 문장 나누는 방식이 바뀌어도 형광펜이 같은 문장을 따라가게 한다
  async refit(p, s) {
    const mv = [];
    for (const h of list(`hl:${this.id}:${p}:`)) {
      const a = key(h.t || ''); if (!a || key(s[h.s]?.t || '') === a) continue;
      let j = s.findIndex(q => key(q.t) === a); if (j < 0 && a.length > 5) j = s.findIndex(q => { const b = key(q.t); return b.length > 5 && (b.includes(a) || a.includes(b)); });
      if (j >= 0 && j !== h.s) mv.push([h, j]);
    }
    if (!mv.length) return;
    for (const [h] of mv) await remove(h.k);
    for (const [h, j] of mv) {                 // 한 문장으로 합쳐지면 메모도 합친다
      const {k, u, _d, ...r} = h, to = `hl:${this.id}:${p}:${j}`, old = get(to), memo = [...new Set([old?.memo, h.memo].filter(Boolean))].join('\n');
      await put(to, {...r, ...(old && {c: old.c}), s: j, t: s[j].t, memo});
    }
  }

  // 결과: 문장 배열. 그림뿐인 쪽은 pic 표시가 붙은 빈 배열. scan이면 글자 인식이 필요하다는 표시로 null
  async page(p) {
    if (p < 1 || p > this.n) return [];
    if (this.mem.has(p)) return this.mem.get(p);
    if (this.txt) { const s = this.txt[p - 1].flatMap(t => sentences(t).map(([a, b], i) => ({t: t.slice(a, b), r: [], n: i ? 0 : 1, h: CH.test(t) ? 1 : 0}))); this.mem.set(p, s); return s; }
    const id = `${this.id}:${p}`, c = await idb.get('text', id);
    if (c?.v === V) return this.keep(p, pic(c.s, c.pic));
    const typed = await this.typed(); if (c?.o && (!typed || c.v >= 2)) return this.keep(p, pic(c.s, c.pic));        // 예전에 읽어 낸 스캔본은 그대로 쓴다
    const L = await this.lines(p).catch(() => null); let s;
    if (!L) { s = pic([], 1); this.mem.set(p, s); return s; }      // 깨진 쪽
    if (L.scan && typed) {
      const d = await this.drawn(p).catch(() => 2);
      if (L.bad || d && !(d === 1 && L.length)) { s = pic([], 1); s.raw = true; this.mem.set(p, s); return s; }      // raw: 아직 글자를 읽어 보지 않은 그림
    } else if (L.scan) {
      const n = Math.floor((p - 1) / 20), got = !this.asked.has(n) && (this.asked.add(n), await pullOcr(this.id, n));
      if (got) for (const [q, v] of Object.entries(got)) { const g = v.pic ? 1 : 0, s = g ? [] : v; await this.keep(+q, pic(s, g)); await idb.set('text', `${this.id}:${q}`, {v: V, s, o: 1, pic: g}); }
      return this.mem.get(p) || null;
    }
    s = await this.shape(p, L);
    idb.set('text', id, {v: V, s}); return this.keep(p, s);
  }

  async shape(p, L, ocr) {
    const near = ocr ? [] : (await Promise.all([p - 2, p - 1, p + 1, p + 2].map(q => this.lines(q).catch(() => null)))).filter(Boolean);
    const norm = s => s.replace(/[\d\s\-–—|·.]/g, '').slice(0, 40);
    const sizes = {}; for (const l of [...near.flat(), ...L]) { const k = Math.round(l.sz * 500); sizes[k] = (sizes[k] || 0) + l.t.length; }
    const body = +Object.entries(sizes).sort((a, b) => b[1] - a[1])[0]?.[0] / 500 || .015;
    // 소제목을 가려낼 기준: 본문의 정확한 크기, 글꼴, 줄 사이
    const all = [...near.flat(), ...L], top = o => Object.entries(o).sort((a, b) => b[1] - a[1])[0]?.[0], fonts = {}, font = l => l.fs && top(l.fs);
    const bd = median(all.filter(l => Math.round(l.sz * 500) === Math.round(body * 500)).flatMap(l => Array(Math.ceil(l.t.length / 8)).fill(l.sz))) || body;
    for (const l of all) if (Math.abs(l.sz - bd) < bd * .03) for (const f in l.fs) fonts[f] = (fonts[f] || 0) + l.fs[f];
    const bf = top(fonts), pitch = median(L.slice(1).map((l, i) => l.y - L[i].y).filter(d => d > bd * .9 && d < bd * 3)) || bd * 1.8;
    const sized = l => !ocr && l.sz > bd * 1.045, faced = l => !ocr && bf && font(l) && font(l) !== bf, stop = t => /[.!?…。]["'”’)」』]*$/.test(t);
    const edge = l => l.y < .11 || l.y > .89;
    const rep = new Set(near.flatMap(q => q.filter(edge).map(l => norm(l.t))).filter(Boolean));
    const bare = m => m && m.replace(')', ''), refs = new Set(L.flatMap(l => l.ref || []).map(bare)), no = l => bare(l.mark || l.t.match(/^\s*(\d{1,3}\)?|[*†‡]+)(?=[.\s])/)?.[1]);
    const alien = l => refs.size && /^\d/.test(no(l) || '') && !refs.has(no(l));       // 본문에 없는 번호로 시작하면 각주가 아니라 절 번호나 목록이다
    let foot = false, ref = false;
    const byY = [...L].sort((a, b) => a.y - b.y), topmost = new Set([...byY.slice(0, 2), ...byY.slice(-2)]);
    for (const l of L) {
      const t = l.t.trim();
      if (edge(l) && topmost.has(l) && /^[\-–—\s|·]*(\d{1,4}|[ivxlc]{1,6})[\-–—\s|·]*$/i.test(t)) l.k = 'n';
      else if (edge(l) && !l.mark && topmost.has(l) && norm(t) && rep.has(norm(t))) l.k = 'h';
      else if (!ocr && l.y > .5 && l.sz < body * .88 && (foot || !alien(l) && (/^(\d{1,3}[).\s]|[*†‡※]|\[\d+\])/.test(t) || /^\d{1,3}(?=[가-힣A-Z「『“])/.test(t)))) { l.k = 'f'; foot = true; }
      else { if (l.sz >= body * .95) foot = false; if (ref) l.k = 'r'; }
      if (/^[\d.\sⅠ-Ⅹ]*(참\s*고\s*문\s*헌|references|bibliography)$/i.test(t)) { ref = true; l.k = 'r'; }
    }
    // 각주 묶음: 표시가 달린 줄부터 쪽 끝까지. 글자가 조금만 작아도, 본문에서 뺀 번호와 짝이 맞으면 같은 크기여도 각주다
    if (!ocr) {
      const main = L.filter(l => !l.k), rest = (i, f) => main.slice(i).every(q => q.y >= main[i].y - .01 && f(q));
      const small = l => l.sz < body * .97;
      let i = main.findIndex((l, i) => i && l.y > .25 && small(l) && no(l) && (refs.has(no(l)) || l.mark && !refs.size && l.y > .5) && rest(i, small));
      if (i < 0) i = main.findIndex((l, i) => i && l.y > .25 && l.mark && refs.has(no(l)) && rest(i, q => q.sz <= body * 1.03));
      if (i < 0) {                                          // 앞쪽 각주가 넘어온 것
        const b = (await this.lines(p - 1).catch(() => null))?.filter(l => !edge(l)).at(-1); let j = main.length; while (j && small(main[j - 1])) j--;
        if (b && j && j < main.length && b.sz < body * .97 && !/[.)\]]$/.test(b.t) && main[j].y - main[j - 1].y > body * 1.9) i = j;
      }
      if (i > 0) for (const l of main.slice(i)) l.k = 'f';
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
      if (/(https?:|www\.)\S*$/.test(x) && /^[\w/.%?=&#~-]/.test(y)) return '';
      if (/\d$/.test(x) && new RegExp(`^(${UNIT})(?![가-힣])`).test(y)) return '';
      if (!/[가-힣]$/.test(x) || !/^[가-힣]/.test(y)) return ' ';
      if (anySp) return '';
      const yy = y.replace(/[.,!?'"“”‘’]+$/, '');
      if (vocab.has(x + yy) || new RegExp(`^(다|한다|하다|했다|된다|였다|이었다|${JOSA})$`).test(yy)) return ''; if (vocab.has(x) || yy.length > 1 && vocab.has(yy) || /(은|는|을|를|의|에|에서|에게|으로|로|와|과|도|만|고|며|면|서|지|게|던|한|된|할|될|하는|있는|없는|이다|다|같이|없이|처럼|보다|까지|부터|마다)$/.test(x) && x.length > 1) return ' ';
      return ocr ? ' ' : '';
    };
    // 문단으로 묶기
    const P = []; let cur = null, pre = null;
    for (const l of L) {
      const big = !ocr ? l.sz > body * 1.18 : l.sz > body * 1.5, k = l.k || '';
      const col = L.filter(q => !q.k && Math.abs(q.x0 - l.x0) < .12), x0 = Math.min(...col.map(q => q.x0), l.x0), x1 = Math.max(...col.map(q => q.x1), l.x1);
      const brk = !cur || cur.k !== k || cur.big !== big || k === 'h' || k === 'n' || (l.x0 - x0 > l.sz * .6 && Math.abs(l.x0 - pre.x0) > l.sz * .5)
        || pre.x1 < x1 - (x1 - x0) * .14 && l.y > pre.y || (l.y - pre.y > Math.max(l.sz, pre.sz) * 2.6) || !k && l.y - pre.y > pitch * 1.3 && stop(pre.t) || !k && sized(l) !== sized(pre) && (sized(pre) || stop(pre.t)) || (k === 'f' && l.mark) || (k === 'f' && /^(\d{1,3}[).\s]|[*†‡※])/.test(l.t));
      if (brk) P.push(cur = {t: '', c: [], k, big, ls: [], w: x1 - x0, x0, gap: pre ? l.y - pre.y : 0}); cur.ls.push(l);
      if (cur.t) { const g = glue(cur.t, l.t, pre.sp); if (g === null) { cur.t = cur.t.slice(0, -1); cur.c.pop(); } else if (g) { cur.t += ' '; cur.c.push(null); } }
      const li = L.indexOf(l), xs = l.x;
      for (let i = 0; i < l.t.length; i++) { cur.t += l.t[i]; cur.c.push([li, xs[i], xs[i + 1] ?? l.x1]); }
      pre = l;
    }
    // 소제목: 짧고 마침표가 없는 한두 줄. 크기나 글꼴이 다르거나, 끝난 문단과 긴 문단 사이에 홀로 있을 때
    const B = P.filter(q => !q.k), look = q => q.ls.every(sized) ? 2 : q.ls.every(faced) ? 1 : 0;
    const sub = (q, i) => {
      const t = q.t.trim(), a = B[i - 1], b = B[i + 1], v = look(q), l = q.ls[0];
      if (q.big || q.ls.length > 2 || t.length < 2 || t.length > 60 || !/[가-힣A-Za-z]{2}/.test(t) || /[.,;:…。]["'”’)」』]*$/.test(t) || /^([(\[<“"‘'—–\-•·▪■□○●※*→]|(그림|표|사진|도표)\s*\d)/.test(t)) return 0;
      if (v) return v;
      if (ocr || !a || !b || q.ls.length > 1 || t.length > 40 || /[?!]["'”’)」』]*$/.test(t) && q.gap < pitch * 1.15) return 0;
      const mid = Math.abs((l.x0 + l.x1) / 2 - (q.x0 + q.w / 2)) < q.w * .06;
      return l.x1 - l.x0 < q.w * .7 && (l.x0 - q.x0 < q.w * .2 || mid) && (stop(a.t) || a.big) && b.t.length > 40 && !b.big ? 1 : 0;
    };
    const hs = B.map(sub); hs.forEach((v, i) => { let a = i, z = i; while (hs[a - 1]) a--; while (hs[z + 1]) z++; if (v && (z - a < 2 || v === 2 && z - a < 4)) B[i].sub = 1; });      // 여럿이 잇따르면 목록이나 시다
    const out = [], m = v => Math.round(v * 1000);
    for (const q of P) sentences(q.t).forEach(([a, b], i) => {
      const box = {};
      for (const c of q.c.slice(a, b)) if (c) { const o = box[c[0]] ||= [c[1], c[2]]; o[0] = Math.min(o[0], c[1]); o[1] = Math.max(o[1], c[2]); }
      const s = {t: q.t.slice(a, b).replace(/\s+/g, ' ').trim(), r: Object.entries(box).map(([li, [x, z]]) => [m(x), m(L[li].y0), m(z - x), m(L[li].h)])};
      if (!s.t) return; if (!i) s.n = 1; if (q.k) s.k = q.k; if (q.big && q.t.length < 80) s.h = 1; else if (q.sub) s.h = 2; out.push(s);
    });
    const lb = L.filter(l => !l.k).at(-1), ls = out.filter(s => !s.k).at(-1); if (anySp && lb && ls) ls.e = lb.sp ? 1 : 0;
    return out;
  }

  /* ---------- 스캔본 글자 인식 ---------- */
  async recognize(p, auto) {                // auto: 듣다가 만난 그림 쪽. 글이 넉넉할 때만 글로 본다
    if (this.ocr.has(p)) return this.ocr.get(p);
    const job = this._ocr(p, auto).finally(() => this.ocr.delete(p)); this.ocr.set(p, job); return job;
  }
  async _ocr(p, auto) {
    const w = await ocrWorker(), pg = await this.pdf.getPage(p), v1 = pg.getViewport({scale: 1}), vp = pg.getViewport({scale: Math.min(4, 1700 / v1.width)});
    const cv = document.createElement('canvas'); cv.width = vp.width; cv.height = vp.height;
    const g = cv.getContext('2d', {willReadFrequently: true}); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height);
    await pg.render({canvasContext: g, viewport: vp}).promise; pg.cleanup();
    const {data} = await w.recognize(cv), ws = (data.lines || []).flatMap(l => l.words).filter(x => /[가-힣A-Za-z]/.test(x.text)), len = ws.reduce((s, x) => s + x.text.length, 0), sure = ws.reduce((s, x) => s + x.confidence * x.text.length, 0) / (len || 1), W = cv.width, H = cv.height, L = [];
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
    // 표지나 삽화를 글자로 잘못 읽은 것은 버리고 그림으로 보여 준다
    const no = !len || auto && len < 80 || sure < (p === 1 || len < 60 ? 78 : 55) ? 1 : 0, s = pic(no ? [] : await this.shape(p, L, true), no); this.sure = sure;
    await this.keep(p, s); await idb.set('text', `${this.id}:${p}`, {v: V, s: [...s], o: 1, pic: no}); this.share(Math.floor((p - 1) / 20)); return s;
  }
  share(n) {                             // 인식 결과를 다른 기기와 나눈다
    clearTimeout(this['t' + n]); this['t' + n] = setTimeout(async () => {
      const o = {}; for (let q = n * 20 + 1; q <= Math.min(this.n, n * 20 + 20); q++) { const c = await idb.get('text', `${this.id}:${q}`); if (c?.o) o[q] = c.pic ? {pic: 1} : c.s; }
      pushOcr(this.id, n, o);
    }, 8000);
  }
}

const pic = (s, on) => { if (on) s.pic = true; return s; };
const median = a => a.sort((x, y) => x - y)[a.length >> 1];
let ow;
function ocrWorker() {
  return ow ||= (async () => {
    if (!window.Tesseract) await new Promise((ok, no) => { const s = document.createElement('script'); s.src = url('tesseract.min.js'); s.onload = ok; s.onerror = () => no(Error('글자 인식 도구를 불러오지 못했어요')); document.head.append(s); });
    const {gz} = await (await fetch(url('kor.json'))).json();
    return Tesseract.createWorker([{code: 'kor', data: un64(gz)}], 1, {workerPath: url('tesseract.worker.js'), corePath: url('').replace(/\/$/, ''), cacheMethod: 'none'});
  })().catch(e => { ow = null; throw e; });
}
