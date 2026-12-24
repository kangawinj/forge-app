// Print previews keep the width of real paper, so they look like the print. On a screen narrower than the paper the whole
// page is shown small; the button (or a tap on the page) makes it big enough to read, and it can then be moved around.
//   scroller: the element that scrolls, sheet: the paper, button: hidden while the paper fits, paper: its width in px, large: size to read at
// The sheet is laid out at its real size and only drawn smaller (a transform, not the CSS zoom: on an iPhone zoom lays the page
// out again, which drops the thin table lines and moves the text). A holder around it takes the drawn size.
// Returns a function that stops it (call it when the preview closes).
export function paperZoom({ scroller, sheet, button, paper, large }){
  const holder = document.createElement('div');
  holder.className = 'paper-holder';
  sheet.replaceWith(holder);
  holder.append(sheet);
  let isLarge = false, size = 1;
  const fitHolder = () => {
    holder.style.width = size === 1 ? '' : paper * size + 'px';
    holder.style.height = size === 1 ? '' : sheet.offsetHeight * size + 'px';
  };
  const show = point => {
    const fit = Math.min(1, (scroller.clientWidth - 24) / paper);
    const fits = fit > 0.95;
    if(fits) isLarge = false;
    const before = sheet.getBoundingClientRect();
    size = isLarge ? large : fits ? 1 : fit;
    sheet.style.transform = size === 1 ? '' : `scale(${size})`;
    sheet.style.margin = size === 1 ? '' : '0';         // it starts at the holder's corner while it is drawn at another size
    fitHolder();
    button.hidden = fits;
    button.textContent = isLarge ? 'Whole page' : 'Enlarge';
    if(!isLarge) scroller.scrollLeft = 0;
    const after = sheet.getBoundingClientRect();
    if(!point){ scroller.scrollTop *= after.height / before.height; return; }
    // keep the tapped spot in the middle
    if(isLarge) scroller.scrollLeft += after.left + (point.x - before.left) / before.width * after.width - scroller.clientWidth / 2;
    scroller.scrollTop += after.top + (point.y - before.top) / before.height * after.height - scroller.clientHeight / 2;
  };
  const toggle = point => { isLarge = !isLarge; show(point); };
  const onResize = () => show();
  button.addEventListener('click', () => toggle());
  sheet.addEventListener('click', e => { if(!button.hidden) toggle({ x: e.clientX, y: e.clientY }); });
  window.addEventListener('resize', onResize);
  const grows = new ResizeObserver(fitHolder);       // pictures that arrive later make the sheet longer
  grows.observe(sheet);
  show();
  return () => { window.removeEventListener('resize', onResize); grows.disconnect(); };
}
