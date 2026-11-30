# Sign-to-text: complete framework (status as of today)

| # | Stage | What it does | Status |
|---|-------|--------------|--------|
| 1 | Record | 5 members record 45 signs (26 letters + 19 words) with collector/ | Nagesh ~294/360 takes, 4 members to go |
| 2 | Merge | merge_check.py combines zips, shows who owes what | done, tested |
| 3 | Train | training/train_model.py: static model (letters) + motion model (J, Z, words), leave-one-person-out test | done on fake data, not yet on real team data |
| 4 | Live recognizer | camera -> MediaPipe -> features -> models -> stream of signs | NOT built yet (needs trained model) |
| 5 | Sentence maker | signs -> English (adds is/am/are, fixes order, question words) | built + 39 tests pass (signtext/grammar.js), rules first, optional language model |
| 6 | Speech out | browser SpeechSynthesis reads the sentence aloud | to build with stage 4 |
| 7 | Evaluate | accuracy on an unseen person, speed, J/Z, similar letters | after stage 3 |
| 8 | Demo + judge answers | script, fallback if camera fails | at the end |

## Stage 4 design (live recognizer)
1. Camera + MediaPipe (same code as the collector). Every frame -> the same 358-number row the collector saved.
2. Features: same functions as training (sbcore.py ported to JavaScript; golden.json proves the port matches).
3. State machine:
   - IDLE: no hand, or hands resting low -> nothing.
   - STATIC: hand steady >= 0.6 s -> static model; commit a letter when confidence >= reject_below, then wait until the hand moves.
   - MOTION: hand speed above a threshold starts a window; when the hand settles, resample to 16 steps -> motion model -> word.
   - J and Z come only from the motion model, so the I/J and D/Z confusion is avoided.
4. Letters in a row (gap < 1.2 s) become one fingerspelled word; a pause >= 1.5 s inserts '|' (new sentence).
5. Low confidence -> show "not sure" and the top 2 guesses; the user can tap to correct.
6. Sentence maker (stage 5) -> text -> speech.

## Sentence maker: rules or language model?
- Rules are the DEFAULT. 19 words means every sensible combination can be written and tested. Works offline, instant, never invents anything.
- Rules say how sure they are: high (exact pattern), medium (question vs statement is ambiguous, an alternative is shown), low (no rule, signs listed in order).
- A language model is an OPTIONAL polish, only when confidence is low, and only with internet + an API key. grammar.js gives the prompt (llmPrompt) and a safety check (acceptLLM) that rejects answers that add numbers, drop a spelled name, or run too long. If the check fails, the rule text is used.
- Do not put an API key in a web page that others can open. Use a small server for it, or skip the model for the demo.
- Face is not read (eyebrows), so "YOU WANT HELP" cannot tell question from statement. The app shows the likely one and the alternative.

## What judges may ask (short answers)
- Why landmarks, not video? Privacy, works in any light/skin tone, runs in the browser.
- How accurate? Report the leave-one-person-out number from training, never the same-person number.
- Why not paper? Speed and speech: signers can talk to people who cannot read, and hearing people can reply by voice (text-to-sign side).
- What if a sign is missing? It says "not sure" or the user spells it.
