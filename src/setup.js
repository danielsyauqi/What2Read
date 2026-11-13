import { createInterface } from 'node:readline/promises';

export function orderedChats(store) {
  return Object.values(store.chats()).sort((a, b) => Number(b.isGroup) - Number(a.isGroup) || a.name.localeCompare(b.name));
}

export function describeMode(store) {
  return store.selection().mode === 'all'
    ? 'All chats: capture and search messages from all current and future chats and groups.'
    : `Focused chats: capture and search messages from ${store.allowed().size} selected chat(s).`;
}

export async function setup(store, { input = process.stdin, output = process.stdout } = {}) {
  const rl = createInterface({ input, output });
  try {
    output.write('Choose which messages What2Read can capture and expose to Codex:\n');
    output.write('  1. Focused chats — choose specific chats or groups\n');
    output.write('  2. All chats — include current and future chats and groups\n');
    const current = store.selection();
    const answer = (await rl.question(`Mode [${current.mode}]: `)).trim().toLowerCase();
    const mode = !answer ? current.mode : ({ '1': 'focused', '2': 'all', focused: 'focused', all: 'all' })[answer];
    if (!['focused', 'all'].includes(mode)) throw new Error('Invalid mode. Choose 1 (focused) or 2 (all).');
    if (mode === 'all') {
      store.setMode('all');
    } else {
      const chats = orderedChats(store);
      if (!chats.length) {
        store.setMode('focused');
        output.write('No chats discovered yet. Run `what2read connect`, then `what2read select` in another terminal to choose chats.\n');
      } else {
        const focused = new Set(current.chatIds);
        chats.forEach((chat, index) => output.write(`${String(index + 1).padStart(3)} ${focused.has(chat.id) ? '[x]' : '[ ]'} ${chat.isGroup ? 'Group' : 'Chat '}  ${chat.name} (${chat.id})\n`));
        const selection = (await rl.question('Enter numbers to allow, comma-separated; "none" clears; Enter keeps your focused selection: ')).trim();
        if (!selection) {
          store.setMode('focused');
        } else if (selection.toLowerCase() === 'none') {
          store.select([]);
        } else {
          const numbers = selection.split(',').map(value => Number(value.trim()));
          if (numbers.some(number => !Number.isInteger(number) || number < 1 || number > chats.length)) {
            throw new Error('Invalid selection. Use numbers shown in the list.');
          }
          store.select(numbers.map(number => chats[number - 1].id));
        }
      }
    }
    output.write(`${describeMode(store)}\n`);
    output.write('Only messages received or synced while allowed are saved; earlier history may be missing.\n');
  } finally {
    rl.close();
  }
}
