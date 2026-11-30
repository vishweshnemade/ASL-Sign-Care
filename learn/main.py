"""SignCare API: SQLite-backed ASL alphabet learning application."""
from __future__ import annotations

import hashlib
import hmac
import json
import re
import secrets
import sqlite3
from datetime import date, timedelta
from pathlib import Path
from typing import Annotated

from fastapi import Depends, FastAPI, Header, HTTPException, Query, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import Response
from pydantic import BaseModel, Field

ROOT = Path(__file__).resolve().parent
DB_PATH = ROOT / "signcare.db"
ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
LESSON_LETTERS = [list(ALPHABET[i:i + 5]) for i in range(0, 25, 5)] + [list(ALPHABET[25:])]
LESSONS = {i + 1: letters for i, letters in enumerate(LESSON_LETTERS)}
XP_LESSON, XP_PRACTICE, XP_QUIZ = 20, 5, 15

app = FastAPI(title="SignCare API", version="3.0.0", description="Learn. Communicate. Connect.")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_credentials=False,
                   allow_methods=["GET", "POST"], allow_headers=["Authorization", "Content-Type"])
app.mount("/static", StaticFiles(directory=str(ROOT / "static"), check_dir=False), name="static")

def connect():
    db = sqlite3.connect(DB_PATH, timeout=10, factory=ClosingConnection)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys=ON")
    return db

class ClosingConnection(sqlite3.Connection):
    """Make sqlite's context manager close connections after commit or rollback."""
    def __exit__(self, exc_type, exc_value, traceback):
        try:
            return super().__exit__(exc_type, exc_value, traceback)
        finally:
            self.close()

def init_db():
    with connect() as db:
        existing={r[1] for r in db.execute("PRAGMA table_info(users)")} if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='users'").fetchone() else set()
        legacy=bool(existing and "user_id" not in existing)
        if legacy:
            # Upgrade the original demo schema in place. Old progress is retained, and
            # legacy rows receive disabled credentials because no password was stored.
            for name, kind in (("user_id","TEXT"),("password_hash","TEXT"),("salt","TEXT"),("last_activity","TEXT"),("created_at","TEXT")):
                db.execute(f"ALTER TABLE users ADD COLUMN {name} {kind}")
            for row in db.execute("SELECT id,last_completed_date FROM users").fetchall():
                marker=secrets.token_bytes(16).hex()
                db.execute("UPDATE users SET user_id=?,password_hash=?,salt=?,last_activity=?,created_at=? WHERE id=?",
                           (f"legacy-{row['id']}","!legacy-account-disabled!",marker,row["last_completed_date"],date.today().isoformat(),row["id"]))
            quiz_cols={r[1] for r in db.execute("PRAGMA table_info(quiz_attempts)")} if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='quiz_attempts'").fetchone() else set()
            for name, kind in (("score","INTEGER NOT NULL DEFAULT 0"),("total","INTEGER NOT NULL DEFAULT 5"),("passed","INTEGER NOT NULL DEFAULT 0"),("answers","TEXT NOT NULL DEFAULT '[]'"),("created_at","TEXT")):
                if quiz_cols and name not in quiz_cols: db.execute(f"ALTER TABLE quiz_attempts ADD COLUMN {name} {kind}")
        db.executescript("""
        CREATE TABLE IF NOT EXISTS users (
          id INTEGER PRIMARY KEY, user_id TEXT UNIQUE NOT NULL COLLATE NOCASE,
          name TEXT NOT NULL, password_hash TEXT NOT NULL, salt TEXT NOT NULL,
          total_xp INTEGER NOT NULL DEFAULT 0, current_streak INTEGER NOT NULL DEFAULT 0,
          longest_streak INTEGER NOT NULL DEFAULT 0, last_activity TEXT,
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS sessions (
          token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS lesson_completions (
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          day INTEGER NOT NULL, completed_at TEXT NOT NULL,
          PRIMARY KEY(user_id, day)
        );
        CREATE TABLE IF NOT EXISTS learned_letters (
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          letter TEXT NOT NULL, learned_at TEXT NOT NULL,
          PRIMARY KEY(user_id, letter)
        );
        CREATE TABLE IF NOT EXISTS quiz_attempts (
          id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          day INTEGER NOT NULL, score INTEGER NOT NULL, total INTEGER NOT NULL,
          passed INTEGER NOT NULL, answers TEXT NOT NULL, created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS practice_attempts (
          id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          letter TEXT NOT NULL, correct INTEGER NOT NULL, created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS practice_challenges (
          id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          letter TEXT NOT NULL, created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS quiz_challenges (
          id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          day INTEGER NOT NULL, letter TEXT NOT NULL, created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS xp_events (
          id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          activity_key TEXT NOT NULL, points INTEGER NOT NULL, created_at TEXT NOT NULL,
          UNIQUE(user_id, activity_key)
        );
        CREATE TABLE IF NOT EXISTS badges (
          id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL, icon TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS user_badges (
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          badge_id TEXT NOT NULL REFERENCES badges(id), earned_at TEXT NOT NULL,
          PRIMARY KEY(user_id, badge_id)
        );
        CREATE TABLE IF NOT EXISTS daily_activity (
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          activity_date TEXT NOT NULL, PRIMARY KEY(user_id, activity_date)
        );
        CREATE TABLE IF NOT EXISTS quiz_mistakes (
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          letter TEXT NOT NULL, mistakes INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY(user_id, letter)
        );
        """)
        db.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_user_id ON users(user_id COLLATE NOCASE)")
        badges = [
          ("first_lesson", "First Step", "Complete your first lesson", "🌱"),
          ("five_letters", "Alphabet Explorer", "Learn five letters", "🔤"),
          ("all_letters", "Alphabet Master", "Learn all 26 letters", "🎓"),
          ("first_quiz", "Quiz Beginner", "Pass your first quiz", "⭐"),
          ("five_quizzes", "Quiz Champion", "Pass five quizzes", "🏆"),
          ("three_day_streak", "Consistent Learner", "Maintain a 3-day streak", "🔥"),
          ("seven_day_streak", "Dedicated Learner", "Maintain a 7-day streak", "💜")]
        db.executemany("INSERT OR IGNORE INTO badges VALUES(?,?,?,?)", badges)
        if legacy:
            # Keep old demo users' completed alphabet and day records visible in the
            # new progress endpoints, without awarding their historic XP a second time.
            for row in db.execute("SELECT id,completed_letters,completed_days FROM users").fetchall():
                try: old_letters=json.loads(row["completed_letters"] or "[]")
                except (TypeError,json.JSONDecodeError): old_letters=[]
                try: old_days=json.loads(row["completed_days"] or "[]")
                except (TypeError,json.JSONDecodeError): old_days=[]
                db.executemany("INSERT OR IGNORE INTO learned_letters(user_id,letter,learned_at) VALUES(?,?,?)",
                               [(row["id"],str(x).upper(),date.today().isoformat()) for x in old_letters if str(x).upper() in ALPHABET])
                db.executemany("INSERT OR IGNORE INTO lesson_completions(user_id,day,completed_at) VALUES(?,?,?)",
                               [(row["id"],int(x),date.today().isoformat()) for x in old_days if str(x).isdigit() and int(x) in LESSONS])

@app.on_event("startup")
def startup():
    init_db()

def hash_password(password: str, salt: bytes | None = None) -> tuple[str, str]:
    salt = salt or secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, 310_000)
    return digest.hex(), salt.hex()

def verify_password(password: str, digest: str, salt: str) -> bool:
    return hmac.compare_digest(hash_password(password, bytes.fromhex(salt))[0], digest)

def get_user(authorization: Annotated[str | None, Header()] = None):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Please sign in to continue.")
    token = authorization[7:]
    with connect() as db:
        row = db.execute("SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=?", (hashlib.sha256(token.encode()).hexdigest(),)).fetchone()
    if row is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Your session has expired. Please sign in again.")
    return dict(row)

CurrentUser = Annotated[dict, Depends(get_user)]

def record_activity(db, user, today: str):
    last = user["last_activity"]
    if last != today:
        db.execute("INSERT OR IGNORE INTO daily_activity(user_id,activity_date) VALUES(?,?)", (user["id"], today))
        if last:
            delta = (date.fromisoformat(today) - date.fromisoformat(last)).days
            user["current_streak"] = user["current_streak"] + 1 if delta == 1 else 1
        else:
            user["current_streak"] = 1
        user["longest_streak"] = max(user["current_streak"], user["longest_streak"])
        db.execute("UPDATE users SET current_streak=?,longest_streak=?,last_activity=? WHERE id=?",
                   (user["current_streak"], user["longest_streak"], today, user["id"]))

def award(db, uid: int, key: str, points: int, today: str) -> int:
    cursor = db.execute("INSERT OR IGNORE INTO xp_events(user_id,activity_key,points,created_at) VALUES(?,?,?,?)", (uid,key,points,today))
    if cursor.rowcount:
        db.execute("UPDATE users SET total_xp=total_xp+? WHERE id=?", (points,uid))
        return points
    return 0

def unlock_badges(db, uid: int):
    user = db.execute("SELECT * FROM users WHERE id=?", (uid,)).fetchone()
    letters = db.execute("SELECT COUNT(*) FROM learned_letters WHERE user_id=?", (uid,)).fetchone()[0]
    lessons = db.execute("SELECT COUNT(*) FROM lesson_completions WHERE user_id=?", (uid,)).fetchone()[0]
    quizzes = db.execute("SELECT COUNT(*) FROM quiz_attempts WHERE user_id=? AND passed=1", (uid,)).fetchone()[0]
    checks = {"first_lesson": lessons >= 1, "five_letters": letters >= 5, "all_letters": letters >= 26,
              "first_quiz": quizzes >= 1, "five_quizzes": quizzes >= 5,
              "three_day_streak": user["longest_streak"] >= 3, "seven_day_streak": user["longest_streak"] >= 7}
    for bid, yes in checks.items():
        if yes:
            db.execute("INSERT OR IGNORE INTO user_badges(user_id,badge_id,earned_at) VALUES(?,?,?)", (uid,bid,date.today().isoformat()))

class Register(BaseModel):
    name: str = Field(min_length=2,max_length=80)
    user_id: str = Field(min_length=3,max_length=254,pattern=r"^[A-Za-z0-9_.@-]+$")
    password: str = Field(min_length=8,max_length=128)

class Login(BaseModel):
    user_id: str = Field(min_length=1,max_length=254)
    password: str = Field(min_length=1,max_length=128)

class LessonFinish(BaseModel):
    day: int = Field(ge=1,le=6)
    letters: list[str]

class PracticeAnswer(BaseModel):
    challenge_id: str = Field(min_length=20,max_length=80)
    answer: str = Field(pattern=r"^[A-Za-z]$")

class QuizSubmit(BaseModel):
    day: int = Field(ge=1,le=6)
    answers: list[str] = Field(min_length=1,max_length=6)

@app.get("/")
def home(): return {"name":"SignCare API","status":"running","docs":"/docs"}

@app.post("/register",status_code=201)
def register(payload: Register):
    name=payload.name.strip(); user_id=payload.user_id.strip()
    if len(name)<2: raise HTTPException(422,"Please enter your full name.")
    if not re.fullmatch(r"[A-Za-z0-9_.@-]{3,254}",user_id): raise HTTPException(422,"Use 3–254 letters, numbers, or . _ @ - for your User ID.")
    digest,salt=hash_password(payload.password)
    try:
        with connect() as db:
            cur=db.execute("INSERT INTO users(user_id,name,password_hash,salt) VALUES(?,?,?,?)",(user_id,name,digest,salt))
            uid=cur.lastrowid
        return {"message":"Account created. You can now sign in.","user_id":user_id}
    except sqlite3.IntegrityError: raise HTTPException(409,"That User ID is already in use.")

@app.post("/login")
def login(payload: Login):
    with connect() as db:
        row=db.execute("SELECT * FROM users WHERE user_id=? COLLATE NOCASE",(payload.user_id.strip(),)).fetchone()
        if not row or not verify_password(payload.password,row["password_hash"],row["salt"]):
            raise HTTPException(401,"User ID or password is incorrect.")
        token=secrets.token_urlsafe(32)
        db.execute("INSERT INTO sessions(token_hash,user_id) VALUES(?,?)",(hashlib.sha256(token.encode()).hexdigest(),row["id"]))
    return {"token":token,"user":{"user_id":row["user_id"],"name":row["name"]}}

@app.post("/logout")
def logout(user: CurrentUser, authorization: Annotated[str,Header()]):
    token=authorization[7:]
    with connect() as db: db.execute("DELETE FROM sessions WHERE token_hash=?",(hashlib.sha256(token.encode()).hexdigest(),))
    return {"message":"You have signed out."}

def letter_info(letter: str):
    # Articulatory notes are concise study prompts; the sign diagram is a local vector schematic.
    notes = {
      "A":"Make a fist with your thumb resting alongside the fingers.","B":"Hold four fingers straight together and fold the thumb across the palm.",
      "C":"Curve your hand into a C shape, with a visible opening between thumb and fingers.","D":"Raise the index finger; touch the thumb to the middle finger while the other fingers curve.",
      "E":"Curl the fingers toward the thumb so the fingertips rest near it.","F":"Touch the index finger and thumb tips; extend the other three fingers.",
      "G":"Point the index finger and thumb sideways in parallel; curl the remaining fingers.","H":"Point the index and middle fingers sideways together; fold the others.",
      "I":"Make a fist and raise the little finger.","J":"Make the I handshape, then trace a J in the air with the little finger.",
      "K":"Raise index and middle fingers in a V; place the thumb between them.","L":"Extend the index finger upward and thumb sideways to form an L.",
      "M":"Fold the thumb beneath three fingers, with the little finger curled over it.","N":"Fold the thumb beneath two fingers, with the other fingers curled over.",
      "O":"Curve the fingers and thumb together to make a small O opening.","P":"Make the K handshape and angle it downward.",
      "Q":"Make the G handshape and angle it downward.","R":"Cross the index and middle fingers; fold the remaining fingers.",
      "S":"Make a fist with the thumb crossing in front of the fingers.","T":"Make a fist with the thumb tucked between index and middle fingers.",
      "U":"Raise the index and middle fingers together; keep the other fingers folded.","V":"Raise the index and middle fingers apart in a V shape.",
      "W":"Raise and spread the index, middle, and ring fingers.","X":"Raise the index finger and bend it into a hook.",
      "Y":"Extend the thumb and little finger; fold the middle three fingers.","Z":"Trace a Z in the air with the index finger."
    }
    return {"letter":letter,"name":f"Letter {letter}","image_url":f"/signs/{letter}.svg","explanation":notes[letter],"instruction":"Copy the handshape, then use the practice prompt to check that you can recognize it."}

@app.get("/signs/{letter}.svg")
def sign_diagram(letter: str, show_label: bool = True):
    """Serve a local vector study sketch for an alphabet handshape."""
    letter=letter.upper()
    if letter not in ALPHABET: raise HTTPException(404,"Sign not found.")
    poses={"B":(1,1,1,1),"D":(1,0,0,0),"F":(0,1,1,1),"H":(1,1,0,0),"I":(0,0,0,1),"J":(0,0,0,1),"K":(1,1,0,0),"L":(1,0,0,0),"P":(1,1,0,0),"R":(1,1,0,0),"U":(1,1,0,0),"V":(1,1,0,0),"W":(1,1,1,0),"Y":(0,0,0,1)}
    fingers=[]
    for x,up in zip((83,107,131,155),poses.get(letter,(0,0,0,0))):
        y,h=(82,63) if up else (125,25)
        fingers.append(f'<rect x="{x}" y="{y}" width="18" height="{h}" rx="9" fill="#efbd9e" stroke="#bb8069" stroke-width="2"/>')
    thumb_y=101 if letter in "FY" else 145
    thumb=f'<rect x="54" y="{thumb_y}" width="54" height="19" rx="9" transform="rotate(-38 54 {thumb_y})" fill="#efbd9e" stroke="#bb8069" stroke-width="2"/>'
    motion='<path d="M193 174c16-10 17-22 4-31m-4-7 4 8 7-4" fill="none" stroke="#fbbf24" stroke-width="4" stroke-linecap="round"/>' if letter in "JZ" else ''
    label=f"LETTER {letter}" if show_label else "WHICH LETTER?"
    accessible=f"Simplified handshape study sketch for letter {letter}" if show_label else "Simplified ASL handshape study sketch"
    svg=f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240" role="img" aria-label="{accessible}"><rect width="240" height="240" rx="24" fill="#09101d" stroke="#23324f" stroke-width="2"/><text x="120" y="36" text-anchor="middle" font-family="Arial,sans-serif" font-size="15" font-weight="700" fill="#2dd4bf">{label}</text><rect x="78" y="128" width="100" height="66" rx="30" fill="#efbd9e" stroke="#bb8069" stroke-width="2"/>{"".join(fingers)}{thumb}{motion}<text x="120" y="220" text-anchor="middle" font-family="Arial,sans-serif" font-size="10" fill="#5d7294">STUDY SKETCH · SEE NOTES</text></svg>'
    return Response(svg,media_type="image/svg+xml",headers={"Cache-Control":"public, max-age=86400"})

@app.get("/practice-signs/{challenge_id}.svg")
def practice_sign(challenge_id: str):
    with connect() as db: row=db.execute("SELECT letter FROM practice_challenges WHERE id=?",(challenge_id,)).fetchone()
    if not row: raise HTTPException(404,"Practice question expired.")
    return sign_diagram(row["letter"],show_label=False)

@app.get("/quiz-signs/{challenge_id}.svg")
def quiz_sign(challenge_id: str):
    with connect() as db: row=db.execute("SELECT letter FROM quiz_challenges WHERE id=?",(challenge_id,)).fetchone()
    if not row: raise HTTPException(404,"Quiz question expired.")
    return sign_diagram(row["letter"],show_label=False)

@app.get("/lessons")
def lessons(user: CurrentUser):
    with connect() as db:
        done={r[0] for r in db.execute("SELECT day FROM lesson_completions WHERE user_id=?",(user["id"],))}
        learned={r[0] for r in db.execute("SELECT letter FROM learned_letters WHERE user_id=?",(user["id"],))}
    return [{"day":day,"title":f"Day {day} · Letters {letters[0]}–{letters[-1]}","letters":[letter_info(x) for x in letters],"completed":day in done,"learned_letters":[x for x in letters if x in learned]} for day,letters in LESSONS.items()]

@app.get("/lessons/{day}")
def lesson(day: int, user: CurrentUser):
    all_lessons=lessons(user)
    if day<1 or day>len(all_lessons): raise HTTPException(404,"Lesson not found.")
    return all_lessons[day-1]

@app.get("/lessons/letter/{letter}")
def get_letter(letter: str, user: CurrentUser):
    letter=letter.upper()
    if letter not in ALPHABET: raise HTTPException(404,"Letter not found.")
    return letter_info(letter)

@app.post("/lessons/complete")
def complete_lesson(payload: LessonFinish, user: CurrentUser):
    expected=LESSONS[payload.day]
    letters=[x.upper() for x in payload.letters]
    if set(letters)!=set(expected) or len(letters)!=len(expected): raise HTTPException(422,"Finish the practice for every letter in this lesson first.")
    today=date.today().isoformat()
    with connect() as db:
        practiced={r[0] for r in db.execute("SELECT DISTINCT letter FROM practice_attempts WHERE user_id=? AND correct=1",(user["id"],))}
        if not set(expected).issubset(practiced): raise HTTPException(409,"Practice every letter in this lesson correctly before completing it.")
        if db.execute("SELECT 1 FROM lesson_completions WHERE user_id=? AND day=?",(user["id"],payload.day)).fetchone():
            return {"message":"This lesson is already complete.","xp_earned":0}
        record_activity(db,user,today)
        db.execute("INSERT INTO lesson_completions VALUES(?,?,?)",(user["id"],payload.day,today))
        db.executemany("INSERT OR IGNORE INTO learned_letters VALUES(?,?,?)",[(user["id"],x,today) for x in expected])
        xp=award(db,user["id"],f"lesson:{payload.day}",XP_LESSON,today)
        unlock_badges(db,user["id"])
        total=db.execute("SELECT total_xp FROM users WHERE id=?",(user["id"],)).fetchone()[0]
    return {"message":"Lesson completed. Great work!","xp_earned":xp,"total_xp":total}

@app.get("/practice")
def practice(user: CurrentUser, letter: str | None = Query(default=None, pattern=r"^[A-Za-z]$")):
    with connect() as db:
        learned=[r[0] for r in db.execute("SELECT letter FROM learned_letters WHERE user_id=?",(user["id"],))]
    choices=learned or list(ALPHABET[:5])
    target=letter.upper() if letter else secrets.choice(choices)
    distractors=[x for x in ALPHABET if x!=target]
    options=secrets.SystemRandom().sample(distractors,3)+[target]
    secrets.SystemRandom().shuffle(options)
    challenge=secrets.token_urlsafe(24)
    with connect() as db: db.execute("INSERT INTO practice_challenges VALUES(?,?,?,?)",(challenge,user["id"],target,date.today().isoformat()))
    return {"challenge_id":challenge,"image_url":f"/practice-signs/{challenge}.svg","options":options,"hint":"Look carefully at the handshape, then choose its letter."}

@app.post("/practice/submit")
def practice_submit(payload: PracticeAnswer,user: CurrentUser):
    selected=payload.answer.upper(); today=date.today().isoformat()
    with connect() as db:
        challenge=db.execute("SELECT letter FROM practice_challenges WHERE id=? AND user_id=?",(payload.challenge_id,user["id"])).fetchone()
        if not challenge: raise HTTPException(404,"Practice question not found or already submitted.")
        target=challenge["letter"]; correct=target==selected
        db.execute("DELETE FROM practice_challenges WHERE id=?",(payload.challenge_id,))
        record_activity(db,user,today)
        db.execute("INSERT INTO practice_attempts(user_id,letter,correct,created_at) VALUES(?,?,?,?)",(user["id"],target,int(correct),today))
        xp=award(db,user["id"],f"practice:{target}:{today}",XP_PRACTICE,today) if correct else 0
        unlock_badges(db,user["id"])
        total=db.execute("SELECT total_xp FROM users WHERE id=?",(user["id"],)).fetchone()[0]
    return {"correct":correct,"correct_answer":target,"explanation":letter_info(target)["explanation"],"xp_earned":xp,"total_xp":total}

@app.get("/quiz/{day}")
def get_quiz(day: int,user: CurrentUser):
    if day not in LESSONS: raise HTTPException(404,"Quiz not found.")
    with connect() as db:
        complete=db.execute("SELECT 1 FROM lesson_completions WHERE user_id=? AND day=?",(user["id"],day)).fetchone()
    if not complete: raise HTTPException(403,"Complete this lesson before starting its quiz.")
    qs=[]
    for letter in LESSONS[day]:
        challenge=secrets.token_urlsafe(24)
        options=[letter]+secrets.SystemRandom().sample([x for x in ALPHABET if x!=letter],3)
        secrets.SystemRandom().shuffle(options)
        with connect() as db: db.execute("INSERT INTO quiz_challenges VALUES(?,?,?,?,?)",(challenge,user["id"],day,letter,date.today().isoformat()))
        qs.append({"image_url":f"/quiz-signs/{challenge}.svg","options":options})
    return {"day":day,"questions":qs,"pass_mark":max(1,len(qs)*4//5)}

@app.post("/quiz/submit")
def submit_quiz(payload: QuizSubmit,user: CurrentUser):
    letters=LESSONS[payload.day]
    if len(payload.answers)!=len(letters): raise HTTPException(422,"Answer every question before submitting.")
    today=date.today().isoformat(); answers=[a.upper() for a in payload.answers]
    if any(a not in ALPHABET for a in answers): raise HTTPException(422,"Answers must be letters A to Z.")
    score=sum(a==b for a,b in zip(answers,letters)); passed=score>=max(1,len(letters)*4//5)
    with connect() as db:
        if not db.execute("SELECT 1 FROM lesson_completions WHERE user_id=? AND day=?",(user["id"],payload.day)).fetchone(): raise HTTPException(403,"Complete this lesson before starting its quiz.")
        record_activity(db,user,today)
        db.execute("INSERT INTO quiz_attempts(user_id,day,score,total,passed,answers,created_at) VALUES(?,?,?,?,?,?,?)",(user["id"],payload.day,score,len(letters),int(passed),json.dumps(answers),today))
        for selected,correct in zip(answers,letters):
            if selected!=correct: db.execute("INSERT INTO quiz_mistakes(user_id,letter,mistakes) VALUES(?,?,1) ON CONFLICT(user_id,letter) DO UPDATE SET mistakes=mistakes+1",(user["id"],correct))
        xp=award(db,user["id"],f"quiz:{payload.day}",XP_QUIZ,today) if passed else 0
        unlock_badges(db,user["id"])
        total=db.execute("SELECT total_xp FROM users WHERE id=?",(user["id"],)).fetchone()[0]
        correct_answers=[{"letter":letter,"your_answer":answers[i],"correct":answers[i]==letter,"explanation":letter_info(letter)["explanation"]} for i,letter in enumerate(letters)]
    return {"score":score,"total":len(letters),"passed":passed,"xp_earned":xp,"total_xp":total,"answers":correct_answers}

def progress_data(uid):
    with connect() as db:
        user=db.execute("SELECT * FROM users WHERE id=?",(uid,)).fetchone()
        learned=[r[0] for r in db.execute("SELECT letter FROM learned_letters WHERE user_id=? ORDER BY letter",(uid,))]
        days=[r[0] for r in db.execute("SELECT day FROM lesson_completions WHERE user_id=? ORDER BY day",(uid,))]
        quiz=db.execute("SELECT COUNT(*) attempts,COALESCE(SUM(passed),0) passed FROM quiz_attempts WHERE user_id=?",(uid,)).fetchone()
        recent=[dict(r) for r in db.execute("SELECT day,completed_at FROM lesson_completions WHERE user_id=? ORDER BY completed_at DESC LIMIT 3",(uid,))]
        xp_by=[dict(r) for r in db.execute("SELECT activity_key,points,created_at FROM xp_events WHERE user_id=? ORDER BY id DESC LIMIT 8",(uid,))]
        return {"name":user["name"],"user_id":user["user_id"],"total_xp":user["total_xp"],"current_streak":user["current_streak"],"longest_streak":user["longest_streak"],"learned_letters":learned,"total_letters":26,"lessons_completed":days,"quizzes_attempted":quiz["attempts"],"quizzes_passed":quiz["passed"],"completion_percent":round(len(learned)/26*100),"recent_lessons":recent,"xp_events":xp_by}

@app.get("/dashboard")
def dashboard(user: CurrentUser): return progress_data(user["id"])

@app.get("/progress")
def progress(user: CurrentUser): return progress_data(user["id"])

@app.get("/revision")
def revision(user: CurrentUser):
    with connect() as db:
        learned={r[0] for r in db.execute("SELECT letter FROM learned_letters WHERE user_id=?",(user["id"],))}
        weak=[dict(r) for r in db.execute("SELECT letter,mistakes FROM quiz_mistakes WHERE user_id=? ORDER BY mistakes DESC,letter",(user["id"],))]
        practice_weak=[dict(r) for r in db.execute("SELECT letter,COUNT(*) mistakes FROM practice_attempts WHERE user_id=? AND correct=0 GROUP BY letter ORDER BY mistakes DESC",(user["id"],))]
    return {"unlearned_letters":[x for x in ALPHABET if x not in learned],"weak_quiz_letters":weak,"weak_practice_letters":practice_weak,"recommended_letters":list(dict.fromkeys([x["letter"] for x in weak+practice_weak]+[x for x in ALPHABET if x not in learned]))[:10]}

@app.get("/badges")
def badges(user: CurrentUser):
    with connect() as db:
        rows=db.execute("SELECT b.*,ub.earned_at FROM badges b LEFT JOIN user_badges ub ON b.id=ub.badge_id AND ub.user_id=? ORDER BY b.rowid",(user["id"],)).fetchall()
    return {"badges":[{**dict(r),"earned":r["earned_at"] is not None} for r in rows]}

@app.get("/profile")
def profile(user: CurrentUser): return {"user_id":user["user_id"],"name":user["name"],"created_at":user["created_at"]}

