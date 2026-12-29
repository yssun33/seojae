// 기기에 있는 목소리나 AI 목소리로 읽기
import * as ai from './ai.js';
const SS = window.speechSynthesis;
export const canSpeak = !!SS && !!window.SpeechSynthesisUtterance;
let run = 0, watch;
export const voices = () => canSpeak ? SS.getVoices().filter(v => /^ko/i.test(v.lang)).sort((a, b) => fine(b) - fine(a) || b.localService - a.localService) : [];
const fine = v => navigator.onLine !== false && /natural|neural/i.test(v.name) ? 1 : 0;      // 엣지의 자연스러운 음성을 먼저
export const isAi = v => !!v?.startsWith('ai:') && ai.ready && !down;
let down = false; export const revive = () => { down = false; };      // AI 목소리가 안 되면 이번에는 기기 목소리로 읽는다
let au = null, url = null; const HUSH = 'data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQIAAAAAAA==';
const sound = () => au ||= Object.assign(new Audio(), {preload: 'auto'});
const tidy = t => t.replace(/[〈〉《》「」『』]/g, ' ').replace(/https?:\/\/\S+/g, '링크');
const parts = t => chunks(tidy(t), 90).filter(q => /[\p{L}\p{N}]/u.test(q));
export function prepare(ts, voice) { if (isAi(voice)) ai.prepare(ts.flatMap(parts), ai.index(voice)); }
function sayAi(text, {voice, rate, gap, busy, lose, at}, done, fail) {
  stop(); const me = run, v = ai.index(voice), q = parts(text), a = sound(), all = q.reduce((n, x) => n + x.length, 0) || 1; let past = 0;
  let now = ''; const lost = e => { console.error(e); down = true; lose?.(ai.trouble || e.message); const b = past / all; say([now, ...q].join(' '), {rate, gap, at: x => at?.(b + (1 - b) * x)}, done, fail); };
  const next = async () => {
    if (me !== run) return; const t = now = q.shift(); if (t === undefined) return gap ? setTimeout(() => me === run && done(), gap) : done();
    const late = setTimeout(() => me === run && busy?.(true), 250);
    try {
      const b = await ai.get(t, v); clearTimeout(late); if (me !== run) return; busy?.(false); if (q[0]) ai.get(q[0], v).catch(() => {});
      if (url) URL.revokeObjectURL(url); a.src = url = URL.createObjectURL(b); a.preservesPitch = true; a.defaultPlaybackRate = a.playbackRate = rate;
      clearInterval(prog); prog = setInterval(() => { if (me !== run) return clearInterval(prog); if (a.duration) at?.((past + t.length * Math.min(1, a.currentTime / a.duration)) / all); }, 150);
      a.onended = () => { past += t.length; next(); }; a.onerror = () => { if (me === run) lost(Error('audio ' + (a.error?.code || ''))); }; await a.play();
    } catch (e) { clearTimeout(late); if (me !== run || e.name === 'AbortError') return; busy?.(false); e.name === 'NotAllowedError' ? fail('not-allowed') : lost(e); }
  };
  next();
}
export const onVoices = f => canSpeak && SS.addEventListener?.('voiceschanged', f);
// 긴 문장은 쉼표나 빈칸에서 나눈다(일부 기기는 긴 문장을 읽다가 멈춘다)
export function chunks(t, max = 140) {
  const out = []; while (t.length > max) { let i = Math.max(t.lastIndexOf(',', max), t.lastIndexOf('、', max)); if (i < 40) i = t.lastIndexOf(' ', max); if (i < 40) i = max; out.push(t.slice(0, i + 1).trim()); t = t.slice(i + 1).trim(); } if (t) out.push(t); return out;
}
let prog, cps = 6.5;                                     // cps: 1배로 1초에 읽는 글자 수(들으면서 맞춰 간다)
export function stop() { run++; clearInterval(watch); clearInterval(prog); ai.release(); if (canSpeak) SS.cancel(); if (au) { au.onended = au.onerror = null; au.pause(); } }
// 누른 순간에 소리를 열어 둔다(아이패드는 누른 직후에만 소리를 허락한다)
export function unlock() { if (ai.ready && !au) { sound().src = HUSH; au.play().catch(() => {}); } if (canSpeak && !SS.speaking) { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; SS.speak(u); } }
export function say(text, {voice, rate = 1, gap = 0, busy, lose, at}, done, fail) {
  if (isAi(voice)) return sayAi(text, {voice, rate, gap, busy, lose, at}, done, fail);
  stop(); const me = run, q = chunks(tidy(text)), all = q.reduce((n, x) => n + x.length, 0) || 1; let past = 0;
  const next = () => {
    if (me !== run) return; clearInterval(watch); clearInterval(prog);
    const t = q.shift(); if (t === undefined) return done();
    if (!/[\p{L}\p{N}]/u.test(t)) return next();
    const u = new SpeechSynthesisUtterance(t), v = voices().find(x => x.voiceURI === voice) || (/[가-힣]/.test(t) ? voices()[0] : null);
    if (v) u.voice = v; u.lang = v?.lang || (/[가-힣]/.test(t) ? 'ko-KR' : 'en-US'); u.rate = rate;
    let fin = false, idle = 0, t0 = Date.now(), c0 = 0; const end = () => { if (!fin && me === run) { fin = true; const s = (Date.now() - t0) / 1000 * rate; if (!c0 && t.length > 20 && s > 1) cps = Math.max(3, Math.min(12, cps * .6 + t.length / s * .4)); past += t.length; next(); } };
    // 어디쯤 읽는지: 낱말마다 알려 주는 기기는 그것으로, 아니면 속도로 짐작한다
    u.onstart = () => { t0 = Date.now(); }; u.onboundary = e => { if (e.charIndex > 0) { c0 = e.charIndex; t0 = Date.now(); } };
    prog = setInterval(() => { if (me === run) at?.((past + Math.min(t.length, c0 + (Date.now() - t0) / 1000 * cps * rate)) / all); }, 150);
    u.onend = end;
    u.onerror = e => { if (me !== run || fin) return; if (e.error === 'interrupted' || e.error === 'canceled') return; fin = true; clearInterval(watch); fail(e.error); };
    // 끝났다는 신호를 주지 않는 기기를 위한 확인
    watch = setInterval(() => { idle = SS.speaking || SS.pending ? 0 : idle + 1; if (idle > 3) end(); }, 700);
    SS.speak(u); window.__u = u;
  };
  setTimeout(next, gap);
}
