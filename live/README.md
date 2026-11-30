# SignBridge Live: sign to text (camera page)

## Run it (Windows, VS Code terminal)
1. Open a terminal in the **signbridge** folder (NOT inside `live` or `collector`):  `python -m http.server 8000`
2. In Chrome's address bar (not the search box) open  `http://127.0.0.1:8000/live/`
3. Wait for "models: ready", press **Start camera**, allow the camera.
4. Offline: if `collector/mediapipe/` exists (made by `python download_offline.py` inside `collector`) no internet is needed. Otherwise the first start needs internet.
5. Hand labels: your recordings say your right hand is read as "Right". If letters look mirrored, press **Calibrate right hand** and show only your right hand for 2 seconds.

## How to sign so it reads you well
- Sit as you did when recording: head and both shoulders visible, plain light, hands inside the picture.
- **Words**: sign normally, then pause about half a second (or drop the hands) before the next word.
- **Letters**: hold each letter still for about 0.6 to 1 second. Letters one after another join into one word with no gap (J, H, A, N, V, I becomes JHANVI). Hold the hand in the same place between letters.
- J and Z: draw them; they are recognised as movements.
- A sentence ends after 1.6 seconds with no new sign. It is then turned into English (adds is/are/am/do/the, fixes order) and spoken.
- Modes: **Auto** accepts letters only after NAME, WANT or WHERE (stops stray letters while you sign words); **Letters only** lets you spell anything; **Words only** ignores letters.
- "Say it now" ends the sentence immediately. "Backup: add a sign by hand" lets you add a sign manually if the camera misses one in a demo (this is manual, not recognition).

## What was tested (and what was not)
- `node engine_test.js` : the JavaScript features and model match the Python training code (difference below 2e-4). PASS.
- `node replay_test.js <dataset>` : your recorded takes are replayed through the engine as if from a camera. Single takes 99%, letters held 0.9 s 98.6%, sentences such as HELLO MY NAME J H A N V I, HELLO HOW YOU, LOVE YOU BEAUTIFUL read correctly. These are your own training takes, so the numbers are optimistic; they check the timing logic, not generalisation.
- The page was tested in a headless browser by feeding it recorded frames in place of the camera: sentence, speech call and conversation log work.
- **NOT tested here: the real camera and MediaPipe loading** (this workspace has no camera and no internet). That code is the same as the recorder's, which worked on your laptop. Expect to tune the sliders once on your camera.
- Known weak spots: D, T, N, X letters (few takes), YES (sometimes 'not sure'), WHAT/WANT similarity, and words signed back to back with no pause.
