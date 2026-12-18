// server/jobsAutorun.ts
// Runs every due job once a minute inside the web server process. Safe to run beside `npm run jobs`:
// each job takes a database lock, so two runners never do the same job at the same time.
import { jobNames, runJob } from '@/server/services/jobs';

const EVERY_MS = 60_000;
const FLAG = '__agritradeJobsStarted';

async function round() {
  for (const name of jobNames()) {
    try { await runJob(name, { ifDue: true }); } catch (err) { console.error(`[jobs] ${name} failed:`, err instanceof Error ? err.message : err); }
  }
}

export function startInternalJobs() {
  const g = globalThis as unknown as Record<string, boolean>;
  if (g[FLAG]) return; // development reloads must not start a second loop
  g[FLAG] = true;
  const tick = () => { void round(); };
  setTimeout(tick, 5_000).unref?.();
  setInterval(tick, EVERY_MS).unref?.();
  console.log('[jobs] background jobs run inside the server (once a minute). Set INTERNAL_JOBS=off to turn this off.');
}
