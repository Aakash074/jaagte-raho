// Language pill -> a real anchored list (5 languages in their own script). Selecting calls the app's
// setter (window.jrVoice.setLang). Esc / outside tap closes. Disabled while the alarm is up.
const LANGS = [['en', 'English'], ['hi', 'हिंदी'], ['pa', 'ਪੰਜਾਬੀ'], ['ta', 'தமிழ்'], ['kn', 'ಕನ್ನಡ']];
let pop = null;
const alarmUp = () => { const a = document.getElementById('alarm'); return Boolean(a && !a.hidden); };
function close() { if (pop) { pop.remove(); pop = null; document.removeEventListener('pointerdown', outside, true); } }
function outside(e) { if (pop && !pop.contains(e.target) && !e.target.closest?.('#langPill, #navLang')) close(); }
function open(anchor) {
  close();
  if (alarmUp()) return;
  const cur = document.documentElement.lang;
  pop = document.createElement('ul');
  pop.id = 'langPop'; pop.className = 'lang-pop'; pop.setAttribute('role', 'listbox'); pop.setAttribute('aria-label', 'Language');
  for (const [code, name] of LANGS) {
    const li = document.createElement('li');
    li.setAttribute('role', 'option'); li.tabIndex = 0; li.lang = code; li.dataset.lang = code; li.textContent = name;
    li.setAttribute('aria-selected', String(code === cur));
    const pick = () => { try { window.jrVoice?.setLang?.(code); localStorage.setItem('jr.langChosen', 'true'); } catch { /* storage off */ } close(); anchor?.focus?.(); };
    li.addEventListener('click', pick);
    li.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); (li.nextElementSibling || pop.firstElementChild).focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); (li.previousElementSibling || pop.lastElementChild).focus(); }
      else if (e.key === 'Escape') { close(); anchor?.focus?.(); }
    });
    pop.append(li);
  }
  document.body.append(pop);
  const r = anchor.getBoundingClientRect();
  pop.style.top = `${Math.round(r.bottom + 6)}px`;
  pop.style.left = `${Math.round(Math.max(8, Math.min(r.left, innerWidth - pop.offsetWidth - 8)))}px`;
  (pop.querySelector('[aria-selected="true"]') || pop.firstElementChild).focus();
  setTimeout(() => document.addEventListener('pointerdown', outside, true), 0);
}
// capture phase: runs before app.js's own pill handler and stops it (no blind cycling / voice ask on tap)
document.addEventListener('click', (e) => {
  const b = e.target.closest?.('#langPill, #navLang');
  if (!b) return;
  e.stopImmediatePropagation(); e.preventDefault();
  if (pop) close(); else open(b);
}, true);
addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
