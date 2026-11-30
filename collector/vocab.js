/* SignBridge collector: vocabulary and quality settings.
 *
 * !! Edit this file BEFORE anyone records, then give every member the SAME copy. !!
 * The tool stores a fingerprint of this file in every export, and the merge checker
 * warns if two members used different versions.
 *
 * mode   : "static"  = a held hand shape (photo-like), "motion" = the movement is part of the sign
 * hands  : how many hands the sign needs on camera (1 or 2)
 * seconds: length of the recording window for motion signs
 * trail  : (optional) landmark index whose path is drawn in Review (8 = index tip, 20 = pinky tip)
 * desc   : the exact sign your team agreed on. Left blank where it has NOT been verified.
 *
 * The mode / hands flags below follow common ASL usage and are PROVISIONAL. Check each sign with a
 * signer or a dictionary. If your team uses Indian Sign Language (ISL), change the letters
 * and words to match ISL before recording.
 */
window.VOCAB = {
  language: "ASL (default). Change this line and the lists below if your team uses ISL.",

  settings: {
    takesPerItem: 8,     // recordings each member makes per letter/word
    countdownSec: 3,     // 3-2-1 before every take
    holdSec: 2.5,        // length of a static hold window
    settleSec: 0.5,      // first part of a static hold that is thrown away (hand still settling)
    staticKeepMs: 100,   // keep about one frame every 100 ms for static holds
    // Automatic quality checks. These numbers are starting guesses, tune them after the first real recordings.
    qc: {
      minFps: 12,
      minHandFracStatic: 0.85,
      minHandFracMotion: 0.70,
      maxOutFrac: 0.10,      // share of frames where a needed hand touches the image edge
      minPoseFrac: 0.80,     // words only: shoulders must be visible
      maxStab: 0.04,         // static: hand movement per frame, in hand-sizes (lower = steadier)
      minMotion: 0.35        // motion: total hand travel, in hand-sizes (rejects "did not move")
    }
  },

  // A-Z. J and Z are drawn in the air, so they are motion signs.
  letters: "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("").map(function (L) {
    if (L === "J") return { label: "J", mode: "motion", hands: 1, seconds: 2.0, trail: 20,
      desc: "I-hand (pinky up). The pinky tip draws a J in the air." };
    if (L === "Z") return { label: "Z", mode: "motion", hands: 1, seconds: 2.0, trail: 8,
      desc: "Index finger draws a Z in the air." };
    return { label: L, mode: "static", hands: 1, desc: "" };
  }),

  // 19 words chosen by the team. Descriptions left blank on purpose: agree the signs as a team (video dictionary) before recording.
  // FINISH is the 'done / finish' sign. Do not put a / in a label (it would break the file path in the export).
  words: [
    { label: "HELLO", mode: "motion", hands: 1, desc: "" },
    { label: "MY", mode: "motion", hands: 1, desc: "" },
    { label: "YES", mode: "motion", hands: 1, desc: "" },
    { label: "NO", mode: "motion", hands: 1, desc: "" },
    { label: "HELP", mode: "motion", hands: 2, desc: "" },
    { label: "PLEASE", mode: "motion", hands: 1, desc: "" },
    { label: "THANK YOU", mode: "motion", hands: 1, desc: "" },
    { label: "WHAT", mode: "motion", hands: 1, desc: "" },
    { label: "HOW", mode: "motion", hands: 2, desc: "" },
    { label: "GOOD", mode: "motion", hands: 2, desc: "" },
    { label: "BEAUTIFUL", mode: "motion", hands: 1, desc: "" },
    { label: "STOP", mode: "motion", hands: 2, desc: "" },
    { label: "SORRY", mode: "motion", hands: 1, desc: "" },
    { label: "NAME", mode: "motion", hands: 2, desc: "" },
    { label: "WHERE", mode: "motion", hands: 1, desc: "" },
    { label: "YOU", mode: "motion", hands: 1, desc: "" },
    { label: "LOVE", mode: "motion", hands: 2, desc: "" },
    { label: "WANT", mode: "motion", hands: 2, desc: "" },
  ]
};
