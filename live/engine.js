/* SignBridge live recogniser engine (no camera, no DOM: works in the browser and in Node for testing).
 *   features : exact JavaScript copy of training/sbcore.py (checked against model/golden.json by engine_test.js)
 *   models   : model/static_model.json (letters) and model/motion_model.json (words, J, Z): plain weight matrices
 *   segmenter: decides WHEN a letter was held or a word was signed, and emits tokens such as 'HELLO', 'A', 'THANK YOU'
 *
 * push(slots, pose, t_ms) -> array of events
 *   slots : [rightHand|null, leftHand|null]  (signer's right = slot 0, same as the collector), hand = {norm:63, world:63}
 *   pose  : Float32Array(100) = 25 landmarks x (x,y,z,visibility) or null
 *   events: {type:'sign', label, conf, kind:'letter'|'word', via:'hold'|'motion'}
 *           {type:'unsure', best, conf}       a movement was seen but the model was not confident
 *           {type:'sentence', tokens:[...]}   long pause: tokens so far form one sentence ('|' marks inner pauses)
 */
(function (root) {
  'use strict';
  var T_MOTION = 16, HAND_F = 80;

  /* ---------------- features (port of sbcore.py) ---------------- */
  function median(a) {
    if (!a.length) return 0;
    var b = a.slice().sort(function (x, y) { return x - y; }), n = b.length;
    return n % 2 ? b[(n - 1) / 2] : (b[n / 2 - 1] + b[n / 2]) / 2;
  }
  function shape72(world) {
    var o = new Float64Array(72), w = new Float64Array(63), i, k;
    for (i = 0; i < 63; i++) w[i] = world[i] - world[i % 3];
    var sc = Math.max(Math.hypot(w[27], w[28], w[29]), 1e-4);
    for (i = 0; i < 63; i++) { w[i] /= sc; o[i] = w[i]; }
    var tips = [8, 12, 16, 20];
    for (i = 0; i < 4; i++) { k = tips[i]; o[63 + i] = Math.hypot(w[3 * k] - w[12], w[3 * k + 1] - w[13], w[3 * k + 2] - w[14]); }
    var all = [4, 8, 12, 16, 20];
    for (i = 0; i < 5; i++) { k = all[i]; o[67 + i] = Math.hypot(w[3 * k], w[3 * k + 1], w[3 * k + 2]); }
    return o;
  }
  function pos7(norm, c, sw) {   // wrist, index tip, pinky tip relative to shoulder centre, in shoulder widths, + hand scale
    var o = new Float64Array(7), L = [0, 8, 20];
    for (var i = 0; i < 3; i++) { o[2 * i] = (norm[3 * L[i]] - c[0]) / sw; o[2 * i + 1] = (norm[3 * L[i] + 1] - c[1]) / sw; }
    o[6] = Math.hypot(norm[27] - norm[0], norm[28] - norm[1]) / sw;
    return o;
  }
  function mirrorHand(h) {
    if (!h) return h;
    var n = new Float32Array(h.norm), w = new Float32Array(h.world);
    for (var k = 0; k < 21; k++) { n[3 * k] = 1 - n[3 * k]; w[3 * k] = -w[3 * k]; }
    return { norm: n, world: w, score: h.score };
  }
  function mirrorPose(p) {
    if (!p) return p;
    var q = new Float32Array(p);
    for (var k = 0; k < 25; k++) q[4 * k] = 1 - q[4 * k];
    return q;
  }
  function bodyFrame(poses) {
    var cs = [], ws = [];
    poses.forEach(function (p) {
      if (p && p[4 * 11 + 3] > 0.5 && p[4 * 12 + 3] > 0.5) {
        cs.push([(p[44] + p[48]) / 2, (p[45] + p[49]) / 2]);
        ws.push(Math.hypot(p[44] - p[48], p[45] - p[49]));
      }
    });
    if (!cs.length) return { c: [0.5, 0.55], sw: 0.25 };
    return { c: [median(cs.map(function (x) { return x[0]; })), median(cs.map(function (x) { return x[1]; }))], sw: Math.max(median(ws), 0.05) };
  }
  function hand80(h, c, sw) {   // absent hand: zeros, exactly like the training rows
    var o = new Float64Array(80), s, p, i;
    if (h) { s = shape72(h.world); p = pos7(h.norm, c, sw); for (i = 0; i < 72; i++) o[i] = s[i]; for (i = 0; i < 7; i++) o[72 + i] = p[i]; o[79] = 1; }
    else { var z = new Float32Array(63); p = pos7(z, c, sw); for (i = 0; i < 7; i++) o[72 + i] = p[i]; }
    return o;
  }
  function fill(rows) {          // frames without the hand take the nearest earlier (else later) present frame
    var n = rows.length, idx = new Array(n), last = -1, first = -1, i;
    for (i = 0; i < n; i++) { if (rows[i][79] === 1) { if (first < 0) first = i; last = i; } idx[i] = last; }
    if (first < 0) return rows.map(function () { return new Float64Array(80); });
    return rows.map(function (r, i) { var g = new Float64Array(rows[idx[i] < 0 ? first : idx[i]]); g[79] = r[79]; return g; });
  }
  function rint(x) { var f = Math.floor(x), d = x - f; if (d < 0.5) return f; if (d > 0.5) return f + 1; return f % 2 === 0 ? f : f + 1; }   // round half to even, like numpy
  /* frames: [{s:[slot0,slot1], pose}] already oriented (mirrored if left-handed). ds = dominant slot index */
  function motionFeatures(frames, ds) {
    var os = 1 - ds, bf = bodyFrame(frames.map(function (f) { return f.pose; })), n = frames.length, i, k;
    var fd = fill(frames.map(function (f) { return hand80(f.s[ds], bf.c, bf.sw); }));
    var fo = fill(frames.map(function (f) { return hand80(f.s[os], bf.c, bf.sw); }));
    var g = fd.map(function (r, i) { var o = new Float64Array(160); o.set(r, 0); o.set(fo[i], 80); return o; });
    // trim idle frames at both ends
    var lo = 0, hi = n - 1;
    if (n >= 4) {
      var sp = [], sm = [], mx = 0;
      for (i = 0; i < n - 1; i++) { var d = 0; for (k = 0; k < 12; k++) { var a = (k < 6 ? g[i + 1][72 + k] - g[i][72 + k] : g[i + 1][152 + k - 6] - g[i][152 + k - 6]); d += a * a; } sp.push(Math.sqrt(d)); }
      for (i = 0; i < sp.length; i++) { sm.push(((i > 0 ? sp[i - 1] : 0) + sp[i] + (i < sp.length - 1 ? sp[i + 1] : 0)) / 3); if (sm[i] > mx) mx = sm[i]; }
      if (mx >= 1e-6) {
        var first = -1, lastI = -1;
        for (i = 0; i < sm.length; i++) if (sm[i] > 0.12 * mx) { if (first < 0) first = i; lastI = i; }
        var l2 = Math.max(first - 2, 0), h2 = Math.min(lastI + 3, n - 1);
        if (h2 - l2 >= 8) { lo = l2; hi = h2; }
      }
    }
    g = g.slice(lo, hi + 1);
    var m = g.length, F = [];
    for (i = 0; i < T_MOTION; i++) {
      var pos = (i / (T_MOTION - 1)) * (m - 1), i0 = Math.floor(pos), i1 = Math.min(i0 + 1, m - 1), w = pos - i0, o = new Float64Array(160);
      for (k = 0; k < 160; k++) o[k] = g[i0][k] * (1 - w) + g[i1][k] * w;
      var near = rint(pos); o[79] = g[near][79]; o[159] = g[near][159];
      F.push(o);
    }
    var out = new Float64Array(T_MOTION * 160 + T_MOTION * 12), vp = null;
    for (i = 0; i < T_MOTION; i++) {
      out.set(F[i], i * 160);
      var p12 = new Float64Array(12);
      for (k = 0; k < 6; k++) { p12[k] = F[i][72 + k]; p12[6 + k] = F[i][152 + k]; }
      for (k = 0; k < 12; k++) out[T_MOTION * 160 + i * 12 + k] = vp ? (p12[k] - vp[k]) * 5 : 0;
      vp = p12;
    }
    return out;
  }

  /* ---------------- model (plain JSON weights) ---------------- */
  function prepModel(js) {
    function flat(l) { var W = l.W, r = W.length, c = W[0].length, a = new Float64Array(r * c); for (var i = 0; i < r; i++) a.set(W[i], i * c); return { W: a, b: Float64Array.from(l.b), r: r, c: c }; }
    return { labels: js.labels, pre: js.pre ? flat(js.pre) : null, layers: js.layers.map(flat), rejectBelow: js.reject_below };
  }
  function prepReject(rj) {
    if (!rj) return null;
    var k = rj.dims, n = rj.labels.length, mu = new Float64Array(n * k), sp = Float64Array.from(rj.spread);
    for (var i = 0; i < n; i++) mu.set(rj.mean[i], i * k);
    return { k: k, n: n, mu: mu, sp: sp, thr: rj.threshold, labels: rj.labels };
  }
  function minDist(R, z) {      // distance to the nearest known sign, in units of that sign's natural spread
    var best = Infinity;
    for (var i = 0; i < R.n; i++) {
      var s = 0; for (var j = 0; j < R.k; j++) { var d = (z[j] - R.mu[i * R.k + j]) / R.sp[j]; s += d * d; }
      var r = Math.sqrt(s / R.k); if (r < best) best = r;
    }
    return best;
  }
  function lin(l, x) {
    var o = Float64Array.from(l.b), c = l.c;
    for (var i = 0; i < l.r; i++) { var xi = x[i]; if (xi === 0) continue; var base = i * c; for (var j = 0; j < c; j++) o[j] += xi * l.W[base + j]; }
    return o;
  }
  function predict(m, x) {
    var z = m.pre ? lin(m.pre, x) : x, L = m.layers;
    for (var i = 0; i < L.length; i++) { z = lin(L[i], z); if (i < L.length - 1) for (var j = 0; j < z.length; j++) if (z[j] < 0) z[j] = 0; }
    var mx = -Infinity, s = 0, j;
    for (j = 0; j < z.length; j++) if (z[j] > mx) mx = z[j];
    var p = new Float64Array(z.length);
    for (j = 0; j < z.length; j++) { p[j] = Math.exp(z[j] - mx); s += p[j]; }
    for (j = 0; j < p.length; j++) p[j] /= s;
    return p;
  }
  function wristTravel(recs, ds) {       // how far the hand moved during a movement, in shoulder widths: path length and size of the box
    var pts = [], i, path = 0, x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (i = 0; i < recs.length; i++) { var P = ds === 1 ? (recs[i].P || recs[i].Po) : (recs[i].P || recs[i].Po); if (P) pts.push(P); }
    for (i = 0; i < pts.length; i++) { x0 = Math.min(x0, pts[i][0]); x1 = Math.max(x1, pts[i][0]); y0 = Math.min(y0, pts[i][1]); y1 = Math.max(y1, pts[i][1]); if (i) path += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); }
    return { path: path, ext: pts.length ? Math.hypot(x1 - x0, y1 - y0) : 0 };
  }
  function top(m, p, n) {
    var idx = Array.prototype.map.call(p, function (v, i) { return i; }).sort(function (a, b) { return p[b] - p[a]; });
    return idx.slice(0, n || 3).map(function (i) { return { label: m.labels[i], p: p[i] }; });
  }

  /* ---------------- segmenter ---------------- */
  var DEFAULTS = {
    dominant: 'right',     // which hand you sign letters with
    mode: 'auto',          // 'auto' = letters only after NAME / WANT / WHERE or while spelling; 'letters' = letters and J/Z only; 'words' = words only
    spellAfter: ['NAME', 'WANT', 'WHERE'],
    hold: 0.6,             // seconds a hand shape must stay still to count as a letter
    holdExtent: 0.22,      // how little the hand may move during the hold (shoulder widths)
    letterConf: 0.65,      // minimum confidence for a letter
    wordConf: 0.5,         // minimum confidence for a word / J / Z
    stableFrac: 0.7,       // share of hold frames that must agree on the letter
    moveExtent: 0.22,      // movement within 0.3 s that starts a motion segment
    endQuiet: 0.45,        // still this long -> the motion segment is over
    minSeg: 0.5, maxSeg: 4.5,
    lockAfterWord: 0.35,   // no letters right after a word
    refractory: 1.2,       // a second sign right after a word must be very sure (hand lowering looks like a sign)
    refConf: 0.85,
    jzConf: 0.85,          // J and Z are drawn in the air: stricter, so the hand moving between letters is not read as J or Z
    stillConf: 0.8,        // a held, non-moving word (e.g. LOVE) needs this confidence
    repeatHold: 1.8,       // hold the same letter this long to type it twice without lowering the hand
    unknownScale: 1.1,     // 1 = reject what is farther from every recorded sign than 97% of your own takes were; larger = more lenient
    autoLetters: true,     // Auto also takes letters outside spelling (needs a steadier, surer hold); false = only after NAME / WANT / WHERE
    autoLetterConf: 0.85,
    autoHold: 0.75,        // outside spelling a letter must be held this long (a fist held briefly after a word is not a letter)
    motionLow: 0.4,        // a movement shorter than this fraction of the typical recorded size of that word is not that word
    motionHigh: 2.5,       // ... or longer than this multiple of it
    stillWords: ['LOVE'],  // only these can be given by a hand held still; any other held shape (a fist = A, S, M, N, O ...) is never turned into a word
    spellWordConf: 0.9,    // while spelling (after NAME / WANT / WHERE or a letter) a word needs this confidence: finger changes between letters look like weak word signs
    pause: 3.0,            // nothing new for this long -> sentence is complete (time to change hands and carry on)
    moreAfter: ['HOW', 'MY', 'YOU', 'GOOD'],   // after these an unfinished sentence is likely (GOOD HOW YOU): wait longer
  };
  function Engine(models, cfg) {
    this.sm = models.static ? prepModel(models.static) : null;
    this.mm = models.motion ? prepModel(models.motion) : null;
    this.wm = models.wordMotion || null; this.rs = prepReject(models.rejectStatic); this.rm = prepReject(models.rejectMotion);
    this.cfg = Object.assign({}, DEFAULTS, cfg || {});
    this.reset();
  }
  Engine.prototype.reset = function () {
    this.buf = []; this.state = 'idle'; this.tokens = []; this.pending = false;
    this.lastEmit = -1e9; this.lockUntil = -1e9; this.latched = null; this.released = true;
    this.bf = { c: [0.5, 0.55], sw: 0.25, n: 0 }; this.lastHandT = -1e9; this.seg = null; this.lastMoveT = -1e9; this.segEnd = -1e9; this.lastWasLetter = false; this.lastHold = null; this.stillLatch = false; this.lastWord = { label: null, t: -1e9 };
    this.status = { state: 'idle', moving: false, hold: 0, letter: null, conf: 0 };
  };
  Engine.prototype.setConfig = function (c) { Object.assign(this.cfg, c); };
  function extentOf(recs, key, t0) {
    var lo = [1e9, 1e9, 1e9, 1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9, -1e9, -1e9, -1e9], n = 0;
    for (var i = recs.length - 1; i >= 0 && recs[i].t >= t0; i--) {
      var P = recs[i][key]; if (!P) return null;
      for (var k = 0; k < 6; k++) { if (P[k] < lo[k]) lo[k] = P[k]; if (P[k] > hi[k]) hi[k] = P[k]; }
      n++;
    }
    if (n < 3) return null;
    var s = 0; for (var k2 = 0; k2 < 6; k2++) s += (hi[k2] - lo[k2]) * (hi[k2] - lo[k2]);
    return Math.sqrt(s);
  }
  Engine.prototype.push = function (slots, pose, tms) {
    var cfg = this.cfg, ev = [], t = tms / 1000, left = cfg.dominant === 'left';
    var s = left ? [mirrorHand(slots[0]), mirrorHand(slots[1])] : [slots[0], slots[1]], ps = left ? mirrorPose(pose) : pose;
    var ds = left ? 1 : 0, os = 1 - ds;
    if (ps && ps[47] > 0.5 && ps[51] > 0.5) {      // live shoulder estimate (smoothed) for speed normalisation
      var c = [(ps[44] + ps[48]) / 2, (ps[45] + ps[49]) / 2], w = Math.hypot(ps[44] - ps[48], ps[45] - ps[49]), a = this.bf.n ? 0.05 : 1;
      this.bf.c = [this.bf.c[0] + a * (c[0] - this.bf.c[0]), this.bf.c[1] + a * (c[1] - this.bf.c[1])];
      this.bf.sw = Math.max(this.bf.sw + a * (w - this.bf.sw), 0.05); this.bf.n++;
    }
    var rec = { t: t, s: s, pose: ps, dp: !!s[ds], op: !!s[os], P: null, Po: null, pr: null };
    var bfc = this.bf.c, bsw = this.bf.sw;
    if (s[ds]) { var p7 = pos7(s[ds].norm, bfc, bsw); rec.P = p7.subarray(0, 6); }
    if (s[os]) { var q7 = pos7(s[os].norm, bfc, bsw); rec.Po = q7.subarray(0, 6); }
    this.buf.push(rec);
    while (this.buf.length && this.buf[0].t < t - 7) this.buf.shift();
    if (rec.dp || rec.op) this.lastHandT = t;

    // --- movement: either hand moved more than moveExtent within the last 0.3 s
    var e1 = extentOf(this.buf, 'P', t - 0.3), e2 = extentOf(this.buf, 'Po', t - 0.3);
    var moving = (e1 != null && e1 > cfg.moveExtent) || (e2 != null && e2 > cfg.moveExtent);
    var st = this.status; st.moving = moving; st.state = this.state;
    if (moving) { this.lastMoveT = t; this.released = true; this.stillLatch = false; }
    if (!rec.dp && !rec.op && t - this.lastHandT > 0.3) this.stillLatch = false;

    if (this.state === 'idle') {
      if (moving && (cfg.mode !== 'letters' || true)) {
        this.state = 'motion'; this.seg = { start: t - 0.45 }; st.hold = 0;
      } else if (t >= this.lockUntil && cfg.mode !== 'words' && this.sm) {
        this._hold(t, ev);
      } else st.hold = 0;
    }
    if (this.state === 'motion') {
      var handGap = t - this.lastHandT, quiet = t - this.lastMoveT;
      if (quiet >= cfg.endQuiet || handGap >= 0.4 || t - this.seg.start > cfg.maxSeg) { this._endSeg(t, ev); }
    }
    if (!rec.dp && !rec.op && t - this.lastHandT > 0.3) this.released = true;
    // --- sentence complete after a long pause
    var busy = (st.hold > 0 && st.letter) || moving ? t : -1e9;      // do not end the sentence while a letter is being held or a sign is being made
    var lastTok = this.tokens[this.tokens.length - 1], expect = this.pending && cfg.mode !== 'words' && cfg.spellAfter.indexOf(lastTok) >= 0;
    st.expectSpell = expect;            // after NAME / WANT / WHERE a spelled word is expected: wait longer before ending the sentence
    var more = this.pending && cfg.moreAfter.indexOf(lastTok) >= 0;
    var pz = expect ? cfg.pause * 2 : (more ? cfg.pause * 2.2 : cfg.pause);
    var quiet2 = t - Math.max(this.lastEmit, this.segEnd, busy), gone = t - this.lastHandT;
    // sentence ends: pause seconds after the last sign once the hands are down, or twice that if the hand stays up in view
    st.endIn = this.pending && this.state === 'idle' ? Math.max(0, pz - quiet2) : 0;      // seconds until the sentence is closed (shown on the page)
    if (this.pending && this.state === 'idle' && ((quiet2 >= pz && gone >= 0.5) || quiet2 >= 2 * pz)) {
      ev.push({ type: 'sentence', tokens: this.tokens.slice() });
      this.tokens = []; this.pending = false;
    }
    return ev;
  };
  Engine.prototype.spellContext = function () {
    var tk = this.tokens, last = tk[tk.length - 1];
    if (!last) return false;
    return this.cfg.spellAfter.indexOf(last) >= 0 || this.lastWasLetter;
  };
  Engine.prototype._hold = function (t, ev) {
    var cfg = this.cfg, st = this.status, B = this.buf, i, win = [], H = (cfg.mode === 'auto' && !this.spellContext()) ? Math.max(cfg.hold, cfg.autoHold) : cfg.hold;
    for (i = B.length - 1; i >= 0 && B[i].t >= t - H; i--) win.push(B[i]);
    win.reverse();
    if (win.length && win[0].t < this.segEnd + 0.2) { st.hold = 0; return; }      // the hold must start after the last word ended
    if (!win.length || t - B[0].t < H || win[0].t > t - H + 0.22 || !win.every(function (r) { return r.dp; })) { st.hold = 0; st.letter = null; return; }
    var ext = extentOf(B, 'P', t - H);
    st.ext = ext;
    if (ext == null || ext > cfg.holdExtent) { st.hold = 0; return; }
    var sm = this.sm, acc = new Float64Array(sm.labels.length), votes = {}, ds = cfg.dominant === 'left' ? 1 : 0;
    win.forEach(function (r) {
      if (!r.pr) r.pr = predict(sm, shape72(r.s[ds].world));
      for (var j = 0; j < acc.length; j++) acc[j] += r.pr[j] / win.length;
      var am = 0; for (var j2 = 1; j2 < r.pr.length; j2++) if (r.pr[j2] > r.pr[am]) am = j2; votes[am] = (votes[am] || 0) + 1;
    });
    var tp = top(sm, acc, 1)[0], idx = sm.labels.indexOf(tp.label), agree = (votes[idx] || 0) / win.length;

    st.letter = tp.label; st.conf = tp.p; st.hold = Math.min(1, (t - win[0].t) / H);
    var sc = this.spellContext(), letterOk = cfg.mode === 'letters' || (cfg.mode === 'auto' && (sc || cfg.autoLetters));
    var needConf = (cfg.mode === 'auto' && !sc) ? Math.max(cfg.letterConf, cfg.autoLetterConf) : cfg.letterConf;
    var twoHands = win.every(function (r) { return r.op; });
    if (!letterOk || twoHands) { this._still(t, ev, twoHands || !letterOk); return; }
    if (this.rs) {                       // is this hand shape one of the recorded letters at all?
      var dsum = 0; win.forEach(function (r) { if (r.dd == null) r.dd = minDist(this.rs, shape72(r.s[ds].world)); dsum += r.dd; }, this);
      st.dist = dsum / win.length;
      if (st.dist > this.rs.thr * cfg.unknownScale) { st.unknown = true; st.letter = null; st.conf = 0; st.hold = 0; return; }
    }
    st.unknown = false;
    if (cfg.mode === 'auto' && !sc && this.tokens.length && !this.lastWasLetter && !this._handLeftSince(this.lastEmit, t - H)) return;   // a hand still up after a word is that word's ending, not a letter
    if (tp.p < needConf || agree < cfg.stableFrac) return;
    var L = this.latched;
    if (L && L.label === tp.label && !this.released && t - L.t < cfg.repeatHold) return;
    this.latched = { label: tp.label, t: t }; this.released = false; this.lastHold = { label: tp.label, t: t };
    this._emit(ev, { type: 'sign', label: tp.label, conf: tp.p, kind: 'letter', via: 'hold', t: t, c0: t - H - 0.4, c1: t });
  };
  /* a word that is mostly held still (LOVE, THANK YOU...) never triggers the movement detector: try the motion model on the last 1.5 s */
  Engine.prototype._still = function (t, ev, allowed) {
    var cfg = this.cfg, B = this.buf;
    if (!allowed || !this.mm || cfg.mode === 'letters' || this.stillLatch || t - this.lastWord.t < 2.0) return;
    var recs = B.filter(function (r) { return r.t >= t - 1.5; });
    if (recs.length < 8 || t - B[0].t < 1.5) return;
    var ds = cfg.dominant === 'left' ? 1 : 0, xs = motionFeatures(recs, ds), p = predict(this.mm, xs), tops = top(this.mm, p, 3), b = tops[0];
    if (this.rm && minDist(this.rm, lin(this.mm.pre, xs)) > this.rm.thr * cfg.unknownScale * 2) return;   // held words are cut differently from the recordings: only very far shapes are rejected here
    if (b.label === 'UNKNOWN' || cfg.stillWords.indexOf(b.label) < 0 || b.label === 'J' || b.label === 'Z' || b.p < cfg.stillConf) return;
    this.stillLatch = true;
    this._emit(ev, { type: 'sign', label: b.label, conf: b.p, kind: 'word', via: 'hold', t: t, alts: tops, c0: t - 1.5, c1: t });
  };
  Engine.prototype._clearStill = function () { this.stillLatch = false; };
  Engine.prototype._endSeg = function (t, ev) {
    var cfg = this.cfg, seg = this.seg, B = this.buf;
    this.state = 'idle'; this.seg = null; this.lockUntil = t + cfg.lockAfterWord; this.segEnd = Math.min(t, this.lastMoveT + 0.15);
    var end = Math.min(t, this.lastMoveT + 0.15), recs = B.filter(function (r) { return r.t >= seg.start && r.t <= end; });
    if (end - seg.start < cfg.minSeg || recs.length < 8 || !this.mm) return;
    var ds = cfg.dominant === 'left' ? 1 : 0;
    if (!recs.some(function (r) { return r.dp || r.op; })) return;
    var x = motionFeatures(recs, ds), p = predict(this.mm, x), tops = top(this.mm, p, 3), best = tops[0];
    if (this.rm) {                       // is this movement one of the recorded words at all?
      var dm = minDist(this.rm, lin(this.mm.pre, x)), unk = dm > this.rm.thr * cfg.unknownScale;
      if (unk) { ev.push({ type: 'unsure', best: best.label, conf: best.p, alts: tops, t: t, unknown: true, dist: dm }); this.released = true; this.latched = null; return; }
    }
    var mv = wristTravel(recs, ds);
    if (this.wm) {                        // the size of the hand movement must fit the word (a small nod is not YES-sized wobble, a short arc is not the big BEAUTIFUL loop)
      var wm = this.wm, lo = cfg.motionLow, hi = cfg.motionHigh, all = top(this.mm, p, this.mm.labels.length), fit = all.filter(function (q) { var w = wm[q.label]; return !w || (mv.path >= w.pathMed * lo && mv.path <= Math.max(w.pathMed * hi, w.pathMax * 1.4) && mv.ext >= w.extMed * lo * 0.75 && mv.ext <= Math.max(w.extMed * hi, w.extMax * 1.4)); }), sum = 0;
      fit.forEach(function (q) { sum += q.p; });
      if (fit.length && fit[0].label !== best.label) {     // the most likely word has the wrong movement size: take the next word that fits, if it was a real candidate
        if (fit[0].p < 0.2) { ev.push({ type: 'unsure', best: best.label, conf: best.p, alts: tops, t: t, unknown: true, mv: mv }); this.released = true; this.latched = null; return; }
        fit = fit.map(function (q) { return { label: q.label, p: Math.min(1, q.p / (sum || 1)) }; }); best = fit[0]; tops = fit.slice(0, 3);
      } else if (!fit.length) { ev.push({ type: 'unsure', best: best.label, conf: best.p, alts: tops, t: t, unknown: true, mv: mv }); this.released = true; this.latched = null; return; }
    }
    if (best.label === 'UNKNOWN') { ev.push({ type: 'unsure', best: 'UNKNOWN', conf: best.p, alts: tops, t: t, unknown: true }); this.released = true; this.latched = null; return; }
    tops = tops.filter(function (q) { return q.label !== 'UNKNOWN'; });
    var isJZ = best.label === 'J' || best.label === 'Z', ok = best.p >= cfg.wordConf;
    var jzOk = cfg.mode === 'letters' || (cfg.mode === 'auto' && (cfg.autoLetters || this.spellContext()));
    if (isJZ && best.p < cfg.jzConf) ok = false;
    if (isJZ && ok && this.sm && !this._startsLike(recs, best.label, ds)) ok = false;   // J starts from the I shape, Z from a pointing shape (checked on your recordings)
    if (cfg.mode === 'letters' && !isJZ) ok = false;
    if (isJZ && !jzOk) {                  // J/Z outside spelling: take the best real word instead
      var alt = tops.filter(function (q) { return q.label !== 'J' && q.label !== 'Z'; })[0];
      best = alt || best; isJZ = false; ok = cfg.mode !== 'letters' && best.p >= cfg.wordConf;
    }
    if (ok && !isJZ && this.spellContext() && (best.p < cfg.spellWordConf || (this.lastWasLetter && !this._handLeftSince(this.lastEmit, seg.start)))) { ok = false; this.released = true; return; }   // changing from one letter to the next is not a word
    var recent = t - this.lastWord.t < cfg.refractory, same = best.label === this.lastWord.label && t - this.lastWord.t < 2.5;
    if (ok && (same || (recent && best.p < cfg.refConf))) { ok = false; this.released = true; return; }
    if (ok) {
      var tk = this.tokens, lh = this.lastHold;
      if (isJZ && lh && tk.length && tk[tk.length - 1] === lh.label && lh.t > seg.start - 1.2) { tk.pop(); ev.push({ type: 'retract', label: lh.label, t: t }); }   // J starts from the I shape, Z from a pointing shape
      this._emit(ev, { type: 'sign', label: best.label, conf: best.p, kind: isJZ ? 'letter' : 'word', via: 'motion', t: t, mv: mv, alts: tops, c0: seg.start, c1: end + 0.2 });
    }
    else ev.push({ type: 'unsure', best: best.label, conf: best.p, alts: tops, t: t });
    this.released = true; this.latched = null;
  };
  Engine.prototype._handLeftSince = function (t0, t1) {   // was there a moment with no hand in view between t0 and t1 (the signer lowered the hands)?
    var run = 0, prev = null;
    for (var i = 0; i < this.buf.length; i++) { var r = this.buf[i]; if (r.t < t0) continue; if (r.t > t1 + 0.2) break; if (!r.dp && !r.op) { if (prev == null) prev = r.t; if (r.t - prev >= 0.25) return true; } else prev = null; }
    return false;
  };
  Engine.prototype._startsLike = function (recs, label, ds) {
    var want = label === 'J' ? ['I'] : ['K', 'D', 'G', 'L', 'X'], n = 0, hit = 0, sm = this.sm;
    for (var i = 0; i < recs.length && n < 8; i++) {
      var h = recs[i].s[ds]; if (!h) continue;
      if (!recs[i].pr) recs[i].pr = predict(sm, shape72(h.world));
      var p = recs[i].pr, am = 0; for (var j = 1; j < p.length; j++) if (p[j] > p[am]) am = j;
      n++; if (want.indexOf(sm.labels[am]) >= 0) hit++;
    }
    return n >= 3 && hit / n >= 0.4;
  };
  Engine.prototype._emit = function (ev, e) {
    ev.push(e); this.tokens.push(e.label); this.pending = true; this.lastEmit = e.t;
    this.lastWasLetter = e.kind === 'letter';
    if (e.kind === 'word') this.lastWord = { label: e.label, t: e.t };
  };
  Engine.prototype.addToken = function (label, t) { this.tokens.push(label); this.pending = true; this.lastEmit = t == null ? this.lastEmit : t; };
  Engine.prototype.flush = function () { if (!this.tokens.length) return []; var e = [{ type: 'sentence', tokens: this.tokens.slice() }]; this.tokens = []; this.pending = false; return e; };

  var api = { minDist: minDist, prepReject: prepReject, lin: lin, Engine: Engine, DEFAULTS: DEFAULTS, shape72: shape72, motionFeatures: motionFeatures, prepModel: prepModel, predict: predict, top: top, mirrorHand: mirrorHand, mirrorPose: mirrorPose };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.SBEngine = api;
})(typeof window !== 'undefined' ? window : this);
