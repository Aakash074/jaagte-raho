// Ambient background pointer spotlight (visual only). Desktop: the grid brightens around the cursor.
// Touch: a spotlight blooms at the tap point and fades. Also pauses the CSS loops when the tab is hidden.
(() => {
  const amb = document.querySelector('.amb');
  if (!amb) return;
  const root = document.documentElement;
  const sync = () => root.classList.toggle('amb-paused', document.hidden);
  document.addEventListener('visibilitychange', sync); sync();
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  let x = 0, y = 0, raf = 0, tapT = 0;
  const paint = () => { raf = 0; amb.style.setProperty('--mx', x + 'px'); amb.style.setProperty('--my', y + 'px'); };
  const at = (e) => { x = e.clientX; y = e.clientY; if (!raf) raf = requestAnimationFrame(paint); };
  addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') { at(e); amb.classList.add('amb-on'); } }, { passive: true });
  document.addEventListener('pointerleave', () => amb.classList.remove('amb-on'));
  root.addEventListener('mouseleave', () => amb.classList.remove('amb-on'));
  addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse') return;
    at(e); amb.classList.add('amb-tap'); clearTimeout(tapT);
    tapT = setTimeout(() => amb.classList.remove('amb-tap'), 420);
  }, { passive: true });
})();
