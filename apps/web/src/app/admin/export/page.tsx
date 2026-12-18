'use client';
import { useState } from 'react';
import { Card, DataTable, Field, Notice, PageHeader, useLoad } from '../_components/ui';

export default function ExportPage() {
  const { data, error } = useLoad<{ items: Array<{ event: string; n: number }> }>('/api/admin/export/summary');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const qs = new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}) }).toString();
  return (
    <>
      <PageHeader title="Research reports & exports" subtitle="Export study activity using pseudonyms in place of personal details. Every download is audited." />
      {error ? <Notice kind="error">{error}</Notice> : null}
      <Card title="Download research data">
        <div className="row">
          <Field label="From (optional)"><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label="Until (optional)"><input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
        </div>
        <p><a className="btn primary" href={`/api/admin/export/usage${qs ? `?${qs}` : ''}`}>Download CSV</a></p>
      </Card>
      <Card title="Recorded activity">
        <DataTable error={error} rows={data?.items} empty="No events yet." cols={[
          { header: 'Event', cell: (r) => r.event }, { header: 'Count', cell: (r) => r.n },
        ]} />
      </Card>
    </>
  );
}
