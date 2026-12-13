// The one shared database client for the page (logic in lib/dbsync.js). Background only:
// retries the queue when the phone is back online and every 30 s while something is waiting.
import { createDbSync, tripRecord, baselineRecord } from './lib/dbsync.js';

let ls = null;
try { ls = window.localStorage; } catch { /* storage blocked: memory only */ }
export const dbSync = createDbSync({ storage: ls });

// fire-and-forget helpers for the trip and alarm code: synchronous, never throw, never awaited
export function queueTrip(summary) { try { const r = tripRecord(summary); if (r) dbSync.enqueue('trip', r); const b = baselineRecord(summary); if (b) dbSync.enqueue('baseline', b); } catch { /* phone only */ } }
export function queueAlert(a) { try { dbSync.enqueue('alert', a); } catch { /* phone only */ } }

if (typeof window !== 'undefined') {
  try {
    window.addEventListener('online', () => { dbSync.flush().catch(() => {}); });
    setInterval(() => { if (navigator.onLine !== false && dbSync.queue().length) dbSync.flush().catch(() => {}); }, 30_000);
    window.jrDb = { queueTrip, queueAlert };
  } catch { /* ignore */ }
}
