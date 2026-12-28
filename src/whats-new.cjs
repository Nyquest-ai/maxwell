'use strict';
// Shown once after Maxwell starts a new version. Update with each release.
module.exports = {
  version: '0.96.0',
  items: [
    "Your agents from your phone. With tasks from Telegram on, /board lists every chat that needs you, is working or is ready to review, with Stop, Reply and Diff buttons, and /steer 2 adds to a running reply. Reply text and diffs from other chats go to Telegram only if you turn on sharing.",
    "A daily digest on Telegram. Pick a time in Settings → Telegram, and Maxwell sends what finished, what failed, what waits for you and what it cost. /digest sends one now.",
    "Nothing lost in a crash. If Maxwell is killed mid-reply, the reply written so far, your question, drafts and open tabs come back. Stopping a reply keeps its text too, and Maxwell.exe now refuses to start with changed app files.",
    "Quieter updates. Updating no longer opens a Windows Terminal window: you see only the Updating Maxwell card, then Maxwell reopens where you were (0.95.1).",
    "Memory that follows you. Codex, Claude Code and the OpenAI, Claude and Grok API assistants can propose a note for this project or for every chat, and each one waits for you to choose Remember. Once saved, every assistant in Maxwell knows it, whichever one learned it. Settings can turn this off.",
    "Instruction files in one place. In Shared context (or Ctrl + K), Instruction files shows AGENTS.md, CLAUDE.md, GEMINI.md and MAXWELL.md side by side, says which assistants read each, and never overwrites a file that changed since you opened it.",
    "Comment and Take over in the Maxwell browser. Comment: click part of a page and a picture of it goes into your message with your comment. Take over: use the page yourself while the assistant waits, then Hand back. What you type into a page is never shown to the assistant.",
    "The Board: every agent at a glance. Ctrl + B (or Board on the left, or the Maxwell icon's menu) shows every chat in four columns: Needs you, Working, Ready to review and Done, with the assistant, project, branch, time, files changed and cost. Allow or decline approvals, steer or stop replies and open branches right from the cards."
  ]
};
