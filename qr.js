import express from 'express';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import pino from 'pino';
import { makeWASocket, useMultiFileAuthState, delay, makeCacheableSignalKeyStore, Browsers, fetchLatestBaileysVersion, DisconnectReason } from '@whiskeysockets/baileys';
import QRCode from 'qrcode';
import { encodeSession } from './sessionCodec.js';
import { deliverSession } from './deliver.js';

const router = express.Router();
const pendingQrSessions = new Map(); // sessionId (random, secret) -> session string
const ROOT = path.resolve('./qr_sessions');
const GIVE_UP_MS = 4 * 60 * 1000;

function removeFile(p) {
    try { fs.rmSync(p, { recursive: true, force: true }); } catch (e) { console.error('Error removing file:', e.message); }
}

router.get('/', async (req, res) => {
    const sessionId = crypto.randomBytes(16).toString('hex');
    const dirs = path.join(ROOT, sessionId);

    let done = false;
    let responseSent = false;
    let current = null;

    const finish = () => {
        done = true;
        try { current?.end(undefined); } catch { /* already closed */ }
        removeFile(dirs);
    };
    const giveUp = setTimeout(() => {
        if (!done) {
            finish();
            if (!responseSent) { responseSent = true; res.status(408).send({ code: 'QR generation timeout' }); }
        }
    }, GIVE_UP_MS);

    async function start() {
        fs.mkdirSync(dirs, { recursive: true });
        const { state, saveCreds } = await useMultiFileAuthState(dirs);
        const { version } = await fetchLatestBaileysVersion();
        const quiet = pino({ level: 'fatal' });
        const sock = makeWASocket({
            version,
            logger: quiet,
            browser: Browsers.windows('Chrome'),
            auth: { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, quiet) },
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

            if (qr && !responseSent && !state.creds.me) {
                responseSent = true;
                try {
                    const qrDataURL = await QRCode.toDataURL(qr, { errorCorrectionLevel: 'M', type: 'image/png', margin: 1 });
                    res.send({
                        qr: qrDataURL,
                        sessionId,
                        message: 'QR Code Generated! Scan it with your WhatsApp app.',
                        instructions: [
                            '1. Open WhatsApp on your phone',
                            '2. Go to Settings > Linked Devices',
                            '3. Tap "Link a Device"',
                            '4. Scan the QR code above'
                        ]
                    });
                } catch (e) {
                    console.error('Error generating QR code:', e);
                    res.status(500).send({ code: 'Failed to generate QR code' });
                    finish();
                }
            }

            if (connection === 'open' && !done && state.creds.me) {
                done = true;
                clearTimeout(giveUp);
                console.log('✅ Linked via QR');
                const session = encodeSession(state.creds);
                pendingQrSessions.set(sessionId, session);   // page can always show it
                setTimeout(() => pendingQrSessions.delete(sessionId), 10 * 60 * 1000);
                await delay(2000);
                const num = String(state.creds.me.id).split(':')[0].split('@')[0];
                const note = '✅ JJJ DEV session ready.\n\n⚠️ KEEP THIS SESSION PRIVATE. Anyone who has it controls your WhatsApp.\n\n- JJJ DEV -';
                const sent = await deliverSession(sock, state.creds, num, note);
                console.log(`📄 Delivered ${sent}/3 messages`);
                await delay(1500);
                finish();
            }

            if (connection === 'close' && !done) {
                const status = lastDisconnect?.error?.output?.statusCode;
                if (status === DisconnectReason.loggedOut) {
                    console.log('🔐 Logged out - need new QR code');
                    finish();
                } else {
                    // right after scanning, WhatsApp restarts the connection (515): reconnect with the saved login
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

router.get('/session-status', (req, res) => {
    const id = String(req.query.id || '');
    if (id && pendingQrSessions.has(id)) {
        const session = pendingQrSessions.get(id);
        pendingQrSessions.delete(id);
        return res.send({ ready: true, session });
    }
    res.send({ ready: false });
});

export default router;
