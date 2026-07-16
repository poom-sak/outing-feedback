import crypto from 'node:crypto';

// Per-recipient message encryption so the DB owner cannot read messages at rest.
// X25519 ECDH (ephemeral) + HKDF-SHA256 + AES-256-GCM; private keys are wrapped
// with a key derived from the person's PIN via scrypt.

const b64 = (buf) => Buffer.from(buf).toString('base64');
const unb64 = (s) => Buffer.from(s, 'base64');

function aesEncrypt(key, plaintext) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return { iv: b64(iv), tag: b64(cipher.getAuthTag()), ct: b64(ct) };
}

function aesDecrypt(key, { iv, tag, ct }) {
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, unb64(iv));
  decipher.setAuthTag(unb64(tag));
  return Buffer.concat([decipher.update(unb64(ct)), decipher.final()]).toString('utf8');
}

function sharedKey(privateKey, publicKey) {
  const shared = crypto.diffieHellman({ privateKey, publicKey });
  return Buffer.from(crypto.hkdfSync('sha256', shared, Buffer.alloc(0), 'anon-message-v1', 32));
}

export function generateKeyPair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('x25519');
  return {
    publicKey: b64(publicKey.export({ type: 'spki', format: 'der' })),
    privateKey: b64(privateKey.export({ type: 'pkcs8', format: 'der' })),
  };
}

export function newSalt() {
  return b64(crypto.randomBytes(16));
}

export function wrapPrivateKey(privateKeyB64, pin, saltB64) {
  const key = crypto.scryptSync(pin, unb64(saltB64), 32);
  return JSON.stringify(aesEncrypt(key, privateKeyB64));
}

export function unwrapPrivateKey(wrapped, pin, saltB64) {
  const key = crypto.scryptSync(pin, unb64(saltB64), 32);
  return aesDecrypt(key, JSON.parse(wrapped)); // wrong PIN -> auth tag mismatch throws
}

export function encryptFor(publicKeyB64, plaintext) {
  const recipientPub = crypto.createPublicKey({ key: unb64(publicKeyB64), format: 'der', type: 'spki' });
  const eph = crypto.generateKeyPairSync('x25519');
  const payload = aesEncrypt(sharedKey(eph.privateKey, recipientPub), plaintext);
  payload.epk = b64(eph.publicKey.export({ type: 'spki', format: 'der' }));
  return JSON.stringify(payload);
}

export function decryptWith(privateKeyB64, blob) {
  const { epk, ...payload } = JSON.parse(blob);
  const priv = crypto.createPrivateKey({ key: unb64(privateKeyB64), format: 'der', type: 'pkcs8' });
  const ephPub = crypto.createPublicKey({ key: unb64(epk), format: 'der', type: 'spki' });
  return aesDecrypt(sharedKey(priv, ephPub), payload);
}
