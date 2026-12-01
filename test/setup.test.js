import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough, Writable } from 'node:stream';
import { afterEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseSelection, setup } from '../src/setup.js';
import { Store } from '../src/store.js';

const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
const directories = [];
afterEach(() => {
  for (const directory of directories.splice(0)) fs.rmSync(directory, { recursive: true, force: true });
});

function fixture() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'what2read-setup-'));
  directories.push(directory);
  return new Store(directory);
}

async function answerSetup(store, answers) {
  const input = new PassThrough();
  let transcript = '';
  const output = new Writable({
    write(chunk, encoding, callback) {
      const text = chunk.toString();
      transcript += text;
      if (text.startsWith('Save every chat')) {
        // Enter keeps the current save setting unless the test answers it with "save:<answer>".
        const answer = answers[0]?.startsWith('save:') ? answers.shift().slice(5) : '';
        setImmediate(() => input.write(`${answer}\n`));
      } else if (text.startsWith('Mode [') || text.startsWith('Enter numbers')) {
        assert.ok(answers.length, 'Unexpected setup question');
        const answer = answers.shift();
        setImmediate(() => input.write(`${answer}\n`));
      }
      callback();
    },
  });
  try {
    await setup(store, { input, output });
    assert.equal(answers.length, 0);
    return transcript;
  } finally {
    input.destroy();
    output.destroy();
  }
}

function run(store, ...args) {
  return spawnSync(process.execPath, [cli, ...args], {
    env: { ...process.env, WHAT2READ_DATA_DIR: store.directory },
    encoding: 'utf8',
    timeout: 5_000,
  });
}

test('setup offers both modes and can enable all before any chat is discovered', async () => {
  const store = fixture();
  const transcript = await answerSetup(store, ['2']);
  assert.match(transcript, /1\. Focused chats/);
  assert.match(transcript, /2\. All chats/);
  assert.match(transcript, /earlier history may be missing/);
  assert.equal(new Store(store.directory).selection().mode, 'all');
});

test('first focused setup defaults to no capture until chats are selected', async () => {
  const store = fixture();
  const transcript = await answerSetup(store, ['']);
  assert.match(transcript, /No chats discovered yet/);
  assert.equal(store.configured(), true);
  assert.deepEqual(store.selection(), { mode: 'focused', chatIds: [], saveAll: false });
});

test('interactive focused selection, mode switching, defaults and clearing', async () => {
  const store = fixture();
  store.discover([{ id: 'one@g.us', name: 'One' }, { id: 'two@lid', name: 'Two' }]);
  await answerSetup(store, ['1', '1,2']);
  assert.equal(store.allowed().size, 2);
  await answerSetup(store, ['all']);
  await answerSetup(store, ['']);
  assert.equal(store.selection().mode, 'all');
  await answerSetup(store, ['focused', '']);
  assert.equal(store.allowed().size, 2);
  await answerSetup(store, ['', 'none']);
  assert.deepEqual(store.selection(), { mode: 'focused', chatIds: [], saveAll: false });
});

test('invalid interactive input leaves the previous scope intact', async () => {
  const store = fixture();
  store.discover([{ id: 'one@g.us' }]);
  store.select(['one@g.us']);
  const before = fs.readFileSync(store.allowFile, 'utf8');
  await assert.rejects(answerSetup(store, ['invalid']), /Invalid mode/);
  await assert.rejects(answerSetup(store, ['constructor']), /Invalid mode/);
  await assert.rejects(answerSetup(store, ['focused', '2']), /Invalid selection/);
  assert.equal(fs.readFileSync(store.allowFile, 'utf8'), before);
});

test('CLI supports explicit modes, reports scope, and preserves focused allow/deny behavior', () => {
  const store = fixture();
  store.discover([{ id: 'one@g.us' }, { id: 'two@lid' }]);
  assert.equal(run(store, 'allow', 'one@g.us').status, 0);
  assert.equal(run(store, 'setup', 'all').status, 0);
  assert.match(run(store, 'chats').stdout, /All chats:/);
  assert.match(run(store, 'deny', 'one@g.us').stderr, /setup focused/);
  assert.equal(run(store, 'allow', 'two@lid').status, 1);
  assert.equal(store.selection().mode, 'all');
  assert.equal(run(store, 'setup', 'focused').status, 0);
  assert.deepEqual([...store.allowed()], ['one@g.us']);
  assert.equal(run(store, 'allow', 'two@lid').status, 0);
  assert.equal(run(store, 'deny', 'one@g.us').status, 0);
  assert.deepEqual([...store.allowed()], ['two@lid']);
  assert.equal(run(store, 'setup', 'invalid').status, 1);
  assert.equal(store.selection().mode, 'focused');
});

test('unconfigured noninteractive connect requires a mode before opening a connection', () => {
  const store = fixture();
  for (const command of ['setup', 'select', 'connect']) {
    const result = run(store, command);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /what2read setup all/);
    assert.equal(fs.existsSync(path.join(store.directory, 'auth')), false);
  }
});

test('selection answers accept spaces, ranges, and adding or removing from the current selection', async () => {
  assert.deepEqual(parseSelection('1,3 5-7', 8), { action: 'replace', numbers: [1, 3, 5, 6, 7] });
  assert.deepEqual(parseSelection('+ 2, 2', 3), { action: 'add', numbers: [2] });
  assert.deepEqual(parseSelection('-1-2', 3), { action: 'remove', numbers: [1, 2] });
  for (const answer of ['0', '4', '3-1', '2-9', 'a', '+', '1;2']) assert.throws(() => parseSelection(answer, 3), /Invalid selection/);

  const store = fixture();
  store.discover([{ id: 'a@g.us', name: 'Alpha' }, { id: 'b@g.us', name: 'Beta' }, { id: 'c@g.us', name: 'Gamma' }]);
  await answerSetup(store, ['focused', '1-2']);
  assert.deepEqual(store.selection().chatIds, ['a@g.us', 'b@g.us']);
  await answerSetup(store, ['focused', '+3']);
  assert.deepEqual(store.selection().chatIds, ['a@g.us', 'b@g.us', 'c@g.us']);
  await answerSetup(store, ['focused', '-1 3']);
  assert.deepEqual(store.selection().chatIds, ['b@g.us']);
});

test('CLI allows and removes several chats at once by ID or unique name, and filters the chat list', () => {
  const store = fixture();
  store.discover([
    { id: 'one@g.us', name: 'Abraham Ooi & Partners X ALPHV' },
    { id: 'two@g.us', name: 'AOP documents' },
    { id: 'three@g.us', name: 'AOPPJ LFMS System' },
  ]);
  const allowed = run(store, 'allow', 'abraham ooi', 'three@g.us');
  assert.equal(allowed.status, 0, allowed.stderr);
  assert.deepEqual(store.selection().chatIds, ['one@g.us', 'three@g.us']);
  // "aop" matches two chats, so nothing changes and both are listed.
  const ambiguous = run(store, 'allow', 'aop', 'two@g.us');
  assert.equal(ambiguous.status, 1);
  assert.match(ambiguous.stderr, /matches 2 chats[\s\S]*AOP documents \(two@g\.us\)/);
  assert.deepEqual(store.selection().chatIds, ['one@g.us', 'three@g.us']);
  assert.equal(run(store, 'allow', 'missing').status, 1);
  assert.equal(run(store, 'deny', 'one@g.us', 'AOPPJ LFMS System').status, 0);
  assert.deepEqual(store.selection().chatIds, []);
  const listed = run(store, 'chats', 'aop').stdout;
  assert.match(listed, /AOP documents/);
  assert.doesNotMatch(listed, /Abraham/);
  assert.match(run(store, 'chats', 'nothing').stdout, /No discovered chats match "nothing"/);
});

test('setup asks whether to save every chat, and save all|shared changes it later', async () => {
  const store = fixture();
  store.discover([{ id: 'one@g.us', name: 'One' }]);
  await answerSetup(store, ['focused', 'save:y', '1']);
  assert.deepEqual(store.selection(), { mode: 'focused', chatIds: ['one@g.us'], saveAll: true });
  await assert.rejects(answerSetup(store, ['focused', 'save:maybe']), /Invalid answer/);
  assert.equal(run(store, 'save', 'shared').status, 0);
  assert.equal(store.selection().saveAll, false);
  assert.match(run(store, 'save', 'all').stdout, /Every chat is saved/);
  assert.equal(run(store, 'save', 'everything').status, 1);
});

test('CLI search and read show shared chats by default and every saved chat with --all', () => {
  const store = fixture();
  store.discover([{ id: 'shared@g.us', name: 'Shared group' }, { id: 'private@lid', name: 'Private' }]);
  store.select(['shared@g.us']);
  store.setSaveAll(true);
  const message = (id, chat, text, timestamp) => ({ key: { id, remoteJid: chat }, pushName: 'Client', messageTimestamp: timestamp, message: { conversation: text } });
  store.capture(message('a', 'shared@g.us', 'Maybank login details', Date.parse('2026-11-01T10:00:00') / 1000));
  store.capture(message('b', 'private@lid', 'Maybank private note', Date.parse('2026-11-20T10:00:00') / 1000));
  const shared = run(store, 'search', 'maybank');
  assert.match(shared.stdout, /Shared group · Client: Maybank login details/);
  assert.doesNotMatch(shared.stdout, /private note/);
  const everything = run(store, 'search', 'maybank', '--all').stdout;
  assert.match(everything, /Private · Client: Maybank private note[\s\S]*Shared group/);
  assert.doesNotMatch(run(store, 'search', 'maybank', '--all', '--since', '2026-11-10').stdout, /login details/);
  assert.match(run(store, 'search', 'maybank', '--all', '--chat', 'Private').stdout, /private note/);
  assert.match(run(store, 'search', 'nothing').stdout, /Add --all/);
  assert.match(run(store, 'read', 'Shared group').stdout, /2026-11-01 10:00  Client: Maybank login details/);
  assert.match(run(store, 'read', 'Private').stderr, /not selected/);
  assert.match(run(store, 'read', 'Private', '--all').stdout, /private note/);
  assert.match(run(store, 'search', 'x', '--since', '30/11').stderr, /--since must be a date/);
  assert.match(run(store, 'search', 'x', '--bogus').stderr, /Unknown option/);
  // History needs a saved message to count back from and the running listener.
  assert.match(run(store, 'history', 'Shared group', '--count', '51').stderr, /--count must be/);
  assert.match(run(store, 'history', 'Shared group').stderr, /Start `what2read connect` first/);
  store.discover([{ id: 'empty@g.us', name: 'Empty' }]);
  assert.match(run(store, 'history', 'Empty').stderr, /No saved message/);
});
