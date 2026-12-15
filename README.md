# Let Go Journey · 放手之旅

A bilingual browser game with 30 short reflection sessions after a breakup. The original project was inspired by CBT exercises and *Letting Go of Your Ex* by Cortney Soderlind Warren. The game is not a diagnostic tool or a treatment. You can skip writing or mood tracking and work at your own pace.

放手之旅提供 30 次中英雙語自我反思練習。日記和心情紀錄可跳過。這不是診斷或治療工具，也不承諾在 30 天內改善。

## Run locally

Use Python 3.12 (tested). From this repository's release-candidate branch:

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt
./start.sh 5099
```

Open [http://127.0.0.1:5099/](http://127.0.0.1:5099/). Create a local account with a username and a password of at least 12 characters. The game has ten stages, optional mood history, badges, three generated soundscapes, and a separate quiet exercise at `/meditation/`. The optional journal and mood records are stored in the instance's SQLite database, not browser storage. If you self-host, you control that database. The account menu can delete your account and its active records; host backups may follow a different retention policy.

`/widget` is a browser view for the signed-in user. The old public lookup and bundled Android APK are retired. The native Android v1 candidate is built separately and does not fetch personal progress.

## Verify and prepare a release

See [docs/V1.md](docs/V1.md) for tests, migration warning, staging and release gates. The existing hosted site and the prior Git history are unchanged by this candidate branch. Do not expose `start.sh` to the internet.

Source license: [MIT](LICENSE). Existing editorial and audio assets require provenance review before republishing.
