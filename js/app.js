import {openDB, loadAll, initFiles, get, list, put, remove, on, idb, hash, saveFile as keepFile, hasFile, failed, retryFiles, fileBlob, deleteBook, sync, startSync, flush, pull, local, exportAll, importAll} from './store.js';
import {openPdf, decodeTxt, splitTxt} from './text.js';
import {githubAdapter} from './sync.js';
import {$, $$, esc, today, kdate, dur, toast, sheet, closeSheet, ask, saveFile, copy} from './ui.js';
import {openReader, isReading} from './reader.js';

const inClaude = !!window.claude?.use;
const covers = new Map();
const ST = {read: '읽는 중', want: '읽을 책', done: '다 읽은 책'};
const CLOTH = ['#a63a1e', '#1f4a5c', '#4a2f45', '#8a5a1c', '#2f4a40', '#6e2436'];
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
function hero() {
  const b = list('book:').filter(x => x.st === 'read').sort((a, z) => lastRead(z) - lastRead(a))[0], g = get('cfg:goal')?.min ?? 20, m = Math.floor(secs(d => d.k.split(':')[1] === today()) / 60);
  const goal = g ? `<div class="goal"><span>오늘 ${m}분 읽었어요${m >= g ? '. 목표를 채웠어요!' : ` · 목표 ${g}분`}</span><i style="--w:${Math.min(100, m / g * 100)}%"></i></div>` : `<div class="goal"><span>오늘 ${m}분 읽었어요</span></div>`;
  const any = list('book:').length;
  return `<section class="hero"><header><h1>서재</h1>${goal}</header><div class="desk">${b ? `<button class="cv cur" data-book="${b.id}" aria-label="${esc(b.title)} 정보">${cover(b)}</button>
<div class="say"><p>읽던 책</p><h2>${esc(b.title)}</h2>${b.author ? `<p>${esc(b.author)}</p>` : ''}<div class="bar" style="--w:${pct(b)}%"></div><p class="pg">${get('pos:' + b.id)?.p || 1}쪽 / ${b.pages}쪽</p><div class="row"><button class="b p" data-read="${b.id}">이어 읽기</button><button class="b" data-hear="${b.id}">듣기</button></div></div>`
    : `<div class="say"><h2>${any ? '어떤 책부터 읽을까요?' : '첫 책을 들여놓을까요?'}</h2><p>${any ? '아래 책장에서 한 권 골라 펼쳐 보세요.' : '이 기기에 있는 PDF, TXT 파일을 고르면 책장에 꽂힙니다. PC에서는 파일을 끌어다 놓아도 돼요.'}</p>${any ? '' : '<div class="row"><button class="b p" data-add>책 넣기</button></div>'}</div>`}</div></section>`;
}
function shelfView() {
  const all = list('book:'), sh = shelves();
  if (F !== 'all' && !ST[F] && !sh.some(s => s.id === F)) F = 'all';
  const bs = all.filter(b => F === 'all' || b.st === F || b.sh?.includes(F)).sort((a, z) => sort === 'name' ? byName(a.title, z.title) : (lastRead(z) || Date.parse(z.added)) - (lastRead(a) || Date.parse(a.added)) || byName(a.title, z.title));
  const chip = (k, n) => `<button class="chip" data-f="${esc(k)}" aria-pressed="${F === k}">${esc(n)}</button>`;
  return hero() + `<section class="lib"><div class="lh"><h2>책장</h2><button class="b" data-sort>${sort === 'name' ? '가나다순' : '최근 읽은 순'}</button><button class="b p" data-add>책 넣기</button></div>
<div class="chips">${chip('all', '전체')}${Object.entries(ST).map(([k, n]) => chip(k, n)).join('')}${sh.map(s => chip(s.id, s.name)).join('')}<button class="chip new" data-shelves>책장 만들기</button></div>
${bs.length ? `<ul class="shelf">${bs.map(b => { const f = failed.get(b.id); return `<li><button class="cv" data-book="${b.id}" aria-label="${esc(b.title)}">${cover(b)}${hasFile.has(b.id) ? '' : `<em class="away">${f ? '파일 필요' : '가져오는 중'}</em>`}</button><div class="cap"><b>${esc(b.title)}</b><span>${b.st === 'done' ? '다 읽음' : b.st === 'read' ? `읽는 중 ${pct(b)}%` : '읽을 책'}</span>${b.st === 'read' ? `<i class="bar" style="--w:${pct(b)}%"></i>` : ''}</div></li>`; }).join('')}</ul>`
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
<div class="card"><h2>듣기에 대해</h2><p>기기에 들어 있는 한국어 목소리로 읽습니다. 화면이 꺼지면 소리가 멈출 수 있어서, 듣는 동안에는 화면을 켜 둡니다. 잠들기 전에는 보기 설정에서 밤 배경을 골라 주세요.</p><p>목소리가 어색하면 기기 설정에서 한국어 고품질 음성을 내려받을 수 있어요. 아이패드는 손쉬운 사용의 콘텐츠 말하기, 갤럭시는 글자 읽어주기 설정, 윈도우 PC는 시간 및 언어 설정의 음성에 있습니다. 책을 들으면서 목소리를 누르면 더 자연스러운 AI 목소리도 받을 수 있어요.</p><p>AI 목소리는 Supertone의 공개 모델 Supertonic 3(OpenRAIL-M)로 기기 안에서 만든 합성 음성입니다.</p></div></section>`;
}

/* ---------- 화면 바꾸기 ---------- */
let shown;
const tab = () => ({log: 'log', setup: 'setup'}[location.hash.slice(1)] || 'shelf');
function render() {
  if (isReading()) return;
  const a = document.activeElement; if (a?.matches?.('#ghr,#ght')) return;
  const t = shown = tab(), x = $('.chips')?.scrollLeft; $('#main').innerHTML = {shelf: shelfView, log: logView, setup: setupView}[t](); if (x && $('.chips')) $('.chips').scrollLeft = x;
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
  await Promise.all(['700 60px Pret', '400 32px Pret', '40px BatangK', '40px Batang2'].map(f => document.fonts.load(f, '가a'))).catch(() => {});
  const W = 1080, H = 1350, c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d'), F = (w, z) => `${w} ${z}px Pret, sans-serif`;
  const pic = async src => { const im = new Image(); im.src = src; try { await im.decode(); return im; } catch { return null; } };
  g.fillStyle = '#140d0a'; g.fillRect(0, 0, W, H);
  const bg = await pic('icons/shelves.jpg'); if (bg) g.drawImage(bg, 0, -60, W, W * bg.height / bg.width);
  const gr = g.createLinearGradient(0, 0, 0, 860); gr.addColorStop(0, '#140d0a66'); gr.addColorStop(.55, '#140d0acc'); gr.addColorStop(1, '#140d0a'); g.fillStyle = gr; g.fillRect(0, 0, W, 870);
  const wrap = (t, x, y, w, lh, max) => { let l = '', n = 0; const put = s => { if (n < max) { g.fillText(s, x, y); y += lh; n++; } }; for (const line of String(t).split('\n')) { l = ''; for (const ch of line) { if (g.measureText(l + ch).width > w) { if (n === max - 1) { put(l.slice(0, -1) + '…'); return y; } put(l); l = ch.trim() ? ch : ''; } else l += ch; } put(l); } return y; };
  const src = coverSrc(b.id), im = src && await pic(src); if (im) { const h = 390, w = Math.min(270, h * im.width / im.height); g.shadowColor = '#000c'; g.shadowBlur = 50; g.shadowOffsetY = 18; g.drawImage(im, 90, 110, w, h); g.shadowColor = '#0000'; }
  g.fillStyle = '#fff'; g.font = F(700, 60); let y = wrap(b.title, 90, im ? 600 : 420, 900, 76, 2);
  g.font = F(400, 32); g.fillStyle = '#c9bab0'; if (b.author) { g.fillText(b.author, 90, y - 8); y += 48; }
  if (r.stars) { g.font = '44px sans-serif'; g.fillStyle = '#ff8a5c'; g.fillText('★'.repeat(r.stars) + '☆'.repeat(5 - r.stars), 86, y + 8); y += 70; }
  y += 34; g.fillStyle = '#f7f1ec'; g.font = F(400, 38);
  if (r.feel) y = wrap(r.feel, 90, y, 900, 60, Math.max(2, Math.floor((1190 - y) / 60) - (r.quote ? 3 : 0))) + 24;
  if (r.quote && y < 1180) { g.fillStyle = '#c9bab0'; g.font = '36px Batang2, BatangK, serif'; wrap(`“${r.quote}”`, 90, y, 900, 56, Math.max(1, Math.floor((1210 - y) / 56))); }
  g.fillStyle = '#c9bab0'; g.font = F(400, 28); g.fillText(r.done ? kdate(r.done) + '에 다 읽음' : '', 90, 1280); g.textAlign = 'right'; g.fillStyle = '#fff'; g.font = F(700, 32); g.fillText('서재', 990, 1280);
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
let dg; addEventListener('dragover', e => { e.preventDefault(); if (isReading() || !e.dataTransfer?.types.includes('Files')) return; document.body.classList.add('drag'); clearTimeout(dg); dg = setTimeout(() => document.body.classList.remove('drag'), 250); });
addEventListener('drop', e => { e.preventDefault(); if (e.dataTransfer?.files.length && !isReading()) addFiles([...e.dataTransfer.files]); });
const turnTab = () => { if (tab() !== shown && !isReading()) { render(); scrollTo(0, 0); } };
addEventListener('hashchange', turnTab); addEventListener('popstate', turnTab);
// 기록·설정에서 뒤로 가면 언제나 책장이다
$('#tabs').addEventListener('click', e => {
  const a = e.target.closest('a'); if (!a) return; e.preventDefault(); const t = a.dataset.t; if (t === tab()) return;
  if (t === 'shelf' && history.state?.t) return history.back();
  history[tab() === 'shelf' ? 'pushState' : 'replaceState'](t === 'shelf' ? null : {t: 1}, '', '#' + t); turnTab();
});
addEventListener('pagehide', flush); document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });
on('remote', later); on('files', id => { later(); if (id) fixCovers(); }); on('sync', () => { if (tab() === 'setup') later(); });

try {
  await openDB(); await loadAll(); await initFiles();
  for (const k of await idb.keys('kv')) if (k.startsWith('cover:')) covers.set(k.slice(6), await idb.get('kv', k));
  render(); fixCovers(); startSync();
} catch (e) { console.error(e); $('#main').innerHTML = '<p class="boot">이 브라우저에서는 책을 저장할 수 없어요. 비공개 창이라면 일반 창에서 열어 주세요.</p>'; }
if (!inClaude && 'serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
