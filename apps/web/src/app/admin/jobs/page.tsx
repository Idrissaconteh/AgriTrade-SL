'use client';
import { ago, dateTime } from '../_lib/format';
import { Card, DataTable, Notice, PageHeader, StatusBadge, useLoad } from '../_components/ui';

interface Job { name: string; intervalMinutes: number; lastOkAt: string | null; lastRows: number | null; lastStatus: string | null; lastError: string | null; state: 'ok' | 'red' | 'never_run' }

export default function JobsPage() {
  const { data, error, reload } = useLoad<{ items: Job[] }>('/api/admin/jobs');
  const red = data?.items.filter((j) => j.state === 'red') ?? [];
  return (
    <>
      <PageHeader title="Background jobs" subtitle="Monitor the background tasks that keep the marketplace running."
        actions={<button type="button" className="btn small" onClick={reload}>Refresh</button>} />
      {error ? <Notice kind="error">{error}</Notice> : null}
      {red.length ? <Notice kind="error">{red.map((j) => j.name).join(', ')} need attention. Check that the scheduled task is running (<span className="mono">npm run jobs</span> every 5 minutes).</Notice> : null}
      <Card>
        <DataTable error={error} rows={data?.items} cols={[
          { header: 'Job', cell: (j) => <span className="mono">{j.name}</span> },
          { header: 'State', cell: (j) => <StatusBadge status={j.state} /> },
          { header: 'Every', cell: (j) => (j.intervalMinutes >= 60 ? `${j.intervalMinutes / 60} h` : `${j.intervalMinutes} min`) },
          { header: 'Last good run', cell: (j) => (j.lastOkAt ? <span title={dateTime(j.lastOkAt)}>{ago(j.lastOkAt)}</span> : 'never') },
          { header: 'Rows', className: 'right', cell: (j) => j.lastRows ?? '—' },
          { header: 'Last error', cell: (j) => (j.lastError ? <span className="small" style={{ color: 'var(--c-danger)' }}>{j.lastError}</span> : '') },
        ]} />
      </Card>
    </>
  );
}
