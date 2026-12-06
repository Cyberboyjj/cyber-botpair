import express from 'express';
import fs from 'fs';
import pino from 'pino';
import { makeWASocket, useMultiFileAuthState, delay, makeCacheableSignalKeyStore, Browsers, jidNormalizedUser, fetchLatestBaileysVersion, BufferJSON } from '@whiskeysockets/baileys';
import QRCode from 'qrcode';
import { encodeSession } from './sessionCodec.js';

const router = express.Router();
const pendingQrSessions = new Map();

function removeFile(FilePath) {
    try {
        if (!fs.existsSync(FilePath)) return false;
        fs.rmSync(FilePath, { recursive: true, force: true });
        return true;
    } catch (e) {
        console.error('Error removing file:', e);
        return false;
    }
}

router.get('/', async (req, res) => {
    const sessionId = Date.now().toString() + Math.random().toString(36).substr(2, 9);
    const dirs = `./qr_sessions/session_${sessionId}`;

    if (!fs.existsSync('./qr_sessions')) {
        fs.mkdirSync('./qr_sessions', { recursive: true });
    }

    let qrGenerated = false;
    let responseSent = false;

    async function initiateSession() {
        if (!fs.existsSync(dirs)) fs.mkdirSync(dirs, { recursive: true });

        const { state, saveCreds } = await useMultiFileAuthState(dirs);

        // Resolves once state.creds.registered actually becomes true — same pattern as pair.js
        let registeredResolve;
        const registeredPromise = new Promise((resolve) => { registeredResolve = resolve; });

        try {
            const { version } = await fetchLatestBaileysVersion();

            const handleQRCode = async (qr) => {
                if (qrGenerated || responseSent) return;
                qrGenerated = true;

                try {
                    const qrDataURL = await QRCode.toDataURL(qr, {
                        errorCorrectionLevel: 'M',
                        type: 'image/png',
                        quality: 0.92,
                        margin: 1,
                        color: { dark: '#000000', light: '#FFFFFF' }
                    });

                    if (!responseSent) {
                        responseSent = true;
                        await res.send({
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
                    }
                } catch (qrError) {
                    console.error('Error generating QR code:', qrError);
                    if (!responseSent) {
                        responseSent = true;
                        res.status(500).send({ code: 'Failed to generate QR code' });
                    }
                }
            };

            let sock = makeWASocket({
                version,
                logger: pino({ level: 'silent' }),
                browser: Browsers.windows('Chrome'),
                auth: {
                    creds: state.creds,
                    keys: makeCacheableSignalKeyStore(state.keys, pino({ level: "fatal" }).child({ level: "fatal" })),
                },
                markOnlineOnConnect: false,
                generateHighQualityLinkPreview: false,
                defaultQueryTimeoutMs: 60000,
                connectTimeoutMs: 60000,
                keepAliveIntervalMs: 30000,
                retryRequestDelayMs: 250,
                maxRetries: 5,
            });

            sock.ev.on('connection.update', async (update) => {
                const { connection, lastDisconnect, qr } = update;

                if (qr && !qrGenerated) {
                    await handleQRCode(qr);
                }

                if (connection === 'open') {
                    console.log('✅ Connected successfully!');

                    try {
                        if (!state.creds.registered) {
                            console.log("⏳ Waiting for registration to finalize...");
                            await Promise.race([registeredPromise, delay(10000)]);
                        }

                        if (!state.creds.registered) {
                            console.log("⚠️ Still not registered after waiting — sending anyway, but this session may not work.");
                        }

                        const liveCreds = state.creds;
                        const credsBuffer = Buffer.from(JSON.stringify(liveCreds, BufferJSON.replacer, 2));
                        const sessionString = encodeSession(liveCreds);

                        const userJid = jidNormalizedUser(liveCreds.me.id);

                        await sock.sendMessage(userJid, {
                            document: credsBuffer,
                            mimetype: 'application/json',
                            fileName: 'creds.json'
                        });

                        await sock.sendMessage(userJid, { text: sessionString });

                        await sock.sendMessage(userJid, {
                            text: `▓▓▓ L I N K   E S T A B L I S H E D ▓▓▓
[ node::qr_pair ] >> handshake complete
[ key::sync ]      >> OK
[ identity::bind ] >> OK

⚠️ KEEP THIS SESSION PRIVATE ⚠️

JJJ DEV © 2027`
                        });

                        pendingQrSessions.set(sessionId, sessionString);
                        setTimeout(() => pendingQrSessions.delete(sessionId), 5 * 60 * 1000);

                        console.log("📄 Session (file + string) sent successfully. registered:", liveCreds.registered);

                        await delay(1000);
                        removeFile(dirs);
                        console.log("🎉 Process completed successfully!");
                    } catch (error) {
                        console.error("❌ Error sending messages:", error);
                        removeFile(dirs);
                    }
                }

                if (connection === 'close') {
                    const statusCode = lastDisconnect?.error?.output?.statusCode;
                    if (statusCode === 401) {
                        console.log('🔐 Logged out - need new QR code');
                        removeFile(dirs);
                    } else {
                        console.log('🔁 Connection closed — restarting...');
                        initiateSession();
                    }
                }
            });

            sock.ev.on('creds.update', (update) => {
                saveCreds(update);
                if (state.creds.registered) {
                    registeredResolve();
                }
            });

            setTimeout(() => {
                if (!responseSent) {
                    responseSent = true;
                    res.status(408).send({ code: 'QR generation timeout' });
                    removeFile(dirs);
                }
            }, 30000);

        } catch (err) {
            console.error('Error initializing session:', err);
            if (!res.headersSent) {
                res.status(503).send({ code: 'Service Unavailable' });
            }
            removeFile(dirs);
        }
    }

    await initiateSession();
});

router.get('/session-status', (req, res) => {
    const id = req.query.id;
    if (pendingQrSessions.has(id)) {
        const sessionString = pendingQrSessions.get(id);
        pendingQrSessions.delete(id);
        return res.send({ ready: true, session: sessionString });
    }
    res.send({ ready: false });
});

process.on('uncaughtException', (err) => {
    let e = String(err);
    if (e.includes("conflict")) return;
    if (e.includes("not-authorized")) return;
    if (e.includes("Socket connection timeout")) return;
    if (e.includes("rate-overlimit")) return;
    if (e.includes("Connection Closed")) return;
    if (e.includes("Timed Out")) return;
    if (e.includes("Value not found")) return;
    if (e.includes("Stream Errored")) return;
    if (e.includes("Stream Errored (restart required)")) return;
    if (e.includes("statusCode: 515")) return;
    if (e.includes("statusCode: 503")) return;
    console.log('Caught exception: ', err);
});

export default router;
