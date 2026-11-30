/* SignBridge live: "Correct it" - turns your corrections into new training recordings.
 *
 * Idea: the page keeps the last 12 s of hand landmarks. When you click a wrong word/letter and pick the right sign,
 * the exact moment is saved as a recording of the right sign, in the SAME format as the collector's export.
 * Later: Download -> give the .zip to the training steps -> retrain -> the same mistakes become rarer.
 * Landmark numbers only. No video, no photos. Stored in this browser (IndexedDB) until you download or delete.
 */
(function (root) {
  'use strict';
  var D = 358, OFF0 = 1, OFF1 = 129, OFFP = 257;
  var buf = [], clips = [], db = null, memCache = [];     // buf: [{t(ms), row}], clips: one per recognised sign (null for hand-added)
  var info = { calib: function () { return 'Right'; }, dominant: function () { return 'right'; }, mp: '0.10.14' };

  function fnv(str) { var h = 0x811c9dc5; for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return ('00000000' + h.toString(16)).slice(-8); }
  /* ---------- tiny .npy / .zip writers (same as the collector) ---------- */
  function toNpy(f32, T, Dn) {
    var header = "{'descr': '<f4', 'fortran_order': False, 'shape': (" + T + ", " + Dn + "), }";
    var pad = (64 - ((10 + header.length + 1) % 64)) % 64, hdr = header + new Array(pad + 1).join(' ') + '\n';
    var out = new Uint8Array(10 + hdr.length + f32.byteLength);
    out.set([0x93, 0x4e, 0x55, 0x4d, 0x50, 0x59, 1, 0]); new DataView(out.buffer).setUint16(8, hdr.length, true);
    out.set(new TextEncoder().encode(hdr), 10); out.set(new Uint8Array(f32.buffer, f32.byteOffset, f32.byteLength), 10 + hdr.length);
    return out;
  }
  var CRC_T = (function () { var t = new Uint32Array(256); for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(b) { var c = 0xFFFFFFFF; for (var i = 0; i < b.length; i++) c = CRC_T[(c ^ b[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
  function zipStore(files) {
    var enc = new TextEncoder(), parts = [], cen = [], off = 0, d = new Date();
    var dtime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), ddate = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    files.forEach(function (f) {
      var nm = enc.encode(f.name), crc = crc32(f.data), sz = f.data.length, h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
      h.setUint16(10, dtime, true); h.setUint16(12, ddate, true); h.setUint32(14, crc, true); h.setUint32(18, sz, true); h.setUint32(22, sz, true);
      h.setUint16(26, nm.length, true); h.setUint16(28, 0, true);
      parts.push(new Uint8Array(h.buffer), nm, f.data); cen.push({ nm: nm, crc: crc, sz: sz, off: off }); off += 30 + nm.length + sz;
    });
    var cdStart = off;
    cen.forEach(function (c) {
      var h = new DataView(new ArrayBuffer(46));
      h.setUint32(0, 0x02014b50, true); h.setUint16(4, 20, true); h.setUint16(6, 20, true); h.setUint16(8, 0x0800, true); h.setUint16(10, 0, true);
      h.setUint16(12, dtime, true); h.setUint16(14, ddate, true); h.setUint32(16, c.crc, true); h.setUint32(20, c.sz, true); h.setUint32(24, c.sz, true);
      h.setUint16(28, c.nm.length, true); h.setUint32(42, c.off, true);
      parts.push(new Uint8Array(h.buffer), c.nm); off += 46 + c.nm.length;
    });
    var e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, cen.length, true); e.setUint16(10, cen.length, true); e.setUint32(12, off - cdStart, true); e.setUint32(16, cdStart, true);
    parts.push(new Uint8Array(e.buffer));
    return new Blob(parts, { type: 'application/zip' });
  }

  /* ---------- frame buffer ---------- */
  function frame(raw, slots) {                         // call for every camera frame
    var r = new Float32Array(D); r[0] = raw.t;
    for (var i = 0; i < 2; i++) { var h = slots[i]; if (!h) continue; var o = i ? OFF1 : OFF0; r[o] = 1; r[o + 1] = 1; r.set(h.norm, o + 2); r.set(h.world, o + 65); }
    if (raw.pose) { r[OFFP] = 1; r.set(raw.pose, OFFP + 1); }
    buf.push({ t: raw.t, row: r });
    while (buf.length && buf[0].t < raw.t - 12000) buf.shift();
  }
  function cut(c0, c1) {                               // seconds -> copied rows, time column restarted at 0
    var rows = buf.filter(function (b) { return b.t >= c0 * 1000 && b.t <= c1 * 1000; });
    if (!rows.length) return null;
    var t0 = rows[0].t;
    return rows.map(function (b) { var r = new Float32Array(b.row); r[0] = b.t - t0; return r; });
  }
  /* ---------- keeping the clip of every recognised sign, in step with engine.tokens ---------- */
  function events(evs) {
    evs.forEach(function (e) {
      if (e.type === 'sign') clips.push({ label: e.label, kind: e.kind, conf: e.conf, alts: (e.alts || []).map(function (a) { return a.label; }), rows: e.c0 != null ? cut(e.c0, e.c1) : null });
      else if (e.type === 'retract') clips.pop();
    });
  }
  function addBlank() { clips.push(null); }            // a sign added with the manual palette has no recording
  function takeClips(n) { var c = clips.splice(0, n); while (c.length < n) c.push(null); return c; }
  function dropClips() { clips = []; }

  /* ---------- what kind of sign is it? ---------- */
  function meta(label) {
    var V = root.VOCAB, hit = null, grp = null;
    if (V) { (V.letters || []).forEach(function (x) { if (x.label === label) { hit = x; grp = 'letter'; } }); (V.words || []).forEach(function (x) { if (x.label === label) { hit = x; grp = 'word'; } }); }
    if (hit) return { group: grp, mode: hit.mode || (grp === 'letter' ? 'static' : 'motion'), hands: hit.hands || 1 };
    var isL = /^[A-Z]$/.test(label);
    return { group: isL ? 'letter' : 'word', mode: isL && label !== 'J' && label !== 'Z' ? 'static' : 'motion', hands: 1 };
  }
  function handFrac(rows) { var n = 0; rows.forEach(function (r) { if (r[OFF0] === 1 || r[OFF1] === 1) n++; }); return n / rows.length; }
  function prepare(label, rows) {                      // returns {rows, mode, ...} or {error}
    var m = meta(label);
    if (!rows || rows.length < 6) return { error: 'No recording of that moment is available (it was added by hand or is too old).' };
    if (m.mode === 'static') {                          // like the collector: about one frame every 100 ms, first moments dropped
      var keep = [], last = -1e9, startT = rows[rows.length - 1][0] - 1000;
      rows.forEach(function (r) { if (r[0] >= startT && r[0] - last >= 95) { keep.push(r); last = r[0]; } });
      rows = keep.length >= 6 ? keep : rows;
      var t0 = rows[0][0]; rows = rows.map(function (r) { var c = new Float32Array(r); c[0] = r[0] - t0; return c; });
    }
    if (rows.length < 6) return { error: 'The recording was too short to save.' };
    if (handFrac(rows) < 0.6) return { error: 'The hand was not seen clearly in that moment, so it was not saved.' };
    return { rows: rows, group: m.group, mode: m.mode, hands: m.hands };
  }

  /* ---------- storage (IndexedDB, falls back to memory) ---------- */
  function openDb() {
    return new Promise(function (res) {
      try {
        var rq = indexedDB.open('signbridge_live', 1);
        rq.onupgradeneeded = function () { rq.result.createObjectStore('takes', { keyPath: 'id', autoIncrement: true }); };
        rq.onsuccess = function () { db = rq.result; res(); };
        rq.onerror = function () { res(); };
      } catch (e) { res(); }
    });
  }
  function all() {
    return new Promise(function (res) {
      if (!db) return res(memCache.slice());
      var q = db.transaction('takes').objectStore('takes').getAll(); q.onsuccess = function () { res(q.result); }; q.onerror = function () { res([]); };
    });
  }
  function put(rec) {
    return new Promise(function (res) {
      if (!db) { rec.id = memCache.length + 1; memCache.push(rec); return res(); }
      var tx = db.transaction('takes', 'readwrite'); tx.objectStore('takes').add(rec); tx.oncomplete = function () { res(); }; tx.onerror = function () { res(); };
    });
  }
  function wipe() {
    return new Promise(function (res) {
      memCache = []; if (!db) return res();
      var tx = db.transaction('takes', 'readwrite'); tx.objectStore('takes').clear(); tx.oncomplete = function () { res(); };
    });
  }
  /* save one recording as a take of `label`. Returns {ok} or {error} */
  async function save(label, rows, note, was) {
    var p = prepare(label, rows); if (p.error) return p;
    var list = await all(), n = list.filter(function (x) { return x.label === label; }).length;
    var flat = new Float32Array(p.rows.length * D); p.rows.forEach(function (r, i) { flat.set(r, i * D); });
    await put({ label: label, group: p.group, mode: p.mode, hands: p.hands, idx: 100 + n + 1, T: p.rows.length, rows: flat, dom: info.dominant(), variation: note || 'Saved from live use', was: was || '', savedAt: Date.now() });
    return { ok: true };
  }
  async function counts() { var c = {}, tot = 0; (await all()).forEach(function (x) { c[x.label] = (c[x.label] || 0) + 1; tot++; }); return { total: tot, by: c }; }

  async function exportZip() {
    var list = await all(); if (!list.length) return { error: 'Nothing saved yet.' };
    var enc = new TextEncoder(), files = [], metas = [], mid = 'live_' + (root.localStorage && localStorage.getItem('sb_liveId') || 'me');
    list.forEach(function (t) {
      var lab = t.label.replace(/[^A-Za-z0-9]+/g, '_'), name = 'takes/' + lab + '/' + mid + '_' + t.idx + '.npy';
      files.push({ name: name, data: toNpy(t.rows, t.T, D) });
      metas.push({ file: name, label: t.label, group: t.group, mode: t.mode, hands: t.hands, idx: t.idx, variation: t.variation, frames: t.T, qc: { fps: 24, source: 'live correction' } });
    });
    var V = root.VOCAB, manifest = {
      format: 'signbridge-take-v1', created: new Date().toISOString(), mock: false, vocabHash: V ? fnv(JSON.stringify(V)) : 'unknown', language: V ? V.language : '',
      member: { name: 'live corrections', id: mid, dominant: info.dominant() },
      calibration: { mode: 'label', rightLabel: info.calib() },
      layout: { columns: D, t_ms: 0, hand_slot0: { offset: OFF0, meaning: "signer's RIGHT hand: present, score, 21x(x,y,z) image-normalised, 21x(x,y,z) world metres" }, hand_slot1: { offset: OFF1, meaning: "signer's LEFT hand, same layout" }, body: { present_col: OFFP, offset: OFFP + 1, landmarks: 25, per_landmark: ['x', 'y', 'z', 'visibility'], note: 'MediaPipe pose landmarks 0..24; un-mirrored camera image' } },
      settings: { source: 'live page corrections' }, mediapipe: info.mp, takes: metas
    };
    var conf = {}; list.forEach(function (t) { if (t.was && t.was !== t.label) { var k = t.was + ' -> ' + t.label; conf[k] = (conf[k] || 0) + 1; } });
    files.push({ name: 'confusions.json', data: enc.encode(JSON.stringify(conf, null, 1)) });
    if (V) files.unshift({ name: 'vocab_snapshot.json', data: enc.encode(JSON.stringify(V, null, 1)) });
    files.unshift({ name: 'manifest.json', data: enc.encode(JSON.stringify(manifest, null, 1)) });
    var blob = zipStore(files), a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = 'signbridge_' + mid + '_' + new Date().toISOString().slice(0, 10) + '.zip';
    document.body.appendChild(a); a.click(); a.remove();
    return { ok: true, n: list.length, mb: blob.size / 1048576 };
  }
  /* record a missed sign: 3-2-1 style wait, then keep the last `sec` seconds */
  function record(label, sec, onTick) {
    return new Promise(function (res) {
      var wait = 2, k = wait; onTick('Get ready… ' + k);
      var iv = setInterval(function () { k--; if (k > 0) onTick('Get ready… ' + k); else { clearInterval(iv); onTick('Sign it now…'); setTimeout(function () { var last = buf.length ? buf[buf.length - 1].t / 1000 : 0; res(save(label, cut(last - sec, last), 'Recorded on the live page')); }, sec * 1000); } }, 1000);
    });
  }
  root.SBC = { configure: function (o) { Object.assign(info, o); }, frame: frame, events: events, addBlank: addBlank, takeClips: takeClips, dropClips: dropClips, save: save, counts: counts, exportZip: exportZip, wipe: wipe, record: record, openDb: openDb, meta: meta, _buf: function () { return buf; } };
})(typeof window !== 'undefined' ? window : this);
