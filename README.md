# JJJ DEV — Session Generator

A small website that links a WhatsApp number (pair code or QR) and gives the user a `JJJDEV!…` SESSION_ID
plus a `creds.json` file, sent to their own WhatsApp and shown on the page.

## Run

```
npm install
npm start          # http://localhost:8000  (PORT is read from the environment)
```

Needs Node 20 or newer. On Render: Build command `npm install`, Start command `npm start`, and set
`NODE_VERSION` to `20` or higher.

## Use the result

Paste the `JJJDEV!…` line into the `SESSION_ID` variable of the bot. Never share it: whoever has it controls the WhatsApp account.

## Notes

- Only the `public/` folder is served to visitors. Source code, sessions and secrets are never exposed.
- The page gets a secret token with the pair code; the session can only be collected with that token.
- Unfinished pairings are cleaned up after 4 minutes, and nothing is kept on disk after a link completes.
- On Render's free plan the service sleeps when idle, so the first request can take about a minute.
- No third-party storage is used. (`mega.js` was removed because it held a real account password. If you ever want cloud storage, read credentials from environment variables, never from the code.)
