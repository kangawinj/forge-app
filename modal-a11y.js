// Keyboard and screen reader behaviour for every .modal-overlay popup, in one place: it is announced as a dialog,
// focus moves into it, Tab stays inside, Escape presses its close button, and focus goes back where it was.
const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"]),[contenteditable="true"]';
const CLOSE = '.modal-header button.icon-btn, [data-role="imp-cancel"], [data-role="ask-cancel"]';
const stack = []; // open popups, the one on top last
const opener = new WeakMap();
let lastOutside = null;
let titleCount = 0;

document.addEventListener('focusin', e => { if(!e.target.closest?.('.modal-overlay, .ask-overlay')) lastOutside = e.target; });
// something typed in a popup is not thrown away by a stray Escape
const markDirty = e => { const ov = e.target.closest?.('.modal-overlay'); if(ov) ov.dataset.dirty = '1'; };
document.addEventListener('input', markDirty);
document.addEventListener('change', markDirty);

function opened(ov){
  const active = document.activeElement;
  opener.set(ov, active && active !== document.body && !ov.contains(active) ? active : lastOutside);
  delete ov.dataset.dirty;
  const box = ov.querySelector('.modal') || ov.firstElementChild;
  if(!box) return;
  if(!box.getAttribute('role')){
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    const title = box.querySelector('.modal-title');
    if(title){
      if(!title.id) title.id = `dialogTitle${++titleCount}`;
      box.setAttribute('aria-labelledby', title.id);
    }
  }
  // the box itself, not its first field, so a phone does not open its keyboard unasked
  if(!ov.contains(document.activeElement)){
    box.tabIndex = -1;
    box.focus({ preventScroll: true });
  }
}

function closed(ov){
  delete ov.dataset.dirty;
  const back = opener.get(ov);
  const active = document.activeElement;
  if(back?.isConnected && (!active || active === document.body || ov.contains(active))) back.focus({ preventScroll: true });
}

function sync(){
  const open = [...document.querySelectorAll('.modal-overlay.open')];
  for(let i = stack.length - 1; i >= 0; i--){
    if(!open.includes(stack[i])) closed(...stack.splice(i, 1));
  }
  open.filter(ov => !stack.includes(ov)).forEach(ov => { stack.push(ov); opened(ov); });
}
new MutationObserver(sync).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });

document.addEventListener('keydown', e => {
  const top = stack[stack.length - 1];
  if(!top) return;
  if(e.key === 'Tab'){
    const items = [...top.querySelectorAll(FOCUSABLE)].filter(el => el.getClientRects().length);
    if(!items.length) return;
    const first = items[0], last = items[items.length - 1], active = document.activeElement;
    const box = top.querySelector('.modal');
    const behind = active === document.body || !!active.closest?.('#appRoot, #topNavbar');
    if(behind || (e.shiftKey && (active === first || active === box)) || (!e.shiftKey && active === last)){
      e.preventDefault();
      (e.shiftKey ? last : first).focus();
    }
  }else if(e.key === 'Escape' && !e.isComposing){
    // after the other Escape handlers, so a list or menu open inside the popup closes first
    setTimeout(() => {
      if(e.defaultPrevented || stack[stack.length - 1] !== top || !top.classList.contains('open')) return;
      if(top.dataset.dirty && top.id !== 'authConfirmModalOverlay') return;
      top.querySelector(CLOSE)?.click();
    }, 0);
  }
});
