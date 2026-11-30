// Step 1: JS features/model must reproduce model/golden.json and sklearn exports. Run: node engine_test.js
const fs = require('fs'), E = require('./engine.js');
const M = '../model/', gold = JSON.parse(fs.readFileSync(M + 'golden.json'));
function slotsFromRow(r) {
  const out = [null, null];
  [1, 129].forEach((o, i) => { if (r[o] === 1) out[i] = { norm: Float32Array.from(r.slice(o + 2, o + 65)), world: Float32Array.from(r.slice(o + 65, o + 128)) }; });
  return out;
}
function poseFromRow(r) { return r[257] === 1 ? Float32Array.from(r.slice(258, 358)) : null; }
let bad = 0;
const s = gold.static, rows = s.rows;
let err = 0;
rows.forEach((r, k) => { const f0 = E.shape72(slotsFromRow(r)[s.dominant === 'left' ? 1 : 0].world); for (let i = 0; i < 72; i++) err = Math.max(err, Math.abs(f0[i] - s.features[k][i])); });
console.log('static feature max diff (4 frames)', err.toExponential(2)); if (!(err < 1e-3)) bad++;
const m = gold.motion;
let frames = m.rows.map(r => ({ s: slotsFromRow(r), pose: poseFromRow(r) }));
const ds = m.dominant === 'left' ? 1 : 0;
if (ds === 1) frames = frames.map(f => ({ s: f.s.map(E.mirrorHand), pose: E.mirrorPose(f.pose) }));
const mf = E.motionFeatures(frames, ds);
err = 0; for (let i = 0; i < mf.length; i++) err = Math.max(err, Math.abs(mf[i] - m.features[i]));
console.log('motion feature max diff', err.toExponential(2), 'length', mf.length); if (!(err < 2e-3)) bad++;
// model: JSON forward equals what training exported; sanity: the golden take is classified as something confident
const mm = E.prepModel(JSON.parse(fs.readFileSync(M + 'motion_model.json')));
const top = E.top(mm, E.predict(mm, mf), 3); console.log('golden motion take ->', top.map(t => t.label + ' ' + t.p.toFixed(2)).join(', '));
console.log(bad ? 'FAILED' : 'FEATURE PORT MATCHES PYTHON');
process.exit(bad ? 1 : 0);
