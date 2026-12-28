'use strict';
// Shown once after Maxwell starts a new version. Update with each release.
module.exports = {
  version: '0.95.0',
  items: [
    "Memory that follows you. Codex, Claude Code and the OpenAI, Claude and Grok API assistants can propose a note for this project or for every chat, and each one waits for you to choose Remember. Once saved, every assistant in Maxwell knows it, whichever one learned it. Settings can turn this off.",
    "Instruction files in one place. In Shared context (or Ctrl + K), Instruction files shows AGENTS.md, CLAUDE.md, GEMINI.md and MAXWELL.md side by side, says which assistants read each, and never overwrites a file that changed since you opened it.",
    "Comment and Take over in the Maxwell browser. Comment: click part of a page and a picture of it goes into your message with your comment. Take over: use the page yourself while the assistant waits, then Hand back. What you type into a page is never shown to the assistant.",
    "The Board: every agent at a glance. Ctrl + B (or Board on the left, or the Maxwell icon's menu) shows every chat in four columns: Needs you, Working, Ready to review and Done, with the assistant, project, branch, time, files changed and cost. Allow or decline approvals, steer or stop replies and open branches right from the cards.",
    "Steer a running reply. With Claude Code and OpenCode, press Enter (or Steer) while they work and your message goes into the reply they are writing, without stopping it. It shows under your question as Added while it was working. With the other assistants, Enter still sends next.",
    "Pull requests from a branch, and clearer alerts. In a chat's branch, Open pull request… asks first, then commits, pushes only that branch and opens the pull request with GitHub CLI, or opens GitHub to finish it. Approval notifications now say what kind of action is waiting and remind you once before it expires.",
    "A browser your assistants can use. Codex, Claude Code and the OpenAI, Claude and Grok API assistants can now open web pages in a Maxwell browser panel beside the chat, read them, click, type, scroll and (Codex and Claude Code) take screenshots, while you watch. Local dev servers and sites you name in your message open at once (0.93.1: \"open google\" just opens it); any other site asks you first in the chat. It has its own private session, none of your sign-ins, and Pause, Close and Allow site are always yours. Ctrl + K → Assistant browser opens it; Settings can turn it off.",
    "A new look for Setup and updates. Setup is now a dark Maxwell window: one page with Install, then a progress bar. An update shows only a small card, Updating Maxwell to x.y.z, while Maxwell closes, installs and reopens where you were, and Maxwell itself says Updating… before it closes.",
  ]
};
