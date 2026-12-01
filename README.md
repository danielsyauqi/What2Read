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

Setup offers two modes:

- **Focused chats** — capture and expose only the chats or groups you select. This is the default, and existing selections keep this behavior.
- **All chats** — capture and expose messages from all current and future personal chats and groups. You can choose this before pairing, so messages in the initial history sync are eligible for capture. Status updates, broadcast lists and channels are excluded.

On a first run, `connect` also opens setup automatically if you have not chosen a mode. For scripts or a terminal without interactive input, choose explicitly:

```sh
what2read setup all
# Or keep a focused selection:
what2read setup focused
```

`connect` prints a QR code when pairing is needed. On your phone, open **WhatsApp → Linked devices → Link a device** and scan it. Leave `connect` running to capture new messages. For focused mode, wait for chats to appear, then use a second terminal:

```sh
what2read chats
what2read select
```

`select` lets you change the mode and, for focused mode, shows numbered discovered chats. Enter the numbers to permit, separated by commas or spaces, with ranges such as `5-7`; this replaces the old selection. Start with `+` to add to the current selection (`+4 9`) or `-` to remove from it (`-2`). `none` clears it, and Enter keeps your previous focused selection. All mode remembers that selection, so switching back restores it.

In focused mode, you can also use `what2read allow <chat>...` or `what2read deny <chat>...` with one or more chats, each given by its ID or by a name that matches only one chat (for example `what2read allow "Project group" 1203630000@g.us`). If a name matches several chats, nothing changes and the matches are listed with their IDs. `what2read chats <text>` lists only the chats whose name or ID contains the text. A chat must first appear in `chats` before you can allow it. To change individual chats while in all mode, switch to focused mode first. Groups are fetched after pairing; other chats appear as WhatsApp syncs them or new messages arrive.

Changes to the mode or focused selection take effect for both capture and MCP reads without restarting the updated processes. When upgrading from the original selected-chat-only version, restart the listener and the Codex MCP server before changing scope; the new settings format requires the updated code.

Only messages received or synced **while their chat is enabled** are saved. Focused mode saves nothing until chats are selected; all mode includes newly discovered chats automatically. Enabling all chats does not recover previously skipped messages or guarantee complete history. To keep receiving new messages, leave `connect` running (for example in a terminal or a local process manager). The MCP process can read the local archive even when `connect` is stopped.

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
- Chat names/IDs are discovered locally. Message text is archived for selected chats in focused mode, or all personal chats and groups in all mode. Deselecting a chat or switching back to focused mode immediately removes excluded messages from MCP results, though their old local archive remains on disk. To erase old archived data, stop both processes and delete the data directory.
- Text and captions are stored; images, attachments, voice recordings, reactions and quoted-message context are not downloaded or transcribed. Full historical sync is best effort and may be incomplete. WhatsApp may prevent linked devices from accessing restricted chats.
- The archive is a simple NDJSON file, loaded into memory for searches. All mode can grow it much faster than a focused selection; a large account may need database storage and retention controls in a later version.

## Development

```sh
npm run check
```

The tests use synthetic messages and do not connect to WhatsApp.

## License

MIT. See [LICENSE](LICENSE).
