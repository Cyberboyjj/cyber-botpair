import zlib from 'zlib';
import { BufferJSON } from '@whiskeysockets/baileys';

const PREFIX = 'JJJDEV!';

// Turns your creds into a short text string starting with JJJDEV!
export function encodeSession(creds) {
  const json = JSON.stringify(creds, BufferJSON.replacer);
  const compressed = zlib.gzipSync(json);
  return PREFIX + compressed.toString('base64');
}

// Turns that string back into creds
export function decodeSession(sessionString) {
  if (!sessionString.startsWith(PREFIX)) {
    throw new Error('Invalid session string: missing prefix');
  }
  const base64 = sessionString.slice(PREFIX.length);
  const compressed = Buffer.from(base64, 'base64');
  const json = zlib.gunzipSync(compressed).toString('utf8');
  return JSON.parse(json, BufferJSON.reviver);
}
