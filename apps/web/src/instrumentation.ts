// Runs once when the server starts. It starts the background jobs inside the server, so a person who runs
// `npm run dev` or `npm run start` does not have to schedule anything: every job that is due runs once a minute.
// On a server with Task Scheduler running `npm run jobs`, set INTERNAL_JOBS=off to avoid double work (it would still be
// safe: every job locks itself). See agritrade-context/context/content/platform/deployment.md section 4.
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  if (process.env.INTERNAL_JOBS === 'off') return;
  const { startInternalJobs } = await import('./server/jobsAutorun');
  startInternalJobs();
}
