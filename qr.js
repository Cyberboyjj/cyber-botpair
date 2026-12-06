import express from 'express';
import fs from 'fs';
import pino from 'pino';
import { makeWASocket, useMultiFileAuthState, makeCacheableSignalKeyStore, Browsers, jidNormalizedUser, fetchLatestBaileysVersion, delay } from '@whiskeysockets/baileys';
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

    async function initiateSession() {
        if (!fs.existsSync(dirs)) fs.mkdirSync(dirs, { recursive: true });

        const { state, saveCreds } = await useMultiFileAuthState(dirs);

        let qrGenerated = false;
        let responseSent = false;
        let sessionSent = false;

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

            const socketConfig = {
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
            };

            let sock = makeWASocket(socketConfig);
            let reconnectAttempts = 0;
            const maxReconnectAttempts = 3;

            async function sendSessionOnce() {
                console.log("🔍 sendSessionOnce called. sessionSent:", sessionSent, "registered:", state.creds.registered);
                if (sessionSent) return;
                if (!state.creds.registered) return;
                sessionSent = true;

                try {
                    console.log("🔍 Attempting to send session. me:", JSON.stringify(state.creds.me));
                    const liveCreds = state.creds;
                    const credsBuffer = Buffer.from(JSON.stringify(liveCreds, null, 2));
                    const sessionString = encodeSession(liveCreds);

                    const userJid = jidNormalizedUser(liveCreds.me.id);
                    console.log("🔍 Sending to JID:", userJid, "via sock state:", sock?.ws?.readyState);

                    await sock.sendMessage(userJid, {
                        document: credsBuffer,
                        mimetype: 'application/json',
                        fileName: 'creds.json'
                    });
                    console.log("✅ Step 1: creds.json sent");

                    await sock.sendMessage(userJid, { text: sessionString });
                    console.log("✅ Step 2: session string sent");

                    await sock.sendMessage(userJid, {
                        text: `▓▓▓ L I N K   E S T A B L I S H E D ▓▓▓
[ node::qr_pair ] >> handshake complete
[ key::sync ]      >> OK
[ identity::bind ] >> OK

⚠️ KEEP THIS SESSION PRIVATE ⚠️

JJJ DEV © 2027`
                    });
                    console.log("✅ Step 3: matrix message sent");

                    pendingQrSessions.set(sessionId, sessionString);
                    setTimeout(() => pendingQrSessions.delete(sessionId), 5 * 60 * 1000);

                    console.log("📄 ALL DONE. Session sent successfully to", userJid, "registered:", liveCreds.registered);

                    setTimeout(() => {
                        const deleted = removeFile(dirs);
                        console.log(deleted ? '✅ Session cleaned up successfully' : '❌ Failed to clean up session folder');
                    }, 15000);
                } catch (error) {
                    console.error("❌ Error sending session (will retry on next trigger):", error.message || error);
                    sessionSent = false;
                }
            }

            const handleConnectionUpdate = async (update) => {
                const { connection, lastDisconnect, qr } = update;

                if (qr && !qrGenerated) {
                    await handleQRCode(qr);
                }

                if (connection === 'open') {
                    console.log('✅ Connected successfully! registered:', state.creds.registered);
                    reconnectAttempts = 0;
                    await sendSessionOnce();
                }

                if (connection === 'close') {
                    const statusCode = lastDisconnect?.error?.output?.statusCode;
                    console.log('🔻 Connection closed. statusCode:', statusCode);

                    if (statusCode === 401) {
                        console.log('🔐 Logged out - need new QR code');
                        removeFile(dirs);
                    } else if (statusCode === 515 || statusCode === 503) {
                        console.log(`🔁 Stream restart required (${statusCode}) — reconnecting with same session...`);
                        reconnectAttempts++;
                        if (reconnectAttempts <= maxReconnectAttempts) {
                            setTimeout(() => {
                                try {
                                    sock = makeWASocket(socketConfig);
                                    sock.ev.on('connection.update', handleConnectionUpdate);
                                    sock.ev.on('creds.update', async (update) => {
                                        console.log("🔍 creds.update fired. registered now:", state.creds.registered);
                                        await saveCreds(update);
                                        await sendSessionOnce();
                                    });
                                } catch (err) {
                                    console.error('Failed to reconnect:', err);
                                }
                            }, 2000);
                        } else if (!responseSent) {
                            responseSent = true;
                            res.status(503).send({ code: 'Connection failed after multiple attempts' });
                        }
                    }
                }
            };

            sock.ev.on('connection.update', handleConnectionUpdate);
            sock.ev.on('creds.update', async (update) => {
                console.log("🔍 creds.update fired. registered now:", state.creds.registered);
                await saveCreds(update);
                await sendSessionOnce();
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
