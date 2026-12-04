# **ℭ𝔜𝔅𝔈ℜ_𝔅𝔒𝔗 – Session Generator**
*by JJJ DEV*

[![Get Pair Code](https://img.shields.io/badge/🔐%20Get%20Your%20Pair%20Code-Click%20Here-00FFAA?style=for-the-badge)](https://cyber-botpair.onrender.com)
[![QR Code Login](https://img.shields.io/badge/📱%20QR%20Code%20Login-Tap%20Here-00FFAA?style=for-the-badge)](https://cyber-botpair.onrender.com)

---

### 📦 What is this?
This is the official **session generator** for **ℭ𝔜𝔅𝔈ℜ_𝔅𝔒𝔗** – a modern, multi‑device WhatsApp bot.
Use it to securely link your WhatsApp account and receive your `creds.json` file (session credentials) directly on your phone.

> **⚠️ Never share your `creds.json` with anyone.**
> It gives full access to your WhatsApp account.

---

### 🚀 Quick Start (2 minutes)

#### 1. Create a MEGA.nz account
[![MEGA - Create Account](https://img.shields.io/badge/MEGA-Create%20Account-red?logo=mega&logoColor=white)](https://mega.nz)
*(You only need MEGA if you plan to host the bot yourself – for cloud storage of the session file.)*

#### 2. Paste your MEGA credentials in `mega.js`
Open `mega.js` and update the `email` and `password` (or set them in `.env`):

```js
// mega.js
const auth = {
  email: 'your-email@domain.com',
  password: 'your-strong-password',
  userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/42.0.2311.135 Safari/537.36 Edge/12.246'
};
```

---

### 🖥️ Deploy on Render
1. Push this repo to GitHub.
2. Create a **New Web Service** on [Render](https://render.com).
3. Build command: `npm install` · Start command: `npm start`.
4. Add `MEGA_EMAIL` and `MEGA_PASSWORD` env vars (optional).
5. Set the service name to **`cyber-botpair`** → public URL becomes `https://cyber-botpair.onrender.com`.

---

### 📡 API Endpoints
| Method | Route | Purpose |
|---|---|---|
| GET | `/api/status` | Connection status |
| POST | `/api/pair` | Request pairing code (`{ "phoneNumber": "234801…" }`) |
| GET | `/api/qr` | QR code (data URL) |
| GET | `/api/session` | Download `creds.json` |
| POST | `/api/reset` | Wipe session and reconnect |

---

### 🔧 Changes Applied
| Before | After |
|---|---|
| `https://knight-bot-paircode.onrender.com` | **`https://cyber-botpair.onrender.com`** |
| "Knight Bot" | **JJJDEV BOT** |
| Bot identifier | **ℭ𝔜𝔅𝔈ℜ_𝔅𝔒𝔗** |

---

*Made with 🖤 by JJJ DEV*
