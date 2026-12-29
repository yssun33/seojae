// 기기에 있는 목소리로 읽기
const SS = window.speechSynthesis;
export const canSpeak = !!SS && !!window.SpeechSynthesisUtterance;
let run = 0, watch;
export const voices = () => canSpeak ? SS.getVoices().filter(v => /^ko/i.test(v.lang)).sort((a, b) => b.localService - a.localService) : [];
export const onVoices = f => canSpeak && SS.addEventListener?.('voiceschanged', f);
// 긴 문장은 쉼표나 빈칸에서 나눈다(일부 기기는 긴 문장을 읽다가 멈춘다)
export function chunks(t, max = 140) {
  const out = []; while (t.length > max) { let i = Math.max(t.lastIndexOf(',', max), t.lastIndexOf('、', max)); if (i < 40) i = t.lastIndexOf(' ', max); if (i < 40) i = max; out.push(t.slice(0, i + 1).trim()); t = t.slice(i + 1).trim(); } if (t) out.push(t); return out;
}
export function stop() { run++; clearInterval(watch); if (canSpeak) SS.cancel(); }
// 누른 순간에 소리를 열어 둔다(아이패드는 누른 직후에만 소리를 허락한다)
export function unlock() { if (canSpeak && !SS.speaking) { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; SS.speak(u); } }
export function say(text, {voice, rate = 1, gap = 0}, done, fail) {
  stop(); const me = run, q = chunks(text.replace(/[〈〉《》「」『』]/g, ' ').replace(/https?:\/\/\S+/g, '링크'));
  const next = () => {
    if (me !== run) return; clearInterval(watch);
    const t = q.shift(); if (t === undefined) return done();
    if (!/[\p{L}\p{N}]/u.test(t)) return next();
    const u = new SpeechSynthesisUtterance(t), v = voices().find(x => x.voiceURI === voice) || (/[가-힣]/.test(t) ? voices()[0] : null);
    if (v) u.voice = v; u.lang = v?.lang || (/[가-힣]/.test(t) ? 'ko-KR' : 'en-US'); u.rate = rate;
    let fin = false, idle = 0; const end = () => { if (!fin && me === run) { fin = true; next(); } };
    u.onend = end;
    u.onerror = e => { if (me !== run || fin) return; if (e.error === 'interrupted' || e.error === 'canceled') return; fin = true; clearInterval(watch); fail(e.error); };
    // 끝났다는 신호를 주지 않는 기기를 위한 확인
    watch = setInterval(() => { idle = SS.speaking || SS.pending ? 0 : idle + 1; if (idle > 3) end(); }, 700);
    SS.speak(u); window.__u = u;
  };
  setTimeout(next, gap);
}
