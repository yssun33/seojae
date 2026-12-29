// AI 목소리 만들기: 화면이 멈추지 않도록 따로 돈다. 글과 소리는 기기 밖으로 나가지 않는다
import * as ort from '../vendor/ort.js';
// 엔진은 4GB 자리를 한꺼번에 잡으려 하는데 핸드폰에서는 거절되기도 한다. 실제로는 250MB쯤 쓰므로 작게 잡는다
const Mem = WebAssembly.Memory;
WebAssembly.Memory = function (o) {
  if (!o.shared || o.maximum < 65536) return new Mem(o);
  let er; for (const maximum of [16384, 8192, 6144, 5120]) try { return new Mem({...o, maximum}); } catch (e) { er = e; } throw er;
};
WebAssembly.Memory.prototype = Mem.prototype;
const SR = 44100; let S, cfg, ix, vb;
const T = (type, data, dims) => new ort.Tensor(type, data, dims);
function clean(t) {
  t = t.normalize('NFKD').replace(/[–—‑―]/g, '-').replace(/[“”]/g, '"').replace(/[‘’´`]/g, "'").replace(/[[\]|/#→←_]/g, ' ').replace(/\s+([,.!?;:'])/g, '$1').replace(/\s+/g, ' ').trim();
  if (!/[.!?;:,'")\]}…]$/.test(t)) t += '.';
  const l = /[\u1100-\u11ff]/.test(t) ? 'ko' : 'en'; return `<${l}>${t}</${l}>`;
}
async function make({text, v, steps}) {
  const s = [...clean(text)].filter(c => ix[c.charCodeAt(0)] >= 0).join(''), n = s.length, ids = T('int64', BigInt64Array.from({length: n}, (_, i) => BigInt(ix[s.charCodeAt(i)] ?? -1)), [1, n]), tm = T('float32', new Float32Array(n).fill(1), [1, 1, n]);
  const ttl = T('float32', new Float32Array(vb, 48 + v * 51200, 12800), [1, 50, 256]), dp = T('float32', new Float32Array(vb, 48 + 512000 + v * 512, 128), [1, 8, 16]);
  const dur = (await S['duration_predictor.onnx'].run({text_ids: ids, style_dp: dp, text_mask: tm})).duration.data[0] / 1.05;
  const emb = (await S['text_encoder.onnx'].run({text_ids: ids, style_ttl: ttl, text_mask: tm})).text_emb;
  const z = cfg.ttl.chunk_compress_factor, D = cfg.ttl.latent_dim * z, len = Math.ceil(dur * SR / (cfg.ae.base_chunk_size * z)), lm = T('float32', new Float32Array(len).fill(1), [1, 1, len]);
  let x = T('float32', Float32Array.from({length: D * len}, () => Math.sqrt(-2 * Math.log(Math.max(1e-4, Math.random()))) * Math.cos(2 * Math.PI * Math.random())), [1, D, len]);
  for (let k = 0; k < steps; k++) x = (await S['vector_estimator.onnx'].run({noisy_latent: x, text_emb: emb, style_ttl: ttl, latent_mask: lm, text_mask: tm, current_step: T('float32', [k], [1]), total_step: T('float32', [steps], [1])})).denoised_latent;
  const w = (await S['vocoder.onnx'].run({latent: x})).wav_tts.data, m = Math.min(w.length, Math.floor(dur * SR)), tail = Math.floor(SR * (/[.!?…]["')\]]*<\/..>$/.test(s) ? .28 : .1));
  // WAV로 묶는다
  const b = new ArrayBuffer(44 + (m + tail) * 2), h = new DataView(b), a = new Int16Array(b, 44), str = (o, q) => [...q].forEach((c, i) => h.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); h.setUint32(4, b.byteLength - 8, true); str(8, 'WAVEfmt '); h.setUint32(16, 16, true); h.setUint16(20, 1, true); h.setUint16(22, 1, true); h.setUint32(24, SR, true); h.setUint32(28, SR * 2, true); h.setUint16(32, 2, true); h.setUint16(34, 16, true); str(36, 'data'); h.setUint32(40, a.length * 2, true);
  for (let i = 0; i < m; i++) a[i] = Math.max(-1, Math.min(1, w[i])) * 32767;
  return {buf: b, dur};
}
onmessage = async ({data: d}) => {
  try {
    if (d.init) {
      const f = async n => { const r = await (await caches.open(d.cache)).match(new URL('/ai/' + n, location.origin).href); if (!r) throw Error('missing ' + n); return r.arrayBuffer(); };
      ort.env.wasm.numThreads = self.crossOriginIsolated && !d.safe ? Math.min(d.small ? 2 : 4, navigator.hardwareConcurrency || 1) : 1; ort.env.wasm.wasmBinary = await f('ort.wasm');
      S = {}; for (const n of d.models) S[n] = await ort.InferenceSession.create(new Uint8Array(await f(n)), {executionProviders: ['wasm'], enableCpuMemArena: false, enableMemPattern: false}).catch(e => { throw Error(n + ' ' + (e?.message || e)); });
      cfg = JSON.parse(new TextDecoder().decode(await f('tts.json'))); ix = new Int32Array(await f('unicode_indexer.bin')); vb = await f('voice.bin'); return postMessage({id: d.id});
    }
    const t = performance.now(), r = await make(d); postMessage({id: d.id, ...r, ms: performance.now() - t}, [r.buf]);
  } catch (e) { postMessage({id: d.id, err: String(e?.message || e)}); }
};
