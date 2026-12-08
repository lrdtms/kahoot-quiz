# Classroom Quiz (Kahoot-style)

Static site (GitHub Pages) + Supabase Realtime. The host's browser runs the game; students join from their phones via QR code.

## 1. Supabase setup (2 minutes, no tables or SQL)
1. Create a free project at <https://supabase.com>.
2. Project Settings -> API: copy the **Project URL** and the **anon public** key.
3. Paste them into `js/config.js`. Change `ADMIN_PASSCODE` too.

The anon key is meant to be public. Realtime Broadcast/Presence works on default project settings.

## 2. Add your questions
Put a JSON file in `quizzes/` and list it in `quizzes/index.json`:

```json
{
  "title": "My Quiz", "topic": "History",
  "questions": [
    { "text": "Question?", "options": ["A", "B", "C", "D"], "correct": 1, "time": 20, "points": 1000 }
  ]
}
```
2-4 options, `correct` is the 0-based index, `time` (seconds, default 20) and `points` (default 1000) are optional.

## 3. Deploy
Push to GitHub, then Settings -> Pages -> deploy from the branch root. Open `/admin.html` to host; students use the QR code (or `/index.html` + game code).

## Run locally
`python -m http.server 8000`, then open <http://localhost:8000/admin.html>. (QR codes point at whatever address you opened, so use your LAN IP to test with a phone.)

## Scoring
Correct answers earn between 100% (instant) and 50% (last second) of the question's points. Wrong or missing answers earn 0.

## Known limitations
- The **host tab must stay open**; closing it ends the game. Players who reload rejoin and keep their score.
- Nobody can join once the game has started.
- Answer keys are hidden from the live game traffic, but the quiz JSON files are public in your repo, so a determined student could read them.
- The admin passcode is client-side only and keeps casual visitors out, not attackers.
