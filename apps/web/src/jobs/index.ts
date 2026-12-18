// src/jobs/index.ts   (run with: npm run jobs  or  npm run jobs -- freshness-sweep)
// Runs the background jobs directly, without the web server. No names = every job that is due.
// Windows Task Scheduler can run this every few minutes. Safe to run twice at once (advisory lock per job).
import { pool } from '../server/db';
import { jobNames, runJob } from '../server/services/jobs';

async function main() {
  const asked = process.argv.slice(2);
  const names = asked.length ? asked : jobNames();
  for (const name of names) {
    const result = await runJob(name, { ifDue: asked.length === 0 });
    console.log(`${new Date().toISOString()} ${name}: ${result.status}, ${result.rows} rows${result.message ? ` (${result.message})` : ''}`);
  }
  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
