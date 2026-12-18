// src/jobs/watch.ts   (run with: npm run jobs:watch)
// For development and for a PC that stays on: runs every job that is due, once a minute, until you press Ctrl+C.
// On a real server use Windows Task Scheduler (or cron) with `npm run jobs` instead. Safe next to it: every job locks itself.
import { pool } from '../server/db';
import { jobNames, runJob } from '../server/services/jobs';

const EVERY_MS = 60_000;
let stopping = false;
process.on('SIGINT', () => { stopping = true; });

async function round() {
  for (const name of jobNames()) {
    try {
      const r = await runJob(name, { ifDue: true });
      if (r.status !== 'skipped') console.log(`${new Date().toISOString()} ${name}: ${r.status}, ${r.rows} rows${r.message ? ` (${r.message})` : ''}`);
    } catch (err) {
      console.error(`${name} failed`, err instanceof Error ? err.message : err);
    }
  }
}

async function main() {
  console.log('Job runner started. Every job that is due runs once a minute. Press Ctrl+C to stop.');
  while (!stopping) {
    await round();
    for (let i = 0; i < EVERY_MS / 1000 && !stopping; i++) await new Promise((r) => setTimeout(r, 1000));
  }
  await pool.end();
}
main();
