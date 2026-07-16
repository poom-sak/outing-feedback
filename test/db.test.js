import test from 'node:test';
import assert from 'node:assert/strict';
import { createDb, hashPin, verifyPin } from '../db.js';

test('seeds roster and lists people sorted by name', () => {
  const db = createDb(':memory:', ['Bee', 'Ann']);
  assert.deepEqual(db.getPeople().map((p) => p.name), ['Ann', 'Bee']);
  db.close();
});

test('seeding twice does not duplicate people', () => {
  const db = createDb(':memory:', ['Ann', 'Ann']);
  assert.equal(db.getPeople().length, 1);
  db.close();
});

test('pin hash verifies correct pin and rejects wrong pin', () => {
  const stored = hashPin('1234');
  assert.ok(verifyPin('1234', stored));
  assert.ok(!verifyPin('9999', stored));
});

test('setCredentials stores pin hash and key material; getPeople reports readiness', () => {
  const db = createDb(':memory:', ['Ann', 'Bee']);
  const ann = db.getPersonByName('Ann');
  assert.equal(ann.pin_hash, null);
  assert.ok(!db.getPeople().find((p) => p.name === 'Ann').ready);
  db.setCredentials(ann.id, {
    pinHash: hashPin('4321'),
    pubKey: 'PUB',
    encPrivKey: 'WRAPPED',
    keySalt: 'SALT',
  });
  const stored = db.getPersonByName('Ann');
  assert.ok(verifyPin('4321', stored.pin_hash));
  assert.equal(stored.pub_key, 'PUB');
  assert.equal(stored.enc_priv_key, 'WRAPPED');
  assert.equal(stored.key_salt, 'SALT');
  assert.equal(db.getPublicKey(ann.id), 'PUB');
  assert.equal(db.getPublicKey(db.getPersonByName('Bee').id), null);
  assert.ok(db.getPeople().find((p) => p.name === 'Ann').ready);
  db.close();
});

test('inbox returns body and date only, newest first', () => {
  const db = createDb(':memory:', ['Ann', 'Bee']);
  const ann = db.getPersonByName('Ann');
  db.insertMessage(ann.id, 'first');
  db.insertMessage(ann.id, 'second');
  const inbox = db.getInbox(ann.id);
  assert.equal(inbox.length, 2);
  assert.equal(inbox[0].body, 'second');
  assert.deepEqual(Object.keys(inbox[0]).sort(), ['body', 'date']);
  assert.match(inbox[0].date, /^\d{4}-\d{2}-\d{2}$/);
  db.close();
});

test('inbox is scoped to the recipient', () => {
  const db = createDb(':memory:', ['Ann', 'Bee']);
  const ann = db.getPersonByName('Ann');
  const bee = db.getPersonByName('Bee');
  db.insertMessage(ann.id, 'for ann');
  assert.equal(db.getInbox(bee.id).length, 0);
  db.close();
});

test('messages table has no sender-related columns (structural anonymity)', () => {
  const db = createDb(':memory:', ['Ann']);
  assert.deepEqual(db.columns('messages').sort(), ['body', 'created_at', 'id', 'mbti', 'recipient_id']);
  db.close();
});

test('getMbtiCounts aggregates by type, ignores nulls, orders by count', () => {
  const db = createDb(':memory:', ['Ann']);
  const ann = db.getPersonByName('Ann');
  db.insertMessage(ann.id, 'a', 'INTJ');
  db.insertMessage(ann.id, 'b', 'INTJ');
  db.insertMessage(ann.id, 'c', 'ENFP');
  db.insertMessage(ann.id, 'd'); // mbti defaults to null
  assert.deepEqual(db.getMbtiCounts(ann.id), [
    { mbti: 'INTJ', count: 2 },
    { mbti: 'ENFP', count: 1 },
  ]);
  db.close();
});

test('getMbtiCounts is scoped to the recipient', () => {
  const db = createDb(':memory:', ['Ann', 'Bee']);
  const ann = db.getPersonByName('Ann');
  const bee = db.getPersonByName('Bee');
  db.insertMessage(ann.id, 'a', 'INTJ');
  assert.deepEqual(db.getMbtiCounts(bee.id), []);
  db.close();
});
