// Replays REAL recorded takes through the segmenter as if they came from the camera.
// node replay_test.js <dataset folder made by merge_check.py> [model folder]
// Note: the model was trained on these takes, so accuracy here is optimistic. This test checks the TIMING logic
// (when a letter/word is declared, no duplicates, no ghost letters inside words), not generalisation.
const fs = require('fs'), path = require('path'), E = require('./engine.js');
const DS = process.argv[2], MD = process.argv[3] || '../model/';
const models = { static: JSON.parse(fs.readFileSync(MD + 'static_model.json')), motion: JSON.parse(fs.readFileSync(MD + 'motion_model.json')) };
function npy(p) { const b = fs.readFileSync(p), hl = b.readUInt16LE(8), h = b.slice(10, 10 + hl).toString(), m = /\((\d+), (\d+)\)/.exec(h); const T = +m[1], D = +m[2]; const a = new Float32Array(b.buffer.slice(b.byteOffset + 10 + hl, b.byteOffset + 10 + hl + T * D * 4)); return { T, D, a }; }
const idx = fs.readFileSync(path.join(DS, 'index.csv'), 'utf8').trim().split('\n').slice(1).map(l => { const c = l.split(','); return { file: c[0], label: c[2], mode: c[4], hands: +c[5] }; });
const byLabel = {}; idx.forEach(r => (byLabel[r.label] = byLabel[r.label] || []).push(r));
function frames(rec, t0, opt) {          // -> [{t, slots, pose}] shifted to start at t0 (seconds)
  const { T, D, a } = npy(path.join(DS, rec.file)), out = [], base = a[0];
  for (let i = 0; i < T; i++) {
    const r = a.subarray(i * D, (i + 1) * D), tt = (r[0] - base) / 1000;
    if (opt && opt.skip && tt < opt.skip) continue;
    if (opt && opt.keep && tt > (opt.skip || 0) + opt.keep) break;
    const sl = [null, null];[1, 129].forEach((o, k) => { if (r[o] === 1) sl[k] = { norm: Float32Array.from(r.subarray(o + 2, o + 65)), world: Float32Array.from(r.subarray(o + 65, o + 128)) }; });
    out.push({ t: t0 + tt - (opt && opt.skip || 0), stat: rec.mode === 'static', slots: sl, pose: r[257] === 1 ? Float32Array.from(r.subarray(258, 358)) : null });
  }
  if (!out.length || !out[0].stat) return out;       // letters were saved at 10 frames/s: repeat frames to the 24 fps a camera gives
  const up = []; for (let i = 0; i < out.length; i++) { const end = i + 1 < out.length ? out[i + 1].t : out[i].t + 0.1; for (let u = out[i].t; u < end - 1e-6; u += 1 / 24) up.push(Object.assign({}, out[i], { t: u })); } return up;
}
function crop(fr) {   // keep from slightly before the first fast movement to slightly after the last one
  const P = fr.map(f => { const h = f.slots[0] || f.slots[1]; return h ? [h.norm[0], h.norm[1], h.norm[24], h.norm[25], h.norm[60], h.norm[61]] : null; });
  const sp = P.map((p, i) => i && p && P[i - 1] ? Math.hypot(...p.map((v, k) => v - P[i - 1][k])) : 0), mx = Math.max(...sp);
  let a = sp.findIndex(v => v > 0.25 * mx), b = sp.length - 1 - [...sp].reverse().findIndex(v => v > 0.25 * mx);
  a = Math.max(0, a - 4); b = Math.min(fr.length - 1, b + 4);
  const t0 = fr[a].t; return fr.slice(a, b + 1).map(f => Object.assign({}, f, { t: f.t - t0 }));
}
function run(seq, cfg) {          // seq: [{rec, opt, gap}] -> tokens per sentence
  const eng = new E.Engine(models, cfg || {}), toks = [], unsure = [], allFrames = []; let t = 1, last = 0, lastW = null;
  const feed = fr => { allFrames.push(fr); if (process.env.ST && fr.t > 5.8 && fr.t < 9 && Math.round(fr.t * 24) % 5 === 0) console.log('   st', fr.t.toFixed(2), JSON.stringify(eng.status), 'hands', !!fr.slots[0], 'segEnd', eng.segEnd.toFixed(2), 'tokens', eng.tokens.join(',')); eng.push(fr.slots, fr.pose, fr.t * 1000).forEach(e => { if (e.type === 'sentence') toks.push(e.tokens.join(' ')); else if (e.type === 'unsure') unsure.push(e.best); if (process.env.DBG) console.log(' ', fr.t.toFixed(2), JSON.stringify(Object.assign({}, e, { alts: undefined }))); }); last = fr.t; };
  seq.forEach(it => {
    let fs_ = frames(it.rec, 0, it.opt); if (it.crop) fs_ = crop(fs_);
    if (it.anchor && lastW && fs_.length && fs_[0].slots[0]) {   // signer keeps the hand in the same place between signs
      const w0 = fs_[0].slots[0].norm, dx = lastW[0] - w0[0], dy = lastW[1] - w0[1];
      fs_ = fs_.map(f => ({ t: f.t, stat: f.stat, pose: f.pose, slots: f.slots.map(h => { if (!h) return h; const n = Float32Array.from(h.norm); for (let k = 0; k < 21; k++) { n[3 * k] += dx; n[3 * k + 1] += dy; } return { norm: n, world: h.world }; }) }));
    }
    { const lf = fs_[fs_.length - 1]; if (lf && lf.slots[0]) lastW = [lf.slots[0].norm[0], lf.slots[0].norm[1]]; } fs_ = fs_.map(f => Object.assign({}, f, { t: f.t + t })); fs_.forEach(feed); t = last + 1 / 24;
    for (let g = 0; g < (it.gap || 0) * 24; g++) { feed({ t: t, slots: [null, null], pose: null }); t += 1 / 24; }
  });
  for (let g = 0; g < 4 * 24; g++) { feed({ t: t, slots: [null, null], pose: null }); t += 1 / 24; }   // hands down, long pause
  run.last = allFrames;
  return { text: toks.join(' | '), unsure };
}
if (process.env.LET) {   // debug a letter: what does the engine see while it is held?
  idx.filter(x => x.label === process.env.LET).slice(0, 8).forEach(rec => {
    const eng = new E.Engine(models, { mode: 'letters' }); let tt = 1, best = null, ext = 0;
    frames(rec, 1, { skip: 0.5, keep: 0.9 }).forEach(fr => { eng.push(fr.slots, fr.pose, fr.t * 1000); const s = eng.status; if (s.letter) best = s.letter + ' ' + s.conf.toFixed(2) + ' hold ' + s.hold.toFixed(1); });
    console.log(rec.file, 'frames', frames(rec, 1, { skip: 0.5, keep: 0.9 }).length, '->', best, 'tokens', eng.tokens.join(''));
  }); process.exit(0);
}
// ---- test 1: each take alone
let ok = 0, n = 0, bad = {};
const cfg = {};
const modeFor = rec => (rec.mode === 'static' || rec.label === 'J' || rec.label === 'Z') ? { mode: 'letters' } : { mode: 'auto' };
Object.keys(byLabel).forEach(lab => byLabel[lab].forEach(rec => {
  const r = run([{ rec, gap: 0.3 }], modeFor(rec)); n++;
  if (r.text === lab) ok++; else (bad[lab] = bad[lab] || []).push(r.text || '(nothing)' + (r.unsure.length ? ' unsure:' + r.unsure : ''));
}));
console.log(`TEST 1 single takes (full recording): ${ok}/${n} = ${(100 * ok / n).toFixed(1)}%`);
Object.keys(bad).forEach(k => console.log('   ' + k + ' -> ' + bad[k].join(' ; ')));
// ---- test 2: letters held only ~0.9 s (a realistic live hold), taken from the middle of the recording
ok = 0; n = 0; bad = {};
idx.filter(r => r.mode === 'static').forEach(rec => { const r = run([{ rec, opt: { skip: 0.5, keep: 0.9 }, gap: 0.3 }], { mode: 'letters' }); n++; if (r.text === rec.label) ok++; else (bad[rec.label] = bad[rec.label] || []).push(r.text || '(nothing)'); });
console.log(`TEST 2 letters held 0.9 s: ${ok}/${n} = ${(100 * ok / n).toFixed(1)}%`);
Object.keys(bad).forEach(k => console.log('   ' + k + ' -> ' + bad[k].join(' ; ')));
// ---- test 3: a spelled name between words, no gap and short gaps
const P = lab => byLabel[lab][1] || byLabel[lab][0];
const steady = rec => { const f = frames(rec, 0, { skip: 0.5, keep: 0.9 }).map(x => x.slots[0] ? [x.slots[0].norm[0], x.slots[0].norm[1], x.slots[0].norm[24], x.slots[0].norm[25]] : [0, 0, 0, 0]); let s = 0; for (let k = 0; k < 4; k++) { const v = f.map(a => a[k]); s += (Math.max(...v) - Math.min(...v)); } return s; };
const H = lab => ({ rec: byLabel[lab].slice().sort((a, b) => steady(a) - steady(b))[0], opt: { skip: 0.5, keep: 0.9 } });   // a deliberate, steady hold
const word = (lab, gap) => ({ rec: P(lab), gap, crop: true, anchor: lab === 'J' });
function name(letters, gap) { return letters.split('').map(c => c === 'J' || c === 'Z' ? word(c, gap) : Object.assign(H(c), { gap, anchor: true })); }
(process.env.ONLYGAP ? [['dbg', +process.env.ONLYGAP]] : [['MY NAME J H A N V I (no gap)', 0], ['MY NAME J H A N V I (0.25 s gaps)', 0.25]]).forEach(([title, gap]) => {
  const r = run([word('MY', gap), word('NAME', gap)].concat(name('JHANVI', gap)), cfg);
  console.log('TEST 3', title, '=>', r.text, r.unsure.length ? ' unsure:' + r.unsure : '');
});
const r4 = run([word('HELLO', 0.3), word('HOW', 0.3), word('YOU', 0.3)], cfg); console.log('TEST 4 HELLO HOW YOU =>', r4.text);
const r5 = run([word('LOVE', 0.3), word('YOU', 0.3), word('BEAUTIFUL', 0.3)], cfg); console.log('TEST 5 LOVE YOU BEAUTIFUL =>', r5.text);
const r6 = run([word('SORRY', 2.0), word('WHAT', 0.3)], cfg); console.log('TEST 6 SORRY (pause) WHAT =>', r6.text);

if (process.env.EXPORT) {   // frames for the browser test: a sentence, then a pause
  const out = {};
  const seqs = { name: [word('HELLO', 0.3), word('MY', 0.3), word('NAME', 0.3)].concat(name('JHANVI', 0.25)), love: [word('LOVE', 0.3), word('YOU', 0.3)], q: [word('HOW', 0.3), word('YOU', 0.3)] };
  Object.keys(seqs).forEach(k => { run(seqs[k], { mode: 'auto' }); out[k] = run.last.map(f => ({ t: f.t * 1000, s: f.slots.map(h => h && { n: Array.from(h.norm), w: Array.from(h.world) }), p: f.pose && Array.from(f.pose) })); });
  fs.writeFileSync(process.env.EXPORT, JSON.stringify(out)); console.log('exported', Object.keys(out).map(k => k + ':' + out[k].length).join(' '));
}
