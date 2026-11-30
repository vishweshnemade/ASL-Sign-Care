/* SignBridge: sign recipes (handshapes, positions, movements) + timeline builder.
 * Depends on avatar.js (HS, K, idleR, idleL, sample, ...).
 *
 * Every recipe is written from ASL dictionary descriptions. Each one carries:
 *   how    = what the sources say (this is what the team must check against a video dictionary)
 *   unsure = the details the sources did NOT give, so I chose them; check these first
 * Coordinates: x right, y down, in pixels from the avatar's torso origin. Head centre is (0,-110).
 */
(function () {
  var CURL = [85, 100, 55, 0];
  /* thumb lying across the curled fingers (used by H, I, point) */
  var TH_ACROSS = [[0.0, 0.45, 0.85], [-0.5, 0.3, 0.8], [-0.8, 0.2, 0.55]];

  /* ---------- handshapes (finger = [flex at knuckle, flex at middle joint, flex at tip joint, sideways tilt], degrees) ---------- */
  HS.point = { f: { idx: [0, 0, 0, 0], mid: CURL.slice(), ring: CURL.slice(), pnk: CURL.slice() }, th: [[0.1, 0.45, 0.85], [-0.4, 0.4, 0.8], [-0.6, 0.35, 0.7]] };
  HS.five = { f: { idx: [0, 0, 0, 9], mid: [0, 0, 0, 3], ring: [0, 0, 0, -4], pnk: [0, 0, 0, -11] }, th: [[0.8, 0.55, 0.15], [0.88, 0.46, 0.1], [0.92, 0.38, 0.08]] };
  HS.claw = { f: { idx: [28, 42, 28, 6], mid: [28, 44, 28, 2], ring: [28, 42, 28, -3], pnk: [28, 40, 26, -8] }, th: [[0.7, 0.5, 0.5], [0.6, 0.45, 0.65], [0.45, 0.4, 0.8]] };
  HS.H = { f: { idx: [0, 0, 0, 0], mid: [0, 0, 0, 0], ring: CURL.slice(), pnk: CURL.slice() }, th: TH_ACROSS };
  /* fingerspelling letters used so far (palm faces the viewer) */
  HS.L_A = { f: { idx: CURL.slice(), mid: CURL.slice(), ring: CURL.slice(), pnk: CURL.slice() }, th: [[0.45, 0.8, 0.35], [0.2, 0.97, 0.15], [0.12, 0.99, 0.1]] };
  HS.L_I = { f: { idx: CURL.slice(), mid: CURL.slice(), ring: CURL.slice(), pnk: [0, 0, 0, -3] }, th: TH_ACROSS };
  HS.L_N = { f: { idx: [80, 100, 50, 0], mid: [80, 100, 50, 0], ring: [88, 100, 55, 0], pnk: [90, 100, 55, 0] }, th: [[-0.1, 0.35, 0.9], [-0.6, 0.12, 0.8], [-0.9, 0.0, 0.45]] };
  HS.L_T = { f: { idx: CURL.slice(), mid: CURL.slice(), ring: CURL.slice(), pnk: CURL.slice() }, th: [[0.0, 0.6, 0.8], [-0.2, 0.75, 0.62], [-0.15, 0.85, 0.5]] };

  HS.fist = { f: { idx: CURL.slice(), mid: CURL.slice(), ring: CURL.slice(), pnk: CURL.slice() }, th: TH_ACROSS };
  HS.flatO = { f: { idx: [40, 45, 25, 4], mid: [42, 48, 25, 1], ring: [44, 48, 25, -3], pnk: [46, 48, 25, -8] }, th: [[0.5, 0.6, 0.5], [0.3, 0.6, 0.7], [0.1, 0.5, 0.85]] };
  HS.cee = { f: { idx: [30, 30, 20, 2], mid: [30, 30, 20, 0], ring: [30, 30, 20, -2], pnk: [30, 30, 20, -4] }, th: [[0.7, 0.6, 0.3], [0.75, 0.5, 0.4], [0.7, 0.45, 0.5]] };

  var P = function (t, x, y, h, dir, palm, s) { return K(t, x, y, s || 1, h, dir, palm); };
  var SIGNS = {};

  /* ---- signs checked against the sources ---- */
  SIGNS['HELLO'] = {
    dur: 3.0, both: false, yaw: 0.5, pitch: 0.1, zoom: 2.1,
    how: 'Flat hand, fingers together, thumb out, near the forehead. Short salute-like arc outward. Smile.',
    unsure: 'Exact arc size and which side of the forehead.',
    R: [idleR(0), P(0.8, -72, -132, 'flatThumbOut', [0.15, 1, 0.1], [0.35, 0, 0.94]), P(1.1, -72, -132, 'flatThumbOut', [0.15, 1, 0.1], [0.35, 0, 0.94]),
      P(1.9, -158, -170, 'flatThumbOut', [-0.35, 0.85, 0.35], [0.2, 0.1, 0.97], 1.1), P(2.3, -160, -162, 'flatThumbOut', [-0.35, 0.85, 0.35], [0.2, 0.1, 0.97], 1.1), idleR(3.0)],
    L: [idleL(0), idleL(3.0)]
  };
  SIGNS['THANK YOU'] = {
    dur: 3.0, both: false, yaw: 1.0, pitch: 0.5, zoom: 2.1,
    how: 'Flat hand at the lips or chin, palm toward you. Moves forward and slightly down. Smile.',
    unsure: 'Palm direction at the end differs between sources (forward-down used).',
    R: [idleR(0), P(0.8, -14, -56, 'flatThumbOut', [0.1, 1, 0], [0.1, 0, -1]), P(1.2, -14, -56, 'flatThumbOut', [0.1, 1, 0], [0.1, 0, -1]),
      P(1.9, -70, 10, 'flatThumbOut', [-0.1, -0.25, 0.96], [0.25, 0.95, 0.1], 1.25), P(2.3, -70, 10, 'flatThumbOut', [-0.1, -0.25, 0.96], [0.25, 0.95, 0.1], 1.25), idleR(3.0)],
    L: [idleL(0), idleL(3.0)]
  };
  SIGNS['HELP'] = {
    dur: 4.2, both: true, yaw: 0.6, pitch: 0.6, zoom: 1.6,
    how: 'Non-dominant hand flat, palm up. Dominant hand is a fist with the thumb up and rests on it. Lift both.',
    unsure: 'How high the lift goes.',
    R: [idleR(0), P(0.8, 34, 4, 'aThumbUp', [-0.2, 0, 1], [1, 0, 0.15]), P(1.3, 44, 36, 'aThumbUp', [-0.2, 0, 1], [1, 0, 0.15]), P(1.6, 44, 36, 'aThumbUp', [-0.2, 0, 1], [1, 0, 0.15]),
      P(2.3, 44, -14, 'aThumbUp', [-0.2, 0, 1], [1, 0, 0.15]), P(2.6, 44, -14, 'aThumbUp', [-0.2, 0, 1], [1, 0, 0.15]), P(3.3, 44, 36, 'aThumbUp', [-0.2, 0, 1], [1, 0, 0.15]), idleR(4.2)],
    L: [idleL(0), P(0.8, 52, 62, 'flatThumbSide', [-0.3, 0, 0.95], [0, 1, 0]), P(1.6, 52, 62, 'flatThumbSide', [-0.3, 0, 0.95], [0, 1, 0]),
      P(2.3, 52, 12, 'flatThumbSide', [-0.3, 0, 0.95], [0, 1, 0]), P(2.6, 52, 12, 'flatThumbSide', [-0.3, 0, 0.95], [0, 1, 0]), P(3.3, 52, 62, 'flatThumbSide', [-0.3, 0, 0.95], [0, 1, 0]), idleL(4.2)]
  };

  /* ---- new signs (sources checked for handshape + movement; placement chosen by me, see "unsure") ---- */
  SIGNS['YOU'] = {
    dur: 2.2, both: false, yaw: 0.5, pitch: 0.2, zoom: 2.2,
    how: 'Point the index finger toward the person you are talking to.',
    unsure: 'The little push forward at the end is my choice.',
    R: [idleR(0), P(0.5, -56, -6, 'point', [0.45, 0.15, 0.9], [-0.4, -0.8, 0.3]), P(0.9, -56, -6, 'point', [0.45, 0.15, 0.9], [-0.4, -0.8, 0.3]),
      P(1.15, -42, -16, 'point', [0.45, 0.15, 0.9], [-0.4, -0.8, 0.3]), P(1.5, -42, -16, 'point', [0.45, 0.15, 0.9], [-0.4, -0.8, 0.3]), idleR(2.2)],
    L: [idleL(0), idleL(2.2)]
  };
  SIGNS['ME'] = {
    dur: 2.0, both: false, yaw: 0.6, pitch: 0.2, zoom: 2.2, notInVocab: true,
    how: 'Point the index finger at your own chest.',
    unsure: 'ME is not in your sign-to-text list yet; add it to vocab.js if you want it recognised too.',
    R: [idleR(0), P(0.5, -74, 30, 'point', [0.62, 0.3, -0.72], [0.3, -0.8, -0.3]), P(0.8, -66, 32, 'point', [0.62, 0.3, -0.72], [0.3, -0.8, -0.3]),
      P(1.1, -74, 30, 'point', [0.62, 0.3, -0.72], [0.3, -0.8, -0.3]), P(1.4, -74, 30, 'point', [0.62, 0.3, -0.72], [0.3, -0.8, -0.3]), idleR(2.0)],
    L: [idleL(0), idleL(2.0)]
  };
  SIGNS['MY'] = {
    dur: 2.4, both: false, yaw: 0.9, pitch: 0.3, zoom: 2.0,
    how: 'Flat hand pressed on the chest.',
    unsure: 'Which way the fingers point (up-left used) and the palm tilt; check on a video.',
    R: [idleR(0), P(0.6, -62, 36, 'flatThumbSide', [0.85, 0.5, -0.15], [0, 0, -1]), P(1.0, -54, 36, 'flatThumbSide', [0.85, 0.5, -0.15], [0, 0, -1]),
      P(1.6, -54, 36, 'flatThumbSide', [0.85, 0.5, -0.15], [0, 0, -1]), idleR(2.4)],
    L: [idleL(0), idleL(2.4)]
  };
  SIGNS['NAME'] = {
    dur: 3.0, both: true, yaw: 0.2, pitch: 0.25, zoom: 1.5,
    how: 'Both hands in the H shape (index and middle fingers together). The fingers of one hand tap across the fingers of the other, usually twice.',
    unsure: 'Palm direction, which hand is on top, and the crossing angle were not given; chosen as the common classroom form. Check this first.',
    R: [idleR(0), P(0.7, -18, -70, 'H', [0.55, -0.83, 0.05], [0, -0.2, -1]), P(1.0, -18, -62, 'H', [0.55, -0.83, 0.05], [0, -0.2, -1]), P(1.2, -18, -74, 'H', [0.55, -0.83, 0.05], [0, -0.2, -1]),
      P(1.4, -18, -62, 'H', [0.55, -0.83, 0.05], [0, -0.2, -1]), P(1.7, -18, -66, 'H', [0.55, -0.83, 0.05], [0, -0.2, -1]), idleR(3.0)],
    L: [idleL(0), P(0.7, 108, -6, 'H', [-1, 0.05, 0.05], [0, -0.5, -0.85]), P(1.7, 108, -6, 'H', [-1, 0.05, 0.05], [0, -0.5, -0.85]), idleL(3.0)]
  };
  SIGNS['WHAT'] = {
    dur: 3.0, both: true, yaw: 0.0, pitch: 0.9, zoom: 1.4, face: 'wh',
    how: 'Both hands open, palms up, in front of the body. Shake them side to side a little. Eyebrows down.',
    unsure: 'There is also an older one-finger-across-the-palm form; this is the common one.',
    R: [idleR(0), P(0.7, -66, 44, 'five', [0.15, 0.4, 0.9], [0, 1, 0.25]), P(0.95, -54, 44, 'five', [0.15, 0.4, 0.9], [0, 1, 0.25]), P(1.2, -78, 44, 'five', [0.15, 0.4, 0.9], [0, 1, 0.25]),
      P(1.45, -54, 44, 'five', [0.15, 0.4, 0.9], [0, 1, 0.25]), P(1.7, -78, 44, 'five', [0.15, 0.4, 0.9], [0, 1, 0.25]), P(1.95, -66, 44, 'five', [0.15, 0.4, 0.9], [0, 1, 0.25]), idleR(3.0)],
    L: [idleL(0), P(0.7, 66, 44, 'five', [-0.15, 0.4, 0.9], [0, 1, 0.25]), P(0.95, 78, 44, 'five', [-0.15, 0.4, 0.9], [0, 1, 0.25]), P(1.2, 54, 44, 'five', [-0.15, 0.4, 0.9], [0, 1, 0.25]),
      P(1.45, 78, 44, 'five', [-0.15, 0.4, 0.9], [0, 1, 0.25]), P(1.7, 54, 44, 'five', [-0.15, 0.4, 0.9], [0, 1, 0.25]), P(1.95, 66, 44, 'five', [-0.15, 0.4, 0.9], [0, 1, 0.25]), idleL(3.0)]
  };
  SIGNS['WANT'] = {
    dur: 3.0, both: true, yaw: 0.0, pitch: 0.9, zoom: 1.4,
    how: 'Both hands start as open 5-hands, palms up. Bring them back toward you while the fingers curl into claw shapes.',
    unsure: 'How far back the hands travel.',
    R: [idleR(0), P(0.7, -66, 40, 'five', [0.12, 0.4, 0.9], [0, 1, 0.25]), P(1.0, -66, 40, 'five', [0.12, 0.4, 0.9], [0, 1, 0.25]), P(1.7, -52, 58, 'claw', [0.12, 0.45, 0.88], [0, 1, 0.25]),
      P(2.1, -52, 58, 'claw', [0.12, 0.45, 0.88], [0, 1, 0.25]), idleR(3.0)],
    L: [idleL(0), P(0.7, 66, 40, 'five', [-0.12, 0.4, 0.9], [0, 1, 0.25]), P(1.0, 66, 40, 'five', [-0.12, 0.4, 0.9], [0, 1, 0.25]), P(1.7, 52, 58, 'claw', [-0.12, 0.45, 0.88], [0, 1, 0.25]),
      P(2.1, 52, 58, 'claw', [-0.12, 0.45, 0.88], [0, 1, 0.25]), idleL(3.0)]
  };

  /* ---- signs added for the conversation demo. Sources (Lifeprint) gave handshape + movement + chest/face location only;
     palm direction and exact size are my choices and are listed in "unsure". ---- */
  var ID = function (d) { return [idleR(d)]; };
  SIGNS['YES'] = {
    dur: 2.2, both: false, yaw: 0.5, pitch: 0.2, zoom: 2.2,
    how: 'S-hand (fist) bobs up and down from the wrist, like a head nodding.',
    unsure: 'Palm direction (facing forward used) and nod size.',
    R: [idleR(0), P(0.6, -50, 0, 'fist', [0.1, 1, 0.2], [0.2, 0, 1]), P(0.85, -50, 14, 'fist', [0.1, 0.7, 0.7], [0.2, 0, 1]), P(1.1, -50, 0, 'fist', [0.1, 1, 0.2], [0.2, 0, 1]),
      P(1.35, -50, 14, 'fist', [0.1, 0.7, 0.7], [0.2, 0, 1]), P(1.6, -50, 0, 'fist', [0.1, 1, 0.2], [0.2, 0, 1]), idleR(2.2)],
    L: [idleL(0), idleL(2.2)]
  };
  var circ = function (cx, cy, r, t0, turns, h, dir, palm, n) {
    var out = [], steps = Math.round(8 * turns);
    for (var i = 0; i <= steps; i++) { var a = Math.PI / 2 - (i / 8) * 2 * Math.PI;   // clockwise as the viewer sees it
      out.push(P(t0 + i * (0.9 * turns / steps), cx + r * Math.cos(a), cy - r * Math.sin(a), h, dir, palm)); }
    return out;
  };
  SIGNS['PLEASE'] = {
    dur: 3.2, both: false, yaw: 0.9, pitch: 0.3, zoom: 2.0,
    how: 'Flat hand on the centre of the chest, rubbing in a circle a few times (clockwise as the viewer sees it).',
    unsure: 'Fingers point left-up and the palm faces the chest (my choice); circle size.',
    R: [idleR(0)].concat(circ(-34, 36, 16, 0.6, 2, 'flatThumbSide', [0.85, 0.5, -0.15], [0, 0, -1])).concat([idleR(3.2)]),
    L: [idleL(0), idleL(3.2)]
  };
  SIGNS['SORRY'] = {
    dur: 3.2, both: false, yaw: 0.9, pitch: 0.3, zoom: 2.0,
    how: 'A-hand (fist, thumb along the side) on the chest, moving in a couple of clockwise circles. Sorry face.',
    unsure: 'Palm direction (toward the chest used) and circle size. The sources say it may be made slightly in front of the chest.',
    R: [idleR(0)].concat(circ(-34, 34, 14, 0.6, 2, 'aThumbUp', [0.1, 1, 0.1], [0, 0, -1])).concat([idleR(3.2)]),
    L: [idleL(0), idleL(3.2)]
  };
  SIGNS['LOVE'] = {
    dur: 3.0, both: true, yaw: 0.0, pitch: 0.3, zoom: 1.5,
    how: 'Both hands cross over the middle of the chest, held there for a moment.',
    unsure: 'The source text gives only "cross both hands over the middle of your chest": fists, wrists crossed, right hand outside is my choice.',
    R: [idleR(0), P(0.9, -6, 28, 'fist', [0.5, 0.8, 0.3], [0.3, 0, -1]), P(1.2, -6, 30, 'fist', [0.5, 0.8, 0.3], [0.3, 0, -1]), P(2.1, -6, 30, 'fist', [0.5, 0.8, 0.3], [0.3, 0, -1]), idleR(3.0)],
    L: [idleL(0), P(0.9, 6, 32, 'fist', [-0.5, 0.8, 0.3], [-0.3, 0, -1]), P(1.2, 6, 34, 'fist', [-0.5, 0.8, 0.3], [-0.3, 0, -1]), P(2.1, 6, 34, 'fist', [-0.5, 0.8, 0.3], [-0.3, 0, -1]), idleL(3.0)]
  };
  SIGNS['BEAUTIFUL'] = {
    dur: 3.2, both: false, yaw: 0.5, pitch: 0.2, zoom: 2.0,
    how: 'Relaxed 5-hand travels a rounded path in front of the face, then closes like a flower (flat-O) at the end.',
    unsure: 'Palm faces the face; circle direction and where it ends are my choice.',
    R: [idleR(0), P(0.7, -50, -150, 'five', [0.0, 1, 0.1], [0.1, 0, -1]), P(1.2, -20, -178, 'five', [-0.3, 0.9, 0.2], [0.1, 0.1, -1]), P(1.7, 22, -150, 'five', [-0.2, 0.9, 0.3], [0.1, 0.1, -1]),
      P(2.1, -16, -108, 'flatO', [-0.1, 0.9, 0.4], [0.1, 0.1, -1]), P(2.5, -16, -108, 'flatO', [-0.1, 0.9, 0.4], [0.1, 0.1, -1]), idleR(3.2)],
    L: [idleL(0), idleL(3.2)]
  };
  SIGNS['FINISH'] = {
    dur: 2.6, both: true, yaw: 0.0, pitch: 0.3, zoom: 1.5,
    how: 'Both hands open, fingers up, palms toward you. Twist both quickly so the palms turn forward.',
    unsure: 'Hand height and twist speed; a single twist looks more final.',
    R: [idleR(0), P(0.7, -60, 10, 'five', [0.12, 1, 0.1], [0.1, 0, -1]), P(1.0, -60, 10, 'five', [0.12, 1, 0.1], [0.1, 0, -1]), P(1.4, -64, 8, 'five', [0.2, 1, 0.1], [-0.2, 0.2, 1]), P(1.9, -64, 8, 'five', [0.2, 1, 0.1], [-0.2, 0.2, 1]), idleR(2.6)],
    L: [idleL(0), P(0.7, 60, 10, 'five', [-0.12, 1, 0.1], [-0.1, 0, -1]), P(1.0, 60, 10, 'five', [-0.12, 1, 0.1], [-0.1, 0, -1]), P(1.4, 64, 8, 'five', [-0.2, 1, 0.1], [0.2, 0.2, 1]), P(1.9, 64, 8, 'five', [-0.2, 1, 0.1], [0.2, 0.2, 1]), idleL(2.6)]
  };
  SIGNS['HOW'] = {
    dur: 3.0, both: true, yaw: 0.0, pitch: 0.6, zoom: 1.5, face: 'wh',
    how: 'Two curved hands (modified C, thumbs alongside), palms down, knuckles touching. Roll them forward until the palms face up. Eyebrows down.',
    unsure: 'Hand height and how far the roll goes. There are also one-hand and double-roll variants.',
    R: [idleR(0), P(0.7, -26, 20, 'cee', [0.3, 0.2, 0.9], [0, -1, 0.1]), P(1.0, -26, 20, 'cee', [0.3, 0.2, 0.9], [0, -1, 0.1]), P(1.8, -40, 30, 'cee', [0.3, 0.9, 0.3], [0, 0.6, 0.8]), P(2.3, -40, 30, 'cee', [0.3, 0.9, 0.3], [0, 0.6, 0.8]), idleR(3.0)],
    L: [idleL(0), P(0.7, 26, 20, 'cee', [-0.3, 0.2, 0.9], [0, -1, 0.1]), P(1.0, 26, 20, 'cee', [-0.3, 0.2, 0.9], [0, -1, 0.1]), P(1.8, 40, 30, 'cee', [-0.3, 0.9, 0.3], [0, 0.6, 0.8]), P(2.3, 40, 30, 'cee', [-0.3, 0.9, 0.3], [0, 0.6, 0.8]), idleL(3.0)]
  };

  /* ---------- fingerspelling: palm toward the viewer, hand beside the shoulder ---------- */
  var SPELL_POS = { x: -80, y: -52 };
  var LETTERS = {
    A: { h: 'L_A', note: 'Fist, thumb lies against the side of the index finger.' },
    N: { h: 'L_N', note: 'Fist. Index and middle fingers fold over the thumb; thumb tip between middle and ring finger.' },
    I: { h: 'L_I', note: 'Fist with the little finger straight up; thumb across the other fingers.' },
    T: { h: 'L_T', note: 'Fist. Thumb tucked between the index and middle finger.' }
  };
  SIGNS.spell = function (text) {
    var kfs = [idleR(0)], t = 0.7, prev = null, ok = true, missing = [];
    for (var i = 0; i < text.length; i++) {
      var ch = text[i], L = LETTERS[ch];
      if (!L) { missing.push(ch); continue; }
      var x = SPELL_POS.x, y = SPELL_POS.y;
      if (ch === prev) { kfs.push(P(t - 0.12, x + 9, y + 7, L.h, [0.05, 1, 0.05], [0.12, 0, 1])); }   // double letter: small bounce
      kfs.push(P(t, x, y, L.h, [0.05, 1, 0.05], [0.12, 0, 1]));
      kfs.push(P(t + 0.55, x, y, L.h, [0.05, 1, 0.05], [0.12, 0, 1]));
      t += 0.8; prev = ch;
    }
    kfs.push(idleR(t + 0.5));
    return { dur: t + 0.5, both: false, yaw: 0.5, pitch: 0.12, zoom: 2.6, R: kfs, L: [idleL(0), idleL(t + 0.5)], missing: missing,
      how: 'Fingerspelling: each letter is held still, palm toward the viewer.', unsure: 'Letters shown are only those listed in LETTERS.' };
  };

  /* ---------- timeline ---------- */
  function build(sentences, gap) {
    gap = gap == null ? 0.15 : gap;
    var R = [], L = [], cursor = 0.2, marks = [], faces = [], flags = [];
    R.push(idleR(0)); L.push(idleL(0));
    sentences.forEach(function (s, si) {
      var f0 = cursor;
      s.items.forEach(function (it, ii) {
        var seg = it.kind === 'sign' ? SIGNS[it.gloss] : SIGNS.spell(it.text);
        if (!seg) { flags.push({ item: it, why: 'no animation yet for ' + it.gloss }); return; }
        if (seg.missing && seg.missing.length) flags.push({ item: it, why: 'letters not built yet: ' + seg.missing.join(' ') });
        var off = cursor;
        seg.R.forEach(function (k) { var c = Object.assign({}, k); c.t = k.t + off; R.push(c); });
        seg.L.forEach(function (k) { var c = Object.assign({}, k); c.t = k.t + off; L.push(c); });
        marks.push({ t0: off, t1: off + seg.dur, item: it, seg: seg, sentence: si, label: it.kind === 'sign' ? it.gloss : it.text.split('').join('-') });
        cursor = off + seg.dur + gap;
      });
      faces.push({ t0: f0, t1: cursor, face: s.face });
      cursor += 0.15;
    });
    R.push(idleR(cursor)); L.push(idleL(cursor));
    return { R: R, L: L, dur: cursor, marks: marks, faces: faces, flags: flags };
  }

  window.SIGNS = SIGNS; window.LETTERS = LETTERS; window.buildTimeline = build;
})();
