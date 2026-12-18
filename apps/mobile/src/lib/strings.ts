// Every word the app shows lives here, so Krio can be added later without touching the screens (design.md section 2 and 11).
// Krio is NOT written yet: it needs review by Krio speakers from Kambia. Do not ship Krio without that review.
//
// Q17 (open): call sellers "Vendor" or "Farmer" in the app? One setting decides it everywhere.
export const SELLER = 'Vendor';
export const SELLER_LOWER = SELLER.toLowerCase();

export const en = {
  appName: 'AgriTrade SL',
  tagline: 'Fresh produce, straight from the farm.',

  common: {
    offline: 'No internet connection. What you see may be old.', offlineBack: 'You are back online.', offlineRetry: 'Try again',
    continue: 'Continue', back: 'Back', cancel: 'Cancel', save: 'Save', retry: 'Try again', close: 'Close', done: 'Done', yes: 'Yes', no: 'No',
    loading: 'Loading…', or: 'or', optional: 'optional', refresh: 'Refresh',
    noConnection: 'No internet. Try again when you are connected.',
    somethingWrong: 'Something went wrong. Please try again.',
    cannotReachServer: 'Could not reach the server. Check your internet and try again.',
    sessionEnded: 'Please sign in again.',
  },

  welcome: { login: 'Log in', signup: 'Sign up', terms: 'By continuing you agree to use AgriTrade fairly and honestly.' },

  google: {
    continue: 'Continue with Google', failed: 'Google sign in did not work. Please try again.',
    roleTitle: 'Welcome to AgriTrade', roleText: 'Are you here to buy produce or to sell it?',
    usePassword: 'An account with this email already exists. Log in with your password instead.',
  },
  login: {
    title: 'Log in', identifier: 'Email or phone number', identifierHint: 'For example name@mail.com or 076 123 456',
    password: 'Password', show: 'Show', hide: 'Hide', submit: 'Log in', forgot: 'Forgot your password?', noAccount: 'New here? Sign up',
    wrongDetails: 'Wrong details. Check your email or phone number and password.',
    unavailable: 'This account cannot be used right now. Please contact support.',
  },

  signup: {
    title: 'Create your account', chooseTitle: 'What do you want to do?',
    buy: 'I want to buy', buyText: 'Find fresh produce near you',
    sell: 'I want to sell', sellText: `Sell your harvest as a ${SELLER_LOWER}`,
    name: 'Your name', phone: 'Phone number', phoneHint: 'For example 076 123 456',
    email: 'Email', emailHint: 'Needed to reset your password',
    contactNeeded: 'Give a phone number or an email.',
    password: 'Password', passwordHint: 'At least 8 characters',
    submit: 'Create account', haveAccount: 'Already have an account? Log in',
    accountExists: 'That email or phone number is already registered. Try logging in.',
  },

  forgot: {
    title: 'Reset your password', intro: 'Enter your email. We send you a code.', email: 'Email', send: 'Send code',
    sent: 'If that email is registered, a code has been sent. Enter it below with your new password.',
    code: 'Code from the email', newPassword: 'New password', reset: 'Save new password', done: 'Your password is changed. You can log in now.',
    invalidCode: 'This code is not valid or has expired.',
  },

  verify: {
    title: 'Confirm your email', intro: 'We sent a code to your email. Enter it here.', code: 'Code from the email', confirm: 'Confirm',
    resend: 'Send the code again', resent: 'We sent a new code.', done: 'Your email is confirmed.',
    banner: 'Please confirm your email.', bannerAction: 'Confirm now', devNote: 'Development: the code is printed in the server window.',
  },

  onboarding: {
    buyerTitle: 'Where do you buy?', buyerIntro: 'We show you produce from near you first.', district: 'District', chooseDistrict: 'Choose your district',
    vendorTitle: `Set up your ${SELLER_LOWER} account`, nin: 'ID number (NIN)', ninHint: 'Used once to check who you are. It stays private.',
    consent: 'I agree that AgriTrade checks my ID number.', storeName: 'Name of your store', storeHint: 'For example Kamara Farm',
    storeDescription: 'About your store', storeDistrict: 'Where is your store?', submit: 'Send for approval',
    idNotAllowed: 'This ID cannot be used. Please contact support.', alreadySent: 'Your details are already with us.',
    emailFirst: 'Please confirm your email first.',
    waitingTitle: 'We are checking your details', waitingText: 'You will be able to sell as soon as an admin approves your account. This can take a little while.',
    rejectedTitle: 'We need you to fix something', rejectedFix: 'Fix and send again', approvedTitle: 'You are approved!', approvedText: 'Your store is ready.', start: 'Start selling',
    checkAgain: 'Check again', pending: 'Waiting for approval',
  },

  tabs: {
    home: 'Home', search: 'Search', cart: 'Cart', orders: 'Orders', profile: 'Profile',
    dashboard: 'Dashboard', listings: 'Produce', store: 'Store',
  },

  profile: {
    title: 'Profile', signedInAs: 'Signed in as', role: 'You are using the app as', buyer: 'Buyer', vendor: SELLER, switchTo: 'Switch to',
    logout: 'Log out', logoutTitle: 'Log out?', logoutText: 'You will need your email or phone number and password to log in again.',
    contact: 'Contact', notVerified: 'Email not confirmed',
  },


  prices: {
    title: 'Market prices', intro: 'What crops cost in the markets. Each price is a low and a high for one unit, on the day it was seen.', allDistricts: 'All districts', allMarkets: 'All markets',
    none: 'No prices yet', noneText: 'Market prices will show here once they are recorded. Check again soon.', old: 'Old price', per: 'Unit of sale:', chart: 'Price chart',
    noHistory: 'No prices in the last 90 days', alertMe: 'Tell me when the price changes', alertTitle: 'Price alert', alertIntro: 'We will send you a notice when a new price fits.',
    below: 'Goes below', above: 'Goes above', anyChange: 'Any new price', alertPrice: 'Price (SLE)', alertPriceHint: 'The usual price is used (the middle of low and high).', alertSave: 'Save alert', alertSaved: 'Alert saved. We will tell you.',
    myAlerts: 'My alerts', noAlerts: 'No alerts', noAlertsText: 'Open a crop on the Price Board and choose "Tell me when the price changes".', remove: 'Remove',
    whenAbove: (p: string, u: string) => `When the price per ${u} goes above ${p}`, whenBelow: (p: string, u: string) => `When the price per ${u} goes below ${p}`, whenAny: (u: string) => `Any new price per ${u}`,
    open: 'Market prices',
  },
  account: {
    notifications: 'Notifications', notificationsNone: 'Nothing new', notificationsNoneText: 'We will tell you here when something happens to your orders or produce.',
    markAllRead: 'Mark all as read', unread: (n: number) => (n === 1 ? '1 new' : `${n} new`),
    password: 'Change password', passwordIntro: 'After you change it, you will be logged out everywhere and need to log in again.',
    currentPassword: 'Current password', newPassword: 'New password', newPasswordHint: 'At least 8 characters.', changePassword: 'Change password', passwordDone: 'Password changed. Please log in again.',
    blocked: 'Blocked stores', blockedNone: 'No blocked stores', blockedNoneText: 'Stores you block will not show up in your feed.', unblock: 'Unblock',
    block: 'Block this store', blockTitle: 'Block this store?', blockText: 'You will not see its produce any more. You can unblock it later in your Profile.', blockDone: 'Store blocked.',
    report: 'Report', reportBuyer: 'Report this buyer', reportRating: 'Report this rating', reportTitle: 'Report a problem', reportIntro: 'Tell us what is wrong. Our team will look at it.', reportReason: 'What is the problem?', reportNote: 'More details (optional)', reportSend: 'Send report', reportDone: 'Thank you. We will look at it.',
    reasons: { fake: 'It looks fake', unsafe: 'It is unsafe', not_fresh: 'Not fresh', abusive: 'Rude or abusive', other: 'Something else' },
    alsoBuyer: 'I also want to buy', alsoVendor: 'I also want to sell', alsoVendorText: 'Use the same account to sell. We will ask for a few details and check them before you can sell.', alsoBuyerText: 'Use the same account to buy produce.',
    editStore: 'Edit store details', storeName: 'Store name', storeAbout: 'About your store', storeDistrict: 'Where you are', storeSaved: 'Store details saved.', save: 'Save',
  },

  feed: {
    greeting: 'Fresh produce near you', searchPlaceholder: 'Search crops or stores', searchTitle: 'Search',
    filters: 'Filters', sponsored: 'Sponsored', emptyTitle: 'Nothing found', emptyText: 'Try fewer filters, or look again later. New produce comes in every day.',
    emptyFilteredText: 'No produce matches your filters.', clearFilters: 'Clear filters', loadMore: 'Loading more…', endOfList: 'That is everything for now.',
    noProduceStore: 'This store has nothing for sale right now.', youMayRemove: 'Try removing',
    from: 'from', perUnit: '/', moreUnits: 'Also sold by',
  },
  freshness: { fresh: 'Fresh', good: 'Good', sell_soon: 'Sell soon', expired: 'Expired' },
  stock: { in_stock: 'In stock', few_left: 'Few left', sold_out: 'Sold out' },
  filter: {
    title: 'Filters', category: 'Kind of produce', freshness: 'Freshness', unit: 'Sold by', price: 'Price (SLE)', priceNeedsUnit: 'Choose how it is sold to filter by price.',
    min: 'Lowest', max: 'Highest', district: 'Where', anyDistrict: 'Anywhere', rating: 'Rating', rating4: '4 stars and up', rating45: '4.5 stars and up', anyRating: 'Any',
    trust: 'Trusted stores', topSeller: 'Top Seller', verified: 'Verified', sort: 'Sort by', apply: 'Show results', clear: 'Clear all',
    sorts: { recommended: 'Recommended', newest: 'Newest', freshest: 'Freshest', price_low: 'Price: low to high', price_high: 'Price: high to low', nearest: 'Nearest', top_rated: 'Top rated' },
  },
  listing: {
    harvested: (d: number) => (d === 0 ? 'Harvested today' : d === 1 ? 'Harvested yesterday' : `Harvested ${d} days ago`),
    daysLeft: (d: number) => (d <= 0 ? 'Past its best' : d === 1 ? 'about 1 day left' : `about ${d} days left`),
    chooseOption: 'How much do you want?', option: 'Choose how to buy', quantity: 'Quantity', minimum: (n: number, unit: string) => `Smallest order: ${n} ${unit}`,
    setOf: (n: number) => `Set of ${n}`, addToCart: 'Add to cart', adding: 'Adding…', added: 'Added to your cart.', viewCart: 'View cart',
    about: 'About this produce', details: 'Details', store: 'Sold by', soldOut: 'This is sold out right now.', notFound: 'This produce is no longer for sale.',
    total: 'Total',
  },
  store: {
    produce: 'Produce', ratings: 'Ratings', memberSince: 'Member since', sales: 'Completed sales', noRatings: 'No ratings yet.', reply: 'Reply from the store',
    noRatingsText: 'Ratings appear after buyers finish an order.', verified: 'Verified', topSeller: 'Top Seller', notFound: 'This store is not available.',
    stars: (n: number) => `${n} out of 5 stars`, reviews: (n: number) => (n === 1 ? '1 rating' : `${n} ratings`),
  },


  cart: {
    title: 'Your cart', emptyTitle: 'Your cart is empty', emptyText: 'Find fresh produce and add it here.', browse: 'Find produce',
    fromStore: 'From', subtotal: 'Subtotal', checkout: 'Checkout', remove: 'Remove', removed: 'Removed from your cart.',
    priceChanged: (was: string, now: string) => `The price changed from ${was} to ${now}.`,
    notAvailable: 'This is no longer for sale.', insufficient: (n: number) => `Only ${n} left. Lower the amount or remove it.`, belowMinimum: 'This is below the smallest order.',
    fixFirst: 'Fix the items marked above first.', oneOrderPerVendor: 'Each vendor gets its own order, so you check out one store at a time.',
    guestNote: 'Your cart is kept on this phone. You sign in only when you check out.', signInToCheckout: 'Sign in to check out', newHere: 'New here? Create an account',
    skippedOne: 'One item from your cart could not be added because it is sold out or changed. The rest are in your cart.',
    skippedMany: (n: number) => `${n} items from your cart could not be added because they are sold out or changed. The rest are in your cart.`,
  },
  guest: {
    ordersTitle: 'See your orders', ordersText: 'Sign in to place orders and follow them here.',
    profileTitle: 'Your account', profileText: 'Sign in or create an account to buy, sell and manage your details.',
    signInFirst: 'Sign in to do this.',
  },
  checkout: {
    title: 'Checkout', items: 'Your order', discountCode: 'Discount code', apply: 'Apply', discount: 'Discount', total: 'You pay',
    codeApplied: (m: string) => `Code applied. You save ${m}.`, handover: 'How do you get it?', pickup: 'I will collect it', delivery: 'Deliver to me',
    note: 'Where and when? (optional)', noteHint: 'For example: Kambia market, Saturday morning', place: 'Place order and pay', placing: 'Placing your order…',
    holdInfo: 'Your produce is kept for you for 15 minutes while you pay.', empty: 'There is nothing in your cart for this store.',
    priceChanged: 'A price changed since you looked. Please check your cart again.', itemsUnavailable: 'Some items cannot be bought right now. Please check your cart.',
  },
  orders: {
    title: 'Orders', active: 'Active', past: 'Past', emptyActive: 'No active orders', emptyActiveText: 'When you buy something, you can follow it here.',
    emptyPast: 'No past orders yet', placed: 'Placed', total: 'Total', items: (n: number) => (n === 1 ? '1 item' : `${n} items`),
    status: {
      pending_payment: 'Waiting for payment', paid: 'Paid. Waiting for the vendor', fulfilled: 'Handed over', completed: 'Completed', expired: 'Expired',
      cancelled: 'Cancelled', disputed: 'Problem reported', refund_pending: 'Refund on its way', refunded: 'Refunded', paid_needs_review: 'Checking your payment',
    },
    next: {
      pending_payment: 'Pay now to keep your produce.', paid: 'The vendor will hand over your order. You can contact them below.',
      fulfilled: 'Did you get your order? Confirm to finish.', completed: 'This order is finished.', expired: 'You did not pay in time, so the produce went back on sale.',
      cancelled: 'You cancelled this order.', disputed: 'We are looking at the problem you reported. We will contact you.',
      refund_pending: 'Your refund is being arranged. We will tell you when it is paid.', refunded: 'Your money was returned.',
      paid_needs_review: 'We got your payment but need to check the order. We will contact you.',
    },
    pay: 'Pay with Monime', payAgain: 'Pay now', checking: 'Checking your payment…', checkAgain: 'I have paid: check now', notReceived: 'We have not received the payment yet. If you paid, wait a moment and check again.',
    paidThanks: 'Payment received. Thank you!', payCancelled: 'The payment was cancelled. You can try again.', payExpired: 'The payment page timed out. Try again.',
    payMismatch: 'The amount paid was different, so we are checking it. We will contact you.', holdLeft: (m: string) => `Time left to pay: ${m}`, holdOver: 'The time to pay is over.',
    cancel: 'Cancel order', cancelTitle: 'Cancel this order?', cancelText: 'Your produce goes back on sale. You have not paid, so nothing is charged.',
    confirm: 'I got my order', confirmTitle: 'Confirm you got it?', confirmText: 'This finishes the order and pays the vendor. Do this only when you have your produce.',
    problem: 'Report a problem', problemTitle: 'Report a problem', problemHint: 'Tell us what went wrong (at least 10 letters).', problemSend: 'Send report', problemSent: 'Your report was sent.',
    notFresh: 'Not as fresh as said', notFreshTitle: 'Not as fresh as said?', notFreshText: 'Tell us briefly. An admin will look. It only counts against the vendor if they confirm it.', notFreshSent: 'Thank you. Your report was sent.',
    contact: 'Contact the vendor', timeline: 'What happened', handover: 'Handover', rate: 'Rate this vendor', rateTitle: 'How was it?', rateComment: 'Your words (optional)', rateSend: 'Send rating', rated: 'You rated this order.', thanksRated: 'Thank you for rating!',
    autoComplete: (d: string) => `It finishes by itself on ${d} unless you report a problem.`,
  },


  vendor: {
    dashboardTitle: 'Your store', toHandOver: 'Orders to hand over', toHandOverNone: 'No orders waiting for you.', lowStock: 'Running low', expiring: 'Selling soon',
    stillAvailable: 'Still available?', stillAvailableText: 'Tell buyers this is still for sale.', yesStillAvailable: 'Yes, still available', balance: 'Your money',
    available: 'You can withdraw', pending: 'Coming soon (paid orders not finished)', addListing: 'Add produce', noListingsTitle: 'Nothing for sale yet', noListingsText: 'Add your first produce and buyers near you will see it.',
    storeStatus: { active: 'Your store is live', hidden: 'Your store is not visible yet', suspended: 'Your store is switched off' },
    listingsTitle: 'My produce', filterAll: 'All', status: { draft: 'Draft', active: 'For sale', paused: 'Paused', sold_out: 'Sold out', expired: 'Expired', removed: 'Removed', hidden_by_admin: 'Hidden by AgriTrade' },
    priceFlag: 'Your price is far from the usual price. An admin may look at it.', hiddenByAdmin: 'AgriTrade hid this listing. Contact support to find out why.',
    publish: 'Put it on sale', publishing: 'Publishing…', pause: 'Pause', resume: 'Put back on sale', soldOut: 'Mark sold out', relist: 'Sell again (copy)', remove: 'Remove',
    removeTitle: 'Remove this produce?', removeText: 'It disappears from the app. This cannot be undone. You cannot remove it while it has open orders.',
    soldOutTitle: 'Mark as sold out?', soldOutText: 'Buyers will no longer see it. You can put it back on sale later.',
    saved: 'Saved.', stock: 'How much you have', stockHint: 'The total you have now. Amounts held for buyers who are paying stay held.', held: (n: number) => `${n} held for buyers`,
    price: 'Price', editPrice: 'Change price', editStock: 'Change amount', photos: 'Photos', addPhoto: 'Add a photo', fromCamera: 'Take a photo', fromGallery: 'Choose from gallery',
    removePhoto: 'Remove photo', photoLimit: 'You can add up to 5 photos.', harvestLabel: 'When did you harvest?', description: 'About your produce', descriptionHint: 'Tell buyers about size, taste, how you grew it.',
    wizard: {
      title: 'Add produce', step: (n: number, of: number) => `Step ${n} of ${of}`, crop: 'What are you selling?', cropSearch: 'Search a crop', otherCrop: 'My crop is not in the list', otherName: 'Name of your crop',
      otherHint: 'Buyers see this name. An admin may add it to the list later.', requestCrop: 'Ask to add this crop to the list', options: 'How do you sell it?', optionsHint: 'Choose up to 4 ways. Each has its own price and amount.',
      pricePer: (u: string) => `Price per ${u} (SLE)`, amount: (u: string) => `How many ${u} do you have?`, minOrder: 'Smallest order (optional)', pieces: 'How many pieces in a set?', usual: (a: string, b: string) => `Usual price: ${a} to ${b}`,
      harvest: 'When did you harvest?', harvestToday: 'Today', harvestAgo: (n: number) => `${n} days ago`, fresh: 'It will be shown as', extras: 'More details (optional)', photosStep: 'Add photos', photosHint: 'Good photos sell faster. Up to 5, taken in daylight.',
      preview: 'Check and publish', publish: 'Publish', saveDraft: 'Save for later', created: 'Your produce is on sale!', draftSaved: 'Saved as a draft. Finish it from My produce.', uploading: (n: number, of: number) => `Sending photo ${n} of ${of}…`,
      needOption: 'Add at least one way to sell it.', fixPrices: 'Check the prices and amounts.',
    },
    ordersTitle: 'Orders', tabToDo: 'To hand over', tabProgress: 'In progress', tabPast: 'Past', handover: 'I handed it over', handoverTitle: 'Handed over?', handoverText: 'Say you handed this order to the buyer. They then confirm they got it, and your money is released.',
    buyer: 'Buyer', youEarn: 'You earn', saleAmount: 'Sale', ourFee: 'AgriTrade fee', monimeFee: 'Payment fee', waitingBuyer: 'Waiting for the buyer to confirm.', handedOver: 'Handed over. The buyer must confirm.', emptyToDo: 'Nothing to hand over',
    storeTitle: 'Store', requestCropTitle: 'Ask for a new crop', requestCropHint: 'Tell us the crop. An admin will add it to the list.', requestSent: 'Sent. We will tell you when it is decided.', myRatings: 'What buyers say', replyTo: 'Reply', replySend: 'Send reply', replyHint: 'You can reply once to each rating.',
    earningsTitle: 'Earnings', earningsNow: 'You can withdraw now', inProgress: 'On its way to you', withdrawn: 'Already withdrawn', lifetimeSales: 'Total sales', ourFees: 'AgriTrade fees', withdraw: 'Withdraw money', withdrawTitle: 'Withdraw to mobile money',
    withdrawIntro: (min: string) => `The smallest withdrawal is ${min}. Mobile money may charge a small fee.`, network: 'Mobile money network', orange: 'Orange Money', afrimoney: 'Afrimoney', phone: 'Phone number', amount: 'Amount (SLE)', all: 'All',
    withdrawSent: 'Withdrawal sent. It shows as paid when the network confirms.', withdrawals: 'Your withdrawals', statement: 'Money in and out', noStatement: 'No money moved yet.', loadMore: 'Show older',
    wd: { requested: 'Sending…', processing: 'On its way', completed: 'Paid', failed: 'Failed. Money returned' },
    row: { sale: 'Order paid', release: 'Order finished: money ready', wd_req: 'Withdrawal', wd_done: 'Withdrawal paid', wd_fee: 'Withdrawal fee', wd_fail: 'Withdrawal failed: money back', refund: 'Refund to buyer' },
    feeNote: (pct: number, who: string) => `AgriTrade keeps ${pct}% of each sale. ${who}`, feeVendor: 'The payment fee is taken from your earnings.', feePlatform: 'AgriTrade pays the payment fee.',
  },

  soon: { title: 'Coming soon', text: 'This part of the app is being built.' },
} as const;

export type Strings = typeof en;
/** One place to get the words. Later this can return Krio when the device or the user chooses it. */
export const t: Strings = en;
