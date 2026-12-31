# matinee

Watch YouTube together in real time using a 6-digit room code.

## Features

- Create private rooms with 6-digit codes and shareable invite links (`/?room=482913` or `/482913`)
- Real-time synced playback: play, pause, scrub, skip `±10s`, previous/next, playback speed (`0.25×`–`2×`), loop modes, and shared queue
- Low-latency WebSocket sync with clock offset estimation and gentle drift correction
- Built-in real-time YouTube search and autocomplete (no API key required; optionally set `YOUTUBE_API_KEY` to use the official YouTube Data API v3)
- Direct YouTube URL pasting (`watch`, `youtu.be`, `shorts`, `live`, `music.youtube.com`)
- Live chat with clickable timestamp jumps, viewer list with buffering status, subtle reactions, and optional host-only control lock
- Keyboard shortcuts: `Space`/`K`, `←`/`→`, `J`/`L`, `N`, `M`, `F`, `T`, `/`, `?`

## Run locally

```bash
npm install
npm start
```

Open `http://localhost:3000`.

## Deployment

Because `matinee` uses persistent WebSockets (`ws`) and live in-memory room state, deploy it to a persistent Node.js host such as **Render**, **Railway**, or **Fly.io** (connect this GitHub repo with build command `npm install` and start command `npm start`).

> Note: Standard Vercel serverless functions do not support persistent WebSocket servers or shared in-memory room state across requests.
