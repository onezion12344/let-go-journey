"""Bilingual, same-origin self-reflection app. The default server is local-only."""
import argparse
import datetime as dt
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import sqlite3
import time
from contextlib import contextmanager
from functools import lru_cache

from flask import Flask, abort, g, jsonify, redirect, request, send_from_directory
from werkzeug.security import check_password_hash, generate_password_hash

ROOT = Path(__file__).resolve().parents[1]
LANGS = {"zh", "en"}
COOKIE = "letgo_session"
TTL = 12 * 3600
SESSION_RE = re.compile(r"[A-Za-z0-9_-]{43}\Z")
USERNAME_RE = re.compile(r"[\w.-]{3,40}\Z")
SCHEMA = """
CREATE TABLE IF NOT EXISTS accounts (
    name TEXT PRIMARY KEY, password_hash TEXT NOT NULL, progress TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
    digest TEXT PRIMARY KEY, name TEXT NOT NULL REFERENCES accounts(name) ON DELETE CASCADE,
    expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS auth_limits (
    client TEXT PRIMARY KEY, count INTEGER NOT NULL, expires INTEGER NOT NULL
);
"""


def initial(lang="zh"):
    return dict(current_day=1, completed_days=[], mood_history=[], journal_entries={},
                start_date=str(dt.date.today()), lang=lang, started_today=False)


@lru_cache(maxsize=2)
def read_content(lang):
    return json.loads((ROOT / "content" / f"content_{lang}.json").read_text(encoding="utf-8"))


def create_app(config=None):
    app = Flask(__name__, static_folder=str(ROOT / "frontend"), static_url_path="")
    origin = os.environ.get("LETGO_PUBLIC_ORIGIN", "").rstrip("/")
    if origin and not re.fullmatch(r"https://[A-Za-z0-9.-]+(?::[0-9]+)?", origin):
        raise ValueError("LETGO_PUBLIC_ORIGIN must be a single HTTPS origin with no path")
    data_dir = Path(os.environ.get("LETGO_DATA_DIR", ROOT / "backend" / "data")).resolve()
    if (data_dir / "users.json").is_file() and config is None:
        raise RuntimeError("Legacy JSON accounts detected. Read docs/V1.md; do not overwrite legacy data.")
    app.config.update(DB=data_dir / "journey.sqlite3", PUBLIC_ORIGIN=origin,
                      MAX_CONTENT_LENGTH=16 * 1024)
    if config:
        app.config.update(config)
    db_path = Path(app.config["DB"])
    db_path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    descriptor = os.open(db_path, os.O_CREAT | os.O_RDWR, 0o600)
    os.close(descriptor)

    @contextmanager
    def db():
        conn = sqlite3.connect(db_path, timeout=5, isolation_level=None)
        conn.execute("PRAGMA foreign_keys=ON")
        conn.execute("PRAGMA secure_delete=ON")
        try:
            yield conn
        finally:
            conn.close()

    with db() as conn:
        conn.executescript(SCHEMA)
    dummy_hash = generate_password_hash(secrets.token_hex(24))

    def result(code, status=400):
        return jsonify(error=code), status

    @app.before_request
    def protect():
        if request.method in {"POST", "PUT", "PATCH", "DELETE"}:
            seen = request.headers.get("Origin")
            allowed = app.config["PUBLIC_ORIGIN"] or request.host_url.rstrip("/")
            if request.headers.get("Sec-Fetch-Site") == "cross-site" or (seen is not None and seen != allowed):
                return result("origin_rejected", 403)
            if not request.is_json:
                return result("json_required", 415)
        g.name = g.digest = None
        if request.path.startswith("/api/"):
            token = request.cookies.get(COOKIE, "")
            if SESSION_RE.fullmatch(token):
                with db() as conn:
                    digest = hashlib.sha256(token.encode()).hexdigest()
                    row = conn.execute(
                        "SELECT name FROM sessions WHERE digest=? AND expires>?", (digest, int(time.time()))
                    ).fetchone()
                if row:
                    g.name, g.digest = row[0], digest

    @app.after_request
    def headers(resp):
        resp.headers["X-Content-Type-Options"] = "nosniff"
        resp.headers["Referrer-Policy"] = "no-referrer"
        resp.headers["X-Frame-Options"] = "DENY"
        if request.path.startswith("/api/") or request.path == "/widget":
            resp.headers["Cache-Control"] = "no-store"
        return resp

    @app.errorhandler(400)
    @app.errorhandler(413)
    @app.errorhandler(415)
    def invalid(error):
        return result({400: "invalid_request", 413: "too_large", 415: "json_required"}[error.code], error.code)

    def payload():
        data = request.get_json()
        if not isinstance(data, dict):
            abort(400)
        return data

    def read_progress(conn):
        if not g.name:
            return None
        row = conn.execute("SELECT progress FROM accounts WHERE name=?", (g.name,)).fetchone()
        return json.loads(row[0]) if row else None

    def credentials(data):
        name, pw = data.get("username"), data.get("password")
        if not isinstance(name, str) or not USERNAME_RE.fullmatch(name.strip()):
            return None, None
        if not isinstance(pw, str) or not 1 <= len(pw) <= 128:
            return None, None
        try:
            pw.encode("utf-8")
        except UnicodeError:
            return None, None
        return name.strip().casefold(), pw

    def limited():
        now = int(time.time())
        key = request.remote_addr or "unknown"
        with db() as conn:
            conn.execute("BEGIN IMMEDIATE")
            conn.execute("DELETE FROM auth_limits WHERE expires<=?", (now,))
            row = conn.execute("SELECT count FROM auth_limits WHERE client=?", (key,)).fetchone()
            if row and row[0] >= 20:
                return True
            conn.execute("""INSERT INTO auth_limits VALUES (?,1,?)
                            ON CONFLICT(client) DO UPDATE SET count=count+1""", (key, now + 300))
            conn.commit()
        return False

    def sign_in(name):
        token = secrets.token_urlsafe(32)
        now = int(time.time())
        digest = hashlib.sha256(token.encode()).hexdigest()
        with db() as conn:
            conn.execute("BEGIN IMMEDIATE")
            conn.execute("DELETE FROM sessions WHERE expires<=? OR digest=?", (now, g.digest))
            conn.execute("INSERT INTO sessions VALUES (?, ?, ?)", (digest, name, now + TTL))
            conn.commit()
        response = jsonify(ok=True, user={"username": name})
        response.set_cookie(COOKIE, token, max_age=TTL, httponly=True, samesite="Lax",
                            secure=bool(app.config["PUBLIC_ORIGIN"]))
        return response

    def clear_cookie(response):
        response.delete_cookie(COOKIE, httponly=True, samesite="Lax",
                               secure=bool(app.config["PUBLIC_ORIGIN"]))
        return response

    @app.post("/api/auth/register")
    def register():
        if limited():
            return result("try_later", 429)
        name, pw = credentials(payload())
        if name is None or len(pw) < 12:
            return result("invalid_registration")
        password_hash = generate_password_hash(pw)
        try:
            with db() as conn:
                conn.execute("INSERT INTO accounts VALUES (?, ?, ?)",
                             (name, password_hash, json.dumps(initial())))
        except sqlite3.IntegrityError:
            return result("username_unavailable", 409)
        return sign_in(name)

    @app.post("/api/auth/login")
    def login():
        if limited():
            return result("try_later", 429)
        name, pw = credentials(payload())
        if name is None:
            return result("invalid_login", 401)
        with db() as conn:
            row = conn.execute("SELECT password_hash FROM accounts WHERE name=?", (name,)).fetchone()
        matches = check_password_hash(row[0] if row else dummy_hash, pw)
        if not row or not matches:
            return result("invalid_login", 401)
        return sign_in(name)

    @app.post("/api/auth/logout")
    def logout():
        if g.digest:
            with db() as conn:
                conn.execute("DELETE FROM sessions WHERE digest=?", (g.digest,))
        return clear_cookie(jsonify(ok=True))

    @app.post("/api/auth/delete")
    def delete_account():
        if not g.name:
            return result("not_logged_in", 401)
        if limited():
            return result("try_later", 429)
        pw = payload().get("password")
        if credentials({"username": g.name, "password": pw})[0] is None:
            return result("invalid_login", 401)
        with db() as conn:
            row = conn.execute("SELECT password_hash FROM accounts WHERE name=?", (g.name,)).fetchone()
            if not row or not check_password_hash(row[0], pw):
                return result("invalid_login", 401)
            conn.execute("DELETE FROM accounts WHERE name=?", (g.name,))
        return clear_cookie(jsonify(ok=True))

    @app.get("/api/auth/me")
    def auth_me():
        return jsonify(logged_in=bool(g.name), user={"username": g.name} if g.name else None)

    def get_state():
        with db() as conn:
            return read_progress(conn)

    @app.get("/api/content")
    @app.get("/api/content/day/<int:day>")
    def content(day=None):
        if not g.name:
            return result("not_logged_in", 401)
        lang = request.args.get("lang", "zh")
        if lang not in LANGS:
            return result("invalid_language")
        data = read_content(lang)
        if day is None:
            return jsonify(data)
        if not 1 <= day <= 30:
            return result("unknown_day", 404)
        return jsonify(data["days"][day - 1])

    @app.get("/api/progress")
    def progress():
        p = get_state()
        return jsonify(p) if p else result("not_logged_in", 401)

    def change_progress(change):
        with db() as conn:
            conn.execute("BEGIN IMMEDIATE")
            p = read_progress(conn)
            if p is None:
                return result("not_logged_in", 401)
            error = change(p)
            if error:
                return result(*error)
            conn.execute("UPDATE accounts SET progress=? WHERE name=?", (json.dumps(p), g.name))
            conn.commit()
        return jsonify(p)

    @app.post("/api/progress/lang")
    def set_language():
        lang = payload().get("lang")
        if not isinstance(lang, str) or lang not in LANGS:
            return result("invalid_language")
        return change_progress(lambda p: p.update(lang=lang))

    @app.post("/api/progress/start")
    def start():
        def apply(p):
            if not p["started_today"]:
                p.update(started_today=True, start_date=str(dt.date.today()))
        return change_progress(apply)

    @app.post("/api/progress/reset")
    def reset():
        if payload().get("confirm") is not True:
            return result("confirmation_required")
        def apply(p):
            lang = p["lang"]
            p.clear()
            p.update(initial(lang))
        return change_progress(apply)

    @app.post("/api/progress/complete-day")
    def complete():
        data = payload()
        day, mood, journal = data.get("day"), data.get("mood"), data.get("journal", "")
        if type(day) is not int or not 1 <= day <= 30:
            return result("invalid_day")
        if mood is not None and (type(mood) is not int or not 1 <= mood <= 10):
            return result("invalid_mood")
        if not isinstance(journal, str) or len(journal) > 2000:
            return result("invalid_journal")

        def apply(p):
            if day in p["completed_days"]:
                return  # safe retry after a lost success response: never overwrite
            if day != p["current_day"]:
                return "locked_day", 409
            p["completed_days"].append(day)
            p["current_day"] = min(day + 1, 30)
            if journal.strip():
                p["journal_entries"][str(day)] = journal
            if mood is not None:
                p["mood_history"].append({"day": day, "score": mood,
                    "timestamp": dt.datetime.now(dt.timezone.utc).isoformat()})
        return change_progress(apply)

    @app.get("/api/widget")
    def get_widget():
        p = get_state()
        if not p:
            return result("not_logged_in", 401)
        day, done = p["current_day"], len(p["completed_days"])
        doc = read_content(p["lang"])
        item = doc["days"][day - 1]
        phase = next(x for x in doc["phases"] if day in x["days"])
        return jsonify(day=day, phase_name=phase["name"], phase_icon=phase["icon"],
                       progress=f"{done}/30", progress_pct=round(done * 100 / 30),
                       title=item["title"], affirmation=item["affirmation"], badge=item["badge"])

    @app.get("/api/widget/public")
    def retired_widget():
        return result("widget_endpoint_retired", 410)

    @app.get("/api/mood-chart")
    def mood_chart():
        p = get_state()
        return jsonify(p["mood_history"]) if p else result("not_logged_in", 401)

    @app.get("/")
    def index():
        return send_from_directory(app.static_folder, "index.html")

    @app.get("/widget")
    def widget():
        return send_from_directory(ROOT / "widget", "widget.html")

    @app.get("/meditation")
    def meditation():
        return redirect("/meditation/")

    @app.get("/meditation/")
    def meditation_index():
        return send_from_directory(ROOT / "meditation", "index.html")

    @app.get("/meditation/<filename>")
    def meditation_asset(filename):
        if filename not in {"guide.ogg", "ambient_10min.ogg", "meditation_10min.ogg",
                            "meditation_10min_liran.ogg"}:
            abort(404)
        return send_from_directory(ROOT / "meditation", filename)

    @app.get("/favicon.ico")
    def favicon():
        return "", 204

    return app


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("port", nargs="?", type=int, default=5099)
    args = parser.parse_args()
    create_app().run(host="127.0.0.1", port=args.port, debug=False)
