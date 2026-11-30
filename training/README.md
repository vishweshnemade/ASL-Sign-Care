# SignBridge training framework (ASL)

Pipeline: 5 members record with `collector/` -> `merge_check.py` -> `train_model.py` -> `model/` (JSON) -> browser app.

## Setup (laptop or Colab)
Needs Python 3.9+, `numpy`, `scikit-learn`. No GPU, no PyTorch. Training takes minutes.
`pip install numpy scikit-learn`

## Steps
1. Every member records and exports a zip (see `collector/README.md`). ASL is the default in `vocab.js`; everyone uses the same copy.
2. Team lead: `python ../merge_check.py ali.zip sara.zip ravi.zip meena.zip kabir.zip --out dataset` (must say READY).
3. Train: `python train_model.py --data dataset --out model`
4. Read `model/report.txt`. The number that matters is **leave-one-person-out accuracy**: trained on 4 people, tested on the 5th.
5. Test a person who was NOT in training (best honest test): `python sb_predict.py model newperson.zip`

## What gets trained
| Model | Signs | Input | Why |
|---|---|---|---|
| static | letters except J, Z (and any `static` sign) | hand shape of one frame (72 numbers, wrist-centred, hand-size normalised) | a held shape needs no timing |
| motion | J, Z, words | 16 time steps x both hands + position relative to shoulders + velocities (2752 numbers) | movement and place on the body define the sign |

Each sign is learned from every member who recorded it, so the model sees different hand sizes, skin tones, camera distances, speeds and left/right-handedness. Left-dominant members are mirrored automatically so all signers look right-handed.
Augmentation (`--aug 4`): small 3D rotation, distance, position shift, tracker noise, crop and speed changes.

## Rules the framework enforces
- Warns if any sign has fewer than 3 members or 12 takes (`--min-members`, `--min-total`).
- Needs >= 2 members for the leave-one-person-out test; 3+ is much more convincing.
- Exports are checked: the JSON model must reproduce scikit-learn within 1e-4 or nothing is saved.
- `reject_below` confidence is chosen from held-out results (accepted answers >= 95% correct) so the app can say "not sure" instead of guessing.

## Output (`model/`)
`static_model.json`, `motion_model.json` (weights only; the browser does matrix multiply + ReLU + softmax), `meta.json`, `report.txt/json`, `golden.json` (raw rows + expected features, to verify a JavaScript port of `sbcore.py` number by number).

## Honest limits
- Tested here only on synthetic data (`make_synthetic.py`): the pipeline, file formats, mirroring and JSON export work, but 100% there means nothing. Real accuracy is unknown until your recordings are trained.
- Similar letters (M/N/S/T/A/E) will be the weakest; check `report.txt` for the confusion list and record more takes for those.
- No "no sign / resting hand" class yet. Use the confidence threshold and a steady-hold rule in the app.
- The recognizer isn't a live app yet. `sb_predict.py` is the reference for the Phase 2 browser page.
- If accuracy on a new person is low, record that person (more people helps more than more takes).

## Files
`sbcore.py` features/augmentation, `sbmodel.py` model + export, `train_model.py`, `sb_predict.py`, `make_synthetic.py` (test data only).
Old hands-only scripts are in `../legacy/`.

## One signer only (solo mode)
    python train_model.py --data dataset --out model --solo
Holds out takes (4 folds per sign) instead of people. The accuracy is "same signer, unseen takes", NOT "unseen people".
When more members record later: merge their zips with merge_check.py and rerun WITHOUT --solo.
