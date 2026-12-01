import fs from 'node:fs';
import path from 'node:path';
import makeWASocket, { DisconnectReason, useMultiFileAuthState, Browsers, fetchLatestWaWebVersion } from '@whiskeysockets/baileys';
import pino from 'pino';
import qrcode from 'qrcode-terminal';
import { describeMode } from './setup.js';

const logger = pino({ level: 'silent' });

export async function connect(store) {
  // WhatsApp allows one connection per linked device; a second listener would keep replacing the first (status 440).
  if (store.listenerRunning()) {
    throw new Error('What2Read is already connected in another terminal. Use that one, or stop it (Ctrl-C) before starting another.');
  }
  const authDirectory = path.join(store.directory, 'auth');
  fs.mkdirSync(authDirectory, { recursive: true, mode: 0o700 });
  fs.chmodSync(authDirectory, 0o700);
  let delay = 2_000;
  let stopped = false;
  let reconnectAttempts = 0;
  let qrRounds = 0;

  let requestTimer = null;
  const stop = () => {
    stopped = true;
    store.clearListener();
    process.exit(0);
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  process.once('exit', () => store.clearListener());

  // Older messages for one chat, counted back from its earliest saved message. WhatsApp answers through the
  // same history event as the initial sync, so the answer is saved by the handler below.
  async function fetchOlder(socket, { chatId, count }) {
    const oldest = store.oldestMessage(chatId);
    if (!oldest) return;
    const fromMe = oldest.fromMe === true || oldest.sender === 'me';
    const key = { remoteJid: chatId, id: oldest.id, fromMe };
    if (chatId.endsWith('@g.us') && !fromMe) key.participant = oldest.sender;
    try {
      await socket.fetchMessageHistory(Math.min(count, 50), key, oldest.timestamp);
    } catch (error) {
      console.error(`Could not ask for older messages: ${error.message}`);
    }
  }

  // WhatsApp closes the connection with status 405 when the client announces an outdated WhatsApp Web version, and
  // the version bundled with Baileys falls behind. Ask for the current one; keep the bundled one if that fails.
  async function currentVersion() {
    try {
      const { version } = await fetchLatestWaWebVersion();
      return Array.isArray(version) && version.length === 3 ? version : undefined;
    } catch {
      return undefined;
    }
  }

  async function start() {
    const { state, saveCreds } = await useMultiFileAuthState(authDirectory);
    const version = await currentVersion();
    const socket = makeWASocket({
      ...(version ? { version } : {}),
      auth: state,
      logger,
      browser: Browsers.macOS('Chrome'),
      markOnlineOnConnect: false,
      syncFullHistory: true,
      shouldSyncHistoryMessage: () => true,
    });

    socket.ev.on('creds.update', saveCreds);
    socket.ev.on('chats.upsert', chats => store.discover(chats));
    socket.ev.on('chats.update', chats => store.discover(chats));
    socket.ev.on('contacts.upsert', contacts => store.discover(contacts));
    socket.ev.on('contacts.update', contacts => store.discover(contacts));
    socket.ev.on('messaging-history.set', ({ chats = [], contacts = [], messages = [] }) => {
      store.discover(chats);
      store.discover(contacts);
      for (const message of messages) store.capture(message);
    });
    socket.ev.on('messages.upsert', ({ messages = [] }) => {
      for (const message of messages) {
        store.discover([{ id: message.key?.remoteJid }]);
        store.capture(message);
      }
    });
    socket.ev.on('connection.update', async ({ connection, qr, lastDisconnect }) => {
      if (qr) {
        console.log('Scan this QR code in WhatsApp > Linked devices > Link a device:');
        qrcode.generate(qr, { small: true });
      }
      if (connection === 'open') {
        delay = 2_000;
        reconnectAttempts = 0;
        qrRounds = 0;
        store.markListener(process.pid);
        clearInterval(requestTimer);
        requestTimer = setInterval(() => {
          for (const request of store.takeHistoryRequests()) fetchOlder(socket, request);
        }, 2_000);
        console.log(`Connected. ${describeMode(store)}`);
        console.log('Run `what2read select` in another terminal to change mode or focused chats. Keep this process running for new messages.');
        try {
          const groups = await socket.groupFetchAllParticipating();
          store.discover(Object.values(groups).map(group => ({ id: group.id, name: group.subject })));
        } catch {
          console.error('Could not fetch group names; incoming messages can still discover chats.');
        }
      }
      if (connection !== 'close' || stopped) return;
      clearInterval(requestTimer);
      const status = lastDisconnect?.error?.output?.statusCode;
      if (status === DisconnectReason.loggedOut) {
        console.error('WhatsApp unlinked this device. Run `what2read connect` to pair again.');
        process.exitCode = 1;
        return;
      }
      // 408 before pairing means the QR codes ran out unscanned, not a network problem: show fresh ones a few times.
      if (status === DisconnectReason.timedOut && !state.creds.registered) {
        qrRounds += 1;
        if (qrRounds >= 3) {
          console.error('The QR codes expired before they were scanned. Run `what2read connect` again when your phone is ready.');
          process.exitCode = 1;
          return;
        }
        console.error('The QR code expired before it was scanned. Showing a new one...');
        start().catch(error => console.error(`Reconnect failed: ${error.message}`));
        return;
      }
      if (status === DisconnectReason.connectionReplaced) {
        console.error('Another What2Read listener took over this WhatsApp connection (status 440). Stopping this one.');
        store.clearListener();
        process.exitCode = 1;
        process.exit();
      }
      const reason = Number.isInteger(status) ? ` (status ${status})` : '';
      if (reconnectAttempts >= 4) {
        console.error(`Connection closed${reason}. Stopped after four retries. Check your connection and try again later.`);
        process.exitCode = 1;
        return;
      }
      reconnectAttempts += 1;
      console.error(`Connection closed${reason}. Reconnecting in ${Math.ceil(delay / 1000)} seconds.`);
      setTimeout(() => {
        start().catch(error => console.error(`Reconnect failed: ${error.message}`));
      }, delay);
      delay = Math.min(delay * 2, 60_000);
    });
  }

  await start();
}
