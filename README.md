# StranMeet

Free, anonymous, worldwide 1-on-1 stranger text chat.
No sign-up, no database, no chat history — built to run on
Cloudflare's free tier (Pages + Workers + Durable Objects).

## Folder structure

```
stranmeet/
├── index.html        ← the web page (structure + SEO)
├── style.css         ← the dark glassy design
├── app.js            ← browser code (WebSocket client, typing, sounds)
├── README.md         ← this file
└── worker/
    ├── worker.js     ← backend: matchmaking queue + message relay
    └── wrangler.toml ← Cloudflare config (free-tier Durable Object)
```

## How it works

1. The visitor opens the site (hosted on Cloudflare Pages).
2. The browser opens a WebSocket to the Worker (`/ws`).
3. One global Durable Object (`Matchmaker`) pairs waiting users —
   first by shared interests, then randomly after a few seconds.
4. Messages are relayed in real time and never stored.

## Deploy summary

1. Upload this whole folder to a GitHub repository.
2. Cloudflare dashboard → Workers & Pages → Create → Worker →
   Connect to Git → pick the repo → Root directory: `worker` →
   Deploy command: `npx wrangler deploy`.
3. Copy the Worker address and make sure the `WS_URL` line at the
   top of `app.js` matches it (`wss://…workers.dev/ws`).
4. Cloudflare dashboard → Workers & Pages → Create → Pages →
   Connect to Git → same repo → Framework preset: None →
   Build command: `exit 0` → Build output directory: `/`.
5. Open the `*.pages.dev` link in two browser tabs and chat
   with yourself to test.
