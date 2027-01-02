'use strict';
// Shown once after Maxwell starts a new version. Update with each release.
module.exports = {
  version: '1.3.0',
  items: [
    "Maxwell 1.3.0: From the plan: a composer Swarm button (the sidebar button, Ctrl+G, `/swarm` and Ctrl+K cover it); Retry screenshots after Chromium’s UnknownVizError in UI tests; UI test native-smoke failed once on GitHub and passed on a re-run.",
    "Maxwell 1.2.2: Raise test coverage of src/film-mix.cjs (20.9% of 277 lines); UI test web-generate-smoke fails; UI test native-smoke fails; UI test viewer-smoke fails; UI test agent-browser-smoke fails.",
    "Maxwell 1.2.1: Raise test coverage of src/gemini-page.cjs (38.3% of 665 lines); Raise test coverage of src/mcp-apps.cjs (44.4% of 180 lines); Raise test coverage of src/gemini-reference.cjs (44.8% of 134 lines).",
    "Maxwell 1.2.0: Live check: the first real update from 0.47.0 to the next release; Issue #2: Linux: \"Maxwell hit an unexpected error\" when a chat starts running (tray status dot is an .ico); Issue #5: Linux: the tray icon's menu never opens, so Quit Maxwell cannot be reached from the tray.",
    "Each assistant's own files, from the side panel. Under Assistants, Claude Code on this PC shows its memory (the notes it writes itself), rules, subagents, commands and settings, and the same for Codex, Antigravity, OpenCode and Grok Build. Edit, add and delete them in one window; settings stay read-only with keys hidden.",
    "Maxwell 1.0 runs on Windows, macOS and Linux. The same app, assistants and tools on each, with your profile encrypted by Windows, the macOS keychain or your Linux keyring. Install it on your other computers from the latest release on GitHub.",
    "Ask before secret files. When Antigravity, OpenCode or an ACP agent you added wants to read, search or change a file such as .env, .npmrc, an SSH key or a .pem, Maxwell shows a Secret file card first, in the chat, on the Board and in Telegram. Nothing is read until you choose Allow once.",
    "Your other chats, on request. In a project, Codex, Claude Code and the OpenAI, Claude and Grok API assistants can look up your other chats there by title and ask to read one. A Share another chat card shows which chat and why, and nothing of it is sent until you choose Share chat. Settings can turn this off."
  ]
};
