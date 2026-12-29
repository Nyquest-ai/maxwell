'use strict';
// Shown once after Maxwell starts a new version. Update with each release.
module.exports = {
  version: '0.99.0',
  items: [
    "Ask before secret files. When Antigravity, OpenCode or an ACP agent you added wants to read, search or change a file such as .env, .npmrc, an SSH key or a .pem, Maxwell shows a Secret file card first, in the chat, on the Board and in Telegram. Nothing is read until you choose Allow once.",
    "Your other chats, on request. In a project, Codex, Claude Code and the OpenAI, Claude and Grok API assistants can look up your other chats there by title and ask to read one. A Share another chat card shows which chat and why, and nothing of it is sent until you choose Share chat. Settings can turn this off.",
    "The cost before you send. For OpenAI, Claude, Grok, Gemini and Nyquest API chats, Preview context now shows about what sending will cost for the model you picked, using your custom prices in Spending.",
    "A context meter for API chats. After a reply, the line under the message box shows how full the model's context is when the provider lists the model's size (Claude, Grok and others), and for a local model against the size set in Settings.",
    "Add any coding agent that speaks ACP. Connections → Add an ACP agent picks one from the ACP Registry (downloaded and checked against its SHA-256, or run with npx or uvx) or takes a program you already have. Up to three show as assistants and run like OpenCode: in the chat's folder, with its access and Maxwell's approval cards.",
    "Knowledge folders. In Shared context (or Ctrl + K), pick a folder of reference files for a project: specs, notes, manuals, PDFs or Office files. Codex, Claude Code and the OpenAI, Claude and Grok API assistants can search it on this PC, read from it and cite file and lines. Only the passages they ask for are sent.",
    "MCP tool pages. When an MCP server's tool comes with its own page (MCP Apps), Plugins & MCP offers Open page. It opens in a separate window that can't reach Maxwell, your files or other sites, and asks you before it runs a tool or opens a link.",
    "Your agents from your phone. With tasks from Telegram on, /board lists every chat that needs you, is working or is ready to review, with Stop, Reply and Diff buttons, and /steer 2 adds to a running reply. Reply text and diffs from other chats go to Telegram only if you turn on sharing."
  ]
};
