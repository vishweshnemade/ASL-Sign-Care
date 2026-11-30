# SignBridge: Sign to Text. Complete guide

Language: ASL. Signer for training and demo: you (solo). The deaf person speaks first.
Vocabulary: letters A-Z and 19 words: HELLO, MY, YES, NO, HELP, PLEASE, THANK YOU, WHAT, HOW, GOOD, BEAUTIFUL, STOP, SORRY, NAME, WHERE, YOU, LOVE, WANT, FINISH.

## 1. Folder map (what each part is)
| Folder / file | What it does | Status |
|---|---|---|
| `collector/` | Browser recorder. Saves hand and shoulder numbers only, no video. `vocab.js` is the master sign list. | Done, tested on your camera |
| `merge_check.py` | Combines export zips, shows missing takes, writes `dataset/` | Done |
| `training/` | `train_model.py` trains two models (letters, motion/words), exports JSON. `--solo` = one signer. | Done, run on your data |
| `model/` | Your trained models, `report.txt`, `golden.json` (test numbers for the browser port) | Done (trained on 289 takes) |
| `signtext/grammar.js` | Sentence maker. Turns signs into English and adds is/are/am/do/the. Works offline, 46 tests pass. | Done |
| `signtext/FRAMEWORK.md` | Longer plan and judge Q&A | Done |
| `live/` | Live camera page: camera -> model -> letters joined into words -> sentence maker -> speech. Open `http://127.0.0.1:8000/live/` (see `live/README.md`) | Built; tested with your recordings, camera path not tested in my workspace |
| `textsign/` | Text to sign avatar (separate part, paused) | Paused |

## 2. How the pipeline works
1. Camera (browser, MediaPipe) finds both hands and shoulders.
2. Letters (except J, Z): hand shape from one frame -> static model. Words and J, Z: 16 frames of movement -> motion model.
3. If confidence is below the cut-off, show "not sure", never a wrong guess.
4. Letters signed one after another (within about 1.2 s) are joined with no gap into one word, for example J-H-A-N-V-I -> JHANVI. A pause of about 1.5 s ends the sentence.
5. Sentence maker (rules): adds missing words, fixes order. HOW YOU -> "How are you?"; MY NAME ANITA -> "My name is Anita."; YOU BEAUTIFUL -> "You are beautiful."; uncertain cases show the confidence and the other reading.
6. Browser speaks the sentence aloud.

## 3. Steps to finish (in order)
### Step 1. Recordings (you)
1. Terminal 1: `cd collector` then `python -m http.server 8000`. Open `http://127.0.0.1:8000` in Chrome (address bar, not the search box).
2. Record the signs that still have fewer than 8 takes (D has 4; most letters 5-7; words 6-7; BEAUTIFUL and Z 6). More takes means a more reliable demo, but you chose to go ahead without them.
3. Export the zip.
### Step 2. Merge and train (you, or send me the zip)
In a second terminal (+ button), in the `signbridge` folder:
```
pip install numpy scikit-learn
python merge_check.py yourexport.zip --out dataset --min-members 1
cd training
python train_model.py --data ../dataset --out ../model --solo --force
```
`--force` is needed only while some signs have fewer than 6 takes. Read `model/report.txt`.
### Step 3. Live recogniser page (me): DONE
In the `live` folder. JavaScript features match the Python code; segmentation tested on your recordings; headless-browser test passed. Run it as in `live/README.md`.
### Step 4. Test on camera and tune (you, then me)
Run the page, sign every word once and spell your name once. Note what fails (a photo of the screen is enough) and tell me. I will adjust timings and thresholds. Use the Tuning sliders meanwhile.
### Step 5. Make it work offline (you)
On the demo laptop run `python download_offline.py` once with internet inside `collector/` (creates `collector/mediapipe/`). Speech output needs Chrome; voice input for the hearing side needs internet.
### Step 6. Rehearse the demo (you)
Same laptop, same room and light as the demo; sit at the distance you recorded from; both shoulders visible; plain background. Only you sign.
### Step 7. Later, only if you say so
Other members' recordings (merge their zips, retrain WITHOUT `--solo`); optional language-model polish through a server; the text-to-sign avatar and your own 2D character.

## 4. Current results (your unseen takes, same signer)
- Letters 98.6%; words plus J and Z 95.3%.
- Weakest: J 57%, Z 67%, YES 86%, MY 88%, C 80%, T 83%. Confused pairs: WHAT/WANT (earlier run), J/Z with other words.
- These numbers say nothing about other people.

## 5. What to say honestly to judges
- Trained on one signer for the demo; it is not yet tested on unseen people. The pipeline already supports adding members and measuring that.
- Only landmarks are stored, no photos or video.
- Sentence maker is rule-based, offline and tested; a language model is optional, not required.
- ASL descriptions for the avatar are partly verified; the recogniser does not depend on them.
