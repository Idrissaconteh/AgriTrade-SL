export type LocalAssistantResult = {
  reply: string;
  category: 'technical' | 'account' | 'payment' | 'order' | 'vendor' | 'general';
  needsHuman: boolean;
  suggestedRoute: 'orders' | 'profile' | 'vendor-listings' | 'vendor-store' | 'vendor-edit-store' | 'notifications' | 'support' | 'none';
  handled: boolean;
};

type OrderContext = { status: string; paymentStatus: string | null; store: string; orderId: string } | null;

const has = (text: string, words: string[]) => words.some((word) => text.includes(word));
const statusText: Record<string, string> = {
  pending_payment: 'waiting for payment', paid: 'paid and waiting for the vendor', fulfilled: 'ready for collection or delivery', completed: 'completed',
  expired: 'expired', cancelled: 'cancelled', disputed: 'under review', refund_pending: 'waiting for a refund', refunded: 'refunded', paid_needs_review: 'paid and under review',
};

export function localAssistantReply(message: string, order: OrderContext, language: 'en' | 'kri' = 'en'): LocalAssistantResult {
  const text = message.toLowerCase().replace(/[^a-z0-9\s]/g, ' ');
  const krio = language === 'kri';
  if (has(text, ['human', 'agent', 'admin', 'support team', 'someone help', 'cannot solve'])) {
    return { reply: krio ? 'Ah go send dis matter go AgriTrade support team for dem fo check am.' : 'I will send this matter to AgriTrade support so an administrator can review it.', category: 'general', needsHuman: true, suggestedRoute: 'support', handled: true };
  }
  if (has(text, ['store problem', 'store issue', 'map problem', 'map issue', 'troubleshooting'])) {
    return { reply: 'I have sent this store troubleshooting request to AgriTrade support. An administrator can review the store details, map point or listing and follow up with you.', category: 'vendor', needsHuman: true, suggestedRoute: 'support', handled: true };
  }
  if (has(text, ['password', 'log in', 'login', 'sign in', 'register', 'signup', 'sign up', 'verification', 'verify email', 'account'])) {
    const reply = has(text, ['password']) ? 'You can reset your password from the login screen using “Forgot password”. Never share your password or verification code.' : 'For account help, open your Profile. You can verify your email, change your password, switch roles, or update your account details there.';
    return { reply: krio ? 'Fo account help, open your Profile. No share your password or verification code.' : reply, category: 'account', needsHuman: false, suggestedRoute: 'profile', handled: true };
  }
  if (has(text, ['payment', 'paid', 'orange money', 'money', 'refund', 'cash'])) {
    if (has(text, ['refund', 'money back'])) return { reply: 'Refunds and payment corrections require an administrator to review the transaction. I can send this to AgriTrade support for you.', category: 'payment', needsHuman: true, suggestedRoute: 'support', handled: true };
    if (order) {
      const payment = order.paymentStatus ? ` The payment record is currently ${order.paymentStatus}.` : '';
      return { reply: `I found order ${order.orderId.slice(0, 8)} for ${order.store}. It is ${statusText[order.status] ?? order.status}.${payment} Do not make another payment until the current payment is confirmed.`, category: 'payment', needsHuman: order.paymentStatus === 'needs_review' || order.paymentStatus === 'mismatch', suggestedRoute: 'orders', handled: true };
    }
    return { reply: 'Open your Orders tab and select the order to check its payment status. If you already paid and it remains pending, do not pay again; send the order to support for review.', category: 'payment', needsHuman: false, suggestedRoute: 'orders', handled: true };
  }
  if (has(text, ['complaint', 'complain', 'report a problem', 'not fresh', 'freshness problem', 'bad produce'])) {
    if (order) return { reply: 'Open this order from Orders and use “Not as fresh” or “Report a problem”. The complaint is linked to the correct order and sent to the AgriTrade review team.', category: 'order', needsHuman: false, suggestedRoute: 'orders', handled: true };
    return { reply: 'To report a marketplace problem, open the affected produce, store, rating or order and use its Report or Problem button. I have also sent this complaint to AgriTrade support so an administrator can review it.', category: 'general', needsHuman: true, suggestedRoute: 'support', handled: true };
  }
  if (has(text, ['order', 'delivery', 'deliver', 'track', 'collection', 'pickup', 'pick up'])) {
    if (order) return { reply: `Your order from ${order.store} is ${statusText[order.status] ?? order.status}. Open Orders to see the full timeline and available next step.`, category: 'order', needsHuman: false, suggestedRoute: 'orders', handled: true };
    return { reply: 'Open Orders to see your order timeline, payment state, collection or delivery information, and any available actions.', category: 'order', needsHuman: false, suggestedRoute: 'orders', handled: true };
  }
  if (has(text, ['list', 'listing', 'produce', 'stock', 'inventory', 'price', 'sell'])) {
    return { reply: 'Vendors can manage produce, stock, prices, photos and listing visibility from the Vendor listings screen. Prices outside AgriTrade limits may be flagged for admin review.', category: 'vendor', needsHuman: false, suggestedRoute: 'vendor-listings', handled: true };
  }
  if (has(text, ['edit store', 'edit my store', 'change store', 'update store', 'store details', 'store address', 'change address'])) {
    return { reply: 'Open Edit store details to change your store name, description, district or address.', category: 'vendor', needsHuman: false, suggestedRoute: 'vendor-edit-store', handled: true };
  }
  if (has(text, ['store', 'address', 'location', 'map', 'vendor'])) {
    return { reply: 'Vendors can update their store details and location from the Vendor store screen. Buyers can view a location after it has been verified and published by AgriTrade.', category: 'vendor', needsHuman: false, suggestedRoute: 'vendor-store', handled: true };
  }
  if (has(text, ['notification', 'alert'])) return { reply: 'Open Notifications to see payment, order, listing and account updates.', category: 'technical', needsHuman: false, suggestedRoute: 'notifications', handled: true };
  if (has(text, ['error', 'bug', 'not working', 'cannot', 'can t', 'unable', 'problem', 'issue', 'screen', 'app'])) return { reply: 'Please try again, check your internet connection, and make sure the app is updated. Tell me the screen, button and exact message that failed; I can then guide you or send it to support.', category: 'technical', needsHuman: false, suggestedRoute: 'none', handled: true };
  return { reply: 'I do not have a reliable answer for that yet. I have sent your question to AgriTrade support so an administrator can review it. Include the screen, button and exact error if you can.', category: 'general', needsHuman: true, suggestedRoute: 'support', handled: false };
}
