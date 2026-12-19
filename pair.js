import express from 'express';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import pino from 'pino';
import { makeWASocket, useMultiFileAuthState, delay, makeCacheableSignalKeyStore, Browsers, fetchLatestBaileysVersion, DisconnectReason } from '@whiskeysockets/baileys';
import pn from 'awesome-phonenumber';
import { encodeSession } from './sessionCodec.js';
import { deliverSession } from './deliver.js';

const router = express.Router();
const pendingSessions = new Map(); // token -> session string (the token is secret, the number is not)
const ROOT = path.resolve('./pair_sessions');
const GIVE_UP_MS = 4 * 60 * 1000; // stop waiting for an abandoned pairing

function removeFile(p) {
    try { fs.rmSync(p, { recursive: true, force: true }); } catch (e) { console.error('Error removing file:', e.message); }
}

router.get('/', async (req, res) => {
    const digits = String(req.query.number || '').replace(/[^0-9]/g, '');
    const phone = pn('+' + digits);
    if (!digits || !phone.isValid()) {
        return res.status(400).send({ code: 'Invalid phone number. Please enter your full international number (e.g., 15551234567 for US, 447911123456 for UK) without + or spaces.' });
    }
    const num = phone.getNumber('e164').replace('+', '');
    const token = crypto.randomBytes(16).toString('hex');
    const dirs = path.join(ROOT, num); // digits only, so it can never leave ROOT
    removeFile(dirs);

    let done = false;          // session delivered (or abandoned): never restart again
    let codeRequested = false;
    let current = null;

    const finish = () => {
        done = true;
        try { current?.end(undefined); } catch { /* already closed */ }
        removeFile(dirs);
    };
    const giveUp = setTimeout(() => {
        if (!done) {
            finish();
            if (!res.headersSent) res.status(408).send({ code: 'Timed out. Please try again.' });
        }
    }, GIVE_UP_MS);

    async function start() {
        fs.mkdirSync(dirs, { recursive: true });
        const { state, saveCreds } = await useMultiFileAuthState(dirs);
        const { version } = await fetchLatestBaileysVersion();
        const quiet = pino({ level: 'fatal' });
        const sock = makeWASocket({
            version,
            auth: { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, quiet) },
            printQRInTerminal: false,
            logger: quiet,
            browser: Browsers.windows('Chrome'),
            markOnlineOnConnect: false,
            generateHighQualityLinkPreview: false,
            defaultQueryTimeoutMs: 60000,
            connectTimeoutMs: 60000,
            keepAliveIntervalMs: 30000,
        });
        current = sock;
        sock.ev.on('creds.update', saveCreds);

        sock.ev.on('connection.update', async (update) => {
            const { connection, lastDisconnect, qr } = update;

            // not linked yet -> ask for the pairing code (once)
            if (qr && !codeRequested && !state.creds.me) {
                codeRequested = true;
                try {
                    let code = await sock.requestPairingCode(num);
                    code = code?.match(/.{1,4}/g)?.join('-') || code;
                    if (!res.headersSent) res.send({ code, token });
                } catch (error) {
                    console.error('Error requesting pairing code:', error?.message || error);
                    if (!res.headersSent) res.status(503).send({ code: 'Failed to get pairing code. Please check your phone number and try again.' });
                    finish();
                }
            }

            if (connection === 'open' && !done && state.creds.me) {
                done = true;
                clearTimeout(giveUp);
                console.log('✅ Linked:', num);
                // 1) make the session available on the web page first, so it is never lost
                const session = encodeSession(state.creds);
                pendingSessions.set(token, session);
                setTimeout(() => pendingSessions.delete(token), 10 * 60 * 1000);
                // 2) then send it to the user's own WhatsApp
                await delay(2000); // let the final creds finish saving
                const note = '✅ JJJ DEV session ready.\n\n⚠️ DO NOT SHARE THIS SESSION. Anyone who has it controls your WhatsApp.\n\n- JJJ DEV -';
                const sent = await deliverSession(sock, state.creds, num, note);
                console.log(`📄 Delivered ${sent}/3 messages to ${num}`);
                await delay(1500);
                finish();
            }

            if (connection === 'close' && !done) {
                const status = lastDisconnect?.error?.output?.statusCode;
                if (status === DisconnectReason.loggedOut) {
                    console.log('❌ Logged out. Need a new pair code.');
                    finish();
                } else {
                    // WhatsApp always restarts the connection right after pairing (status 515): reconnect with the saved login
                    console.log('🔁 Connection closed — reconnecting...');
                    start().catch((e) => { console.error('restart failed:', e?.message || e); finish(); });
                }
            }
        });
    }

    try {
        await start();
    } catch (err) {
        console.error('Error initializing session:', err);
        clearTimeout(giveUp);
        finish();
        if (!res.headersSent) res.status(503).send({ code: 'Service Unavailable' });
    }
});

// The page polls this with the secret token it received together with the code.
router.get('/session-status', (req, res) => {
    const token = String(req.query.token || '');
    if (token && pendingSessions.has(token)) {
        const session = pendingSessions.get(token);
        pendingSessions.delete(token);
        return res.send({ ready: true, session });
    }
    res.send({ ready: false });
});

export default router;
