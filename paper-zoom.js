// Print previews keep the width of real paper, so they look like the print. On a screen narrower than the paper the whole
// page is shown small; the button (or a tap on the page) makes it big enough to read, and it can then be moved around.
//   scroller: the element that scrolls, sheet: the paper, button: hidden while the paper fits, paper: its width in px, large: zoom to read at
// Returns a function that stops it (call it when the preview closes).
export function paperZoom({ scroller, sheet, button, paper, large }){
  let isLarge = false;
  const show = point => {
    const fit = Math.min(1, (scroller.clientWidth - 24) / paper);
    const fits = fit > 0.95;
    if(fits) isLarge = false;
    const before = sheet.getBoundingClientRect();
    sheet.style.zoom = isLarge ? large : fits ? 1 : fit;
    button.hidden = fits;
    button.textContent = isLarge ? 'Whole page' : 'Enlarge';
    if(!isLarge) scroller.scrollLeft = 0;
    if(!point){ scroller.scrollTop *= sheet.getBoundingClientRect().height / before.height; return; }
    const after = sheet.getBoundingClientRect();                 // keep the tapped spot in the middle
    if(isLarge) scroller.scrollLeft += after.left + (point.x - before.left) / before.width * after.width - scroller.clientWidth / 2;
    scroller.scrollTop += after.top + (point.y - before.top) / before.height * after.height - scroller.clientHeight / 2;
  };
  const toggle = point => { isLarge = !isLarge; show(point); };
  const onResize = () => show();
  button.addEventListener('click', () => toggle());
  sheet.addEventListener('click', e => { if(!button.hidden) toggle({ x: e.clientX, y: e.clientY }); });
  window.addEventListener('resize', onResize);
  show();
  return () => window.removeEventListener('resize', onResize);
}
