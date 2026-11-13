#!/usr/bin/env node
import { Store } from './store.js';
import { describeMode, orderedChats, setup } from './setup.js';

process.umask(0o077);

const usage = `What2Read — locally scoped WhatsApp reader for Codex

Usage:
  what2read setup [mode]    Choose focused chats or all chats (focused | all)
  what2read connect         Pair WhatsApp and capture messages in your chosen mode
  what2read chats           List discovered chats and their selection status
  what2read select          Change mode or focused chats interactively
  what2read allow <chat-id> Add one discovered chat in focused mode
  what2read deny <chat-id>  Remove one chat in focused mode
  what2read mcp             Run the read-only MCP server over stdio

Data directory: WHAT2READ_DATA_DIR, or ~/.local/share/what2read`;

async function interactiveSetup(store) {
  if (!process.stdin.isTTY) {
    throw new Error('Interactive setup requires a terminal. Use `what2read setup focused` or `what2read setup all`, then `allow <chat-id>` for focused chats.');
  }
  await setup(store);
}

function requireFocused(store) {
  if (store.selection().mode === 'all') {
    throw new Error('All chats are enabled. Run `what2read setup focused` before changing individual chats.');
  }
}

async function main() {
  const [command, id] = process.argv.slice(2);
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
      const chats = orderedChats(store);
      if (!chats.length) console.log('No chats discovered yet. Start `what2read connect` first.');
      for (const chat of chats) console.log(`${allowed.has(chat.id) ? '[x]' : '[ ]'} ${chat.isGroup ? 'Group' : 'Chat '}  ${chat.name} (${chat.id})`);
      break;
    }
    case 'select':
      await interactiveSetup(store);
      break;
    case 'allow':
      if (!id) throw new Error('Usage: what2read allow <chat-id>');
      requireFocused(store);
      store.select([...store.selection().chatIds, id]);
      console.log(`Allowed ${id}`);
      break;
    case 'deny':
      if (!id) throw new Error('Usage: what2read deny <chat-id>');
      requireFocused(store);
      store.select(store.selection().chatIds.filter(value => value !== id));
      console.log(`Removed ${id}`);
      break;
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
