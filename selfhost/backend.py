"""Independent chat server; no Telegram API dependency."""
import argparse
import asyncio
import getpass
import hashlib
import hmac
import os
import re
import secrets
import sqlite3
import time
import threading
from urllib.parse import urlsplit
from contextlib import asynccontextmanager, contextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request, Response, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

ROOT = Path(__file__).resolve().parent
COOKIE = "__Host-chat_session"
TTL = 7 * 86400
attempts = {}
attempt_lock = threading.Lock()
DUMMY = "0" * 32

def settings():
    origin = os.environ["CHAT_LOCAL_ORIGIN"].rstrip("/")
    parsed = urlsplit(origin)
    if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password or parsed.path or parsed.query or parsed.fragment or not re.fullmatch(r"https://[a-zA-Z0-9.:-]+", origin):
        raise RuntimeError("CHAT_LOCAL_ORIGIN must be a trusted HTTPS hostname origin")
    return Path(os.environ["CHAT_LOCAL_DB"]), origin

@contextmanager
def db():
    path, _ = settings()
    path.parent.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(path, timeout=10)
    try:
        with con:
            con.row_factory = sqlite3.Row
            con.execute("PRAGMA foreign_keys=ON")
            con.execute("PRAGMA busy_timeout=10000")
            yield con
    finally:
        con.close()

def init():
    with db() as con:
        con.execute("PRAGMA journal_mode=WAL")
        con.executescript("""
        CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, salt TEXT NOT NULL, password TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL);
        CREATE INDEX IF NOT EXISTS session_expiry ON sessions(expires);
        CREATE TABLE IF NOT EXISTS rooms(id INTEGER PRIMARY KEY, name TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS members(room_id INTEGER REFERENCES rooms(id), user_id INTEGER REFERENCES users(id), PRIMARY KEY(room_id,user_id));
        CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY AUTOINCREMENT, room_id INTEGER NOT NULL REFERENCES rooms(id), user_id INTEGER NOT NULL REFERENCES users(id), body TEXT NOT NULL, created INTEGER NOT NULL, nonce TEXT NOT NULL, UNIQUE(user_id,nonce));
        CREATE INDEX IF NOT EXISTS message_room ON messages(room_id,id);
        """)
        con.execute("DELETE FROM sessions WHERE expires <= ?", (int(time.time()),))

@asynccontextmanager
async def lifespan(app):
    init()
    yield

app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)

def digest(password, salt):
    return hashlib.pbkdf2_hmac("sha256", password.encode(), bytes.fromhex(salt), 600000).hex()

def token_hash(token):
    return hashlib.sha256(token.encode()).hexdigest()

def session(token):
    if not token or len(token) > 128:
        return None
    with db() as con:
        row = con.execute("SELECT users.id,users.name FROM sessions JOIN users ON users.id=sessions.user_id WHERE token=? AND expires>?", (token_hash(token),int(time.time()))).fetchone()
        return dict(row) if row else None

def user(request):
    result = session(request.cookies.get(COOKIE))
    if result is None:
        raise HTTPException(401, "Login required")
    return result

def same_origin(request):
    if request.headers.get("origin") != settings()[1]:
        raise HTTPException(403, "Origin rejected")

def member(con, uid, rid):
    if not con.execute("SELECT 1 FROM members WHERE room_id=? AND user_id=?", (rid,uid)).fetchone():
        raise HTTPException(404, "Room not found")

class Login(BaseModel):
    name: str = Field(min_length=1,max_length=64)
    password: str = Field(min_length=1,max_length=256)

class Message(BaseModel):
    body: str = Field(min_length=1,max_length=4096)
    nonce: str = Field(min_length=16,max_length=64,pattern=r"^[a-zA-Z0-9-]+$")

@app.middleware("http")
async def security(request, call_next):
    response = await call_next(request)
    response.headers["Cache-Control"] = "no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["Content-Security-Policy"] = "default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'self' " + settings()[1].replace("https://","wss://",1) + "; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
    return response

@app.get("/healthz")
def health():
    with db() as con:
        con.execute("SELECT 1 FROM users LIMIT 1")
    return {"ok": True}

@app.post("/api/login")
def login(data: Login, request: Request, response: Response):
    same_origin(request)
    now = int(time.time())
    name = data.name.strip().lower()
    # Fixed-size, per-account and global throttling. Single process deployment.
    key = name if re.fullmatch(r"[a-z0-9_.-]{1,64}",name) else ""
    with attempt_lock:
        for k in list(attempts):
            if attempts[k][0] <= now:
                attempts.pop(k,None)
        if len(attempts) >= 4096 and key not in attempts:
            raise HTTPException(429, "Try again later")
        for k, limit in ((key,8),("*",120)):
            end,count = attempts.get(k,(now+60,0))
            if count >= limit:
                raise HTTPException(429,"Try again later")
            attempts[k]=(end,count+1)
    with db() as con:
        row=con.execute("SELECT * FROM users WHERE name=?", (name,)).fetchone()
        candidate=digest(data.password,row["salt"] if row else DUMMY)
        if not hmac.compare_digest(candidate,row["password"] if row else "0"*64) or row is None:
            raise HTTPException(401,"Invalid credentials")
        old=request.cookies.get(COOKIE)
        if old:
            con.execute("DELETE FROM sessions WHERE token=?", (token_hash(old),))
        token=secrets.token_urlsafe(32)
        con.execute("DELETE FROM sessions WHERE expires<=?",(now,))
        con.execute("INSERT INTO sessions VALUES(?,?,?)",(token_hash(token),row["id"],now+TTL))
        response.set_cookie(COOKIE,token,max_age=TTL,secure=True,httponly=True,samesite="strict",path="/")
        return {"id":row["id"],"name":row["name"]}

@app.post("/api/logout")
def logout(request: Request,response: Response):
    same_origin(request)
    token=request.cookies.get(COOKIE)
    if token:
        with db() as con:
            con.execute("DELETE FROM sessions WHERE token=?",(token_hash(token),))
    response.delete_cookie(COOKIE,path="/",secure=True,httponly=True,samesite="strict")
    return {"ok":True}

@app.get("/api/me")
def me(request: Request):
    return user(request)

@app.get("/api/rooms")
def rooms(request: Request):
    uid=user(request)["id"]
    with db() as con:
        return [dict(r) for r in con.execute("SELECT r.id,r.name,COALESCE((SELECT MAX(id) FROM messages WHERE room_id=r.id),0) AS last_id FROM rooms r JOIN members m ON m.room_id=r.id WHERE m.user_id=? ORDER BY last_id DESC,r.name",(uid,))]

@app.get("/api/rooms/{rid}/messages")
def history(rid: int,request: Request,before: int=9223372036854775807):
    uid=user(request)["id"]
    with db() as con:
        member(con,uid,rid)
        rows=con.execute("SELECT m.id,m.body,m.created,m.user_id,u.name FROM messages m JOIN users u ON u.id=m.user_id WHERE m.room_id=? AND m.id<? ORDER BY m.id DESC LIMIT 100",(rid,before)).fetchall()
        return [dict(r) for r in reversed(rows)]

@app.post("/api/rooms/{rid}/messages")
def send(rid: int,data: Message,request: Request):
    same_origin(request)
    uid=user(request)["id"]
    body=data.body.strip()
    if not body:
        raise HTTPException(422,"Empty message")
    with db() as con:
        member(con,uid,rid)
        con.execute("INSERT INTO messages(room_id,user_id,body,created,nonce) VALUES(?,?,?,?,?) ON CONFLICT(user_id,nonce) DO NOTHING",(rid,uid,body,int(time.time()),data.nonce))
        row=con.execute("SELECT id,room_id,body FROM messages WHERE user_id=? AND nonce=?",(uid,data.nonce)).fetchone()
        if row["room_id"]!=rid or row["body"]!=body:
            raise HTTPException(409,"Message nonce already used")
        return {"id":row["id"]}

def revision(uid):
    with db() as con:
        return [tuple(r) for r in con.execute("SELECT m.room_id,COALESCE(MAX(x.id),0) FROM members m LEFT JOIN messages x ON x.room_id=m.room_id WHERE m.user_id=? GROUP BY m.room_id ORDER BY m.room_id",(uid,))]

@app.websocket("/ws")
async def websocket(ws: WebSocket):
    if ws.headers.get("origin")!=settings()[1]:
        await ws.close(code=1008)
        return
    token=ws.cookies.get(COOKIE)
    account=await asyncio.to_thread(session,token)
    if not account:
        await ws.close(code=1008)
        return
    await ws.accept()
    previous=None
    try:
        while True:
            if not await asyncio.to_thread(session,token):
                await ws.close(code=1008)
                return
            current=await asyncio.to_thread(revision,account["id"])
            if current!=previous:
                await ws.send_json({"type":"refresh"})
                previous=current
            try:
                # Receive only to notice disconnect; writes use the authenticated HTTP API.
                await asyncio.wait_for(ws.receive_text(),timeout=1)
            except TimeoutError:
                pass
    except WebSocketDisconnect:
        pass

@app.get("/")
def index():
    return FileResponse(ROOT/"frontend"/"index.html")

app.mount("/static",StaticFiles(directory=ROOT/"frontend"),name="static")
app.mount("/assets",StaticFiles(directory=ROOT/"assets"),name="assets")

def cli():
    parser=argparse.ArgumentParser()
    sub=parser.add_subparsers(dest="command",required=True)
    add=sub.add_parser("add-user")
    add.add_argument("name")
    room=sub.add_parser("add-room")
    room.add_argument("name")
    room.add_argument("members",nargs="+")
    args=parser.parse_args()
    init()
    with db() as con:
        if args.command=="add-user":
            name=args.name.strip().lower()
            if not re.fullmatch(r"[a-z0-9_.-]{1,64}",name):
                parser.error("Invalid username")
            password=getpass.getpass("Password: ")
            if not 12<=len(password)<=256:
                parser.error("Password must contain 12–256 characters")
            if password!=getpass.getpass("Confirm: "):
                parser.error("Passwords do not match")
            salt=secrets.token_hex(16)
            con.execute("INSERT INTO users(name,salt,password) VALUES(?,?,?)",(name,salt,digest(password,salt)))
        else:
            name=args.name.strip()
            if not 1<=len(name)<=128:
                parser.error("Invalid room name")
            ids=[]
            for username in set(args.members):
                row=con.execute("SELECT id FROM users WHERE name=?",(username.lower(),)).fetchone()
                if not row:
                    parser.error("Unknown member")
                ids.append(row["id"])
            rid=con.execute("INSERT INTO rooms(name) VALUES(?)",(name,)).lastrowid
            con.executemany("INSERT INTO members VALUES(?,?)",[(rid,uid) for uid in ids])
    print("OK")

if __name__=="__main__":
    cli()
