import fs from 'node:fs';
import path from 'node:path';
import makeWASocket, { DisconnectReason, useMultiFileAuthState, Browsers, fetchLatestWaWebVersion } from '@whiskeysockets/baileys';
import pino from 'pino';
import qrcode from 'qrcode-terminal';
import { describeMode } from './setup.js';

const logger = pino({ level: 'silent' });

export async function connect(store) {
  const authDirectory = path.join(store.directory, 'auth');
  fs.mkdirSync(authDirectory, { recursive: true, mode: 0o700 });
  fs.chmodSync(authDirectory, 0o700);
  let delay = 2_000;
  let stopped = false;
  let reconnectAttempts = 0;

  process.once('SIGINT', () => { stopped = true; process.exit(0); });
  process.once('SIGTERM', () => { stopped = true; process.exit(0); });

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
      const status = lastDisconnect?.error?.output?.statusCode;
      if (status === DisconnectReason.loggedOut) {
        console.error('WhatsApp unlinked this device. Run `what2read connect` to pair again.');
        process.exitCode = 1;
        return;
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
