import { BufferJSON, jidNormalizedUser } from '@whiskeysockets/baileys';
import { encodeSession } from './sessionCodec.js';

/**
 * Send the creds file + SESSION_ID text to the account that just linked.
 * Every message is tried on its own, and a failure never stops the others
 * (the web page also shows the session, so nothing is lost if WhatsApp delivery fails).
 */
export async function deliverSession(sock, creds, num, note) {
    const own = jidNormalizedUser(creds.me.id);
    const targets = [...new Set([own, `${num}@s.whatsapp.net`])];
    const messages = [
        { document: Buffer.from(JSON.stringify(creds, BufferJSON.replacer, 2)), mimetype: 'application/json', fileName: 'creds.json' },
        { text: encodeSession(creds) },
        { text: note },
    ];
    let sent = 0;
    for (const message of messages) {
        for (const jid of targets) {
            try {
                await sock.sendMessage(jid, message);
                sent++;
                break; // delivered, skip the fallback address
            } catch (e) {
                console.error(`send to ${jid} failed:`, e?.message || e);
            }
        }
    }
    return sent;
}
