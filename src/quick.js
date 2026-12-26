'use strict';
// Quick entry box (0.91). Enter sends to a new chat in Maxwell; Esc closes.
const text = document.getElementById('text'), temporary = document.getElementById('temporary');
window.quickBridge.onShow(info => {
  document.documentElement.dataset.theme = info.dark ? 'dark' : 'light';
  document.documentElement.style.setProperty('--bg', info.background);
  document.documentElement.style.setProperty('--accent', info.accent);
  document.getElementById('who').textContent = 'New chat with ' + info.assistant;
  document.getElementById('mark').src = 'marks/' + info.mark + '.png';
  temporary.checked = false;
  text.value = '';
  text.focus();
});
text.addEventListener('keydown', e => {
  if (e.key === 'Escape') { e.preventDefault(); window.quickBridge.cancel(); }
  else if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    if (text.value.trim()) window.quickBridge.submit(text.value, temporary.checked);
  }
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') window.quickBridge.cancel(); });
document.getElementById('open').addEventListener('click', () => window.quickBridge.open());
document.getElementById('quick').addEventListener('submit', e => e.preventDefault());
