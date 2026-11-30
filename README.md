# SignBridge

Two-way ASL translator that runs in the browser.
A deaf person signs at the camera and the app writes (and can speak) the sentence. A hearing person types and a 3D avatar signs back. A separate Learn ASL section teaches the alphabet.

Live site: https://sign-bridge-mum6.onrender.com/ (free hosting, the first load can take a minute)

## What is inside

| Page | What it does |
|---|---|
| **Live Translator** (`live/`) | Camera sign-to-text. Hand and pose landmarks come from MediaPipe in the browser. A static model reads letters and a motion model reads J, Z and common words. Unknown signs are rejected instead of guessed. A grammar step adds small words, so `HOW YOU` becomes "How are you?". Wrong results can be corrected on screen ("Teach it") and exported for retraining. |
| **Text-to-Sign Avatar** (`fingerspell/`) | A 3D avatar fingerspells any typed word letter by letter. |
| **Two-Way Bridge** (`bridge/`) | One screen: the live translator on one side, typed replies signed by the avatar on the other. |
| **Learn ASL** (`learn/`) | Alphabet lessons, practice, quizzes, XP, streaks, badges and a 3D avatar tutor. Needs its own small server (see below). |
| **Data Studio** (`collector/`) | Record your own signs in the browser and download them as a dataset. |

Raw video is never stored or uploaded. Only hand landmarks are used, and recognition runs on your own computer.

## Run it on your computer

1. Serve the site from this folder (the one that holds `index.html`):
   ```
   python -m http.server 8000
   ```
   Open http://127.0.0.1:8000/ and allow the camera.
2. For Learn ASL only, start its server in a second terminal:
   ```
   cd learn
   python -m venv .venv
   .venv\Scripts\python.exe -m pip install -r requirements.txt
   .venv\Scripts\python.exe -m uvicorn main:app --port 8001
   ```
   The Learn ASL page finds the server on port 8001 by itself. Accounts and progress are stored in a local SQLite file.

The 3D avatar loads three.js from a CDN. For use without internet, save `three.min.js` and `GLTFLoader.js` (r128) into `fingerspell/`.

## How recognition works

- 358 numbers per frame: right hand, left hand and body pose landmarks, normalized for position and size.
- **Static model** for letters, **motion model** for J, Z and words (16 time steps, PCA features, small MLP). Both are saved as JSON in `model/` and run in plain JavaScript (`live/engine.js`).
- Rejection of unknown signs, a movement-size check for similar words, and a pause timer that decides when a sentence ends.
- `signtext/grammar.js` turns the sign sequence into an English sentence.

## Record, correct and retrain

1. Record signs in Data Studio, or use "Teach it" on the live page to save corrections.
2. Export the dataset (zip).
3. Merge and check it, then train:
   ```
   python merge_check.py <your export>
   python training/train_model.py --solo
   ```
4. Copy the new files from `export/` into `model/`.

More signs per person and more signers improve results most.

## Folder layout

```
index.html       home page            shell.js      top bar and navigation
live/            live translator      bridge/       two-way bridge
fingerspell/     3D text-to-sign      learn/        Learn ASL (frontend + FastAPI server)
collector/       Data Studio          model/        trained models (JSON)
signtext/        grammar rules        training/     training scripts
legacy/          first prototype      assets/       images
```

## Honest limits

- Trained on one signer, about 5 takes per sign. Accuracy figures from our own recordings (letters about 99%, words about 99% in cross-validation) are **not** accuracy on new people.
- Some letters (D, T, N, M, S) and signs like HELLO and THANK YOU are weaker and can be confused.
- The avatar only fingerspells. It does not sign whole words.
- Unknown words are only partly rejected.
- The handshape pictures in Learn ASL are simplified study sketches, not verified ASL photography. Check them against a qualified teacher.
- Fingerspelling follows ASL. Other sign languages (such as ISL) would need their own data.

## Credits

3D avatar: "Ready Player Me male avatar | VRChat/Game" by Ready Player Me, licensed CC BY-NC-SA 4.0 (non-commercial use only). Hand tracking: MediaPipe. 3D rendering: three.js.
