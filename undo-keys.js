// Ctrl+Z (Cmd+Z on a Mac) takes back the table edits made here, newest first, while their table is on screen. While typing in
// a box it stays the browser's own undo. The list lasts until the page is reloaded.
const stack = [];

// undo() puts things back (and says for itself if it cannot); visible() says whether its table is on screen
export function rememberUndo(undo, visible){
  const entry = {
    visible,
    run(){   // once only, whether from Ctrl+Z or from an Undo button
      const i = stack.indexOf(entry);
      if(i < 0) return;
      stack.splice(i, 1);
      undo();
    }
  };
  stack.push(entry);
  if(stack.length > 30) stack.shift();
  return entry;
}

document.addEventListener('keydown', e => {
  // e.code, not e.key: with a Thai keyboard layout the key types a Thai letter
  if(e.code !== 'KeyZ' || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.defaultPrevented) return;
  if(e.target.closest?.('input:not([type="checkbox"]):not([type="radio"]), textarea, select, [contenteditable="true"]')) return;
  if(document.querySelector('.modal-overlay.open, .pcf-pop, .ask-overlay')) return;
  const entry = [...stack].reverse().find(x => x.visible());
  if(!entry) return;
  e.preventDefault();
  entry.run();
});
