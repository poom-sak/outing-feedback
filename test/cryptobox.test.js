import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateKeyPair,
  newSalt,
  wrapPrivateKey,
  unwrapPrivateKey,
  encryptFor,
  decryptWith,
} from '../cryptobox.js';

test('encrypt/decrypt roundtrip with a fresh keypair', () => {
  const { publicKey, privateKey } = generateKeyPair();
  const blob = encryptFor(publicKey, 'ข้อความลับ secret message 👍');
  assert.notEqual(blob, 'ข้อความลับ secret message 👍');
  assert.ok(!blob.includes('secret message'));
  assert.equal(decryptWith(privateKey, blob), 'ข้อความลับ secret message 👍');
});

test('same plaintext encrypts to different blobs (ephemeral keys)', () => {
  const { publicKey } = generateKeyPair();
  assert.notEqual(encryptFor(publicKey, 'hello'), encryptFor(publicKey, 'hello'));
});

test('decrypting with the wrong private key fails', () => {
  const alice = generateKeyPair();
  const mallory = generateKeyPair();
  const blob = encryptFor(alice.publicKey, 'for alice only');
  assert.throws(() => decryptWith(mallory.privateKey, blob));
});

test('private key wrap/unwrap roundtrip with correct PIN', () => {
  const { privateKey } = generateKeyPair();
  const salt = newSalt();
  const wrapped = wrapPrivateKey(privateKey, '1234', salt);
  assert.ok(!wrapped.includes(privateKey));
  assert.equal(unwrapPrivateKey(wrapped, '1234', salt), privateKey);
});

test('unwrapping with the wrong PIN fails', () => {
  const { privateKey } = generateKeyPair();
  const salt = newSalt();
  const wrapped = wrapPrivateKey(privateKey, '1234', salt);
  assert.throws(() => unwrapPrivateKey(wrapped, '9999', salt));
});
