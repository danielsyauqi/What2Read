#!/usr/bin/env node
import { Store } from './store.js';
import { describeMode, orderedChats, resolveChats, setup } from './setup.js';

process.umask(0o077);

const usage = `What2Read — locally scoped WhatsApp reader for Codex

Usage:
  what2read setup [mode]            Choose which chats Codex can read (focused | all) and what is saved
  what2read connect                 Pair WhatsApp and keep saving messages; leave it running
  what2read select                  Pick the chats Codex can read: type to filter, Tab to tick, Enter to save
  what2read chats [text]            List chats (optionally only those matching text) and whether Codex can read them
  what2read allow <chat>...         Let Codex read one or more chats (ID or unique name)
  what2read deny <chat>...          Stop Codex reading one or more chats (ID or unique name)
  what2read save all|shared         Save every chat on this computer, or only the chats Codex can read
  what2read search <text> [options] Search saved messages, newest first
  what2read read <chat> [options]   Show a chat's saved messages, oldest first
  what2read history <chat> [--count N]
                                    Ask your phone for older messages in a chat (needs \`connect\` running)
  what2read mcp                     Run the read-only MCP server over stdio

Options for search and read:
  --chat <chat>      Search one chat only (search)
  --since YYYY-MM-DD Only messages from that date (search)
  --limit N          How many messages to show (default 50)
  --all              Include saved chats Codex cannot read (your own lookups)

Data directory: WHAT2READ_DATA_DIR, or ~/.local/share/what2read`;

async function interactiveSetup(store) {
  if (!process.stdin.isTTY) {
    throw new Error('Interactive setup requires a terminal. Use `what2read setup focused` or `what2read setup all`, then `allow <chat>...` for focused chats.');
  }
  await setup(store);
}

function requireFocused(store) {
  if (store.selection().mode === 'all') {
    throw new Error('All chats are enabled. Run `what2read setup focused` before changing individual chats.');
  }
}

/** Splits arguments into words and --options; --all is a flag, the others take a value. */
function parseArguments(args) {
  const words = [];
  const options = {};
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === '--all') options.all = true;
    else if (['--chat', '--since', '--limit', '--count'].includes(arg)) {
      if (index + 1 >= args.length) throw new Error(`${arg} needs a value.`);
      options[arg.slice(2)] = args[++index];
    } else if (arg.startsWith('--')) throw new Error(`Unknown option: ${arg}`);
    else words.push(arg);
  }
  return { words, options };
}

function positiveNumber(value, name, max) {
  if (value === undefined) return undefined;
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1 || number > max) throw new Error(`${name} must be a whole number from 1 to ${max}.`);
  return number;
}

function sinceTimestamp(value) {
  if (value === undefined) return undefined;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00`))) throw new Error('--since must be a date like 2026-11-30.');
  return Math.floor(Date.parse(`${value}T00:00:00`) / 1000);
}

function formatTime(timestamp) {
  const date = new Date(timestamp * 1000);
  const pad = value => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function formatMessage(item, chatName) {
  const sender = item.fromMe || item.sender === 'me' ? 'You' : item.senderName || item.sender;
  const kind = item.kind && item.kind !== 'text' ? `[${item.kind}] ` : '';
  return `${formatTime(item.timestamp)}  ${chatName ? `${chatName} · ` : ''}${sender}: ${kind}${item.text}`;
}

function waitFor(check, timeoutMs) {
  return new Promise(resolve => {
    const started = Date.now();
    const timer = setInterval(() => {
      if (check() || Date.now() - started > timeoutMs) {
        clearInterval(timer);
        resolve(check());
      }
    }, 1000);
  });
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (!command || command === 'help' || command === '--help') {
    console.log(usage);
    return;
  }
  const store = new Store();
  switch (command) {
    case 'setup':
      if (args[0]) {
        store.setMode(args[0]);
        console.log(describeMode(store));
        console.log('Only messages received or synced while saved are kept; earlier history may be missing.');
      } else {
        await interactiveSetup(store);
      }
      break;
    case 'connect': {
      if (!store.configured()) await interactiveSetup(store);
      const { connect } = await import('./connection.js');
      await connect(store);
      break;
    }
    case 'chats': {
      console.log(describeMode(store));
      const allowed = store.allowed();
      const counts = store.savedCounts();
      const filter = args.join(' ').toLowerCase();
      const chats = orderedChats(store).filter(chat => !filter || chat.name.toLowerCase().includes(filter) || chat.id.toLowerCase().includes(filter));
      if (!chats.length) console.log(filter ? `No discovered chats match "${args.join(' ')}".` : 'No chats discovered yet. Start `what2read connect` first.');
      for (const chat of chats) {
        const saved = counts[chat.id] ? `, ${counts[chat.id]} saved` : '';
        console.log(`${allowed.has(chat.id) ? '[x]' : '[ ]'} ${chat.isGroup ? 'Group' : 'Chat '}  ${chat.name} (${chat.id}${saved})`);
      }
      break;
    }
    case 'select':
      await interactiveSetup(store);
      break;
    case 'allow': {
      if (!args.length) throw new Error('Usage: what2read allow <chat>...');
      requireFocused(store);
      // Every chat is checked before the selection changes, so a typo changes nothing.
      const ids = resolveChats(store, args);
      store.select([...store.selection().chatIds, ...ids]);
      for (const chatId of ids) console.log(`Allowed ${chatId}`);
      break;
    }
    case 'deny': {
      if (!args.length) throw new Error('Usage: what2read deny <chat>...');
      requireFocused(store);
      const current = store.selection().chatIds;
      // A selected chat that is no longer discovered can still be removed by its ID.
      const ids = args.map(reference => (current.includes(reference) ? reference : resolveChats(store, [reference])[0]));
      store.select(current.filter(value => !ids.includes(value)));
      for (const chatId of ids) console.log(`Removed ${chatId}`);
      break;
    }
    case 'save': {
      if (!['all', 'shared'].includes(args[0])) throw new Error('Usage: what2read save all|shared');
      store.setSaveAll(args[0] === 'all');
      console.log(describeMode(store));
      break;
    }
    case 'search': {
      const { words, options } = parseArguments(args);
      if (!words.length) throw new Error('Usage: what2read search <text> [--chat <chat>] [--since YYYY-MM-DD] [--limit N] [--all]');
      const chatId = options.chat ? resolveChats(store, [options.chat])[0] : undefined;
      const rows = store.search(words.join(' '), {
        chatId, everything: !!options.all, since: sinceTimestamp(options.since), limit: positiveNumber(options.limit, '--limit', 1000) ?? 50,
      });
      const names = store.chats();
      if (!rows.length) console.log(options.all ? 'No saved messages match.' : 'No messages match in the chats Codex can read. Add --all to include every saved chat.');
      for (const row of rows) console.log(formatMessage(row, names[row.chatId]?.name || row.chatId));
      break;
    }
    case 'read': {
      const { words, options } = parseArguments(args);
      if (!words.length) throw new Error('Usage: what2read read <chat> [--limit N] [--all]');
      const [chatId] = resolveChats(store, [words.join(' ')]);
      const rows = store.read(chatId, { everything: !!options.all, limit: positiveNumber(options.limit, '--limit', 1000) ?? 50 });
      if (!rows.length) console.log('No saved messages in this chat yet.');
      for (const row of rows) console.log(formatMessage(row));
      break;
    }
    case 'history': {
      const { words, options } = parseArguments(args);
      if (!words.length) throw new Error('Usage: what2read history <chat> [--count N]');
      const [chatId] = resolveChats(store, [words.join(' ')]);
      // WhatsApp answers at most 50 messages per request.
      const count = positiveNumber(options.count, '--count', 50) ?? 50;
      const { saveAll } = store.selection();
      if (!saveAll && !store.allowed().has(chatId)) throw new Error('This chat is not saved. Run `what2read save all`, or allow the chat, first.');
      if (!store.oldestMessage(chatId)) throw new Error('No saved message in this chat yet; older messages are counted back from the earliest saved one.');
      if (!store.listenerRunning()) throw new Error('Start `what2read connect` first; it holds the WhatsApp connection that fetches history.');
      const before = store.savedCounts()[chatId] || 0;
      store.requestHistory(chatId, count);
      console.log('Asked your phone for older messages. Waiting up to 60 seconds (your phone must be online)...');
      await waitFor(() => (store.savedCounts()[chatId] || 0) > before, 60_000);
      const added = (store.savedCounts()[chatId] || 0) - before;
      console.log(added > 0 ? `Saved ${added} older message(s). Run the same command again to go further back.`
        : 'No older messages arrived yet. WhatsApp may send them later, or there may be no older messages it will share.');
      break;
    }
    case 'mcp': {
      const { serve } = await import('./mcp.js');
      await serve(store);
      break;
    }
    default:
      throw new Error(`Unknown command: ${command}\n\n${usage}`);
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
