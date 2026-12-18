// Where Monime sends a buyer after the payment page. On a phone with the app, it hands the buyer straight back to AgriTrade
// (the app checks the payment itself). Everyone else gets a clear result and, when it is paid, nothing more to do.
import type { Metadata } from 'next';
import '../../price-board.css';
import { Brand } from '../../brand';
import { OpenApp } from './OpenApp';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'AgriTrade payment', robots: { index: false } };

type Props = { searchParams: Promise<{ order?: string; result?: string; app?: string }> };
const APP_SCHEME = /^(mobile|exp|exps):\/\/[^\s]{0,300}$/;

export default async function PayReturn({ searchParams }: Props) {
  const { result, app } = await searchParams;
  const ok = result === 'success';
  const appUrl = app && APP_SCHEME.test(app) ? app : null;
  return (
    <main className="pb" style={{ maxWidth: 520 }}>
      <Brand />
      <h1>{ok ? 'Thank you, we are confirming your payment' : 'Payment not completed'}</h1>
      <p className="sub">
        {ok
          ? 'Your order is being confirmed. This takes a few seconds. You can close this page and go back to the AgriTrade app to see it.'
          : 'No money was taken. You can go back to the AgriTrade app and try again whenever you are ready.'}
      </p>
      {appUrl ? <OpenApp url={appUrl} /> : null}
    </main>
  );
}
