// Demo-only "Try it" controls: make the next check-in go through a real code path that a wide-awake
// viewer would never reach on their own. Pure state helpers; app.js applies them only on the preset demo
// driver (?demo=1 / "2-minute demo"), never on a real trip, and every use is logged as simulated.
//
//   slow     stays on until tapped off: each scored answer's measured latency gets +6 s, so the real
//            scoring sees a slow answer (latency points 0 -> amber, a second one -> red -> alarm)
//   silence  next check-in only: what he says is not used, so the real 8 s re-ask -> 16 s alarm -> SMS ladder runs
//   network  next check-in only: the dead-zone path (voice loudness only, lib/offline.js), SMS queued

export const SIM_KINDS = ['slow', 'silence', 'network'];
export const SLOW_ADD_MS = 6000;

export const initialSim = () => ({ slow: false, next: null });

// Only the preset demo driver in demo mode can simulate.
export const simAllowed = ({ demo, profile } = {}) => Boolean(demo && profile && profile.demoPreset);

// Tap a control: "slow" toggles; "silence" / "network" arm the next check-in (tap again to disarm).
export function armSim(state, kind) {
  const s = { ...initialSim(), ...state };
  if (kind === 'slow') return { ...s, slow: !s.slow };
  if (kind === 'silence' || kind === 'network') return { ...s, next: s.next === kind ? null : kind };
  return s;
}

// At the start of a check-in: the armed one-shot (if any) is used up.
export function takeNext(state) {
  const s = { ...initialSim(), ...state };
  return { kind: s.next, state: { ...s, next: null } };
}

// Slow reply: the measured answer, with its latency pushed back by SLOW_ADD_MS. Only latency changes.
export function simulateSlow(m) {
  const measured = m.latencyMs ?? null;
  return { ...m, latencyMs: (measured ?? 0) + SLOW_ADD_MS, measuredLatencyMs: measured, simulated: 'slow' };
}

// The words the trip log uses for each simulation.
export const SIM_LOG = {
  slow: `simulated slow answers (+${SLOW_ADD_MS / 1000} s added to the measured delay)`,
  silence: 'simulated silence (his reply was not used)',
  network: 'simulated network drop (dead-zone mode)',
};
