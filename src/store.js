import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const MAX_TEXT_LENGTH = 20_000;

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return fallback;
    throw error;
  }
}

function writeJson(file, value) {
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(temporary, file);
}

function jidOf(value) {
  return typeof value === 'string' ? value : value?._serialized || value?.$1 || null;
}

function isChat(id) {
  return typeof id === 'string' && /^[^@]+@(g\.us|s\.whatsapp\.net|lid)$/.test(id);
}

// Sharing: the chats Codex may read through MCP, and the CLI shows by default.
function permits(selection, chatId) {
  return selection.mode === 'all' ? isChat(chatId) : !!chatId && selection.chatIds.includes(chatId);
}

// Saving: with saveAll every chat is archived on this computer, though only shared chats reach Codex.
function saves(selection, chatId) {
  return selection.saveAll ? isChat(chatId) : permits(selection, chatId);
}

function timestampOf(value) {
  const number = Number(value?.toString?.() ?? value);
  return Number.isFinite(number) && number > 0 ? number : Math.floor(Date.now() / 1000);
}

function messageDetails(message) {
  const content = message?.ephemeralMessage?.message || message || {};
  const variants = [
    ['text', content.conversation],
    ['text', content.extendedTextMessage?.text],
    ['image', content.imageMessage?.caption],
    ['video', content.videoMessage?.caption],
    ['document', content.documentMessage?.caption || content.documentMessage?.fileName],
    ['audio', ''],
  ];
  for (const [kind, text] of variants) {
    const present = kind === 'audio' ? !!content.audioMessage : kind === 'text' ? typeof text === 'string' : !!content[`${kind}Message`];
    if (present) return { kind, text: String(text || '').slice(0, MAX_TEXT_LENGTH) };
  }
  return { kind: 'other', text: '' };
}

export class Store {
  constructor(directory = process.env.WHAT2READ_DATA_DIR || path.join(os.homedir(), '.local', 'share', 'what2read')) {
    this.directory = path.resolve(directory);
    fs.mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    fs.chmodSync(this.directory, 0o700);
    this.chatFile = path.join(this.directory, 'chats.json');
    this.allowFile = path.join(this.directory, 'allowed.json');
    this.messageFile = path.join(this.directory, 'messages.ndjson');
    this.messages = [];
    this.messageKeys = new Set();
    this.messageSize = -1;
  }

  chats() {
    return readJson(this.chatFile, {});
  }

  configured() {
    return fs.existsSync(this.allowFile);
  }

  selection() {
    const value = readJson(this.allowFile, []);
    // Existing installations store just the focused chat IDs.
    const selection = Array.isArray(value) ? { mode: 'focused', chatIds: value } : value;
    if (!selection || !['focused', 'all'].includes(selection.mode) ||
        !Array.isArray(selection.chatIds) || selection.chatIds.some(id => typeof id !== 'string') ||
        (selection.saveAll !== undefined && typeof selection.saveAll !== 'boolean')) {
      throw new Error('Invalid allowed.json');
    }
    return { mode: selection.mode, chatIds: selection.chatIds, saveAll: selection.saveAll === true };
  }

  setMode(mode) {
    if (!['focused', 'all'].includes(mode)) throw new Error('Mode must be focused or all');
    writeJson(this.allowFile, { ...this.selection(), mode });
  }

  setSaveAll(saveAll) {
    if (typeof saveAll !== 'boolean') throw new Error('Save setting must be all or shared');
    writeJson(this.allowFile, { ...this.selection(), saveAll });
  }

  allowed() {
    const selection = this.selection();
    return new Set(Object.keys(this.chats()).filter(id => permits(selection, id)));
  }

  discover(chats) {
    const current = this.chats();
    let changed = false;
    for (const chat of chats) {
      const id = jidOf(chat?.id);
      if (!id || id === 'status@broadcast') continue;
      const name = String(chat.name || chat.subject || chat.notify || current[id]?.name || id).slice(0, 200);
      const next = { id, name, isGroup: id.endsWith('@g.us') };
      if (JSON.stringify(current[id]) !== JSON.stringify(next)) {
        current[id] = next;
        changed = true;
      }
    }
    if (changed) writeJson(this.chatFile, current);
  }

  select(ids) {
    const known = this.chats();
    const unique = [...new Set(ids)];
    for (const id of unique) {
      if (!known[id]) throw new Error(`Unknown chat: ${id}. Run connect, then chats.`);
    }
    writeJson(this.allowFile, { ...this.selection(), mode: 'focused', chatIds: unique });
    return unique;
  }

  refreshMessages() {
    let stat;
    try {
      stat = fs.statSync(this.messageFile);
    } catch (error) {
      if (error.code === 'ENOENT') return;
      throw error;
    }
    if (stat.size === this.messageSize) return;
    this.messages = [];
    this.messageKeys.clear();
    const lines = fs.readFileSync(this.messageFile, 'utf8').split('\n');
    for (const line of lines) {
      if (!line) continue;
      let item;
      try { item = JSON.parse(line); } catch { continue; } // Ignore an incomplete final append.
      if (!item.chatId || !item.id || this.messageKeys.has(item.key)) continue;
      this.messages.push(item);
      this.messageKeys.add(item.key);
    }
    this.messageSize = stat.size;
  }

  capture(message) {
    const chatId = jidOf(message?.key?.remoteJid);
    if (!saves(this.selection(), chatId) || !message?.key?.id) return false;
    // History batches can include messages without a corresponding chat entry.
    this.discover([{ id: chatId }]);
    this.refreshMessages();
    const sender = jidOf(message.key.participant) || (message.key.fromMe ? 'me' : chatId);
    const key = `${chatId}:${message.key.id}:${sender}`;
    if (this.messageKeys.has(key)) return false;
    const detail = messageDetails(message.message);
    const item = {
      key,
      id: message.key.id,
      chatId,
      sender,
      senderName: String(message.pushName || '').slice(0, 200),
      fromMe: message.key.fromMe === true,
      timestamp: timestampOf(message.messageTimestamp),
      kind: detail.kind,
      text: detail.text,
    };
    fs.appendFileSync(this.messageFile, `${JSON.stringify(item)}\n`, { mode: 0o600 });
    this.messages.push(item);
    this.messageKeys.add(key);
    this.messageSize = fs.statSync(this.messageFile).size;
    return true;
  }

  selectedChats() {
    const known = this.chats();
    return [...this.allowed()].map(id => known[id]).filter(Boolean);
  }

  /** Shared chats only, unless `everything` (the local CLI's --all) asks for every saved chat. */
  visible(chatId, everything = false) {
    return everything ? isChat(chatId) : permits(this.selection(), chatId);
  }

  read(chatId, { limit = 50, before, everything = false } = {}) {
    if (!this.visible(chatId, everything)) throw new Error('Chat is not selected');
    this.refreshMessages();
    const rows = this.messages.filter(item => item.chatId === chatId && (!before || item.timestamp < before));
    return rows.sort((a, b) => a.timestamp - b.timestamp).slice(-limit);
  }

  search(query, { chatId, limit = 50, since, everything = false } = {}) {
    if (chatId && !this.visible(chatId, everything)) throw new Error('Chat is not selected');
    const selection = this.selection();
    const shown = id => (everything ? isChat(id) : permits(selection, id));
    this.refreshMessages();
    const needle = query.toLocaleLowerCase();
    return this.messages.filter(item => shown(item.chatId) && (!chatId || item.chatId === chatId) && (!since || item.timestamp >= since)
      && item.text.toLocaleLowerCase().includes(needle))
      .sort((a, b) => b.timestamp - a.timestamp).slice(0, limit);
  }

  /** Saved message counts per chat, for the chat picker. */
  savedCounts() {
    this.refreshMessages();
    const counts = {};
    for (const item of this.messages) counts[item.chatId] = (counts[item.chatId] || 0) + 1;
    return counts;
  }

  /** The earliest saved message of a chat: WhatsApp sends older history counting back from it. */
  oldestMessage(chatId) {
    this.refreshMessages();
    let oldest = null;
    for (const item of this.messages) {
      if (item.chatId === chatId && (!oldest || item.timestamp < oldest.timestamp)) oldest = item;
    }
    return oldest;
  }

  // The listener owns the only WhatsApp connection, so other commands leave history requests for it.
  get requestDirectory() {
    return path.join(this.directory, 'history-requests');
  }

  requestHistory(chatId, count) {
    fs.mkdirSync(this.requestDirectory, { recursive: true, mode: 0o700 });
    const file = path.join(this.requestDirectory, `${Date.now()}-${process.pid}.json`);
    writeJson(file, { chatId, count });
    return file;
  }

  takeHistoryRequests() {
    let names;
    try {
      names = fs.readdirSync(this.requestDirectory).filter(name => name.endsWith('.json')).sort();
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
    const requests = [];
    for (const name of names) {
      const file = path.join(this.requestDirectory, name);
      try {
        const request = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (isChat(request?.chatId) && Number.isInteger(request.count) && request.count > 0) requests.push(request);
      } catch {
        // A request still being written is picked up next time.
        continue;
      }
      fs.rmSync(file, { force: true });
    }
    return requests;
  }

  get listenerFile() {
    return path.join(this.directory, 'listener.pid');
  }

  markListener(pid) {
    writeJson(this.listenerFile, { pid });
  }

  /** Clears the listener record only if it is still this process's, so a newer listener keeps its own. */
  clearListener(pid = process.pid) {
    if (readJson(this.listenerFile, null)?.pid === pid) fs.rmSync(this.listenerFile, { force: true });
  }

  listenerRunning() {
    const pid = readJson(this.listenerFile, null)?.pid;
    if (!Number.isInteger(pid)) return false;
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      // EPERM: the process exists but belongs to someone this process may not signal.
      return error.code === 'EPERM';
    }
  }
}
