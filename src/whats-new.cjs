'use strict';
// Shown once after Maxwell starts a new version. Update with each release.
module.exports = {
  version: '0.93.2',
  items: [
    "A browser your assistants can use. Codex, Claude Code and the OpenAI, Claude and Grok API assistants can now open web pages in a Maxwell browser panel beside the chat, read them, click, type, scroll and (Codex and Claude Code) take screenshots, while you watch. Local dev servers and sites you name in your message open at once (0.93.1: \"open google\" just opens it); any other site asks you first in the chat. It has its own private session, none of your sign-ins, and Pause, Close and Allow site are always yours. Ctrl + K → Assistant browser opens it; Settings can turn it off.",
    "A new look for Setup and updates. Setup is now a dark Maxwell window: one page with Install, then a progress bar. An update shows only a small card, Updating Maxwell to x.y.z, while Maxwell closes, installs and reopens where you were, and Maxwell itself says Updating… before it closes.",
    "Know your version, update in one click. The version you run is shown small under the Maxwell name (click it for Updates). Maxwell now checks for updates when it starts and every 6 hours while it keeps running, and an Update to … pill appears in the top bar when one is out: one click downloads, verifies, installs and reopens Maxwell where you were.",
    "Ask from any app. Ctrl + Alt + M now opens Quick entry, a small box over whatever you are doing, as in the Claude app: type, press Enter, and it goes to a new chat in Maxwell (tick Temporary chat for a temporary one). It is also on the Maxwell icon's menu. Settings can make the shortcut open the full window instead.",
    "Bookmarks, tags and export. Bookmark a message with the button under a reply or by right-clicking it, and Ctrl + K finds every bookmark across your chats. Right-click a chat → Tags… to tag it; the Chats panel shows #tags, finds them in its filter and groups by them with the Tags sort. Export a chat as a web page or a PDF, not only Markdown: right-click it → Export.",
    "The Maxwell icon shows what is happening: a green dot while replies run, amber when a chat waits for your approval.",
    "Maxwell keeps running, like the Claude and Codex apps. Closing the window leaves Maxwell in the notification area as a small icon, so replies, scheduled tasks and Telegram carry on. Click the icon to open it; right-click for your chats, New chat and Quit Maxwell. Ctrl + Q also quits. To have closing quit instead, turn off Keep Maxwell running in Settings.",
    "Temporary chats and a context meter. Ctrl + Shift + N opens a chat that is never listed or searched and is deleted when you leave it (Keep this chat keeps it). Under the message box, a meter shows how full Codex's, Claude Code's, Antigravity's and OpenCode's context is. PDFs as documents now reach Antigravity and OpenCode, Usage shows OpenCode's own totals, and Ctrl + / lists every shortcut.",
  ]
};
