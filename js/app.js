import {openDB, loadAll, initFiles, get, list, put, remove, on, idb, hash, saveFile as keepFile, hasFile, failed, retryFiles, fileBlob, deleteBook, sync, startSync, flush, pull, local, exportAll, importAll} from './store.js';
import {openPdf, decodeTxt, splitTxt} from './text.js';
import {githubAdapter} from './sync.js';
import {$, $$, esc, today, kdate, dur, toast, sheet, closeSheet, ask, saveFile, copy} from './ui.js';
import {openReader, isReading} from './reader.js';

const inClaude = !!window.claude?.use;
const covers = new Map();
const ST = {read: '읽는 중', want: '읽을 책', done: '다 읽은 책'};
const CLOTH = ['#b8452f', '#2d6b86', '#5b3f6b', '#c98a1b', '#39594a', '#8c3a55'];
const cloth = id => CLOTH[parseInt(id.slice(0, 4), 16) % CLOTH.length];
const shelves = () => get('cfg:shelves')?.names || [];
const pct = b => { const p = get('pos:' + b.id); return b.st === 'done' ? 100 : p ? Math.min(100, Math.round((p.p - (p.p < b.pages ? 1 : 0)) / b.pages * 100)) : 0; };
const lastRead = b => get('pos:' + b.id)?.u || 0;
const secs = (f = () => true) => list('day:').reduce((s, d) => f(d) ? s + Object.values(d.sec || {}).reduce((a, x) => a + x, 0) : s, 0);
const bookSecs = id => list('day:').reduce((s, d) => s + (d.sec?.[id] || 0), 0);

/* ---------- 표지 ---------- */
const coverSrc = id => get('cover:' + id)?.d || covers.get(id);
const cover = b => { const c = coverSrc(b.id); return c && /^data:image\//.test(c) ? `<img src="${esc(c)}" alt="">` : `<span class="cloth" style="--c:${cloth(b.id)}"><b>${esc(b.title)}</b><i>${esc(b.author || '')}</i></span>`; };
function shrink(src, w, h, W = 300) { const c = document.createElement('canvas'); c.width = W; c.height = Math.min(W * 1.6, W * h / w); const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, W, c.height); g.drawImage(src, 0, 0, W, W * h / w); return c.toDataURL('image/jpeg', .72); }
async function makeCover(id, pdf) {
  const pg = await pdf.getPage(1), v = pg.getViewport({scale: 600 / pg.getViewport({scale: 1}).width}), c = document.createElement('canvas');
  c.width = v.width; c.height = v.height; await pg.render({canvasContext: c.getContext('2d'), viewport: v}).promise;
  const d = shrink(c, c.width, c.height); covers.set(id, d); await idb.set('kv', 'cover:' + id, d);
}
async function fixCovers() {
  for (const b of list('book:')) if (b.type === 'pdf' && hasFile.has(b.id) && !covers.has(b.id)) {
    try { const pdf = await openPdf(await (await fileBlob(b.id)).arrayBuffer()); await makeCover(b.id, pdf); pdf.destroy(); if (!isReading()) render(); } catch {}
  }
}

/* ---------- 책 넣기 ---------- */
async function addFiles(fs) {
  let n = 0, last;
  for (const f of fs) {
    const txt = /\.txt$/i.test(f.name) || f.type === 'text/plain';
    toast(`『${f.name}』 들여놓는 중…`);
    try {
      let buf = await f.arrayBuffer(), pages, author = '', pdf, title = f.name.normalize('NFC').replace(/\.(pdf|txt)$/i, '').replace(/_/g, ' ').trim();
      if (txt) { const t = decodeTxt(buf); buf = await new Blob([t]).arrayBuffer(); pages = splitTxt(t).length; }
      else { pdf = await openPdf(buf); pages = pdf.numPages; const i = (await pdf.getMetadata().catch(() => null))?.info; if (i?.Author && i.Author.length < 40 && !/user|admin|unknown|microsoft|hancom|anonymous/i.test(i.Author)) author = i.Author; }
      const id = await hash(buf);
      if (pdf) { await makeCover(id, pdf).catch(() => {}); pdf.destroy(); }
      if (get('book:' + id)) { await keepFile(id, new Blob([buf], {type: txt ? 'text/plain' : 'application/pdf'})); toast('이미 있는 책이에요. 기록은 그대로 두었어요.'); render(); continue; }
      await put('book:' + id, {id, type: txt ? 'txt' : 'pdf', title, author, pages, added: today(), st: 'want', sh: []});
      await keepFile(id, new Blob([buf], {type: txt ? 'text/plain' : 'application/pdf'})); n++; last = id;
    } catch (e) { toast(e.name === 'QuotaExceededError' ? '기기에 남은 공간이 부족해요' : e.message || '넣지 못했어요'); await new Promise(r => setTimeout(r, 1800)); }
    render();
  }
  if (n) toast(n > 1 ? `${n}권을 책장에 꽂았어요` : '책장에 꽂았어요', '읽기', () => read(last));
  navigator.storage?.persist?.();
}

/* ---------- 책장 ---------- */
let F = local.get('filter', 'all'), sort = local.get('sort', 'recent');
const byName = new Intl.Collator('ko', {numeric: true}).compare;
function scene() {
  const h = new Date().getHours(), sky = h < 6 || h >= 20 ? ['#26305e', '#4a4a86'] : h < 8 ? ['#f2a98c', '#fbe0b0'] : h < 17 ? ['#7cc4dd', '#d5edf0'] : ['#e8825c', '#f8cf85'], n = h < 7 || h >= 18, lit = n ? '#ffd873' : '#f7efdc';
  return `<svg class="scene" viewBox="0 0 640 300" preserveAspectRatio="xMaxYMax slice" aria-hidden="true"><defs><linearGradient id="sk" x1="0" y1="0" x2="0" y2="1"><stop stop-color="${sky[0]}"/><stop offset="1" stop-color="${sky[1]}"/></linearGradient><clipPath id="wi"><path d="M250 18h270v212H250z"/></clipPath></defs>
<g clip-path="url(#wi)"><path fill="url(#sk)" d="M250 18h270v212H250z"/>${n ? '<circle cx="468" cy="62" r="17" fill="#fff3c9"/>' : '<g fill="#fff" opacity=".85"><circle cx="300" cy="72" r="15"/><circle cx="322" cy="64" r="20"/><circle cx="346" cy="74" r="14"/></g>'}
<path fill="#8a7fa8" opacity=".6" d="M250 160c40-34 78-30 112-8s90-30 158-6v90H250z"/>
<path fill="#c96b4a" d="M262 168l44-28 44 28z"/><path fill="#f0dcc0" d="M270 168h72v66h-72z"/><path fill="${lit}" d="M282 182h18v20h-18zM312 182h18v20h-18z"/>
<path fill="#4d6f8c" d="M358 150h70l10 20h-90z"/><path fill="#e3c7a4" d="M356 170h74v64h-74z"/><path fill="${lit}" d="M366 184h22v18h-22zM398 184h22v50h-22z"/><path fill="#d6402f" d="M362 204h30v8h-30z"/>
<path fill="#7a4d33" d="M471 150h9v84h-9z"/><path fill="#5c8a5a" d="M476 88c34 0 44 28 36 48 12 24-14 40-36 34-24 8-46-10-36-34-10-22 6-48 36-48z"/><path fill="#7ba46f" d="M462 104c14-10 32-4 36 8-12-4-26 0-36-8z"/></g>
<path fill="none" stroke="#fff8e8" stroke-width="12" d="M250 18h270v212H250z"/><path fill="none" stroke="#fff8e8" stroke-width="7" d="M385 18v212M250 104h270"/><path fill="#e9c98f" d="M232 230h306v12H232z"/><path fill="#c39a5c" d="M232 242h306v5H232z"/>
<path fill="#d6402f" d="M232 6c46 10 60 60 48 122-6-10-32-14-48-8zM538 6c-46 10-60 60-48 122 6-10 32-14 48-8z"/><path fill="#b23223" d="M232 6c22 24 26 70 14 112l-14 2zM538 6c-22 24-26 70-14 112l14 2z"/><path fill="#8a5a34" d="M220 2h330v7H220z"/>
<path fill="#3a7a98" d="M556 222h46l-7 46h-32z"/><path fill="#2d6b86" d="M582 222h20l-7 46h-20z"/><path fill="#4f8a57" d="M578 222c-30-14-34-44-26-58 18 8 26 28 26 58zM580 222c-6-36 6-62 24-70 8 26-2 54-24 70z"/><path fill="#6fa866" d="M580 222c12-26 30-34 46-32-4 20-22 32-46 32z"/>
<path fill="#5b3f6b" d="M268 256h92v12h-92z"/><path fill="#e0a83a" d="M274 244h80v12h-80z"/><path fill="#fff8e8" d="M350 246h5v8h-5zM355 258h5v8h-5z"/>
<path fill="#fff8e8" d="M428 240h36v18q0 10-10 10h-16q-10 0-10-10z"/><path fill="none" stroke="#fff8e8" stroke-width="5" d="M463 246q13 0 11 8-2 7-12 6"/></svg>`;
}
function hero() {
  const b = list('book:').filter(x => x.st === 'read').sort((a, z) => lastRead(z) - lastRead(a))[0], g = get('cfg:goal')?.min ?? 20, m = Math.floor(secs(d => d.k.split(':')[1] === today()) / 60);
  const goal = g ? `<div class="goal"><span>오늘 ${m}분 읽었어요${m >= g ? '. 목표를 채웠어요!' : ` · 목표 ${g}분`}</span><i style="--w:${Math.min(100, m / g * 100)}%"></i></div>` : `<div class="goal"><span>오늘 ${m}분 읽었어요</span></div>`;
  return `<section class="hero"><h1>서재</h1>${goal}${scene()}<div class="desk">${b ? `<button class="cv now" data-book="${b.id}" aria-label="${esc(b.title)} 정보">${cover(b)}</button>
<div class="say"><h2>${esc(b.title)}</h2><p>${get('pos:' + b.id)?.p || 1}쪽까지 읽었어요 · ${pct(b)}%</p><div class="row"><button class="b p" data-read="${b.id}">이어 읽기</button><button class="b" data-hear="${b.id}">듣기</button></div></div>`
    : `<div class="say wide"><h2>${list('book:').length ? '어떤 책부터 읽을까요?' : '첫 책을 들여놓을까요?'}</h2><p>${list('book:').length ? '책장에서 한 권 골라 펼쳐 보세요.' : '핸드폰이나 태블릿에 있는 PDF, TXT 파일을 고르면 책장에 꽂힙니다.'}</p>${list('book:').length ? '' : '<div class="row"><button class="b p" data-add>책 넣기</button></div>'}</div>`}</div></section>`;
}
function shelfView() {
  const all = list('book:'), sh = shelves();
  if (F !== 'all' && !ST[F] && !sh.some(s => s.id === F)) F = 'all';
  const bs = all.filter(b => F === 'all' || b.st === F || b.sh?.includes(F)).sort((a, z) => sort === 'name' ? byName(a.title, z.title) : (lastRead(z) || Date.parse(z.added)) - (lastRead(a) || Date.parse(a.added)) || byName(a.title, z.title));
  const chip = (k, n) => `<button class="chip" data-f="${esc(k)}" aria-pressed="${F === k}">${esc(n)}</button>`;
  return hero() + `<section class="lib"><div class="lh"><h2>책장</h2><button class="b" data-sort>${sort === 'name' ? '가나다순' : '최근 읽은 순'}</button><button class="b p" data-add>책 넣기</button></div>
<div class="chips">${chip('all', '전체')}${Object.entries(ST).map(([k, n]) => chip(k, n)).join('')}${sh.map(s => chip(s.id, s.name)).join('')}<button class="chip new" data-shelves>책장 만들기</button></div>
${bs.length ? `<ul class="shelf">${bs.map(b => { const f = failed.get(b.id); return `<li><button class="cv" data-book="${b.id}" aria-label="${esc(b.title)}">${cover(b)}${b.st === 'done' ? '<em class="stamp">다 읽음</em>' : ''}${hasFile.has(b.id) ? '' : `<em class="away">${f ? '파일 필요' : '가져오는 중'}</em>`}</button><div class="plank"><span>${esc(b.title)}</span><i style="--w:${pct(b)}%"></i></div></li>`; }).join('')}</ul>`
    : `<div class="none"><p>${all.length ? '이 책장은 아직 비어 있어요. 책을 눌러 이 책장에 넣을 수 있어요.' : '빈 책장이에요. 첫 책을 기다리고 있어요.'}</p></div>`}</section>`;
}

/* ---------- 기록 ---------- */
let cal = new Date();
function logView() {
  const y = cal.getFullYear(), mo = cal.getMonth(), first = new Date(y, mo, 1).getDay(), n = new Date(y, mo + 1, 0).getDate(), g = (get('cfg:goal')?.min ?? 20) * 60;
  const by = {}; for (const d of list('day:')) { const k = d.k.split(':')[1]; by[k] = (by[k] || 0) + Object.values(d.sec || {}).reduce((a, x) => a + x, 0); }
  let streak = 0; for (const d = new Date(); ; d.setDate(d.getDate() - 1)) { if (by[today(d)] >= 60) streak++; else if (today(d) !== today()) break; }
  const pre = `${y}-${String(mo + 1).padStart(2, '0')}`, msec = Object.entries(by).filter(([k]) => k.startsWith(pre)).reduce((s, [, v]) => s + v, 0);
  const done = list('book:').filter(b => b.st === 'done').sort((a, z) => (get('rev:' + z.id)?.done || '').localeCompare(get('rev:' + a.id)?.done || ''));
  const cells = Array(first).fill('<span></span>').concat(Array.from({length: n}, (_, i) => { const k = `${pre}-${String(i + 1).padStart(2, '0')}`, s = by[k] || 0; return `<span class="${s >= 60 ? 'on' : ''} ${g && s >= g ? 'full' : ''} ${k === today() ? 'tod' : ''}" ${s ? `title="${dur(s)}"` : ''}>${i + 1}${s >= 60 ? `<small>${Math.round(s / 60)}분</small>` : ''}</span>`; }));
  return `<header class="top"><h1>독서 기록</h1></header><section class="log"><div class="card cal"><div class="lh"><button class="b" data-cal="-1" aria-label="이전 달">이전</button><h2>${y}년 ${mo + 1}월</h2><button class="b" data-cal="1" aria-label="다음 달">다음</button></div>
<div class="wk">${[...'일월화수목금토'].map(d => `<b>${d}</b>`).join('')}${cells.join('')}</div></div>
<div class="nums"><p><strong>${dur(msec)}</strong>${mo + 1}월에 읽은 시간</p><p><strong>${streak}일</strong>이어서 읽은 날</p><p><strong>${done.length}권</strong>다 읽은 책</p></div></section>
<section class="log2"><h2>다 읽은 책의 대출 카드</h2>${done.length ? `<div class="cards">${done.map(b => loan(b, true)).join('')}</div>` : '<p>책을 다 읽으면 느낀점을 적은 대출 카드가 이곳에 모입니다.</p>'}</section>`;
}
const stars = (n, id) => id ? `<div class="stars" role="radiogroup" aria-label="별점">${[1, 2, 3, 4, 5].map(i => `<button role="radio" aria-checked="${n === i}" aria-label="별 ${i}개" class="${i <= n ? 'on' : ''}" data-star="${i}"><svg viewBox="0 0 24 24"><path d="M12 2.500l2.900 6.300 6.800.8-5 4.700 1.300 6.800-6-3.400-6 3.400 1.300-6.800-5-4.700 6.800-.8z"/></svg></button>`).join('')}</div>`
  : n ? `<span class="st" aria-label="별 ${n}개">${'★'.repeat(n)}${'☆'.repeat(5 - n)}</span>` : '';
function loan(b, link) {
  const r = get('rev:' + b.id) || {};
  return `<${link ? `button data-review="${b.id}"` : 'div'} class="loan"><span class="lt"><b>대출 카드</b>${b.st === 'done' ? '<em class="stamp">다 읽음</em>' : ''}</span><strong>${esc(b.title)}</strong>${b.author ? `<span>${esc(b.author)}</span>` : ''}
<span class="ln"><i>들여온 날</i>${kdate(b.added)}</span><span class="ln"><i>읽기 시작</i>${kdate(b.started) || '아직'}</span><span class="ln"><i>다 읽은 날</i>${kdate(r.done) || '아직'}</span><span class="ln"><i>읽은 시간</i>${bookSecs(b.id) ? dur(bookSecs(b.id)) : '아직'}</span>${stars(r.stars)}${link && r.feel ? `<span class="fe">${esc(r.feel.slice(0, 90))}${r.feel.length > 90 ? '…' : ''}</span>` : ''}</${link ? 'button' : 'div'}>`;
}

/* ---------- 설정 ---------- */
function setupView() {
  const g = get('cfg:goal')?.min ?? 20, gh = local.get('github'), s = sync, miss = list('book:').filter(b => failed.has(b.id));
  const st = {off: '이 기기에만 저장하고 있어요', busy: '맞추는 중이에요', ok: `모두 맞춰졌어요${s.at ? ` · ${new Date(s.at).toLocaleTimeString('ko', {hour: 'numeric', minute: '2-digit'})}` : ''}`, error: s.msg}[s.state];
  return `<header class="top"><h1>설정</h1></header><section class="set"><div class="card"><h2>하루 읽기 목표</h2><div class="chips">${[0, 10, 20, 30, 60].map(m => `<button class="chip" data-goal="${m}" aria-pressed="${g === m}">${m ? m + '분' : '목표 없이'}</button>`).join('')}</div></div>
<div class="card"><h2>기기 이어 읽기</h2><p class="sync ${s.state}">${esc(st)}</p>${s.name === 'Claude' ? '<p>같은 Claude 계정으로 이 페이지를 열면 핸드폰과 태블릿의 책과 기록이 자동으로 맞춰집니다. 이 페이지를 처음 열 때는 인터넷이 필요해요.</p>'
    : gh ? `<p>비공개 저장소 <b>${esc(gh.repo)}</b>에 연결돼 있어요. 다른 기기에서도 같은 이름과 열쇠를 넣으면 이어집니다.</p><div class="row"><button class="b" data-pull>지금 맞추기</button><button class="b" data-unlink>연결 끊기</button></div>`
      : inClaude ? '<p>지금 화면에서는 온라인 저장소를 쓸 수 없어요. 기록은 이 기기에 저장됩니다.</p>' : `<p>본인의 비공개 GitHub 저장소를 책 보관함으로 씁니다. 무료이고, 기기마다 한 번만 연결하면 됩니다.</p><label>저장소 이름<input id="ghr" placeholder="아이디/seojae-data" autocapitalize="off" autocomplete="off" spellcheck="false"></label><label>동기화 열쇠<input id="ght" type="password" placeholder="github_pat_…" autocomplete="off"></label><button class="b p" data-link>연결하기</button><details><summary>연결 방법</summary><ol><li>GitHub에서 <b>seojae-data</b>라는 저장소를 비공개(Private)로 만들고 README를 하나 넣습니다.</li><li>Settings, Developer settings, Personal access tokens, Fine-grained tokens에서 새 열쇠를 만듭니다.</li><li>Only select repositories에서 seojae-data만 고르고, Contents 권한을 Read and write로 바꿉니다.</li><li>만들어진 열쇠를 위 칸에 붙여 넣습니다. 열쇠는 이 기기에만 저장됩니다.</li></ol></details>`}
${miss.length ? `<p>옮기지 못한 책이 ${miss.length}권 있어요.</p><button class="b" data-refile>다시 시도하기</button>` : ''}</div>
<div class="card"><h2>백업</h2><p>책 목록, 읽던 곳, 형광펜, 느낀점을 파일로 저장합니다. 책 파일은 들어 있지 않아요.</p><div class="row"><button class="b" data-export>백업 저장</button><button class="b" data-import>백업 불러오기</button></div></div>
<div class="card"><h2>듣기에 대해</h2><p>기기에 들어 있는 한국어 목소리로 읽습니다. 화면이 꺼지면 소리가 멈출 수 있어서, 듣는 동안에는 화면을 켜 둡니다. 운전 중이거나 잠들기 전에는 듣기 화면의 ‘어둡게’를 눌러 주세요.</p><p>목소리가 어색하면 기기 설정에서 한국어 고품질 음성을 내려받을 수 있어요. 아이패드는 손쉬운 사용의 콘텐츠 말하기, 갤럭시는 글자 읽어주기 설정에 있습니다.</p></div></section>`;
}

/* ---------- 화면 바꾸기 ---------- */
const tab = () => ({log: 'log', setup: 'setup'}[location.hash.slice(1)] || 'shelf');
function render() {
  if (isReading()) return;
  const a = document.activeElement; if (a?.matches?.('#ghr,#ght')) return;
  const t = tab(), x = $('.chips')?.scrollLeft; $('#main').innerHTML = {shelf: shelfView, log: logView, setup: setupView}[t](); if (x && $('.chips')) $('.chips').scrollLeft = x;
  $$('#tabs a').forEach(e => e.dataset.t === t ? e.setAttribute('aria-current', 'page') : e.removeAttribute('aria-current'));
}
let rt; const later = () => { clearTimeout(rt); rt = setTimeout(render, 150); };

/* ---------- 책 정보 ---------- */
function bookSheet(id) {
  const b = get('book:' + id); if (!b) return;
  const hl = list(`hl:${id}:`).sort((a, z) => a.p - z.p || a.s - z.s), f = failed.get(id), r = get('rev:' + id);
  const d = sheet(`<div class="bk"><div class="cv big">${cover(b)}</div><div><h2>${esc(b.title)}</h2><p>${b.author ? esc(b.author) + ' · ' : ''}${b.pages}쪽 · ${pct(b)}%</p><div class="row">${hasFile.has(id) ? `<button class="b p" data-read="${id}">${get('pos:' + id) ? '이어 읽기' : '펼치기'}</button><button class="b" data-hear="${id}">듣기</button>` : `<button class="b p" data-add>책 파일 넣기</button>`}</div>${hasFile.has(id) ? '' : `<p>${esc(f?.m || '다른 기기에서 넣은 책이에요. 파일을 가져오는 중입니다.')}</p>`}</div></div>
<div class="chips">${Object.entries(ST).map(([k, n]) => `<button class="chip" data-st="${k}" aria-pressed="${b.st === k}">${n}</button>`).join('')}</div>
${shelves().length ? `<h3>꽂아 둘 책장</h3><div class="chips">${shelves().map(s => `<button class="chip" data-in="${esc(s.id)}" aria-pressed="${!!b.sh?.includes(s.id)}">${esc(s.name)}</button>`).join('')}</div>` : ''}
${loan(b)}<div class="row"><button class="b" data-review="${id}">${r?.feel || r?.stars ? '느낀점 보기' : '느낀점 쓰기'}</button></div>
${hl.length ? `<h3>밑줄 그은 문장</h3><ul class="hl">${hl.map(h => `<li class="c${+h.c || 0}"><button data-go="${h.p}:${h.s}">${esc(h.t)}</button>${h.memo ? `<p>${esc(h.memo)}</p>` : ''}<small>${h.p}쪽</small></li>`).join('')}</ul>` : ''}
<details><summary>책 정보 고치기</summary><label>제목<input id="bt" value="${esc(b.title)}"></label><label>지은이<input id="ba" value="${esc(b.author || '')}"></label><div class="row"><button class="b p" id="bs">저장</button><button class="b" id="bc">표지 바꾸기</button><button class="b warn" id="bd">책 빼기</button></div></details>`, {onclose: render});
  $('#bs', d).onclick = async () => { await put('book:' + id, {title: $('#bt').value.trim() || b.title, author: $('#ba').value.trim()}); bookSheet(id); toast('저장했어요'); };
  $('#bc', d).onclick = () => { const p = $('#pickimg'); p.value = ''; p.onchange = async () => { const f = p.files[0]; if (!f) return; const im = new Image(); im.src = URL.createObjectURL(f); try { await im.decode(); await put('cover:' + id, {d: shrink(im, im.width, im.height)}); bookSheet(id); } catch { toast('이 사진은 열 수 없어요'); } }; p.click(); };
  $('#bd', d).onclick = async () => { if (await ask('이 책을 서재에서 뺄까요?', `『${b.title}』과 형광펜, 느낀점이 모든 기기에서 지워집니다. 되돌릴 수 없어요.`, '책 빼기')) { await deleteBook(id); render(); toast('책을 뺐어요'); } };
  $$('[data-st]', d).forEach(e => e.onclick = async () => { await setStatus(id, e.dataset.st); if (e.dataset.st === 'done') review(id); else bookSheet(id); });
  $$('[data-in]', d).forEach(e => e.onclick = async () => { const s = new Set(b.sh || []); s.has(e.dataset.in) ? s.delete(e.dataset.in) : s.add(e.dataset.in); await put('book:' + id, {sh: [...s]}); bookSheet(id); });
  $$('[data-go]', d).forEach(e => e.onclick = () => { const [p, s] = e.dataset.go.split(':').map(Number); closeSheet(); read(id, {p, s}); });
}
async function setStatus(id, st) {
  await put('book:' + id, {st, ...(st !== 'want' && !get('book:' + id).started ? {started: today()} : {})});
  if (st === 'done' && !get('rev:' + id)?.done) await put('rev:' + id, {done: today()});
}
function shelfSheet() {
  const s = shelves(), d = sheet(`<h2>주제별 책장</h2><p>책장을 만든 뒤 책을 눌러 꽂아 주세요. 한 책을 여러 책장에 꽂아도 됩니다.</p>${s.map(x => `<div class="row ed"><input value="${esc(x.name)}" data-n="${esc(x.id)}" aria-label="책장 이름"><button class="b" data-rm="${esc(x.id)}">없애기</button></div>`).join('')}<div class="row ed"><input id="ns" placeholder="예: 신앙, 소설, 경제" aria-label="새 책장 이름"><button class="b p" id="na">만들기</button></div>`, {onclose: render});
  const add = async () => { const n = $('#ns').value.trim(); if (n) { await put('cfg:shelves', {names: [...shelves(), {id: 's' + Date.now().toString(36), name: n}]}); shelfSheet(); } };
  $('#na', d).onclick = add; $('#ns', d).onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) add(); };
  $$('[data-n]', d).forEach(e => e.onchange = () => put('cfg:shelves', {names: shelves().map(x => x.id === e.dataset.n ? {...x, name: e.value.trim() || x.name} : x)}));
  $$('[data-rm]', d).forEach(e => e.onclick = async () => { await put('cfg:shelves', {names: shelves().filter(x => x.id !== e.dataset.rm)}); shelfSheet(); });
}

/* ---------- 느낀점: 적는 대로 저장된다 ---------- */
export function review(id, fresh) {
  const b = get('book:' + id), r = get('rev:' + id) || {}, hl = list(`hl:${id}:`);
  const d = sheet(`<h2>${fresh ? '다 읽으셨네요. 어떠셨어요?' : '느낀점'}</h2><p>『${esc(b.title)}』 · 적는 대로 저장됩니다.</p>${stars(r.stars || 0, id)}
<label>느낀점<textarea id="rf" rows="5" placeholder="한 줄이어도 좋아요">${esc(r.feel || '')}</textarea></label>
<label>마음에 남은 문장<textarea id="rq" rows="3">${esc(r.quote || '')}</textarea></label>${hl.length ? '<button class="b" id="rh">밑줄 그은 문장에서 고르기</button><div id="rl"></div>' : ''}
<label>삶에 적용할 것<textarea id="ra" rows="3">${esc(r.apply || '')}</textarea></label><label>다 읽은 날<input type="date" id="rd" value="${esc(r.done || '')}"></label>
<div class="row"><button class="b" id="rc">글자로 복사</button><button class="b" id="ri">카드 이미지</button><button class="b p" data-close>다 적었어요</button></div>`, {onclose: () => { save(); render(); }});
  let t, dirty = false; const val = () => ({feel: $('#rf', d).value, quote: $('#rq', d).value, apply: $('#ra', d).value, done: $('#rd', d).value});
  let v = val(); const save = () => { clearTimeout(t); if (dirty) { dirty = false; put('rev:' + id, v); } };
  d.oninput = () => { if (!$('#rf', d)) return; v = val(); dirty = true; clearTimeout(t); t = setTimeout(save, 700); };
  $$('[data-star]', d).forEach(e => e.onclick = () => { const n = +e.dataset.star; put('rev:' + id, {stars: n}); $$('[data-star]', d).forEach(x => { x.classList.toggle('on', +x.dataset.star <= n); x.setAttribute('aria-checked', +x.dataset.star === n); }); });
  if (hl.length) $('#rh', d).onclick = () => { $('#rl', d).innerHTML = `<ul class="hl">${hl.map((h, i) => `<li class="c${+h.c || 0}"><button data-q="${i}">${esc(h.t)}</button></li>`).join('')}</ul>`; $$('[data-q]', d).forEach(e => e.onclick = () => { const q = $('#rq', d); q.value = (q.value ? q.value + '\n' : '') + hl[+e.dataset.q].t; d.oninput(); $('#rl', d).innerHTML = ''; }); };
  $('#rc', d).onclick = () => { save(); const n = get('rev:' + id)?.stars; copy([`『${b.title}』${b.author ? ' ' + b.author : ''}`, n ? '★'.repeat(n) + '☆'.repeat(5 - n) : '', v.feel, v.quote && `“${v.quote}”`, v.apply && `삶에 적용할 것: ${v.apply}`, v.done && `${kdate(v.done)}에 다 읽음`].filter(Boolean).join('\n\n')); };
  $('#ri', d).onclick = async () => { save(); saveFile(`${b.title.replace(/[\\/:*?"<>|]/g, ' ').slice(0, 60)} 느낀점.png`, await card(b, {...v, stars: get('rev:' + id)?.stars})); };
}
async function card(b, r) {
  await Promise.all(['700 60px Batang2', '40px Batang2', '30px Dodum2', '700 60px BatangK', '40px BatangK', '30px DodumK'].map(f => document.fonts.load(f, '가a'))).catch(() => {});
  const W = 1080, H = 1350, c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d'), box = (x, y, w, h, f) => { g.fillStyle = f; g.fillRect(x, y, w, h); };
  box(0, 0, W, H, '#f4d57e'); box(0, H - 150, W, 150, '#c9995a'); box(0, H - 150, W, 14, '#e2bb80'); box(104, 104, 880, 1130, '#00000022'); box(90, 90, 900, 1130, '#fffdf6');
  g.strokeStyle = '#d6402f'; g.lineWidth = 4; g.strokeRect(118, 118, 844, 1074);
  const wrap = (t, x, y, w, lh, max) => { let l = '', n = 0; const put = s => { if (n < max) { g.fillText(s, x, y); y += lh; n++; } }; for (const line of String(t).split('\n')) { l = ''; for (const ch of line) { if (g.measureText(l + ch).width > w) { if (n === max - 1) { put(l.slice(0, -1) + '…'); return y; } put(l); l = ch.trim() ? ch : ''; } else l += ch; } put(l); } return y; };
  g.fillStyle = '#d6402f'; g.font = '30px Dodum2, DodumK, sans-serif'; g.fillText('대출 카드', 160, 185);
  let y = 270; const src = coverSrc(b.id); if (src) { const im = new Image(); im.src = src; try { await im.decode(); const h = 270, w = Math.min(230, h * im.width / im.height); g.drawImage(im, 920 - w, 160, w, h); } catch {} }
  g.fillStyle = '#2b2340'; g.font = '700 54px Batang2, BatangK, serif'; y = wrap(b.title, 160, y, src ? 510 : 760, 70, 3);
  g.font = '32px Dodum2, DodumK, sans-serif'; if (b.author) { g.fillText(b.author, 160, y); y += 50; } if (r.stars) { g.fillStyle = '#d6402f'; g.font = '46px sans-serif'; g.fillText('★'.repeat(r.stars) + '☆'.repeat(5 - r.stars), 160, y + 10); }
  y = Math.max(y + 80, 520); g.fillStyle = '#2b2340'; g.font = '40px Batang2, BatangK, serif';
  if (r.feel) y = wrap(r.feel, 160, y, 760, 62, r.quote ? 5 : 9) + 34; if (r.quote && y < 1000) { box(160, y - 40, 6, 20 + 56 * 1, '#d6402f'); g.fillStyle = '#5b3f6b'; g.font = '36px Batang2, BatangK, serif'; wrap(r.quote, 190, y, 730, 56, Math.max(1, Math.floor((1110 - y) / 56))); }
  g.fillStyle = '#6a6078'; g.font = '30px Dodum2, DodumK, sans-serif'; g.fillText((r.done ? kdate(r.done) + '에 다 읽음 · ' : '') + '서재', 160, 1165);
  return new Promise(ok => c.toBlob(ok, 'image/png'));
}

/* ---------- 책 펼치기 ---------- */
async function read(id, o = {}) {
  if (!hasFile.has(id)) return bookSheet(id);
  const src = $(`#sheet[open] .cv.big`) || $(`#main .cv[data-book="${id}"]`), rc = src?.getBoundingClientRect(), html = cover(get('book:' + id));
  if ($('#sheet').open) closeSheet();
  if (rc?.width && !matchMedia('(prefers-reduced-motion:reduce)').matches) {
    const w = innerWidth, h = innerHeight, k = Math.min(w * .8 / rc.width, h * .8 / rc.height), o = document.createElement('div'); o.className = 'opening'; o.innerHTML = `<div class="pg"></div><div class="cv">${html}</div>`;
    Object.assign(o.style, {left: rc.x + 'px', top: rc.y + 'px', width: rc.width + 'px', height: rc.height + 'px'}); document.body.append(o);
    const mv = `translate(${w / 2 - rc.x - rc.width / 2}px,${h / 2 - rc.y - rc.height / 2}px) scale(${k})`;
    o.animate([{transform: 'none'}, {transform: mv, offset: .5}, {transform: mv, opacity: 1, offset: .85}, {transform: mv, opacity: 0}], {duration: 950, easing: 'ease-in-out', fill: 'forwards'}).finished.then(() => o.remove());
    $('.cv', o).animate([{transform: 'rotateY(0)'}, {transform: 'rotateY(0)', offset: .4}, {transform: 'rotateY(-150deg)'}], {duration: 900, easing: 'ease-in-out', fill: 'forwards'});
  }
  const b = get('book:' + id); if (b.st === 'want') await setStatus(id, 'read');
  openReader(id, {...o, onclose: () => { render(); flush(); }, onfinish: async () => { await setStatus(id, 'done'); review(id, true); }, review: () => review(id)});
}

document.addEventListener('click', async e => {
  const t = e.target.closest('button,a'); if (!t || t.closest('#reader')) return; const d = t.dataset;
  if (d.read) read(d.read); else if (d.hear) { const {unlock} = await import('./voice.js'); unlock(); read(d.hear, {hear: true}); }
  else if (d.book) bookSheet(d.book); else if (d.review) review(d.review);
  else if ('add' in d) { $('#pick').value = ''; $('#pick').click(); }
  else if (d.f) { F = d.f; local.set('filter', F); render(); } else if ('sort' in d) { sort = sort === 'name' ? 'recent' : 'name'; local.set('sort', sort); render(); }
  else if ('shelves' in d) shelfSheet(); else if (d.cal) { cal = new Date(cal.getFullYear(), cal.getMonth() + +d.cal, 1); render(); }
  else if (d.goal) { await put('cfg:goal', {min: +d.goal}); render(); }
  else if ('pull' in d) { await flush(); pull(); } else if ('refile' in d) { retryFiles(); render(); }
  else if ('unlink' in d) { local.set('github', null); await startSync(); render(); }
  else if ('link' in d) {
    const repo = $('#ghr').value.trim().replace(/^https:\/\/github\.com\//, '').replace(/\/+$/, ''), token = $('#ght').value.trim();
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !token) return toast('저장소 이름과 열쇠를 모두 넣어 주세요');
    try { await githubAdapter({repo, token}).test(); local.set('github', {repo, token}); t.focus(); await startSync(); render(); toast('연결했어요'); } catch (x) { toast(x.message); }
  } else if ('export' in d) saveFile(`서재 백업 ${today()}.json`, new Blob([exportAll()], {type: 'application/json'}));
  else if ('import' in d) { const p = $('#pickjson'); p.value = ''; p.onchange = async () => { try { toast(`기록 ${await importAll(await p.files[0].text())}개를 불러왔어요`); render(); } catch (x) { toast(x instanceof SyntaxError ? '서재 백업 파일이 아니에요' : x.message); } }; p.click(); }
});
$('#pick').onchange = e => { if ($('#sheet').open) closeSheet(); addFiles([...e.target.files]); };
addEventListener('dragover', e => e.preventDefault()); addEventListener('drop', e => { e.preventDefault(); if (e.dataTransfer?.files.length && !isReading()) addFiles([...e.dataTransfer.files]); });
addEventListener('hashchange', () => { render(); scrollTo(0, 0); });
addEventListener('pagehide', flush); document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });
on('remote', later); on('files', id => { later(); if (id) fixCovers(); }); on('sync', () => { if (tab() === 'setup') later(); });

try {
  await openDB(); await loadAll(); await initFiles();
  for (const k of await idb.keys('kv')) if (k.startsWith('cover:')) covers.set(k.slice(6), await idb.get('kv', k));
  render(); fixCovers(); startSync();
} catch (e) { console.error(e); $('#main').innerHTML = '<p class="boot">이 브라우저에서는 책을 저장할 수 없어요. 비공개 창이라면 일반 창에서 열어 주세요.</p>'; }
if (!inClaude && 'serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
