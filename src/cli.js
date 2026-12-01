#!/usr/bin/env node
import { Store } from './store.js';
import { describeMode, orderedChats, resolveChats, setup } from './setup.js';

process.umask(0o077);

const usage = `What2Read — locally scoped WhatsApp reader for Codex

Usage:
  what2read setup [mode]    Choose focused chats or all chats (focused | all)
  what2read connect         Pair WhatsApp and capture messages in your chosen mode
  what2read chats [text]    List discovered chats and their selection status, optionally only those matching text
  what2read select          Change mode or focused chats interactively
  what2read allow <chat>... Add one or more discovered chats in focused mode (ID or unique name)
  what2read deny <chat>...  Remove one or more chats in focused mode (ID or unique name)
  what2read mcp             Run the read-only MCP server over stdio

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

async function main() {
  const [command, ...args] = process.argv.slice(2);
  const [id] = args;
  if (!command || command === 'help' || command === '--help') {
    console.log(usage);
    return;
  }
  const store = new Store();
  switch (command) {
    case 'setup':
      if (id) {
        store.setMode(id);
        console.log(describeMode(store));
        console.log('Only messages received or synced while allowed are saved; earlier history may be missing.');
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
      const filter = args.join(' ').toLowerCase();
      const chats = orderedChats(store).filter(chat => !filter || chat.name.toLowerCase().includes(filter) || chat.id.toLowerCase().includes(filter));
      if (!chats.length) console.log(filter ? `No discovered chats match "${args.join(' ')}".` : 'No chats discovered yet. Start `what2read connect` first.');
      for (const chat of chats) console.log(`${allowed.has(chat.id) ? '[x]' : '[ ]'} ${chat.isGroup ? 'Group' : 'Chat '}  ${chat.name} (${chat.id})`);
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
