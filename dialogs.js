// The app's own pop-ups, in place of the browser's alert(), confirm() and prompt().
// All return a promise. Unlike the browser's boxes they do not stop the page: live updates keep arriving while a
// pop-up is open, so a caller that holds a record should look it up again after waiting. tell() need not be awaited,
// unless what follows has to happen after the person has read it.
let open = null;                 // the pop-up on screen
const waiting = [];

// true = the main button, false = cancelled
export function askConfirm(message, { title = 'Please confirm', ok = 'OK', cancel = 'Cancel', danger = false } = {}){
  return ask({ title, message, ok, cancel, danger }).then(answer => answer !== null);
}
// the typed text, or null = cancelled (the same answers prompt() gave)
export function askText(message, value = '', { title = 'Enter a value', ok = 'Save' } = {}){
  return ask({ title, message, ok, cancel: 'Cancel', value: String(value ?? '') });
}

// a notice with one button; the promise resolves when it is closed
export function tell(message, { title } = {}){
  const text = String(message);
  const same = [open?.q, ...waiting].find(q => q?.closed && q.message === text);   // the same notice is not stacked twice
  if(same) return same.closed;
  const q = { title: title || noticeTitle(text), message: text, ok: 'OK', cancel: null };
  q.closed = ask(q).then(() => {});
  return q.closed;
}
// a heading that says what kind of notice it is, read from its wording
function noticeTitle(text){
  if(/^(done\b|fixed\.|created trial|migrated|(im|ex)port (successful|finished)|added \d+ recipe)/i.test(text)) return 'Done';
  const verb = text.match(/(?:could not|failed to) (?!be\b)(\w+)/i);
  if(verb) return `Could not ${verb[1].toLowerCase()}`;
  if(/\b(failed|cannot|can't|could not)\b/i.test(text)) return 'That did not work';
  if(/^(please|enter|select|choose|pick|type|add|fill)\b|\b(at least|up to|required|first|already|must)\b/i.test(text)) return 'Check and try again';
  return 'Notice';
}

function ask(q){
  return new Promise(resolve => {
    q.resolve = resolve;
    waiting.push(q);
    if(!open) next();
  });
}

function next(){
  const q = waiting.shift();
  if(!q) return;
  let back = document.activeElement;
  const typed = q.value !== undefined;
  const el = document.createElement('div');
  el.className = 'ask-overlay';
  el.innerHTML = `
    <div class="ask" role="${typed ? 'dialog' : 'alertdialog'}" aria-modal="true" aria-labelledby="askTitle" aria-describedby="askMessage">
      <div class="ask-head"><h2 id="askTitle"></h2><button type="button" class="ask-x" data-ask="no" aria-label="Close">✕</button></div>
      <div class="ask-body">
        <p id="askMessage"></p>
        ${typed ? '<input type="text" class="ask-input" aria-labelledby="askTitle" autocomplete="off" spellcheck="false">' : ''}
      </div>
      <div class="ask-foot">
        ${q.cancel === null ? '' : '<button type="button" class="btn" data-ask="no"></button>'}
        <button type="button" class="btn ${q.danger ? 'ask-danger' : 'btn-primary'}" data-ask="yes"></button>
      </div>
    </div>`;
  el.querySelector('#askTitle').textContent = q.title;
  el.querySelector('#askMessage').textContent = q.message;
  const no = el.querySelector('.ask-foot [data-ask="no"]');
  const yes = el.querySelector('[data-ask="yes"]');
  const field = el.querySelector('.ask-input');
  if(no) no.textContent = q.cancel;
  yes.textContent = q.ok;
  if(field) field.value = q.value;
  document.body.appendChild(el);

  open = {
    q,
    el,
    finish(ok){
      const answer = ok ? (field ? field.value : true) : null;
      el.remove();
      open = null;
      if(back?.isConnected) back.focus?.({ preventScroll: true });
      q.resolve(answer);
      next();
    }
  };
  // after the key or click that opened it has finished, so that it cannot press a button here
  setTimeout(() => {
    if(!el.isConnected) return;
    // code after a tell() may have moved the cursor to the field to correct: that is where it goes back to
    if(!el.contains(document.activeElement)) back = document.activeElement;
    if(field){ field.focus(); field.select(); }
    else (q.danger && no ? no : yes).focus();       // Enter on a pop-up that removes something cancels it
  }, 0);
}

// While a pop-up is open, clicks and keys reach nothing else -- as with the browser's own boxes, pages behind it
// (menus that close on an outside click, keyboard shortcuts) do not see them. Registered on window in the capture
// phase, ahead of the listeners on document.
function guard(e){
  if(!open) return;
  const inside = open.el.contains(e.target);
  if(!inside && !e.isTrusted) return;          // code of the page clicking something of its own
  e.stopImmediatePropagation();
  if(e.type === 'click'){
    const button = inside && e.target.closest('[data-ask]');
    if(button) open.finish(button.dataset.ask === 'yes');
    else if(!inside) e.preventDefault();
  }else if(e.type === 'keydown'){
    if(e.key === 'Escape'){ e.preventDefault(); open.finish(false); }
    else if(e.key === 'Tab'){
      e.preventDefault();
      const stops = [...open.el.querySelectorAll('input, button')];
      const at = stops.indexOf(document.activeElement);
      stops[(at + (e.shiftKey ? -1 : 1) + stops.length) % stops.length].focus();
    }
    else if(e.key === 'Enter' && e.repeat) e.preventDefault();
    else if(e.key === 'Enter' && e.target.classList?.contains('ask-input')){
      if(!e.isComposing){ e.preventDefault(); open.finish(true); }
    }
    else if(!inside) e.preventDefault();
  }
}
['click', 'dblclick', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'contextmenu', 'keydown', 'keyup', 'keypress']
  .forEach(type => window.addEventListener(type, guard, true));
// Back button: the page the question was about is gone
window.addEventListener('popstate', () => { while(open) open.finish(false); });
