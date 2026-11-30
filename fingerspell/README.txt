3D Fingerspelling Avatar (SignBridge)
- index.html          page (SignBridge look). Needs internet once for three.js (cdnjs/jsdelivr).
- avatar.b64.txt      your avatar model (must stay next to index.html)
Offline backup: save three.min.js (r128) and GLTFLoader.js (r128) in this folder; the page uses them if the CDN fails.
Open through the server (localhost / hosted link), not by double-clicking the file.
API: window.__avatar.spell("HELLO"), or ?text=HELLO in the URL, or postMessage({sb:'spell',text:'HELLO'}).
