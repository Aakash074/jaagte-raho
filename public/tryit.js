// Demo-only "Try it" panel: simulate what happens at 3 AM (lib/simulate.js). Shown on the preset demo
// driver only; each button makes the next check-in go through a real code path.
export function createTryIt(anchor, { strings, onTap }) {
  const box = document.createElement('section');
  box.className = 'card try-it';
  box.hidden = true;
  const title = document.createElement('p'); title.className = 'try-title';
  const btns = document.createElement('div'); btns.className = 'try-btns';
  const b = {};
  for (const k of ['slow', 'silence', 'network']) {
    b[k] = document.createElement('button');
    b[k].type = 'button'; b[k].className = 'try-btn'; b[k].dataset.sim = k;
    b[k].onclick = () => onTap(k);
    btns.append(b[k]);
  }
  const note = document.createElement('p'); note.className = 'try-note';
  const tip = document.createElement('p'); tip.className = 'try-tip';
  box.append(title, btns, tip, note);
  box.setAttribute('aria-labelledby', 'tryTitle'); title.id = 'tryTitle';
  anchor.append(box);
  return {
    // ready: false until the 2 start-of-trip answers exist (a press before that would seem to do nothing)
    render(state, visible, ready = true) {
      box.hidden = !visible;
      if (!visible) return;
      const S = strings();
      title.textContent = S.tryTitle;
      b.slow.textContent = S.trySlow; b.silence.textContent = S.trySilence; b.network.textContent = S.tryNetwork;
      b.slow.setAttribute('aria-pressed', String(Boolean(state.slow)));
      b.silence.setAttribute('aria-pressed', String(state.next === 'silence'));
      b.network.setAttribute('aria-pressed', String(state.next === 'network'));
      for (const k of ['slow', 'silence', 'network']) b[k].disabled = !ready;
      tip.textContent = ready ? S.tryTip : S.tryWait;
      note.textContent = S.tryNote;
    },
  };
}
