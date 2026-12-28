import { Image } from 'expo-image';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { View } from 'react-native';

import { currentAccessToken, getApiUrl } from '@/api/client';
import { askCommunicationAssistant, getCommunication, getCommunications, replyCommunication, type CommunicationDetail, type CommunicationList } from '@/api/communication';
import { Button } from '@/components/Button';
import { Card } from '@/components/Card';
import { Field } from '@/components/Field';
import { Header } from '@/components/Header';
import { Screen } from '@/components/Screen';
import { Banner, EmptyState, ErrorState, errorMessage, SkeletonList } from '@/components/States';
import { Text } from '@/components/Text';
import { useSession } from '@/session/SessionProvider';
import { space } from '@/theme/tokens';

const date = (value: string) => new Date(value).toUTCString();
const validId = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

export default function MessagesScreen() {
  const { user, phase } = useSession();
  const params = useLocalSearchParams<{ threadId?: string }>();
  // Keying by account unmounts private history and late responses after sign-out or account changes.
  if (phase !== 'signedIn' || user?.activeRole !== 'vendor') return <Screen><Header title="Messages & Notices" /><Banner text="Sign in as a vendor to view your private messages and notices." /></Screen>;
  const initialId = validId(params.threadId) ? params.threadId : null;
  return <Inbox key={`${user.id}:${initialId ?? 'inbox'}`} initialId={initialId} />;
}

function Inbox({ initialId }: { initialId: string | null }) {
  const [list, setList] = useState<CommunicationList | null>(null);
  const [selected, setSelected] = useState(initialId);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(false);
  const mounted = useRef(true);
  const loadingRef = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const load = useCallback(async (before?: string) => {
    if (loadingRef.current) return;
    loadingRef.current = true; setLoading(true); setError(null);
    try {
      const result = await getCommunications(before);
      if (mounted.current) setList((previous) => before && previous ? { ...result, items: [...previous.items, ...result.items.filter((t) => !previous.items.some((p) => p.id === t.id))] } : result);
    } catch (e) { if (mounted.current) setError(e); }
    finally { loadingRef.current = false; if (mounted.current) setLoading(false); }
  }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  if (selected) return <Thread key={selected} id={selected} onBack={() => { setSelected(null); router.setParams({ threadId: undefined }); void load(); }} />;
  return <Screen onRefresh={() => { void load(); }} refreshing={loading}>
    <Header title="Messages & Notices" />
    <Text variant="muted">Private messages, official notices and marketplace announcements from AgriTrade. Pull down to check for updates.</Text>
    {error ? <ErrorState error={error} onRetry={() => { void load(); }} /> : null}
    {!list && loading ? <SkeletonList count={2} /> : null}
    {list?.items.length === 0 ? <EmptyState icon="bell" title="No messages yet" text="Messages and official notices from administrators will appear here." /> : null}
    {list?.items.map((thread) => <Card key={thread.id} onPress={() => setSelected(thread.id)} label={thread.subject}>
      <Text variant="bodyStrong">{thread.subject}</Text>
      <Text variant="muted">{thread.kind === 'warning' ? 'Official warning' : thread.kind === 'announcement' ? 'Marketplace announcement' : 'Private message'}</Text>
      {thread.deadline ? <Text variant="small">Action deadline: {date(thread.deadline)}</Text> : null}
      {thread.appealStatus !== 'none' ? <Text variant="small">Appeal: {thread.appealStatus}</Text> : null}
      <Text variant="muted">Updated {date(thread.updatedAt)}</Text>
    </Card>)}
    {list?.nextCursor ? <Button title="Load older notices" variant="secondary" loading={loading} onPress={() => { void load(list.nextCursor!); }} /> : null}
  </Screen>;
}

function Thread({ id, onBack }: { id: string; onBack: () => void }) {
  const [detail, setDetail] = useState<CommunicationDetail | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [body, setBody] = useState('');
  const [advice, setAdvice] = useState('');
  const [success, setSuccess] = useState('');
  const mounted = useRef(true);
  const request = useRef(0);
  const lock = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const reload = useCallback(async () => {
    const sequence = ++request.current;
    setLoading(true);
    try { const result = await getCommunication(id); if (mounted.current && sequence === request.current) { setDetail(result); setError(null); } }
    catch (e) { if (mounted.current && sequence === request.current) setError(e); }
    finally { if (mounted.current && sequence === request.current) setLoading(false); }
  }, [id]);
  useFocusEffect(useCallback(() => {
    void reload();
    const timer = setInterval(() => { if (!lock.current) void reload(); }, 15_000);
    return () => { clearInterval(timer); request.current++; };
  }, [reload]));
  async function run(action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError(null); setSuccess('');
    try { await action(); } catch (e) { if (mounted.current) setError(e); }
    finally { lock.current = false; if (mounted.current) setBusy(false); }
  }
  async function send(kind: 'message' | 'appeal') {
    if (!detail || detail.thread.kind === 'announcement' || !body.trim() || body.trim().length > 4000) return;
    if (kind === 'appeal' && (detail.thread.kind !== 'warning' || detail.thread.appealStatus === 'pending')) return;
    await run(async () => {
      await replyCommunication(id, body.trim(), kind);
      if (!mounted.current) return;
      setBody(''); setSuccess(kind === 'appeal' ? 'Appeal submitted for administrator review.' : 'Your message was sent.');
      await reload();
    });
  }
  async function assist(task: 'explain' | 'troubleshoot') {
    await run(async () => { const result = await askCommunicationAssistant(id, task); if (mounted.current) setAdvice(result.reply); });
  }
  const thread = detail?.thread;
  return <Screen onRefresh={() => { void reload(); }} refreshing={loading}>
    <Header title="Messages & Notices" onBack={onBack} />
    {error ? <Banner tone="error" text={errorMessage(error)} actionLabel="Refresh" onAction={() => { void reload(); }} /> : null}
    {!detail && loading ? <SkeletonList count={2} /> : null}
    {thread && detail ? <>
      <Text variant="h2">{thread.subject}</Text>
      <Banner tone={thread.kind === 'warning' ? 'warning' : 'info'} text={thread.kind === 'warning' ? 'Official notice from an administrator. Review the required actions and deadline below.' : thread.kind === 'announcement' ? 'Marketplace announcement for all vendors.' : 'Private conversation with AgriTrade administrators.'} />
      {thread.reason ? <Card><Text variant="bodyStrong">Reason</Text><Text>{thread.reason}</Text></Card> : null}
      {thread.correctiveActions ? <Card><Text variant="bodyStrong">Required corrective actions</Text><Text>{thread.correctiveActions}</Text></Card> : null}
      {thread.deadline ? <Banner tone="warning" text={`Action deadline: ${date(thread.deadline)}`} /> : null}
      {thread.policyText ? <Card><Text variant="bodyStrong">Approved policy excerpt</Text><Text>{thread.policyText}</Text></Card> : null}
      {thread.kind === 'warning' ? <Banner text={thread.appealStatus === 'none' ? 'No appeal submitted. If you disagree with this warning, explain why below and choose Submit appeal.' : `Appeal status: ${thread.appealStatus}. ${thread.appealStatus === 'pending' ? 'An administrator will review your explanation. You can still send a message.' : 'Read the administrator’s decision in the history below.'}`} /> : null}
      <Text variant="bodyStrong">Conversation history</Text>
      {detail.messages.map((message) => <Card key={message.id}>
        <Text variant="bodyStrong">{message.authorRole === 'admin' ? 'AgriTrade administrator' : 'You'}{message.kind === 'appeal' ? ' · Appeal' : message.kind === 'appeal_review' ? ' · Appeal decision' : ''}</Text>
        <Text>{message.body}</Text><Text variant="muted">{date(message.createdAt)}</Text>
      </Card>)}
      {detail.evidence.length ? <Text variant="bodyStrong">Supporting evidence</Text> : null}
      {detail.evidence.map((file, index) => <EvidenceImage key={file.id} threadId={id} evidenceId={file.id} index={index + 1} />)}
      <Text variant="muted">This conversation checks for updates every 15 seconds while open. You can also pull down to refresh.</Text>
      {thread.kind !== 'announcement' ? <Card>
        <Field label="Your explanation or reply" value={body} onChangeText={setBody} multiline maxLength={4000} editable={!busy} hint="Do not share passwords, PINs or identity numbers. Maximum 4,000 characters." />
        <Button title="Send reply" loading={busy} disabled={!body.trim() || loading} onPress={() => { void send('message'); }} />
        {thread.kind === 'warning' ? <Button title={thread.appealStatus === 'pending' ? 'Appeal pending review' : 'Submit appeal'} variant="secondary" disabled={busy || loading || !body.trim() || thread.appealStatus === 'pending'} onPress={() => { void send('appeal'); }} /> : null}
      </Card> : <Text variant="muted">Announcements are read-only. Use the existing assistant for support if you need help.</Text>}
      <Card>
        <Text variant="bodyStrong">Ask the AgriTrade Assistant</Text>
        <Text variant="muted">Advice only. The assistant cannot decide appeals, issue warnings, change deadlines or restrict accounts. {thread.kind === 'announcement' ? 'Open the existing assistant and ask for administrator support if you need human help.' : 'Reply above to request a human administrator.'}</Text>
        <Button title="Help me understand this notice" variant="soft" disabled={busy} onPress={() => { void assist('explain'); }} />
        <Button title="Help with a technical problem" variant="secondary" disabled={busy} onPress={() => { void assist('troubleshoot'); }} />
        {advice ? <><Text variant="bodyStrong">Assistant advice — not an official decision</Text><Text>{advice}</Text></> : null}
        <Button title="Open existing assistant" variant="link" onPress={() => router.push('/assistant' as never)} />
      </Card>
    </> : null}
    {success ? <Banner tone="success" text={success} /> : null}
  </Screen>;
}

function EvidenceImage({ threadId, evidenceId, index }: { threadId: string; evidenceId: string; index: number }) {
  const [show, setShow] = useState(false);
  const [failed, setFailed] = useState(false);
  const [version, setVersion] = useState(0);
  const [retrying, setRetrying] = useState(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const token = currentAccessToken();
  const base = getApiUrl();
  return <View style={{ gap: space.sm }}>
    {!show ? <Button title={`View evidence ${index}`} variant="secondary" onPress={() => setShow(true)} /> : token && base ? <>
      <Image key={version} source={{ uri: `${base}/communication/${threadId}/evidence/${evidenceId}`, headers: { Authorization: `Bearer ${token}` } }} cachePolicy="none" contentFit="contain" style={{ width: '100%', height: 280 }} accessibilityLabel={`Private supporting evidence ${index}`} onError={() => setFailed(true)} />
      {failed ? <Banner tone="error" text="Evidence could not be loaded." /> : null}
      {failed ? <Button title="Retry evidence" variant="secondary" loading={retrying} onPress={() => {
        if (retrying) return;
        setRetrying(true);
        // Refresh an expired bearer token through the normal authenticated client first.
        void getCommunication(threadId).then(() => {
          if (mounted.current) { setFailed(false); setVersion((v) => v + 1); }
        }).catch(() => { if (mounted.current) setFailed(true); })
          .finally(() => { if (mounted.current) setRetrying(false); });
      }} /> : null}
      <Button title="Hide evidence" variant="link" onPress={() => { setShow(false); setFailed(false); }} />
    </> : <Banner text="Refresh this conversation to view evidence." />}
  </View>;
}
