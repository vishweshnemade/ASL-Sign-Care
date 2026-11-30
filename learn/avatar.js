/* 3D fingerspelling avatar: pose engine + A-Z poses + controller (adapted from your avatar page) */

/* Pose engine: maps fingerspelling frames onto the avatar skeleton. Uses only quaternions and vectors. */
function makeEngine(THREE, allBones, worldPos) {
  const V3 = THREE.Vector3, Q = THREE.Quaternion, M4 = THREE.Matrix4;
  const rad = (d) => d * Math.PI / 180;
  const AX = { x: new V3(1, 0, 0), y: new V3(0, 1, 0), z: new V3(0, 0, 1) };
  const qa = (ax, deg) => new Q().setFromAxisAngle(AX[ax], rad(deg));
  const find = (prefix) => { const b = allBones.find((n) => n.name.startsWith(prefix)); if (!b) throw new Error("missing bone " + prefix); return b; };

  function worldQ(b) {
    const chain = []; for (let n = b; n; n = n.parent) chain.push(n);
    const q = new Q(); for (let i = chain.length - 1; i >= 0; i--) q.multiply(chain[i].quaternion);
    return q.normalize();
  }
  function setWorld(b, qw) {
    const pq = b.parent ? worldQ(b.parent) : new Q();
    b.quaternion.copy(pq.invert().multiply(qw));
  }

  const R = { Right: {}, Left: {} };
  for (const S of ["Right", "Left"]) {
    const r = R[S];
    r.arm = find(S + "Arm"); r.fore = find(S + "ForeArm"); r.hand = find(S + "Hand_");
    r.fingers = ["Index", "Middle", "Ring", "Pinky"].map((nm) => [1, 2, 3].map((k) => find(S + "Hand" + nm + k)));
    r.thumb = [1, 2, 3].map((k) => find(S + "HandThumb" + k)); r.thumbTip = find(S + "HandThumb4");
  }
  const head = find("Head_06");
  const P0 = new Map(), Q0 = new Map();
  const rememberAll = () => allBones.forEach((b) => { P0.set(b, worldPos(b)); Q0.set(b, worldQ(b)); });
  rememberAll();
  const P = (b) => P0.get(b).clone(), q0 = (b) => Q0.get(b).clone();
  const unit = (v) => v.clone().normalize();
  const proj = (v, f) => v.clone().addScaledVector(f, -v.dot(f));

  // right-hand basis: X = thumb side, Y = fingers, Z = palm normal
  const rr = R.Right;
  const fdir = unit(P(rr.fingers[1][0]).sub(P(rr.hand)));
  const tdir = unit(proj(P(rr.fingers[0][0]).sub(P(rr.fingers[3][0])), fdir));
  const ndir = new V3().crossVectors(tdir, fdir);
  const qB = new Q().setFromRotationMatrix(new M4().makeBasis(tdir, fdir, ndir)), qBi = qB.clone().invert();
  const palmLen = P(rr.fingers[1][0]).sub(P(rr.hand)).length();
  const unitLen = palmLen / 2.35, palmHalf = palmLen * 0.5;
  const thumbDir = unit(P(rr.thumbTip).sub(P(rr.thumb[0])));
  const qAl = new Q().setFromUnitVectors(new V3(thumbDir.dot(tdir), thumbDir.dot(fdir), thumbDir.dot(ndir)), AX.y);
  const L1 = P(rr.fore).sub(P(rr.arm)).length(), L2 = P(rr.hand).sub(P(rr.fore)).length();

  // left-hand frame (relaxed curl only)
  const rl = R.Left;
  const fl = unit(P(rl.fingers[1][0]).sub(P(rl.hand)));
  const tl = unit(proj(P(rl.fingers[0][0]).sub(P(rl.fingers[3][0])), fl));
  const nl = new V3().crossVectors(fl, tl), xl = new V3().crossVectors(fl, nl);
  const qBL = new Q().setFromRotationMatrix(new M4().makeBasis(xl, fl, nl)), qBLi = qBL.clone().invert();

  const SR = P(rr.arm), SL = P(rl.arm);
  const HINT_R = unit(new V3(-0.25, -1, -0.35)), HINT_L = unit(new V3(0.4, 0, -1));
  const HOME = new V3(-1.0, 1.8, 3.2);

  function elbowPos(S, Wt, l1, l2, hint) {
    const u = Wt.clone().sub(S); let d = u.length(); d = Math.min(Math.max(d, Math.abs(l1 - l2) + 0.5), l1 + l2 - 0.5); u.normalize();
    const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d), h = Math.sqrt(Math.max(l1 * l1 - a * a, 0));
    const nrm = unit(hint.clone().addScaledVector(u, -hint.dot(u)));
    return { E: S.clone().addScaledVector(u, a).addScaledVector(nrm, h), W: S.clone().addScaledVector(u, d) };
  }
  function twistAbout(q, axis, vFrom, vTo, frac) {
    const a = unit(axis), pf = proj(vFrom, a), pt = proj(vTo, a);
    if (pf.length() < 1e-6 || pt.length() < 1e-6) return q;
    const ang = Math.atan2(new V3().crossVectors(pf, pt).dot(a), pf.dot(pt));
    return new Q().setFromAxisAngle(a, ang * frac).multiply(q);
  }
  const fromTo = (a, b) => new Q().setFromUnitVectors(unit(a), unit(b));
  const nRest = new V3(0, -1, 0);

  function fingerRots(sp, mcp, pip, dip) {
    const r1 = qa("z", sp).multiply(qa("x", mcp)), r2 = r1.clone().multiply(qa("x", pip)), r3 = r2.clone().multiply(qa("x", dip));
    return [r1, r2, r3];
  }
  function thumbRots(t) {
    const r1 = qa("z", t[0]).multiply(qa("x", t[1]));
    const r2 = r1.clone().multiply(qa("z", t[2])).multiply(qa("x", t[3]));
    const r3 = r2.clone().multiply(qa("x", t[4]));
    return [r1, r2, r3];
  }

  /* frame = { w:[3], p:[2], t:[5], f:[[5]x4] } */
  function applyRight(fr) {
    const qRw = qa("z", fr.w[2]).multiply(qa("y", fr.w[1])).multiply(qa("x", fr.w[0]));
    const col2 = new V3(0, 0, 1).applyQuaternion(qRw);   // third column of the wrist rotation (palm normal)
    // arm first (parents before children)
    const centre = SR.clone().add(HOME.clone().multiplyScalar((L1 + L2) / 7.2)).add(new V3(fr.p[0] * unitLen, fr.p[1] * unitLen, 0));
    const wristT = centre.sub(new V3(0, palmHalf, 0).applyQuaternion(qRw));
    const { E, W } = elbowPos(SR, wristT, L1, L2, HINT_R);
    const d0u = unit(P(rr.fore).sub(P(rr.arm))), d0f = unit(P(rr.hand).sub(P(rr.fore)));
    const d1u = unit(E.clone().sub(SR)), d1f = unit(W.clone().sub(E));
    const swF = fromTo(d0f, d1f), swU = fromTo(d0u, d1u);
    let Rf = swF.clone().multiply(q0(rr.fore)), Ru = swU.clone().multiply(q0(rr.arm));
    Rf = twistAbout(Rf, d1f, nRest.clone().applyQuaternion(swF), col2, 1.0);
    const fRel = Rf.clone().multiply(q0(rr.fore).invert());
    Ru = twistAbout(Ru, d1u, nRest.clone().applyQuaternion(swU), nRest.clone().applyQuaternion(fRel), 0.5);
    setWorld(rr.arm, Ru); setWorld(rr.fore, Rf);
    // hand
    setWorld(rr.hand, qRw.clone().multiply(qBi).multiply(q0(rr.hand)));
    for (let fi = 0; fi < 4; fi++) {
      const f = fr.f[fi], Rk = fingerRots(f[0], f[1], f[2], f[3]);
      for (let k = 0; k < 3; k++) setWorld(rr.fingers[fi][k], qRw.clone().multiply(Rk[k]).multiply(qBi).multiply(q0(rr.fingers[fi][k])));
    }
    const Tk = thumbRots(fr.t);
    for (let k = 0; k < 3; k++) setWorld(rr.thumb[k], qRw.clone().multiply(Tk[k]).multiply(qAl).multiply(qBi).multiply(q0(rr.thumb[k])));
  }

  function applyLeftRelaxed() {
    const reach = (L1 + L2) * 0.97;
    const { E, W } = elbowPos(SL, SL.clone().add(new V3(2.0, -reach, 2.0)), L1, L2, HINT_L);
    const e0u = unit(P(rl.fore).sub(P(rl.arm))), e0f = unit(P(rl.hand).sub(P(rl.fore)));
    setWorld(rl.arm, fromTo(e0u, E.clone().sub(SL)).multiply(q0(rl.arm)));
    const Rfl = fromTo(e0f, W.clone().sub(E));
    setWorld(rl.fore, Rfl.clone().multiply(q0(rl.fore)));
    setWorld(rl.hand, Rfl.clone().multiply(q0(rl.hand)));
    const curl = [[18, 24, 14], [24, 30, 18], [28, 34, 20], [32, 38, 22]];
    for (let fi = 0; fi < 4; fi++) {
      const Rs = fingerRots(0, curl[fi][0], curl[fi][1], curl[fi][2]);
      for (let k = 0; k < 3; k++) setWorld(rl.fingers[fi][k], Rfl.clone().multiply(qBL).multiply(Rs[k]).multiply(qBLi).multiply(q0(rl.fingers[fi][k])));
    }
    for (let k = 0; k < 3; k++) setWorld(rl.thumb[k], Rfl.clone().multiply(qBL).multiply(qa("x", 10 + 8 * k)).multiply(qBLi).multiply(q0(rl.thumb[k])));
  }

  function applyHead(yawDeg, pitchDeg) {
    setWorld(head, qa("y", yawDeg).multiply(qa("x", pitchDeg)).multiply(q0(head)));
  }

  return { applyRight, applyLeftRelaxed, applyHead, worldQ, R, head, info: { unitLen, palmHalf, L1, L2 } };
}
if (typeof module !== "undefined") module.exports = makeEngine;



const POSES = {"A":{"w":[0,0,0],"p":[0,0],"t":[-7.8,-10.0,0.0,32.3,41.7],"f":[[0,85,100,60,0],[0,85,100,60,0],[0,85,100,60,0],[0,85,100,60,0]]},"B":{"w":[0,0,0],"p":[0,0],"t":[78.2,-10.0,-0.0,26.9,85.0],"f":[[0,0,0,0,0],[0,0,0,0,0],[0,0,0,0,0],[0,0,0,0,0]]},"C":{"w":[0,-70,0],"p":[0,0],"t":[9.8,35.4,0.0,19.9,16.3],"f":[[0,32,38,25,0],[0,30,38,25,0],[0,30,38,25,0],[0,28,36,25,0]]},"D":{"w":[0,0,0],"p":[0,0],"t":[31.2,13.8,0.0,39.1,31.4],"f":[[0,0,0,0,0],[0,58,80,40,0],[0,62,80,40,0],[0,66,80,40,0]]},"E":{"w":[0,0,0],"p":[0,0],"t":[52.5,-10.0,0.0,61.6,60.5],"f":[[0,62,105,50,0],[0,64,105,50,0],[0,66,105,50,0],[0,68,105,50,0]]},"F":{"w":[0,0,0],"p":[0,0],"t":[7.6,43.5,0.0,-0.0,0.0],"f":[[0,50,62,30,0],[0,0,0,0,0],[7,0,0,0,0],[14,0,0,0,0]]},"G":{"w":[0,165,-90],"p":[0,0],"t":[-8,12,0,0,0],"f":[[0,0,0,0,0],[0,85,100,60,0],[0,85,100,60,0],[0,85,100,60,0]]},"H":{"w":[0,165,-90],"p":[0,0],"t":[39.8,15.4,-0.0,25.8,21.1],"f":[[0,0,0,0,0],[0,0,0,0,0],[0,85,100,60,0],[0,85,100,60,0]]},"I":{"w":[0,0,0],"p":[0,0],"t":[39.8,15.4,-0.0,25.8,21.1],"f":[[0,85,100,60,0],[0,85,100,60,0],[0,85,100,60,0],[0,0,0,0,0]]},"K":{"w":[0,0,0],"p":[0,0],"t":[12.9,5.8,-0.0,0.0,-0.0],"f":[[-9,0,0,0,0],[9,0,0,0,0],[0,85,100,60,0],[0,85,100,60,0]]},"L":{"w":[0,0,0],"p":[0,0],"t":[-85,0,0,0,0],"f":[[0,0,0,0,0],[0,85,100,60,0],[0,85,100,60,0],[0,85,100,60,0]]},"M":{"w":[0,0,0],"p":[0,0],"t":[63.4,-10.0,0.0,17.3,60.3],"f":[[0,75,100,45,0],[0,75,100,45,0],[0,75,100,45,0],[0,80,100,50,0]]},"N":{"w":[0,0,0],"p":[0,0],"t":[55.0,-10.0,-0.0,24.0,85.0],"f":[[0,75,100,45,0],[0,75,100,45,0],[0,80,100,50,0],[0,82,100,50,0]]},"O":{"w":[0,-35,0],"p":[0,0],"t":[15.4,43.9,0.0,0.0,-0.0],"f":[[0,50,55,35,0],[0,52,58,38,0],[0,54,60,40,0],[0,56,62,42,0]]},"P":{"w":[150,0,0],"p":[0,0],"t":[12.9,5.8,-0.0,0.0,-0.0],"f":[[-9,0,0,0,0],[9,0,0,0,0],[0,85,100,60,0],[0,85,100,60,0]]},"Q":{"w":[165,-25,0],"p":[0,0],"t":[-8,12,0,0,0],"f":[[0,0,0,0,0],[0,85,100,60,0],[0,85,100,60,0],[0,85,100,60,0]]},"R":{"w":[0,0,0],"p":[0,0],"t":[39.8,15.4,-0.0,25.8,21.1],"f":[[9,0,0,0,0.2],[-8,0,0,0,0],[0,85,100,60,0],[0,85,100,60,0]]},"S":{"w":[0,0,0],"p":[0,0],"t":[38.4,17.6,-0.0,25.3,20.6],"f":[[0,85,100,60,0],[0,85,100,60,0],[0,85,100,60,0],[0,85,100,60,0]]},"T":{"w":[0,0,0],"p":[0,0],"t":[16.3,-0.4,0.0,37.7,30.3],"f":[[0,85,100,60,0],[0,85,100,60,0],[0,85,100,60,0],[0,85,100,60,0]]},"U":{"w":[0,0,0],"p":[0,0],"t":[39.8,15.4,-0.0,25.8,21.1],"f":[[-1,0,0,0,0],[1,0,0,0,0],[0,85,100,60,0],[0,85,100,60,0]]},"V":{"w":[0,0,0],"p":[0,0],"t":[39.8,15.4,-0.0,25.8,21.1],"f":[[-13,0,0,0,0],[13,0,0,0,0],[0,85,100,60,0],[0,85,100,60,0]]},"W":{"w":[0,0,0],"p":[0,0],"t":[43.7,17.0,0.0,23.2,19.0],"f":[[-14,0,0,0,0],[0,0,0,0,0],[14,0,0,0,0],[0,85,100,60,0]]},"X":{"w":[0,0,0],"p":[0,0],"t":[38.4,17.6,-0.0,25.3,20.6],"f":[[0,8,100,25,0],[0,85,100,60,0],[0,85,100,60,0],[0,85,100,60,0]]},"Y":{"w":[0,0,0],"p":[0,0],"t":[-85,0,0,0,0],"f":[[0,85,100,60,0],[0,85,100,60,0],[0,85,100,60,0],[16,0,0,0,0]]},"J":[{"w":[0,0,0],"p":[0.2,1.1],"t":[39.8,15.4,-0.0,25.8,21.1],"f":[[0,85,100,60,0],[0,85,100,60,0],[0,85,100,60,0],[0,0,0,0,0]]},{"w":[0,0,8],"p":[0.2,0.2],"t":[39.8,15.4,-0.0,25.8,21.1],"f":[[0,85,100,60,0],[0,85,100,60,0],[0,85,100,60,0],[0,0,0,0,0]]},{"w":[10,0,30],"p":[0.0,-0.7],"t":[39.8,15.4,-0.0,25.8,21.1],"f":[[0,85,100,60,0],[0,85,100,60,0],[0,85,100,60,0],[0,0,0,0,0]]},{"w":[25,0,55],"p":[-0.5,-1.1],"t":[39.8,15.4,-0.0,25.8,21.1],"f":[[0,85,100,60,0],[0,85,100,60,0],[0,85,100,60,0],[6,30,35,20,0]]}],"Z":[{"w":[20,0,0],"p":[-1.3,1.1],"t":[39.8,15.4,-0.0,25.8,21.1],"f":[[0,0,0,0,0],[0,85,100,60,0],[0,85,100,60,0],[0,85,100,60,0]]},{"w":[20,0,0],"p":[1.3,1.1],"t":[39.8,15.4,-0.0,25.8,21.1],"f":[[0,0,0,0,0],[0,85,100,60,0],[0,85,100,60,0],[0,85,100,60,0]]},{"w":[20,0,0],"p":[-1.3,-0.9],"t":[39.8,15.4,-0.0,25.8,21.1],"f":[[0,0,0,0,0],[0,85,100,60,0],[0,85,100,60,0],[0,85,100,60,0]]},{"w":[20,0,0],"p":[1.3,-0.9],"t":[39.8,15.4,-0.0,25.8,21.1],"f":[[0,0,0,0,0],[0,85,100,60,0],[0,85,100,60,0],[0,85,100,60,0]]}],"rest":{"w":[0,0,0],"p":[0,0],"t":[-35,15,0,8,6],"f":[[-2,14,18,10,0],[0,16,22,12,0],[2,18,24,12,0],[4,20,24,12,0]]}};

(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);

  /* ---------- pose data -> flat vectors ---------- */
  // layout: 0-2 wrist rotation, 3-4 hand offset, 5-9 thumb, 10+5*i finger i (spread, mcp, pip, dip, depth)
  function toVec(p) { const v = p.w.concat(p.p, p.t); p.f.forEach((f) => f.forEach((n) => v.push(n))); return v; }
  function frameOf(v) {
    const f = []; for (let i = 0; i < 4; i++) { const o = 10 + 5 * i; f.push([v[o], v[o + 1], v[o + 2], v[o + 3], v[o + 4]]); }
    return { w: v.slice(0, 3), p: v.slice(3, 5), t: v.slice(5, 10), f: f };
  }
  const VEC = {};
  for (let c = 65; c < 91; c++) { const L = String.fromCharCode(c), p = POSES[L]; VEC[L] = Array.isArray(p) ? p.map(toVec) : [toVec(p)]; }
  const REST = toVec(POSES.rest);

  /* ---------- scene ---------- */
  const stageEl = $("av-stage"), canvas = $("av-gl"), insetEl = $("av-inset"), loadingEl = $("av-loading");
  let renderer = null, scene, cam, cam2, floorMat, stageColor = new THREE.Color(0xdbe3e6);
  let model = null, eng = null, H = 186, handBone = null, knuckleBone = null;

  function cssColor(name, fallback) { return getComputedStyle(document.getElementById("av-stage")).getPropertyValue(name).trim() || fallback; }
  function readTheme() {
    if (!renderer) return;
    floorMat.color.set(cssColor("--floor", "#c9d4d8")).convertSRGBToLinear();
    stageColor.set(cssColor("--stage", "#dbe3e6"));
  }

  function fail(msg) { loadingEl.textContent = msg; loadingEl.hidden = false; }

  try {
    if (typeof THREE === "undefined" || !THREE.GLTFLoader) throw new Error("three.js or its loader did not load");
    renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, alpha: true });
    renderer.outputEncoding = THREE.sRGBEncoding;
    scene = new THREE.Scene();
    cam = new THREE.PerspectiveCamera(36, 0.8, 5, 3000);
    cam2 = new THREE.PerspectiveCamera(30, 1, 2, 3000);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x99a3ad, 0.55));
    const key = new THREE.DirectionalLight(0xfff4e8, 0.9); key.position.set(120, 260, 300); scene.add(key);
    const rim = new THREE.DirectionalLight(0xdfeaff, 0.5); rim.position.set(-260, 160, -240); scene.add(rim);
    floorMat = new THREE.MeshBasicMaterial();
    try {   // soft studio reflections so skin and cloth pick up gentle highlights
      const pm = new THREE.PMREMGenerator(renderer), env = new THREE.Scene();
      env.add(new THREE.Mesh(new THREE.BoxGeometry(40, 40, 40), new THREE.MeshBasicMaterial({ color: 0x78838c, side: THREE.BackSide })));
      const panel = (w, h, x, y, z, v) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(v, v, v), side: THREE.DoubleSide })); m.position.set(x, y, z); m.lookAt(0, 0, 0); env.add(m); };
      panel(14, 10, 9, 10, 14, 6); panel(10, 10, -15, 5, 4, 2.5); panel(20, 5, 0, 17, -8, 3);
      scene.environment = pm.fromScene(env, 0.03).texture; pm.dispose();
    } catch (_) { /* optional */ }
    readTheme();
  } catch (e) {
    renderer = null;
    fail("The 3D view needs WebGL and the three.js scripts, which this browser or network did not provide.");
  }

  /* ---------- camera ---------- */
  const view = { yaw: 0, pitch: 0.05 };
  const PRESETS = {
    full: () => ({ tx: 0, ty: 0.5 * H, dist: 1.62 * H }),
    upper: () => ({ tx: -0.04 * H, ty: 0.8 * H, dist: 0.62 * H }),
    face: () => ({ tx: 0, ty: 0.905 * H, dist: 0.3 * H })
  };
  let preset = "full"; const camS = { tx: 0, ty: 93, dist: 300 };
  function place(c, tx, ty, tz, dist, yaw, pitch) {
    c.position.set(tx + dist * Math.sin(yaw) * Math.cos(pitch), ty + dist * Math.sin(pitch), tz + dist * Math.cos(yaw) * Math.cos(pitch));
    c.lookAt(tx, ty, tz);
  }
  function setPreset(name) { preset = name; ["full", "upper", "face"].forEach((n) => $("av-v-" + n).setAttribute("aria-pressed", String(n === name))); }

  let inset = { x: 0, y: 0, w: 0, h: 0 };
  function measureInset() {
    const r = insetEl.getBoundingClientRect(), s = stageEl.getBoundingClientRect();
    inset = { x: r.left - s.left, y: s.bottom - r.bottom, w: r.width, h: r.height };
  }
  function resize() {
    if (!renderer) return;
    const w = stageEl.clientWidth, h = stageEl.clientHeight; if (!w || !h) return;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix(); measureInset();
  }

  /* ---------- load the avatar ---------- */
  function onModel(gltf) {
    model = gltf.scene; scene.add(model); model.updateMatrixWorld(true);
    let skinned = null; model.traverse((o) => { if (o.isSkinnedMesh) { skinned = o; o.frustumCulled = false; } });
    if (!skinned) { fail("The avatar file has no skinned mesh."); return; }
    skinned.bind(skinned.skeleton, new THREE.Matrix4());           // skin in world space, as the glTF spec defines
    if (skinned.material) { skinned.material.envMapIntensity = 0.75; skinned.material.needsUpdate = true; }
    const bones = skinned.skeleton.bones, tmp = new THREE.Vector3();
    const wp = (b) => b.getWorldPosition(new THREE.Vector3());
    let top = 0; bones.forEach((b) => { top = Math.max(top, wp(b).y); }); H = top + 4;
    eng = makeEngine(THREE, bones, wp);
    handBone = eng.R.Right.hand; knuckleBone = eng.R.Right.fingers[1][0];
    eng.applyLeftRelaxed();
    // floor and soft contact shadow, sized to the avatar
    const floor = new THREE.Mesh(new THREE.CircleGeometry(0.5 * H, 64), floorMat); floor.rotation.x = -Math.PI / 2; floor.position.y = -0.2; scene.add(floor);
    const sc = document.createElement("canvas"); sc.width = sc.height = 128; const g = sc.getContext("2d");
    const grd = g.createRadialGradient(64, 64, 6, 64, 64, 62); grd.addColorStop(0, "rgba(0,0,0,0.38)"); grd.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = grd; g.fillRect(0, 0, 128, 128);
    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(0.34 * H, 0.34 * H), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(sc), transparent: true, depthWrite: false }));
    shadow.rotation.x = -Math.PI / 2; shadow.position.y = 0.2; scene.add(shadow);
    Object.assign(camS, PRESETS[preset]());
    key_light_scale(); loadingEl.hidden = true; ready = true;
  }
  function key_light_scale() { /* directional lights are direction-only; nothing to scale */ }
  let ready = false;

  let loadStarted = false;
  function startLoad() {
    if (!renderer || loadStarted) return; loadStarted = true;
    fetch("../fingerspell/avatar.b64.txt").then((r) => r.ok ? r : fetch("avatar.b64.txt")).then((r) => r.ok ? r : fetch("avatar_b64.txt")).then((r) => { if (!r.ok) throw new Error("HTTP " + r.status); return r.text(); })
      .then((txt) => {   // the host serves text, so the .glb travels as base64
        const bin = atob(txt.trim()), u8 = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
        new THREE.GLTFLoader().parse(u8.buffer, "", onModel, () => fail("The avatar could not be read."));
      })
      .catch(() => fail("Avatar file not found. Put avatar.b64.txt next to index.html and open the page through http://127.0.0.1:5500/"));
  }

  /* ---------- animation ---------- */
  const ease = (t) => t * t * (3 - 2 * t);
  const A = { steps: [], i: 0, cur: VEC.A[0].slice(), speed: 1, onStep: null, onDone: null, running: false };
  let visible = false, last = 0; const hp = new THREE.Vector3(), kp = new THREE.Vector3();

  function tick(now) {
    const dt = Math.min((now - (last || now)) / 1000, 0.1); last = now;
    if (A.running) {
      const s = A.steps[A.i];
      if (!s) { A.running = false; if (A.onDone) A.onDone(); }
      else {
        if (s.start == null) { s.start = now; s.from = A.cur.slice(); if (A.onStep) A.onStep(s); }
        const d = s.dur / A.speed, el = now - s.start;
        if (el < d) { const k = ease(el / d); for (let n = 0; n < A.cur.length; n++) A.cur[n] = s.from[n] + (s.vec[n] - s.from[n]) * k; }
        else { for (let n = 0; n < A.cur.length; n++) A.cur[n] = s.vec[n]; if (el >= d + s.hold / A.speed) A.i++; }
      }
    }
    if (renderer && ready && visible) {
      eng.applyRight(frameOf(A.cur));
      eng.applyHead(Math.sin(now / 2300) * 4, Math.sin(now / 3100) * 1.8 - 1);
      model.updateMatrixWorld(true);
      const sway = $("av-sway").checked && !drag.active ? Math.sin(now / 1700) * 0.18 : 0;
      const yaw = view.yaw + sway, tgt = PRESETS[preset](), k = 1 - Math.exp(-dt * 6);
      camS.tx += (tgt.tx - camS.tx) * k; camS.ty += (tgt.ty - camS.ty) * k; camS.dist += (tgt.dist - camS.dist) * k;
      place(cam, camS.tx, camS.ty, 0, camS.dist, yaw, view.pitch);
      const W = stageEl.clientWidth, Hh = stageEl.clientHeight, showInset = $("av-showinset").checked && inset.w > 0;
      renderer.setScissorTest(false); renderer.setViewport(0, 0, W, Hh); renderer.setClearColor(0x000000, 0); renderer.render(scene, cam);
      if (showInset) {
        handBone.getWorldPosition(hp); knuckleBone.getWorldPosition(kp); hp.add(kp).multiplyScalar(0.5);
        place(cam2, hp.x, hp.y + 1.5, hp.z, 0.24 * H, yaw, view.pitch);
        renderer.setScissorTest(true); renderer.setViewport(inset.x, inset.y, inset.w, inset.h); renderer.setScissor(inset.x, inset.y, inset.w, inset.h);
        renderer.setClearColor(stageColor, 1); renderer.render(scene, cam2); renderer.setScissorTest(false);
      }
    }
    requestAnimationFrame(tick);
  }

  function buildSteps(text) {
    const steps = [], chars = []; let prev = null;
    for (const raw of text.toUpperCase()) {
      if (raw === " ") {
        if (chars.length && chars[chars.length - 1] !== " ") { chars.push(" "); steps.push({ vec: REST, dur: 450, hold: 300, ch: " ", idx: chars.length - 1 }); }
        prev = null; continue;
      }
      if (raw < "A" || raw > "Z") continue;
      chars.push(raw); const idx = chars.length - 1, frames = VEC[raw];
      if (prev === raw) { const b = frames[0].slice(); b[4] -= 0.35; steps.push({ vec: b, dur: 160, hold: 0, ch: raw, idx: idx, quiet: true }); }
      frames.forEach((vec, k) => { const lastF = k === frames.length - 1; steps.push({ vec: vec, dur: k === 0 ? 450 : 420, hold: lastF ? 650 : (k === 0 ? 150 : 0), ch: raw, idx: idx }); });
      prev = raw;
    }
    while (chars.length && chars[chars.length - 1] === " ") { chars.pop(); steps.pop(); }
    return { steps: steps, chars: chars };
  }

  /* ---------- UI ---------- */
  const keysEl = $("av-keys"), bigEl = $("av-bigletter"), rowEl = $("av-wordrow"), spellBtn = $("av-spellbtn"), wordEl = $("av-word"), keyBtns = {};
  for (let c = 65; c < 91; c++) {
    const L = String.fromCharCode(c), b = document.createElement("button");
    b.type = "button"; b.className = "key" + (L === "J" || L === "Z" ? " motion" : "");
    b.textContent = L; b.setAttribute("aria-pressed", L === "A" ? "true" : "false"); b.setAttribute("aria-label", "Letter " + L);
    b.addEventListener("click", () => { stopWord(); playSteps(buildSteps(L), false); });
    keysEl.appendChild(b); keyBtns[L] = b;
  }
  function markKey(ch) { for (const L in keyBtns) keyBtns[L].setAttribute("aria-pressed", L === ch ? "true" : "false"); }
  let wordMode = false, chips = [];
  function renderWord(chars) {
    rowEl.textContent = ""; chips = [];
    chars.forEach((c) => { const s = document.createElement("span"); s.textContent = c === " " ? "" : c; if (c === " ") s.className = "sp"; rowEl.appendChild(s); chips.push(s); });
  }
  function onStep(s) {
    if (s.quiet) return;
    bigEl.textContent = s.ch === " " ? "·" : s.ch; document.dispatchEvent(new CustomEvent("avatar:letter", { detail: s.ch })); markKey(s.ch === " " ? "" : s.ch);
    if (wordMode) chips.forEach((c, n) => { c.classList.toggle("on", n === s.idx); c.classList.toggle("done", n < s.idx); });
  }
  function playSteps(built, isWord) {
    wordMode = isWord; if (!isWord) renderWord([]);
    A.steps = built.steps; A.i = 0; A.running = built.steps.length > 0; A.onStep = onStep;
    A.onDone = () => {
      if (wordMode && $("av-repeat").checked) { playSteps(buildSteps(wordEl.value), true); return; }
      if (wordMode) { spellBtn.textContent = "Spell"; wordMode = false; chips.forEach((c) => { c.classList.remove("on"); c.classList.add("done"); }); }
    };
    if (isWord) { renderWord(built.chars); spellBtn.textContent = "Stop"; }
  }
  function stopWord() { if (wordMode) { A.running = false; A.steps = []; wordMode = false; spellBtn.textContent = "Spell"; renderWord([]); } }

  $("av-spellform").addEventListener("submit", (e) => {
    e.preventDefault();
    if (wordMode) { stopWord(); return; }
    const built = buildSteps(wordEl.value); if (!built.steps.length) { wordEl.focus(); return; }
    playSteps(built, true);
  });
  wordEl.addEventListener("input", () => { wordEl.value = wordEl.value.replace(/[^a-zA-Z ]/g, ""); });
  $("av-speed").addEventListener("input", (e) => { A.speed = parseFloat(e.target.value); $("av-speedval").textContent = A.speed + "×"; });
  ["full", "upper", "face"].forEach((n) => $("av-v-" + n).addEventListener("click", () => setPreset(n)));
  $("av-showinset").addEventListener("change", () => { insetEl.hidden = !$("av-showinset").checked; measureInset(); });

  /* ---------- orbit by drag ---------- */
  const drag = { active: false, x: 0, y: 0 };
  canvas.addEventListener("pointerdown", (e) => { drag.active = true; drag.x = e.clientX; drag.y = e.clientY; try { canvas.setPointerCapture(e.pointerId); } catch (_) {} });
  canvas.addEventListener("pointermove", (e) => {
    if (!drag.active) return;
    view.yaw += -(e.clientX - drag.x) * 0.01;
    view.pitch = Math.max(-0.35, Math.min(0.9, view.pitch + (e.clientY - drag.y) * 0.006));
    drag.x = e.clientX; drag.y = e.clientY;
  });
  const endDrag = () => { drag.active = false; };
  canvas.addEventListener("pointerup", endDrag); canvas.addEventListener("pointercancel", endDrag);
  const resetView = () => { view.yaw = 0; view.pitch = 0.05; };
  canvas.addEventListener("dblclick", resetView); $("av-resetview").addEventListener("click", resetView);

  /* ---------- theme + size ---------- */
  if (renderer) {
    new ResizeObserver(resize).observe(stageEl); resize();
    const re = () => readTheme();
    if (window.matchMedia) { const mq = window.matchMedia("(prefers-color-scheme: dark)"); (mq.addEventListener ? mq.addEventListener("change", re) : mq.addListener(re)); }
    new MutationObserver(re).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  }
  if (renderer) new IntersectionObserver((en) => { visible = en[0].isIntersecting; if (visible) startLoad(); }, { threshold: 0.05 }).observe(stageEl);
  $("av-sway").checked = !(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  window.Avatar = { sign(L) { startLoad(); stopWord(); playSteps(buildSteps(L), false); } };
  requestAnimationFrame(tick);
})();
