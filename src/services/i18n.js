// Lightweight Bangla / English storefront dictionary.
// Keeps UI labels localized without touching merchant-authored product names/descriptions.

const LANG_KEY = 'storefront_lang_v1';
const LANG_EVENT = 'storefront-lang:change';

const DICT = {
  en: {
    shop: 'Shop',
    home: 'Home',
    cart: 'Cart',
    wishlist: 'Wishlist',
    trackOrder: 'Track order',
    about: 'About',
    contact: 'Contact',
    account: 'Account',
    searchPlaceholder: 'Search products…',
    addToCart: 'Add to cart',
    orderNow: 'Order now',
    orderOnWhatsApp: 'Order on WhatsApp',
    outOfStock: 'Out of stock',
    inStock: 'in stock',
    sold: 'sold',
    featuredProducts: 'Featured products',
    allProducts: 'All products',
    browseAll: 'Browse all',
    viewAll: 'View all',
    checkout: 'Checkout',
    placeOrder: 'Place order',
    placingOrder: 'Placing order…',
    codSubtext: 'Cash on delivery — pay when your order arrives.',
    insideDhaka: 'Inside Dhaka',
    outsideDhaka: 'Outside Dhaka',
    subtotal: 'Subtotal',
    delivery: 'Delivery',
    discount: 'Discount',
    total: 'Total',
    promoCode: 'Promo code',
    apply: 'Apply',
    tryAgain: 'Try again',
    loadCatalogError: 'We’re having trouble loading products right now.',
    contactToOrder: 'Need help? Order directly on WhatsApp',
    quickOrderTitle: 'Quick Order (Cash on Delivery)',
    paymentMethod: 'Payment method',
    codOption: 'Cash on Delivery (Pay at doorstep)',
    advanceOption: 'Advance / Delivery Charge via bKash, Nagad, Rocket',
    trxId: 'Transaction ID (TrxID)',
    senderPhone: 'Sender mobile number',
    advanceAmount: 'Amount sent (৳)',
    verifyPendingNote: 'Payment will be verified by the store before dispatch.',
    downloadInvoice: 'Print / Download Invoice',
    shareProduct: 'Share',
    linkCopied: 'Product link copied!',
    sortNewest: 'Newest',
    sortPriceAsc: 'Price: Low to High',
    sortPriceDesc: 'Price: High to Low',
    sortPopular: 'Most Popular',
    inStockOnly: 'In stock only',
    clearFilters: 'Clear filters',
    reviewModerated: 'Thank you! Your review has been submitted and will appear after store approval.',
    questionModerated: 'Thank you! Your question has been submitted and will appear once answered.',
    trackSubtitle: 'Enter your Order Number (or courier Tracking ID) and the phone number used at checkout.',
    phoneLabel: 'Phone number',
    orderNumberLabel: 'Order number or Tracking ID',
    trackButton: 'Track order',
  },
  bn: {
    shop: 'শপ',
    home: 'হোম',
    cart: 'কার্ট',
    wishlist: 'উইশলিস্ট',
    trackOrder: 'অর্ডার ট্র্যাক',
    about: 'আমাদের সম্পর্কে',
    contact: 'যোগাযোগ',
    account: 'অ্যাকাউন্ট',
    searchPlaceholder: 'পণ্য খুঁজুন…',
    addToCart: 'কার্টে যোগ করুন',
    orderNow: 'এখনই অর্ডার করুন',
    orderOnWhatsApp: 'হোয়াটসঅ্যাপে অর্ডার করুন',
    outOfStock: 'স্টক শেষ',
    inStock: 'স্টকে আছে',
    sold: 'বিক্রি হয়েছে',
    featuredProducts: 'জনপ্রিয় পণ্যসমূহ',
    allProducts: 'সকল পণ্য',
    browseAll: 'সব পণ্য দেখুন',
    viewAll: 'সব দেখুন',
    checkout: 'চেকআউট',
    placeOrder: 'অর্ডার কনফার্ম করুন',
    placingOrder: 'অর্ডার প্রক্রিয়াকরণ হচ্ছে…',
    codSubtext: 'ক্যাশ অন ডেলিভারি — পণ্য হাতে পেয়ে মূল্য পরিশোধ করুন।',
    insideDhaka: 'ঢাকার ভিতরে',
    outsideDhaka: 'ঢাকার বাইরে',
    subtotal: 'সাবটোটাল',
    delivery: 'ডেলিভারি চার্জ',
    discount: 'ডিসকাউন্ট',
    total: 'সর্বমোট',
    promoCode: 'প্রোমো কোড',
    apply: 'প্রয়োগ করুন',
    tryAgain: 'আবার চেষ্টা করুন',
    loadCatalogError: 'এই মুহূর্তে পণ্য লোড করতে সমস্যা হচ্ছে।',
    contactToOrder: 'সাহায্য প্রয়োজন? সরাসরি হোয়াটসঅ্যাপে অর্ডার করুন',
    quickOrderTitle: 'দ্রুত অর্ডার করুন (ক্যাশ অন ডেলিভারি)',
    paymentMethod: 'পেমেন্ট মাধ্যম',
    codOption: 'ক্যাশ অন ডেলিভারি (হাতে পেয়ে টাকা দিন)',
    advanceOption: 'বিকাশ / নগদ / রকেট এ অগ্রিম পেমেন্ট',
    trxId: 'ট্রানজেকশন আইডি (TrxID)',
    senderPhone: 'যে নম্বর থেকে টাকা পাঠিয়েছেন',
    advanceAmount: 'পাঠানো টাকার পরিমাণ (৳)',
    verifyPendingNote: 'ডেলিভারির আগে শপ আপনার পেমেন্ট যাচাই করবে।',
    downloadInvoice: 'ইনভয়েস প্রিন্ট / ডাউনলোড',
    shareProduct: 'শেয়ার করুন',
    linkCopied: 'পণ্যের লিংক কপি হয়েছে!',
    sortNewest: 'নতুন পণ্য',
    sortPriceAsc: 'কম থেকে বেশি দাম',
    sortPriceDesc: 'বেশি থেকে কম দাম',
    sortPopular: 'সর্বাধিক জনপ্রিয়',
    inStockOnly: 'শুধু স্টকে আছে',
    clearFilters: 'ফিল্টার মুছুন',
    reviewModerated: 'ধন্যবাদ! আপনার রিভিউ জমা হয়েছে এবং অনুমোদনের পর দেখা যাবে।',
    questionModerated: 'ধন্যবাদ! আপনার প্রশ্ন জমা হয়েছে, উত্তর দেওয়ার পর দেখা যাবে।',
    trackSubtitle: 'আপনার অর্ডার নম্বর এবং অর্ডার করার সময় দেওয়া মোবাইল নম্বর দিন।',
    phoneLabel: 'মোবাইল নম্বর',
    orderNumberLabel: 'অর্ডার নম্বর অথবা ট্র্যাকিং আইডি',
    trackButton: 'অর্ডার খুঁজুন',
  },
};

let defaultLang = 'en';

export function setDefaultStorefrontLang(lang) {
  if (lang === 'bn' || lang === 'en') defaultLang = lang;
}

export function getLang() {
  try {
    const saved = localStorage.getItem(LANG_KEY);
    if (saved === 'bn' || saved === 'en') return saved;
  } catch {}
  return defaultLang;
}

export function setLang(next) {
  const lang = next === 'bn' ? 'bn' : 'en';
  try { localStorage.setItem(LANG_KEY, lang); } catch {}
  if (typeof document !== 'undefined') {
    document.documentElement.lang = lang;
  }
  window.dispatchEvent(new CustomEvent(LANG_EVENT, { detail: { lang } }));
}

export function onLangChange(handler) {
  const listener = (e) => handler(e.detail?.lang || getLang());
  window.addEventListener(LANG_EVENT, listener);
  return () => window.removeEventListener(LANG_EVENT, listener);
}

export function t(key) {
  const lang = getLang();
  return DICT[lang]?.[key] ?? DICT.en[key] ?? key;
}
