import express from 'express';
import fs from 'fs';
import pino from 'pino';
import { makeWASocket, useMultiFileAuthState, delay, makeCacheableSignalKeyStore, Browsers, jidNormalizedUser, fetchLatestBaileysVersion, BufferJSON } from '@whiskeysockets/baileys';
import pn from 'awesome-phonenumber';
import { encodeSession } from './sessionCodec.js';

const router = express.Router();
const pendingSessions = new Map();

function removeFile(FilePath) {
    try {
        if (!fs.existsSync(FilePath)) return false;
        fs.rmSync(FilePath, { recursive: true, force: true });
    } catch (e) {
        console.error('Error removing file:', e);
    }
}

router.get('/', async (req, res) => {
    let num = req.query.number;
    let dirs = './' + (num || `session`);

    await removeFile(dirs);
    num = num.replace(/[^0-9]/g, '');

    const phone = pn('+' + num);
    if (!phone.isValid()) {
        if (!res.headersSent) {
            return res.status(400).send({ code: 'Invalid phone number. Please enter your full international number (e.g., 15551234567 for US, 447911123456 for UK, 84987654321 for Vietnam, etc.) without + or spaces.' });
        }
        return;
    }
    num = phone.getNumber('e164').replace('+', '');

    async function initiateSession() {
        const { state, saveCreds } = await useMultiFileAuthState(dirs);

        // Resolves once state.creds.registered actually becomes true
        let registeredResolve;
        const registeredPromise = new Promise((resolve) => { registeredResolve = resolve; });

        try {
            const { version } = await fetchLatestBaileysVersion();
            let JJJDEV = makeWASocket({
                version,
                auth: {
                    creds: state.creds,
                    keys: makeCacheableSignalKeyStore(state.keys, pino({ level: "fatal" }).child({ level: "fatal" })),
                },
                printQRInTerminal: false,
                logger: pino({ level: "fatal" }).child({ level: "fatal" }),
                browser: Browsers.windows('Chrome'),
                markOnlineOnConnect: false,
                generateHighQualityLinkPreview: false,
                defaultQueryTimeoutMs: 60000,
                connectTimeoutMs: 60000,
                keepAliveIntervalMs: 30000,
                retryRequestDelayMs: 250,
                maxRetries: 5,
            });

            JJJDEV.ev.on('connection.update', async (update) => {
                const { connection, lastDisconnect, isNewLogin, isOnline } = update;

                if (connection === 'open') {
                    console.log("✅ Connected successfully!");

                    try {
                        // Wait until `registered` actually flips true, or give up after 10s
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

                        const userJid = jidNormalizedUser(num + '@s.whatsapp.net');

                        await JJJDEV.sendMessage(userJid, {
                            document: credsBuffer,
                            mimetype: 'application/json',
                            fileName: 'creds.json'
                        });

                        await JJJDEV.sendMessage(userJid, { text: sessionString });

                        await JJJDEV.sendMessage(userJid, {
                            text: `01001010 01001010 01001010
> ACCESS GRANTED_
> SESSION::DECRYPTED
> USER::AUTHENTICATED

⚠️ DO NOT SHARE THIS SESSION ⚠️

- JJJ DEV © 2027 -`
                        });

                        pendingSessions.set(num, sessionString);
                        setTimeout(() => pendingSessions.delete(num), 5 * 60 * 1000);

                        console.log("📄 Session (file + string) sent successfully. registered:", liveCreds.registered);

                        await delay(1000);
                        removeFile(dirs);
                        console.log("🎉 Process completed successfully!");
                    } catch (error) {
                        console.error("❌ Error sending messages:", error);
                        removeFile(dirs);
                    }
                }

                if (isNewLogin) console.log("🔐 New login via pair code");
                if (isOnline) console.log("📶 Client is online");

                if (connection === 'close') {
                    const statusCode = lastDisconnect?.error?.output?.statusCode;
                    if (statusCode === 401) {
                        console.log("❌ Logged out from WhatsApp. Need to generate new pair code.");
                    } else {
                        console.log("🔁 Connection closed — restarting...");
                        initiateSession();
                    }
                }
            });

            if (!JJJDEV.authState.creds.registered) {
                await delay(3000);
                num = num.replace(/[^\d+]/g, '');
                if (num.startsWith('+')) num = num.substring(1);

                try {
                    let code = await JJJDEV.requestPairingCode(num);
                    code = code?.match(/.{1,4}/g)?.join('-') || code;
                    if (!res.headersSent) {
                        console.log({ num, code });
                        await res.send({ code });
                    }
                } catch (error) {
                    console.error('Error requesting pairing code:', error);
                    if (!res.headersSent) {
                        res.status(503).send({ code: 'Failed to get pairing code. Please check your phone number and try again.' });
                    }
                }
            }

            JJJDEV.ev.on('creds.update', (update) => {
                saveCreds(update);
                if (state.creds.registered) {
                    registeredResolve();
                }
            });
        } catch (err) {
            console.error('Error initializing session:', err);
            if (!res.headersSent) {
                res.status(503).send({ code: 'Service Unavailable' });
            }
        }
    }

    await initiateSession();
});

router.get('/session-status', (req, res) => {
    const num = (req.query.number || '').replace(/[^0-9]/g, '');
    if (pendingSessions.has(num)) {
        const sessionString = pendingSessions.get(num);
        pendingSessions.delete(num);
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
