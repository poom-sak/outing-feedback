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

test('setPin stores a hash that verifies', () => {
  const db = createDb(':memory:', ['Ann']);
  const ann = db.getPersonByName('Ann');
  assert.equal(ann.pin_hash, null);
  db.setPin(ann.id, '4321');
  assert.ok(verifyPin('4321', db.getPersonByName('Ann').pin_hash));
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
  assert.deepEqual(db.columns('messages').sort(), ['body', 'created_at', 'id', 'recipient_id']);
  db.close();
});
