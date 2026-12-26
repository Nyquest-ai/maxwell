'use strict';
// Bookmarks on messages and tags on chats (0.91).
// A bookmark is turn.bookmarked === true. Tags are short labels on a chat,
// shown in the Chats panel, matched by its filter and grouped by its Tags sort.

const MAX_TAGS = 10, TAG_LENGTH = 30, MAX_BOOKMARKS = 300;

// Clean a list of tags: trim, drop a leading #, fold spaces, no control
// characters, at most 30 characters each, no duplicates (ignoring case), at most 10.
function cleanTags(list) {
  if (!Array.isArray(list)) return [];
  const out = [], seen = new Set();
  for (const raw of list) {
    if (typeof raw !== 'string') continue;
    const tag = raw.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/^\s*#+/, '').replace(/\s+/g, ' ').trim().slice(0, TAG_LENGTH).trim();
    const key = tag.toLowerCase();
    if (!tag || seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
    if (out.length >= MAX_TAGS) break;
  }
  return out;
}

// Split what the user typed ("work, #ideas  later") into tags.
function parseTags(text) {
  return cleanTags(String(text || '').split(/[,\n]/));
}

// Bookmarked messages across chats, newest chat first, for Ctrl+K.
function bookmarks(threads, limit = MAX_BOOKMARKS) {
  const out = [];
  for (const t of threads || []) {
    if (t.temporary) continue;
    (t.turns || []).forEach((turn, index) => {
      if (turn?.bookmarked !== true || out.length >= limit) return;
      const text = String(turn.question || turn.answer || '').replace(/\s+/g, ' ').trim();
      out.push({ uuid: t.uuid, index, title: String(t.title || 'Chat').slice(0, 120), text: text.slice(0, 160), at: turn.at || 0 });
    });
  }
  return out;
}

// Sanitize a restored profile: only true bookmarks, only clean tags.
function restore(db) {
  for (const t of db.threads || []) {
    if (t.tags !== undefined) { const tags = cleanTags(t.tags); if (tags.length) t.tags = tags; else delete t.tags; }
    for (const turn of t.turns || []) if (turn && turn.bookmarked !== undefined && turn.bookmarked !== true) delete turn.bookmarked;
  }
}

module.exports = { MAX_TAGS, TAG_LENGTH, MAX_BOOKMARKS, cleanTags, parseTags, bookmarks, restore };
