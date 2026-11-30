# SignBridge Data Collector (for all 5 members)

Records hand + shoulder landmarks (numbers only). No photo or video is saved.

## Before anyone records (team lead, once)
1. Decide ASL or ISL. Edit `vocab.js` (letters/words, descriptions) and give **every member the same copy**.
2. Agree one description per word. Blank `desc` = not verified yet; fix it with a signer or dictionary.

## Each member
1. Install Python. In this folder run: `python -m http.server 8000`
2. Open `http://localhost:8000` in **Chrome** (internet needed on first load for MediaPipe).
3. **Setup**: type your name, choose dominant hand, allow camera, calibrate (show your hand).
4. **Record**: pick a sign, press Space. 3-2-1 countdown, then record. Follow the yellow variation cue (distance, angle, speed...). 8 takes per sign, auto-continues.
   - Sit so head and both shoulders are visible; plain light; hands inside frame.
   - Bad takes are rejected automatically with a reason; just repeat.
   - Space start/pause, Backspace discard last, arrows change sign, Esc stop.
5. **Review**: replay takes (J/Z/word shows the motion trail). Delete bad ones.
6. **Export**: download your `.zip`. Progress is autosaved in the browser (IndexedDB), so refreshing is safe. Send the zip to the team lead.

Time: about 45 minutes to 1 hour for all 360 takes (26 letters + 19 words, 8 takes each). Priority: words and J/Z by all 5; static letters by at least 3.

## Team lead
`python merge_check.py ali.zip sara.zip ... --out dataset`
Shows who still owes which takes and says READY / NOT READY (needs 3+ members complete per sign for a held-out-person test). Test (mock) exports are skipped unless `--allow-mock`.

## Honest limits
- The real camera path was tested on one laptop (all takes valid, ~20-25 fps). Other laptops and cameras may still need threshold tuning.
- Quality thresholds in `vocab.js` are guesses; loosen if good takes get rejected.
- Hand/mode flags for words are provisional.

## "Needs internet" error / working offline
The hand-tracking files load from the internet on first use. If a laptop is offline, or the college Wi-Fi blocks cdn.jsdelivr.net or storage.googleapis.com, the camera will not start.
Fix (do once): on ONE laptop with working internet (or a phone hotspot) run `python download_offline.py` inside this folder. It creates a `mediapipe` folder (about 20 MB).
Then copy the whole `collector` folder, including `mediapipe`, to every other laptop. The recorder uses it automatically and needs no internet.
