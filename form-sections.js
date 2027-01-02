// Long forms are split into <details class="form-sec">: each heading says how many of its fields are filled in.
const filled = field => [...field.querySelectorAll('input:not([type=button]):not([type=hidden]), select, textarea')]
  .some(c => c.type === 'checkbox' || c.type === 'radio' ? c.checked : c.value.trim() !== '');
function count(){
  document.querySelectorAll('details.form-sec').forEach(sec => {
    const fields = [...sec.querySelectorAll('.field')].filter(f => !f.parentElement.closest('.field'));
    const text = `${fields.filter(filled).length} / ${fields.length}`;
    const head = sec.querySelector(':scope > summary');
    if(head.dataset.count !== text) head.dataset.count = text;
  });
}
let queued = false;
function queue(){
  if(queued) return;
  queued = true;
  requestAnimationFrame(() => { queued = false; count(); });
}
new MutationObserver(queue).observe(document.documentElement, { childList: true, subtree: true });
['input', 'change'].forEach(type => document.addEventListener(type, queue, true));
document.addEventListener('click', () => setTimeout(queue, 50), true);   // Edit fills the boxes without an input event
