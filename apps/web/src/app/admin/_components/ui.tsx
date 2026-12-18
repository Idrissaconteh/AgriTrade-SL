'use client';
import Link from 'next/link';
import type { LucideIcon } from 'lucide-react';
// Small shared pieces for every admin page, so the pages stay short and look the same.
import { Children, cloneElement, isValidElement, useEffect, useId, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { ArrowUpRight, CheckCircle2, CircleAlert, Eye, EyeOff, Info, Inbox, LoaderCircle, Search, X } from 'lucide-react';
import { api, errorText } from '../_lib/api';
import { label, tone } from '../_lib/format';

/* ---------- loading data ---------- */
/** Load a GET route when the page opens (and again on reload()). Keeps the last good answer while reloading. */
export function useLoad<T>(path: string | null) {
  const [tick, setTick] = useState(0);
  const [state, setState] = useState<{ key: string; path?: string; data?: T; error?: string }>({ key: '' });
  const key = path ? `${path}#${tick}` : '';
  useEffect(() => {
    if (!path) return;
    let live = true;
    api<T>(path)
      .then((data) => { if (live) setState({ key, path, data }); })
      .catch((e) => { if (live) setState((s) => ({ key, path, data: s.path === path ? s.data : undefined, error: errorText(e) })); });
    return () => { live = false; };
  }, [path, key]);
  return {
    data: state.path === path ? state.data : undefined, error: state.key === key ? state.error : undefined,
    loading: !!path && state.key !== key, reload: () => setTick((t) => t + 1),
  };
}

/* ---------- layout pieces ---------- */
export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="page-head row between">
      <div><h1>{title}</h1>{subtitle ? <p className="muted">{subtitle}</p> : null}</div>
      {actions ? <div className="row">{actions}</div> : null}
    </div>
  );
}

export const Card = ({ title, children, actions }: { title?: string; children: ReactNode; actions?: ReactNode }) => (
  <section className="card">
    {title || actions ? <div className="card-head row between">{title ? <h2>{title}</h2> : <span />}{actions}</div> : null}
    {children}
  </section>
);

export const Badge = ({ children, kind }: { children: ReactNode; kind?: 'good' | 'warn' | 'bad' | 'info' | '' }) => <span className={`badge ${kind ?? ''}`}>{children}</span>;
/** A status word as a coloured badge, for example "paid_needs_review" -> "Paid needs review". */
export const StatusBadge = ({ status }: { status: string }) => <Badge kind={tone(status)}>{label(status)}</Badge>;

export function Notice({ kind = 'info', children }: { kind?: 'error' | 'ok' | 'warn' | 'info'; children: ReactNode }) {
  const Icon = kind === 'ok' ? CheckCircle2 : kind === 'info' ? Info : CircleAlert;
  return <div className={`notice ${kind === 'info' ? '' : kind}`} role={kind === 'error' ? 'alert' : 'status'}><Icon size={18} aria-hidden="true" /><div>{children}</div></div>;
}

export const Loading = () => <div className="loading-state" role="status"><LoaderCircle size={20} className="spin" aria-hidden="true" /><span>Loading your workspace…</span><div className="skeleton-lines" aria-hidden="true"><i /><i /><i /></div></div>;
export const Empty = ({ children = 'No records to show yet.' }: { children?: ReactNode }) => <div className="empty"><span className="empty-icon"><Inbox size={23} aria-hidden="true" /></span><p>{children}</p></div>;

export function Stat({ n, text, href, alert, icon: Icon }: { n: number | string; text: string; href?: string; alert?: boolean; icon?: LucideIcon }) {
  const hot = !!alert && Number(n) > 0;
  const inner = <><div className="stat-heading"><span className="l">{text}</span>{Icon ? <Icon size={18} aria-hidden="true" /> : null}</div><div className={`n ${hot ? 'alert' : ''}`}>{n}</div>{href ? <ArrowUpRight size={17} className="stat-arrow" aria-hidden="true" /> : null}</>;
  return href ? <Link className={`stat ${hot ? 'alert' : ''}`} href={href}>{inner}</Link> : <div className={`stat ${hot ? 'alert' : ''}`}>{inner}</div>;
}

export function KV({ rows }: { rows: Array<[string, ReactNode]> }) {
  return <dl className="kv">{rows.map(([k, v]) => <div key={k} style={{ display: 'contents' }}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
}

export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: Array<[T, string]> }) {
  return (
    <div className="tabs" role="group" aria-label="Filter view">
      {items.map(([v, text]) => <button type="button" key={v} aria-pressed={value === v} onClick={() => onChange(v)}>{text}</button>)}
    </div>
  );
}

export function Btn({ children, kind = '', small, ...rest }: { children: ReactNode; kind?: 'primary' | 'danger' | 'link' | ''; small?: boolean } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" className={`btn ${kind} ${small ? 'small' : ''}`} {...rest}>{children}</button>;
}

export function Field({ label: text, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  const id = useId();
  const elements = Children.toArray(children);
  const control = elements.findIndex((child) => isValidElement(child) && (['input', 'select', 'textarea'].includes(String(child.type)) || child.type === PasswordInput));
  const labelled = elements.map((child, i) => {
    if (i !== control) return child;
    const el = child as ReactElement<{ id?: string; 'aria-describedby'?: string }>;
    return cloneElement(el, { id: el.props.id ?? id, 'aria-describedby': [el.props['aria-describedby'], hint ? `${id}-hint` : ''].filter(Boolean).join(' ') || undefined });
  });
  const inputId = control >= 0 ? (elements[control] as ReactElement<{ id?: string }>).props.id ?? id : undefined;
  return <div className="field" role={control < 0 ? 'group' : undefined} aria-labelledby={control < 0 ? `${id}-label` : undefined}>
    {inputId ? <label htmlFor={inputId}>{text}</label> : <span id={`${id}-label`}>{text}</span>}
    {labelled}{hint ? <div id={`${id}-hint`} className="hint">{hint}</div> : null}
  </div>;
}

/* ---------- tables ---------- */
// A password box that cannot be copied or cut from (pasting into it is still allowed). The eye button shows or hides what
// is typed, so a person can check it. It starts hidden. A saved password can never be shown (it is stored scrambled).
const block = (e: React.SyntheticEvent) => e.preventDefault();
export function PasswordInput(props: Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  const [shown, setShown] = useState(false);
  const Icon = shown ? EyeOff : Eye;
  return (
    <div style={{ position: 'relative' }}>
      <input {...props} type={shown ? 'text' : 'password'} style={{ ...props.style, paddingRight: 46 }} onCopy={block} onCut={block} onDragStart={block} />
      <button type="button" onClick={() => setShown((s) => !s)} aria-pressed={shown} aria-label={shown ? 'Hide password' : 'Show password'} title={shown ? 'Hide password' : 'Show password'}
        style={{ position: 'absolute', right: 4, top: 0, bottom: 0, width: 40, display: 'grid', placeItems: 'center', background: 'none', border: 0, cursor: 'pointer', color: 'inherit', opacity: 0.7 }}>
        <Icon size={18} aria-hidden="true" />
      </button>
    </div>
  );
}

export interface Col<T> { header: string; cell: (row: T) => ReactNode; className?: string }

export function DataTable<T>({ cols, rows, onRowClick, empty, searchable = true, error, onRetry }: { cols: Array<Col<T>>; rows: T[] | undefined; onRowClick?: (row: T) => void; empty?: string; searchable?: boolean; error?: string; onRetry?: () => void }) {
  const [query, setQuery] = useState('');
  const filtered = rows?.filter((r) => !query.trim() || JSON.stringify(r).toLowerCase().includes(query.trim().toLowerCase()));
  if (error && !rows) return <Notice kind="error">Could not load these records. {error} {onRetry ? <Btn kind="link" onClick={onRetry}>Try again</Btn> : null}</Notice>;
  if (!rows) return <Loading />;
  if (!rows.length) return <Empty>{empty}</Empty>;
  return (
    <div className="data-table">
      {searchable && rows.length > 5 ? <div className="table-tools"><label className="table-search"><Search size={16} aria-hidden="true" /><input type="search" aria-label="Search loaded records" placeholder="Search this list…" value={query} onChange={(e) => setQuery(e.target.value)} /></label><span className="muted small">{filtered?.length} of {rows.length} loaded</span></div> : null}
    <div className="table-wrap" tabIndex={0} role="region" aria-label="Records table">
      <table className="table">
        <thead><tr>{cols.map((c, ci) => <th scope="col" key={`${ci}-${c.header}`} className={c.className}>{c.header || 'Actions'}</th>)}{onRowClick ? <th scope="col"><span className="sr-only">Open record</span></th> : null}</tr></thead>
        <tbody>
          {filtered?.map((r, i) => (
            <tr key={i} className={onRowClick ? 'click' : ''} onClick={onRowClick ? () => onRowClick(r) : undefined}>
              {cols.map((c, ci) => <td key={`${ci}-${c.header}`} className={c.className}>{c.cell(r)}</td>)}
              {onRowClick ? <td className="row-open"><button type="button" className="icon-btn" aria-label={`Open record ${i + 1}`} onClick={(e) => { e.stopPropagation(); onRowClick(r); }}><ArrowUpRight size={17} aria-hidden="true" /></button></td> : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    {!filtered?.length ? <Empty>No loaded records match “{query}”. Try a different search.</Empty> : null}
    </div>
  );
}

/* ---------- dialogs ---------- */
export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; }, [onClose]);
  useEffect(() => {
    const el = dialog.current;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    el?.showModal();
    return () => { el?.close(); document.body.style.overflow = overflow; previous?.focus(); };
  }, []);
  return (
      <dialog ref={dialog} className="modal" aria-labelledby={titleId} onCancel={(e) => { e.preventDefault(); close.current(); }} onClick={(e) => { if (e.target === e.currentTarget) { const r = e.currentTarget.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) close.current(); } }}>
        <div className="modal-heading"><span className="eyebrow">AgriTrade workspace</span><button type="button" className="icon-btn" aria-label="Close dialog" onClick={onClose}><X size={19} aria-hidden="true" /></button></div>
        <h2 id={titleId}>{title}</h2>
        {children}
      </dialog>
  );
}

/**
 * Ask for a reason (at least `minLength` characters), plus any extra fields, then run the action.
 * The server checks everything again; this only saves a round trip and keeps the person informed.
 */
export function ReasonDialog({ title, intro, confirmLabel, danger, minLength = 10, noReason, extra, extraReady = true, onConfirm, onClose }: {
  title: string; intro?: ReactNode; confirmLabel: string; danger?: boolean; minLength?: number; noReason?: boolean;
  extra?: ReactNode; extraReady?: boolean; onConfirm: (reason: string) => Promise<void>; onClose: () => void;
}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const ok = (noReason || reason.trim().length >= minLength) && extraReady && !busy;
  async function go() {
    setBusy(true); setErr('');
    try { await onConfirm(reason.trim()); onClose(); } catch (e) { setErr(errorText(e)); setBusy(false); }
  }
  return (
    <Modal title={title} onClose={busy ? () => {} : onClose}>
      {intro ? <p className="muted">{intro}</p> : null}
      {err ? <Notice kind="error">{err}</Notice> : null}
      {extra}
      {noReason ? null : (
        <Field label="Reason (kept in the audit log)" hint={`At least ${minLength} characters. ${reason.trim().length}/${minLength}`}>
          <textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} autoFocus />
        </Field>
      )}
      <div className="actions">
        <Btn onClick={onClose} disabled={busy}>Cancel</Btn>
        <Btn kind={danger ? 'danger' : 'primary'} onClick={go} disabled={!ok}>{busy ? 'Working…' : confirmLabel}</Btn>
      </div>
    </Modal>
  );
}

/** A dialog with its own fields and no reason box (for forms such as approving a crop). */
export function FormDialog({ title, intro, submitLabel, ready = true, onSubmit, onClose, children }: {
  title: string; intro?: ReactNode; submitLabel: string; ready?: boolean; onSubmit: () => Promise<void>; onClose: () => void; children: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  async function go() {
    setBusy(true); setErr('');
    try { await onSubmit(); onClose(); } catch (e) { setErr(errorText(e)); setBusy(false); }
  }
  return (
    <Modal title={title} onClose={busy ? () => {} : onClose}>
      {intro ? <p className="muted">{intro}</p> : null}
      {err ? <Notice kind="error">{err}</Notice> : null}
      {children}
      <div className="actions">
        <Btn onClick={onClose} disabled={busy}>Cancel</Btn>
        <Btn kind="primary" onClick={go} disabled={!ready || busy}>{busy ? 'Working…' : submitLabel}</Btn>
      </div>
    </Modal>
  );
}

/** Run an action from a button: shows the result or error in a notice, then reloads. */
export function useAction(after?: () => void) {
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  async function run(fn: () => Promise<unknown>, okText = 'Done.') {
    setBusy(true); setMsg(null);
    try { await fn(); setMsg({ kind: 'ok', text: okText }); after?.(); } catch (e) { setMsg({ kind: 'error', text: errorText(e) }); }
    setBusy(false);
  }
  return { run, busy, msg, clear: () => setMsg(null) };
}
