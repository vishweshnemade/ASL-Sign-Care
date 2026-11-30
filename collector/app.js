/* SignBridge data collector. Records hand + upper-body landmarks (never video) for training.
 * Same MediaPipe pipeline as the future live app, so training data and live data match.
 * Add ?mock=1 to the address to run with synthetic landmarks (used for testing, no camera needed). */
'use strict';

const V = window.VOCAB;
const Qs = new URLSearchParams(location.search);
const MOCK = Qs.has('mock');
const SET = JSON.parse(JSON.stringify(V.settings));
if (Qs.has('cd')) SET.countdownSec = +Qs.get('cd');
if (Qs.has('hold')) SET.holdSec = +Qs.get('hold');
if (Qs.has('settle')) SET.settleSec = +Qs.get('settle');

/* ---------- row layout (one row = one video frame) ----------
 * col 0            : time in ms since the take started
 * cols 1..128      : hand slot 0 = signer's RIGHT hand  [present, score, 21x(x,y,z) image, 21x(x,y,z) world]
 * cols 129..256    : hand slot 1 = signer's LEFT hand   (same layout)
 * col 257          : body present
 * cols 258..357    : body landmarks 0..24, each (x, y, z, visibility)                                   */
const OFF0 = 1, OFF1 = 129, OFFP = 257, PN = 25, D = 358;
const HC = [[0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],[9,13],[13,14],[14,15],[15,16],[13,17],[17,18],[18,19],[19,20],[0,17]];
const PC = [[11,12],[11,13],[13,15],[12,14],[14,16],[15,19],[16,20],[15,17],[16,18],[11,23],[12,24],[23,24]];
const CUES = {
  static: ['Normal position', 'Slightly closer to the camera', 'Slightly farther from the camera', 'Tilt your hand a little to the left',
           'Tilt your hand a little to the right', 'Move a bit to the left side of the frame', 'Move a bit to the right side of the frame', 'Relax your fingers, natural shape'],
  motion: ['Normal speed', 'Slightly closer to the camera', 'Slightly farther from the camera', 'A little slower',
           'A little faster', 'Move a bit to the left side of the frame', 'Move a bit to the right side of the frame', 'Normal speed, relaxed']
};

const ITEMS = V.letters.map(x => Object.assign({ group: 'letter' }, x)).concat(V.words.map(x => Object.assign({ group: 'word' }, x)))
  .map(it => Object.assign({ hands: 1, desc: '', trail: null }, it,
    { seconds: it.seconds || (it.mode === 'motion' ? (+Qs.get('mot') || 2.5) : SET.holdSec) }));

const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 24);
const fileLabel = l => l.replace(/[^A-Za-z0-9]+/g, '_');
function fnv(str) { let h = 0x811c9dc5; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(16).padStart(8, '0'); }
const VOCAB_HASH = fnv(JSON.stringify(V));

/* ---------- state ---------- */
const S = {
  tab: 'setup', member: { name: '', dom: 'right', takes: SET.takesPerItem, id: '' },
  cur: 0, running: false, run: 0, phase: 'idle', rec: null,
  calib: { done: false, mode: 'label', rightLabel: null, busy: '' , note: ''},
  camStatus: 'off', camError: '', fps: 0, frame: null, takes: [], last: null, calibCollect: null,
  reviewLabel: 'A', memWarn: false
};
try { const m = JSON.parse(localStorage.getItem('sb_member') || 'null'); if (m) Object.assign(S.member, m); } catch (e) {}

/* ---------- storage (IndexedDB, autosave after every accepted take) ---------- */
const DB = {
  db: null, mem: new Map(), useMem: false,
  async open() {
    try {
      this.db = await new Promise((res, rej) => {
        const r = indexedDB.open('signbridge-collector', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('takes', { keyPath: 'id' });
        r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
      });
    } catch (e) { this.useMem = true; S.memWarn = true; }
  },
  store(mode) { return this.db.transaction('takes', mode).objectStore('takes'); },
  wrap(req) { return new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); }); },
  put(rec) { if (this.useMem) { this.mem.set(rec.id, rec); return Promise.resolve(); } return this.wrap(this.store('readwrite').put(rec)); },
  all() { if (this.useMem) return Promise.resolve([...this.mem.values()]); return this.wrap(this.store('readonly').getAll()); },
  del(id) { if (this.useMem) { this.mem.delete(id); return Promise.resolve(); } return this.wrap(this.store('readwrite').delete(id)); },
  clear() { if (this.useMem) { this.mem.clear(); return Promise.resolve(); } return this.wrap(this.store('readwrite').clear()); }
};

/* ---------- .npy and .zip writers (no libraries needed) ---------- */
function toNpy(f32, T, Dn) {
  const header = "{'descr': '<f4', 'fortran_order': False, 'shape': (" + T + ", " + Dn + "), }";
  const pad = (64 - ((10 + header.length + 1) % 64)) % 64;
  const hdr = header + ' '.repeat(pad) + '\n';
  const buf = new Uint8Array(10 + hdr.length + f32.byteLength);
  buf.set([0x93, 0x4e, 0x55, 0x4d, 0x50, 0x59, 1, 0]);
  new DataView(buf.buffer).setUint16(8, hdr.length, true);
  buf.set(new TextEncoder().encode(hdr), 10);
  buf.set(new Uint8Array(f32.buffer, f32.byteOffset, f32.byteLength), 10 + hdr.length);
  return buf;
}
const CRC_T = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(b) { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC_T[(c ^ b[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
function zipStore(files) {
  const enc = new TextEncoder(), parts = [], cen = []; let off = 0;
  const d = new Date(), dtime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), ddate = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  for (const f of files) {
    const nm = enc.encode(f.name), crc = crc32(f.data), sz = f.data.length, h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
    h.setUint16(10, dtime, true); h.setUint16(12, ddate, true); h.setUint32(14, crc, true); h.setUint32(18, sz, true); h.setUint32(22, sz, true);
    h.setUint16(26, nm.length, true); h.setUint16(28, 0, true);
    parts.push(new Uint8Array(h.buffer), nm, f.data); cen.push({ nm, crc, sz, off }); off += 30 + nm.length + sz;
  }
  const cdStart = off;
  for (const c of cen) {
    const h = new DataView(new ArrayBuffer(46));
    h.setUint32(0, 0x02014b50, true); h.setUint16(4, 20, true); h.setUint16(6, 20, true); h.setUint16(8, 0x0800, true); h.setUint16(10, 0, true);
    h.setUint16(12, dtime, true); h.setUint16(14, ddate, true); h.setUint32(16, c.crc, true); h.setUint32(20, c.sz, true); h.setUint32(24, c.sz, true);
    h.setUint16(28, c.nm.length, true); h.setUint32(42, c.off, true);
    parts.push(new Uint8Array(h.buffer), c.nm); off += 46 + c.nm.length;
  }
  const e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, cen.length, true); e.setUint16(10, cen.length, true); e.setUint32(12, off - cdStart, true); e.setUint32(16, cdStart, true);
  parts.push(new Uint8Array(e.buffer));
  return new Blob(parts, { type: 'application/zip' });
}

/* ---------- frames ---------- */
const hsize = n => Math.hypot(n[0] - n[27], n[1] - n[28]) || 1e-6;   // wrist (0) to middle-finger base (9), image coordinates
function assignSlots(hands) {
  const s = [null, null];
  if (hands.length === 1) {
    const h = hands[0];
    const slot = S.calib.mode === 'label' ? (h.label === S.calib.rightLabel ? 0 : 1) : (h.norm[0] < 0.5 ? 0 : 1);
    s[slot] = h;
  } else if (hands.length >= 2) {
    const a = hands.slice(0, 2).sort((p, q) => p.norm[0] - q.norm[0]);   // raw camera image: signer's right hand is on the image-left
    if (S.calib.mode === 'label' && a[0].label !== a[1].label) { for (const h of a) s[h.label === S.calib.rightLabel ? 0 : 1] = h; }
    else { s[0] = a[0]; s[1] = a[1]; }
  }
  return s;
}
function buildRow(f, t0) {
  const r = new Float32Array(D); r[0] = f.t - t0;
  [0, 1].forEach(i => { const h = f.slots[i]; if (!h) return; const o = i ? OFF1 : OFF0; r[o] = 1; r[o + 1] = h.score; r.set(h.norm, o + 2); r.set(h.world, o + 65); });
  if (f.pose) { r[OFFP] = 1; r.set(f.pose, OFFP + 1); }
  return r;
}

/* ---------- automatic quality check ---------- */
function outside(n) { for (let k = 0; k < 21; k++) { const x = n[3 * k], y = n[3 * k + 1]; if (x < 0.01 || x > 0.99 || y < 0.01 || y > 0.99) return true; } return false; }
function median(a) { if (!a.length) return 0; const b = a.slice().sort((x, y) => x - y); return b[b.length >> 1]; }
function prepareFrames(frames, item) {
  if (item.mode !== 'static') return frames;
  const t0 = frames[0].t, out = []; let last = -1e9;
  for (const f of frames) { if (f.t - t0 < SET.settleSec * 1000) continue; if (f.t - last >= SET.staticKeepMs) { out.push(f); last = f.t; } }
  return out;
}
function evaluate(rawFrames, frames, item) {
  const q = SET.qc, reasons = [], n = frames.length, rn = rawFrames.length;
  if (rn < 5 || n < 3) return { ok: false, reasons: ['Almost no frames were captured. Is the camera running?'], m: { frames: rn } };
  const dur = (rawFrames[rn - 1].t - rawFrames[0].t) / 1000, fps = (rn - 1) / Math.max(dur, 0.001);
  const need = f => item.hands === 2 ? (f.slots[0] && f.slots[1]) : (f.slots[0] || f.slots[1]);
  const handFrac = frames.filter(need).length / n;
  const outFrac = frames.filter(f => need(f) && [0, 1].some(i => f.slots[i] && outside(f.slots[i].norm))).length / n;
  const poseFrac = frames.filter(f => f.pose && f.pose[4 * 11 + 3] > 0.5 && f.pose[4 * 12 + 3] > 0.5).length / n;
  const pres = [0, 1].map(i => frames.filter(f => f.slots[i]).length), dom = pres[0] >= pres[1] ? 0 : 1;
  /* stability (static): median movement between kept frames, in hand-sizes.
     motion (motion signs): how far the wrist / fingertips travelled (bounding box, in hand-sizes), so camera jitter does not count as movement. */
  const stepArr = [], sizes = [], marks = [0, 4, 8, 12, 16, 20], box = marks.map(() => [1e9, -1e9, 1e9, -1e9]);
  for (let i = 0; i < n; i++) {
    const b = frames[i].slots[dom]; if (!b) continue; sizes.push(hsize(b.norm));
    marks.forEach((k, j) => { const x = b.norm[3 * k], y = b.norm[3 * k + 1], bx = box[j]; bx[0] = Math.min(bx[0], x); bx[1] = Math.max(bx[1], x); bx[2] = Math.min(bx[2], y); bx[3] = Math.max(bx[3], y); });
    const a = i ? frames[i - 1].slots[dom] : null; if (!a) continue;
    let s = 0; for (let k = 0; k < 21; k++) s += Math.hypot(a.norm[3 * k] - b.norm[3 * k], a.norm[3 * k + 1] - b.norm[3 * k + 1]);
    stepArr.push(s / 21 / ((hsize(a.norm) + hsize(b.norm)) / 2));
  }
  const avgSize = sizes.length ? sizes.reduce((p, c) => p + c, 0) / sizes.length : 1;
  const stab = median(stepArr), motion = sizes.length ? Math.max(...box.map(bx => Math.max(bx[1] - bx[0], bx[3] - bx[2]))) / avgSize : 0;
  if (fps < q.minFps) reasons.push('Camera is slow (' + fps.toFixed(0) + ' fps). Close other tabs or apps, then try again.');
  const minHand = item.mode === 'static' ? q.minHandFracStatic : q.minHandFracMotion;
  if (handFrac < minHand) reasons.push(item.hands === 2 ? 'Both hands must stay visible the whole time (' + Math.round(handFrac * 100) + '% of frames).' : 'Hand not visible enough (' + Math.round(handFrac * 100) + '% of frames). Keep it in view.');
  if (outFrac > q.maxOutFrac) reasons.push('A hand touched the edge of the picture. Stay inside the dashed frame.');
  if (item.group === 'word' && poseFrac < q.minPoseFrac) reasons.push('Sit back a little: head and both shoulders must be visible.');
  if (item.mode === 'static' && stab > q.maxStab) reasons.push('Hold the shape still.');
  if (item.mode === 'motion' && motion < q.minMotion) reasons.push('No clear movement detected. Perform the full sign.');
  return { ok: reasons.length === 0, reasons, m: { fps: +fps.toFixed(1), handFrac: +handFrac.toFixed(2), outFrac: +outFrac.toFixed(2), poseFrac: +poseFrac.toFixed(2), stab: +stab.toFixed(3), motion: +motion.toFixed(2), frames: n } };
}

/* ---------- landmark sources ---------- */
const video = $('#video'), ov = $('#ov'), camEl = $('#cam');
const MP_VER = '0.10.14';
const MP_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@' + MP_VER + '/+esm';
const MP_WASM = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@' + MP_VER + '/wasm';
const HAND_MODEL = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';
const POSE_MODEL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';
/* Offline mode: if the folder mediapipe/ (made by download_offline.py) is next to this page, use it and need no internet. */
const LOCAL_FILES = ['vision_bundle.mjs', 'wasm/vision_wasm_internal.js', 'wasm/vision_wasm_internal.wasm', 'hand_landmarker.task', 'pose_landmarker_lite.task'];
async function haveLocalMediaPipe() {
  try { for (const f of LOCAL_FILES) { const r = await fetch('mediapipe/' + f, { method: 'HEAD', cache: 'no-store' }); if (!r.ok) return false; } return true; } catch (e) { return false; }
}

function packReal(hr, pr, t) {
  const hands = [];
  if (hr && hr.landmarks) hr.landmarks.forEach((lm, i) => {
    const w = hr.worldLandmarks[i], hd = hr.handedness[i] && hr.handedness[i][0], norm = new Float32Array(63), world = new Float32Array(63);
    for (let k = 0; k < 21; k++) { norm[3 * k] = lm[k].x; norm[3 * k + 1] = lm[k].y; norm[3 * k + 2] = lm[k].z; world[3 * k] = w[k].x; world[3 * k + 1] = w[k].y; world[3 * k + 2] = w[k].z; }
    hands.push({ label: hd ? hd.categoryName : '?', score: hd ? hd.score : 0, norm, world });
  });
  let pose = null;
  if (pr && pr.landmarks && pr.landmarks[0]) { const p = pr.landmarks[0]; pose = new Float32Array(PN * 4); for (let k = 0; k < PN; k++) { pose[4 * k] = p[k].x; pose[4 * k + 1] = p[k].y; pose[4 * k + 2] = p[k].z; pose[4 * k + 3] = p[k].visibility == null ? 0 : p[k].visibility; } }
  return { t, hands, pose };
}
async function startReal() {
  S.camStatus = 'loading'; refreshAll();
  const stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } }, audio: false });
  video.srcObject = stream; await video.play();
  ov.width = video.videoWidth; ov.height = video.videoHeight; camEl.style.aspectRatio = video.videoWidth + '/' + video.videoHeight;
  const local = await haveLocalMediaPipe();
  S.mpSource = local ? 'local files (no internet needed)' : 'internet';
  let mp, fileset;
  try {
    mp = await import(local ? './mediapipe/vision_bundle.mjs' : MP_URL);
    fileset = await mp.FilesetResolver.forVisionTasks(local ? 'mediapipe/wasm' : MP_WASM);
  } catch (e) {
    S.camStatus = 'off'; S.camError = local ? 'The files in the mediapipe folder could not be loaded: ' + e : 'Could not load the hand-tracking library. This laptop has no internet, or the network blocks cdn.jsdelivr.net. Use a phone hotspot, or copy the "mediapipe" folder (made by download_offline.py) next to index.html to work offline.';
    refreshAll(); return;
  }
  const HAND_MODEL_USE = local ? 'mediapipe/hand_landmarker.task' : HAND_MODEL, POSE_MODEL_USE = local ? 'mediapipe/pose_landmarker_lite.task' : POSE_MODEL;
  const mk = async (Cls, model, opts) => {
    const base = delegate => Object.assign({ baseOptions: { modelAssetPath: model, delegate }, runningMode: 'VIDEO' }, opts);
    try { return await Cls.createFromOptions(fileset, base('GPU')); } catch (e) { return await Cls.createFromOptions(fileset, base('CPU')); }
  };
  let hand, pose;
  try {
    hand = await mk(mp.HandLandmarker, HAND_MODEL_USE, { numHands: 2, minHandDetectionConfidence: 0.5, minHandPresenceConfidence: 0.5, minTrackingConfidence: 0.5 });
    pose = await mk(mp.PoseLandmarker, POSE_MODEL_USE, { numPoses: 1, minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5 });
  } catch (e) {
    S.camStatus = 'off'; S.camError = (local ? 'A model file in the mediapipe folder is missing or damaged: ' : 'Could not download the hand/pose model files (needs internet, or the network blocks storage.googleapis.com): ') + e;
    refreshAll(); return;
  }
  let lastT = -1;
  const tick = () => {
    if (video.readyState >= 2 && video.currentTime !== lastT) {
      lastT = video.currentTime; const t = performance.now(); let hr = null, pr = null;
      try { hr = hand.detectForVideo(video, t); pr = pose.detectForVideo(video, t); } catch (e) { console.warn(e); }
      onFrame(packReal(hr, pr, t));
    }
    if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(tick); else requestAnimationFrame(tick);
  };
  tick();
}

/* synthetic source for testing without a camera */
const MOCK_STATE = { mode: 'normal' };
function startMock() {
  ov.width = 1280; ov.height = 720; camEl.style.aspectRatio = '16/9';
  const T = [[200,360],[150,330],[110,290],[85,250],[65,215],[150,230],[140,170],[135,125],[130,85],[195,220],[195,150],[195,100],[195,55],[240,230],[250,170],[255,125],[258,88],[280,255],[300,205],[312,170],[322,138]];
  const t0 = performance.now();
  setInterval(() => {
    const t = performance.now(), k = (t - t0) / 1000, it = ITEMS[S.cur], motion = it.mode === 'motion', md = MOCK_STATE.mode;
    const ph = motion ? k * 3.2 : 0, jx = motion ? Math.cos(ph) * 0.09 : (md === 'shake' ? Math.sin(k * 40) * 0.05 : 0), jy = motion ? Math.sin(ph) * 0.09 : 0;
    const mkHand = (cx, cy, label) => {
      const norm = new Float32Array(63), world = new Float32Array(63);
      T.forEach((p, i) => { norm[3 * i] = cx + (p[0] - 200) / 400 * 0.3 + (Math.random() - 0.5) * 0.002; norm[3 * i + 1] = cy + (p[1] - 360) / 400 * 0.3 + (Math.random() - 0.5) * 0.002; norm[3 * i + 2] = -0.02 * i / 20;
        world[3 * i] = (p[0] - 200) / 400 * 0.2; world[3 * i + 1] = (p[1] - 360) / 400 * 0.2; world[3 * i + 2] = 0; });
      return { label, score: 0.97, norm, world };
    };
    const hands = [];
    if (md !== 'nohand') {
      hands.push(mkHand(0.38 + jx, 0.55 + jy, 'Left'));
      if (it.hands === 2) hands.push(mkHand(0.62 - jx * 0.5, 0.58, 'Right'));
    }
    let pose = null;
    if (md !== 'noshoulders') {
      pose = new Float32Array(PN * 4);
      const P = { 0: [0.5, 0.3], 11: [0.62, 0.55], 12: [0.38, 0.55], 13: [0.68, 0.75], 14: [0.32, 0.75], 15: [0.66, 0.9], 16: [0.4, 0.8], 23: [0.58, 1.0], 24: [0.42, 1.0] };
      for (let i = 0; i < PN; i++) { const p = P[i] || [0.5, 0.35]; pose.set([p[0], p[1], 0, 0.95], 4 * i); }
    }
    onFrame({ t, hands, pose });
  }, 33);
}

/* ---------- per-frame handling ---------- */
const dts = [];
function onFrame(raw) {
  dts.push(raw.t); if (dts.length > 20) dts.shift();
  if (dts.length > 2) S.fps = (dts.length - 1) / ((dts[dts.length - 1] - dts[0]) / 1000);
  const frame = { t: raw.t, hands: raw.hands, slots: assignSlots(raw.hands), pose: raw.pose };
  S.frame = frame;
  if (S.rec) { if (S.rec.t0 == null) S.rec.t0 = frame.t; S.rec.frames.push(frame); }
  if (S.calibCollect && raw.hands.length === 1) { const c = S.calibCollect, l = raw.hands[0].label; c.labels[l] = (c.labels[l] || 0) + 1; c.n++; }
  drawOverlay(frame);
}
function drawOverlay(frame) {
  const g = ov.getContext('2d'), w = ov.width, h = ov.height;
  g.clearRect(0, 0, w, h);
  g.strokeStyle = 'rgba(255,255,255,.22)'; g.setLineDash([12, 9]); g.lineWidth = 3; g.strokeRect(w * .03, h * .03, w * .94, h * .94); g.setLineDash([]);
  if (!frame) return;
  if (frame.pose) {
    const p = frame.pose; g.strokeStyle = 'rgba(138,160,189,.8)'; g.lineWidth = 4; g.lineCap = 'round';
    for (const [a, b] of PC) { if (p[4 * a + 3] < 0.4 || p[4 * b + 3] < 0.4) continue; g.beginPath(); g.moveTo(p[4 * a] * w, p[4 * a + 1] * h); g.lineTo(p[4 * b] * w, p[4 * b + 1] * h); g.stroke(); }
    for (let i = 0; i < 11; i++) if (p[4 * i + 3] > 0.4) { g.fillStyle = 'rgba(138,160,189,.9)'; g.beginPath(); g.arc(p[4 * i] * w, p[4 * i + 1] * h, 4, 0, 7); g.fill(); }
  }
  frame.slots.forEach((hd, i) => {
    if (!hd) return; const n = hd.norm, col = i === 0 ? '#2dd4bf' : '#818cf8';
    g.strokeStyle = col; g.lineWidth = 4;
    for (const [a, b] of HC) { g.beginPath(); g.moveTo(n[3 * a] * w, n[3 * a + 1] * h); g.lineTo(n[3 * b] * w, n[3 * b + 1] * h); g.stroke(); }
    g.fillStyle = col; for (let k = 0; k < 21; k++) { g.beginPath(); g.arc(n[3 * k] * w, n[3 * k + 1] * h, k % 4 === 0 && k ? 6 : 4, 0, 7); g.fill(); }
  });
}

/* ---------- take flow ---------- */
const memberId = () => slug(S.member.name);
const myTakes = () => S.takes.filter(t => t.member === memberId());
const countFor = l => myTakes().filter(t => t.label === l).length;
const target = () => Math.max(1, +S.member.takes || SET.takesPerItem);
const canRecord = () => S.camStatus === 'ready' && S.calib.done && memberId().length >= 2;

function showMsg(text, kind, ms) { const m = $('#msg'); m.textContent = text; m.className = 'msg ' + (kind || ''); m.hidden = false; clearTimeout(showMsg.t); if (ms) showMsg.t = setTimeout(() => { m.hidden = true; }, ms); }
function showCd(txt, go) { const c = $('#cd'); c.textContent = txt; c.className = 'big-cd' + (go ? ' go' : ''); c.hidden = txt === ''; }

/* gen = run token. Pausing (or starting again) changes S.run, which makes every older loop stop by itself. */
async function runTake(gen) {
  const item = ITEMS[S.cur], k = countFor(item.label), cue = CUES[item.mode][k % 8];
  S.phase = 'countdown'; $('#msg').hidden = true;
  for (let c = SET.countdownSec; c > 0; c--) { showCd(String(c)); await sleep(1000); if (gen !== S.run) return; }
  showCd('GO', true); setTimeout(() => showCd(''), 450);
  const recObj = { frames: [], t0: null }; S.rec = recObj; S.phase = 'recording';
  const start = performance.now(), dur = item.seconds * 1000, bar = $('#recbar');
  bar.hidden = false;
  while (performance.now() - start < dur && gen === S.run) {
    const e = performance.now() - start; $('#recfill').style.width = Math.min(100, e / dur * 100) + '%'; $('#rectime').textContent = (e / 1000).toFixed(1) + ' / ' + item.seconds.toFixed(1) + ' s';
    await sleep(40);
  }
  const raw = recObj.frames; if (S.rec === recObj) S.rec = null; bar.hidden = true; S.phase = 'idle';
  if (gen !== S.run) return;
  const frames = prepareFrames(raw, item), res = evaluate(raw, frames, item);
  if (res.ok) {
    const t0 = frames[0].t, rows = new Float32Array(frames.length * D);
    frames.forEach((f, i) => rows.set(buildRow(f, t0), i * D));
    const idx = Math.max(0, ...myTakes().filter(t => t.label === item.label).map(t => t.idx)) + 1;
    const rec = { id: memberId() + '|' + item.label + '|' + idx, member: memberId(), label: item.label, group: item.group, mode: item.mode, hands: item.hands,
      idx, variation: cue, dom: S.member.dom, T: frames.length, rows, qc: res.m, savedAt: Date.now() };
    try { await DB.put(rec); } catch (e) { showMsg('Could not save this take (' + e + '). Export what you have now.', 'bad'); }
    S.takes.push(rec); S.last = { ok: true, label: item.label, idx, m: res.m, cue };
    showMsg('Saved ' + item.label + ' #' + idx, 'ok', 1800);
  } else {
    S.last = { ok: false, label: item.label, reasons: res.reasons, m: res.m };
    showMsg('Not saved: ' + res.reasons[0], 'bad', 3500);
  }
  refreshRecord();
}
async function runItem() {
  if (!canRecord()) { showMsg('Finish Setup first (camera, calibration, your name).', 'bad', 3000); return; }
  const gen = ++S.run; S.running = true; refreshRecord();
  while (gen === S.run) {
    if (countFor(ITEMS[S.cur].label) >= target()) break;
    await runTake(gen);
    if (gen !== S.run) return;              // paused or superseded: stopRun already refreshed the screen
    await sleep(MOCK ? 50 : 700);
    if (gen !== S.run) return;
    if (S.autoOff) break;
  }
  if (gen !== S.run) return;
  const finished = countFor(ITEMS[S.cur].label) >= target();
  S.running = false;
  if (finished) {
    const here = S.cur, nxt = nextIncomplete(here);
    if (nxt === -1) showMsg('All items are complete. Go to Export.', 'ok');
    else { S.cur = nxt; showMsg(ITEMS[here].label + ' complete. Next: ' + ITEMS[nxt].label + '. Get ready, then press Space.', 'ok'); }
  }
  refreshAll();
}
function nextIncomplete(from) { for (let i = 1; i <= ITEMS.length; i++) { const j = (from + i) % ITEMS.length; if (countFor(ITEMS[j].label) < target()) return j; } return -1; }
function stopRun() { S.run++; S.running = false; showCd(''); $('#recbar').hidden = true; S.rec = null; S.phase = 'idle'; refreshRecord(); }
async function discardLast() {
  if (S.running) return;
  const list = myTakes().filter(t => t.label === ITEMS[S.cur].label).sort((a, b) => a.savedAt - b.savedAt), t = list[list.length - 1];
  if (!t) return;
  await DB.del(t.id); S.takes = S.takes.filter(x => x.id !== t.id); showMsg('Removed ' + t.label + ' #' + t.idx, '', 1500); refreshRecord();
}
function selectItem(i) { if (S.running) return; S.cur = (i + ITEMS.length) % ITEMS.length; $('#msg').hidden = true; refreshRecord(); }

/* ---------- calibration (which label does the camera give my RIGHT hand?) ---------- */
async function calibrate(which) {
  S.calib.busy = which; S.calib.note = 'Show ONLY your ' + which.toUpperCase() + ' hand, palm to the camera, and hold still for 2 seconds…'; refreshSetup();
  S.calibCollect = { labels: {}, n: 0 }; await sleep(2500);
  const c = S.calibCollect; S.calibCollect = null;
  const e = Object.entries(c.labels).sort((a, b) => b[1] - a[1]);
  S.calib.busy = '';
  if (!e.length || c.n < 10) { S.calib.note = 'No single hand was seen. Show only one hand, palm to the camera.'; refreshSetup(); return; }
  if (e[0][1] / c.n < 0.6) { S.calib.note = 'The camera was unsure which hand it was. Try again with better light.'; refreshSetup(); return; }
  S.calib[which] = e[0][0];
  if (S.calib.right && S.calib.left) {
    if (S.calib.right !== S.calib.left) { S.calib.mode = 'label'; S.calib.rightLabel = S.calib.right; S.calib.note = 'Calibrated by hand label.'; }
    else { S.calib.mode = 'position'; S.calib.rightLabel = null; S.calib.note = 'Labels were identical, so hands will be told apart by position (right hand = left side of the picture).'; }
    S.calib.done = true;
  } else S.calib.note = which === 'right' ? 'Right hand recorded. Now calibrate the LEFT hand.' : 'Left hand recorded. Now calibrate the RIGHT hand.';
  refreshSetup(); updateChips();
}

/* ---------- views ---------- */
function counts() { const c = {}; ITEMS.forEach(i => c[i.label] = countFor(i.label)); return c; }
function refreshAll() { renderTabs(); renderView(); updateChips(); $('#who').innerHTML = S.member.name ? 'Recording as <b>' + esc(S.member.name) + '</b> · ' + esc(S.member.dom) + '-handed' : 'Not set up yet'; }
function renderTabs() { document.querySelectorAll('.tab').forEach(b => b.classList.toggle('on', b.dataset.tab === S.tab)); }
function renderView() { ({ setup: renderSetup, record: renderRecord, review: renderReview, export: renderExport })[S.tab](); }
function refreshSetup() { if (S.tab === 'setup') renderSetup(); }
function refreshRecord() { if (S.tab === 'record') renderRecord(); updateChips(); }

function updateChips() {
  const f = S.frame, nh = f ? f.hands.length : 0, body = !!(f && f.pose && f.pose[4 * 11 + 3] > 0.5 && f.pose[4 * 12 + 3] > 0.5);
  const fps = S.fps, ch = [];
  ch.push('<span class="chip ' + (S.camStatus === 'ready' ? (fps >= SET.qc.minFps ? 'ok' : 'bad') : '') + '">' + (S.camStatus === 'ready' ? fps.toFixed(0) + ' fps' : 'camera ' + S.camStatus) + '</span>');
  ch.push('<span class="chip ' + (nh ? 'ok' : '') + '">hands: ' + nh + '</span>');
  ch.push('<span class="chip ' + (body ? 'ok' : '') + '">shoulders ' + (body ? 'visible' : 'not seen') + '</span>');
  if (MOCK) ch.push('<span class="chip bad">MOCK DATA, not real</span>');
  $('#chips').innerHTML = ch.join('');
  $('#camHelp').innerHTML = 'Sit so your <b>head, both shoulders and both hands</b> are inside the dashed frame. Use a plain background and light from the front. Teal = your right hand, violet = your left hand.';
}

function renderSetup() {
  const m = S.member, ready = S.camStatus === 'ready';
  const row = (ok, txt) => '<div class="kv"><span>' + txt + '</span><span class="' + (ok ? 'ok' : 'muted') + '">' + (ok ? 'done' : 'to do') + '</span></div>';
  $('#view').innerHTML =
    (S.memWarn ? '<div class="banner">Browser storage is blocked here, so takes are kept in memory only. Export often and do not close this tab.</div>' : '') +
    '<div class="card"><h4>About you</h4><label class="f">Your name (each member must use a different name)</label><input type="text" id="fName" value="' + esc(m.name) + '" maxlength="24">' +
    '<div class="row"><div style="flex:1"><label class="f">Dominant hand</label><select id="fDom"><option value="right"' + (m.dom === 'right' ? ' selected' : '') + '>Right</option><option value="left"' + (m.dom === 'left' ? ' selected' : '') + '>Left</option></select></div>' +
    '<div style="flex:1"><label class="f">Takes per sign (team standard: ' + SET.takesPerItem + ')</label><input type="number" id="fTakes" min="1" max="20" value="' + m.takes + '"></div></div>' +
    '<div class="help" style="margin-top:8px">All five members should use the same number of takes. Language / alphabet: <b>' + esc(V.language) + '</b></div></div>' +
    '<div class="card"><h4>Camera and checks</h4>' +
    row(ready, 'Camera and hand/body models loaded') + row(ready && S.fps >= SET.qc.minFps, 'Camera speed at least ' + SET.qc.minFps + ' fps (now ' + (S.fps ? S.fps.toFixed(0) : '-') + ')') + row(S.calib.done, 'Left and right hand calibrated') +
    '<div class="row" style="margin-top:12px"><button class="btn primary" id="bCam"' + (S.camStatus === 'loading' || ready ? ' disabled' : '') + '>' + (MOCK ? 'Start test source' : (ready ? 'Camera running' : (S.camStatus === 'loading' ? 'Loading…' : 'Start camera'))) + '</button></div>' +
    (S.camError ? '<div class="help bad">' + esc(S.camError) + '</div>' : '') + '</div>' +
    '<div class="card"><h4>Calibrate your hands</h4><div class="help">This teaches the tool which hand label the camera gives your right and left hand, so the two hands are never mixed up in the data.</div>' +
    '<div class="row" style="margin-top:10px"><button class="btn" id="bCalR"' + (!ready || S.calib.busy ? ' disabled' : '') + '>Show RIGHT hand</button><button class="btn" id="bCalL"' + (!ready || S.calib.busy ? ' disabled' : '') + '>Show LEFT hand</button></div>' +
    '<div class="help ' + (S.calib.done ? 'ok' : '') + '" style="margin-top:8px">' + esc(S.calib.note || '') + '</div></div>' +
    '<div class="row"><button class="btn primary" id="bGo"' + (canRecord() ? '' : ' disabled') + '>Go to Record</button></div>';
  const saveMember = () => { m.name = $('#fName').value.trim(); m.dom = $('#fDom').value; m.takes = Math.min(20, Math.max(1, +$('#fTakes').value || SET.takesPerItem)); m.id = slug(m.name); try { localStorage.setItem('sb_member', JSON.stringify(m)); } catch (e) {} const w = $('#who'); w.innerHTML = m.name ? 'Recording as <b>' + esc(m.name) + '</b>' : 'Not set up yet'; const go = $('#bGo'); if (go) go.disabled = !canRecord(); };
  ['#fName', '#fDom', '#fTakes'].forEach(s => { $(s).addEventListener('input', saveMember); $(s).addEventListener('change', saveMember); });
  $('#bCam').onclick = async () => { S.camError = ''; try { if (MOCK) { startMock(); S.camStatus = 'ready'; S.calib = { done: true, mode: 'label', rightLabel: 'Left', note: 'Test source: calibrated automatically.' }; } else { await startReal(); S.camStatus = 'ready'; } } catch (e) { S.camStatus = 'error'; S.camError = 'Could not start: ' + (e && e.message ? e.message : e) + '. Allow the camera, use Chrome on http://localhost, and check your internet connection for the first load.'; } refreshAll(); };
  $('#bCalR').onclick = () => calibrate('right'); $('#bCalL').onclick = () => calibrate('left');
  $('#bGo').onclick = () => { saveMember(); S.tab = 'record'; refreshAll(); };
}

function itemChip(it, i) {
  const n = countFor(it.label), t = target(), cls = n >= t ? 'full' : n > 0 ? 'part' : '';
  return '<button class="it ' + cls + (i === S.cur ? ' act' : '') + '" data-i="' + i + '">' + esc(it.label) + '<small>' + n + '/' + t + '</small></button>';
}
function renderRecord() {
  const it = ITEMS[S.cur], n = countFor(it.label), t = target(), k = n % 8, cue = CUES[it.mode][k];
  let dots = ''; for (let i = 0; i < t; i++) dots += '<span class="' + (i < n ? 'done' : (i === n ? 'cur' : '')) + '"></span>';
  const L = S.last;
  const last = !L ? '<div class="muted">No take yet.</div>' :
    (L.ok ? '<div class="ok"><b>Saved ' + esc(L.label) + ' #' + L.idx + '</b></div>' : '<div class="bad"><b>Not saved:</b> ' + L.reasons.map(esc).join(' ') + '</div>') +
    '<div class="qc muted" style="margin-top:6px">' + ['fps', 'handFrac', 'outFrac', 'poseFrac', 'stab', 'motion', 'frames'].filter(x => L.m[x] != null).map(x => '<span>' + x + ' ' + L.m[x] + '</span>').join('') + '</div>';
  $('#view').innerHTML =
    '<div class="card"><div class="now"><div class="letter' + (it.label.length > 3 ? ' long' : '') + '">' + esc(it.label) + '</div><div style="flex:1">' +
    '<span class="badge ' + (it.mode === 'motion' ? 'm' : 's') + '">' + (it.mode === 'motion' ? 'MOTION: do the whole movement' : 'STATIC: hold the shape still') + '</span><span class="badge">' + it.hands + (it.hands === 2 ? ' hands' : ' hand') + '</span><span class="badge">' + it.seconds.toFixed(1) + ' s window</span>' +
    '<div class="desc ' + (it.desc ? '' : 'none') + '">' + (it.desc ? esc(it.desc) : 'Use the sign your team agreed on. (No description written yet.)') + '</div></div></div>' +
    '<div class="dots">' + dots + '</div><div class="muted" style="font-size:12px;margin-bottom:6px">Take ' + Math.min(n + 1, t) + ' of ' + t + '</div>' +
    '<div class="cue">' + (n >= t ? 'This sign is complete.' : 'Variation: ' + esc(cue)) + '</div>' +
    '<div class="row"><button class="btn primary" id="bRun">' + (S.running ? 'Pause (Space)' : 'Start (Space)') + '</button><button class="btn" id="bPrev"' + (S.running ? ' disabled' : '') + '>◀</button><button class="btn" id="bNext"' + (S.running ? ' disabled' : '') + '>▶</button><button class="btn danger" id="bDisc"' + (S.running ? ' disabled' : '') + '>Discard last (Backspace)</button></div>' +
    '<label class="f" style="margin-top:12px"><input type="checkbox" id="auto" ' + (S.autoOff ? '' : 'checked') + '> Keep recording the remaining takes for this sign automatically</label></div>' +
    '<div class="card"><h4>Last take</h4>' + last + '</div>' +
    '<div class="card"><h4>Letters</h4><div class="items">' + ITEMS.map((x, i) => x.group === 'letter' ? itemChip(x, i) : '').join('') + '</div>' +
    '<h4 style="margin-top:14px">Words</h4><div class="items">' + ITEMS.map((x, i) => x.group === 'word' ? itemChip(x, i) : '').join('') + '</div></div>';
  $('#bRun').onclick = () => S.running ? stopRun() : runItem();
  $('#bPrev').onclick = () => selectItem(S.cur - 1); $('#bNext').onclick = () => selectItem(S.cur + 1); $('#bDisc').onclick = discardLast;
  $('#auto').onchange = e => { S.autoOff = !e.target.checked; };
  document.querySelectorAll('.it').forEach(b => b.onclick = () => selectItem(+b.dataset.i));
}

function renderReview() {
  const mine = myTakes(), lab = S.reviewLabel, list = mine.filter(t => t.label === lab).sort((a, b) => a.idx - b.idx);
  $('#view').innerHTML =
    '<div class="card"><h4>Review your takes</h4><label class="f">Sign</label><select id="rSel">' + ITEMS.map(i => '<option ' + (i.label === lab ? 'selected' : '') + '>' + esc(i.label) + '</option>').join('') + '</select>' +
    '<div class="replay" style="margin-top:12px"><canvas id="rp" width="640" height="360"></canvas></div>' +
    '<div class="help">Replay shows your saved landmarks (not video). The yellow line is the path of the key fingertip, so you can check that J and Z really drew their shape.</div></div>' +
    '<div class="card"><h4>' + esc(lab) + ': ' + list.length + ' take(s)</h4>' + (list.length ? '<table><tr><th>#</th><th>Variation</th><th>fps</th><th></th></tr>' +
    list.map(t => '<tr><td>' + t.idx + '</td><td>' + esc(t.variation) + '</td><td>' + t.qc.fps + '</td><td><button class="btn" data-play="' + t.id + '">Play</button> <button class="btn danger" data-del="' + t.id + '">Delete</button></td></tr>').join('') + '</table>' : '<div class="muted">Nothing recorded for this sign yet.</div>') + '</div>';
  $('#rSel').onchange = e => { S.reviewLabel = e.target.value; renderReview(); };
  document.querySelectorAll('[data-play]').forEach(b => b.onclick = () => playTake(S.takes.find(t => t.id === b.dataset.play)));
  document.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => { const id = b.dataset.del; await DB.del(id); S.takes = S.takes.filter(t => t.id !== id); renderReview(); updateChips(); });
  if (list.length) playTake(list[list.length - 1]);
}
let rpHandle = 0;
function playTake(rec) {
  cancelAnimationFrame(rpHandle); const c = $('#rp'); if (!c || !rec) return; const g = c.getContext('2d'), w = c.width, h = c.height, rows = rec.rows, T = rec.T;
  const item = ITEMS.find(i => i.label === rec.label), tr = item && item.trail, tEnd = rows[(T - 1) * D], start = performance.now();
  const px = (f, i, k) => rows[f * D + (i ? OFF1 : OFF0) + 2 + 3 * k] * w, py = (f, i, k) => rows[f * D + (i ? OFF1 : OFF0) + 2 + 3 * k + 1] * h, has = (f, i) => rows[f * D + (i ? OFF1 : OFF0)] === 1;
  const step = () => {
    const el = performance.now() - start; let f = 0; while (f < T - 1 && rows[(f + 1) * D] <= el) f++;
    g.clearRect(0, 0, w, h);
    if (rows[f * D + OFFP] === 1) { g.strokeStyle = 'rgba(138,160,189,.8)'; g.lineWidth = 3; for (const [a, b] of PC) { const o = f * D + OFFP + 1; if (rows[o + 4 * a + 3] < .4 || rows[o + 4 * b + 3] < .4) continue; g.beginPath(); g.moveTo(rows[o + 4 * a] * w, rows[o + 4 * a + 1] * h); g.lineTo(rows[o + 4 * b] * w, rows[o + 4 * b + 1] * h); g.stroke(); } }
    [0, 1].forEach(i => { if (!has(f, i)) return; g.strokeStyle = i ? '#818cf8' : '#2dd4bf'; g.lineWidth = 3; for (const [a, b] of HC) { g.beginPath(); g.moveTo(px(f, i, a), py(f, i, a)); g.lineTo(px(f, i, b), py(f, i, b)); g.stroke(); } });
    if (tr != null) { [0, 1].forEach(i => { g.strokeStyle = '#fbbf24'; g.lineWidth = 3; g.beginPath(); let first = true; for (let q = 0; q <= f; q++) { if (!has(q, i)) continue; if (first) { g.moveTo(px(q, i, tr), py(q, i, tr)); first = false; } else g.lineTo(px(q, i, tr), py(q, i, tr)); } g.stroke(); }); }
    if (el < tEnd + 600) rpHandle = requestAnimationFrame(step);
  };
  step();
}

function renderExport() {
  const mine = myTakes(), c = counts(), t = target();
  const done = ITEMS.filter(i => c[i.label] >= t).length, part = ITEMS.filter(i => c[i.label] > 0 && c[i.label] < t), none = ITEMS.filter(i => !c[i.label]);
  $('#view').innerHTML =
    '<div class="card"><h4>Your progress</h4><div class="kv"><span>Signs complete (' + t + ' takes)</span><span class="' + (done === ITEMS.length ? 'ok' : 'warn') + '">' + done + ' / ' + ITEMS.length + '</span></div>' +
    '<div class="kv"><span>Total takes saved</span><span>' + mine.length + '</span></div>' +
    (part.length ? '<div class="kv"><span>Unfinished</span><span class="warn">' + part.map(i => esc(i.label) + ' (' + c[i.label] + ')').join(', ') + '</span></div>' : '') +
    (none.length ? '<div class="kv"><span>Not started</span><span class="muted">' + none.map(i => esc(i.label)).join(', ') + '</span></div>' : '') + '</div>' +
    '<div class="card"><h4>Send your data to the team</h4><div class="help">The file contains landmark numbers only, no video and no photos. Export now and after every session, then send the .zip to the team member who runs the merge check.</div>' +
    '<div class="row" style="margin-top:12px"><button class="btn primary" id="bExp"' + (mine.length ? '' : ' disabled') + '>Download my data (.zip)</button></div><div id="expNote" class="help"></div></div>' +
    '<div class="card"><h4>Danger zone</h4><div class="help">Removes all takes stored in this browser for every member name. Export first.</div><div class="row" style="margin-top:10px"><button class="btn danger" id="bClr">Delete all local takes</button></div></div>';
  $('#bExp').onclick = exportZip;
  $('#bClr').onclick = async () => { if (confirm('Delete ALL takes stored in this browser? Make sure you exported them first.')) { await DB.clear(); S.takes = []; renderExport(); updateChips(); } };
}
async function exportZip() {
  const mine = myTakes(), enc = new TextEncoder(), files = [], metas = [];
  for (const t of mine) {
    const name = 'takes/' + fileLabel(t.label) + '/' + t.member + '_' + t.idx + '.npy';
    files.push({ name, data: toNpy(t.rows, t.T, D) });
    metas.push({ file: name, label: t.label, group: t.group, mode: t.mode, hands: t.hands, idx: t.idx, variation: t.variation, frames: t.T, qc: t.qc });
  }
  const manifest = {
    format: 'signbridge-take-v1', created: new Date().toISOString(), mock: MOCK, vocabHash: VOCAB_HASH, language: V.language,
    member: { name: S.member.name, id: memberId(), dominant: S.member.dom },
    calibration: { mode: S.calib.mode, rightLabel: S.calib.rightLabel },
    layout: { columns: D, t_ms: 0, hand_slot0: { offset: OFF0, meaning: "signer's RIGHT hand: present, score, 21x(x,y,z) image-normalised, 21x(x,y,z) world metres" }, hand_slot1: { offset: OFF1, meaning: "signer's LEFT hand, same layout" },
      body: { present_col: OFFP, offset: OFFP + 1, landmarks: PN, per_landmark: ['x', 'y', 'z', 'visibility'], note: 'MediaPipe pose landmarks 0..24; coordinates come from the un-mirrored camera image' } },
    settings: SET, mediapipe: MP_VER, takes: metas
  };
  files.unshift({ name: 'vocab_snapshot.json', data: enc.encode(JSON.stringify(V, null, 1)) });
  files.unshift({ name: 'manifest.json', data: enc.encode(JSON.stringify(manifest, null, 1)) });
  const blob = zipStore(files), a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = 'signbridge_' + memberId() + '_' + new Date().toISOString().slice(0, 10) + (MOCK ? '_MOCK' : '') + '.zip'; document.body.appendChild(a); a.click(); a.remove();
  $('#expNote').innerHTML = '<span class="ok">Exported ' + mine.length + ' takes (' + (blob.size / 1048576).toFixed(1) + ' MB).</span>';
}

/* ---------- events ---------- */
document.querySelectorAll('.tab').forEach(b => b.onclick = () => { if (S.running) return; S.tab = b.dataset.tab; refreshAll(); });
document.addEventListener('keydown', e => {
  if (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName) && e.target.type !== 'checkbox') return;
  if (S.tab !== 'record') return;
  if (e.code === 'Space') { e.preventDefault(); S.running ? stopRun() : runItem(); }
  else if (e.code === 'Backspace') { e.preventDefault(); discardLast(); }
  else if (e.code === 'ArrowRight') selectItem(S.cur + 1);
  else if (e.code === 'ArrowLeft') selectItem(S.cur - 1);
  else if (e.code === 'Escape' && S.running) stopRun();
});
setInterval(updateChips, 500);
(async function init() {
  await DB.open(); S.takes = await DB.all();
  if (MOCK) window.__test = { S, ITEMS, MOCK_STATE, count: countFor, D, setItem: l => { S.cur = ITEMS.findIndex(i => i.label === l); refreshAll(); } };
  drawOverlay(null); refreshAll();
})();
