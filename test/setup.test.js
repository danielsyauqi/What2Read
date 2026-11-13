import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough, Writable } from 'node:stream';
import { afterEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { setup } from '../src/setup.js';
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
      if (text.startsWith('Mode [') || text.startsWith('Enter numbers')) {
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
  assert.deepEqual(store.selection(), { mode: 'focused', chatIds: [] });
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
  assert.deepEqual(store.selection(), { mode: 'focused', chatIds: [] });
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
