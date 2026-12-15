import concurrent.futures
import json
from pathlib import Path
import tempfile
import unittest

from backend.app import COOKIE, create_app

PW = "A synthetic password for tests"


class V1Test(unittest.TestCase):
    def setUp(self):
        self.home = tempfile.TemporaryDirectory()
        self.addCleanup(self.home.cleanup)
        self.db = Path(self.home.name) / "sample.sqlite3"
        self.app = create_app(dict(TESTING=True, DB=self.db, PUBLIC_ORIGIN=""))
        self.client = self.app.test_client()

    def create(self, name="fixture.a", client=None):
        return (client or self.client).post("/api/auth/register", json=dict(username=name, password=PW))

    def day(self, day, **extras):
        return self.client.post("/api/progress/complete-day", json={"day": day, **extras})

    def test_boot_and_health_surfaces(self):
        for path in ["/", "/app.js", "/style.css", "/widget", "/meditation/", "/meditation/guide.ogg"]:
            with self.client.get(path) as response:
                self.assertEqual(response.status_code, 200, path)
        self.assertEqual(self.client.get("/meditation").location, "/meditation/")
        self.assertEqual(self.client.get("/widget/exaholic-widget.apk").status_code, 404)

    def test_anonymous_has_no_private_data(self):
        for path in ["/api/content", "/api/progress", "/api/mood-chart", "/api/widget"]:
            self.assertEqual(self.client.get(path).status_code, 401, path)
        # All anonymous users receive the same retirement notice.
        self.assertEqual(self.client.get("/api/widget/public").status_code, 410)

    def test_account_isolation(self):
        self.assertEqual(self.create().status_code, 200)
        self.assertEqual(self.day(1, mood=7, journal="Synthetic reflection.").status_code, 200)
        other = self.app.test_client()
        self.create("fixture.b", other)
        p = other.get("/api/progress").json
        self.assertEqual(p["journal_entries"], {})
        self.assertEqual(other.get("/api/widget").json["progress"], "0/30")
        self.assertEqual(self.client.get("/api/widget").json["progress"], "1/30")
        self.assertEqual(other.get("/api/mood-chart").json, [])
        self.assertEqual(self.client.get("/api/progress").headers["Cache-Control"], "no-store")
        self.assertNotIn("journal", json.dumps(self.client.get("/api/widget").json))

    def test_no_skipping_or_faked_values(self):
        self.create()
        self.assertEqual(self.day(2).status_code, 409)
        for obj in [dict(day=True), dict(day="1"), dict(day=-1), dict(day=31), dict(day=1, mood=0),
                    dict(day=1, mood=True), dict(day=1, mood=11), dict(day=1, journal=[]),
                    dict(day=1, journal="x" * 2001)]:
            self.assertEqual(self.client.post("/api/progress/complete-day", json=obj).status_code, 400)
        self.assertEqual(self.client.get("/api/progress").json["completed_days"], [])

    def test_full_journey_and_idempotence(self):
        self.create()
        for n in range(1,31):
            r = self.day(n, mood=7 if n == 1 else None, journal="Synthetic" if n == 1 else "")
            self.assertEqual(r.status_code, 200)
        p = r.json
        self.assertEqual(p["completed_days"], list(range(1,31)))
        self.assertEqual(p["current_day"], 30)
        self.assertEqual(len(p["mood_history"]), 1)
        self.assertEqual(self.day(1, mood=10, journal="Duplicate").json, p)
        self.assertEqual(self.day(30, mood=10).json, p)

    def test_concurrent_completions(self):
        self.create()
        cookie = self.client.get_cookie(COOKIE).value

        def post(mood):
            c = self.app.test_client()
            c.set_cookie(COOKIE, cookie)
            return c.post("/api/progress/complete-day", json={"day": 1, "mood": mood}).json

        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as threads:
            a,b = list(threads.map(post, (2,9)))
        self.assertEqual(a, b)
        self.assertEqual(a["completed_days"], [1])
        self.assertEqual(len(a["mood_history"]), 1)

    def test_cookie_expiration_revocation_and_production_flags(self):
        self.app.config["PUBLIC_ORIGIN"] = "https://example.invalid"
        r = self.create()
        value = r.headers["Set-Cookie"]
        for flag in ("Secure", "HttpOnly", "SameSite=Lax", "Max-Age=43200"):
            self.assertIn(flag, value)
        duplicate = self.app.test_client()
        duplicate.set_cookie(COOKIE, self.client.get_cookie(COOKIE).value)
        self.assertEqual(self.client.post("/api/auth/logout", json={}).status_code, 200)
        self.assertEqual(duplicate.get("/api/progress").status_code, 401)

    def test_cross_origin_and_non_json_writes_are_rejected(self):
        self.create()
        for h in ({"Origin":"https://example.invalid"}, {"Sec-Fetch-Site":"cross-site"}):
            r = self.client.post("/api/progress/start", json={}, headers=h)
            self.assertEqual(r.status_code, 403)
            self.assertNotIn("Access-Control-Allow-Origin", r.headers)
        self.assertEqual(self.client.post("/api/progress/start", data="").status_code, 415)

    def test_input_budget_and_language_content(self):
        self.create()
        self.assertEqual(self.client.post("/api/progress/lang", json={"lang": []}).status_code, 400)
        self.assertEqual(self.client.post("/api/progress/lang", data="[" + " " * 20000,
                                         content_type="application/json").status_code, 413)
        for lang in ["zh", "en"]:
            body = self.client.get("/api/content?lang=" + lang).json
            self.assertEqual(len(body["phases"]), 10)
            self.assertEqual([d["day"] for d in body["days"]], list(range(1,31)))
        self.assertNotEqual(self.client.get("/api/content/day/1?lang=zh").json["title"],
                            self.client.get("/api/content/day/1?lang=en").json["title"])

    def test_delete_requires_password_revokes_other_sessions(self):
        self.create()
        other = self.app.test_client()
        self.assertEqual(other.post("/api/auth/login", json=dict(username="fixture.a", password=PW)).status_code, 200)
        self.day(1, journal="Synthetic review.")
        self.assertEqual(self.client.post("/api/auth/delete", json={"password":"wrong"}).status_code, 401)
        self.assertEqual(other.get("/api/progress").status_code, 200)
        self.assertEqual(self.client.post("/api/auth/delete", json={"password":PW}).status_code, 200)
        self.assertEqual(other.get("/api/progress").status_code, 401)
        self.assertEqual(self.create().status_code, 200)
        self.assertEqual(self.client.get("/api/progress").json["journal_entries"], {})

    def test_progress_survives_restart_reset_needs_confirmation(self):
        self.create()
        self.day(1, journal="Synthetic for restart.")
        new = create_app(dict(TESTING=True, DB=self.db, PUBLIC_ORIGIN="")).test_client()
        new.set_cookie(COOKIE, self.client.get_cookie(COOKIE).value)
        self.assertEqual(new.get("/api/progress").json["completed_days"], [1])
        self.assertEqual(new.post("/api/progress/reset", json={}).status_code, 400)
        self.assertEqual(new.post("/api/progress/reset", json={"confirm": True}).json["completed_days"], [])

    def test_auth_throttle_and_credentials(self):
        self.assertEqual(self.client.post("/api/auth/register",
            json={"username": "fixture", "password":"short"}).status_code, 400)
        for _ in range(19):
            self.assertEqual(self.client.post("/api/auth/login",
                json={"username":"fixture", "password":PW}).status_code, 401)
        self.assertEqual(self.create().status_code, 429)


if __name__ == "__main__":
    unittest.main()
