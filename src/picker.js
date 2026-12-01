import { emitKeypressEvents } from 'node:readline';

export const PICKER_HELP = 'Type to filter · ↑/↓ move · Tab tick/untick · Ctrl-A tick all shown · Enter save · Esc cancel';

/**
 * The chat picker's state, kept apart from the terminal so it can be tested: a text filter over chat names and
 * IDs, a cursor in the filtered list, and the ticked chat IDs.
 */
export function createPicker(chats, selectedIds = [], counts = {}) {
  const state = { chats, counts, query: '', cursor: 0, selected: new Set(selectedIds), done: null };

  state.shown = () => {
    const needle = state.query.trim().toLowerCase();
    return needle ? chats.filter(chat => chat.name.toLowerCase().includes(needle) || chat.id.toLowerCase().includes(needle)) : chats;
  };

  /** Applies one key press (Node readline keypress shape); `done` becomes 'save' or 'cancel'. */
  state.press = (text, key = {}) => {
    const shown = state.shown();
    const name = key.name;
    if (key.ctrl && name === 'c') state.done = 'cancel';
    else if (name === 'escape') state.done = 'cancel';
    else if (name === 'return' || name === 'enter') state.done = 'save';
    else if (name === 'up') state.cursor = Math.max(0, state.cursor - 1);
    else if (name === 'down') state.cursor = Math.min(shown.length - 1, state.cursor + 1);
    else if (name === 'pageup') state.cursor = Math.max(0, state.cursor - 10);
    else if (name === 'pagedown') state.cursor = Math.min(shown.length - 1, state.cursor + 10);
    else if (name === 'tab') {
      const chat = shown[state.cursor];
      if (chat) state.selected.has(chat.id) ? state.selected.delete(chat.id) : state.selected.add(chat.id);
    } else if (key.ctrl && name === 'a') {
      // Ticks every shown chat, or unticks them when they are all ticked already.
      const all = shown.length > 0 && shown.every(chat => state.selected.has(chat.id));
      for (const chat of shown) all ? state.selected.delete(chat.id) : state.selected.add(chat.id);
    } else if (name === 'backspace') {
      state.query = state.query.slice(0, -1);
      state.cursor = 0;
    } else if (text && !key.ctrl && !key.meta && /^[^\x00-\x1f\x7f]+$/.test(text)) {
      state.query += text;
      state.cursor = 0;
    }
    state.cursor = Math.max(0, Math.min(state.cursor, state.shown().length - 1));
    return state;
  };

  /** The screen as lines, with the list scrolled to keep the cursor in view. */
  state.lines = (height = 20, title = 'Choose the chats Codex can read') => {
    const shown = state.shown();
    const rows = Math.max(3, height - 5);
    const top = Math.min(Math.max(0, state.cursor - Math.floor(rows / 2)), Math.max(0, shown.length - rows));
    const lines = [title, PICKER_HELP, `Filter: ${state.query}`,
      `${shown.length} of ${chats.length} chats shown · ${state.selected.size} ticked`];
    for (let index = top; index < Math.min(shown.length, top + rows); index++) {
      const chat = shown[index];
      const saved = counts[chat.id] ? ` · ${counts[chat.id]} saved` : '';
      lines.push(`${index === state.cursor ? '>' : ' '} ${state.selected.has(chat.id) ? '[x]' : '[ ]'} ${chat.isGroup ? 'Group' : 'Chat '}  ${chat.name}${saved}`);
    }
    if (!shown.length) lines.push('  No chats match the filter.');
    return lines;
  };

  return state;
}

/** Runs the picker in the terminal. Resolves the ticked chat IDs, or null when cancelled. */
export function pick({ chats, selectedIds = [], counts = {}, input = process.stdin, output = process.stdout, title } = {}) {
  const state = createPicker(chats, selectedIds, counts);
  return new Promise(resolve => {
    emitKeypressEvents(input);
    const raw = input.isTTY && typeof input.setRawMode === 'function';
    if (raw) input.setRawMode(true);
    input.resume();
    const draw = () => {
      const width = output.columns || 100;
      const lines = state.lines(output.rows || 24, title).map(line => (line.length > width ? `${line.slice(0, width - 1)}…` : line));
      output.write(`\x1b[H\x1b[2J${lines.join('\n')}\n`);
    };
    const finish = () => {
      input.off('keypress', onKey);
      if (raw) input.setRawMode(false);
      input.pause();
      output.write('\x1b[H\x1b[2J');
      resolve(state.done === 'save' ? [...state.selected] : null);
    };
    const onKey = (text, key) => {
      state.press(text, key);
      if (state.done) finish();
      else draw();
    };
    input.on('keypress', onKey);
    draw();
  });
}
