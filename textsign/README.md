# SignBridge text-to-sign (prototype)

Run: in this folder `python -m http.server 8001`, then open http://127.0.0.1:8001 in Chrome.
Type a sentence (or press Speak, needs Chrome + internet) and press "Sign it".
Controls: Play/Pause, previous/next sign, scrubber, speed (start at 0.5x), skin, close-up of the hands.

Files: rules.js (text -> sign order, tested by `node rules_test.js`), signs.js (sign recipes), avatar.js (hands, arms, skins), index.html (page).
Only these signs are animated so far: HELLO, YOU, MY, ME, NAME, WHAT, WANT, HELP, THANK YOU and fingerspelled letters A, N, I, T.
Every sign recipe lists "Check this" details the sources did not give. Verify each against a video dictionary.
