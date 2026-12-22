// Sleeve codes: the code sleeve carries 24 binary digits (a 6-character hex id, 4 bits per
// character); the key sleeve carries a 4-character key. The message itself never leaves the
// database, so it can only be read on the website's decode page with both halves.
import { createHash, randomInt, timingSafeEqual } from 'node:crypto';

export const SLEEVE_COLLECTION = 'sleeveCodes';
export const CODE_HEX_LENGTH = 6;
export const CODE_BITS = CODE_HEX_LENGTH * 4;
export const KEY_LENGTH = 4;
// No 0/O, 1/I/L, 2/Z, 5/S, 8/B: easy to read back off embroidery.
export const KEY_ALPHABET = 'ACDEFGHJKMNPQRTUVWXY34679';
export const MESSAGE_MAX = 40;
export const MAX_FAILED_ATTEMPTS = 8;
export const LOCK_MS = 60 * 60 * 1000;

export class SleeveCodeError extends Error {
  constructor(message, status, code) { super(message); this.status = status; this.code = code; }
}
const noMatch = () => new SleeveCodeError('No match. Check the code and the key, then try again.', 404, 'NO_MATCH');

/** '1010 0111 …' or '101001111111…' → 'A7F3C2'. Throws if it is not exactly 24 binary digits. */
export function bitsToCode(input) {
  const bits = String(input ?? '').replace(/[\s\-_.]/g, '');
  if (!/^[01]+$/.test(bits)) throw new SleeveCodeError('The code can only contain 0 and 1.', 400, 'BAD_BITS');
  if (bits.length !== CODE_BITS) throw new SleeveCodeError(`The code must be ${CODE_BITS} digits. You typed ${bits.length}.`, 400, 'BAD_BITS');
  let code = '';
  for (let i = 0; i < bits.length; i += 4) code += parseInt(bits.slice(i, i + 4), 2).toString(16).toUpperCase();
  return code;
}

/** 'A7F3C2' → ['1010','0111','1111','0011','1100','0010'] — one 4-bit group per character. */
export function codeToBitGroups(code) {
  const hex = String(code ?? '').toUpperCase();
  if (!new RegExp(`^[0-9A-F]{${CODE_HEX_LENGTH}}$`).test(hex)) throw new SleeveCodeError('Invalid sleeve code.', 400, 'BAD_CODE');
  return [...hex].map(ch => parseInt(ch, 16).toString(2).padStart(4, '0'));
}

export function normalizeKey(input) {
  const key = String(input ?? '').toUpperCase().replace(/[\s\-]/g, '').replace(/^KEY/, '');
  if (key.length !== KEY_LENGTH || [...key].some(ch => !KEY_ALPHABET.includes(ch))) throw new SleeveCodeError(`The key is ${KEY_LENGTH} characters, as printed on the other sleeve.`, 400, 'BAD_KEY');
  return key;
}

/** Arabic or English (any letters), numbers, punctuation and symbols; 1–40 characters. */
export function normalizeMessage(input) {
  const message = String(input ?? '').replace(/\s+/g, ' ').trim();
  const length = [...message].length;
  if (!length) throw new SleeveCodeError('Write your message first.', 400, 'BAD_MESSAGE');
  if (length > MESSAGE_MAX) throw new SleeveCodeError(`Keep it to ${MESSAGE_MAX} characters.`, 400, 'BAD_MESSAGE');
  if (!/^[\p{L}\p{M}\p{N}\p{P}\p{S}\p{Zs}‌‍]+$/u.test(message)) throw new SleeveCodeError('Use letters, numbers and punctuation only.', 400, 'BAD_MESSAGE');
  return message;
}

export function hashKey(code, key, pepper = process.env.SLEEVE_CODE_PEPPER || '') {
  return createHash('sha256').update(`${code}:${key}:${pepper}`).digest('hex');
}

const randomCode = () => Array.from({ length: CODE_HEX_LENGTH }, () => '0123456789ABCDEF'[randomInt(16)]).join('');
const randomKey = () => Array.from({ length: KEY_LENGTH }, () => KEY_ALPHABET[randomInt(KEY_ALPHABET.length)]).join('');

/**
 * Issue a new sleeve code for a message. Returns what gets embroidered: the 24 bits and the key.
 * The key is only returned here (the database keeps a hash), so save it with the order.
 */
export async function createSleeveCode(db, { message, createdBy = null, orderId = null, now = new Date() }) {
  const text = normalizeMessage(message);
  for (let attempt = 0; attempt < 6; attempt++) {
    const code = randomCode();
    const key = randomKey();
    try {
      await db.collection(SLEEVE_COLLECTION).doc(code).create({ message: text, keyHash: hashKey(code, key), createdAt: now, createdBy, orderId, failedAttempts: 0, lockedUntil: null });
      return { code, key, bits: codeToBitGroups(code), message: text };
    } catch (error) {
      if (error?.code === 6 || /already exists/i.test(error?.message || '')) continue; // code taken, roll again
      throw error;
    }
  }
  throw new SleeveCodeError('Could not issue a code. Try again.', 503, 'CODE_SPACE');
}

/**
 * Pick a free code inside a Firestore transaction (reads only) and return the document to write
 * later in the same transaction. Used by checkout so the code is issued together with the order.
 */
export async function reserveSleeveCode(db, transaction, { message, createdBy = null, orderId = null, now = new Date() }) {
  const text = normalizeMessage(message);
  for (let attempt = 0; attempt < 6; attempt++) {
    const code = randomCode();
    const ref = db.collection(SLEEVE_COLLECTION).doc(code);
    const snap = await transaction.get(ref);
    if (snap.exists) continue;
    const key = randomKey();
    return { ref, code, key, bits: codeToBitGroups(code), message: text, data: { message: text, keyHash: hashKey(code, key), createdAt: now, createdBy, orderId, failedAttempts: 0, lockedUntil: null } };
  }
  throw new SleeveCodeError('Could not issue a code. Try again.', 503, 'CODE_SPACE');
}

/** Bits + key → message. Wrong keys count against the code; after 8 misses it locks for an hour. */
export async function decodeSleeve(db, { bits, key, now = new Date() }) {
  const code = bitsToCode(bits);
  const cleanKey = normalizeKey(key);
  const ref = db.collection(SLEEVE_COLLECTION).doc(code);
  return db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw noMatch();
    const data = snap.data();
    const lockedUntil = data.lockedUntil?.toDate ? data.lockedUntil.toDate() : data.lockedUntil ? new Date(data.lockedUntil) : null;
    if (lockedUntil && lockedUntil > now) throw new SleeveCodeError('Too many wrong keys for this code. Try again in an hour.', 429, 'LOCKED');
    const expected = Buffer.from(String(data.keyHash || ''), 'hex');
    const given = Buffer.from(hashKey(code, cleanKey), 'hex');
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
      const failed = (lockedUntil ? 0 : data.failedAttempts || 0) + 1;
      tx.update(ref, failed >= MAX_FAILED_ATTEMPTS ? { failedAttempts: 0, lockedUntil: new Date(now.getTime() + LOCK_MS) } : { failedAttempts: failed, lockedUntil: null });
      return { ok: false };
    }
    if (data.failedAttempts || data.lockedUntil) tx.update(ref, { failedAttempts: 0, lockedUntil: null });
    return { ok: true, message: data.message };
  }).then(result => { if (!result.ok) throw noMatch(); return { code, message: result.message }; });
}
