<h1 align="center"><img src="assets/what2read-logo.svg" alt="" width="48" height="48"> What2Read</h1>

A small, local WhatsApp reader for Codex. Choose focused chats or all chats in a terminal, pair a linked device, then let Codex list, read and search the enabled chats through MCP.

This is an early, unofficial tool built on [Baileys](https://github.com/WhiskeySockets/Baileys). It is not affiliated with WhatsApp or Meta. WhatsApp may change its linked-device protocol or restrict an account. Use it only for chats you are allowed to access, and review client confidentiality rules before sharing message content with an AI service.

## Requirements

- Node.js 24 or newer
- A WhatsApp account that can link a desktop device
- Codex with a local stdio MCP configuration

## Install

Clone this repository on the computer that runs Codex and has access to your WhatsApp account:

```sh
git clone https://github.com/danielsyauqi/What2Read.git
cd What2Read
npm ci
npm link
```

Choose your message scope, then run the listener:

```sh
what2read setup
what2read connect
```

Setup asks two things:

- **Which chats Codex can read** — *focused chats* (only the chats or groups you pick; the default) or *all chats* (every current and future personal chat and group; status updates, broadcast lists and channels are excluded).
- **Whether to save every chat on this computer** — saving every chat keeps its messages locally, like WhatsApp Web, so you can share a chat with Codex later without missing what came before. Codex still reads only the chats you chose. Answer before pairing: WhatsApp sends its history sync only when a device is first linked.

On a first run, `connect` also opens setup automatically if you have not chosen a mode. For scripts or a terminal without interactive input, choose explicitly:

```sh
what2read setup focused   # or: what2read setup all
what2read save all        # or: what2read save shared
```

`connect` prints a QR code when pairing is needed. On your phone, open **WhatsApp → Linked devices → Link a device** and scan it. Leave `connect` running to keep saving new messages. Once chats appear, use a second terminal.

### Choose chats

```sh
what2read select
```

In a terminal, `select` opens a picker: type to filter chats by name or ID, move with ↑/↓, tick or untick a chat with **Tab**, tick every shown chat with **Ctrl-A**, and save with **Enter** (**Esc** cancels). Spaces type into the filter, so names such as "Abraham Ooi" work. Without a terminal, `select` shows numbered chats instead: enter numbers or ranges (`1,3 5-7`) to replace the selection, `+4 9` to add, `-2` to remove, or `none`.

You can also change chats directly with one or more IDs or unique names, and list chats matching some text:

```sh
what2read allow "Project group" 1203630000@g.us
what2read deny "Old group"
what2read chats project
```

If a name matches several chats, nothing changes and the matches are listed with their IDs. To change individual chats while in all mode, switch to focused mode first. Groups are fetched after pairing; other chats appear as WhatsApp syncs them or new messages arrive.

### Search and read

```sh
what2read search "bank login" --since 2026-11-01
what2read search invoice --chat "Project group" --limit 20
what2read read "Project group"
```

`search` lists matching messages newest first; `read` shows a chat's messages oldest first. Both cover the chats Codex can read; add `--all` to include every saved chat for your own lookups. (Local files are readable by any program you run, so treat `--all` as your own view, not a security boundary.)

### Older messages

```sh
what2read history "Project group"
```

With `connect` running, `history` asks your phone for up to 50 messages older than the earliest saved one in that chat, like scrolling up in WhatsApp Web. Run it again to go further back. Your phone must be online, and WhatsApp decides how much it sends.

Changes to the mode, chats or save setting take effect for both saving and MCP reads without restarting. When upgrading from an older version, restart the listener and the Codex MCP server.

Only messages received or synced **while saved** are kept; turning saving on later does not recover skipped messages, though `history` can ask for some of them. The MCP process can read the local archive even when `connect` is stopped.

## Connect Codex

From the `What2Read` directory, register the local MCP server with Codex. On macOS or Linux:

```sh
codex mcp add what2read -- node "$(pwd)/src/cli.js" mcp
```

On Windows PowerShell:

```powershell
$cli = (Resolve-Path .\src\cli.js).Path
codex mcp add what2read -- node $cli mcp
```

Run `codex mcp get what2read` to check the registration. Restart Codex so it loads the server. Then ask, for example: “List my selected WhatsApp chats,” or “Search my selected UAT group for reports about bill categories.” In all mode, you can also ask “Search all my captured chats for bank account requests.” The MCP server offers `selected_chats`, `read_messages`, and `search_messages`. `selected_chats` lists the focused selection or all discovered chats, depending on your mode; read and search use the same scope. If you move the repository later, register it again from its new location.

The MCP server only opens local data files. It never opens a WhatsApp connection, and it has no send or mark-as-read tools. The separate `connect` process uses an unofficial linked-device protocol, so its underlying network behaviour cannot be guaranteed to be completely passive.

## Privacy and limits

- Everything is stored locally, unencrypted, under `~/.local/share/what2read` by default. Set `WHAT2READ_DATA_DIR` to use a different location. The auth directory and data files should stay private; do not add them to a repository or backup them into a public location.
- Chat names/IDs are discovered locally. Message text is archived for the chats Codex can read, or for every personal chat and group when saving every chat is on. Deselecting a chat or switching back to focused mode immediately removes excluded messages from MCP results, though their local archive remains on disk. To erase archived data, stop both processes and delete the data directory.
- Text and captions are stored; images, attachments, voice recordings, reactions and quoted-message context are not downloaded or transcribed. Full historical sync is best effort and may be incomplete. WhatsApp may prevent linked devices from accessing restricted chats.
- The archive is a simple NDJSON file, loaded into memory for searches. Saving every chat (or all mode) can grow it much faster than a focused selection; a large account may need database storage and retention controls in a later version.

## Development

```sh
npm run check
```

The tests use synthetic messages and do not connect to WhatsApp.

## License

MIT. See [LICENSE](LICENSE).
