export const $ = (s, e = document) => e.querySelector(s);
export const $$ = (s, e = document) => [...e.querySelectorAll(s)];
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
export const today = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const kdate = s => { if (!s) return ''; const [y, m, d] = s.split('-').map(Number); return `${y}년 ${m}월 ${d}일`; };
export const dur = s => { const m = Math.round(s / 60); return m < 1 ? '1분 미만' : m < 60 ? `${m}분` : `${Math.floor(m / 60)}시간${m % 60 ? ` ${m % 60}분` : ''}`; };
let tt;
export function toast(msg, act, fn) {
  const t = $('#toast'); t.innerHTML = `<span>${esc(msg)}</span>${act ? `<button>${esc(act)}</button>` : ''}`; t.classList.add('on');
  // 대화상자가 열려 있으면 그 안에서 보여야 가려지지 않는다
  ($('#sheet').open ? $('#sheet') : document.body).append(t);
  if (act) $('button', t).onclick = () => { t.classList.remove('on'); fn(); };
  clearTimeout(tt); tt = setTimeout(() => t.classList.remove('on'), act ? 8000 : 3500);
}
export function sheet(html, {wide, onclose} = {}) {
  const d = $('#sheet'); if ($('#toast', d)) document.body.append($('#toast'));
  d.className = wide ? 'wide' : ''; d.innerHTML = `<div class="in"><button class="x" data-close aria-label="닫기">닫기</button>${html}</div>`;
  if (!d.open) d.showModal(); settle(); d.scrollTop = 0; d._c = onclose; return d;
}
export const closeSheet = () => $('#sheet').close();
{
  const d = $('#sheet');
  d.addEventListener('click', e => { if (e.target === d || e.target.closest('[data-close]')) d.close(); });
  d.addEventListener('close', () => { document.body.append($('#toast')); const f = d._c; d._c = null; f?.(); settle(); });
}
export async function ask(title, body, yes) {
  return new Promise(ok => { let r = false; const d = sheet(`<h2>${esc(title)}</h2><p>${esc(body)}</p><div class="row"><button class="b" data-close>취소</button><button class="b p" id="yes">${esc(yes)}</button></div>`, {onclose: () => ok(r)}); $('#yes', d).onclick = () => { r = true; d.close(); }; });
}
export async function saveFile(name, blob) {
  const dl = window.claude?.use && await window.claude.use('downloads');
  if (dl) { try { await dl.save({filename: name, data: blob}); toast('저장했어요'); } catch (e) { if (e.code !== 'declined') toast(e.code === 'host_unavailable' ? '이 앱에서는 저장할 수 없어요. 브라우저에서 열어 주세요.' : '저장하지 못했어요'); } return; }
  const f = new File([blob], name, {type: blob.type});
  if (blob.type.startsWith('image/') && navigator.canShare?.({files: [f]})) { try { await navigator.share({files: [f]}); } catch {} return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); toast('저장했어요');
}
export async function copy(t) {
  try { await navigator.clipboard.writeText(t); toast('복사했어요'); }
  catch { sheet(`<h2>아래 글을 길게 눌러 복사해 주세요</h2><textarea rows="12" readonly>${esc(t)}</textarea>`); }
}

/* ---------- 뒤로 가기: 창이 열려 있으면 창을, 책이 펼쳐져 있으면 책을 닫는다 ----------
   열린 겹의 수만큼 방문 기록을 쌓아 두고, 둘이 어긋나면 한 번에 하나씩 맞춘다. */
let shut = null, wait = 0, st;
const depth = () => (shut ? 1 : 0) + ($('#sheet').open ? 1 : 0), at = () => history.state?.l || 0;
export const readerLayer = f => { shut = f; settle(); };
function settle() {
  clearTimeout(st); st = setTimeout(() => {
    if (Date.now() < wait) return settle();
    const w = depth(), h = at();
    if (w > h) { history.pushState({l: h + 1}, ''); settle(); }
    else if (w < h) { wait = Date.now() + 800; history.go(w - h); }
  }, 30);
}
addEventListener('popstate', () => {
  if (wait) { wait = 0; settle(); return; }
  if (depth() > at()) { if ($('#sheet').open) $('#sheet').close(); else shut?.(); }
  settle();
});
settle();
