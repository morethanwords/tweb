"""Run against the same server code with a disposable database."""
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient
import backend as b

ORIGIN = "https://chat-local.test"
HEADERS = {"Origin": ORIGIN}

class ChatTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.env = patch.dict(os.environ, {"CHAT_LOCAL_ORIGIN": ORIGIN, "CHAT_LOCAL_DB": str(Path(self.tmp.name) / "chat.sqlite3")})
        self.env.start()
        self.addCleanup(self.env.stop)
        b.attempts.clear()
        b.init()
        salt = "ab" * 16
        self.password = "test-password-not-real"
        with b.db() as con:
            con.executemany("INSERT INTO users(id,name,salt,password) VALUES(?,?,?,?)", [(i,name,salt,b.digest(self.password,salt)) for i,name in enumerate(("alice","bob","eve"),1)])
            con.execute("INSERT INTO rooms(id,name) VALUES(1,'Private')")
            con.executemany("INSERT INTO members VALUES(1,?)",[(1,),(2,)])
        self.client = TestClient(b.app, base_url=ORIGIN)
        self.addCleanup(self.client.close)
    def login(self, name="alice"):
        r = self.client.post("/api/login",headers=HEADERS,json={"name":name,"password":self.password})
        self.assertEqual(r.status_code,200)
        self.assertIn("HttpOnly",r.headers["set-cookie"])
        self.assertIn("Secure",r.headers["set-cookie"])
    def test_auth_and_origin(self):
        self.assertEqual(self.client.get("/api/rooms").status_code,401)
        self.assertEqual(self.client.post("/api/login",json={"name":"alice","password":self.password}).status_code,403)
        self.assertEqual(self.client.post("/api/login",headers=HEADERS,json={"name":"alice","password":"wrong"}).status_code,401)
        self.login()
        self.assertEqual(self.client.get("/api/me").json()["name"],"alice")
        self.assertEqual(self.client.post("/api/logout",headers={"Origin":"https://other.test"}).status_code,403)
        self.assertEqual(self.client.post("/api/logout",headers=HEADERS).status_code,200)
        self.assertEqual(self.client.get("/api/me").status_code,401)
    def test_membership(self):
        self.login("eve")
        self.assertEqual(self.client.get("/api/rooms").json(),[])
        self.assertEqual(self.client.get("/api/rooms/1/messages").status_code,404)
        self.assertEqual(self.client.post("/api/rooms/1/messages",headers=HEADERS,json={"body":"no","nonce":"a"*16}).status_code,404)
    def test_persistence_and_idempotence(self):
        self.login()
        payload={"body":"Hello <script>","nonce":"b"*16}
        url="/api/rooms/1/messages"
        first=self.client.post(url,headers=HEADERS,json=payload)
        self.assertEqual(first.status_code,200)
        self.assertEqual(self.client.post(url,headers=HEADERS,json=payload).json(),first.json())
        self.assertEqual(self.client.post(url,headers=HEADERS,json={**payload,"body":"Different"}).status_code,409)
        self.assertEqual(self.client.post(url,json=payload).status_code,403)
        self.client.post("/api/logout",headers=HEADERS)
        self.login("bob")
        rows=self.client.get(url).json()
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]["body"],payload["body"])
    def test_websocket(self):
        self.login()
        with self.client.websocket_connect("wss://chat-local.test/ws",headers=HEADERS) as ws:
            self.assertEqual(ws.receive_json(),{"type":"refresh"})
            self.client.post("/api/rooms/1/messages",headers=HEADERS,json={"body":"hi","nonce":"c"*16})
            self.assertEqual(ws.receive_json(),{"type":"refresh"})
    def test_static(self):
        self.assertEqual(self.client.get("/").status_code,200)
        self.assertEqual(self.client.get("/assets/pattern.svg").status_code,200)
        self.assertEqual(self.client.get("/assets/tgico.woff").status_code,200)

if __name__=="__main__":
    unittest.main()
