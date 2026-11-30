Learn ASL (SignBridge)
Needs its own small server for accounts and progress (separate from the one that serves the website):
  1. Open a terminal in this "learn" folder.
  2. First time only:  python -m venv .venv   then   .venv\Scripts\activate   then   python -m pip install -r requirements.txt
  3. Every time:  python -m uvicorn main:app --port 8001
Then open the site as usual and click "Learn ASL". The page finds the server on port 8001 (or 8000) by itself.
The 3D avatar uses ../fingerspell/avatar.b64.txt (same model as the Text-to-Sign Avatar).
