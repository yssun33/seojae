import {get, list, put, remove, on, idb, fileBlob, local, device, flush, pull} from './store.js';
import {openPdf, decodeTxt, splitTxt, Text, CH, seam, V as TV} from './text.js';
import * as voice from './voice.js';
import * as ai from './ai.js';
import {speakable} from './say.js';
import {$, $$, esc, today, toast, sheet, closeSheet, copy, readerLayer} from './ui.js';

const root = $('#reader'), SEG = 8, HL = ['노랑', '분홍', '하늘', '연두'];
const DEF = {mode: 'page', flow: 'flip', size: 19, lh: 1.9, font: 'batang', bg: 'white', spread: true, rate: 1, skip: {n: 1, h: 1, f: 1, r: 1, e: 1}};
const mouse = matchMedia('(hover:hover) and (pointer:fine)');       // PC
let O = null;                                            // 지금 펼친 책
let S = {...DEF, ...local.get('read', {})}; S.skip = {...DEF.skip, ...S.skip};
const saveS = () => local.set('read', S);
export const isReading = () => !!O;

export async function openReader(id, cb = {}) {
  if (O) await close();
  const book = get('book:' + id), pos = get('pos:' + id);
  const me = O = {id, book, cb, p: cb.p || pos?.p || 1, s: cb.s ?? pos?.s ?? 0, zoom: 1, playing: false, mode: book.type === 'txt' ? 'text' : local.get('mode:' + id, S.mode), last: Date.now(), n: book.pages, toc: null};
  document.body.classList.add('reading'); readerLayer(close); root.hidden = false; root.className = 'bg-' + S.bg;
  root.innerHTML = `<header class="rb"><button data-a="close">닫기</button><span class="rt">${esc(book.title)}</span><button data-a="mark" aria-label="책갈피"><svg viewBox="0 0 24 24"><path d="M6 3h12v18l-6-5-6 5z"/></svg></button></header>
<div id="view" tabindex="0"></div><button class="side" data-turn="-1" aria-label="이전 쪽"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg></button><button class="side r" data-turn="1" aria-label="다음 쪽"><svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg></button><div id="note"></div><div id="pen" role="group" aria-label="형광펜" hidden></div>
<footer class="rf"><div class="pr"><input type="range" id="sl" min="1" max="${book.pages}" value="${me.p}" aria-label="쪽 이동"><output id="pn"></output></div>
<div class="tools">${book.type === 'pdf' ? '<button data-a="mode"></button>' : ''}<button data-a="toc">목차</button><button data-a="hear" class="p">듣기</button><button data-a="look">보기 설정</button><button data-a="review">느낀점</button></div>
<div class="player"><div class="row"><button data-a="prev">이전 문장</button><button data-a="play" class="p">멈춤</button><button data-a="next">다음 문장</button></div><div class="row"><button data-a="rate"></button><button data-a="timer">타이머</button><button data-a="voice">목소리</button><button data-a="look">보기 설정</button><button data-a="stop">듣기 끝</button></div></div></footer>
`;
  $('#view').innerHTML = '<p class="boot">책을 펼치는 중…</p>';
  try {
    const buf = await (await fileBlob(id)).arrayBuffer(); if (O !== me) return;
    if (book.type === 'pdf') me.pdf = await openPdf(buf); else me.txt = splitTxt(decodeTxt(buf));
    if (O !== me) { me.pdf?.destroy(); return; }
    me.n = me.pdf ? me.pdf.numPages : me.txt.length; me.text = new Text(book, me.pdf, me.txt); me.p = Math.min(me.p, me.n);
  } catch (e) { $('#view').innerHTML = `<p class="boot">${esc(e.message)}</p>`; return; }
  await draw().catch(e => { if (O === me) throw e; }); if (O !== me) return;
  wake(); outline(); if (!local.get('hint2')) { toast(mouse.matches ? '문장을 누르면 형광펜, 오른쪽 버튼으로 누르면 메모와 복사예요.' : '문장을 누르면 형광펜이 칠해져요. 빈 곳을 누르면 메뉴가 숨어요.'); local.set('hint2', 1); }
  if (cb.hear) play();
}
export async function close() {
  const o = O; if (!o) return; stopPlay(); ai.prepare([], 0); tick(); savePos(true); O = null; readerLayer(null);
  root.hidden = true; root.innerHTML = ''; document.body.classList.remove('reading'); lock?.release().catch(() => {}); lock = null;
  o.pdf?.destroy(); o.cb.onclose?.();
}

/* ---------- 화면 켜 두기, 읽은 시간 ---------- */
let lock = null;
async function wake() { try { if (O && !document.hidden && (!lock || lock.released)) lock = await navigator.wakeLock?.request('screen'); if (!O && lock) { lock.release(); lock = null; } } catch {} }
document.addEventListener('visibilitychange', () => { if (document.hidden) { tick(); savePos(true); } else { if (O) O.last = Date.now(); wake(); pull(); } });
let active = Date.now(), mark = Date.now();
for (const ev of ['pointerdown', 'keydown', 'wheel', 'touchmove']) addEventListener(ev, () => { active = Date.now(); }, {passive: true, capture: true});
function tick() {
  if (!O) return; const now = Date.now(), dt = Math.min(60, (now - O.last) / 1000); O.last = now;
  if (dt < 1 || !(O.playing || now - active < 180000)) return;
  const k = `day:${today()}:${device}`, sec = {...get(k)?.sec}; sec[O.id] = Math.round(((sec[O.id] || 0) + dt) * 10) / 10; put(k, {sec});
}
setInterval(() => { if (O && !document.hidden) tick(); }, 30000);

/* ---------- 위치 ---------- */
let pt;
function savePos(now) {
  clearTimeout(pt); const o = O; if (!o?.text) return;
  const go = () => { const c = get('pos:' + o.id); if (c?.p !== o.p || c?.s !== o.s) { o.mine = true; put('pos:' + o.id, {p: o.p, s: o.s}); } };
  now ? go() : pt = setTimeout(go, 1500);
}
function moved() {
  if (!O) return; $('#sl').value = O.p; $('#pn').textContent = `${O.p} / ${O.n}쪽 · ${Math.round(O.p / O.n * 100)}%`;
  $('[data-a=mark]').setAttribute('aria-pressed', !!get(`mark:${O.id}:${O.p}`)); savePos();
  if (O.p === O.n && O.book.st !== 'done' && !O.endHint) { O.endHint = true; toast('마지막 쪽이에요', '다 읽었어요', finish); }
}
async function finish() { const o = O; if (!o) return; o.cb.onclose = null; await close(); o.cb.onfinish?.(); }
on('remote', ks => {
  if (!O) return; const r = ks.includes('pos:' + O.id) && get('pos:' + O.id);
  if (r && r.p !== O.p && !O.playing) toast(`다른 기기에서 ${r.p}쪽까지 읽었어요`, '이동', () => go(r.p, r.s));
  if (ks.some(k => k.startsWith('hl:' + O.id))) paint();
});

/* ---------- 그리기 ---------- */
const spread = () => S.spread && innerWidth > innerHeight && innerWidth >= 900;
let gen = 0, io;
async function draw() {
  const o = O; if (!o?.text) return; const g = ++gen; io?.disconnect(); io = null; penOff();
  root.className = `bg-${S.bg} m-${o.mode} f-${S.flow} ${o.bars === false ? 'nobar' : ''} ${o.listen ? 'listen' : ''}`;
  if ($('[data-a=mode]')) $('[data-a=mode]').textContent = o.mode === 'page' ? '글자로 보기' : '원본 보기';
  $('[data-a=rate]').textContent = S.rate + '배'; $('#note').innerHTML = '';
  o.mode === 'page' ? await drawPage(g) : await drawText(g); if (g === gen) moved();
}
const live = (o, g) => O === o && g === gen;

async function canvas(p, w, box, g) {
  const o = O, pg = await o.pdf.getPage(p); if (!live(o, g)) return;
  const v = pg.getViewport({scale: 1}), dpr = Math.min(devicePixelRatio || 1, 2.5), k = Math.min(w / v.width * dpr, Math.sqrt(12e6 / (v.width * v.height))), vp = pg.getViewport({scale: k}), c = document.createElement('canvas');
  c.width = vp.width; c.height = vp.height; const t = pg.render({canvasContext: c.getContext('2d', {alpha: false}), viewport: vp});
  await t.promise; if (!live(o, g)) return; $('canvas', box)?.remove(); box.prepend(c); c.setAttribute('aria-label', p + '쪽');
}
const dims = async p => { const v = (await O.pdf.getPage(p)).getViewport({scale: 1}); return v.width / v.height; };
async function drawPage(g) {
  const o = O, V = $('#view'), W = V.clientWidth, H = V.clientHeight, two = spread() && o.n > 1;
  if (S.flow === 'flip') {
    let ps = [o.p]; if (two && o.p > 1) { const a = o.p - o.p % 2; ps = [a, a + 1].filter(p => p <= o.n); }
    const rs = await Promise.all(ps.map(dims)); if (!live(o, g)) return;
    const h = Math.min(H, (W - 8) / (two ? 2 : 1) / Math.max(...rs)) * o.zoom;
    const d = document.createElement('div'); d.className = 'pages'; d.innerHTML = ps.map((p, i) => `<div class="pp" data-p="${p}" style="width:${h * rs[i]}px;height:${h}px"><div class="ov"></div></div>`).join('');
    o.ps = ps; await Promise.all($$('.pp', d).map((b, i) => canvas(ps[i], h * rs[i], b, g))); if (!live(o, g)) return;
    V.replaceChildren(d); if (o.zoom > 1) V.scrollTo((V.scrollWidth - W) / 2, 0); paint();
    [ps.at(-1) + 1].filter(p => p <= o.n).forEach(p => o.pdf.getPage(p).catch(() => {}));
  } else {
    const r = await dims(o.p); if (!live(o, g)) return; const w = Math.min(W - 16, 900) * o.zoom; o.ps = null;
    V.innerHTML = `<div class="roll">${Array.from({length: o.n}, (_, i) => `<div class="pp" data-p="${i + 1}" style="width:${w}px;height:${w / r}px"><div class="ov"></div></div>`).join('')}</div>`;
    const q = $(`.pp[data-p="${o.p}"]`); V.scrollTop = q.offsetTop - 8; if (o.zoom > 1) V.scrollLeft = (V.scrollWidth - W) / 2;
    io = new IntersectionObserver(es => es.forEach(async e => {
      const b = e.target, p = +b.dataset.p; if (!live(o, g)) return;
      if (e.isIntersecting) { if (b.dataset.on) return; b.dataset.on = 1; const k = await dims(p); if (!live(o, g)) return; b.style.height = w / k + 'px'; await canvas(p, w, b, g).catch(() => {}); if (!b.dataset.on) $('canvas', b)?.remove(); else paint(b); }
      else if (b.dataset.on) { delete b.dataset.on; $('canvas', b)?.remove(); $('.ov', b).innerHTML = ''; }
    }), {root: V, rootMargin: '120% 0px'}); $$('.pp', V).forEach(b => io.observe(b));
  }
}
async function paint(only) {                             // 형광펜과 읽는 문장 표시
  const o = O; if (!o?.text) return;
  if (o.mode === 'text') {
    $$('#view .s').forEach(e => { const h = get(`hl:${o.id}:${e.dataset.p}:${e.dataset.s}`), c = `s${h ? ' c' + (+h.c || 0) : ''}${h?.memo ? ' memo' : ''}${o.now && o.now.p == e.dataset.p && e.dataset.s >= o.now.s && e.dataset.s <= o.now.e || o.now?.j && o.now.j.p == e.dataset.p && o.now.j.s == e.dataset.s ? ' now' : ''}`; if (e.className !== c) e.className = c; }); return;
  }
  for (const b of only ? [only] : $$('#view .pp')) {
    const p = +b.dataset.p, hs = list(`hl:${o.id}:${p}:`), now = o.now?.p === p ? [o.now.s, o.now.e + 1] : o.now?.j?.p === p ? [o.now.j.s, o.now.j.s + 1] : null; if (!hs.length && !now && !$('.ov', b).firstChild) continue;
    const t = hs.length || now ? await o.text.page(p) : [], bx = (s, c) => (s?.r || []).map(r => `<i class="${c}" style="left:${r[0] / 10}%;top:${r[1] / 10}%;width:${r[2] / 10}%;height:${r[3] / 10}%"></i>`).join('');
    if (O === o) $('.ov', b).innerHTML = hs.map(h => bx(t?.[h.s], 'c' + (+h.c || 0) + (h.memo ? ' memo' : ''))).join('') + (now ? t.slice(...now).map(s => bx(s, 'now')).join('') : '');
  }
}
async function figures(g) {                              // 그림뿐인 쪽은 그림 그대로
  const V = $('#view'); for (const f of $$('.fig', V)) { await canvas(+f.dataset.p, f.clientWidth || 300, f, g).catch(() => {}); if (g !== gen) return; }
}
async function drawText(g) {
  const o = O, V = $('#view'), a = Math.floor((o.p - 1) / SEG) * SEG + 1, z = Math.min(o.n, a + SEG - 1); o.seg = [a, z];
  const ps = []; for (let p = a; p <= z; p++) { ps.push(await o.text.page(p)); if (!live(o, g)) return; }
  const rs = {}; for (const [i, s] of ps.entries()) if (s?.pic) { rs[a + i] = await dims(a + i).catch(() => .7); if (!live(o, g)) return; }
  let open = '', tail = '', te, fn = []; const shutP = () => { const h = (open ? `</${open}>` : '') + fn.map(f => `<p class="fn">${f}</p>`).join(''); open = ''; fn = []; return h; };
  const html = ps.map((ss, i) => {
    const p = a + i; if (!ss) return shutP() + `<div class="scan" data-p="${p}"><p>${p}쪽은 사진으로 된 쪽이에요.</p><button data-ocr="${p}">글자 읽어 내기</button></div>`;
    if (ss.pic) return shutP() + `<figure class="scan fig" data-p="${p}" style="aspect-ratio:${rs[p]}"></figure>`;
    let h = '', first = true; const pm = `<a class="pm" data-p="${p}"></a>`;
    ss.forEach((s, j) => {
      if (s.k === 'h' || s.k === 'n') return; const span = `<span class="s" data-p="${p}" data-s="${j}">${esc(s.t)}</span>`;
      if (s.k === 'f') { if (s.n || !fn.length) fn.push(''); fn[fn.length - 1] += span + ' '; return; }      // 각주는 문단이 끝난 뒤에 모아 보여 준다
      const T = s.h === 2 ? 'h4' : s.h ? 'h3' : 'p', on = open === 'p' && T === 'p' && (first ? !/[.!?…。]["'”’)」』]*$/.test(tail) : !s.n);
      if (first) h += on ? seam(tail, s.t, te) + pm : '';
      if (!on) { h += shutP() + (first ? pm : '') + `<${T}>`; open = T; } else if (!first) h += ' ';
      first = false; tail = s.t; te = s.e; h += span;
    });
    return first ? pm + h : h;
  }).join('') + shutP();
  if (S.flow === 'flip') {
    const W = V.clientWidth, two = spread(), pad = Math.max(22, Math.min(W * .07, 90)), cw = two ? Math.min((W - pad * 4) / 2, 660) : Math.min(W - pad * 2, 720), gap = (two ? W / 2 : W) - cw, side = gap / 2;
    o.step = W; V.innerHTML = `<div class="cols" style="column-width:${cw}px;column-gap:${gap}px;padding:0 ${side}px;--fs:${S.size}px;--lh:${S.lh}" data-font="${S.font}">${html}</div>`;
    await document.fonts.ready; if (!live(o, g)) return;
    const end = document.createElement('i'); end.style.cssText = `position:absolute;top:0;width:1px;height:1px;left:${Math.ceil((V.scrollWidth - 2) / W) * W - 1}px`; V.append(end);      // 마지막 화면의 오른쪽 여백까지 넘길 수 있게
    paint(); toSentence(o.p, o.s); figures(g);
  } else {
    V.innerHTML = `<div class="flow" style="--fs:${S.size}px;--lh:${S.lh}" data-font="${S.font}">${a > 1 ? '<button class="seg" data-seg="-1">앞쪽 이어 보기</button>' : ''}${html}${z < o.n ? '<button class="seg" data-seg="1">다음 쪽 이어 읽기</button>' : ''}</div>`;
    await document.fonts.ready; if (!live(o, g)) return; paint(); toSentence(o.p, o.s); figures(g);
  }
}
const spanOf = (p, s) => { const q = $$(`#view .s[data-p="${p}"]`); return q.find(e => +e.dataset.s >= s) || q.at(-1) || $(`#view .scan[data-p="${p}"]`) || $(`#view .pm[data-p="${p}"]`); };
function toSentence(p, s, soft) {
  const V = $('#view'), e = spanOf(p, s); if (!e) return; const r = e.getClientRects()[0] || e.getBoundingClientRect(), v = V.getBoundingClientRect();
  O.busy = Date.now();
  if (S.flow === 'flip') V.scrollLeft = Math.floor((r.left - v.left + V.scrollLeft + 2) / O.step) * O.step;
  else if (!soft || r.top < v.top + 40 || r.bottom > v.bottom - v.height * .25) V.scrollTo({top: r.top - v.top + V.scrollTop - (soft ? v.height * .3 : 24), behavior: soft ? 'smooth' : 'auto'});
}
function whereText() {                                   // 화면 맨 앞에 보이는 문장
  const v = $('#view').getBoundingClientRect();
  for (const e of $$('#view .s,#view .scan')) for (const r of e.getClientRects()) if (S.flow === 'flip' ? r.left >= v.left - 2 && r.left < v.right : r.bottom > v.top + 6) return {p: +e.dataset.p, s: +(e.dataset.s || 0)};
}
let sct, sat = 0;
root.addEventListener('scroll', () => { sat = Date.now(); if (!O?.text || S.flow !== 'scroll' || Date.now() - (O.busy || 0) < 300) return; clearTimeout(sct); sct = setTimeout(() => {
  if (!O || S.flow !== 'scroll') return; const V = $('#view');
  if (O.mode === 'text') { const w = whereText(); if (w) { O.p = w.p; O.s = w.s; moved(); } }
  else { const y = V.scrollTop + V.clientHeight * .4, b = $$('.pp', V).findLast(e => e.offsetTop <= y); if (b && +b.dataset.p !== O.p) { O.p = +b.dataset.p; O.s = 0; moved(); } }
}, 120); }, true);

/* ---------- 넘기기 ---------- */
export async function go(p, s = 0) { if (!O?.text) return; O.p = Math.max(1, Math.min(O.n, p)); O.s = s; await draw(); }
async function turn(d) {
  const o = O, V = $('#view'); if (!o?.text) return; penOff();
  if (S.flow === 'scroll') { V.scrollBy({top: d * V.clientHeight * .85, behavior: 'smooth'}); return; }
  if (o.mode === 'page') { const t = d > 0 ? (o.ps?.at(-1) || o.p) + 1 : (o.ps?.[0] || o.p) - 1; if (t > o.n) return o.book.st === 'done' ? toast('마지막 쪽이에요') : toast('마지막 쪽이에요', '다 읽었어요', finish); if (t < 1) return toast('첫 쪽이에요'); await go(t); slide(d); return; }
  const x = V.scrollLeft + d * o.step;
  if (x < -2) { if (o.seg[0] === 1) return toast('첫 쪽이에요'); o.p = o.seg[0] - 1; o.s = 1e6; await draw(); }
  else if (x > V.scrollWidth - o.step * .5) { if (o.seg[1] === o.n) return o.book.st === 'done' ? toast('마지막 쪽이에요') : toast('마지막 쪽이에요', '다 읽었어요', finish); await go(o.seg[1] + 1); }
  else V.scrollLeft = x;
  const w = whereText(); if (w) { o.p = w.p; o.s = w.s; } moved(); slide(d);
}
const slide = d => { if (!matchMedia('(prefers-reduced-motion:reduce)').matches) $('#view').firstElementChild?.animate([{transform: `translateX(${d * 28}px)`, opacity: .5}, {transform: 'none', opacity: 1}], {duration: 170, easing: 'ease-out'}); };

/* ---------- 손짓: 가장자리 누르기 = 넘기기, 가운데 = 메뉴, 길게 = 문장 ---------- */
async function hit(x, y) {
  const e = document.elementsFromPoint(x, y), at = v => document.elementsFromPoint(x, v).find(q => q.classList?.contains('s'));
  let sp = at(y); if (!sp && O.mode === 'text') { const g = S.size * S.lh / 2, a = at(y - g), b = at(y + g); if (a && b) sp = a; }     // 줄과 줄 사이
  if (sp) return {p: +sp.dataset.p, s: +sp.dataset.s};
  const fig = e.find(q => q.classList?.contains('fig')); if (fig) return {p: +fig.dataset.p, scan: true};
  const b = e.find(q => q.classList?.contains('pp')); if (!b) return;
  const r = b.getBoundingClientRect(), u = (x - r.x) / r.width * 1000, v = (y - r.y) / r.height * 1000, p = +b.dataset.p, t = await O.text.page(p);
  if (!t || t.pic) return {p, scan: true};
  const near = m => t.findIndex(q => q.r.some(k => u >= k[0] - 4 && u <= k[0] + k[2] + 4 && v >= k[1] - m && v <= k[1] + k[3] + m)); let s = near(3); if (s < 0) s = near(9); return s < 0 ? undefined : {p, s};
}
async function tap(x, y) {                               // 문장 = 형광펜, 빈 곳 = 메뉴 숨기기·보이기
  const o = O, h = await hit(x, y); if (O !== o) return;
  if (h && !h.scan) return pen(h, y); if (penOff()) return;
  o.bars = o.bars === false; root.classList.toggle('nobar', !o.bars);
}
let dn = null, held = false, right = false, keys = false;
root.addEventListener('pointerdown', e => {
  keys = false; right = e.button === 2; if (e.button) { dn = null; return; }
  if (!e.target.closest('#view') || e.target.closest('button') || !e.isPrimary) { dn = null; return; }
  held = false; dn = {mv: S.flow === 'scroll' && Date.now() - sat < 120, x: e.clientX, y: e.clientY, t: setTimeout(async () => { const d = dn; if (!d) return; held = true; const h = await hit(d.x, d.y); if (h?.scan) askOcr(h.p); else if (h) sentence(h); }, 480)};
});
root.addEventListener('pointermove', e => { if (dn && Math.hypot(e.clientX - dn.x, e.clientY - dn.y) > 10) clearTimeout(dn.t); });
root.addEventListener('pointercancel', () => { if (dn) clearTimeout(dn.t); dn = null; });
root.addEventListener('pointerup', e => {
  if (!dn) return; clearTimeout(dn.t); const d = dn; dn = null; if (held) return;
  const dx = e.clientX - d.x, dy = e.clientY - d.y, vz = (visualViewport?.scale || 1) > 1.05;
  if (d.mv) return;                                       // 움직이던 화면을 멈춘 것
  if (Math.hypot(dx, dy) < 10) { const w = innerWidth; if (S.flow === 'flip' && O.zoom === 1 && !vz && e.clientX < w * .1) turn(-1); else if (S.flow === 'flip' && O.zoom === 1 && !vz && e.clientX > w * .9) turn(1); else tap(d.x, d.y); }
});
let ts = null;                                           // 밀어 넘기기: 터치에서는 pointercancel이 먼저 올 수 있어 따로 본다
root.addEventListener('touchstart', e => { ts = e.touches.length === 1 && e.target.closest('#view') ? {x: e.touches[0].clientX, y: e.touches[0].clientY} : null; }, {passive: true});
root.addEventListener('touchend', e => { if (!ts || held || S.flow !== 'flip' || O?.zoom > 1 || (visualViewport?.scale || 1) > 1.05) return; const t = e.changedTouches[0], dx = t.clientX - ts.x, dy = t.clientY - ts.y; ts = null; if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.4) turn(dx < 0 ? 1 : -1); }, {passive: true});
root.addEventListener('contextmenu', async e => {
  if (!e.target.closest('#view')) return; e.preventDefault(); if (!right || !O?.text) return; right = false;      // 마우스 오른쪽 버튼 = 문장 메뉴
  const o = O, h = await hit(e.clientX, e.clientY); if (O !== o || !h) return; penOff(); h.scan ? askOcr(h.p) : sentence(h);
});
let wt = 0; root.addEventListener('wheel', e => { if (!e.target.closest('#view') || S.flow !== 'flip' || O?.zoom > 1 || e.ctrlKey || Date.now() - wt < 350) return; const d = Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX; if (Math.abs(d) > 12) { wt = Date.now(); turn(d > 0 ? 1 : -1); } }, {passive: true});
addEventListener('keydown', e => {
  keys = true; if (!O?.text && e.key !== 'Escape') return;
  if (!O || $('#sheet').open || e.target.matches('input,textarea') || e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return;
  const V = $('#view'), roll = S.flow === 'scroll' || O.zoom > 1, ud = d => { e.preventDefault(); roll ? V.scrollBy({top: d * 90}) : turn(d); };
  const f = {ArrowRight: () => turn(1), PageDown: () => turn(1), ArrowLeft: () => turn(-1), PageUp: () => turn(-1), ArrowDown: () => ud(1), ArrowUp: () => ud(-1), '+': () => bigger(1), '=': () => bigger(1), '-': () => bigger(-1), Escape: () => penOff() || close(), ' ': () => e.target.closest?.('button') ? null : (e.preventDefault(), e.repeat || act.play())}[e.key]
    || {KeyB: () => act.mark(), KeyT: () => O.pdf && act.mode(), KeyF: full}[e.code]; f?.();      // 한글 자판에서도 되도록 자리(code)로 본다
});
const Z = [1, 1.3, 1.6, 2, 2.5]; let bt;
function bigger(d) {
  if (O.mode === 'text') { S.size = Math.max(14, Math.min(34, S.size + d)); saveS(); } else O.zoom = Z[Math.max(0, Math.min(Z.length - 1, Z.indexOf(O.zoom) + d))];
  clearTimeout(bt); bt = setTimeout(draw, 120);
}
function full() { document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.().catch(() => {}); }
let rz, rw = 0; addEventListener('resize', () => { if (!O || document.activeElement?.matches('input,textarea') || (visualViewport?.scale || 1) > 1.05) return; clearTimeout(rz); rz = setTimeout(draw, 250); });

/* ---------- 형광펜: 누르면 바로 칠하고, 색과 메모는 작은 막대에서 고친다 ---------- */
function penOff() { const b = $('#pen'); if (!b || b.hidden) return false; b.hidden = true; return true; }
async function pen({p, s}, y) {
  const o = O, t = (await o.text.page(p))?.[s]; if (!t || O !== o) return; const k = `hl:${o.id}:${p}:${s}`, b = $('#pen');
  if (!get(k)) { put(k, {id: o.id, p, s, t: t.t, c: S.pen ?? 0, memo: ''}); navigator.vibrate?.(8); }
  const c = get(k).c; b.innerHTML = `<div class="pens">${HL.map((n, i) => `<button class="c${i}" data-c="${i}" aria-label="${n}" aria-pressed="${c === i}"></button>`).join('')}</div><button data-x="off">지우기</button><button data-x="memo">메모</button><button data-x="hear">듣기</button>`;
  b.className = y > innerHeight * .55 ? 'up' : ''; b.hidden = false; paint();
  b.onclick = async e => {
    const q = e.target.closest('button'); if (!q || O !== o) return; const x = q.dataset.x;
    if (q.dataset.c) { S.pen = +q.dataset.c; saveS(); if (get(k)) await put(k, {c: S.pen}); $$('[data-c]', b).forEach(e => e.setAttribute('aria-pressed', e === q)); return paint(); }
    if (x === 'hear') voice.unlock(); penOff();
    if (x === 'off') { await remove(k); paint(); } else if (x === 'memo') sentence({p, s}); else play(p, s);
  };
}

/* ---------- 문장 메뉴 ---------- */
async function sentence({p, s}) {
  const o = O, t = (await o.text.page(p))?.[s]; if (!t) return; navigator.vibrate?.(12);
  const k = `hl:${o.id}:${p}:${s}`, h = get(k);
  const d = sheet(`<blockquote>${esc(t.t)}</blockquote><div class="pens" role="group" aria-label="형광펜 색">${HL.map((n, i) => `<button class="c${i}" data-c="${i}" aria-label="${n}" aria-pressed="${h?.c === i}"></button>`).join('')}${h ? '<button class="b" id="hx">밑줄 지우기</button>' : ''}</div>
<label>메모<textarea id="hm" rows="3">${esc(h?.memo || '')}</textarea></label><div class="row"><button class="b" id="hr">여기부터 듣기</button><button class="b" id="hc">문장 복사</button><button class="b p" id="hs">저장</button></div>`, {onclose: () => {      // 저장을 누르지 않고 닫아도 메모는 남긴다
    const m = memo.value.trim(); if (!done && m !== (h?.memo || '')) put(k, {id: o.id, p, s, t: t.t, c: h?.c ?? S.pen ?? 0, memo: m}).then(() => paint());
  }}), memo = $('#hm', d); let done = false;
  const set = async c => { done = true; await put(k, {id: o.id, p, s, t: t.t, c, memo: $('#hm', d).value.trim()}); closeSheet(); paint(); };
  $$('[data-c]', d).forEach(e => e.onclick = () => set(+e.dataset.c)); $('#hs', d).onclick = () => $('#hm', d).value.trim() || h ? set(h?.c ?? S.pen ?? 0) : closeSheet();
  if (h) $('#hx', d).onclick = async () => { done = true; await remove(k); closeSheet(); paint(); };
  $('#hc', d).onclick = () => { closeSheet(); copy(t.t); }; $('#hr', d).onclick = () => { voice.unlock(); closeSheet(); play(p, s); };
}

/* ---------- 스캔본 ---------- */
let ocrOff = false;
async function readScan(p, auto) {
  const o = O, note = $('#note'); if (note) note.innerHTML = `<p>${p}쪽의 글자를 읽어 내는 중이에요…</p>`;
  try { const s = await o.text.recognize(p, auto); if (O === o) $('#note').innerHTML = ''; return s; }
  catch (e) { console.error(e); if (O === o) { $('#note').innerHTML = ''; toast('글자를 읽어 내지 못했어요. 다시 시도해 주세요.'); } return null; }
}
async function askOcr(p) {
  const one = (await O.text.page(p))?.pic; if (!O) return;
  const d = sheet(`<h2>사진으로 된 쪽이에요</h2><p>글자를 읽어 내면 소리로 듣고 밑줄도 그을 수 있어요. 한 쪽에 몇 초에서 수십 초가 걸리고, 틀리게 읽는 글자가 있을 수 있어요. 책은 밖으로 나가지 않고 이 기기에서 처리합니다.</p><div class="row"><button class="b ${one ? 'p' : ''}" id="o1">이 쪽만</button>${one ? '' : '<button class="b p" id="oa">여기부터 끝까지</button>'}</div>`);
  $('#o1', d).onclick = async () => { closeSheet(); const t = await readScan(p); if (t) { toast(t.pic ? '이 쪽에서는 읽을 만한 글자를 찾지 못했어요' : '다 읽어 냈어요'); if (O?.mode === 'text') draw(); } }; if (!one) $('#oa', d).onclick = () => { closeSheet(); ocrAll(p); };
}
async function ocrAll(from) {
  const o = O; ocrOff = false; let shown = false;
  for (let p = from; p <= o.n; p++) {
    if (O !== o || ocrOff) break; if (await o.text.page(p)) continue;
    $('#note').innerHTML = `<p>글자 읽어 내는 중 ${p} / ${o.n}쪽</p><button data-a="ocrstop">그만하기</button>`;
    try { await o.text.recognize(p); } catch { toast('글자를 읽어 내지 못했어요'); break; }
    if (O === o && o.mode === 'text' && p >= o.seg[0] && p <= o.seg[1]) { const w = whereText(); if (w && !o.playing) { o.p = w.p; o.s = w.s; } await draw(); }
  }
  if (O === o) { $('#note').innerHTML = ''; if (!ocrOff) toast('글자를 모두 읽어 냈어요'); }
}

/* ---------- 듣기 ---------- */
const skip = s => s.k && S.skip[s.k];
async function play(p = O.p, s = null) {
  const o = O; if (!o?.text) return; if (!voice.canSpeak) return toast('이 앱에서는 소리로 읽을 수 없어요. 크롬이나 사파리에서 열어 주세요.');
  if (s === null) { if (o.mode === 'text') { const w = whereText(); if (w) { p = w.p; s = w.s; } } s ??= p === o.p ? o.s : 0; if (s > 1e5) s = 0; }
  o.listen = true; o.playing = true; root.classList.add('listen'); label(); wake(); o.last = Date.now(); speak(p, s, o.tok = {});
}
async function speak(p, s, tok, on) {                 // on: 앞 문장에서 이어진 것
  const o = O, alive = () => O === o && o.tok === tok && o.playing;
  let t, wait = 0;
  for (;;) {
    if (!alive()) return; if (p > o.n) { stopPlay(); toast('끝까지 다 들었어요', '다 읽었어요', finish); return; }
    t = await o.text.page(p); if (!t) { t = await readScan(p); if (!alive()) return; if (!t) return pause(); if (o.mode === 'text') draw(); }
    if (t.raw) { t = await readScan(p, true) || []; if (!alive()) return; if (t.length && o.mode === 'text') await draw(); }      // 글자 책 속의 스캔 쪽
    while (s < t.length && skip(t[s])) s++;
    if (s < t.length) break; p++; s = 0;
  }
  if (o.timer?.kind === 'ch' && on && o.now) {
    let ch = t[s].h && CH.test(t[s].t); for (let q = o.now.p + 1; q <= p; q++) ch ||= isChapter(q);
    if (ch) return sleepNow();
  }
  if (o.timer?.at && Date.now() > o.timer.at) return sleepNow();
  // 쪽 끝에서 끊긴 문장은 다음 쪽 첫 문장과 이어 읽는다
  const {text, np, ns, j} = await unit(o, p, s, t);
  if (!alive()) return;
  if (p < o.n) o.text.page(p + 1).then(u => { if ((!u || u.raw) && alive()) o.text.recognize(p + 1, !!u).catch(() => {}); }).catch(() => {});
  ahead(o, np, ns, alive);
  o.now = {p, s, e: s, j}; o.turn = null; o.s = s; o.next = [np, ns]; await follow(p, s); if (!alive()) return;
  voice.say(heard(text), {voice: chosen(o), rate: S.rate, gap: t[s].h ? 250 : 0, at: f => { if (alive()) chase(o, f); }, lose: () => { if (O === o) { label(); toast('이 기기에서 AI 목소리를 만들지 못해 기기 목소리로 읽을게요'); } }, busy: b => { if (alive()) $$('[data-a=play]').forEach(e => e.textContent = b ? '준비 중' : '멈춤'); if (b && ai.slow && !o.slow) { o.slow = true; toast('이 기기에서는 AI 목소리를 만드는 데 시간이 걸려 중간에 쉴 수 있어요'); } }}, () => { if (alive()) { o.fails = 0; speak(np, ns, tok, true); } }, err => {
    if (!alive()) return; pause(); toast(err === 'not-allowed' ? '‘이어 듣기’를 한 번 더 눌러 주세요' : '소리를 내지 못했어요. 한국어 음성이 설치돼 있는지 확인해 주세요.');
  });
}
const chosen = o => { const a = local.get('voice:' + o.id), b = local.get('voice'); return a?.startsWith('ai:') && !ai.ready ? null : a || b; };
const heard = t => speakable(t, {foreign: !!S.skip.e});
async function unit(o, p, s, t) {                        // 한 번에 읽을 만큼과 그다음 자리
  let text = t[s].t, np = p, ns = s + 1, j = null; const rest = t.slice(s + 1).every(skip);
  if (rest && p < o.n && !t[s].k && !t[s].h && !/[.!?…。]["'”’)」』]*$/.test(text)) { const u = await o.text.page(p + 1), i = u?.findIndex(q => !skip(q)); if (u && i >= 0 && !u[i].h) { const T = u[i].t; j = {p: p + 1, s: i, a: text.length, b: T.length}; text += seam(text, T, t[s].e) + T; np = p + 1; ns = i + 1; } }
  if (rest && np === p) { np = p + 1; ns = 0; }
  return {text, np, ns, j};
}
async function ahead(o, p, s, alive) {                   // AI 목소리는 다음 문장들을 미리 만들어 둔다
  const v = chosen(o); if (!voice.isAi(v)) return; const out = [];
  try { while (out.length < 4 && p <= o.n) { const t = await o.text.page(p); if (!alive() || !t || t.raw) break; while (s < t.length && skip(t[s])) s++; if (s >= t.length) { p++; s = 0; continue; } const u = await unit(o, p, s, t); out.push(heard(u.text)); p = u.np; s = u.ns; } } catch {}
  if (alive()) voice.prepare(out, v);
}
// 두 화면에 걸친 문장은 읽는 자리를 따라 문장 중간에서도 넘긴다
function chase(o, f) {
  const {p, s, j} = o.now || {}, V = $('#view'); if (!p || $('#sheet').open) return;
  const cut = j ? j.a / (j.a + j.b) : 1, two = j && f >= cut, q = two ? j : {p, s}, x = two ? (f - cut) / (1 - cut) : f / cut;
  if (o.mode === 'page' && S.flow === 'flip' || o.mode === 'text' && two && (j.p < o.seg[0] || j.p > o.seg[1])) {      // 다음 쪽이 아직 화면에 없다
    const has = o.mode === 'page' ? o.ps?.includes(q.p) : false; if (two && !has && o.turn !== q.p) { o.turn = q.p; o.p = q.p; o.s = q.s; draw(); } return;
  }
  if (o.mode === 'page') { if (two && o.turn !== q.p) { o.turn = q.p; $(`.pp[data-p="${q.p}"]`)?.scrollIntoView({block: 'start', behavior: 'smooth'}); } return; }
  const e = $(`#view .s[data-p="${q.p}"][data-s="${q.s}"]`), rs = e && [...e.getClientRects()].filter(r => r.width > 1); if (!rs?.length) return;
  let left = x * rs.reduce((n, r) => n + r.width, 0), r = rs.at(-1); for (const k of rs) { if (left < k.width) { r = k; break; } left -= k.width; }
  const v = V.getBoundingClientRect();
  if (S.flow === 'flip') {
    const at = Math.floor((r.left - v.left + V.scrollLeft + 2) / o.step), k = Math.round(V.scrollLeft / o.step), was = o.turn ?? k; o.turn = at;
    if (at !== was && at === k + 1) { V.scrollLeft = at * o.step; if (two) { o.p = q.p; moved(); } slide(1); }
  } else if (r.bottom > v.bottom - v.height * .12) { if (Date.now() - (o.busy || 0) > 700) { o.busy = Date.now(); V.scrollBy({top: r.top - v.top - v.height * .3, behavior: 'smooth'}); } }
}
async function follow(p, s) {
  const o = O, vis = o.mode === 'page' ? (S.flow === 'flip' ? o.ps?.includes(p) : o.p === p) : p >= o.seg[0] && p <= o.seg[1];
  if (!vis) { o.p = p; o.s = s; await draw(); } else { o.p = p; if (o.mode === 'text') toSentence(p, s, true); moved(); await paint(); }
}
function label() { const t = O?.playing ? '멈춤' : '이어 듣기'; $$('[data-a=play]').forEach(e => e.textContent = t); }
function pause() { if (!O) return; O.playing = false; O.tok = null; voice.stop(); label(); tick(); savePos(true); }
function stopPlay() { if (!O) return; pause(); O.listen = false; O.now = null; O.timer = null; root.classList.remove('listen'); if ($('[data-a=timer]')) $('[data-a=timer]').textContent = '타이머'; if (O.text) paint(); }
function sleepNow() { O.timer = null; $('[data-a=timer]').textContent = '타이머'; pause(); toast('타이머가 끝나 멈췄어요'); lock?.release().catch(() => {}); }
async function jump(d) {
  const o = O; if (!o.now) return; let {p, s} = o.now;
  if (d > 0) [p, s] = o.next; else { s--; for (;;) { if (s < 0) { if (p === 1) { s = 0; break; } p--; const t = await o.text.page(p); if (!t) { s = 0; break; } s = t.length - 1; if (s < 0) continue; } const t = await o.text.page(p); if (!t || !skip(t[s])) break; s--; } }
  if (O === o) play(p, s);
}
const isChapter = p => O.toc?.some(t => t.p === p);

/* ---------- 목차 ---------- */
async function outline() {
  const o = O, out = [];
  if (o.txt) o.txt.forEach((ps, i) => ps.forEach(t => { if (CH.test(t)) out.push({t, p: i + 1, d: 0}); }));
  else try { const walk = async (its, d) => { for (const it of its) { try { let x = it.dest; if (typeof x === 'string') x = await o.pdf.getDestination(x); if (x?.[0] != null) out.push({t: it.title, p: (typeof x[0] === 'number' ? x[0] : await o.pdf.getPageIndex(x[0])) + 1, d}); } catch {} if (it.items?.length && d < 3) await walk(it.items, d + 1); } }; await walk(await o.pdf.getOutline() || [], 0); } catch {}
  o.toc = out; heads(o).catch(() => {});
}
// 본문에서 찾은 제목과 소제목을 목차에 더한다. 한 번 찾으면 적어 둔다
async function heads(o) {
  if (o.txt) return; const k = 'heads:' + o.id, old = await idb.get('kv', k); if (old?.v === TV) { o.heads = old.a; return o.onheads?.(); }
  if (!await o.text.typed()) return; const a = [];
  for (let p = 1; p <= o.n; p++) {
    const t = await o.text.page(p).catch(() => null); if (O !== o) return; o.hp = p;
    t?.forEach((s, i) => { if (!s.h || s.k) return; const z = a.at(-1); if (z?.p === p && z.e === i - 1 && !s.n) { z.t += ' ' + s.t; z.e = i; } else a.push({t: s.t, p, s: i, e: i, h: s.h}); });
    if (p % 10 === 0) o.onheads?.(p); await new Promise(r => setTimeout(r, 8));
  }
  const n = {}; a.forEach(x => n[bare(x.t)] = (n[bare(x.t)] || 0) + 1);      // 쪽마다 되풀이되는 것은 제목이 아니다
  o.heads = a.filter(x => n[bare(x.t)] < 4).map(({t, p, s, h}) => ({t, p, s, h})); await idb.set('kv', k, {v: TV, a: o.heads}); o.onheads?.();
}
const bare = t => t.replace(/[\s\d.,:·\-–—]/g, '').toLowerCase();
function tocList(o) {
  const base = o.toc || [], hs = (o.heads || []).filter(h => !base.some(t => Math.abs(t.p - h.p) < 2 && (bare(t.t).includes(bare(h.t)) || bare(h.t).includes(bare(t.t)) && bare(t.t).length > 1)));
  const all = [...base.map(t => ({...t, s: o.heads?.find(h => h.p === t.p && bare(h.t) === bare(t.t))?.s || 0})), ...hs.map(h => ({...h, sub: h.h === 2}))].sort((a, b) => a.p - b.p || a.s - b.s);
  let d = -1; for (const t of all) if (t.h) t.d = t.sub ? d + 1 : base.length ? d + 1 : 0, t.sub || base.length || (d = 0); else d = t.d;
  return all;
}
function tocSheet() {
  const o = O, mk = list(`mark:${o.id}:`).sort((a, z) => a.p - z.p), hl = list(`hl:${o.id}:`).sort((a, z) => a.p - z.p || a.s - z.s);
  const all = tocList(o), cur = all.findLast(t => t.p < o.p || t.p === o.p && t.s <= Math.max(o.s, o.mode === 'page' ? 1e6 : 0)), find = !o.heads && o.hp ? `<p id="hf">본문에서 소제목을 찾는 중이에요. ${o.hp} / ${o.n}쪽</p>` : '';
  const d = sheet(`<h2>목차</h2>${find}${all.length ? `<ul class="toc">${all.map(t => `<li><button data-g="${t.p}" data-s="${t.s}" class="${t.sub ? 'sub' : ''}" style="--d:${t.d}" ${t === cur ? 'aria-current="true"' : ''}><span>${esc(t.t)}</span><small>${t.p}</small></button></li>`).join('')}</ul>` : find ? '' : '<p>이 책에서 목차를 찾지 못했어요. 쪽 번호로 옮겨 갈 수 있어요.</p>'}
<form class="row ed"><input id="gp" type="number" inputmode="numeric" min="1" max="${o.n}" placeholder="1부터 ${o.n}까지" aria-label="쪽 번호"><button class="b p">쪽으로 이동</button></form>
<h3>책갈피</h3>${mk.length ? `<ul class="toc">${mk.map(m => `<li><button data-g="${m.p}"><span>${esc(m.t || m.p + '쪽')}</span><small>${m.p}</small></button></li>`).join('')}</ul>` : '<p>오른쪽 위 책갈피 모양을 누르면 여기에 모입니다.</p>'}
${hl.length ? `<h3>밑줄 그은 문장</h3><ul class="hl">${hl.map(h => `<li class="c${+h.c || 0}"><button data-g="${h.p}" data-s="${h.s}">${esc(h.t)}</button>${h.memo ? `<p>${esc(h.memo)}</p>` : ''}<small>${h.p}쪽</small></li>`).join('')}</ul>` : ''}`, {onclose: () => { o.onheads = null; }});
  if (find) o.onheads = p => { if (O !== o || !$('#hf')) return; if (p) $('#hf').textContent = `본문에서 소제목을 찾는 중이에요. ${p} / ${o.n}쪽`; else if (!d.contains(document.activeElement) || document.activeElement.tagName !== 'INPUT') { const y = d.scrollTop; tocSheet(); d.scrollTop = y; } else $('#hf').remove(); };
  const jumpTo = (p, s = 0) => { closeSheet(); O.playing ? play(p, s) : go(p, s); };
  $$('[data-g]', d).forEach(e => e.onclick = () => jumpTo(+e.dataset.g, +(e.dataset.s || 0))); $('form', d).onsubmit = e => { e.preventDefault(); const v = +$('#gp').value; if (v >= 1) jumpTo(Math.min(v, o.n)); };
}

/* ---------- 보기 설정 ---------- */
function look() {
  const o = O, seg = (k, opts) => `<div class="chips">${opts.map(([v, n]) => `<button class="chip" data-k="${k}" data-v="${v}" aria-pressed="${String(S[k]) === String(v)}">${n}</button>`).join('')}</div>`;
  const d = sheet(`<h2>보기 설정</h2><h3>넘기는 방식</h3>${seg('flow', [['flip', '좌우로 넘기기'], ['scroll', '위아래로 스크롤']])}<h3>배경</h3>${seg('bg', [['white', '흰 종이'], ['night', '밤']])}<h3>화면이 가로로 넓을 때</h3>${seg('spread', [[true, '두 쪽 펼치기'], [false, '한 쪽만']])}
${o.mode === 'text' ? `<h3>글꼴</h3>${seg('font', [['batang', '명조'], ['dodum', '고딕']])}<label>글자 크기 <output>${S.size}</output><input type="range" data-r="size" min="14" max="34" value="${S.size}"></label><label>줄 간격 <output>${S.lh}</output><input type="range" data-r="lh" min="1.4" max="2.6" step="0.1" value="${S.lh}"></label>`
    : `<h3>크기</h3><div class="chips">${Z.map(z => `<button class="chip" data-z="${z}" aria-pressed="${o.zoom === z}">${z === 1 ? '화면에 맞춤' : Math.round(z * 100) + '%'}</button>`).join('')}</div><p>글자 크기와 글꼴은 ‘글자로 보기’에서 바꿀 수 있어요.</p>`}
<h3>소리로 읽을 때 건너뛰기</h3><div class="chips">${[['n', '쪽 번호'], ['h', '머리말·꼬리말'], ['f', '각주'], ['r', '참고문헌'], ['e', '괄호 속 외국어']].map(([k, n]) => `<button class="chip" data-skip="${k}" aria-pressed="${!!S.skip[k]}">${n}</button>`).join('')}</div>
${mouse.matches ? `<h3>키보드와 마우스</h3><dl class="keys">${[['← →', '쪽 넘기기'], ['스페이스', '듣기, 멈춤'], ['+ −', '크기 바꾸기'], ['T', '글자로 보기, 원본 보기'], ['B', '책갈피'], ['F', '전체 화면'], ['Esc', '책 닫기'], ['오른쪽 버튼', '문장 메모, 복사']].map(([k, n]) => `<div><dt>${k}</dt><dd>${n}</dd></div>`).join('')}</dl>` : ''}`);
  const re = () => { saveS(); draw(); const y = d.scrollTop; look(); d.scrollTop = y; };
  $$('[data-k]', d).forEach(e => e.onclick = () => { const v = e.dataset.v; S[e.dataset.k] = v === 'true' ? true : v === 'false' ? false : v; re(); });
  $$('[data-z]', d).forEach(e => e.onclick = () => { o.zoom = +e.dataset.z; re(); }); $$('[data-skip]', d).forEach(e => e.onclick = () => { S.skip[e.dataset.skip] = S.skip[e.dataset.skip] ? 0 : 1; re(); });
  let t; $$('[data-r]', d).forEach(e => e.oninput = () => { S[e.dataset.r] = +e.value; e.parentElement.querySelector('output').textContent = e.value; saveS(); clearTimeout(t); t = setTimeout(draw, 200); });
}
function again() { if (O.playing && O.now) play(O.now.p, O.now.s); }
async function getAi() {
  const show = t => { const b = $('#aig'); if (b) b.textContent = t; }; show('받는 중 0%');
  try { await ai.install(x => show(`받는 중 ${Math.floor(x * 100)}%`)); if ($('#aig')) act.voice(); toast('AI 목소리를 받았어요. 목소리에서 골라 주세요.'); }
  catch (e) { console.error(e); show('이어서 받기'); toast(e.name === 'QuotaExceededError' ? '기기에 남은 공간이 부족해요' : 'AI 목소리를 다 받지 못했어요. 인터넷을 확인하고 이어서 받아 주세요.'); }
}
const act = {
  close, toc: tocSheet, look, review: () => O.cb.review?.(), prev: () => jump(-1), next: () => jump(1), stop: stopPlay, ocrstop: () => { ocrOff = true; $('#note').innerHTML = '<p>이 쪽까지만 하고 멈출게요…</p>'; },
  hear() { voice.unlock(); play(); }, play() { if (O.playing) pause(); else { voice.unlock(); O.now ? play(O.now.p, O.now.s) : play(); } },
  async mode() { const o = O; if (o.mode === 'text') { const w = whereText(); if (w && !o.playing) { o.p = w.p; o.s = w.s; } } o.mode = o.mode === 'page' ? 'text' : 'page'; local.set('mode:' + o.id, o.mode); if (o.mode === 'text') $('#view').innerHTML = '<p class="boot">글자를 옮기는 중…</p>'; await draw(); },
  async mark() { const k = `mark:${O.id}:${O.p}`, o = O; if (get(k)) { await remove(k); toast('책갈피를 뺐어요'); } else { const t = (await o.text.page(o.p))?.find(s => !s.k)?.t; await put(k, {id: o.id, p: o.p, t: t?.slice(0, 80) || ''}); toast(`${o.p}쪽에 책갈피를 꽂았어요`); } moved(); },
  rate() { const d = sheet(`<h2>읽는 속도</h2><label><output id="ro">${S.rate}배</output><input id="rr" type="range" min="0.5" max="2" step="0.05" value="${S.rate}" aria-label="읽는 속도"></label><div class="chips">${[.8, 1, 1.2, 1.5, 2].map(r => `<button class="chip" data-v="${r}">${r}배</button>`).join('')}</div>`, {onclose: () => { saveS(); if (O) { $('[data-a=rate]').textContent = S.rate + '배'; again(); } }}); const f = v => { S.rate = +v; $('#ro').textContent = v + '배'; $('#rr').value = v; }; $('#rr', d).oninput = e => f(e.target.value); $$('[data-v]', d).forEach(e => e.onclick = () => f(e.dataset.v)); },
  timer() { const d = sheet(`<h2>취침 타이머</h2><div class="chips">${[[15, '15분'], [30, '30분'], [60, '60분'], ['ch', '이 장이 끝나면'], [0, '끄기']].map(([v, n]) => `<button class="chip" data-v="${v}">${n}</button>`).join('')}</div>${O.toc?.length ? '' : '<p>목차가 없는 책은 큰 제목을 만나면 장이 바뀐 것으로 봅니다.</p>'}`); $$('[data-v]', d).forEach(e => e.onclick = () => { const v = e.dataset.v; O.timer = v === 'ch' ? {kind: 'ch'} : +v ? {at: Date.now() + v * 60000} : null; $('[data-a=timer]').textContent = O.timer ? e.textContent : '타이머'; closeSheet(); }); },
  voice() {
    const vs = voice.voices(), o = O, id = o.id, cur = chosen(o), chip = (v, n) => `<button class="chip" data-v="${esc(v)}" aria-pressed="${cur ? cur === v : v === vs[0]?.voiceURI}">${esc(n)}</button>`;
    const box = !ai.able ? '' : `<h3>AI 목소리</h3>${ai.ready ? `<div class="chips">${ai.NAMES.map((n, i) => chip('ai:' + i, n)).join('')}</div><p>기기 안에서 만들기 때문에 인터넷이 없어도 되고, 책 내용이 밖으로 나가지 않아요.</p><p id="ait" ${ai.trouble ? '' : 'hidden'}>${ai.trouble ? 'AI 목소리에 문제가 있었어요. 까닭: ' + esc(ai.trouble) : ''}</p><button class="b" id="aix">AI 목소리 지우기</button>` : `<p>기기에 든 목소리보다 자연스러워요. 무료이고, 한 번 받아 두면 인터넷 없이 됩니다. 약 ${ai.SIZE}MB라 와이파이에서 받아 주세요.</p><button class="b p" id="aig">${ai.loading === null ? 'AI 목소리 받기' : `받는 중 ${Math.floor(ai.loading * 100)}%`}</button>`}<h3>기기에 든 목소리</h3>`;
    const d = sheet(`<h2>목소리</h2>${box}${vs.length ? `<div class="chips col">${vs.map(v => chip(v.voiceURI, v.name)).join('')}</div><p>책마다 다르게 고를 수 있어요. 목소리는 기기마다 달라서 이 기기에만 저장됩니다.</p>` : '<p>이 기기에서 한국어 목소리를 찾지 못했어요. 기기 설정의 글자 읽어주기에서 한국어 음성을 내려받아 주세요.</p>'}`, {onclose: () => { if (O === o) O.playing ? again() : voice.stop(); }});
    if (O.playing) voice.stop();
    if ($('#aix', d)) $('#aix', d).onclick = async () => { voice.stop(); await ai.uninstall(); act.voice(); };
    if ($('#aig', d)) $('#aig', d).onclick = () => { if (ai.loading === null) getAi(); }; $$('[data-v]', d).forEach(e => e.onclick = () => { local.set('voice:' + id, e.dataset.v); local.set('voice', e.dataset.v); voice.revive(); voice.unlock(); $$('[data-v]', d).forEach(x => x.setAttribute('aria-pressed', x === e)); voice.say('이 목소리로 책을 읽어 드릴게요.', {voice: e.dataset.v, rate: S.rate, busy: b => { e.style.opacity = b ? .55 : ''; }, lose: m => { const p = $('#ait', d); if (p) { p.hidden = false; p.textContent = 'AI 목소리를 만들지 못했어요. 까닭: ' + m; } }}, () => {}, () => {}); });
  },
};
root.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b || !O) return; const d = b.dataset; if (!keys) b.blur();      // 마우스로 누른 뒤 스페이스가 그 단추를 다시 누르지 않게
  if (d.turn) turn(+d.turn); else if (d.a) act[d.a]?.(); else if (d.ocr) askOcr(+d.ocr); else if (d.seg) go(d.seg > 0 ? O.seg[1] + 1 : O.seg[0] - 1, d.seg > 0 ? 0 : 1e6);
});
root.addEventListener('input', e => { if (e.target.id === 'sl') $('#pn').textContent = `${e.target.value} / ${O.n}쪽`; });
root.addEventListener('change', e => { if (e.target.id === 'sl') { const p = +e.target.value; if (!keys) e.target.blur(); O.playing ? play(p, 0) : go(p); } });
addEventListener('pagehide', () => { if (O) { tick(); savePos(true); voice.stop(); flush(); } });
