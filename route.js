// The address bar says which page is open (#/projects, #/projects/<id>, #/recipe/<id> ...), so that the browser's and the
// phone's Back button steps through Forge's own pages, a reload stays on the same page and a copied address opens that page.
// A "place" is { view: mainFeatureView, recipeId, projectId }; app.js knows how to read and show one.
const PAGES = {
  recipesList: 'recipes', compare: 'compare', materials: 'ingredients', productList: 'products', sampleSubmissions: 'samples',
  memos: 'memo', refLists: 'lists', projects: 'projects', trials: 'evaluation', bdPricing: 'pricing', dataCheck: 'data-check',
  seriesMigration: 'series'
};

import { tell } from './dialogs.js';

// "Copy link": the address of one page, for pasting into a chat or an email (the installed phone app has no address bar)
let toastTimer = null;
export function copyPlaceLink(place){
  const link = location.origin + location.pathname + placeHash(place);
  const byHand = () => tell(link, { title: 'Copy this link' });
  if(!navigator.clipboard) return byHand();
  navigator.clipboard.writeText(link).then(() => {
    document.getElementById('linkToast')?.remove();
    clearTimeout(toastTimer);
    const bar = document.createElement('div');
    bar.id = 'linkToast';
    bar.className = 'proj-undo-toast';
    bar.setAttribute('role', 'status');
    bar.textContent = 'Link copied';
    document.body.appendChild(bar);
    toastTimer = setTimeout(() => bar.remove(), 2500);
  }, byHand);
}

export function placeHash({ view, recipeId, projectId }){
  const withId = (page, id) => `#/${page}${id ? `/${encodeURIComponent(id)}` : ''}`;
  if(!view) return recipeId ? withId('recipe', recipeId) : '#/home';
  return PAGES[view] ? withId(PAGES[view], view === 'projects' ? projectId : '') : '#/home';
}

export function placeOf(hash){
  const m = /^#\/([a-z-]+)(?:\/([^/?]+))?$/.exec(hash || '');
  if(!m) return null;
  let id = '';
  try{ id = m[2] ? decodeURIComponent(m[2]) : ''; }catch(e){ return null; }
  if(m[1] === 'home') return { view: null, recipeId: '', projectId: '' };
  if(m[1] === 'recipe') return id ? { view: null, recipeId: id, projectId: '' } : null;
  const view = Object.keys(PAGES).find(k => PAGES[k] === m[1]);
  return view ? { view, recipeId: '', projectId: view === 'projects' ? id : '' } : null;
}

// the address the app was opened with, used once after signing in
let openedWith = location.hash;
export function takeLinkedPlace(){
  const place = placeOf(openedWith);
  openedWith = '';
  return place;
}

let here = null, started = false, replacing = false, queued = false;

function write(){
  queued = false;
  if(!here || !document.body.classList.contains('in-app')) return;
  const hash = placeHash(here());
  if(hash !== location.hash) history[started && !replacing ? 'pushState' : 'replaceState'](null, '', hash);
  started = true;
}
// call after anything that may have changed the page; one step in the history however many times it is called in one go
export function syncRoute(){
  if(queued) return;
  queued = true;
  queueMicrotask(write);
}
// on signing out: the next person starts at their own page
export function clearRoute(){
  history.replaceState(null, '', location.pathname + location.search);
}

// read(): the place on screen. go(place, stay): show it; stay() puts the address back when the page is not to be left yet.
export function initRoute(read, go){
  here = read;
  history.scrollRestoration = 'manual';
  const scrolled = new Map();   // where each page was left, for coming back to it
  window.addEventListener('scroll', () => { if(!queued) scrolled.set(location.hash, window.scrollY); }, { passive: true });
  window.addEventListener('popstate', () => {
    if(!document.body.classList.contains('in-app')) return;
    const place = placeOf(location.hash), from = placeHash(here());
    if(!place || location.hash === from){ replacing = true; write(); replacing = false; return; }
    const y = scrolled.get(location.hash) || 0;
    let stayed = false;
    replacing = true;
    go(place, () => { stayed = true; history.pushState(null, '', from); });
    write();
    replacing = false;
    if(!stayed) window.scrollTo(0, y);
  });
}
