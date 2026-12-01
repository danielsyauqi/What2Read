import { createInterface } from 'node:readline/promises';
import { pick } from './picker.js';

export function orderedChats(store) {
  return Object.values(store.chats()).sort((a, b) => Number(b.isGroup) - Number(a.isGroup) || a.name.localeCompare(b.name));
}

/**
 * Chats named by ID, exact name, or a name fragment that matches only one chat (case-insensitive).
 * Every reference must resolve to exactly one discovered chat.
 */
export function resolveChats(store, references) {
  const chats = orderedChats(store);
  return references.map(reference => {
    const exact = chats.find(chat => chat.id === reference);
    if (exact) return exact.id;
    const wanted = reference.toLowerCase();
    const named = chats.filter(chat => chat.name.toLowerCase() === wanted);
    const matches = named.length ? named : chats.filter(chat => chat.name.toLowerCase().includes(wanted));
    if (matches.length === 1) return matches[0].id;
    if (!matches.length) throw new Error(`Unknown chat: ${reference}. Run connect, then chats.`);
    throw new Error(`"${reference}" matches ${matches.length} chats; use the chat ID:\n${matches.map(chat => `  ${chat.name} (${chat.id})`).join('\n')}`);
  });
}

/**
 * Turns an answer such as "1,3 5-7" into list positions. A leading "+" adds them to the current selection and a
 * leading "-" removes them; otherwise they replace it.
 */
export function parseSelection(answer, count) {
  let text = answer.trim();
  let action = 'replace';
  if (text.startsWith('+') || text.startsWith('-')) {
    action = text.startsWith('+') ? 'add' : 'remove';
    text = text.slice(1).trim();
  }
  const numbers = [];
  for (const part of text.split(/[\s,]+/).filter(Boolean)) {
    const range = part.match(/^(\d+)-(\d+)$/);
    const [first, last] = range ? [Number(range[1]), Number(range[2])] : [Number(part), Number(part)];
    if (!/^\d+(-\d+)?$/.test(part) || first < 1 || last > count || first > last) {
      throw new Error('Invalid selection. Use numbers or ranges shown in the list, such as 1,3 5-7.');
    }
    for (let number = first; number <= last; number++) numbers.push(number);
  }
  if (!numbers.length) throw new Error('Invalid selection. Use numbers or ranges shown in the list, such as 1,3 5-7.');
  return { action, numbers: [...new Set(numbers)] };
}

export function describeMode(store) {
  const { mode, saveAll } = store.selection();
  const shared = mode === 'all'
    ? 'All chats: Codex can read and search all current and future chats and groups.'
    : `Focused chats: Codex can read and search ${store.allowed().size} selected chat(s).`;
  return `${shared} ${saveAll ? 'Every chat is saved on this computer.' : 'Only those chats are saved.'}`;
}

export async function setup(store, { input = process.stdin, output = process.stdout } = {}) {
  const rl = createInterface({ input, output });
  const current = store.selection();
  let chats = [];
  try {
    output.write('Choose which chats Codex can read through What2Read:\n');
    output.write('  1. Focused chats — choose specific chats or groups\n');
    output.write('  2. All chats — include current and future chats and groups\n');
    const answer = (await rl.question(`Mode [${current.mode}]: `)).trim().toLowerCase();
    const mode = !answer ? current.mode : ({ '1': 'focused', '2': 'all', focused: 'focused', all: 'all' })[answer];
    if (!['focused', 'all'].includes(mode)) throw new Error('Invalid mode. Choose 1 (focused) or 2 (all).');
    // Saving every chat keeps its history, so a chat can be shared later without missing what came before.
    const save = (await rl.question(`Save every chat on this computer, even ones Codex can't read? (y/n) [${current.saveAll ? 'y' : 'n'}]: `)).trim().toLowerCase();
    if (save && !['y', 'yes', 'n', 'no'].includes(save)) throw new Error('Invalid answer. Choose y or n.');
    if (mode === 'all') {
      store.setMode('all');
    } else {
      chats = orderedChats(store);
      if (!chats.length) {
        store.setMode('focused');
        output.write('No chats discovered yet. Run `what2read connect`, then `what2read select` in another terminal to choose chats.\n');
      } else if (!input.isTTY) {
        await numberedSelection(store, rl, output, chats, current);
      }
    }
    if (save) store.setSaveAll(save.startsWith('y'));
  } finally {
    rl.close();
  }
  // In a terminal, focused chats are chosen in the filterable picker once the questions are done.
  if (store.selection().mode === 'focused' && chats.length && input.isTTY) {
    const ids = await pick({ chats, selectedIds: current.chatIds, counts: store.savedCounts(), input, output });
    if (ids) store.select(ids);
    else output.write('Picker cancelled; your focused selection is unchanged.\n');
    if (!ids) store.setMode('focused');
  }
  output.write(`${describeMode(store)}\n`);
  output.write('Only messages received or synced while saved are kept; earlier history may be missing.\n');
}

async function numberedSelection(store, rl, output, chats, current) {
  const focused = new Set(current.chatIds);
  chats.forEach((chat, index) => output.write(`${String(index + 1).padStart(3)} ${focused.has(chat.id) ? '[x]' : '[ ]'} ${chat.isGroup ? 'Group' : 'Chat '}  ${chat.name} (${chat.id})\n`));
  const selection = (await rl.question('Enter numbers or ranges to allow (1,3 5-7) to replace the selection, +numbers to add, -numbers to remove; "none" clears; Enter keeps your focused selection: ')).trim();
  if (!selection) {
    store.setMode('focused');
  } else if (selection.toLowerCase() === 'none') {
    store.select([]);
  } else {
    const { action, numbers } = parseSelection(selection, chats.length);
    const ids = numbers.map(number => chats[number - 1].id);
    if (action === 'replace') store.select(ids);
    else if (action === 'add') store.select([...current.chatIds, ...ids]);
    else store.select(current.chatIds.filter(id => !ids.includes(id)));
  }
}
