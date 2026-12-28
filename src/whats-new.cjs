'use strict';
// Shown once after Maxwell starts a new version. Update with each release.
module.exports = {
  version: '0.97.0',
  items: [
    "Add any coding agent that speaks ACP. Connections → Add an ACP agent picks one from the ACP Registry (downloaded and checked against its SHA-256, or run with npx or uvx) or takes a program you already have. Up to three show as assistants and run like OpenCode: in the chat's folder, with its access and Maxwell's approval cards.",
    "Knowledge folders. In Shared context (or Ctrl + K), pick a folder of reference files for a project: specs, notes, manuals, PDFs or Office files. Codex, Claude Code and the OpenAI, Claude and Grok API assistants can search it on this PC, read from it and cite file and lines. Only the passages they ask for are sent.",
    "MCP tool pages. When an MCP server's tool comes with its own page (MCP Apps), Plugins & MCP offers Open page. It opens in a separate window that can't reach Maxwell, your files or other sites, and asks you before it runs a tool or opens a link.",
    "Your agents from your phone. With tasks from Telegram on, /board lists every chat that needs you, is working or is ready to review, with Stop, Reply and Diff buttons, and /steer 2 adds to a running reply. Reply text and diffs from other chats go to Telegram only if you turn on sharing.",
    "A daily digest on Telegram. Pick a time in Settings → Telegram, and Maxwell sends what finished, what failed, what waits for you and what it cost. /digest sends one now.",
    "Nothing lost in a crash. If Maxwell is killed mid-reply, the reply written so far, your question, drafts and open tabs come back. Stopping a reply keeps its text too, and Maxwell.exe now refuses to start with changed app files.",
    "Quieter updates. Updating no longer opens a Windows Terminal window: you see only the Updating Maxwell card, then Maxwell reopens where you were (0.95.1).",
    "Memory that follows you. Codex, Claude Code and the OpenAI, Claude and Grok API assistants can propose a note for this project or for every chat, and each one waits for you to choose Remember. Once saved, every assistant in Maxwell knows it, whichever one learned it. Settings can turn this off."
  ]
};
