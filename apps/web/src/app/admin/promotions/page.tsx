'use client';
import { useState } from 'react';
import { api } from '../_lib/api';
import { dateTime, label } from '../_lib/format';
import { Btn, Card, DataTable, Field, FormDialog, Notice, PageHeader, StatusBadge, Tabs, useAction, useLoad } from '../_components/ui';

interface Promo { id: string; type: string; title: string; placement: string; status: string; startsAt: string; endsAt: string; targetStoreId: string | null; targetListingId: string | null; note: string | null }
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default function PromotionsPage() {
  const [status, setStatus] = useState<'' | 'active' | 'scheduled' | 'paused' | 'ended'>('');
  const { data, error, reload } = useLoad<{ items: Promo[] }>(`/api/admin/promotions${status ? `?status=${status}` : ''}`);
  const [add, setAdd] = useState(false);
  const act = useAction(reload);
  return (
    <>
      <PageHeader title="Promotions" subtitle="Manage sponsored placements across the mobile marketplace."
        actions={<Btn kind="primary" onClick={() => setAdd(true)}>New promotion</Btn>} />
      <Tabs value={status} onChange={setStatus} items={[['', 'All'], ['active', 'Live'], ['scheduled', 'Scheduled'], ['paused', 'Paused'], ['ended', 'Ended']]} />
      {error ? <Notice kind="error">{error}</Notice> : null}
      {act.msg ? <Notice kind={act.msg.kind}>{act.msg.text}</Notice> : null}
      <Card>
        <DataTable error={error} rows={data?.items} empty="No promotions." cols={[
          { header: 'Title', cell: (p) => <><b>{p.title}</b><div className="muted small">{label(p.type)} · {label(p.placement)}</div></> },
          { header: 'Runs', cell: (p) => <span className="small">{dateTime(p.startsAt)} to {dateTime(p.endsAt)}</span> },
          { header: 'Status', cell: (p) => <StatusBadge status={p.status} /> },
          { header: '', className: 'nowrap', cell: (p) => (
            <div className="row" style={{ gap: '.4rem' }}>
              {p.status === 'active' || p.status === 'scheduled' ? <Btn small disabled={act.busy} onClick={() => act.run(() => api(`/api/admin/promotions/${p.id}`, { method: 'PATCH', body: { action: 'pause' } }), 'Paused.')}>Pause</Btn> : null}
              {p.status === 'paused' ? <Btn small disabled={act.busy} onClick={() => act.run(() => api(`/api/admin/promotions/${p.id}`, { method: 'PATCH', body: { action: 'resume' } }), 'Resumed.')}>Resume</Btn> : null}
              {p.status !== 'ended' ? <Btn small disabled={act.busy} onClick={() => act.run(() => api(`/api/admin/promotions/${p.id}`, { method: 'PATCH', body: { action: 'end' } }), 'Ended.')}>End</Btn> : null}
            </div>
          ) },
        ]} />
      </Card>
      {add ? <AddDialog onClose={() => setAdd(false)} onDone={reload} /> : null}
    </>
  );
}

function AddDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [type, setType] = useState<'banner' | 'sponsored_listing' | 'store_spotlight'>('sponsored_listing');
  const [title, setTitle] = useState('');
  const [placement, setPlacement] = useState<'home_top' | 'feed_slot_3' | 'feed_slot_10'>('feed_slot_3');
  const [target, setTarget] = useState('');
  const [image, setImage] = useState('');
  const [from, setFrom] = useState(day(0));
  const [to, setTo] = useState(day(14));
  const needsTarget = type !== 'banner';
  const ready = title.trim().length >= 2 && to > from && (!needsTarget || UUID.test(target.trim())) && (type !== 'banner' || /^https?:\/\//.test(image.trim()));
  return (
    <FormDialog title="New promotion" submitLabel="Create" ready={ready} onClose={onClose}
      onSubmit={async () => {
        await api('/api/admin/promotions', { method: 'POST', body: {
          type, title: title.trim(), placement,
          ...(type === 'sponsored_listing' ? { targetListingId: target.trim() } : {}), ...(type === 'store_spotlight' ? { targetStoreId: target.trim() } : {}), ...(image.trim() ? { imageUrl: image.trim() } : {}),
          startsAt: new Date(`${from}T00:00:00`).toISOString(), endsAt: new Date(`${to}T23:59:59`).toISOString(),
        } });
        onDone();
      }}>
      <Field label="Type"><select value={type} onChange={(e) => setType(e.target.value as typeof type)}><option value="sponsored_listing">Sponsored listing</option><option value="store_spotlight">Store spotlight</option><option value="banner">Banner</option></select></Field>
      <Field label="Title (shown on the card)"><input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} /></Field>
      <Field label="Where it appears"><select value={placement} onChange={(e) => setPlacement(e.target.value as typeof placement)}><option value="feed_slot_3">Feed, 3rd position</option><option value="feed_slot_10">Feed, 10th position</option><option value="home_top">Top of the home screen</option></select></Field>
      {needsTarget ? <Field label={type === 'sponsored_listing' ? 'Listing ID' : 'Store ID'} hint="Copy the ID from the Listings page or the user’s page (open it and copy the last part of the address)."><input value={target} onChange={(e) => setTarget(e.target.value)} className="mono" /></Field> : null}
      {type === 'banner' ? <Field label="Image address (https://…)"><input value={image} onChange={(e) => setImage(e.target.value)} /></Field> : null}
      <div className="row">
        <Field label="From"><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="Until"><input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
      </div>
    </FormDialog>
  );
}
