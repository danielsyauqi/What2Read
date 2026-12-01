import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, test } from 'node:test';
import { Store } from '../src/store.js';

const directories = [];
afterEach(() => {
  for (const directory of directories.splice(0)) fs.rmSync(directory, { recursive: true, force: true });
});

function fixture() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'what2read-test-'));
  directories.push(directory);
  const store = new Store(directory);
  store.discover([
    { id: 'uat@g.us', subject: 'Client UAT' },
    { id: 'private@s.whatsapp.net', name: 'Private' },
  ]);
  return store;
}

function message(id, chatId, text, timestamp = 1_000) {
  return {
    key: { id, remoteJid: chatId, participant: 'person@s.whatsapp.net' },
    pushName: 'Client',
    messageTimestamp: timestamp,
    message: { conversation: text },
  };
}

test('only selected chats are captured, readable and searchable', () => {
  const store = fixture();
  store.select(['uat@g.us']);
  assert.equal(store.capture(message('a', 'uat@g.us', 'Bill item is wrong')), true);
  assert.equal(store.capture(message('b', 'private@s.whatsapp.net', 'private issue')), false);
  assert.equal(store.capture(message('a', 'uat@g.us', 'Bill item is wrong')), false);
  assert.equal(store.read('uat@g.us').length, 1);
  assert.equal(store.search('bill').length, 1);
  assert.equal(store.search('private').length, 0);
  assert.throws(() => store.read('private@s.whatsapp.net'), /not selected/);
  assert.equal(fs.statSync(path.join(store.directory, 'messages.ndjson')).mode & 0o777, 0o600);
});

test('deselecting a chat blocks its existing archive and persistence works', () => {
  const store = fixture();
  store.select(['uat@g.us']);
  store.capture(message('a', 'uat@g.us', 'MOT change'));
  const second = new Store(store.directory);
  assert.equal(second.search('MOT').length, 1);
  store.select([]);
  assert.deepEqual(second.selectedChats(), []);
  assert.equal(second.search('MOT').length, 0);
  assert.throws(() => second.read('uat@g.us'), /not selected/);
  assert.equal(second.capture(message('b', 'uat@g.us', 'New issue')), false);
});

test('a second process sees new messages, pagination and media captions', () => {
  const store = fixture();
  store.select(['uat@g.us']);
  const second = new Store(store.directory);
  assert.deepEqual(second.read('uat@g.us'), []);
  store.capture(message('a', 'uat@g.us', 'Older', 100));
  store.capture({
    key: { id: 'b', remoteJid: 'uat@g.us' },
    messageTimestamp: 200,
    message: { imageMessage: { caption: 'Screenshot of bill' } },
  });
  assert.equal(second.read('uat@g.us').length, 2);
  assert.deepEqual(second.read('uat@g.us', { before: 200 }).map(row => row.text), ['Older']);
  assert.equal(second.search('screenshot')[0].kind, 'image');
});

test('unknown chat cannot be selected', () => {
  const store = fixture();
  assert.throws(() => store.select(['unknown@g.us']), /Unknown chat/);
});

test('legacy selections stay focused and survive switching modes', () => {
  const store = fixture();
  fs.writeFileSync(store.allowFile, JSON.stringify(['uat@g.us']));
  assert.equal(store.selection().mode, 'focused');
  assert.deepEqual([...store.allowed()], ['uat@g.us']);
  store.setMode('all');
  const second = new Store(store.directory);
  assert.equal(second.selection().mode, 'all');
  assert.equal(second.selectedChats().length, 2);
  store.setMode('focused');
  assert.deepEqual([...second.allowed()], ['uat@g.us']);
});

test('all mode captures existing and future chats, including history-only chats', () => {
  const store = fixture();
  const listener = new Store(store.directory);
  store.setMode('all');
  for (const id of ['uat@g.us', 'private@s.whatsapp.net', 'new@lid', 'new-group@g.us']) {
    assert.equal(listener.capture(message(id, id, 'bank account')), true);
    assert.equal(store.read(id).length, 1);
  }
  assert.equal(store.search('BANK').length, 4);
  assert.equal(store.search('bank', { chatId: 'new@lid' }).length, 1);
  assert.equal(store.selectedChats().length, 4);
  store.discover([{ id: 'later@s.whatsapp.net', name: 'Later' }]);
  assert.equal(listener.allowed().has('later@s.whatsapp.net'), true);
  assert.equal(fs.statSync(store.allowFile).mode & 0o777, 0o600);
});

test('switching back to focused immediately restricts capture and archived results', () => {
  const store = fixture();
  store.select(['uat@g.us']);
  const second = new Store(store.directory);
  store.setMode('all');
  second.capture(message('a', 'uat@g.us', 'bank group'));
  second.capture(message('b', 'private@s.whatsapp.net', 'bank private'));
  store.setMode('focused');
  assert.deepEqual(second.search('bank').map(row => row.chatId), ['uat@g.us']);
  assert.throws(() => second.read('private@s.whatsapp.net'), /not selected/);
  assert.throws(() => second.search('bank', { chatId: 'private@s.whatsapp.net' }), /not selected/);
  assert.equal(second.capture(message('c', 'private@s.whatsapp.net', 'bank new')), false);
  store.select([]);
  assert.deepEqual(second.search('bank'), []);
  // Changing mode doesn't erase the archive or invent missed history.
  store.setMode('all');
  assert.equal(second.search('bank').length, 2);
});

test('all mode excludes status, broadcasts, newsletters and invalid IDs', () => {
  const store = fixture();
  store.setMode('all');
  for (const id of ['status@broadcast', 'list@broadcast', 'channel@newsletter', 'invalid', '@lid']) {
    store.discover([{ id }]);
    assert.equal(store.capture(message('a', id, 'bank')), false);
    assert.throws(() => store.read(id), /not selected/);
    assert.equal(store.allowed().has(id), false);
  }
  assert.deepEqual(store.search('bank'), []);
});

test('unconfigured and malformed settings never enable all chats', () => {
  const store = fixture();
  assert.equal(store.configured(), false);
  assert.equal(store.selection().mode, 'focused');
  assert.equal(store.capture(message('a', 'uat@g.us', 'bank')), false);
  assert.throws(() => store.setMode('everything'), /Mode must be/);
  assert.equal(store.configured(), false);
  for (const value of [null, {}, { mode: 'all' }, { mode: 'all', chatIds: [123] }, { mode: 'unknown', chatIds: [] }]) {
    fs.writeFileSync(store.allowFile, JSON.stringify(value));
    assert.throws(() => store.capture(message('a', 'uat@g.us', 'bank')), /Invalid allowed.json/);
  }
});

test('saving every chat keeps unshared chats on disk but out of shared reads and searches', () => {
  const store = fixture();
  store.select(['uat@g.us']);
  store.setSaveAll(true);
  const listener = new Store(store.directory);
  assert.equal(listener.capture(message('a', 'uat@g.us', 'bank login shared')), true);
  assert.equal(listener.capture(message('b', 'private@s.whatsapp.net', 'bank login private')), true);
  // Codex (MCP) and the CLI's default see only the shared chat.
  assert.deepEqual(store.search('bank').map(row => row.chatId), ['uat@g.us']);
  assert.throws(() => store.read('private@s.whatsapp.net'), /not selected/);
  assert.deepEqual(store.selectedChats().map(chat => chat.id), ['uat@g.us']);
  // The local CLI's --all reaches every saved chat.
  assert.equal(store.search('bank', { everything: true }).length, 2);
  assert.equal(store.read('private@s.whatsapp.net', { everything: true }).length, 1);
  assert.deepEqual(store.savedCounts(), { 'uat@g.us': 1, 'private@s.whatsapp.net': 1 });
  // Changing the shared chats keeps the save setting.
  store.select([]);
  assert.equal(store.selection().saveAll, true);
  store.setSaveAll(false);
  assert.equal(listener.capture(message('c', 'private@s.whatsapp.net', 'not saved now')), false);
  assert.throws(() => store.setSaveAll('yes'), /Save setting/);
  fs.writeFileSync(store.allowFile, JSON.stringify({ mode: 'focused', chatIds: [], saveAll: 'yes' }));
  assert.throws(() => store.selection(), /Invalid allowed.json/);
});

test('history requests pass from the CLI to the listener, counted back from the oldest saved message', () => {
  const store = fixture();
  store.select(['uat@g.us']);
  store.capture(message('newer', 'uat@g.us', 'Newer', 300));
  store.capture({ ...message('older', 'uat@g.us', 'Older', 100), key: { id: 'older', remoteJid: 'uat@g.us', fromMe: true } });
  const oldest = store.oldestMessage('uat@g.us');
  assert.equal(oldest.id, 'older');
  assert.equal(oldest.fromMe, true);
  assert.equal(store.oldestMessage('private@s.whatsapp.net'), null);
  store.requestHistory('uat@g.us', 50);
  fs.writeFileSync(path.join(store.requestDirectory, 'broken.json'), '{"chatId": "not a chat", "count": 5}');
  const listener = new Store(store.directory);
  assert.deepEqual(listener.takeHistoryRequests(), [{ chatId: 'uat@g.us', count: 50 }]);
  assert.deepEqual(listener.takeHistoryRequests(), []);
  assert.equal(store.listenerRunning(), false);
  store.markListener(process.pid);
  assert.equal(listener.listenerRunning(), true);
  // Another listener's record is left alone; only the owner clears it.
  store.clearListener(process.pid + 1);
  assert.equal(listener.listenerRunning(), true);
  store.clearListener();
  assert.equal(listener.listenerRunning(), false);
  // A process that exists but may not be signalled (EPERM) still counts as running.
  store.markListener(1);
  assert.equal(listener.listenerRunning(), true);
  store.clearListener(1);
});
