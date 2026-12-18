// src/jobs/tick.ts   (run with: npm run jobs:tick)
// Calls the protected job endpoint of a RUNNING server for every job that is due. For a host that cannot run
// `npm run jobs` itself. Needs APP_URL and CRON_SECRET in .env.
import { jobNames } from '../server/services/jobs';

async function main() {
  const base = process.env.APP_URL;
  const secret = process.env.CRON_SECRET;
  if (!base || !secret) throw new Error('Set APP_URL and CRON_SECRET in apps/web/.env');
  for (const name of jobNames()) {
    const res = await fetch(`${base.replace(/\/$/, '')}/api/internal/jobs/${name}?ifDue=1`, { method: 'POST', headers: { authorization: `Bearer ${secret}` } });
    const body = await res.text();
    console.log(`${new Date().toISOString()} ${name}: HTTP ${res.status} ${body}`);
    if (!res.ok) process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
