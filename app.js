const KEY = 'gst_invoice_v1';
const CUSTOMER_KEY = `${KEY}_customers`;
const ITEM_KEY = `${KEY}_catalog_items`;
const PROFILE_KEYS = {
  seller: `${KEY}_seller_profiles`,
  bank: `${KEY}_bank_profiles`,
  terms: `${KEY}_terms_profiles`
};
const RESET_KEY = `${KEY}_reset`;
const CSV_HANDLE_DB = 'invoice-generator-csv-access';
const CSV_HANDLE_STORE = 'directories';
const CSV_DIRECTORY_KEY = 'app-csv-folder';
const STATES = [['01', 'Jammu & Kashmir'], ['02', 'Himachal Pradesh'], ['03', 'Punjab'], ['04', 'Chandigarh'], ['05', 'Uttarakhand'], ['06', 'Haryana'], ['07', 'Delhi'], ['08', 'Rajasthan'], ['09', 'Uttar Pradesh'], ['10', 'Bihar'], ['11', 'Sikkim'], ['12', 'Arunachal Pradesh'], ['13', 'Nagaland'], ['14', 'Manipur'], ['15', 'Mizoram'], ['16', 'Tripura'], ['17', 'Meghalaya'], ['18', 'Assam'], ['19', 'West Bengal'], ['20', 'Jharkhand'], ['21', 'Odisha'], ['22', 'Chhattisgarh'], ['23', 'Madhya Pradesh'], ['24', 'Gujarat'], ['26', 'Dadra & Nagar Haveli and Daman & Diu'], ['27', 'Maharashtra'], ['29', 'Karnataka'], ['30', 'Goa'], ['31', 'Lakshadweep'], ['32', 'Kerala'], ['33', 'Tamil Nadu'], ['34', 'Puducherry'], ['35', 'Andaman & Nicobar'], ['36', 'Telangana'], ['37', 'Andhra Pradesh'], ['38', 'Ladakh']];
const LABELS = ['ORIGINAL FOR RECIPIENT', 'DUPLICATE FOR TRANSPORTER', 'TRIPLICATE FOR SUPPLIER'];
// Rule 48: a goods invoice has 3 copies, a SERVICES invoice only 2 (Original for Recipient, Duplicate for Supplier).
const SERVICE_LABELS = ['ORIGINAL FOR RECIPIENT', 'DUPLICATE FOR SUPPLIER'];
// A services invoice: every named item has a SAC (code starting 99). A mixed or empty bill keeps the 3 goods copies.
const isServiceOnlyInvoice = () => { const named = (S.items || []).filter(item => String(item.name || '').trim()); return named.length > 0 && named.every(item => /^99/.test(String(item.hsn || '').trim())); };
const invoiceLabels = () => (isServiceOnlyInvoice() ? SERVICE_LABELS : LABELS);
const QUANTITY_UNITS = ['Nos', 'Kg', 'Gm', 'Litre', 'Metre', 'Sq. metre', 'Box', 'Packet', 'Set', 'Pair', 'Dozen', 'Quintal', 'Tonne', 'Bag', 'Crate', 'Bunch'];
// GST rates after the 22 Sep 2025 reform (56th GST Council): 0, 5, 18 and the 40% slab for select luxury/sin goods.
// 12% and 28% were removed; they are still accepted for older invoices/items and shown as "old rate".
// Union territories WITHOUT a legislature charge UTGST instead of SGST on a supply inside the territory (UTGST Act 2017, s.1(2) and 2(8)):
// 04 Chandigarh, 26 Dadra & Nagar Haveli and Daman & Diu, 31 Lakshadweep, 35 Andaman & Nicobar, 38 Ladakh, 97 Other Territory.
// Delhi, Puducherry and Jammu & Kashmir have a legislature and keep SGST. A supply between two different territories is inter-state (IGST).
const UTGST_STATES = ['04', '26', '31', '35', '38', '97'];
const stateTaxWord = code => (UTGST_STATES.includes(String(code || '').trim().padStart(2, '0')) ? 'UTGST' : 'SGST');
// Goods rates since 22 Sep 2025 (Notification 9/2025-CT(Rate)): 5, 18, 40, and the special rates 3 (gold, silver, jewellery), 1.5 (diamonds),
// 0.25 (rough diamonds, precious stones) and 0.1 (goods sold to a registered merchant exporter, Notifications 40/2017 and 41/2017).
const SPECIAL_GST_RATES = [0.1, 0.25, 1.5, 3];
const GST_RATES = [0, ...SPECIAL_GST_RATES, 5, 18, 40];
const LEGACY_GST_RATES = [12, 28];
const KNOWN_GST_RATES = [...GST_RATES, ...LEGACY_GST_RATES].sort((a, b) => a - b);
// The seller's tax type: 'gst' (a tax invoice, the default), 'none' (a plain bill) or 'own' (a named fee, for example a mandi fee).
const TAX_MODES = [['gst', 'GST: a tax invoice with GSTIN, HSN and GST'], ['none', 'No tax: a plain bill or bill of supply'], ['composition', 'Composition scheme: a bill of supply with no GST'], ['own', 'My own tax or fee, for example a mandi fee']];
// A composition scheme seller is stored as 'composition' but works like a No tax seller everywhere (a bill of supply, no GST, no GSTR-1),
// plus the required wording on the bill and no sales to another state.
const isComposition = seller => Boolean(seller) && seller.taxMode === 'composition';
const taxModeOf = seller => (seller && (seller.taxMode === 'none' || seller.taxMode === 'composition' || seller.taxMode === 'own') ? (seller.taxMode === 'composition' ? 'none' : seller.taxMode) : 'gst');
const taxModeRaw = seller => (isComposition(seller) ? 'composition' : taxModeOf(seller));
const COMPOSITION_WORDING = 'Composition taxable person, not eligible to collect tax on supplies';
// the stop message for a sale to another state, shared by the save check and the warning on the invoice
const compositionInterstate = state => (isComposition(state?.seller) && state.seller.state && state.meta?.pos && state.seller.state !== state.meta.pos ? state.meta.pos : '');
// Whether the seller's GSTIN is printed: on GST invoices unless switched off; on a bill of supply (No tax) whenever the seller has one,
// because a registered seller's bill of supply must carry it (CGST Rule 49). Never on a bill with your own fee.
const sellerGstinShown = seller => Boolean(seller?.gstin) && (taxModeOf(seller) === 'none' || taxModeOf(seller) === 'gst');   // Rule 46(a) / 49: a GST seller's GSTIN is compulsory, never hidden
const taxNameOf = seller => String(seller?.taxName || '').trim() || 'Fee';
// The title of a bill that is not a GST tax invoice. A seller WITH a GSTIN issues a bill of supply (section 31(3)(c), Rule 49), and a composition seller
// must head it with the Rule 5 words, so both print BILL OF SUPPLY. A seller WITHOUT a GSTIN may use a neutral name (BILL, CASH MEMO) but never "Tax Invoice" (section 32).
const billTitleOf = seller => {
  if (isComposition(seller) || String(seller?.gstin || '').trim()) return 'BILL OF SUPPLY';
  const typed = String(seller?.billTitle || '').trim();
  return typed && !/tax\s*invoice/i.test(typed) ? typed : 'BILL';
};
const invoiceTaxMode = () => taxModeOf(S.seller);                                          // the invoice on the sheet
const businessTaxMode = () => taxModeOf((archivePreviewOriginalState || S).seller);       // the business using the app (not an invoice being viewed)
const itemFeeOf = v => { const n = Number(String(v ?? '').trim().replace('%', '')); return Number.isFinite(n) && n > 0 && n <= 100 ? Math.round(n * 100) / 100 : 0; };
// The tax fields the item forms ask for: one for each tax type that your seller profiles (or the invoice) use,
// so an item is filled in once and works under every seller. The list and the invoice use the one of the active seller.
// HSN/SAC is shown for GST sellers and for a No tax seller who has a GSTIN (a registered seller's bill of supply needs it).
const itemHsnShown = () => businessTaxMode() === 'gst' || (businessTaxMode() === 'none' && Boolean((archivePreviewOriginalState || S).seller?.gstin));
function itemFormTaxFields() {
  const modes = new Set([businessTaxMode(), ...sellerProfiles.map(taxModeOf)]);
  const own = sellerProfiles.find(p => taxModeOf(p) === 'own' && String(p.taxName || '').trim()) || (taxModeOf(S.seller) === 'own' ? S.seller : null);
  return { gst: modes.has('gst'), fee: modes.has('own'), feeName: own ? taxNameOf(own) : 'Own tax', hsn: modes.has('gst') || sellerProfiles.some(p => taxModeOf(p) === 'none' && p.gstin) || itemHsnShown() };
}
// The tax % an item carries on an invoice: its GST rate, its fee, or nothing.
function itemTaxFor(item) {
  const mode = invoiceTaxMode();
  return mode === 'none' ? 0 : mode === 'own' ? (+item?.fee > 0 ? +item.fee : 0) : normalizeItemGst(item?.gst);
}
// The seller changed (another profile): the rows get the tax of the new tax type, and the price mode is plain for a bill.
function refreshRowTaxes(previousMode) {
  const mode = invoiceTaxMode();
  if (mode !== 'gst' && S.priceMode === 'incl') S.priceMode = 'excl';
  (S.items || []).forEach(row => {
    const name = String(row.name || '').trim().toLowerCase();
    const item = name ? catalogItems.find(c => String(c.name || '').trim().toLowerCase() === name) : null;
    if (mode === 'none') row.gst = 0;
    else if (item) row.gst = itemTaxFor(item);
    else if (mode === 'own' && previousMode !== 'own') row.gst = 0;
  });
}
// Called on every render: keeps the invoice consistent with the tax type, and sets the page classes the layout uses.
function enforceTaxMode() {
  const mode = invoiceTaxMode();
  if (mode !== 'gst' && S.priceMode === 'incl') S.priceMode = 'excl';
  if (mode === 'none') (S.items || []).forEach(row => { if (+row.gst) row.gst = 0; });
  const page = businessTaxMode();
  document.body.classList.toggle('tax-nongst', page !== 'gst');
  document.body.classList.toggle('tax-mode-none', page === 'none');
  document.body.classList.toggle('tax-mode-own', page === 'own');
}
const isLegacyGst = rate => LEGACY_GST_RATES.includes(Number(rate));
const gstLabel = rate => (isLegacyGst(rate) ? `${rate}% (old rate)` : SPECIAL_GST_RATES.includes(Number(rate)) ? `${rate}% (special)` : `${rate}%`);
// Rates offered in a dropdown: the current ones, plus the item's own old rate so existing data still displays correctly.
// 12% and 28% are offered on an invoice only when its "old rate" tick is on (the supply or advance was before 22 Sep 2025, section 14), or when the item already has one.
const gstOptionsFor = selected => {
  const oldOn = typeof S !== 'undefined' && S?.meta?.oldRate === true;
  const extra = oldOn ? LEGACY_GST_RATES : isLegacyGst(selected) ? [Number(selected)] : [];
  return extra.length ? [...new Set([...GST_RATES, ...extra])].sort((a, b) => a - b) : GST_RATES;
};
/* ---------- GSTIN validation (works offline) ----------
   error  = cannot be a GSTIN (wrong length/pattern, unknown state code) → blocks saving
   warn   = well-formed but the check character or PAN type letter does not match → ask the user to confirm
   ok     = well-formed and the check character matches ("looks valid" – it is NOT proof the GSTIN is registered) */
const GSTIN_FORMAT = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const GSTIN_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const PAN_HOLDER_TYPES = {
  A: 'Association of persons', B: 'Body of individuals', C: 'Company', F: 'Firm / LLP', G: 'Government',
  H: 'Hindu undivided family', J: 'Artificial juridical person', L: 'Local authority', P: 'Individual / proprietor', T: 'Trust'
};
const GST_PORTAL_URL = 'https://services.gst.gov.in/services/searchtp';

function gstinCheckChar(first14) {
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const product = GSTIN_CHARS.indexOf(first14[i]) * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return GSTIN_CHARS[(36 - (sum % 36)) % 36];
}

function validateGstin(value) {
  const gstin = String(value ?? '').trim().toUpperCase();
  if (!gstin) return { status: 'empty', gstin: '' };
  if (!GSTIN_FORMAT.test(gstin)) {
    return { status: 'error', gstin, message: gstin.length !== 15 ? `A GSTIN has 15 characters (this has ${gstin.length}).` : 'Format looks wrong. A GSTIN looks like 27AAAPL1234C1Z5.' };
  }
  const stateCode = gstin.slice(0, 2);
  const stateName = STATES.find(([code]) => code === stateCode)?.[1] || { 97: 'Other Territory', 99: 'Centre Jurisdiction' }[stateCode] || '';
  if (!stateName) return { status: 'error', gstin, message: `State code ${stateCode} is not a valid GST state code.` };
  const pan = gstin.slice(2, 12);
  const holderType = PAN_HOLDER_TYPES[pan[3]] || '';
  const info = { gstin, stateCode, stateName, pan, holderType };
  if (gstinCheckChar(gstin) !== gstin[14]) {
    return { status: 'warn', kind: 'typo', ...info, message: 'The last (check) character does not match the rest, so a character may be mistyped. Use Verify to look it up on the GST portal.' };
  }
  if (!holderType) {
    return { status: 'warn', kind: 'pan', ...info, message: `The PAN inside this GSTIN has an unusual type letter “${pan[3]}”. Use Verify to look it up on the GST portal.` };
  }
  return { status: 'ok', ...info, message: `Looks valid · ${stateName} · PAN ${pan} · ${holderType}` };
}

// Kept as a drop-in for the old regex: only "cannot be a GSTIN" problems block saving.
const GST_RE = { test: value => validateGstin(value).status !== 'error' };

function gstinHintHTML(value) {
  const result = validateGstin(value);
  if (result.status === 'empty') return '';
  if (result.status === 'error') return `<span class="gstin-msg is-error">✕ ${esc(result.message)}</span>`;
  return `<span class="gstin-msg ${result.status === 'ok' ? 'is-ok' : 'is-warn'}">${result.status === 'ok' ? '✓' : '⚠'} ${esc(result.message)}</span> <button type="button" class="btn btn-link btn-sm p-0 gstin-verify" data-gst-verify="${esc(result.gstin)}" title="Copies the GSTIN and opens the official GST portal search page">Verify on GST portal ↗</button>`;
}

function gstinBadgeHTML(value) {
  const result = validateGstin(value);
  if (result.status === 'error') return ` <span class="badge text-bg-danger" title="${esc(result.message)}">Invalid</span>`;
  // Plain words ("May be wrong"; the hover text gives the exact reason), and a Verify button (copies the GSTIN, opens the GST portal's taxpayer search)
  if (result.status === 'warn') return ` <span class="badge text-bg-warning" title="${esc(result.message)}">May be wrong</span> <button type="button" class="gstin-verify-link" data-gst-verify="${esc(result.gstin)}" title="Copies the GSTIN and opens the GST portal's Search Taxpayer page">Verify ↗</button>`;
  return '';
}
const IFSC_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/;

function shouldCloseQuantityMenu(row) {
  if (row !== 0) return true;
  return Number(S.items[0]?.qty) > 0 && Boolean(S.items[0]?.unitExplicit);
}

/* ---------- no built-in customers or items ----------
   A new user starts with nothing: customers and items come only from the user's own data folder.
   (The arrays stay so the index arithmetic elsewhere keeps working.) */
const DEMO_CUSTOMERS = [];
const DEMO_ITEMS = [];

/* ---------- invoice templates ----------
   A template is a LAYOUT for the top (title, seller, invoice details, customer) and bottom (bank, QR, signature, terms)
   of the invoice. The items/totals table is identical in every template. Each template has its own styling options,
   and one template is the default for new invoices. The style in use is saved inside every invoice. */
const TEMPLATES = [
  ['classic', 'Classic', 'Boxed header with the logo beside your company details.'],
  ['modern', 'Modern', 'Coloured banner, invoice details as chips and card-style bank and signature.'],
  ['elegant', 'Elegant', 'Centred letterhead with framed details and a one-row bottom.'],
  ['minimal', 'Minimal', 'Clean and airy: company on the left, invoice details listed on the right, no boxes.'],
  ['corporate', 'Corporate', 'Two-tone header with a coloured company panel and a joined bank, QR and signature strip.']
];
const TEMPLATE_DEFAULT_ACCENT = { classic: '#000000', modern: '#2563eb', elegant: '#0f766e', minimal: '#be123c', corporate: '#1e3a8a' };
const TEMPLATE_LOGO_DEFAULT = { classic: 'right', modern: 'left', elegant: 'left', minimal: 'left', corporate: 'left' };
const DEFAULT_TEMPLATE_OPTIONS = { showLogo: true, compact: false, fontSize: 'md', logoPosition: 'right', showBank: true, showQr: true, showSignature: true, showTerms: true };
const DEFAULT_STYLE = { template: 'classic', accent: TEMPLATE_DEFAULT_ACCENT.classic, ...DEFAULT_TEMPLATE_OPTIONS };
const TEMPLATE_KEY = 'gst_invoice_templates_v1';

// Returns a complete, valid style. Invoices saved before templates existed simply become Classic.
function normalizeStyle(raw = {}) {
  const template = TEMPLATES.some(([key]) => key === raw.template) ? raw.template : 'classic';
  return {
    ...DEFAULT_TEMPLATE_OPTIONS, ...raw, template,
    accent: /^#[0-9a-f]{6}$/i.test(raw.accent || '') ? raw.accent : TEMPLATE_DEFAULT_ACCENT[template],
    showLogo: raw.showLogo !== false,
    compact: raw.compact === true,
    fontSize: ['sm', 'md', 'lg'].includes(raw.fontSize) ? raw.fontSize : 'md',
    logoPosition: ['left', 'right'].includes(raw.logoPosition) ? raw.logoPosition : TEMPLATE_LOGO_DEFAULT[template]
  };
}

// The style stored on an invoice (current invoice or a saved snapshot).
function invoiceStyle(state = S) {
  return normalizeStyle(state?.style || {});
}

// Colour variables as plain hex values (print and PDF capture render these reliably).
function accentVars(hex) {
  const n = parseInt(hex.slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  const tint = amount => [r, g, b].map(v => Math.round(v + (255 - v) * amount).toString(16).padStart(2, '0')).join('');
  const light = (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.62;
  return `--inv-accent:${hex};--inv-accent-soft:#${tint(0.92)};--inv-accent-line:#${tint(0.7)};--inv-accent-text:${light ? '#111827' : '#ffffff'}`;
}

/* ---------- paper sizes ---------- */
// printable = usable page height in mm for A4 / A5 / half-page; receipts (thermal rolls) have no fixed height.
const PAPERS = {
  a4: { label: 'A4 (full page)', w: 210, h: 297, margin: '8mm 2mm 12mm 2mm', printable: 277 },
  a4half: { label: 'A4 half page', w: 210, h: 148.5, margin: '4mm 4mm 5mm 4mm', printable: 138 },
  a5: { label: 'A5', w: 148, h: 210, margin: '6mm 3mm 8mm 3mm', printable: 194 },
  thermal80: { label: 'Thermal 80 mm', w: 80, receipt: true },
  thermal58: { label: 'Thermal 58 mm', w: 58, receipt: true }
};

function loadTemplateSettings() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(TEMPLATE_KEY) || '{}') || {}; } catch { saved = {}; }
  return {
    defaultTemplate: TEMPLATES.some(([key]) => key === saved.defaultTemplate) ? saved.defaultTemplate : 'classic',
    paper: PAPERS[saved.paper] ? saved.paper : 'a4',
    options: saved.options && typeof saved.options === 'object' ? saved.options : {}
  };
}
let templateSettings = loadTemplateSettings();

function saveTemplateSettings() {
  try { localStorage.setItem(TEMPLATE_KEY, JSON.stringify(templateSettings)); } catch (error) { console.warn('Could not save template settings.', error); }
  touchSettings();
}

// Full style (layout + the user's saved options) for one template.
const templateStyle = key => normalizeStyle({ ...(templateSettings.options[key] || {}), template: key });
const defaultTemplateStyle = () => templateStyle(templateSettings.defaultTemplate);

// Today as YYYY-MM-DD in the computer's own time zone. (toISOString() gives the UTC date, which is the previous day in India
// between midnight and 5:30 am.)
function todayISO() {
  const now = new Date();
  const pad = n => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

// Invoice-level discount. It is taken off the taxable amount (before GST), so the GST of every slab is worked out on the reduced amount.
function invoiceDiscountAmount(taxableBefore, discount, grossBefore = taxableBefore) {
  const value = Math.max(0, Number(discount?.value) || 0);
  if (!(taxableBefore > 0) || !value) return { amount: 0, percent: 0, capped: false, billDiscount: 0 };
  if (discount.type === 'amount') {
    if (discount.basis === 'final' && grossBefore > 0) {
      // The rupees typed are what the customer should pay less on the final bill (GST included).
      // The part taken off the taxable amount is smaller: the GST on it comes off as well.
      const billDiscount = Math.min(value, grossBefore);
      const amount = round2(billDiscount * taxableBefore / grossBefore);
      return { amount, percent: Math.round(amount / taxableBefore * 1e6) / 1e4, capped: value > grossBefore, billDiscount };
    }
    const amount = Math.min(value, taxableBefore);
    return { amount: round2(amount), percent: Math.round(amount / taxableBefore * 1e6) / 1e4, capped: value > taxableBefore, billDiscount: 0 };
  }
  const percent = Math.min(value, 100);   // a percentage is the same on the taxable amount and on the final amount
  return { amount: round2(taxableBefore * percent / 100), percent, capped: value > 100, billDiscount: 0 };
}
// Share of the invoice that is left after the discount (used by the statistics that work from saved invoices).
function snapshotNetFactor(snap) {
  let grossBefore = 0;
  const taxableBefore = (snap?.items || []).reduce((sum, line) => {
    const g = +line.gst || 0, base = Math.max(0, (+line.rate || 0) * (+line.qty || 0) - (+line.disc || 0));
    const net = snap.priceMode === 'incl' ? base / (1 + g / 100) : base;
    grossBefore += snap.priceMode === 'incl' ? base : base * (1 + g / 100);
    return sum + net;
  }, 0);
  const { amount } = invoiceDiscountAmount(taxableBefore, snap?.discount, grossBefore);
  return taxableBefore > 0 ? 1 - amount / taxableBefore : 1;
}

const EMPTY_STATE = {
  seller: { name: '', gstin: '', addr: '', mobile: '', email: '', state: '', logo: null },
  meta: { no: '', date: '', due: '', pos: '' },
  customer: { name: '', gstin: '', phone: '', email: '', billing: '', shipSame: true, shipping: '', shippingPhone: '', shippingEmail: '' },
  items: [{ name: '', hsn: '', rate: '', qty: '', unit: 'Nos', unitExplicit: false, gst: '', disc: '' }],
  bank: { bank: '', acc: '', ifsc: '', branch: '', upi: '', qrAmt: false },
  sign: { sig: null, companyName: '' },
  terms: { list: [''] },
  priceMode: 'excl', round: false, copies: 1, docType: 'invoice', lang: 'en', watermark: 'paid', paper: '',
  discount: { type: 'percent', value: '' },
  style: { ...DEFAULT_STYLE }
};
// Sample invoice shown ONLY in the template previews. A new user's invoice starts blank (see blankInvoice).
const DEMO_DATA = {
  ...structuredClone(EMPTY_STATE),
  seller: {
    ...EMPTY_STATE.seller,
    name: 'ABC Traders (Demo)',
    gstin: '27AAAAA0000A1Z2',
    addr: '123 Market Road new delhi, Delhi, 110092',
    mobile: '9876543210',
    email: 'seller@example.com',
    state: '27',
    logo: 'img/company%20logo.png'
  },
  meta: {
    no: 'INV-001',
    date: todayISO(),
    due: '',
    pos: '07'
  },
  customer: {
    name: 'Sample Customer',
    gstin: '',
    phone: '9876543210',
    email: 'customer@example.com',
    billing: '456 Example Street new delhi, Delhi, 110092',
    shipSame: true,
    shipping: '',
    shippingPhone: '',
    shippingEmail: ''
  },
  bank: {
    bank: 'Demo Bank',
    acc: '0000000000',
    ifsc: 'DEMO0000001',
    branch: 'Pune',
    upi: 'demo@example',
    qrAmt: false
  },
  sign: {
    sig: 'img/signature.png',
    companyName: 'ABC Traders (Demo)'
  },
  terms: {
    list: [
      'This is a demo invoice. Replace these terms with your own.',
      'Goods once sold cannot be taken back or exchanged.'
    ]
  }
};

// Place of supply decides the tax type: CGST + SGST when it is the seller's own state, IGST otherwise.
// It follows the customer: the state in their GSTIN, or the seller's own state for a customer without
// a GSTIN (a counter sale). It can still be changed by hand under Invoice details.
function placeOfSupplyFor(customer, seller = S.seller) {
  const code = String(customer?.gstin || '').trim().slice(0, 2);
  if (STATES.some(([c]) => c === code)) return code;
  return String(seller?.state || '');
}
function syncPlaceOfSupply() { S.meta.pos = placeOfSupplyFor(S.customer); }

// What stops an invoice or quotation from being saved: no date, no item, or an item without a quantity.
// The customer may be left out (a cash sale). Drafts are not checked: they can be finished later.
function invoiceSaveProblem(state = S, docWord = 'invoice') {
  if (!String(state.meta?.date || '').trim()) return `Choose the ${docWord} date.`;
  const date = String(state.meta.date), due = String(state.meta.due || ''), valid = String(state.meta.valid || '');
  if (due && due < date) return `The due date (${dt(due)}) is before the ${docWord} date (${dt(date)}). Choose a due date on or after it, or clear it.`;
  if (valid && valid < date) return `The valid-until date (${dt(valid)}) is before the ${docWord} date (${dt(date)}).`;
  const items = state.items || [];
  if (!items.some(item => String(item.name || '').trim())) return `Add at least one item to the ${docWord}.`;
  const index = items.findIndex(item => String(item.name || '').trim() && !(+item.qty > 0));
  if (index >= 0) return `Item ${index + 1} (${String(items[index].name).trim()}) has no quantity. Enter a quantity above zero, or delete the row.`;
  // A composition scheme seller cannot make a sale to another state (CGST Act Section 10(2)(b)).
  if (docWord === 'invoice' && compositionInterstate(state)) return `You are a composition scheme seller, so you cannot sell to another state. The place of supply is ${stName(state.meta.pos)}, but your state is ${stName(state.seller.state)}. Change the place of supply, or use a different seller.`;
  // GST tax invoice only (Rule 46): the invoice number, and the buyer's details on a large sale
  if (docWord === 'invoice' && taxModeOf(state.seller) === 'gst') {
    const no = String(state.meta.no || '').trim() || (numbering.auto ? nextInvoiceNumber(date) : '');
    if (no.length > 16) return `Invoice number ${no} is ${no.length} characters long. GST allows at most 16 characters. Shorten the number or its prefix.`;
    if (no && !/^[A-Za-z0-9/-]+$/.test(no)) return `Invoice number ${no} has characters GST does not accept. Use only letters, numbers, / and -.`;
    if (gstr1Settings.bigTurnover) {   // yearly turnover above ₹5 crore: HSN of at least 6 digits
      const short = items.findIndex(item => String(item.name || '').trim() && !/^(\d{6}|\d{8})$/.test(String(item.hsn || '').trim()));
      if (short >= 0) {
        const code = String(items[short].hsn || '').trim();
        return `Item ${short + 1} (${String(items[short].name).trim()}) ${code ? `has HSN/SAC ${code}, which is too short` : 'has no HSN/SAC code'}. Your yearly turnover is above ₹5 crore, so GST needs at least 6 digits. Correct it in Item Details, or type a 6-digit code on the invoice.`;
      }
    }
    const buyer = state.customer || {};
    const registered = Boolean(String(buyer.gstin || '').trim());
    const total = money2(calc().total);
    if (registered || total >= GST_BUYER_DETAILS_LIMIT) {
      const missing = [!String(buyer.name || '').trim() && 'name', !String(buyer.billing || '').trim() && 'billing address'].filter(Boolean);
      if (missing.length) return registered
        ? `The customer has a GSTIN, so GST needs the customer's ${missing.join(' and ')} on the invoice.`
        : `This invoice is ${rs(total)}, to a customer without a GSTIN. GST needs the customer's ${missing.join(' and ')} on it when the amount is ₹50,000 or more.`;
    }
  }
  return '';
}
const GST_BUYER_DETAILS_LIMIT = 50000;   // Rule 46: an unregistered buyer's name, address and state are needed from this invoice value

// CSV safety: a cell that starts with = + - @ (or a tab or line break) can run as a formula when the file is opened
// in Excel or Google Sheets. Such text is written with a leading apostrophe, which spreadsheets treat as "this is text".
// The app removes that apostrophe again when it reads the file, so the data comes back exactly as it was.
// Plain numbers such as -4 or +5 are left alone.
const CSV_FORMULA_START = /^'*[=+\-@\t\r]/;   // any apostrophes, then a formula character
function csvSafeText(value) {
  const text = String(value ?? '');
  if (/^[+-]?\d+(\.\d+)?$/.test(text)) return text;
  return CSV_FORMULA_START.test(text) ? `'${text}` : text;
}
// Exact opposite of csvSafeText: removes the one apostrophe it added.
const csvUnguard = text => (/^'+[=+\-@\t\r]/.test(text) ? text.slice(1) : text);

// Checks for business and payment details. Each returns a message, or '' when the value is fine or empty.
// Phone: an Indian number is 10 digits (a +91 / 91 country code or a leading 0 may be added); a number with another
// country code (+44 …) has 8 to 15 digits. Spaces, - and brackets are allowed for readability.
const phoneProblem = value => {
  const text = String(value || '').trim();
  if (!text) return '';
  if (!/^\+?[\d\s().-]+$/.test(text) || (text.match(/\+/g) || []).length > 1) return 'The phone number can only have digits, spaces, + and -.';
  let digits = text.replace(/\D/g, '');
  if (text.startsWith('+') && !digits.startsWith('91')) {
    return digits.length >= 8 && digits.length <= 15 ? '' : 'An international number needs 8 to 15 digits after the +.';
  }
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  if (!/^[1-9]\d{9}$/.test(digits)) return 'Enter a 10-digit phone number. You can add +91 or a leading 0.';
  if (/^(\d)\1{9}$/.test(digits)) return 'This phone number does not look real (all the digits are the same).';
  return '';
};
// Email: name@domain.tld, no spaces, no double dots, a real-looking ending.
const emailProblem = value => {
  const text = String(value || '').trim();
  if (!text) return '';
  const ok = text.length <= 254 && !text.includes('..')
    && /^[A-Za-z0-9](?:[A-Za-z0-9._%+'-]{0,62}[A-Za-z0-9_%+'-])?@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*\.[A-Za-z]{2,24}$/.test(text);
  return ok ? '' : 'Enter a valid email address, for example name@example.com.';
};

// The phone and email boxes in a form: the first wrong one is marked and focused, and its message returned
// ('' when all are fine). Boxes that are hidden (for example shipping, when it is the same as billing) are skipped.
function formContactProblem(form, fields) {
  for (const [name, kind, label] of fields) {
    for (const input of form.querySelectorAll(`[name="${name}"]`)) {
      if (input.closest('[hidden]')) continue;
      const problem = (kind === 'email' ? emailProblem : phoneProblem)(input.value);
      if (problem) {
        markContactField(input, problem);
        input.focus();
        return `${label}: ${problem}`;
      }
    }
  }
  return '';
}

// Live hint under a phone or email box: shown when leaving a wrong box, gone as soon as it is right.
const CONTACT_INPUT = 'input[type="tel"], input[inputmode="email"], input[inputmode="tel"], input[name="mobile"], input[name="phone"], input[data-p$=".mobile"], input[data-p$=".phone"], input[data-p$="Phone"], input[data-p$=".email"], input[data-p$="Email"], input[data-ob="seller.mobile"], input[data-ob="seller.email"]';
const contactKind = input => (/mail/i.test(`${input.type} ${input.inputMode || ''} ${input.name || ''} ${input.dataset.p || ''} ${input.dataset.ob || ''}`) ? 'email' : 'phone');
function markContactField(input, problem) {
  input.classList.toggle('is-invalid', Boolean(problem));
  const roomy = input.closest('label.customer-drawer-field, .mb-3, .onboard-field, label.customer-field');
  let note = input.nextElementSibling?.classList?.contains('contact-feedback') ? input.nextElementSibling : null;
  if (problem && roomy) {
    if (!note) { note = document.createElement('div'); note.className = 'contact-feedback'; note.setAttribute('role', 'alert'); input.after(note); }
    note.textContent = problem;
  } else if (note) note.remove();
  if (!roomy) input.title = problem || '';
}
// Phone boxes take only digits, spaces, - ( ) and one + at the start: anything else typed or pasted is dropped at once.
document.addEventListener('input', e => {
  const input = e.target;
  if (!input?.matches?.(CONTACT_INPUT) || contactKind(input) !== 'phone') return;
  const before = input.value;
  let clean = before.replace(/[^\d\s()+-]/g, '');
  clean = clean.replace(/(?!^)\+/g, '').replace(/^\s+/, '').replace(/\s{2,}/g, ' ');   // + only as the first character; no double spaces
  if (clean === before) return;
  const caret = input.selectionStart ?? clean.length;
  const removedBeforeCaret = before.slice(0, caret).length - before.slice(0, caret).replace(/[^\d\s()+-]/g, '').replace(/(?!^)\+/g, '').length;
  input.value = clean;
  try { input.setSelectionRange(caret - removedBeforeCaret, caret - removedBeforeCaret); } catch { /* some boxes do not allow it */ }
}, true);   // first, so every other handler (saving the value) sees the cleaned text

document.addEventListener('focusout', e => {
  const input = e.target;
  if (!input?.matches?.(CONTACT_INPUT)) return;
  markContactField(input, (contactKind(input) === 'email' ? emailProblem : phoneProblem)(input.value));
});
document.addEventListener('input', e => {
  const input = e.target;
  if (!input?.matches?.(CONTACT_INPUT) || !input.classList.contains('is-invalid')) return;
  const problem = (contactKind(input) === 'email' ? emailProblem : phoneProblem)(input.value);
  if (!problem) markContactField(input, '');
});
const accountProblem = value => {
  const text = String(value || '').replace(/\s/g, '');
  return !text || /^\d{9,18}$/.test(text) ? '' : 'The account number should be 9 to 18 digits, with no letters.';
};
const upiProblem = value => {
  const text = String(value || '').trim();
  return !text || /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z][a-zA-Z0-9.-]{1,63}$/.test(text) ? '' : 'Enter a valid UPI ID, for example name@okhdfcbank.';
};
// The first two digits of a GSTIN are the state code, so they must match the state chosen for the business.
const gstinStateProblem = (gstin, state) => {
  const code = String(gstin || '').trim().slice(0, 2);
  if (!code || !state || !/^\d{2}$/.test(code) || code === String(state)) return '';
  const name = code2 => (STATES.find(([c]) => c === code2) || [])[1] || code2;
  return `The GSTIN starts with ${code} (${name(code)}), but the state chosen is ${state} (${name(String(state))}). Check the GSTIN or the state.`;
};
function sellerDetailsProblem(seller) {
  return phoneProblem(seller.mobile) || emailProblem(seller.email) || gstinStateProblem(seller.gstin, seller.state);
}
function bankDetailsProblem(bank) {
  return accountProblem(bank.acc) || upiProblem(bank.upi);
}

function blankInvoice() {
  const blank = structuredClone(EMPTY_STATE);
  blank.meta.date = todayISO();
  return blank;
}

let hasSavedInvoice = false;
let S = load();
// A ₹ discount is always taken off before GST (the "On final amount" choice was removed). The invoice being worked on
// switches to that; saved invoices keep what they were saved with.
if (S.discount?.basis === 'final') S.discount.basis = 'taxable';
if (!S.meta.pos) S.meta.pos = placeOfSupplyFor(S.customer);
S.lang = uiLang;   // the invoice being made uses the language the app is set to
let printing = false;
let startNewAfterPrint = false;
let openQuantityMenuRow = -1;
let openCustomQuantityRow = -1;
let importedCustomers = loadImportedCustomers();
let customerCsvHandle = null;
let invoiceCsvHandle = null;
let archivedInvoices = [];
let archiveSearch = '';
let archivePayFilter = 'all';   // Saved invoices: all | paid | part | notpaid | due (not paid or part paid)
const ARCHIVE_PAY_FILTERS = [['all', 'All statuses'], ['paid', 'Paid'], ['part', 'Part paid'], ['notpaid', 'Not paid'], ['due', 'Not paid or part paid'], ['overdue', 'Overdue'], ['cancelled', 'Cancelled']];
let archiveTab = 'saved';

/* ---------- invoice numbering by financial year ----------
   Format: PREFIX/25-26/0001. The financial year runs April to March, so the running number
   starts again at 0001 every April. The next number is one more than the highest number already
   used in that financial year (saved invoices, drafts and the counter kept in this browser). */
// Testing helpers (such as the number reset button). Set to false before going live to hide them.
const SHOW_TEST_TOOLS = true;
const NUMBERING_KEY = 'gst_invoice_numbering_v1';
function loadNumbering() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(NUMBERING_KEY) || '{}') || {}; } catch { saved = {}; }
  return {
    auto: true,       // fixed: numbers are always made by the app, as INV/26-27/001 (the user cannot change the format)
    prefix: 'INV',    // fixed (a free prefix could make a number longer than the 16 characters GST allows)
    counters: saved.counters && typeof saved.counters === 'object' ? saved.counters : {},
    ignored: Array.isArray(saved.ignored) ? saved.ignored : []   // invoice numbers skipped after a test reset
  };
}
let numbering = loadNumbering();

// "Round off total" is remembered: a new invoice starts with whatever was last chosen on the Generate Invoice page.
const ROUND_DEFAULT_KEY = 'gst_invoice_round_default_v1';
function loadRoundOffDefault() {
  try { return localStorage.getItem(ROUND_DEFAULT_KEY) === '1'; } catch { return false; }
}
let roundOffDefault = loadRoundOffDefault();
function setRoundOffDefault(on) {
  roundOffDefault = Boolean(on);
  try { localStorage.setItem(ROUND_DEFAULT_KEY, roundOffDefault ? '1' : '0'); } catch (error) { console.warn('Could not save the round-off default.', error); }
  touchSettings();
}
function saveNumbering() {
  try { localStorage.setItem(NUMBERING_KEY, JSON.stringify(numbering)); } catch (error) { console.warn('Could not save numbering settings.', error); }
  touchSettings();
}
// '2026-04-01' -> '26-27', '2026-03-31' -> '25-26'
function financialYearLabel(dateStr) {
  const parsed = dateStr ? new Date(`${dateStr}T00:00:00`) : new Date();
  const date = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
  const start = date.getMonth() >= 3 ? date.getFullYear() : date.getFullYear() - 1;
  return `${String(start).slice(-2)}-${String(start + 1).slice(-2)}`;
}
const QUOTE_PREFIX = 'QTN';
const isQuotation = (state = S) => state?.docType === 'quotation';
const docPrefix = quote => (quote ? QUOTE_PREFIX : numbering.prefix);
function formatInvoiceNumber(fy, seq, quote = false) {
  return `${docPrefix(quote)}/${fy}/${String(seq).padStart(3, '0')}`;
}
// Number in an invoice no. of the form <anything>/YY-YY/<digits>; null when it does not follow the pattern.
function parseFinancialYearNumber(no) {
  const match = String(no || '').trim().match(/^(.+)\/(\d{2}-\d{2})\/(\d+)$/);
  return match ? { prefix: match[1], fy: match[2], seq: Number(match[3]) } : null;
}
function nextInvoiceNumber(dateStr, { includeCurrent = false, quote = isQuotation() } = {}) {
  const fy = financialYearLabel(dateStr);
  const counterKey = quote ? `Q:${fy}` : fy;
  const seqIn = no => {
    const parsed = parseFinancialYearNumber(no);
    return parsed && parsed.fy === fy && parsed.prefix.toUpperCase() === docPrefix(quote) ? parsed.seq : 0;
  };
  let max = Number(numbering.counters[counterKey]) || 0;
  archivedInvoices.forEach(invoice => {
    if (invoice.status === 'draft') return;   // drafts have no number
    if (!numbering.ignored.includes(String(invoice.invoiceNo).toLowerCase())) max = Math.max(max, seqIn(invoice.invoiceNo));
  });
  if (includeCurrent) max = Math.max(max, seqIn(S?.meta?.no));
  return formatInvoiceNumber(fy, max + 1, quote);
}
// Remember the highest number used so a number is never handed out twice, even after an invoice is deleted.
function noteInvoiceNumberUsed(no) {
  const ignoredAt = numbering.ignored.indexOf(String(no).toLowerCase());
  if (ignoredAt !== -1) { numbering.ignored.splice(ignoredAt, 1); saveNumbering(); }
  const parsed = parseFinancialYearNumber(no);
  if (!parsed) return;
  const counterKey = parsed.prefix.toUpperCase() === QUOTE_PREFIX ? `Q:${parsed.fy}` : parsed.prefix.toUpperCase() === CN_PREFIX ? `C:${parsed.fy}` : parsed.prefix.toUpperCase() === DN_PREFIX ? `D:${parsed.fy}` : parsed.fy;
  if (parsed.seq <= (Number(numbering.counters[counterKey]) || 0)) return;
  numbering.counters[counterKey] = parsed.seq;
  saveNumbering();
}
/* ---------- backup and restore (one ZIP with every CSV) ----------
   The CSV files are the only database, so a backup is a single ZIP holding all six CSV files plus
   the template and numbering settings kept in this browser. Restoring writes them back into the
   connected CSV folder. A reminder banner appears when the last backup is getting old. */
const BACKUP_KEY = 'gst_invoice_backup_v1';
const BACKUP_REMINDER_CHOICES = [[0, 'Off'], [3, 'Every 3 days'], [7, 'Every 7 days'], [14, 'Every 14 days'], [30, 'Every 30 days']];
function loadBackupMeta() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(BACKUP_KEY) || '{}') || {}; } catch { saved = {}; }
  const days = Number(saved.reminderDays);
  return {
    lastBackup: typeof saved.lastBackup === 'string' ? saved.lastBackup : null,
    reminderDays: BACKUP_REMINDER_CHOICES.some(([value]) => value === days) ? days : 7,
    snoozeUntil: typeof saved.snoozeUntil === 'string' ? saved.snoozeUntil : null,
    protect: saved.protect === true,     // lock new backups with a password (the password itself is never kept)
    autoOn: saved.autoOn === true,       // automatic copies into a second folder (auto-backup.js)
    autoLock: saved.autoLock === true,   // automatic copies are locked with a password (asked once each time the app is opened); a choice of its own, apart from the manual backup tick
    autoDays: [1, 3, 7, 15, 30].includes(Number(saved.autoDays)) ? Number(saved.autoDays) : 1,
    autoKeep: [5, 10, 20].includes(Number(saved.autoKeep)) ? Number(saved.autoKeep) : 10,
    lastAuto: typeof saved.lastAuto === 'string' ? saved.lastAuto : null,
    autoFolderName: typeof saved.autoFolderName === 'string' ? saved.autoFolderName : ''
  };
}
let backupMeta = loadBackupMeta();
function saveBackupMeta() {
  try { localStorage.setItem(BACKUP_KEY, JSON.stringify(backupMeta)); } catch (error) { console.warn('Could not save backup settings.', error); }
  touchSettings();
}
const backupDatabaseConnected = () => CSV_FILES.every(kind => Boolean(csvHandle(kind)));
const backupDaysSince = iso => Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
function backupLastText() {
  if (!backupMeta.lastBackup) return 'No backup has been made from this browser yet.';
  const days = backupDaysSince(backupMeta.lastBackup);
  const when = new Date(backupMeta.lastBackup).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  return `Last backup: ${when} (${days <= 0 ? 'today' : days === 1 ? '1 day ago' : `${days} days ago`}).`;
}

async function readCsvTexts() {
  const texts = {};
  for (const kind of CSV_FILES) texts[kind] = await (await csvHandle(kind).getFile()).text();
  return texts;
}

async function buildBackupZip() {
  if (typeof JSZip === 'undefined') throw new Error('The ZIP library could not be loaded. Check your internet connection and reload the page.');
  const texts = await readCsvTexts();
  const zip = new JSZip();
  for (const kind of CSV_FILES) zip.file(`csv/${kind}.csv`, texts[kind]);
  if (paymentsHandle) zip.file(`csv/${PAYMENTS_FILE}`, await (await paymentsHandle.getFile()).text());
  await addPurchaseFilesToZip(zip);   // suppliers.csv, purchases.csv
  zip.file('app-settings.json', JSON.stringify({ app: 'invoice-app', createdAt: new Date().toISOString(), templates: templateSettings, numbering }, null, 2));
  (await readImageFiles()).forEach(image => zip.file(`images/${image.name}`, image.bytes));   // the logo and signature files saved in csv/images
  zip.file('README.txt', 'Backup of your invoice data.\r\nUse Backup & Restore in the app to restore this ZIP.\r\nThe csv folder holds customers, items, seller, bank, terms, invoices and payments.\r\n');
  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function backupFileName(prefix = 'invoice-backup', ext = 'zip') {
  const now = new Date();
  const pad = n => String(n).padStart(2, '0');
  return `${prefix}-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}.${ext}`;
}

// The window that asks for the password when backups are locked. Returns { password } ('' = no password) or { cancelled: true }.
async function backupPasswordForNewBackup(title = 'Lock this backup with a password') {
  if (!backupMeta.protect) return { password: '' };
  const password = await askBackupPassword({ title, text: 'The backup file can then be opened only with this app and this password.', button: 'Back up', confirm: true });
  return password === null ? { cancelled: true } : { password };
}

// The backup as a file (a Blob): the ZIP, or the ZIP locked with the password. Used for the download and for the automatic copies.
async function makeBackupFile(password = '') {
  let blob = await buildBackupZip();
  if (password) {
    // Lock it, then open it again with the password to be sure the file is good before the user trusts it.
    blob = await encryptBackup(blob, password);
    try { await JSZip.loadAsync(await decryptBackup(blob, password)); }
    catch { throw new Error('The locked backup could not be checked, so nothing was saved. Try again.'); }
  }
  return { blob, ext: password ? BACKUP_PROTECTED_EXT : 'zip' };
}

let backupBusy = 0;   // above 0 while a restore runs: the automatic copy waits

async function downloadBackup({ safety = false, password = '' } = {}) {
  const { blob, ext } = await makeBackupFile(password);
  downloadBlob(blob, backupFileName(safety ? 'before-restore' : 'invoice-backup', ext));
  if (!safety) {
    backupMeta.lastBackup = new Date().toISOString();
    backupMeta.snoozeUntil = null;
    saveBackupMeta();
    updateBackupReminder();
  }
}

function setBackupStatus(message, type = '') {
  const status = $('#backupStatus');
  if (!status) return;
  status.className = `backup-status ${type}`;
  status.textContent = message;
  status.hidden = !message;
}

async function runBackupFromPage() {
  if (!backupDatabaseConnected()) { setBackupStatus('Connect the database first, then back up.', 'text-danger'); return; }
  const choice = await backupPasswordForNewBackup();
  if (choice.cancelled) { setBackupStatus('Backup cancelled. Nothing was saved.'); return; }
  setBackupStatus('Preparing your backup…');
  try {
    await downloadBackup({ password: choice.password });
    setBackupStatus(choice.password
      ? 'Backup downloaded and locked with your password. Keep the file somewhere safe, and keep the password safe too: nobody can recover it.'
      : 'Backup downloaded. Keep the ZIP somewhere safe, such as a pen drive or cloud drive.', 'text-success');
    updateBackupHero();
  } catch (error) {
    console.error('Backup failed.', error);
    setBackupStatus(error.message || 'Could not create the backup.', 'text-danger');
  }
}

const BACKUP_PARSERS = {
  customers: text => parseCustomerCsv(text),
  items: text => parseItemCsv(text),
  invoices: text => parseInvoiceArchive(text),
  seller: text => parseProfileCsv('seller', text),
  bank: text => parseProfileCsv('bank', text),
  terms: text => parseProfileCsv('terms', text)
};

// Highest number used per series in a list of invoice records: { '26-27': 14, 'Q:26-27': 3 }.
function highestNumbersByYear(records) {
  const highest = {};
  records.forEach(record => {
    if (record.status === 'draft') return;
    const parsed = parseFinancialYearNumber(record.invoiceNo);
    if (!parsed) return;
    const key = parsed.prefix.toUpperCase() === QUOTE_PREFIX ? `Q:${parsed.fy}` : parsed.fy;
    highest[key] = Math.max(highest[key] || 0, parsed.seq);
  });
  return highest;
}

async function writeFileBytes(handle, data) {
  const writable = await handle.createWritable();
  try {
    await writable.write(data);
    await writable.close();
  } catch (error) {
    try { await writable.abort(); } catch { /* already closed */ }
    throw error;
  }
}

// Opens a locked backup with its password and saves it as a plain ZIP, so the CSV files can be looked at (for example in Excel).
// Nothing in the data folder changes, and no database needs to be connected.
async function unlockBackupToZip(file) {
  if (!file) return;
  if (typeof JSZip === 'undefined') { setBackupStatus('The ZIP library could not be loaded. Check your internet connection and reload.', 'text-danger'); return; }
  if (!(await backupLooksProtected(file))) { setBackupStatus('That file is not a locked backup. A .zip backup can be opened directly.', 'text-danger'); return; }
  let plain = null;
  const opened = await askBackupPassword({
    title: 'Unlock this backup', text: 'Enter the password you chose when you made this backup. A plain ZIP is then saved, and your data in the app is not changed.', button: 'Unlock',
    check: async password => {
      try { plain = await decryptBackup(file, password); return ''; } catch (failure) { return failure.message; }
    }
  });
  if (opened === null) { setBackupStatus('Unlock cancelled. Nothing was saved.'); return; }
  let summary = '';
  try {
    const zip = await JSZip.loadAsync(plain);
    const parts = [];
    for (const [kind, noun] of [['customers', 'customers'], ['items', 'items'], ['invoices', 'invoices']]) {
      const entry = zip.file(new RegExp(`(^|/)${kind}\\.csv$`, 'i'))[0];
      if (!entry) continue;
      const result = BACKUP_PARSERS[kind](await entry.async('string'));
      const list = Array.isArray(result) ? result : result?.[kind];   // invoices come back as a list; customers and items inside an object
      if (Array.isArray(list)) parts.push(`${list.length} ${noun}`);
    }
    const settingsEntry = zip.file(/(^|\/)app-settings\.json$/i)[0];
    let made = '';
    if (settingsEntry) {
      try {
        const created = JSON.parse(await settingsEntry.async('string')).createdAt;
        if (created) made = new Date(created).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
      } catch { /* no date in the backup */ }
    }
    summary = `Unlocked backup${made ? ` from ${made}` : ''}: ${parts.length ? parts.join(', ') : 'data files'}.`;
  } catch {
    setBackupStatus('The password was right, but the backup inside could not be read.', 'text-danger');
    return;
  }
  downloadBlob(plain, file.name.replace(/\.igbackup$/i, '') + '-unlocked.zip');
  setBackupStatus(`${summary} A plain ZIP was downloaded: keep it safe and delete it when you are done.`, 'text-success');
}

async function restoreFromBackup(file) {
  backupBusy++;
  try { await restoreFromBackupNow(file); } finally { backupBusy--; }
}

async function restoreFromBackupNow(file) {
  if (!file) return;
  if (!backupDatabaseConnected()) { setBackupStatus('Connect the database first. The backup is restored into the connected CSV folder.', 'text-danger'); return; }
  if (typeof JSZip === 'undefined') { setBackupStatus('The ZIP library could not be loaded. Check your internet connection and reload.', 'text-danger'); return; }
  setBackupStatus('Reading the backup…');
  let zip;
  let restorePassword = '';   // set when the backup was locked: the safety copy is then locked with it too
  try {
    let source = file;
    if (await backupLooksProtected(file)) {
      setBackupStatus('');
      const opened = await askBackupPassword({
        title: 'This backup is locked', text: 'Enter the password you chose when you made this backup.', button: 'Open backup',
        check: async password => {
          try { source = await decryptBackup(file, password); restorePassword = password; return ''; }
          catch (failure) { return failure.message; }
        }
      });
      if (opened === null) { setBackupStatus('Restore cancelled. Nothing was changed.'); return; }
    }
    zip = await JSZip.loadAsync(source);
  } catch (error) {
    setBackupStatus('That file is not a valid ZIP backup.', 'text-danger');
    return;
  }
  // Accept the CSVs at the top level or inside any folder.
  const entries = {};
  zip.forEach((path, entry) => {
    if (entry.dir) return;
    const base = path.split('/').pop().toLowerCase();
    const kind = CSV_FILES.find(name => base === `${name}.csv`);
    if (kind && !entries[kind]) entries[kind] = entry;
  });
  const found = CSV_FILES.filter(kind => entries[kind]);
  if (!found.length) { setBackupStatus('This ZIP does not contain any of the app CSV files (customers.csv, items.csv, invoices.csv and so on).', 'text-danger'); return; }

  const texts = {};
  const counts = [];
  let backupRecords = null;
  try {
    for (const kind of found) {
      texts[kind] = await entries[kind].async('string');
      const result = BACKUP_PARSERS[kind](texts[kind]);
      if (kind === 'invoices' && Array.isArray(result)) backupRecords = result;
      counts.push(`${kind}.csv${Array.isArray(result) ? ` (${result.length})` : ''}`);
    }
  } catch (error) {
    setBackupStatus(`The backup was not restored because one of its files is not valid: ${error.message}`, 'text-danger');
    return;
  }

  // Pictures in the backup (csv/images/…): put back before the CSV files, which refer to them.
  const imageFiles = [];
  const imageEntries = [];
  zip.forEach((path, entry) => { if (!entry.dir && /(^|\/)images\/[0-9a-f]{16}\.[a-z]+$/i.test(path)) imageEntries.push([path.split('/').pop(), entry]); });
  for (const [name, entry] of imageEntries) imageFiles.push({ name, bytes: await entry.async('uint8array') });

  // Settings kept in the backup: templates may be restored (the user's choice); numbering is never copied, it is worked out below.
  let settings = null;
  const settingsEntry = zip.file(/(^|\/)app-settings\.json$/i)[0];
  if (settingsEntry) {
    try { settings = JSON.parse(await settingsEntry.async('string')); } catch { settings = null; }
  }
  const restoreTemplates = Boolean(settings?.templates) && $('#backupRestoreSettings')?.checked !== false;

  // Invoice numbers never go backwards: the next number follows the highest number used anywhere, in the backup or in your current data.
  const fy = financialYearLabel(todayISO());
  const backupHighest = backupRecords ? highestNumbersByYear(backupRecords) : {};
  const currentHighest = highestNumbersByYear(archivedInvoices);
  const highestNow = key => Math.max(Number(numbering.counters[key]) || 0, currentHighest[key] || 0);
  let numbersNote = '';
  if (backupRecords) {
    const invoiceNext = formatInvoiceNumber(fy, Math.max(highestNow(fy), backupHighest[fy] || 0) + 1);
    const invoiceBackupTop = backupHighest[fy] ? formatInvoiceNumber(fy, backupHighest[fy]) : 'none this year';
    const invoiceNowTop = highestNow(fy) ? formatInvoiceNumber(fy, highestNow(fy)) : 'none this year';
    numbersNote = `\nInvoice numbers: the backup's highest is ${invoiceBackupTop} and yours is ${invoiceNowTop}. Numbers already used are never given again, so the next invoice will be ${invoiceNext}.`;
  }

  const missing = CSV_FILES.filter(kind => !entries[kind]);
  const message = `Restore this backup?\n\nIt will REPLACE your current data in: ${counts.join(', ')}.`
    + (missing.length ? `\nNot in the backup, so left as they are: ${missing.map(kind => `${kind}.csv`).join(', ')}.` : '')
    + numbersNote
    + (settings?.templates ? (restoreTemplates ? '\nTemplate settings will be replaced by the ones in the backup.' : '\nYour template settings are kept as they are.') : '')
    + '\nYour invoice numbering is kept as it is.'
    + '\n\nYour current data is downloaded first as a safety copy' + (restorePassword || backupMeta.protect ? ' (locked with a password too)' : '') + ', and if anything fails while restoring, your current files are put back.';
  if (!confirm(message)) { setBackupStatus('Restore cancelled. Nothing was changed.'); return; }

  // 1. Before changing anything: make sure every file can be written, and remember exactly what it holds now.
  const before = {};
  try {
    setBackupStatus('Checking that every file can be written…');
    for (const kind of found) {
      const handle = csvHandle(kind);
      let permission = await handle.queryPermission({ mode: 'readwrite' });
      if (permission !== 'granted') permission = await handle.requestPermission({ mode: 'readwrite' });
      if (permission !== 'granted') throw new Error(`There is no permission to write ${kind}.csv.`);
      const probe = await handle.createWritable({ keepExistingData: true });   // opened and thrown away: proves the file can be written
      await probe.abort();
      before[kind] = await (await handle.getFile()).arrayBuffer();
    }
  } catch (error) {
    console.error('Restore check failed.', error);
    setBackupStatus(`Nothing was changed. ${error.message || 'A file could not be written.'}`, 'text-danger');
    return;
  }

  // The safety copy is locked when this backup was locked (same password) or when locking is switched on.
  let safetyPassword = restorePassword;
  if (!safetyPassword && backupMeta.protect) {
    const safetyChoice = await backupPasswordForNewBackup('Lock the safety copy with a password');
    if (safetyChoice.cancelled) { setBackupStatus('Restore cancelled. Nothing was changed.'); return; }
    safetyPassword = safetyChoice.password;
  }

  // 2. Safety copy, then write the files. If anything fails, the files already written are put back.
  const written = [];
  try {
    setBackupStatus('Saving a safety copy of your current data…');
    await downloadBackup({ safety: true, password: safetyPassword });
    setBackupStatus('Restoring…');
    if (imageFiles.length && csvDirectoryHandle) await writeImageFiles(imageFiles);   // pictures first; they are named by their content, so adding them is harmless
    for (const kind of found) {
      const text = texts[kind].startsWith('\uFEFF') ? texts[kind] : `\uFEFF${texts[kind]}`;
      try {
        await writeFileBytes(csvHandle(kind), text);
      } catch (error) {
        throw new Error(`Could not write ${kind}.csv: ${error.message}`);
      }
      written.push(kind);
    }
    for (const kind of found) {                                   // read everything back and compare
      const now = await (await csvHandle(kind).getFile()).text();
      if (now.replace(/^\uFEFF/, '') !== texts[kind].replace(/^\uFEFF/, '')) throw new Error(`${kind}.csv does not match the backup after writing.`);
    }
  } catch (error) {
    console.error('Restore failed.', error);
    const notPutBack = [];
    for (const kind of [...written].reverse()) {
      try { await writeFileBytes(csvHandle(kind), before[kind]); } catch { notPutBack.push(`${kind}.csv`); }
    }
    try { await reloadDataFromCsvHandles(); render(); openEditor('backup'); } catch { /* the page still shows the old data */ }
    setBackupStatus(notPutBack.length
      ? `The restore failed (${error.message}) and ${notPutBack.join(', ')} could not be put back. Restore your safety copy (before-restore-….zip) from the Downloads folder.`
      : `The restore failed (${error.message}). Your previous data was put back, so nothing has changed.`, 'text-danger');
    return;
  }

  // Payments received (payments.csv), when the backup has them. Not part of the all-or-nothing check above:
  // an older backup has no payments file, and then the current payments are kept.
  const paymentsEntry = zip.file(/(^|\/)payments\.csv$/i)[0];
  if (paymentsEntry && paymentsHandle) {
    try {
      const paymentsText = await paymentsEntry.async('string');
      parsePaymentsCsv(paymentsText);   // must be readable
      await writeFileBytes(paymentsHandle, paymentsText.startsWith('\uFEFF') ? paymentsText : `\uFEFF${paymentsText}`);
    } catch (error) { console.warn('The payments in the backup could not be restored.', error); }
  }
  await restorePurchaseFilesFromZip(zip);   // suppliers and purchase bills, when the backup has them

  // 3. Everything is written. Now the settings.
  try {
    if (restoreTemplates) {
      localStorage.setItem(TEMPLATE_KEY, JSON.stringify(settings.templates));
      templateSettings = loadTemplateSettings();
    }
    if (backupRecords) {
      Object.entries(backupHighest).forEach(([key, seq]) => {      // counters can only go up
        numbering.counters[key] = Math.max(Number(numbering.counters[key]) || 0, seq);
      });
      saveNumbering();
    }
  } catch (error) { console.warn('Could not restore the saved settings.', error); }
  try {
    touchSettings();
    await reloadDataFromCsvHandles();
    if (csvDirectoryHandle) {
      await loadImageAssets();
      try { await migrateImagesToFolder(); } catch (error) { console.warn('Could not move pictures out of the restored files.', error); }   // a backup made before pictures were stored once
    }
    render();
    openEditor('backup');
    setBackupStatus(`Backup restored: ${found.length} file${found.length === 1 ? '' : 's'} replaced. A safety copy of the previous data was downloaded.`, 'text-success');
  } catch (error) {
    console.error('Could not reload after the restore.', error);
    setBackupStatus(`The files were restored, but the app could not reload them: ${error.message}. Reload the page.`, 'text-danger');
  }
}

// Re-read every connected CSV file into the app.
async function reloadDataFromCsvHandles() {
  await connectCustomerCsv(customerCsvHandle, false);
  await connectItemCsv(itemCsvHandle, false);
  for (const kind of ['seller', 'bank', 'terms']) await connectProfileCsv(kind, profileCsvHandles[kind], false);
  await connectInvoiceCsv(invoiceCsvHandle);
  await reloadPayments();
  await reloadPurchaseFiles();
  refreshCsvConnectionStatus();
}

// Backup state for the page: no backup yet, due (older than the reminder, or 30 days when the reminder is off) or up to date.
// Automatic backup is working (on, with a folder chosen): the reminder then runs quietly as a safety net at a fixed 7 days,
// and its setting is hidden. The user's own choice is kept for when automatic backup is off.
const backupAutoActive = () => backupMeta.autoOn === true && Boolean(backupMeta.autoFolderName);
const backupReminderDays = () => (backupAutoActive() ? 7 : backupMeta.reminderDays);
// Shows or hides the Backup reminder card (and gives the Restore card its two-row height only when the card is there).
function syncBackupReminderCard() {
  const card = document.getElementById('backupReminderCard');
  if (!card) return;
  card.hidden = backupAutoActive();
  document.getElementById('backupRestoreCard')?.classList.toggle('backup-restore', !card.hidden);
  updateBackupReminder();   // the safety-net interval may have changed
  if (typeof updateBackupHero === 'function') updateBackupHero();
}
function backupState() {
  if (!backupMeta.lastBackup) return ['none', 'No backup yet'];
  const limit = backupReminderDays() > 0 ? backupReminderDays() : 30;
  return backupDaysSince(backupMeta.lastBackup) >= limit ? ['due', 'Backup due'] : ['ok', 'Up to date'];
}
// Refreshes the status line, the coloured label and the card colour after a backup.
function updateBackupHero() {
  const last = $('#backupLastText');
  if (last) last.textContent = backupLastText();
  const [state, label] = backupState();
  const pill = $('#backupPill');
  if (pill) { pill.className = `backup-pill is-${state}`; pill.textContent = label; }
  const hero = $('#backupHero');
  if (hero) hero.className = `backup-hero backup-wide is-${state}`;
}
const BACKUP_ICONS = {
  save: '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12"/><path d="M7 11l5 5 5-5"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/></svg>',
  clock: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  unlock: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.5-2"/></svg>',
  flask: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 3h6"/><path d="M10 3v6l-5 9a2 2 0 0 0 1.8 3h10.4A2 2 0 0 0 19 18l-5-9V3"/></svg>'
};
function backupPageHTML() {
  const connected = backupDatabaseConnected();
  const [state, stateLabel] = backupState();
  return `<div class="backup-page">
    ${connected ? '' : '<div class="alert alert-warning" role="status">Connect the database first (Database, bottom of the left menu). Backup and restore work on the connected CSV files.</div>'}
    <div class="backup-info backup-wide">
      <div class="backup-info-icon" aria-hidden="true">${BACKUP_ICONS.clock}</div>
      <div>
        <h2>Keep your records for 72 months</h2>
        <p>GST law (Section 36) says you must keep your invoices, credit and debit notes, purchase bills and other records for 72 months (6 years) after the due date of the annual return for that year. A tax officer can ask for any invoice in this period.</p>
        <p>Your records are only on this computer. Keep a backup copy on a pen drive or a cloud drive too, and do not throw old backups away.</p>
      </div>
    </div>
    <div class="backup-hero backup-wide is-${state}" id="backupHero">
      <div class="backup-hero-icon" aria-hidden="true">${BACKUP_ICONS.save}</div>
      <div class="backup-hero-main">
        <div class="backup-hero-top"><h2>Back up your data</h2><span class="backup-pill is-${state}" id="backupPill">${stateLabel}</span></div>
        <p class="backup-hero-text">One backup file holds your customers, items, sellers, bank details, terms, invoices, payments, purchases, expenses and settings.</p>
        <p class="backup-last" id="backupLastText">${esc(backupLastText())}</p>
        <label class="backup-protect"><input type="checkbox" class="form-check-input" data-backup-protect ${backupMeta.protect ? 'checked' : ''}><span><strong>Protect the backup with a password</strong><small>Recommended when the backup is kept on a pen drive, a shared computer or an email. It can then be opened only with this app and your password. If you forget the password, nobody can open the backup.</small></span></label>
        <button type="button" class="btn btn-primary backup-hero-btn" data-backup-now ${connected ? '' : 'disabled'}>Download backup (ZIP)</button>
      </div>
    </div>
    <div class="backup-card backup-wide backup-auto" id="autoBackupBox"></div>
    <div class="backup-card ${backupAutoActive() ? '' : 'backup-restore'}" id="backupRestoreCard">
      <h2>Restore from a backup</h2>
      <p>Choose a backup made by this app (a ZIP, or a locked .igbackup file). It replaces the data in the connected CSV files.</p>
      <label class="upload-drop backup-drop ${connected ? '' : 'is-disabled'}" for="backupRestoreFile"><input type="file" class="upload-input" id="backupRestoreFile" accept=".zip,.igbackup,application/zip" data-backup-restore ${connected ? '' : 'disabled'} aria-label="Choose backup ZIP">${UPLOAD_ICON}<strong>Choose a backup file</strong><span>or drop it here</span></label>
      <ol class="backup-steps">
        <li>The backup is checked before anything is written.</li>
        <li>Your current data is saved as a safety copy first.</li>
        <li>If a file cannot be written, your current files are put back.</li>
      </ol>
      <div class="form-check mt-2"><input class="form-check-input" type="checkbox" id="backupRestoreSettings" checked><label class="form-check-label" for="backupRestoreSettings">Also restore my template settings (default template, colours)</label></div>
      <p class="backup-note">Invoice numbering is never taken from a backup. The next numbers follow the highest number already used, so a number is never given twice.</p>
    </div>
    <div class="backup-card" id="backupReminderCard" ${backupAutoActive() ? 'hidden' : ''}>
      <h2>Backup reminder</h2>
      <p>Show a reminder at the top of the app when the last backup is older than:</p>
      <select class="form-select form-select-sm backup-reminder-select" data-backup-reminder-days aria-label="Backup reminder">
        ${BACKUP_REMINDER_CHOICES.map(([value, label]) => `<option value="${value}" ${value === backupMeta.reminderDays ? 'selected' : ''}>${label}</option>`).join('')}
      </select>
      <p class="backup-note">We suggest keeping this reminder on: your records are only safe when a copy is kept somewhere else.</p>
    </div>
    <div class="backup-card backup-unlock">
      <div class="backup-unlock-head"><div class="backup-sample-icon" aria-hidden="true">${BACKUP_ICONS.unlock}</div><h2>Look inside a locked backup</h2></div>
      <p>Have a locked .igbackup file and want to see the data without restoring it? Unlock it with its password to get a plain ZIP. Open its CSV files in Excel or send them to your accountant. Your data in the app is not changed.</p>
      <p class="backup-note">The unlocked ZIP has no password, so keep it safe and delete it when you are done.</p>
      <label class="btn btn-outline-primary upload-btn backup-unlock-btn"><input type="file" class="upload-input" accept=".igbackup" data-backup-unlock aria-label="Choose a locked backup to unlock">${UPLOAD_ICON}<span>Unlock a backup…</span></label>
    </div>
    <div class="backup-card backup-wide backup-sample">
      <div class="backup-sample-icon" aria-hidden="true">${BACKUP_ICONS.flask}</div>
      <div class="backup-sample-text">
        <h2>Sample data</h2>
        <p>Want to see every feature with example data? Download the sample folder, unzip it and connect it. It has a sample business, customers, items, invoices, quotations and drafts, all made up.</p>
        <p class="backup-note">The sample is a separate folder: connecting it does not change your own data folder. Disconnect it to come back here.</p>
      </div>
      <a class="btn btn-outline-primary" href="${SAMPLE_ZIP_URL}" download>⬇ Download sample data (.zip)</a>
    </div>
    <div class="backup-status" id="backupStatus" role="status" hidden></div>
  </div>`;
}

function updateBackupReminder() {
  const banner = $('#backupReminder');
  if (!banner) return;
  const days = backupReminderDays();
  const snoozed = backupMeta.snoozeUntil && new Date(backupMeta.snoozeUntil).getTime() > Date.now();
  const due = !backupMeta.lastBackup || backupDaysSince(backupMeta.lastBackup) >= days;
  const show = backupDatabaseConnected() && !sampleModeOn() && days > 0 && due && !snoozed && edSec !== 'backup';   // no reminder for the sample folder
  banner.hidden = !show;
  if (!show) return;
  $('#backupReminderText').textContent = backupAutoActive() && backupMeta.lastBackup
    ? `Automatic backup has not saved a copy for ${backupDaysSince(backupMeta.lastBackup)} days. Check the backup folder, or back up now.`
    : backupMeta.lastBackup
    ? `Time to back up: your last backup was ${backupDaysSince(backupMeta.lastBackup)} days ago. Your CSV files are your only copy of your data. GST law needs records kept for 72 months (6 years).`
    : 'You have not backed up yet. Your CSV files are your only copy of your data. GST law needs records kept for 72 months (6 years).';
}

document.addEventListener('click', e => {
  if (e.target.closest('[data-backup-now]')) { runBackupFromPage(); return; }
  if (e.target.closest('[data-backup-reminder-now]')) {
    const button = e.target.closest('[data-backup-reminder-now]');
    button.disabled = true;
    backupPasswordForNewBackup().then(choice => (choice.cancelled ? null : downloadBackup({ password: choice.password })))
      .catch(error => alert(error.message || 'Could not create the backup.')).finally(() => {
        button.disabled = false;
        updateBackupReminder();
      });
    return;
  }
  if (e.target.closest('[data-backup-reminder-later]')) {
    backupMeta.snoozeUntil = new Date(Date.now() + 86400000).toISOString();
    saveBackupMeta();
    updateBackupReminder();
  }
});
document.addEventListener('change', e => {
  if (e.target.matches('[data-backup-restore]')) {
    const file = e.target.files[0];
    e.target.value = '';
    restoreFromBackup(file);
  } else if (e.target.matches('[data-backup-unlock]')) {
    const file = e.target.files[0];
    e.target.value = '';
    unlockBackupToZip(file);
  } else if (e.target.matches('[data-backup-protect]')) {
    backupMeta.protect = e.target.checked;
    saveBackupMeta();
  } else if (e.target.matches('[data-backup-reminder-days]')) {
    backupMeta.reminderDays = Number(e.target.value);
    backupMeta.snoozeUntil = null;
    saveBackupMeta();
    updateBackupReminder();
    updateBackupHero();
  }
});

const QUOTE_VALID_DAYS = 15;
function addDays(dateStr, days) {
  const date = new Date(`${dateStr || todayISO()}T00:00:00`);
  date.setDate(date.getDate() + days);
  const pad = n => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
// Switch the current document between a tax invoice and a quotation.
function setDocType(type) {
  const quote = type === 'quotation';
  if (isQuotation() === quote) return;
  S.docType = quote ? 'quotation' : 'invoice';
  if (numbering.auto) S.meta.no = nextInvoiceNumber(S.meta.date, { quote });
  S.meta.valid = quote ? addDays(S.meta.date, QUOTE_VALID_DAYS) : '';
  save();
  render();
}
/* ----- drafts ----- 
   A draft has NO invoice number, so it never uses up a number. It gets the next free number (and today's date) only when it
   is saved and printed from the draft, and then it goes to the end of the list. A draft is told apart by an id kept in its snapshot. */
function newDraftId() {
  return `d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}
function recordIndexOf(record) {
  let index = archivedInvoices.indexOf(record);
  if (index < 0 && record?.snapshot?.draftId) index = archivedInvoices.findIndex(item => item.snapshot?.draftId === record.snapshot.draftId);
  if (index < 0 && record) index = archivedInvoices.findIndex(item => item.status === record.status && item.invoiceNo === record.invoiceNo && item.customerName === record.customerName);
  return index;
}
// How a record's number appears in a list: a Draft badge for drafts, the number for everything else.
function displayInvoiceNo(record) {
  return record.status === 'draft' ? '<span class="badge text-bg-warning">Draft</span>' : esc(record.invoiceNo);
}
function invoiceLabel(record) {
  if (record.status === 'cancelled') return `Cancelled invoice ${record.invoiceNo}`;
  if (record.status === 'creditnote') return `Credit note ${record.invoiceNo}`;
  if (record.status === 'debitnote') return `Debit note ${record.invoiceNo}`;
  const quote = record.status === 'quotation' || record.snapshot?.docType === 'quotation';
  if (record.status === 'draft') return `Draft ${quote ? 'quotation' : 'invoice'}`;
  return `${quote ? 'Quotation' : 'Invoice'} ${record.invoiceNo}`;
}

// A brand-new invoice starts with the first number of the current financial year.
if (!hasSavedInvoice && numbering.auto) S.meta.no = nextInvoiceNumber(S.meta.date);
// If the invoice date moves into another financial year, an auto-generated number moves with it.
function syncInvoiceNumberWithDate() {
  if (isQuotation() && (!S.meta.valid || S.meta.valid < S.meta.date)) S.meta.valid = addDays(S.meta.date, QUOTE_VALID_DAYS);
  if (!numbering.auto) return;
  const parsed = parseFinancialYearNumber(S.meta.no);
  if (!parsed || parsed.fy === financialYearLabel(S.meta.date)) return;
  S.meta.no = nextInvoiceNumber(S.meta.date);
}
let customerFilter = 'all';
let itemFilter = 'all';
const selectedItems = new Set(); // catalog indexes ticked for bulk actions
const selectedCustomers = new Set(); // customer indexes ticked for bulk actions
// Per-table sort state: key = column being sorted (null = original order), dir = 'asc' | 'desc'.
const tableSort = Object.fromEntries(['customer', 'item', 'invoice', 'seller', 'bank', 'terms'].map(kind => [kind, { key: null, dir: 'asc' }]));

function sortHeader(kind, key, label, extraClass = '') {
  const sort = tableSort[kind];
  const active = sort.key === key;
  const icon = active ? (sort.dir === 'asc' ? '▲' : '▼') : '⇅';
  return `<th scope="col" class="${extraClass}" aria-sort="${active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}">
    <button type="button" class="sort-header ${active ? 'is-sorted' : ''}" data-table-sort="${kind}:${key}">${label}<span class="sort-icon" aria-hidden="true">${icon}</span></button>
  </th>`;
}

// Sorts entries in place using valueFns[key](entry); ties keep the original order (entry.index).
function applyTableSort(kind, entries, valueFns) {
  const { key, dir } = tableSort[kind];
  if (!key || !valueFns[key]) return entries;
  const direction = dir === 'asc' ? 1 : -1;
  return entries.sort((a, b) => {
    const x = valueFns[key](a), y = valueFns[key](b);
    const result = typeof x === 'string' ? x.localeCompare(y, undefined, { numeric: true, sensitivity: 'base' }) : x - y;
    return result * direction || a.index - b.index;
  });
}
let archiveRange = 'all';
let archiveFrom = '';
let archiveTo = '';
let archivePreviewInvoice = null;
let archivePreviewOriginalState = null;
let archivePreviewEditing = false;
let invoiceToastTimer = null;
let invoiceToastHideTimer = null;
let pendingInvoiceOverrideResolve = null;
let catalogItems = loadCatalogItems();
let bulkUndo = null;   // { label, entries: [{ key, prev }] } - previous values of the fields the last bulk change touched
let bulkModalKind = '';
let itemCsvHandle = null;
let directoryDrawerTrigger = null;
let directoryDrawerKind = null;
let directoryDrawerIndex = -1;
const directoryPageSizes = [10, 20, 30, 40, 50, 100, 200, 300, 400, 500];
const directoryPagination = {
  customer: { page: 1, pageSize: 10 },
  item: { page: 1, pageSize: 10 },
  invoice: { page: 1, pageSize: 10 },
  seller: { page: 1, pageSize: 10 },
  bank: { page: 1, pageSize: 10 },
  terms: { page: 1, pageSize: 10 }
};
const directorySearch = { customer: '', item: '' };
const profileCsvHandles = { seller: null, bank: null, terms: null };
const CSV_FILE_LABELS = {
  customers: 'customer details',
  invoices: 'saved invoices',
  items: 'item details',
  seller: 'seller profiles',
  bank: 'bank and UPI profiles',
  terms: 'terms and conditions'
};
const CSV_FILES = ['customers', 'items', 'seller', 'bank', 'terms', 'invoices'];
let sellerProfiles = loadProfiles('seller');
let bankProfiles = loadProfiles('bank');
let termsProfiles = loadProfiles('terms');
let pendingActionConfirmation = null;
let csvConnectionNotice = '';

function openCsvHandleDatabase() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      reject(new Error('This browser does not support saving CSV folder access.'));
      return;
    }
    const request = indexedDB.open(CSV_HANDLE_DB, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(CSV_HANDLE_STORE)) {
        request.result.createObjectStore(CSV_HANDLE_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Could not open saved CSV folder access.'));
  });
}

async function getSavedCsvDirectory() {
  const database = await openCsvHandleDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(CSV_HANDLE_STORE, 'readonly');
    const request = transaction.objectStore(CSV_HANDLE_STORE).get(CSV_DIRECTORY_KEY);
    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => reject(request.error || new Error('Could not read the saved CSV folder.'));
    transaction.oncomplete = () => database.close();
    transaction.onerror = () => {
      database.close();
      reject(transaction.error || new Error('Could not read the saved CSV folder.'));
    };
  });
}

async function saveCsvDirectory(directoryHandle) {
  const database = await openCsvHandleDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(CSV_HANDLE_STORE, 'readwrite');
    transaction.objectStore(CSV_HANDLE_STORE).put(directoryHandle, CSV_DIRECTORY_KEY);
    transaction.oncomplete = () => {
      database.close();
      resolve();
    };
    transaction.onerror = () => {
      database.close();
      reject(transaction.error || new Error('Could not remember the CSV folder.'));
    };
    transaction.onabort = () => {
      database.close();
      reject(transaction.error || new Error('Could not remember the CSV folder.'));
    };
  });
}

async function removeSavedCsvDirectory() {
  const database = await openCsvHandleDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(CSV_HANDLE_STORE, 'readwrite');
    transaction.objectStore(CSV_HANDLE_STORE).delete(CSV_DIRECTORY_KEY);
    transaction.oncomplete = () => {
      database.close();
      resolve();
    };
    transaction.onerror = () => {
      database.close();
      reject(transaction.error || new Error('Could not forget the saved CSV folder.'));
    };
    transaction.onabort = () => {
      database.close();
      reject(transaction.error || new Error('Could not forget the saved CSV folder.'));
    };
  });
}

function confirmDestructiveAction({ title, message, confirmLabel = 'Delete', action }) {
  $('#actionConfirmTitle').textContent = title;
  $('#actionConfirmMessage').textContent = message;
  $('#btnConfirmAction').textContent = confirmLabel;
  pendingActionConfirmation = action;
  bootstrap.Modal.getOrCreateInstance('#actionConfirmModal').show();
}

function showCsvHelp(_kind, message = '') {
  $('#csvHelpTitle').textContent = 'Connect all app CSV files';
  $('#csvHelpPathFilename').textContent = CSV_FILES.map(file => `${file}.csv`).join(', ');
  $('#csvHelpMessage').textContent = 'Choose the folder that holds your data. Everything you save is written to files in that folder, on your computer.';
  $('#csvHelpFinalStep').innerHTML = 'Select your data folder. An empty folder is fine: the app creates the six data files in it.';
  $('#csvHelpError').textContent = message;
  $('#csvHelpError').hidden = !message;
  const chooseButton = $('#csvHelpChooseButton');
  const canPickFile = typeof window.showDirectoryPicker === 'function';
  chooseButton.dataset.csvHelpConnect = 'all';
  chooseButton.disabled = !canPickFile;
  chooseButton.textContent = !canPickFile ? 'File access unavailable'
    : 'Choose data folder';
  if (!canPickFile) {
    $('#csvHelpError').textContent = 'CSV file access is not supported in this browser. Open this app in the latest Chrome or Edge.';
    $('#csvHelpError').hidden = false;
  }
  bootstrap.Modal.getOrCreateInstance($('#csvHelpModal')).show();
}

function csvHandle(kind) {
  return kind === 'invoices' ? invoiceCsvHandle
    : kind === 'customers' ? customerCsvHandle
    : kind === 'items' ? itemCsvHandle
      : profileCsvHandles[kind];
}

function refreshCsvConnectionStatus() {
  if (typeof updateDatabaseGate === 'function') updateDatabaseGate();
  // Left-menu Database dropdown: status pill, ✓ on Connect, Disconnect only usable when connected.
  const dbConnected = CSV_FILES.every(file => Boolean(csvHandle(file)));
  const dbToggle = document.querySelector('#btnDatabaseMenu');
  if (dbToggle) {
    dbToggle.classList.toggle('is-connected', dbConnected);
    document.querySelector('#dbStateText').textContent = dbConnected ? 'Connected' : 'Not connected';
    document.querySelector('#btnConnectAllCsv').disabled = dbConnected;
    document.querySelector('#btnConnectAllCsv').classList.toggle('is-current', dbConnected);
    document.querySelector('#dbConnectBadge').hidden = !dbConnected;
    // Item labels: "Connect Database" while offline, "Disconnect Database" while connected.
    document.querySelector('#dbConnectLabel').textContent = dbConnected ? 'Database' : 'Connect Database';
    document.querySelector('#dbDisconnectLabel').textContent = dbConnected ? 'Disconnect Database' : 'Database';
    document.querySelector('#btnDisconnectDatabase').disabled = !dbConnected;
    document.querySelector('#dbDisconnectBadge').hidden = dbConnected;
  }
  if (typeof updateBackupReminder === 'function') updateBackupReminder();
  document.querySelectorAll('[data-csv-status]').forEach(status => {
    const connected = CSV_FILES.every(file => Boolean(csvHandle(file)));
    const statusType = connected ? (csvConnectionNotice ? 'alert-warning' : 'alert-success') : 'alert-danger';
    status.className = `csv-connection-status alert ${statusType} py-2 mb-0`;
    status.textContent = connected
      ? csvConnectionNotice
        ? `Database is connected. ${csvConnectionNotice}`
        : 'Database is connected. Changes will update your CSV files.'
      : csvConnectionNotice || 'Database is not connected. Use “Connect Database” in the left menu.';
  });
}

async function pickConnectedCsvFile(kind) {
  const filename = `${kind}.csv`;
  let handle;
  if (typeof window.showDirectoryPicker === 'function') {
    const directoryHandle = await window.showDirectoryPicker({
      id: `invoice-${kind}-csv-folder`,
      mode: 'readwrite'
    });
    let directoryPermission = await directoryHandle.queryPermission({ mode: 'readwrite' });
    if (directoryPermission !== 'granted') directoryPermission = await directoryHandle.requestPermission({ mode: 'readwrite' });
    if (directoryPermission !== 'granted') throw new Error('Write permission was not granted for the selected csv folder.');
    try {
      handle = await directoryHandle.getFileHandle(filename);
    } catch (error) {
      if (error.name === 'NotFoundError') {
        throw new Error(`The selected folder does not contain ${filename}. Choose your data folder.`);
      }
      throw error;
    }
  } else if (typeof window.showOpenFilePicker === 'function') {
    [handle] = await window.showOpenFilePicker({
      multiple: false,
      types: [{ description: 'CSV file', accept: { 'text/csv': ['.csv'] } }]
    });
    if (handle.name.toLowerCase() !== filename) {
      throw new Error(`The selected file is not ${filename}. Choose it from your data folder.`);
    }
  } else {
    throw new Error('CSV file access is not supported in this browser. Open this app in the latest Chrome or Edge.');
  }

  let permission = await handle.queryPermission({ mode: 'readwrite' });
  if (permission !== 'granted') permission = await handle.requestPermission({ mode: 'readwrite' });
  if (permission !== 'granted') throw new Error(`Write permission was not granted for ${filename}.`);
  return handle;
}

function loadProfiles(kind) {
  try {
    const saved = localStorage.getItem(PROFILE_KEYS[kind]);
    if (!saved) return [];
    const storedProfiles = JSON.parse(saved);
    if (!Array.isArray(storedProfiles)) throw new Error(`Saved ${kind} profile list is not an array.`);
    const profiles = storedProfiles.filter(profile => profile && typeof profile === 'object')
      .map(profile => normalizeProfile(kind, profile))
      .filter(profile => profileTitle(kind, profile).trim());
    return profiles;
  } catch (error) {
    console.warn(`Could not load saved ${kind} profiles.`, error);
    return [];
  }
}

function profileList(kind) {
  return kind === 'seller' ? sellerProfiles : kind === 'bank' ? bankProfiles : termsProfiles;
}

function saveProfiles(kind, profiles) {
  try {
    localStorage.setItem(PROFILE_KEYS[kind], JSON.stringify(kind === 'seller' ? inlineProfileImages(profiles) : profiles));
    return true;
  } catch (error) {
    console.error(`Could not save ${kind} profiles.`, error);
    return false;
  }
}

function profileTitle(kind, profile) {
  if (kind === 'seller') return profile.name;
  if (kind === 'bank') {
    const bank = String(profile.bank || '').trim();
    const account = String(profile.acc || '').trim();
    return bank && account ? `${bank} ••••${account.slice(-4)}` : bank || account || String(profile.upi || '').trim() || 'Bank profile';
  }
  return profile.profileName;
}

function profileIdentity(kind, profile) {
  if (kind !== 'bank') return profileTitle(kind, profile).trim().toLowerCase();
  return [profile.bank, profile.acc, profile.upi].map(value => String(value || '').trim().toLowerCase()).join('|');
}

function profileCurrent(kind) {
  return kind === 'seller' ? S.seller : kind === 'bank' ? S.bank : { terms: S.terms.list };
}

function applyProfile(kind, profile) {
  if (!profile) return;   // nothing to apply (for example an empty list)
  if (kind === 'seller') {
    const previousState = S.seller.state, previousMode = taxModeOf(S.seller);
    const { sig, signName, ...seller } = structuredClone(profile);
    S.seller = seller;
    if (taxModeOf(S.seller) !== previousMode) refreshRowTaxes(previousMode);
    if (!S.meta.pos || S.meta.pos === previousState) S.meta.pos = placeOfSupplyFor(S.customer);
    // each seller has its own signature: choosing the seller puts its signature (or none) on the invoice
    S.sign = { ...S.sign, sig: sig || null, companyName: signName || profile.name };
  }
  else if (kind === 'bank') S.bank = structuredClone({
    bank: profile.bank, acc: profile.acc, ifsc: profile.ifsc, branch: profile.branch,
    upi: profile.upi, qrAmt: Boolean(profile.qrAmt)
  });
  else S.terms = { list: structuredClone(profile.terms) };
}

function profileMatchesCurrent(kind, profile) {
  const current = profileCurrent(kind);
  const fields = kind === 'seller'
    ? ['name', 'gstin', 'addr', 'mobile', 'email', 'state', 'logo', 'taxName', 'billTitle']
    : kind === 'bank'
      ? ['bank', 'acc', 'ifsc', 'branch', 'upi', 'qrAmt']
      : [];
  if (kind === 'terms') return JSON.stringify(profile.terms) === JSON.stringify(current.terms || []);
  if (kind === 'seller' && (profileShowGstin(profile.showGstin) !== profileShowGstin(current.showGstin) || taxModeRaw(profile) !== taxModeRaw(current))) return false;
  return fields.every(field => (field === 'logo' ? sameImage(profile.logo, current.logo) : String(profile[field] ?? '') === String(current[field] ?? '')));
}

function activeProfileIndex(kind) {
  return profileList(kind).findIndex(profile => profileMatchesCurrent(kind, profile));
}

function profileFields(kind) {
  if (kind === 'seller') return [
    ['name', 'Business name', 'text', true], ['gstin', 'GSTIN', 'text'], ['showGstin', 'Show my GSTIN on invoices', 'checkbox'], ['taxMode', 'Tax type', 'taxmode'], ['taxName', 'Name of your tax or fee', 'text'], ['billTitle', 'Title printed on the bill', 'text'], ['addr', 'Address', 'text', true],
    ['mobile', 'Mobile', 'tel'], ['email', 'Email', 'email'], ['state', 'Seller state', 'state'], ['logo', 'Logo image', 'file'],
    ['sig', 'Signature image', 'file'], ['signName', 'Name shown below signature', 'text']
  ];
  if (kind === 'bank') return [
    ['bank', 'Bank name', 'text', true], ['acc', 'Account number', 'text'],
    ['ifsc', 'IFSC', 'text'], ['branch', 'Branch', 'text'], ['upi', 'UPI ID', 'text'], ['qrAmt', 'Include invoice total in QR', 'checkbox']
  ];
  return [['profileName', 'Set name', 'text', true], ['terms', 'Terms (one per line)', 'textarea', true]];
}

// true unless the profile says no (a missing value, as in older files, means show)
const profileShowGstin = v => v === undefined || v === null || v === '' ? true : !(v === false || /^(false|no|n|0|hide|hidden)$/i.test(String(v).trim()));
const taxModeSelectHTML = value => `<label class="customer-drawer-field profile-drawer-wide" data-field="taxMode">Tax type<select class="form-select" name="taxMode" data-taxmode-select>${TAX_MODES.map(([v, l]) => `<option value="${v}" ${v === taxModeRaw({ taxMode: value }) ? 'selected' : ''}>${l}</option>`).join('')}</select><small class="form-text" data-taxmode-comp-hint ${taxModeRaw({ taxMode: value }) === 'composition' ? '' : 'hidden'}>Your bill is printed as a Bill of Supply with the line "${COMPOSITION_WORDING}". You cannot charge GST or sell to another state.</small><small class="form-text" data-taxmode-none-hint ${taxModeRaw({ taxMode: value }) === 'none' ? '' : 'hidden'}>Use No tax with a GSTIN only if everything you sell is exempt from GST. Taxable items need the GST tax type and a tax invoice. Your No tax sales still go into the GSTR-1 exempt and HSN tables.</small><small class="form-text" data-taxmode-hint ${['none', 'composition'].includes(taxModeRaw({ taxMode: value })) ? '' : 'hidden'}>If you enter a GSTIN above, it is printed on the bill together with the HSN/SAC codes and your customer\'s GSTIN: a GST-registered seller\'s bill of supply must show them.</small></label>`;
// The coloured label under a seller's name in the Seller Info list: its tax type.
const profileTaxBadgeHTML = profile => { const mode = taxModeOf(profile); return `<div><span class="tax-badge is-${mode}">${mode === 'gst' ? 'GST' : isComposition(profile) ? 'Composition scheme' : mode === 'none' ? 'No tax (plain bill)' : `Own tax: ${esc(profile.taxName)}`}</span></div>`; };
const taxFieldHidden = (key, mode) => (key === 'taxName' ? mode !== 'own' : key === 'billTitle' ? mode === 'gst' || mode === 'composition' : key === 'showGstin' ? true : false);   // the "show my GSTIN" tick is gone: the seller's GSTIN is compulsory on every invoice   // mode: the raw tax type
// Show only the fields that belong to the chosen tax type.
function syncTaxFields(root) {
  const select = root?.querySelector?.('[data-taxmode-select]');
  if (!select) return;
  const hint = root.querySelector('[data-taxmode-hint]');
  if (hint) hint.hidden = !['none', 'composition'].includes(select.value);
  const compHint = root.querySelector('[data-taxmode-comp-hint]');
  const noneHint = root.querySelector('[data-taxmode-none-hint]');
  if (noneHint) noneHint.hidden = select.value !== 'none';
  if (compHint) compHint.hidden = select.value !== 'composition';
  ['taxName', 'billTitle', 'showGstin'].forEach(key => { const el = root.querySelector(`[data-field="${key}"]`); if (el) el.hidden = taxFieldHidden(key, select.value); });
}
document.addEventListener('change', e => { if (e.target.matches?.('[data-taxmode-select]')) syncTaxFields(e.target.closest('form')); });
// the label of a profile checkbox (the GSTIN one carries a short reminder)
const profileCheckLabel = (key, label) => esc(label) + (key === 'showGstin' ? ' <small class="text-muted">(a GST-registered seller must show it on a tax invoice)</small>' : '');
function normalizeProfile(kind, values) {
  if (kind === 'seller') return {
    name: String(values.name || '').trim(), gstin: String(values.gstin || '').trim(),
    showGstin: true,             // always shown (Rule 46(a)); old files with "false" are ignored
    taxMode: taxModeRaw(values),                                 // 'gst' (default), 'none', 'composition' or 'own'
    taxName: String(values.taxName || '').trim(),                // the name of your own tax or fee
    billTitle: String(values.billTitle || '').trim(),            // the title printed on a bill (none / own)
    addr: String(values.addr || '').trim(), mobile: String(values.mobile || '').trim(),
    email: String(values.email || '').trim(), state: normalizeSellerState(values.state),
    logo: String(values.logo || '').trim() || null,
    sig: String(values.sig || '').trim() || null,             // this seller's signature image
    signName: String(values.signName || '').trim()            // name shown below it (empty: the business name)
  };
  if (kind === 'bank') return {
    bank: String(values.bank || '').trim(),
    acc: String(values.acc || '').trim(), ifsc: String(values.ifsc || '').trim(),
    branch: String(values.branch || '').trim(), upi: String(values.upi || '').trim(),
    qrAmt: Boolean(values.qrAmt)
  };
  return {
    profileName: String(values.profileName || '').trim(),
    terms: (Array.isArray(values.terms) ? values.terms : String(values.terms || '').split(/\r?\n/))
      .map(term => String(term).trim()).filter(Boolean)
  };
}

function normalizeSellerState(value) {
  const state = String(value || '').trim();
  if (!state) return '';
  const code = state.match(/^(\d{2})/);
  if (code && STATES.some(([stateCode]) => stateCode === code[1])) return code[1];
  return STATES.find(([, name]) => name.toLowerCase() === state.toLowerCase())?.[0] || state;
}

function load() {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved) {
      const data = JSON.parse(saved);
      if (!isBlankInvoice(data)) {
        hasSavedInvoice = true;
        if (!('watermark' in data) || data.watermark === 'draft') data.watermark = 'paid';   // invoices saved before watermarks existed start with the default
        return normalizeTerms(data);
      }
    }
  } catch (e) {
    console.warn('Could not load saved invoice; starting a blank invoice instead.', e);
  }
  return blankInvoice();
}
function normalizeTerms(data) {
  if (Array.isArray(data.terms?.list)) return data;
  const legacyTerms = typeof data.terms?.text === 'string' ? data.terms.text : '';
  return {
    ...data,
    terms: {
      list: legacyTerms.split(/\r?\n/).map(term => term.trim()).filter(Boolean)
    }
  };
}
function isBlankInvoice(data) {
  const fields = [
    data.seller?.name, data.seller?.gstin, data.seller?.addr, data.seller?.mobile, data.seller?.email, data.seller?.state,
    data.meta?.no, data.meta?.date, data.meta?.due, data.meta?.pos,
    data.customer?.name, data.customer?.gstin, data.customer?.phone, data.customer?.email, data.customer?.billing,
    data.customer?.shipping, data.customer?.shippingPhone, data.customer?.shippingEmail,
    data.bank?.bank, data.bank?.acc, data.bank?.ifsc, data.bank?.branch, data.bank?.upi,
    data.sign?.companyName,
    Array.isArray(data.terms?.list) ? data.terms.list.join(' ') : data.terms?.text
  ];
  return fields.every(value => !String(value ?? '').trim())
    && !data.seller?.logo
    && !data.sign?.sig
    && (data.items || []).every(item => !String(item.name ?? '').trim() && !String(item.hsn ?? '').trim()
      && !Number(item.rate) && !Number(item.qty) && !Number(item.disc));
}
// Shows or hides the red bar that tells the user their work could not be kept in the browser.
function setStorageWarning(show) {
  const bar = document.getElementById('storageWarning');
  if (bar) bar.hidden = !show;
}

/* ---------- stock limit: an invoice can never sell more than the stock in Item Details ---------- */
const STOCK_TOAST = {}, REPORT_TOAST = {};   // toasts that replace themselves are keyed by an object
const stockKey = name => String(name || '').trim().toLowerCase();
// How many of this item the invoice may still use. Infinity when the item is not tracked, is a custom row, or the document is a quotation.
function stockAvailableFor(row) {
  const line = S.items[row];
  if (!line || isQuotation() || !stockKey(line.name)) return Infinity;
  const item = catalogItems.find(entry => stockKey(entry.name) === stockKey(line.name));
  if (!item || item.stock === null || item.stock === undefined || item.stock === '' || Number.isNaN(+item.stock)) return Infinity;
  let available = +item.stock;
  // A saved invoice that is being edited has already taken its own quantity out of stock.
  if (archivePreviewInvoice && archivePreviewInvoice.status === 'saved') {
    (archivePreviewInvoice.snapshot?.items || []).forEach(old => { if (stockKey(old.name) === stockKey(line.name)) available += +old.qty || 0; });
  }
  // The same item on other rows of this invoice uses stock too.
  S.items.forEach((other, index) => { if (index !== row && stockKey(other.name) === stockKey(line.name)) available -= +other.qty || 0; });
  return Math.max(0, Math.round(available * 1000) / 1000);
}
// Lowers any quantity that is more than the stock. Returns the list of rows it had to change.
function clampStockQuantities() {
  const changed = [];
  for (let row = S.items.length - 1; row >= 0; row--) {   // from the last row up, so the earlier rows keep their quantity
    const line = S.items[row];
    const available = stockAvailableFor(row);
    if ((+line.qty || 0) > available) {
      changed.unshift({ name: line.name, from: +line.qty, to: available, unit: line.unit || 'Nos' });
      line.qty = available;
    }
  }
  if (changed.length) {
    const c = changed[0];
    const text = c.to > 0 ? `Only ${c.to} ${c.unit} of “${c.name}” in stock. The quantity was set to ${c.to}.` : `“${c.name}” is out of stock, so it cannot be sold.`;
    showToast(changed.length > 1 ? `${text} (${changed.length - 1} more item${changed.length === 2 ? '' : 's'} adjusted)` : text, { type: 'warning', source: STOCK_TOAST });
  }
  return changed;
}

function save() {
  clampStockQuantities();
  if (archivePreviewInvoice) return true;
  try {
    localStorage.setItem(KEY, JSON.stringify(inlineStateImages(S)));
    localStorage.removeItem(RESET_KEY);
    setStorageWarning(false);
    return true;
  } catch (e) {
    console.warn('Could not save (storage full?)', e);
    setStorageWarning(true);
    return false;
  }
}

  /* ---------- extra contacts & shipping addresses per customer ---------- */
  const MAX_CUSTOMER_ENTRIES = 10;
  function cleanText(value, max) {
    return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
  }
  function parseJsonList(value) {
    if (Array.isArray(value)) return value;
    try {
      const parsed = JSON.parse(String(value || '[]'));
      return Array.isArray(parsed) ? parsed : [];
    } catch (error) {
      return [];
    }
  }
  function normalizeContacts(value) {
    return parseJsonList(value).filter(item => item && typeof item === 'object').map(item => ({
      name: cleanText(item.name, 80), role: cleanText(item.role, 40), phone: cleanText(item.phone, 50), email: cleanText(item.email, 254)
    })).filter(item => item.name || item.phone || item.email).slice(0, MAX_CUSTOMER_ENTRIES);
  }
  function normalizeShipAddresses(value) {
    return parseJsonList(value).filter(item => item && typeof item === 'object').map(item => ({
      label: cleanText(item.label, 60), address: String(item.address ?? '').trim().slice(0, 500), phone: cleanText(item.phone, 50), email: cleanText(item.email, 254)
    })).filter(item => item.address).slice(0, MAX_CUSTOMER_ENTRIES);
  }

  function loadImportedCustomers() {
    try {
      const saved = localStorage.getItem(CUSTOMER_KEY);
      if (!saved) return [];
      const customers = JSON.parse(saved);
      if (!Array.isArray(customers)) throw new Error('Saved customer list is not an array.');
      return customers.filter(customer => customer && typeof customer.name === 'string' && customer.name.trim())
        .map(customer => ({
          name: String(customer.name || ''),
          gstin: String(customer.gstin || ''),
          phone: String(customer.phone || ''),
          email: String(customer.email || ''),
          billing: String(customer.billing || ''),
          priceList: String(customer.priceList || '').toLowerCase() === 'wholesale' ? 'wholesale' : 'retail',
          contacts: normalizeContacts(customer.contacts),
          shippingAddresses: normalizeShipAddresses(customer.shippingAddresses),
          active: !(customer.active === false || /^(false|no|0|inactive)$/i.test(String(customer.active ?? '').trim())),
          shipSame: true,
          shipping: '',
          shippingPhone: '',
          shippingEmail: ''
        }));
    } catch (error) {
      console.warn('Could not load saved customers.', error);
      return [];
    }
  }

  function saveImportedCustomers(customers) {
    try {
      localStorage.setItem(CUSTOMER_KEY, JSON.stringify(customers));
      return true;
    } catch (error) {
      console.error('Could not save imported customers.', error);
      return false;
    }
  }

  function customerOptions() {
    return [...DEMO_CUSTOMERS, ...importedCustomers];
  }

  function parseCsv(text) {
    const rows = [];
    let row = [];
    let field = '';
    let inQuotes = false;
    let quoteClosed = false;

    for (let i = 0; i < text.length; i++) {
      const char = text[i];
      if (inQuotes) {
        if (char === '"' && text[i + 1] === '"') {
          field += '"';
          i++;
        } else if (char === '"') {
          inQuotes = false;
          quoteClosed = true;
        } else {
          field += char;
        }
        continue;
      }
      if (char === '"' && !field.trim() && !quoteClosed) {
        field = '';
        inQuotes = true;
      } else if (char === ',' || char === '\n' || char === '\r') {
        if (char === '\r' && text[i + 1] === '\n') i++;
        row.push(csvUnguard(field.trim()));
        field = '';
        quoteClosed = false;
        if (char !== ',') {
          if (row.some(value => value)) rows.push(row);
          row = [];
        }
      } else if (quoteClosed && !/\s/.test(char)) {
        throw new Error('Unexpected character after a quoted CSV value.');
      } else {
        field += char;
      }
    }

    if (inQuotes) throw new Error('The CSV file contains an unclosed quoted value.');
    row.push(csvUnguard(field.trim()));
    if (row.some(value => value)) rows.push(row);
    return rows;
  }

  function parseInvoiceArchive(text) {
    const rows = parseCsv(text);
    if (!rows.length) throw new Error('invoices.csv is empty.');
    const normalizeHeader = value => value.replace(/^\uFEFF/, '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const headers = rows[0].map(normalizeHeader);
    const column = name => headers.indexOf(name);
    const indexes = {
      invoiceNo: column('invoiceno'),
      customerName: column('customername'),
      total: column('total'),
      invoiceDate: column('invoicedate'),
      snapshot: column('snapshot')
    };
    const missingHeader = Object.entries(indexes).find(([, index]) => index < 0);
    if (missingHeader) throw new Error(`invoices.csv is missing the required "${missingHeader[0]}" column.`);
    const statusIndex = column('status');
    return rows.slice(1).map((row, index) => {
      let snapshot;
      try {
        snapshot = normalizeTerms(JSON.parse(row[indexes.snapshot]));
      } catch (error) {
        throw new Error(`Invoice archive row ${index + 2} has an invalid snapshot: ${error.message}`);
      }
      if (!snapshot || typeof snapshot !== 'object' || !snapshot.meta || !Array.isArray(snapshot.items)) {
        throw new Error(`Invoice archive row ${index + 2} does not contain a valid invoice snapshot.`);
      }
      const total = Number(row[indexes.total]);
      if (!Number.isFinite(total)) throw new Error(`Invoice archive row ${index + 2} has an invalid total.`);
      return {
        invoiceNo: row[indexes.invoiceNo],
        customerName: row[indexes.customerName],
        total,
        invoiceDate: row[indexes.invoiceDate],
        status: statusIndex >= 0 ? (['draft', 'quotation', 'creditnote', 'debitnote', 'cancelled'].includes(String(row[statusIndex] || '').trim().toLowerCase()) ? String(row[statusIndex]).trim().toLowerCase() : 'saved') : 'saved',
        snapshot
      };
    });
  }

  function invoiceArchiveCsv(records) {
    const quote = value => `"${csvSafeText(value).replace(/"/g, '""')}"`;
    const headers = ['invoice_no', 'customer_name', 'total', 'invoice_date', 'status', 'snapshot'];
    const rows = records.map(record => [
      record.invoiceNo,
      record.customerName,
      Number(record.total).toFixed(2),
      record.invoiceDate,
      ['draft', 'quotation', 'creditnote', 'debitnote', 'cancelled'].includes(record.status) ? record.status : 'saved',
      JSON.stringify(record.snapshot)
    ]);
    return `\uFEFF${headers.join(',')}\r\n${rows.map(row => row.map(quote).join(',')).join('\r\n')}${rows.length ? '\r\n' : ''}`;
  }

  async function persistInvoiceArchive(records) {
    if (!invoiceCsvHandle) throw new Error('Connect invoices.csv before saving or deleting archived invoices.');
    records = await externalizeInvoiceRecords(records);   // pictures are stored once in csv/images; the invoices keep a short reference
    const writable = await invoiceCsvHandle.createWritable();
    try {
      await writable.write(invoiceArchiveCsv(records));
      await writable.close();
    } catch (error) {
      try { await writable.abort(); } catch (abortError) { console.warn('Could not abort the failed invoice archive write.', abortError); }
      throw new Error(`Could not update invoices.csv: ${error.message}`);
    }
    const previousRecords = archivedInvoices;
    archivedInvoices = records;
    if (typeof auditInvoices === 'function') auditInvoices(previousRecords, records);   // Rule 56 edit log
    await syncStockWithInvoices(previousRecords, records);
  }

  async function connectInvoiceCsv(handle) {
    const records = parseInvoiceArchive(await (await handle.getFile()).text());
    invoiceCsvHandle = handle;
    archivedInvoices = records;
    return true;
  }

  function parseCustomerCsv(text) {
    const rows = parseCsv(text);
    if (!rows.length) throw new Error('The CSV file is empty.');

    const normalizeHeader = value => value.replace(/^\uFEFF/, '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const headers = rows[0].map(normalizeHeader);
    const findColumn = (...names) => headers.findIndex(header => names.includes(header));
    const columns = {
      name: findColumn('name', 'customername', 'businessname'),
      address: findColumn('address', 'billing', 'billingaddress'),
      phone: findColumn('phone', 'mobile', 'phonenumber', 'mobilenumber'),
      email: findColumn('email', 'emailid'),
      gstin: findColumn('gstin'),
      priceList: findColumn('pricelist', 'pricetype', 'customertype'),
      contacts: findColumn('contacts', 'extracontacts', 'othercontacts'),
      shippingAddresses: findColumn('shippingaddresses', 'shippingaddress', 'shipto', 'deliveryaddresses', 'deliveryaddress'),
      active: findColumn('active', 'status')
    };

    if (columns.name < 0) throw new Error('A "Customer name" column is required.');
    if (columns.address < 0) throw new Error('A "Billing address" column is required.');
    const notes = { examples: 0, noAddress: 0, phone: 0, email: 0 };
    if (rows.length < 2) return { customers: [], invalidRows: 0, notes };

    const customers = [];
    let invalidRows = 0;
    rows.slice(1).forEach(values => {
      if (values.length > headers.length) {
        invalidRows++;
        return;
      }
      if (!values.some(v => String(v).trim())) return;   // an empty line
      const value = key => columns[key] < 0 ? '' : String(values[columns[key]] || '').trim();
      const name = value('name');
      if (/^example\b/i.test(name)) { notes.examples++; return; }   // the sample row in the downloaded template
      if (!name) {
        invalidRows++;
        return;
      }
      if (!value('address')) { notes.noAddress++; invalidRows++; return; }   // the Add drawer needs an address too
      if (value('phone') && phoneProblem(value('phone'))) notes.phone++;
      if (value('email') && emailProblem(value('email'))) notes.email++;
      const shipText = value('shippingAddresses');
      const shipList = /^\s*\[/.test(shipText) ? shipText : (shipText ? [{ label: 'Shipping address', address: shipText }] : []);   // a plain address, or the list saved by the app
      customers.push({
        name,
        gstin: value('gstin'),
        phone: value('phone'),
        email: value('email'),
        billing: value('address'),
        priceList: normalizePriceList(value('priceList')),
        contacts: normalizeContacts(value('contacts')),
        shippingAddresses: normalizeShipAddresses(shipList),
        active: !/^(false|no|0|inactive)$/i.test(value('active')),
        shipSame: true,
        shipping: '',
        shippingPhone: '',
        shippingEmail: ''
      });
    });
    if (!customers.length && notes.examples && !invalidRows) throw new Error('The file only has the example row. Add your customers below it (or replace it), then import again.');
    if (!customers.length) throw new Error('No valid customer rows were found. Each row needs a customer name and a billing address.');
    return { customers, invalidRows, notes };
  }

  function directoryPaginationHTML(kind, total) {
    const state = directoryPagination[kind];
    const pageCount = Math.max(1, Math.ceil(total / state.pageSize));
    state.page = Math.min(state.page, pageCount);
    const start = total ? (state.page - 1) * state.pageSize + 1 : 0;
    const end = Math.min(state.page * state.pageSize, total);
    const firstPage = Math.max(1, Math.min(state.page - 2, pageCount - 4));
    const lastPage = Math.min(pageCount, firstPage + 4);
    const pageButtons = Array.from({ length: lastPage - firstPage + 1 }, (_, offset) => {
      const page = firstPage + offset;
      return `<li class="page-item ${page === state.page ? 'active' : ''}">
        <button class="page-link" type="button" data-directory-page="${kind}:${page}" ${page === state.page ? 'aria-current="page"' : ''}>${page}</button>
      </li>`;
    }).join('');
    return `<div class="directory-table-footer">
      <div class="directory-table-count" aria-live="polite">Showing ${start}–${end} of ${total}</div>
      <div class="directory-table-controls">
        <label class="directory-page-size-label" for="${kind}PageSize">Rows per page
          <select class="form-select form-select-sm" id="${kind}PageSize" data-directory-page-size="${kind}">
            ${directoryPageSizes.map(size => `<option value="${size}" ${size === state.pageSize ? 'selected' : ''}>${size}</option>`).join('')}
          </select>
        </label>
        <nav aria-label="${kind === 'customer' ? 'Customer' : kind === 'item' ? 'Item' : kind === 'invoice' ? 'Invoice' : kind === 'seller' ? 'Seller profile' : kind === 'bank' ? 'Bank profile' : kind === 'suppliers' ? 'Supplier' : kind === 'purchases' ? 'Purchase bill' : 'Terms'} table pages">
          <ul class="pagination pagination-sm mb-0">
            <li class="page-item ${state.page === 1 ? 'disabled' : ''}">
              <button class="page-link" type="button" data-directory-page="${kind}:${state.page - 1}" ${state.page === 1 ? 'disabled' : ''} aria-label="Previous page">‹</button>
            </li>
            ${pageButtons}
            <li class="page-item ${state.page === pageCount ? 'disabled' : ''}">
              <button class="page-link" type="button" data-directory-page="${kind}:${state.page + 1}" ${state.page === pageCount ? 'disabled' : ''} aria-label="Next page">›</button>
            </li>
          </ul>
        </nav>
      </div>
    </div>`;
  }

  function customerDirectoryHTML() {
    return `
      <div class="kpi-grid" id="customerKpis">${customerKpisHTML()}</div>
      <div class="customer-import-controls">
        <div class="customer-import-heading">
          <div><strong>Import customers from another CSV</strong><div class="form-text">Easiest: download the template. It has the same fields as this form and one example row (it is not imported). Required: Customer name, Billing address. Optional: GSTIN, Phone, Email, Shipping address, Price list (Retail or Wholesale), Active (yes/no). Customers already in the list are skipped.</div></div>
          <button class="btn btn-sm btn-outline-secondary" type="button" data-customer-template>Download CSV template</button>
        </div>
        <label class="upload-drop" for="customerCsvFile"><input type="file" class="upload-input" id="customerCsvFile" accept=".csv,text/csv" title="Choose a customer CSV file to import">${UPLOAD_ICON}<strong>Choose a CSV file</strong><span>or drop it here</span></label>
      </div>
      <div class="customer-import-status" id="customerImportStatus" role="status" aria-live="polite"></div>
      <div class="customer-drawer-backdrop no-print" id="customerAddDrawerBackdrop" data-add-drawer-close hidden></div>
      <aside class="customer-drawer profile-drawer add-drawer no-print" id="customerAddDrawer" role="dialog" aria-modal="true" aria-labelledby="customerAddDrawerTitle" aria-hidden="true" inert>
        <form id="customerAddForm" class="customer-drawer-form add-drawer-form">
          <header class="customer-drawer-header">
            <div><h2 id="customerAddDrawerTitle">Add a customer</h2><p>Saved to your customer list, ready to pick on any invoice.</p></div>
            <button type="button" class="btn-close" data-add-drawer-close aria-label="Close"></button>
          </header>
          <div class="customer-drawer-body">
            <div class="profile-drawer-grid">
              <label class="customer-drawer-field" data-field="name">Customer name<input class="form-control" name="name" required maxlength="200" autocomplete="organization" placeholder="Enter customer name"></label>
              <label class="customer-drawer-field" data-field="gstin">GSTIN<input class="form-control" name="gstin" maxlength="30" placeholder="Enter GSTIN (optional)"></label>
              <label class="customer-drawer-field" data-field="phone">Phone<input class="form-control" name="phone" type="tel" maxlength="50" autocomplete="tel" placeholder="Enter phone number"></label>
              <label class="customer-drawer-field" data-field="email">Email<input class="form-control" name="email" type="text" inputmode="email" maxlength="254" autocomplete="email" placeholder="Enter email address"></label>
              <label class="customer-drawer-field profile-drawer-wide" data-field="billing">Billing address<input class="form-control" name="address" required maxlength="500" autocomplete="street-address" placeholder="Enter billing address"></label>
              <label class="customer-drawer-field profile-drawer-wide" data-field="shipping">Shipping address<input class="form-control" name="shippingAddress" maxlength="500" autocomplete="off" placeholder="Optional – if different from billing"></label>
              <label class="customer-drawer-field" data-field="priceList">Price list${priceListSelectHTML('retail')}</label>
            </div>
          </div>
          <footer class="customer-drawer-footer">
            <button type="button" class="btn btn-outline-secondary" data-add-drawer-close>Cancel</button>
            <button type="submit" class="btn btn-primary">Add Customer</button>
          </footer>
        </form>
      </aside>
      <div class="customer-directory-heading"><strong>Customer list</strong>
        <div class="customer-directory-tools">
          <select class="form-select form-select-sm customer-filter-select" id="customerFilterSelect" data-customer-filter-select aria-label="Filter customers">
            ${CUSTOMER_FILTERS.map(([value, label]) => `<option value="${value}" ${customerFilter === value ? 'selected' : ''}>${label}</option>`).join('')}
          </select>
          <div class="directory-search-control">
            <input class="form-control form-control-sm directory-search" type="search" data-directory-search="customer" value="${esc(directorySearch.customer)}" placeholder="Search customers…" aria-label="Search customers">
            <svg class="directory-search-icon" viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.5"></circle><path d="m10.5 10.5 3 3"></path></svg>
          </div>
          <button type="button" class="btn btn-primary btn-sm add-drawer-open" data-add-drawer-open="customerAddDrawer">+ Add customer</button>
        </div>
      </div>
      <div id="customerDirectoryResults">${customerDirectoryResultsHTML()}</div>`;
  }

  /* ---------- customer directory: KPI cards + billing stats ---------- */
  const CUSTOMER_FILTERS = [
    ['all', 'All customers'], ['enabled', 'Status: Active'], ['disabled', 'Status: Inactive'],
    ['active', 'Billed in last 90 days'], ['inactive', 'Not billed in 90+ days'],
    ['new', 'New this month'], ['missing', 'Missing phone / GSTIN']
  ];
  const CUSTOMER_ACTIVE_DAYS = 90;

  // Billing stats per customer, matched to saved invoices by customer name.
  function customerStatsMap() {
    const stats = new Map();
    archivedInvoices.forEach(invoice => {
      if (invoice.status !== 'saved') return;
      const key = String(invoice.customerName || '').trim().toLowerCase();
      if (!key) return;
      const entry = stats.get(key) || { total: 0, count: 0, first: '', last: '', owed: 0, overdue: 0 };
      const date = String(invoice.invoiceDate || '');
      const pay = invoicePaymentState(invoice);
      entry.owed = money2(entry.owed + pay.due);
      if (invoiceDueInfo(invoice, pay).overdue) entry.overdue += 1;
      entry.total += +invoice.total || 0;
      entry.count += 1;
      if (date && (!entry.first || date < entry.first)) entry.first = date;
      if (date && date > entry.last) entry.last = date;
      stats.set(key, entry);
    });
    return stats;
  }

  function customerRows() {
    const stats = customerStatsMap();
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - CUSTOMER_ACTIVE_DAYS);
    const cutoffIso = isoDate(cutoff);
    const [monthStart, monthEnd] = monthBounds(0);
    return importedCustomers.map((customer, index) => {
      const s = stats.get(String(customer.name || '').trim().toLowerCase()) || { total: 0, count: 0, first: '', last: '', owed: 0, overdue: 0 };
      return {
        customer, index, ...s,
        active: Boolean(s.last) && s.last >= cutoffIso,
        isNew: Boolean(s.first) && s.first >= monthStart && s.first <= monthEnd,
        enabled: customer.active !== false,
        noPhone: !String(customer.phone || '').trim(),
        noGstin: !String(customer.gstin || '').trim(),
        missing: !String(customer.phone || '').trim() || !String(customer.gstin || '').trim()
      };
    });
  }

  function customerMatchesFilter(row) {
    switch (customerFilter) {
      case 'enabled': return row.enabled;
      case 'disabled': return !row.enabled;
      case 'active': return row.active;
      case 'inactive': return !row.active;
      case 'new': return row.isNew;
      case 'missing': return row.missing;
      default: return true;
    }
  }

  function customerKpisHTML() {
    const rows = customerRows();
    const active = rows.filter(r => r.active).length;
    const inactive = rows.length - active;
    const newCount = rows.filter(r => r.isNew).length;
    const top = rows.filter(r => r.total > 0).sort((a, b) => b.total - a.total)[0];
    const card = (cls, label, value, sub, filter) => `<${filter ? 'button type="button"' : 'div'} class="kpi-card ${cls} ${filter ? 'is-clickable' : ''} ${filter && customerFilter === filter ? 'is-selected' : ''}" ${filter ? `data-customer-filter="${filter}"` : ''}>
        <span class="kpi-label">${label}</span>
        <span class="kpi-value">${value}</span>
        <span class="kpi-sub">${sub}</span>
      </${filter ? 'button' : 'div'}>`;
    return [
      card('kpi-blue', 'Total Customers', String(rows.length), `${rows.filter(r => r.count).length} with invoices`, 'all'),
      card('kpi-green', 'Active Customers', String(active), `${rows.length ? Math.round(active / rows.length * 100) : 0}% of customers · last ${CUSTOMER_ACTIVE_DAYS} days`, 'active'),
      card('kpi-rose', 'Top Customer', top ? esc(top.customer.name) : '—', top ? `${rs(top.total)} · ${top.count} invoice${top.count === 1 ? '' : 's'}` : 'No invoices yet'),
      card('kpi-violet', 'New This Month', String(newCount), 'First invoice this month', 'new'),
      card('kpi-amber', 'Inactive Customers', String(inactive), `No invoice in ${CUSTOMER_ACTIVE_DAYS}+ days or never`, 'inactive'),
      card('kpi-rose', 'Missing Details', String(rows.filter(r => r.missing).length), `${rows.filter(r => r.noPhone).length} without phone · ${rows.filter(r => r.noGstin).length} without GSTIN`, 'missing')
    ].join('');
  }

  function refreshCustomerDirectory() {
    const set = (selector, html) => { const el = $(selector); if (el) el.innerHTML = html; };
    set('#customerKpis', customerKpisHTML());
    set('#customerDirectoryResults', customerDirectoryResultsHTML());
    const select = $('#customerFilterSelect');
    if (select) select.value = customerFilter;
  }

  const CUSTOMER_SORT_VALUES = {
    name: r => String(r.customer.name || '').toLowerCase(),
    billing: r => String(r.customer.billing || '').toLowerCase(),
    phone: r => String(r.customer.phone || ''),
    email: r => String(r.customer.email || '').toLowerCase(),
    gstin: r => String(r.customer.gstin || '').toLowerCase(),
    total: r => r.total,
    owed: r => r.owed,
    count: r => r.count,
    last: r => r.last,
    status: r => (r.enabled ? 1 : 0)
  };

  function customerBulkBarHTML() {
    if (!selectedCustomers.size) return '';
    return `<div class="bulk-bar" role="region" aria-label="Bulk actions">
      <span class="bulk-count"><strong>${selectedCustomers.size}</strong> selected</span>
      <button type="button" class="btn btn-sm btn-success" data-customer-bulk="whatsapp">Share on WhatsApp</button>
      <button type="button" class="btn btn-sm btn-outline-primary" data-customer-bulk="export">Export CSV</button>
      <button type="button" class="btn btn-sm btn-outline-success" data-customer-bulk="activate">Mark active</button>
      <button type="button" class="btn btn-sm btn-outline-secondary" data-customer-bulk="deactivate">Mark inactive</button>
      <button type="button" class="btn btn-sm btn-outline-danger" data-customer-bulk="delete">Delete</button>
      <button type="button" class="btn btn-sm btn-link" data-customer-bulk="clear">Clear selection</button>
    </div>`;
  }

  async function bulkUpdateCustomers(action) {
    if (!customerCsvHandle) {
      showCsvHelp('customers', 'Connect the customer CSV before changing customers.');
      return;
    }
    const picked = new Set(selectedCustomers);
    if (!picked.size) return;
    const updated = action === 'delete'
      ? importedCustomers.filter((_, index) => !picked.has(index))
      : importedCustomers.map((customer, index) => (picked.has(index) ? { ...customer, active: action === 'activate' } : customer));
    const labels = { delete: 'deleted', activate: 'marked active', deactivate: 'marked inactive' };
    try {
      await persistCustomerList(updated, true);
      selectedCustomers.clear();
      render();
      openEditor('customerDirectory');
      $('#customerImportStatus').className = 'customer-import-status success';
      $('#customerImportStatus').textContent = `${picked.size} customer${picked.size === 1 ? '' : 's'} ${labels[action]} and saved to customers.csv.`;
    } catch (error) {
      console.error('Bulk customer update failed.', error);
      $('#customerImportStatus').className = 'customer-import-status error';
      $('#customerImportStatus').textContent = error.message;
    }
  }

  async function toggleCustomerActive(index, active) {
    const customer = importedCustomers[index];
    if (!customer) return;
    if (!customerCsvHandle) {
      showCsvHelp('customers', 'Connect the customer CSV before changing a customer.');
      refreshCustomerDirectory();
      return;
    }
    try {
      await persistCustomerList(importedCustomers.map((existing, i) => (i === index ? { ...existing, active } : existing)), true);
      render();
      refreshCustomerDirectory();
      $('#customerImportStatus').className = 'customer-import-status success';
      $('#customerImportStatus').textContent = `${customer.name} is now ${active ? 'active' : 'inactive and hidden from the invoice customer list'}.`;
    } catch (error) {
      console.error('Could not change the customer status.', error);
      refreshCustomerDirectory();
      $('#customerImportStatus').className = 'customer-import-status error';
      $('#customerImportStatus').textContent = error.message;
    }
  }

  function exportSelectedCustomers() {
    const chosen = importedCustomers.filter((_, index) => selectedCustomers.has(index));
    if (!chosen.length) return;
    downloadCustomerCsv(chosen, 'customers-selected.csv');
    $('#customerImportStatus').className = 'customer-import-status success';
    $('#customerImportStatus').textContent = `${chosen.length} customer${chosen.length === 1 ? '' : 's'} exported to customers-selected.csv.`;
  }

  /* ----- bulk WhatsApp: one editable message, one Send button per customer ----- */
  const whatsappNumber = phone => {
    let digits = String(phone || '').replace(/\D/g, '');
    if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
    if (digits.length === 10) digits = '91' + digits;
    return digits.length >= 11 ? digits : '';
  };

  function whatsappMessageFor(template, customer) {
    return template
      .replace(/\{name\}/gi, customer.name || '')
      .replace(/\{business\}/gi, S.seller.name || '');
  }

  function openCustomerWhatsapp() {
    const chosen = [...selectedCustomers].sort((a, b) => a - b).map(index => ({ index, customer: importedCustomers[index] })).filter(entry => entry.customer);
    if (!chosen.length) return;
    $('#waMessage').value = `Hello {name},\n\nGreetings from ${S.seller.name || '{business}'}. `;
    const withPhone = chosen.filter(({ customer }) => whatsappNumber(customer.phone)).length;
    $('#waSummary').textContent = `${withPhone} of ${chosen.length} selected customer${chosen.length === 1 ? ' has' : 's have'} a valid phone number.`;
    $('#waRecipients').innerHTML = chosen.map(({ index, customer }) => {
      const hasPhone = Boolean(whatsappNumber(customer.phone));
      return `<li class="wa-recipient">
        <div class="wa-recipient-info"><strong>${esc(customer.name)}</strong><span>${hasPhone ? esc(customer.phone) : 'No valid phone number'}</span></div>
        <button type="button" class="btn btn-sm btn-success" data-wa-send="${index}" ${hasPhone ? '' : 'disabled'}>${hasPhone ? 'Send' : 'No phone'}</button>
      </li>`;
    }).join('');
    bootstrap.Modal.getOrCreateInstance($('#customerWhatsappModal')).show();
  }

  function sendCustomerWhatsapp(index, button) {
    const customer = importedCustomers[index];
    const number = whatsappNumber(customer?.phone);
    if (!number) return;
    const text = whatsappMessageFor($('#waMessage').value, customer);
    window.open(`https://wa.me/${number}?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
    button.textContent = 'Opened ✓';
    button.classList.replace('btn-success', 'btn-outline-success');
  }

  /* ----- customer detail drawer ----- */
  const COPY_ICON = '<svg width="13" height="13" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path d="M8 2a2 2 0 00-2 2v1H5a2 2 0 00-2 2v9a2 2 0 002 2h7a2 2 0 002-2v-1h1a2 2 0 002-2V6.4a2 2 0 00-.59-1.41l-2.4-2.4A2 2 0 0013.6 2H8zm0 2h5v3a1 1 0 001 1h2v6h-1V9.4a2 2 0 00-.59-1.4L12 5.4A2 2 0 0010.6 5H8V4zM5 7h5v3a1 1 0 001 1h2v6H5V7z"/></svg>';

  const sameName = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();

  function daysBetween(fromIso, toDate = new Date()) {
    const from = new Date(`${fromIso}T00:00:00`);
    return Math.max(0, Math.floor((toDate - from) / 86400000));
  }

  const agoText = days => (days === 0 ? 'today' : days === 1 ? 'yesterday' : days < 60 ? `${days} days ago` : days < 730 ? `${Math.round(days / 30)} months ago` : `${Math.round(days / 365)} years ago`);

  // GST included in one saved invoice's lines.
  function invoiceGstAmount(invoice) {
    const snap = invoice.snapshot || {};
    if (taxModeOf(snap.seller) !== 'gst') return 0;
    const incl = snap.priceMode === 'incl';
    return (snap.items || []).reduce((sum, line) => {
      const g = +line.gst || 0, base = (+line.rate || 0) * (+line.qty || 0) - (+line.disc || 0);
      return sum + (incl ? base - base / (1 + g / 100) : base * g / 100);
    }, 0) * snapshotNetFactor(snap);
  }

  const contactRowHTML = (c = {}) => `<div class="rep-row" data-rep-row>
      <input class="form-control form-control-sm" name="contactName" maxlength="80" value="${esc(c.name || '')}" placeholder="Contact name" aria-label="Contact name">
      <input class="form-control form-control-sm" name="contactRole" maxlength="40" value="${esc(c.role || '')}" placeholder="Role (e.g. Accounts)" aria-label="Contact role">
      <input class="form-control form-control-sm" name="contactPhone" type="tel" maxlength="50" value="${esc(c.phone || '')}" placeholder="Phone" aria-label="Contact phone">
      <input class="form-control form-control-sm" name="contactEmail" type="text" inputmode="email" maxlength="254" value="${esc(c.email || '')}" placeholder="Email" aria-label="Contact email">
      <button type="button" class="btn btn-sm btn-outline-danger rep-remove" data-rep-remove>Remove</button>
    </div>`;
  const shipRowHTML = (a = {}) => `<div class="rep-row" data-rep-row>
      <input class="form-control form-control-sm rep-wide" name="shipLabel" maxlength="60" value="${esc(a.label || '')}" placeholder="Label (e.g. Warehouse, Branch – Pune)" aria-label="Address label">
      <textarea class="form-control form-control-sm rep-wide" name="shipAddress" rows="2" maxlength="500" placeholder="Full shipping address" aria-label="Shipping address">${esc(a.address || '')}</textarea>
      <input class="form-control form-control-sm" name="shipPhone" type="tel" maxlength="50" value="${esc(a.phone || '')}" placeholder="Phone at this address" aria-label="Shipping phone">
      <input class="form-control form-control-sm" name="shipEmail" type="text" inputmode="email" maxlength="254" value="${esc(a.email || '')}" placeholder="Email at this address" aria-label="Shipping email">
      <button type="button" class="btn btn-sm btn-outline-danger rep-remove" data-rep-remove>Remove</button>
    </div>`;
  const REP_KINDS = { contacts: contactRowHTML, ship: shipRowHTML };
  const repeaterHTML = (kind, title, hint, rows, addLabel) => `<div class="rep-block" data-rep="${kind}">
      <div class="rep-head"><strong>${title}</strong><span class="form-text">${hint}</span></div>
      <div class="rep-rows">${rows.map(REP_KINDS[kind]).join('')}</div>
      <button type="button" class="btn btn-sm btn-outline-primary" data-rep-add="${kind}">+ ${addLabel}</button>
    </div>`;
  const customerExtrasEditorHTML = record =>
    repeaterHTML('contacts', 'Other contacts', 'People to reach besides the main phone and email above.', normalizeContacts(record.contacts), 'Add contact')
    + repeaterHTML('ship', 'Shipping addresses', 'Pick one of these as “Ship to” while creating an invoice.', normalizeShipAddresses(record.shippingAddresses), 'Add shipping address');

  function customerExtrasForm(form) {
    const data = new FormData(form);
    const all = key => data.getAll(key).map(value => String(value));
    const names = all('contactName'), roles = all('contactRole'), phones = all('contactPhone'), emails = all('contactEmail');
    const labels = all('shipLabel'), addresses = all('shipAddress'), shipPhones = all('shipPhone'), shipEmails = all('shipEmail');
    const incompleteShip = addresses.some((address, i) => !address.trim() && (labels[i].trim() || shipPhones[i].trim() || shipEmails[i].trim()));
    return {
      contacts: normalizeContacts(names.map((name, i) => ({ name, role: roles[i], phone: phones[i], email: emails[i] }))),
      shippingAddresses: normalizeShipAddresses(addresses.map((address, i) => ({ label: labels[i], address, phone: shipPhones[i], email: shipEmails[i] }))),
      incompleteShip
    };
  }

  function customerDetailHTML(index) {
    const customer = importedCustomers[index];
    const history = archivedInvoices.map((invoice, archiveIndex) => ({ invoice, archiveIndex }))
      .filter(({ invoice }) => sameName(invoice.customerName, customer.name))
      .sort((a, b) => String(b.invoice.invoiceDate || '').localeCompare(String(a.invoice.invoiceDate || '')));
    const saved = history.filter(({ invoice }) => invoice.status === 'saved');
    const drafts = history.filter(({ invoice }) => invoice.status === 'draft').length;
    const total = saved.reduce((sum, { invoice }) => sum + (+invoice.total || 0), 0);
    const gstTotal = saved.reduce((sum, { invoice }) => sum + invoiceGstAmount(invoice), 0);
    const payInfo = saved.map(({ invoice }) => ({ invoice, info: invoicePaymentState(invoice) }));
    const owed = money2(payInfo.reduce((sum, { info }) => sum + info.due, 0));
    const received = money2(payInfo.reduce((sum, { info }) => sum + info.paid, 0));
    const overdue = payInfo.filter(({ invoice, info }) => invoiceDueInfo(invoice, info).overdue).length;
    const dates = saved.map(({ invoice }) => String(invoice.invoiceDate || '')).filter(Boolean).sort();
    const first = dates[0] || '', last = dates[dates.length - 1] || '';

    // Top items bought by this customer (by amount).
    const itemTotals = new Map();
    saved.forEach(({ invoice }) => {
      const snap = invoice.snapshot || {};
      (snap.items || []).forEach(line => {
        const name = String(line.name || '').trim();
        if (!name) return;
        const entry = itemTotals.get(name.toLowerCase()) || { name, qty: 0, amount: 0, unit: line.unit || '' };
        entry.qty += +line.qty || 0;
        entry.amount += invoiceLineAmount(line, snap.priceMode === 'incl') * snapshotNetFactor(snap);
        itemTotals.set(name.toLowerCase(), entry);
      });
    });
    const topItems = [...itemTotals.values()].sort((a, b) => b.amount - a.amount);

    // State from the GSTIN → tells whether invoices carry CGST+SGST or IGST.
    const gstCode = String(customer.gstin || '').trim().match(/^(\d{2})/)?.[1];
    const stateName = STATES.find(([code]) => code === gstCode)?.[1];
    const sellerCode = normalizeSellerState(S.seller.state);
    const taxType = stateName && sellerCode ? (gstCode === sellerCode ? 'CGST + SGST (same state)' : 'IGST (other state)') : '';

    const gstinInfo = validateGstin(customer.gstin);
    const number = whatsappNumber(customer.phone);
    const copy = value => (value ? `<button type="button" class="copy-btn" data-copy-text="${esc(value)}" title="Copy" aria-label="Copy">${COPY_ICON}</button>` : '');
    const row = (label, value, copyValue) => `<div class="cd-row"><span class="cd-label">${label}</span><span class="cd-value">${value || '<span class="text-muted">—</span>'}${copy(copyValue)}</span></div>`;
    const card = (label, value, sub = '') => `<div class="item-detail-cell"><span>${label}</span><strong>${value}</strong>${sub ? `<small class="text-muted">${sub}</small>` : ''}</div>`;
    const missing = [];
    if (!String(customer.phone || '').trim()) missing.push('No phone number – the customer can’t be reached on WhatsApp.');
    if (!String(customer.gstin || '').trim()) missing.push('No GSTIN – invoices are billed as an unregistered customer.');

    return `
      <div class="cd-actions">
        <a class="btn btn-sm btn-success ${number ? '' : 'disabled'}" ${number ? `href="https://wa.me/${number}" target="_blank" rel="noopener"` : 'aria-disabled="true"'}>WhatsApp</a>
        <a class="btn btn-sm btn-outline-primary ${customer.phone ? '' : 'disabled'}" ${customer.phone ? `href="tel:${esc(String(customer.phone).replace(/[^\d+]/g, ''))}"` : 'aria-disabled="true"'}>Call</a>
        <a class="btn btn-sm btn-outline-primary ${customer.email ? '' : 'disabled'}" ${customer.email ? `href="mailto:${esc(customer.email)}"` : 'aria-disabled="true"'}>Email</a>
        <button type="button" class="btn btn-sm btn-outline-success" data-customer-statement="${index}">Statement</button>
      </div>
      ${missing.length ? `<div class="alert alert-warning py-2 px-3 small mb-3"><ul class="mb-0 ps-3">${missing.map(note => `<li>${esc(note)}</li>`).join('')}</ul></div>` : ''}

      <h3 class="item-detail-heading">Contact &amp; tax details</h3>
      <div class="cd-rows">
        ${row('Phone', esc(customer.phone), customer.phone)}
        ${row('Email', esc(customer.email), customer.email)}
        ${row('GSTIN', esc(customer.gstin), customer.gstin)}
        ${String(customer.gstin || '').trim() ? row('GSTIN check', `<div class="gstin-check-block">${gstinHintHTML(customer.gstin)}</div>`, '') : ''}
        ${gstinInfo.pan ? row('PAN', esc(gstinInfo.pan), gstinInfo.pan) : ''}
        ${gstinInfo.holderType ? row('Registered as', esc(gstinInfo.holderType), '') : ''}
        ${row('State', stateName ? `${esc(stateName)} (${gstCode})` : '', '')}
        ${row('Tax on invoices', taxType ? esc(taxType) : '', '')}
        ${row('Billing address', esc(customer.billing).replace(/\n/g, '<br>'), customer.billing)}
      </div>

      ${(() => {
        const contacts = normalizeContacts(customer.contacts);
        const addresses = normalizeShipAddresses(customer.shippingAddresses);
        const contactItems = contacts.map(c => {
          const wa = whatsappNumber(c.phone);
          return `<div class="cd-list-item"><div><strong>${esc(c.name || 'Unnamed contact')}</strong>${c.role ? ` <span class="text-muted">· ${esc(c.role)}</span>` : ''}</div>
            <div class="cd-list-sub">${[c.phone ? esc(c.phone) : '', c.email ? esc(c.email) : ''].filter(Boolean).join(' · ') || '<span class="text-muted">No phone or email</span>'}</div>
            <div class="cd-list-actions">${wa ? `<a class="btn btn-sm btn-outline-success py-0" href="https://wa.me/${wa}" target="_blank" rel="noopener">WhatsApp</a>` : ''}${c.phone ? `<a class="btn btn-sm btn-outline-primary py-0" href="tel:${esc(c.phone.replace(/[^\d+]/g, ''))}">Call</a>` : ''}${c.email ? `<a class="btn btn-sm btn-outline-primary py-0" href="mailto:${esc(c.email)}">Email</a>` : ''}</div></div>`;
        }).join('');
        const addressItems = addresses.map((a, i) => `<div class="cd-list-item"><div><strong>${esc(a.label || `Address ${i + 1}`)}</strong></div>
            <div class="cd-list-sub">${esc(a.address).replace(/\n/g, '<br>')}</div>
            ${a.phone || a.email ? `<div class="cd-list-sub">${[a.phone ? esc(a.phone) : '', a.email ? esc(a.email) : ''].filter(Boolean).join(' · ')}</div>` : ''}</div>`).join('');
        return `<h3 class="item-detail-heading">Other contacts</h3>${contactItems || '<p class="text-muted small">No extra contacts. Add them with Edit.</p>'}
        <h3 class="item-detail-heading">Shipping addresses</h3>${addressItems || '<p class="text-muted small">No saved shipping addresses. Add them with Edit.</p>'}`;
      })()}

      <h3 class="item-detail-heading">Billing summary</h3>
      <div class="item-detail-grid">
        ${card('Total billed', saved.length ? rs(total) : '—', saved.length ? `${saved.length} invoice${saved.length === 1 ? '' : 's'}` : 'No saved invoices')}
        ${card('Average invoice', saved.length ? rs(total / saved.length) : '—')}
        ${card('Customer since', first ? esc(dt(first)) : '—', first ? agoText(daysBetween(first)) : '')}
        ${card('Last invoice', last ? esc(dt(last)) : '—', last ? agoText(daysBetween(last)) : '')}
        ${card('GST collected', saved.length ? rs(gstTotal) : '—')}
        ${card('Drafts', String(drafts), drafts ? 'Not counted in totals' : '')}
        ${card('Received', saved.length ? rs(received) : '—', saved.length ? `${Math.round(total ? received / total * 100 : 0)}% of billed` : '')}
        ${card('Money owed', saved.length ? `<span class="${owed > 0 ? 'text-danger' : 'text-success'}">${rs(owed)}</span>` : '—', saved.length ? `${overdue ? `${overdue} overdue · ` : ''}<button type="button" class="btn btn-link btn-sm p-0 align-baseline" data-customer-statement="${index}">View statement</button>` : '')}
      </div>

      <h3 class="item-detail-heading">Invoice history</h3>
      ${history.length
        ? `<table class="table table-sm item-detail-table"><thead><tr><th>Invoice</th><th>Date</th><th class="text-end">Amount</th><th>Status</th><th></th></tr></thead><tbody>${history.slice(0, 10).map(({ invoice, archiveIndex }) => `<tr>
            <td>${displayInvoiceNo(invoice)}</td><td>${invoice.invoiceDate ? esc(dt(invoice.invoiceDate)) : '—'}</td>
            <td class="text-end">${rs(invoice.total)}</td>
            <td><span class="badge ${invoice.status === 'draft' ? 'text-bg-warning' : invoice.status === 'quotation' ? 'text-bg-info' : invoice.status === 'creditnote' || invoice.status === 'debitnote' || invoice.status === 'cancelled' ? 'text-bg-secondary' : 'text-bg-success'}">${invoice.status === 'draft' ? 'Draft' : invoice.status === 'quotation' ? 'Quotation' : invoice.status === 'creditnote' ? 'Credit note' : invoice.status === 'debitnote' ? 'Debit note' : invoice.status === 'cancelled' ? 'Cancelled' : 'Saved'}</span></td>
            <td class="text-end"><button type="button" class="btn btn-sm btn-outline-primary py-0" data-customer-invoice-view="${archiveIndex}">View</button></td></tr>`).join('')}</tbody></table>
          ${history.length > 10 ? `<p class="text-muted small">Showing the latest 10 of ${history.length} invoices.</p>` : ''}`
        : '<p class="text-muted small">No invoices for this customer yet.</p>'}

      <h3 class="item-detail-heading">Top items bought</h3>
      ${topItems.length
        ? `<table class="table table-sm item-detail-table"><thead><tr><th>Item</th><th class="text-end">Qty</th><th class="text-end">Amount</th></tr></thead><tbody>${topItems.slice(0, 5).map(entry => `<tr>
            <td>${esc(entry.name)}</td><td class="text-end">${qtyText(entry.qty)} ${esc(entry.unit)}</td><td class="text-end">${rs(entry.amount)}</td></tr>`).join('')}</tbody></table>
          <p class="text-muted small">${topItems.length} different item${topItems.length === 1 ? '' : 's'} bought in total.</p>`
        : '<p class="text-muted small">No items billed to this customer yet.</p>'}`;
  }

  let customerDetailIndex = -1;
  let customerDetailTrigger = null;

  function openCustomerDetail(index) {
    const customer = importedCustomers[index];
    if (!customer) return;
    customerDetailTrigger = document.activeElement;
    customerDetailIndex = index;
    const active = customer.active !== false;
    $('#customerDetailTitle').innerHTML = `${esc(customer.name)} <span class="badge ${active ? 'text-bg-success' : 'text-bg-secondary'} align-middle ms-1">${active ? 'Active' : 'Inactive'}</span>`;
    $('#customerDetailIntro').textContent = customer.gstin ? `GSTIN ${customer.gstin}` : 'Customer details';
    $('#customerDetailBody').innerHTML = customerDetailHTML(index);
    $('#customerDetailBody').scrollTop = 0;
    const drawer = $('#customerDetailDrawer');
    drawer.inert = false;
    drawer.setAttribute('aria-hidden', 'false');
    drawer.classList.add('is-open');
    const backdrop = $('#customerDetailBackdrop');
    backdrop.hidden = false;
    requestAnimationFrame(() => backdrop.classList.add('is-open'));
  }

  function closeCustomerDetail() {
    const drawer = $('#customerDetailDrawer');
    if (customerDetailTrigger?.isConnected) customerDetailTrigger.focus();
    drawer.classList.remove('is-open');
    drawer.inert = true;
    drawer.setAttribute('aria-hidden', 'true');
    const backdrop = $('#customerDetailBackdrop');
    backdrop.classList.remove('is-open');
    backdrop.hidden = true;
    customerDetailTrigger = null;
    customerDetailIndex = -1;
  }

  // Start a new invoice with this customer already filled in.
  function startInvoiceForCustomer(index) {
    const customer = importedCustomers[index];
    if (!customer) return;
    closeCustomerDetail();
    showGeneratePage();
    const fill = freshInvoice => {
      if (freshInvoice) startNewInvoice();
      S.customer = structuredClone(customer);
      syncPlaceOfSupply();
      save();
      render();
    };
    if (currentInvoiceIsBlank()) {
      fill(false);
      return;
    }
    confirmDestructiveAction({
      title: 'Discard the current invoice?',
      message: `The invoice you are working on has not been saved. Discard it and start a new invoice for ${customer.name}, or cancel to keep working on it.`,
      confirmLabel: 'Discard',
      action: () => fill(true)
    });
  }

  function customerDirectoryResultsHTML() {
    const query = directorySearch.customer.trim().toLowerCase();
    const filtered = customerRows()
      .filter(customerMatchesFilter)
      .filter(({ customer }) => [customer.name, customer.billing, customer.phone, customer.email, customer.gstin]
        .some(value => String(value || '').toLowerCase().includes(query)));
    applyTableSort('customer', filtered, CUSTOMER_SORT_VALUES);
    const pagination = directoryPagination.customer;
    pagination.page = Math.min(pagination.page, Math.max(1, Math.ceil(filtered.length / pagination.pageSize)));
    const startIndex = (pagination.page - 1) * pagination.pageSize;
    const pageRows = filtered.slice(startIndex, startIndex + pagination.pageSize);
    const allPageSelected = pageRows.length > 0 && pageRows.every(row => selectedCustomers.has(row.index));
    const list = filtered.length
      ? pageRows.map(({ customer, index, total, count, last, enabled, noPhone, noGstin, owed, overdue }) => {
        return `<tr class="${enabled ? '' : 'item-inactive-row'} ${selectedCustomers.has(index) ? 'item-selected-row' : ''}">
          <th scope="row" class="item-select-cell directory-row-number"><div class="item-select-wrap"><input class="form-check-input" type="checkbox" data-customer-select="${index}" ${selectedCustomers.has(index) ? 'checked' : ''} aria-label="Select ${esc(customer.name)}"><span>${index + 1}</span></div></th>
          <td><button type="button" class="item-name-link" data-customer-detail="${index}" title="View customer details">${esc(customer.name)}</button>${normalizePriceList(customer.priceList) === 'wholesale' ? ' <span class="badge text-bg-info" title="Billed at wholesale rates">Wholesale</span>' : ''}</td>
          <td>${esc(customer.billing)}</td>
          <td class="cust-phone-cell">${noPhone ? '<span class="badge text-bg-warning" title="No phone number – cannot be reached on WhatsApp">Missing</span>' : esc(customer.phone)}</td>
          <td>${esc(customer.email)}</td>
          <td>${noGstin ? '<span class="badge text-bg-light border" title="No GSTIN – billed as an unregistered customer">Missing</span>' : esc(customer.gstin) + gstinBadgeHTML(customer.gstin)}</td>
          <td class="text-end">${count ? rs(total) : '—'}</td>
          <td class="text-end cust-owed-cell">${count ? `${owed > 0 ? `<b class="pay-due">${rs(owed)}</b>${overdue ? `<span class="due-tag is-overdue">${overdue} overdue</span>` : ''}` : '<span class="text-success fw-semibold">Nil</span>'}<button type="button" class="cust-statement-link" data-customer-statement="${index}" aria-label="Statement for ${esc(customer.name)}" title="All invoices and payments, with the running balance">Statement</button>` : '—'}</td>
          <td class="text-center">${count}</td>
          <td>${last ? esc(dt(last)) : '—'}</td>
          <td class="text-center"><div class="form-check form-switch item-status-switch"><input class="form-check-input" type="checkbox" role="switch" data-customer-toggle="${index}" ${enabled ? 'checked' : ''} aria-label="${enabled ? 'Active' : 'Inactive'}: ${esc(customer.name)}" title="${enabled ? 'Active – shown in the invoice customer list' : 'Inactive – hidden from the invoice customer list'}"></div></td>
          <td class="directory-row-actions">
            <button type="button" class="btn btn-sm btn-outline-primary" data-customer-edit="${index}" aria-label="Edit ${esc(customer.name)}">Edit</button>
            <button type="button" class="btn btn-sm btn-outline-danger" data-customer-remove="${index}" aria-label="Delete ${esc(customer.name)}">Delete</button>
          </td>
        </tr>`;
      }).join('')
      : `<tr><td colspan="12" class="customer-directory-empty">${query || customerFilter !== 'all' ? 'No customers match your search or filter.' : 'No customers added or imported yet.'}</td></tr>`;
    return `
      ${customerBulkBarHTML()}
      <div class="customer-directory-table-wrap">
        <table class="table table-sm table-striped table-hover table-bordered align-middle customer-directory-table customer-select-table">
          <thead class="table-light"><tr><th scope="col" class="item-select-cell"><div class="item-select-wrap"><input class="form-check-input" type="checkbox" data-customer-select-all="${pageRows.map(row => row.index).join(',')}" ${allPageSelected ? 'checked' : ''} ${pageRows.length ? '' : 'disabled'} aria-label="Select all customers on this page"><span>#</span></div></th>${sortHeader('customer', 'name', 'Name')}${sortHeader('customer', 'billing', 'Address')}${sortHeader('customer', 'phone', 'Phone', 'cust-phone-col')}${sortHeader('customer', 'email', 'Email')}${sortHeader('customer', 'gstin', 'GSTIN')}${sortHeader('customer', 'total', 'Total Billed', 'text-end')}${sortHeader('customer', 'owed', 'Money Owed', 'text-end cust-owed-col')}${sortHeader('customer', 'count', 'Invoices', 'text-center')}${sortHeader('customer', 'last', 'Last Invoice')}${sortHeader('customer', 'status', 'Active', 'text-center')}<th>Action</th></tr></thead>
          <tbody>${list}</tbody>
        </table>
      </div>
      ${directoryPaginationHTML('customer', filtered.length)}`;
  }

  function customerDuplicateKey(customer) {
    const gstin = String(customer.gstin || '').trim().toLowerCase();
    return gstin
      ? `gstin:${gstin}`
      : `details:${[customer.name, customer.phone, customer.billing].map(value => String(value || '').trim().toLowerCase()).join('|')}`;
  }

  function customerCsvContent(customers) {
    const escapeCsv = value => `"${csvSafeText(value).replace(/"/g, '""')}"`;
    return `\uFEFFname,address,phone,email,gstin,active,price_list,contacts,shipping_addresses\r\n${customers.map(customer => {
      const contacts = normalizeContacts(customer.contacts);
      const addresses = normalizeShipAddresses(customer.shippingAddresses);
      return [
      customer.name, customer.billing, customer.phone, customer.email, customer.gstin, customer.active === false ? 'no' : 'yes', normalizePriceList(customer.priceList),
      contacts.length ? JSON.stringify(contacts) : '', addresses.length ? JSON.stringify(addresses) : ''
    ].map(escapeCsv).join(',');
    }).join('\r\n')}\r\n`;
  }

  async function writeCustomerCsvFile(handle, customers) {
    const writable = await handle.createWritable();
    try {
      await writable.write(customerCsvContent(customers));
      await writable.close();
    } catch (error) {
      try {
        await writable.abort();
      } catch (abortError) {
        console.warn('Could not abort the failed CSV write.', abortError);
      }
      throw error;
    }
  }

  async function persistCustomerList(customers, requireFile = false) {
    if (requireFile && !customerCsvHandle) {
      throw new Error('Choose csv\\customers.csv before saving customer changes.');
    }
    const previousCustomers = importedCustomers;
    if (!saveImportedCustomers(customers)) {
      throw new Error('Could not save customer details in browser storage.');
    }
    importedCustomers = customers;
    try {
      if (customerCsvHandle) await writeCustomerCsvFile(customerCsvHandle, customers);
    } catch (error) {
      importedCustomers = previousCustomers;
      if (!saveImportedCustomers(previousCustomers)) {
        console.error('Could not restore the customer list after a CSV write failure.');
      }
      throw new Error(`Could not update customers.csv: ${error.message}`);
    }
    if (typeof auditList === 'function') auditList('Customer', previousCustomers, customers, c => `${String(c.name || '').toLowerCase()}|${String(c.gstin || '').toUpperCase()}`, c => c.name || '(no name)');   // Rule 56 edit log
  }

  async function connectCustomerCsv(providedHandle = null, navigate = true) {
    try {
      const handle = providedHandle || await pickConnectedCsvFile('customers');

      const file = await handle.getFile();
      const { customers: fileCustomers } = parseCustomerCsv(await file.text());
      const mergedCustomers = [...fileCustomers];   // the connected folder is the one source of truth: nothing from the browser is mixed in
      if (!saveImportedCustomers(mergedCustomers)) {
        throw new Error('Could not save customer details in browser storage.');
      }
      const previousCustomers = importedCustomers;
      const previousHandle = customerCsvHandle;
      customerCsvHandle = handle;
      importedCustomers = mergedCustomers;
      try {
        await writeCustomerCsvFile(handle, mergedCustomers);
      } catch (error) {
        customerCsvHandle = previousHandle;
        importedCustomers = previousCustomers;
        if (!saveImportedCustomers(previousCustomers)) {
          console.error('Could not restore the customer list after a CSV connection failure.');
        }
        throw error;
      }
      if (navigate) {
        render();
        openEditor('customerDirectory');
        const result = $('#customerImportStatus');
        result.classList.add('success');
        result.textContent = 'customers.csv is connected. Customer changes will update this file directly.';
      }
      return true;
    } catch (error) {
      if (error.name === 'AbortError') return false;
      console.error('Could not connect customers.csv.', error);
      if (navigate) showCsvHelp('customers', error.message || 'Could not connect customers.csv.');
      else throw error;
      return false;
    }
  }

  // The template uses the fields and order of the "Add a customer" drawer. Its example row is skipped when the file is imported.
  function customerCsvTemplate() {
    const rows = [
      ['Customer name', 'GSTIN', 'Phone', 'Email', 'Billing address', 'Shipping address', 'Price list', 'Active'],
      ['EXAMPLE - Sharma General Store (this row is not imported)', '07ABCPE1234F1ZD', '9876543210', 'sharma.store@example.com', '12 Gandhi Road, Karol Bagh, New Delhi 110005', 'Plot 5, Okhla Industrial Area, New Delhi 110020', 'Retail', 'yes']
    ];
    return `\uFEFF${rows.map(row => row.map(value => `"${String(value).replace(/"/g, '""')}"`).join(',')).join('\r\n')}\r\n`;
  }
  function downloadCustomerCsv(customers, filename = 'customers-template.csv') {
    const blob = new Blob([customers === null ? customerCsvTemplate() : customerCsvContent(customers)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function addCustomerFromForm(form, gstinConfirmed = false) {
    const formData = new FormData(form);
    const customer = {
      name: String(formData.get('name') || '').trim(),
      billing: String(formData.get('address') || '').trim(),
      phone: String(formData.get('phone') || '').trim(),
      email: String(formData.get('email') || '').trim(),
      gstin: String(formData.get('gstin') || '').trim().toUpperCase(),
      priceList: normalizePriceList(formData.get('priceList')),
      shippingAddresses: normalizeShipAddresses([{ label: 'Shipping address', address: formData.get('shippingAddress') }]),
      active: true,
      shipSame: true,
      shipping: '',
      shippingPhone: '',
      shippingEmail: ''
    };
    const status = $('#customerImportStatus');
    status.className = 'customer-import-status';
    status.textContent = '';
    if (!customerCsvHandle) {
      showCsvHelp('customers', 'Connect the CSV file before adding a customer. Your details will be saved to customers.csv.');
      return;
    }
    if (!customer.name || !customer.billing) {
      status.classList.add('error');
      status.textContent = 'Customer name and address are required.';
      return;
    }
    const contactProblem = formContactProblem(form, [['phone', 'phone', 'Phone'], ['email', 'email', 'Email']]);
    if (contactProblem) {
      status.classList.add('error');
      status.textContent = contactProblem;
      return;
    }
    const gstinCheck = validateGstin(customer.gstin);
    if (gstinCheck.status === 'error') {
      status.classList.add('error');
      status.textContent = `GSTIN: ${gstinCheck.message}`;
      return;
    }
    if (gstinCheck.status === 'warn' && !gstinConfirmed) {
      confirmDestructiveAction({
        title: 'This GSTIN may be mistyped',
        message: `${gstinCheck.message} Save “${customer.name}” anyway?`,
        confirmLabel: 'Save anyway',
        action: () => addCustomerFromForm(form, true)
      });
      return;
    }
    const duplicateKeys = new Set(customerOptions().map(customerDuplicateKey));
    if (duplicateKeys.has(customerDuplicateKey(customer))) {
      status.classList.add('error');
      status.textContent = 'This customer is already in the customer list.';
      return;
    }
    const updatedCustomers = [...importedCustomers, customer];
    try {
      await persistCustomerList(updatedCustomers, true);
      directoryPagination.customer.page = Math.ceil(updatedCustomers.length / directoryPagination.customer.pageSize);
    } catch (error) {
      console.error('Could not save the customer.', error);
      status.classList.add('error');
      status.textContent = error.message;
      return;
    }
    render();
    openEditor('customerDirectory');
    const result = $('#customerImportStatus');
    result.classList.add('success');
    result.textContent = 'Customer saved to customers.csv.';
  }

  async function importCustomerCsv(file) {
    const status = $('#customerImportStatus');
    if (!file) return;
    status.className = 'customer-import-status';
    status.textContent = '';
    try {
      if (!customerCsvHandle) {
        showCsvHelp('customers', 'Connect the CSV file before importing customer records.');
        return;
      }
      if (!/\.csv$/i.test(file.name)) throw new Error('Choose a CSV file.');
      const { customers, invalidRows, notes = {} } = parseCustomerCsv(await file.text());
      const seen = new Set(importedCustomers.map(customerDuplicateKey));
      const additions = customers.filter(customer => {
        const key = customerDuplicateKey(customer);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      if (!additions.length) {
        status.classList.add('error');
        status.textContent = `No new customers to add. ${invalidRows ? `${invalidRows} invalid row(s) skipped.` : 'All valid rows were already imported.'}`;
        return;
      }
      const updatedCustomers = [...importedCustomers, ...additions];
      await persistCustomerList(updatedCustomers, true);
      directoryPagination.customer.page = Math.ceil(updatedCustomers.length / directoryPagination.customer.pageSize);
      render();
      openEditor('customerDirectory');
      const result = $(`#edBody #customerImportStatus`);
      result.classList.add('success');
      const badGstin = additions.filter(customer => ['error', 'warn'].includes(validateGstin(customer.gstin).status)).length;
      result.textContent = `${additions.length} customer(s) imported and saved to customers.csv. ${customers.length - additions.length} duplicate(s) skipped.${invalidRows ? ` ${invalidRows} invalid row(s) skipped${notes.noAddress ? ` (${notes.noAddress} without a billing address)` : ''}.` : ''}${notes.examples ? ` ${notes.examples} example row left out.` : ''}${badGstin ? ` ${badGstin} GSTIN(s) need checking – look for the “May be wrong” or “Invalid” tag in the table.` : ''}${notes.phone ? ` ${notes.phone} phone number(s) look wrong.` : ''}${notes.email ? ` ${notes.email} email address(es) look wrong.` : ''}${notes.phone || notes.email ? ' Open those customers with Edit to correct them.' : ''}`;
      if (badGstin || notes.phone || notes.email) result.classList.replace('success', 'warning');
    } catch (error) {
      console.error('Could not import customer CSV.', error);
      status.classList.add('error');
      status.textContent = error.message || 'Could not read the CSV file.';
    }
  }

  async function removeCustomer(index) {
    if (!customerCsvHandle) {
      showCsvHelp('customers', 'Connect the customer CSV before removing a customer.');
      return;
    }
    const status = $('#customerImportStatus');
    const updatedCustomers = importedCustomers.filter((_, customerIndex) => customerIndex !== index);
    const removedCustomer = importedCustomers[index];
    try {
      await persistCustomerList(updatedCustomers, true);
      const entry = removedCustomer ? addToTrash('customer', removedCustomer.name || 'Customer', removedCustomer, index) : null;
      selectedCustomers.clear();
      directoryPagination.customer.page = Math.min(
        directoryPagination.customer.page,
        Math.max(1, Math.ceil(updatedCustomers.length / directoryPagination.customer.pageSize))
      );
      render();
      openEditor('customerDirectory');
      if (entry) offerUndo(entry, `${entry.label} was deleted.`);
    } catch (error) {
      console.error('Could not remove customer.', error);
      status.className = 'customer-import-status error';
      status.textContent = error.message;
    }
  }

  async function saveCustomerEdit(index, gstinConfirmed = false) {
    const form = $('#directoryDrawerForm');
    if (!customerCsvHandle) {
      showCsvHelp('customers', 'Connect the customer CSV before saving customer edits.');
      return;
    }
    const status = $('#customerImportStatus');
    const field = key => String(new FormData(form).get(key) || '').trim();
    const customer = {
      ...importedCustomers[index],
      name: field('name'),
      billing: field('billing'),
      phone: field('phone'),
      email: field('email'),
      gstin: field('gstin').toUpperCase(),
      priceList: normalizePriceList(field('priceList'))
    };
    const extras = customerExtrasForm(form);
    customer.contacts = extras.contacts;
    customer.shippingAddresses = extras.shippingAddresses;
    if (extras.incompleteShip) {
      $('#directoryDrawerError').textContent = 'Each shipping address row needs the full address. Fill it in or remove the row.';
      $('#directoryDrawerError').hidden = false;
      return;
    }
    if (!customer.name || !customer.billing) {
      $('#directoryDrawerError').textContent = 'Customer name and address are required.';
      $('#directoryDrawerError').hidden = false;
      return;
    }
    const contactProblem = formContactProblem(form, [
      ['phone', 'phone', 'Phone'], ['email', 'email', 'Email'],
      ['contactPhone', 'phone', 'Other contact phone'], ['contactEmail', 'email', 'Other contact email'],
      ['shipPhone', 'phone', 'Shipping address phone'], ['shipEmail', 'email', 'Shipping address email']
    ]);
    if (contactProblem) {
      $('#directoryDrawerError').textContent = contactProblem;
      $('#directoryDrawerError').hidden = false;
      return;
    }
    const gstinCheck = validateGstin(customer.gstin);
    if (gstinCheck.status === 'error') {
      $('#directoryDrawerError').textContent = `GSTIN: ${gstinCheck.message}`;
      $('#directoryDrawerError').hidden = false;
      return;
    }
    if (gstinCheck.status === 'warn' && !gstinConfirmed) {
      confirmDestructiveAction({
        title: 'This GSTIN may be mistyped',
        message: `${gstinCheck.message} Save the changes anyway?`,
        confirmLabel: 'Save anyway',
        action: () => saveCustomerEdit(index, true)
      });
      return;
    }
    const key = customerDuplicateKey(customer);
    if (customerOptions().some((existing, existingIndex) =>
      !(existingIndex === DEMO_CUSTOMERS.length + index) && customerDuplicateKey(existing) === key)) {
      $('#directoryDrawerError').textContent = 'Another customer already has the same GSTIN or customer details.';
      $('#directoryDrawerError').hidden = false;
      return;
    }
    const updatedCustomers = importedCustomers.map((existing, customerIndex) => customerIndex === index ? customer : existing);
    try {
      await persistCustomerList(updatedCustomers, true);
      directoryPagination.customer.page = Math.min(
        directoryPagination.customer.page,
        Math.max(1, Math.ceil(updatedCustomers.length / directoryPagination.customer.pageSize))
      );
      closeDirectoryDrawer();
      render();
      openEditor('customerDirectory');
      $('#customerImportStatus').className = 'customer-import-status success';
      $('#customerImportStatus').textContent = 'Customer details updated in customers.csv.';
    } catch (error) {
      console.error('Could not update customer details.', error);
      $('#directoryDrawerError').textContent = error.message;
      $('#directoryDrawerError').hidden = false;
      status.className = 'customer-import-status error';
      status.textContent = error.message;
    }
  }

  function loadCatalogItems() {
    try {
      const saved = localStorage.getItem(ITEM_KEY);
      if (!saved) return [];
      const items = JSON.parse(saved);
      if (!Array.isArray(items)) throw new Error('Saved item list is not an array.');
      return items.filter(item => item && typeof item.name === 'string' && item.name.trim()
        && String(item.hsn || '').trim() && Number.isFinite(Number(item.rate)) && Number(item.rate) >= 0)
        .map(normalizeItem);
    } catch (error) {
      console.warn('Could not load saved catalog items.', error);
      return [];
    }
  }

  function saveCatalogItems(items) {
    try {
      localStorage.setItem(ITEM_KEY, JSON.stringify(items));
      return true;
    } catch (error) {
      console.error('Could not save catalog items.', error);
      return false;
    }
  }

  // Re-applies the current price list to every row picked from the item list (custom rows keep their typed rate).
  function repriceInvoiceRows() {
    const options = itemOptions();
    S.items.forEach(row => {
      if (row.custom || !row.name) return;
      const key = String(row.name).trim().toLowerCase();
      const match = options.find(option => String(option.name).trim().toLowerCase() === key && String(option.hsn) === String(row.hsn))
        || options.find(option => String(option.name).trim().toLowerCase() === key);
      if (match) row.rate = itemRateFor(match, S.customer?.priceList);
    });
  }

  function itemOptions() {
    return [...DEMO_ITEMS, ...catalogItems];
  }

  // Other ways people write the units (pcs, kgs, ltr ...).
  const UNIT_ALIASES = {
    Nos: ['no', 'nos', 'no.', 'number', 'numbers', 'pc', 'pcs', 'piece', 'pieces', 'unit', 'units', 'qty'],
    Kg: ['kg', 'kgs', 'kilo', 'kilos', 'kilogram', 'kilograms'],
    Gm: ['g', 'gm', 'gms', 'gram', 'grams', 'gr'],
    Litre: ['l', 'lt', 'ltr', 'ltrs', 'litre', 'litres', 'liter', 'liters'],
    Metre: ['m', 'mtr', 'mtrs', 'metre', 'metres', 'meter', 'meters'],
    'Sq. metre': ['sq. metre', 'sq metre', 'sqm', 'sq.m', 'sq m', 'square metre', 'square meter', 'sq. meter', 'sq meter'],
    Box: ['box', 'boxes', 'bx'],
    Packet: ['packet', 'packets', 'pkt', 'pkts', 'pack', 'packs'],
    Set: ['set', 'sets'],
    Pair: ['pair', 'pairs', 'pr'],
    Dozen: ['dozen', 'dozens', 'dz', 'doz'],
    Quintal: ['quintal', 'quintals', 'qtl', 'qntl'],
    Tonne: ['tonne', 'tonnes', 'ton', 'tons', 'mt'],
    Bag: ['bag', 'bags', 'bori', 'sack', 'sacks'],
    Crate: ['crate', 'crates', 'peti', 'tokri'],
    Bunch: ['bunch', 'bunches', 'gaddi', 'bundle', 'bundles']
  };
  const unitFromText = value => {
    const text = String(value ?? '').trim().toLowerCase();
    if (!text) return '';
    return QUANTITY_UNITS.find(unit => unit.toLowerCase() === text) || Object.keys(UNIT_ALIASES).find(unit => UNIT_ALIASES[unit].includes(text)) || null;
  };
  function normalizeItemUnit(value) {
    return unitFromText(value) || 'Nos';
  }

  function normalizeItemGst(value) {
    const text = String(value ?? '').trim().replace('%', '');
    const rate = text === '' ? NaN : Number(text);
    return KNOWN_GST_RATES.includes(rate) ? rate : 18;
  }

  function itemGstSelectHTML(selected = 18) {
    return `<select class="form-select" name="gst">${gstOptionsFor(selected).map(rate =>
      `<option value="${rate}" ${rate === selected ? 'selected' : ''}>${gstLabel(rate)}</option>`).join('')}</select>`;
  }

  function itemUnitSelectHTML(selected = 'Nos') {
    return `<select class="form-select" name="unit">${QUANTITY_UNITS.map(unit =>
      `<option value="${esc(unit)}" ${unit === selected ? 'selected' : ''}>${esc(unit)}</option>`).join('')}</select>`;
  }

  // Price lists: Retail = the item's rate; Wholesale = its optional wholesale rate (falls back to retail when not set).
  const PRICE_LISTS = [['retail', 'Retail price'], ['wholesale', 'Wholesale price']];
  const normalizePriceList = value => (String(value ?? '').trim().toLowerCase() === 'wholesale' ? 'wholesale' : 'retail');
  const itemRateFor = (item, list) => (normalizePriceList(list) === 'wholesale' && +item.wholesaleRate > 0 ? +item.wholesaleRate : +item.rate);
  const priceListSelectHTML = (selected = 'retail', attrs = 'name="priceList"') =>
    `<select class="form-select" ${attrs}>${PRICE_LISTS.map(([value, label]) => `<option value="${value}" ${value === normalizePriceList(selected) ? 'selected' : ''}>${label}</option>`).join('')}</select>`;

  // Stock: null = not tracked (blank); a number = quantity on hand (may go negative if oversold).
  function parseStockValue(value) {
    const text = String(value ?? '').trim().replace(/,/g, '');
    if (text === '') return null;
    const n = Number(text);
    return Number.isFinite(n) ? round2(n) : null;
  }
  const itemTracksStock = item => item.stock !== null && item.stock !== undefined;
  // Alert levels: under 10 = warning, under 5 = danger (0 or less = out of stock).
  const STOCK_WARNING_BELOW = 10, STOCK_DANGER_BELOW = 5;
  const itemStockState = item => {
    if (!itemTracksStock(item)) return 'none';
    if (item.stock <= 0) return 'out';
    if (item.stock < STOCK_DANGER_BELOW) return 'danger';
    return item.stock < STOCK_WARNING_BELOW ? 'warning' : 'ok';
  };

  // Quantity of each item sold on saved invoices (quotations and drafts do not use stock).
  function stockUsageMap(records) {
    const usage = new Map();
    records.forEach(invoice => {
      // returned goods on a credit note ("put back in stock") count as sold back
      const back = invoice.status === 'creditnote' && invoice.snapshot?.creditNote?.restock && !invoice.snapshot?.cancelled;
      if (invoice.status !== 'saved' && !back) return;
      (invoice.snapshot?.items || []).forEach(line => {
        const key = String(line.name || '').trim().toLowerCase();
        const qty = (+line.qty || 0) * (back ? -1 : 1);
        if (key && qty) usage.set(key, (usage.get(key) || 0) + qty);
      });
    });
    return usage;
  }

  // Called after invoices are saved/changed/deleted: stock moves by the difference in quantities sold.
  async function syncStockWithInvoices(before, after) {
    const oldUsage = stockUsageMap(before), newUsage = stockUsageMap(after);
    const keys = new Set([...oldUsage.keys(), ...newUsage.keys()]);
    let changed = false;
    const updated = catalogItems.map(item => {
      const key = String(item.name || '').trim().toLowerCase();
      const delta = (newUsage.get(key) || 0) - (oldUsage.get(key) || 0);
      if (!keys.has(key) || !delta || !itemTracksStock(item)) return item;
      changed = true;
      return { ...item, stock: round2(item.stock - delta) };
    });
    if (!changed) return;
    try {
      await persistCatalogItems(updated);
      const touched = item => { const k = String(item.name || '').trim().toLowerCase(); return (newUsage.get(k) || 0) > (oldUsage.get(k) || 0); };   // warn only when stock went down (not for goods returned)
      const list = items => `${items.slice(0, 3).map(item => `${item.name} (${qtyText(item.stock)} left)`).join(', ')}${items.length > 3 ? ` and ${items.length - 3} more` : ''}`;
      const changedItems = updated.filter(touched);
      const danger = changedItems.filter(item => ['out', 'danger'].includes(itemStockState(item)));
      const warning = changedItems.filter(item => itemStockState(item) === 'warning');
      if (warning.length) showToast(`Low stock: ${list(warning)}.`, { type: 'warning' });
      if (danger.length) showToast(`Very low stock: ${list(danger)}. Restock soon.`, { type: 'danger', duration: 10000 });
    } catch (error) {
      console.error('Could not update stock after saving the invoice.', error);
      showInvoiceToast('Invoice saved, but item stock could not be updated.');
    }
  }

  // Item model: name, hsn, rate, unit, gst + cost (purchase price), stock, active flag, price history.
  function normalizeItem(raw) {
    const cost = Number(raw.cost);
    const history = Array.isArray(raw.history)
      ? raw.history.filter(entry => entry && Number.isFinite(Number(entry.rate))).map(entry => ({ date: String(entry.date || ''), rate: Number(entry.rate) }))
      : [];
    return {
      name: String(raw.name).trim(),
      hsn: String(raw.hsn ?? '').trim(),
      rate: Number(raw.rate),
      unit: normalizeItemUnit(raw.unit),
      gst: normalizeItemGst(raw.gst),
      fee: itemFeeOf(raw.fee),   // your own tax or fee in %, used when the seller's tax type is "own"
      cost: Number.isFinite(cost) && cost > 0 ? cost : 0,
      stock: parseStockValue(raw.stock),
      wholesaleRate: Number(raw.wholesaleRate) > 0 ? Number(raw.wholesaleRate) : 0,
      active: !(raw.active === false || /^(false|no|0|inactive)$/i.test(String(raw.active ?? '').trim())),
      history
    };
  }

  const hsnIsValid = hsn => hsnFormatOk(hsn);
  const itemMargin = item => (item.cost > 0 && item.rate > 0 ? (item.rate - item.cost) / item.rate * 100 : null);

  // Blocking problems (returns a message) – used by the add form and the edit drawer.
  function itemValidationError(item, rateText = String(item.rate)) {
    const gstMode = businessTaxMode() === 'gst';   // HSN/SAC is only needed on GST invoices
    if (!item.name || (gstMode && !item.hsn) || !rateText || !Number.isFinite(item.rate) || item.rate < 0) return gstMode ? 'Enter an item name, HSN/SAC, and a retail price of 0 or more.' : 'Enter an item name and a retail price of 0 or more.';
    if (item.hsn && !hsnIsValid(item.hsn)) return hsnBigTurnover() ? 'Your yearly turnover is above ₹5 crore, so enter a 6-digit HSN/SAC code (numbers only, 6 or 8 digits).' : 'HSN/SAC must be numbers only, with 4, 6 or 8 digits.';
    if (!Number.isFinite(item.cost) || item.cost < 0) return 'Purchase price cannot be negative.';
    if (itemTracksStock(item) && item.stock < 0) return 'Stock cannot be negative. Enter 0 or more, or leave it blank to not track stock.';
    return '';
  }

  // Non-blocking hints shown after saving.
  function itemWarnings(item) {
    const warnings = [];
    const gstMode = businessTaxMode() === 'gst';
    if (gstMode && item.gst === 0) warnings.push('0% GST applies only to exempt or nil-rated items. Check that this is correct.');
    if (gstMode && isLegacyGst(item.gst)) warnings.push(`${item.gst}% was removed in the 22 Sep 2025 GST reform (rates are now 0%, 5%, 18% and 40%). Check the current rate for this item.`);
    if (gstMode && item.gst === 40) warnings.push('40% applies only to select luxury and sin goods (for example tobacco, pan masala, aerated drinks, high-end cars). Check that this is correct.');
    if (item.cost > 0 && item.cost > item.rate) warnings.push('The purchase price is higher than the selling rate (negative margin).');
    if (item.wholesaleRate > 0 && item.wholesaleRate > item.rate) warnings.push('The wholesale rate is higher than the retail rate.');
    if (item.wholesaleRate > 0 && item.cost > 0 && item.cost > item.wholesaleRate) warnings.push('The purchase price is higher than the wholesale rate (negative margin on wholesale sales).');
    return warnings;
  }

  const itemNameKey = name => String(name || '').toLowerCase().replace(/[^a-z0-9]/g, '');

  function editDistance(a, b) {
    const row = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      let previous = row[0];
      row[0] = i;
      for (let j = 1; j <= b.length; j++) {
        const temp = row[j];
        row[j] = Math.min(row[j] + 1, row[j - 1] + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1));
        previous = temp;
      }
    }
    return row[b.length];
  }

  // Catalog items whose name is the same as, or very close to, this item's name.
  function similarItems(item, ignoreIndex = -1) {
    const key = itemNameKey(item.name);
    if (!key) return [];
    const allowed = key.length >= 7 ? 2 : key.length >= 4 ? 1 : 0;
    return catalogItems.filter((other, index) => {
      if (index === ignoreIndex) return false;
      const otherKey = itemNameKey(other.name);
      if (!otherKey) return false;
      if (otherKey === key) return true;
      return allowed > 0 && Math.abs(otherKey.length - key.length) <= allowed && editDistance(otherKey, key) <= allowed;
    });
  }

  // After a duplicate warning the user submits the same item again to confirm it.
  let duplicateAcknowledged = '';
  function duplicateWarningFor(item, ignoreIndex = -1) {
    const key = `${itemNameKey(item.name)}|${item.hsn}`;
    if (duplicateAcknowledged === key) return '';
    const similar = similarItems(item, ignoreIndex);
    if (!similar.length) return '';
    duplicateAcknowledged = key;
    return `Similar item${similar.length > 1 ? 's' : ''} already in the list: ${similar.slice(0, 3).map(other => `${other.name} (HSN ${other.hsn})`).join(', ')}. Press the button again to save anyway.`;
  }

  function itemDuplicateKey(item) {
    return `${String(item.name || '').trim().toLowerCase()}|${String(item.hsn || '').trim().toLowerCase()}`;
  }

  function parseItemCsv(text) {
    const rows = parseCsv(text);
    if (!rows.length) throw new Error('The CSV file is empty.');
    const normalizeHeader = value => value.replace(/^\uFEFF/, '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const headers = rows[0].map(normalizeHeader);
    const findColumn = (...names) => headers.findIndex(header => names.includes(header));
    const columns = {
      name: findColumn('name', 'item', 'itemname', 'product', 'productname', 'service'),
      hsn: findColumn('hsn', 'sac', 'hsnsac', 'hsnsaccode'),
      rate: findColumn('rate', 'price', 'unitrate', 'unitprice', 'retailprice', 'retailrate', 'retail', 'sellingprice', 'saleprice'),
      unit: findColumn('unit', 'uom', 'unitofmeasure'),
      gst: findColumn('gst', 'gstrate', 'gstpercent', 'gstpercentage', 'tax', 'taxrate'),
      cost: findColumn('cost', 'costprice', 'purchaseprice', 'purchase'),
      active: findColumn('active', 'status'),
      wholesale: findColumn('wholesalerate', 'wholesaleprice', 'wholesale'),
      stock: findColumn('stock', 'stockonhand', 'quantityonhand', 'openingstock', 'stockqty', 'qtyinstock'),
      fee: findColumn('fee', 'feepercent', 'taxpercent', 'owntax', 'mandifee'),
      history: findColumn('pricehistory', 'history')
    };
    if (columns.name < 0) throw new Error('A "name" column is required.');
    if (columns.hsn < 0 && businessTaxMode() === 'gst') throw new Error('An "hsn/sac" column is required.');
    if (columns.rate < 0) throw new Error('A "Retail price" column is required.');
    const notes = { examples: 0, unit: 0, gst: 0 };
    if (rows.length < 2) return { items: [], invalidRows: 0, notes };

    let invalidRows = 0;
    const items = rows.slice(1).flatMap(values => {
      if (values.length > headers.length) {
        invalidRows++;
        return [];
      }
      const name = String(values[columns.name] || '').trim();
      if (/^example\b/i.test(name)) { notes.examples++; return []; }   // the sample rows in the downloaded template
      if (!values.some(v => String(v).trim())) return [];
      if (columns.unit >= 0 && unitFromText(values[columns.unit]) === null) notes.unit++;
      if (columns.gst >= 0 && String(values[columns.gst] ?? '').trim() !== '' && !KNOWN_GST_RATES.includes(Number(String(values[columns.gst]).trim().replace('%', '')))) notes.gst++;
      const hsn = String(values[columns.hsn] || '').trim();
      const rawRate = String(values[columns.rate] || '').trim().replace(/,/g, '');
      const rate = Number(rawRate);
      if (!name || (!hsn && businessTaxMode() === 'gst') || !rawRate || !Number.isFinite(rate) || rate < 0) {
        invalidRows++;
        return [];
      }
      const unit = normalizeItemUnit(columns.unit < 0 ? '' : values[columns.unit]);
      const gst = normalizeItemGst(columns.gst < 0 ? '' : values[columns.gst]);
      let history = [];
      if (columns.history >= 0 && String(values[columns.history] || '').trim()) {
        try { history = JSON.parse(values[columns.history]); } catch { history = []; }
      }
      return [normalizeItem({
        name, hsn, rate, unit, gst, history,
        fee: columns.fee < 0 ? 0 : values[columns.fee],
        cost: columns.cost < 0 ? 0 : String(values[columns.cost] || '').replace(/,/g, ''),
        stock: columns.stock < 0 ? '' : values[columns.stock],
        wholesaleRate: columns.wholesale < 0 ? 0 : String(values[columns.wholesale] || '').replace(/,/g, ''),
        active: columns.active < 0 ? true : values[columns.active]
      })];
    });
    if (!items.length && invalidRows) throw new Error('No valid item rows were found. Each row needs an item name, HSN/SAC and a retail price.');
    if (!items.length && notes.examples) throw new Error('The file only has the example row. Add your items below it (or replace it), then import again.');
    return { items, invalidRows, notes };
  }

  function itemCsvContent(items) {
    const escapeCsv = value => `"${csvSafeText(value).replace(/"/g, '""')}"`;
    return `\uFEFFname,hsn/sac,rate,unit,gst,cost,active,price_history,stock,wholesale_rate,fee\r\n${items.map(item => [item.name, item.hsn, item.rate, normalizeItemUnit(item.unit), normalizeItemGst(item.gst),
      item.cost > 0 ? item.cost : '', item.active === false ? 'no' : 'yes', item.history?.length ? JSON.stringify(item.history) : '',
      itemTracksStock(item) ? item.stock : '', item.wholesaleRate > 0 ? item.wholesaleRate : '', item.fee > 0 ? item.fee : '']
      .map(escapeCsv).join(',')).join('\r\n')}${items.length ? '\r\n' : ''}`;
  }

  async function writeItemCsvFile(handle, items) {
    const writable = await handle.createWritable();
    try {
      await writable.write(itemCsvContent(items));
      await writable.close();
    } catch (error) {
      try {
        await writable.abort();
      } catch (abortError) {
        console.warn('Could not abort the failed item CSV write.', abortError);
      }
      throw error;
    }
  }

  async function persistCatalogItems(items, requireFile = false) {
    if (requireFile && !itemCsvHandle) throw new Error('Choose csv\\items.csv before saving item changes.');
    const previousItems = catalogItems;
    if (!saveCatalogItems(items)) throw new Error('Could not save item details in browser storage.');
    catalogItems = items;
    try {
      if (itemCsvHandle) await writeItemCsvFile(itemCsvHandle, items);
    } catch (error) {
      catalogItems = previousItems;
      if (!saveCatalogItems(previousItems)) console.error('Could not restore the item catalog after a CSV write failure.');
      throw new Error(`Could not update items.csv: ${error.message}`);
    }
    if (typeof auditList === 'function') auditList('Item', previousItems, items, i => String(i.name || '').toLowerCase(), i => i.name || '(no name)');   // Rule 56 edit log
  }

  function itemDirectoryHTML() {
    const taxMode = businessTaxMode(), tf = itemFormTaxFields();
    return `
      <div class="kpi-grid" id="itemKpis">${itemKpisHTML()}</div>
      <div class="customer-import-controls">
        <div class="customer-import-heading">
          <div><strong>Import items from another CSV</strong><div class="form-text">Easiest: download the template. It has the same columns as the item list and one example row (it is not imported). ${taxMode === 'gst' ? 'Required: Item name, HSN/SAC, Retail price. Optional: Purchase price, Wholesale price, Stock (blank = not tracked), Unit (defaults to Nos), GST % (0, 5, 18 or 40; defaults to 18), Active (yes/no). Items already in the list are skipped.' : 'Required: Item name, Retail price. Optional: HSN/SAC, Fee % (your own tax or fee), Purchase price, Wholesale price, Stock (blank = not tracked), Unit (defaults to Nos), Active (yes/no). Items already in the list are skipped.'}</div></div>
          <button class="btn btn-sm btn-outline-secondary" type="button" data-item-template>Download CSV template</button>
        </div>
        <label class="upload-drop" for="itemCsvFile"><input type="file" class="upload-input" id="itemCsvFile" accept=".csv,text/csv" title="Choose an item CSV file to import">${UPLOAD_ICON}<strong>Choose a CSV file</strong><span>or drop it here</span></label>
      </div>
      <div class="customer-import-status" id="itemImportStatus" role="status" aria-live="polite"></div>
      <div class="customer-drawer-backdrop no-print" id="itemAddDrawerBackdrop" data-add-drawer-close hidden></div>
      <aside class="customer-drawer profile-drawer add-drawer no-print" id="itemAddDrawer" role="dialog" aria-modal="true" aria-labelledby="itemAddDrawerTitle" aria-hidden="true" inert>
        <form id="itemAddForm" class="customer-drawer-form add-drawer-form">
          <header class="customer-drawer-header">
            <div><h2 id="itemAddDrawerTitle">Add an item</h2><p>Saved to your item list, ready to pick on any invoice.</p></div>
            <button type="button" class="btn-close" data-add-drawer-close aria-label="Close"></button>
          </header>
          <div class="customer-drawer-body">
            <div class="profile-drawer-grid">
              <label class="customer-drawer-field" data-field="name">Item name<input class="form-control" name="name" required maxlength="200" placeholder="Enter product or service name"></label>
              ${tf.hsn ? `<label class="customer-drawer-field" data-field="hsn">HSN/SAC<input class="form-control" name="hsn" ${taxMode === 'gst' ? 'required' : ''} maxlength="50" placeholder="Enter HSN/SAC code">${hsnHintHTML('')}</label>` : ''}
              <label class="customer-drawer-field" data-field="cost">Purchase price<input class="form-control" name="cost" type="number" min="0" step="any" placeholder="Optional – what you pay for it"></label>
              <label class="customer-drawer-field" data-field="rate">Retail price<input class="form-control" name="rate" type="number" min="0" step="any" required placeholder="Price per unit for retail customers"></label>
              <label class="customer-drawer-field" data-field="wholesaleRate">Wholesale price<input class="form-control" name="wholesaleRate" type="number" min="0" step="any" placeholder="Optional" title="Used for customers on the Wholesale price list"></label>
              <label class="customer-drawer-field" data-field="stock">Opening stock<input class="form-control" name="stock" type="number" step="any" placeholder="Optional – blank means not tracked" title="Leave blank to not track stock for this item"></label>
              <label class="customer-drawer-field" data-field="unit">Unit${itemUnitSelectHTML('Nos')}</label>
              ${tf.gst ? `<label class="customer-drawer-field" data-field="gst">GST %${itemGstSelectHTML(18)}</label>` : ''}${tf.fee ? `<label class="customer-drawer-field" data-field="fee">${esc(tf.feeName)} %<input class="form-control" name="fee" type="number" min="0" max="100" step="any" placeholder="For example 1 or 1.05"></label>` : ''}
            </div>
          </div>
          <footer class="customer-drawer-footer">
            <button type="button" class="btn btn-outline-secondary" data-add-drawer-close>Cancel</button>
            <button type="submit" class="btn btn-primary">Add Item</button>
          </footer>
        </form>
      </aside>
      <div class="customer-directory-heading"><strong>Item list</strong>
        <div class="customer-directory-tools">
          <select class="form-select form-select-sm customer-filter-select" id="itemFilterSelect" data-item-filter-select aria-label="Filter items">
            ${ITEM_FILTERS.filter(([value]) => taxMode === 'gst' || value !== 'oldgst').map(([value, label]) => `<option value="${value}" ${itemFilter === value ? 'selected' : ''}>${taxMode !== 'gst' && value === 'missing' ? 'Missing rate' : label}</option>`).join('')}
          </select>
          <div class="directory-search-control">
            <input class="form-control form-control-sm directory-search" type="search" data-directory-search="item" value="${esc(directorySearch.item)}" placeholder="Search items…" aria-label="Search items">
            <svg class="directory-search-icon" viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.5"></circle><path d="m10.5 10.5 3 3"></path></svg>
          </div>
          <button type="button" class="btn btn-primary btn-sm add-drawer-open" data-add-drawer-open="itemAddDrawer">+ Add item</button>
        </div>
      </div>
      <div id="itemDirectoryResults">${itemDirectoryResultsHTML()}</div>`;
  }

  /* ---------- item directory: KPI cards, sales stats, bulk actions, detail drawer ---------- */
  const ITEM_FILTERS = [
    ['all', 'All items'], ['active', 'Active only'], ['inactive', 'Inactive only'], ['sold', 'Sold'],
    ['unsold', 'Not sold (90 days)'], ['lowstock', 'Low stock (under 10)'], ['missing', 'Missing / invalid HSN or rate'], ['duplicate', 'Possible duplicates'], ['oldgst', 'Old GST rate (12% / 28%)']
  ];
  const ITEM_RECENT_DAYS = 90;
  const qtyText = n => String(round2(n));
  const percentText = n => `${n >= 0 ? '' : '−'}${Math.abs(n).toFixed(1)}%`;
  const marginLineHTML = margin => (margin === null || !Number.isFinite(margin) ? ''
    : `<div class="item-sub"><span class="item-sub-label">Margin</span> <span class="${margin >= 0 ? 'text-success' : 'text-danger'} item-sub-margin">${percentText(margin)}</span></div>`);

  // Amount billed for one invoice line (GST included, discount subtracted).
  function invoiceLineAmount(line, priceIncludesGst) {
    const g = +line.gst || 0, q = +line.qty || 0, r = +line.rate || 0, d = +line.disc || 0, base = r * q - d;
    return priceIncludesGst ? base : base + base * g / 100;
  }

  // Sales per item name, taken from the line items of saved invoices.
  function itemStatsMap() {
    const stats = new Map();
    archivedInvoices.forEach(invoice => {
      if (invoice.status !== 'saved') return;
      const snap = invoice.snapshot || {};
      const incl = snap.priceMode === 'incl';
      const date = String(invoice.invoiceDate || '');
      (snap.items || []).forEach(line => {
        const key = String(line.name || '').trim().toLowerCase();
        if (!key) return;
        const entry = stats.get(key) || { qty: 0, revenue: 0, last: '' };
        entry.qty += +line.qty || 0;
        entry.revenue += invoiceLineAmount(line, incl) * snapshotNetFactor(snap);
        if (date && date > entry.last) entry.last = date;
        stats.set(key, entry);
      });
    });
    return stats;
  }

  // Every saved-invoice line for one item (newest first) – used by the detail drawer.
  function itemSalesLines(item) {
    const key = String(item.name || '').trim().toLowerCase();
    const lines = [];
    archivedInvoices.forEach(invoice => {
      if (invoice.status !== 'saved') return;
      const snap = invoice.snapshot || {};
      (snap.items || []).forEach(line => {
        if (String(line.name || '').trim().toLowerCase() !== key) return;
        lines.push({ invoice, qty: +line.qty || 0, amount: invoiceLineAmount(line, snap.priceMode === 'incl') * snapshotNetFactor(snap), date: String(invoice.invoiceDate || '') });
      });
    });
    return lines.sort((a, b) => b.date.localeCompare(a.date));
  }

  function itemRows() {
    const stats = itemStatsMap();
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - ITEM_RECENT_DAYS);
    const cutoffIso = isoDate(cutoff);
    const nameCounts = new Map();
    catalogItems.forEach(item => {
      const key = itemNameKey(item.name);
      nameCounts.set(key, (nameCounts.get(key) || 0) + 1);
    });
    return catalogItems.map((item, index) => {
      const s = stats.get(String(item.name || '').trim().toLowerCase()) || { qty: 0, revenue: 0, last: '' };
      const invalidHsn = businessTaxMode() === 'gst' && !hsnIsValid(item.hsn);
      return {
        item, index, ...s,
        sold: Boolean(s.last),
        recent: Boolean(s.last) && s.last >= cutoffIso,
        margin: itemMargin(item),
        active: item.active !== false,
        invalidHsn,
        duplicate: nameCounts.get(itemNameKey(item.name)) > 1,
        missing: invalidHsn || !(+item.rate > 0)
      };
    });
  }

  function itemMatchesFilter(row) {
    switch (itemFilter) {
      case 'active': return row.active;
      case 'inactive': return !row.active;
      case 'sold': return row.sold;
      case 'unsold': return !row.recent;
      case 'lowstock': return ['warning', 'danger', 'out'].includes(itemStockState(row.item));
      case 'missing': return row.missing;
      case 'duplicate': return row.duplicate;
      case 'oldgst': return isLegacyGst(row.item.gst);
      default: return true;
    }
  }

  function itemKpisHTML() {
    const rows = itemRows();
    const soldRows = rows.filter(r => r.sold);
    const bestQty = [...soldRows].sort((a, b) => b.qty - a.qty)[0];
    const bestRevenue = [...soldRows].sort((a, b) => b.revenue - a.revenue)[0];
    const unsold = rows.filter(r => !r.recent).length;
    const missing = rows.filter(r => r.missing).length;
    const lowStock = rows.filter(r => ['warning', 'danger', 'out'].includes(itemStockState(r.item))).length;
    const inactive = rows.filter(r => !r.active).length;
    const card = (cls, label, value, sub, filter) => `<${filter ? 'button type="button"' : 'div'} class="kpi-card ${cls} ${filter ? 'is-clickable' : ''} ${filter && itemFilter === filter ? 'is-selected' : ''}" ${filter ? `data-item-filter="${filter}"` : ''}>
        <span class="kpi-label">${label}</span>
        <span class="kpi-value">${value}</span>
        <span class="kpi-sub">${sub}</span>
      </${filter ? 'button' : 'div'}>`;
    return [
      card('kpi-blue', 'Total Items', String(rows.length), `${soldRows.length} sold · ${inactive} inactive`, 'all'),
      card('kpi-green', 'Best Seller', bestQty ? esc(bestQty.item.name) : '—', bestQty ? `${qtyText(bestQty.qty)} ${esc(bestQty.item.unit || 'Nos')} sold` : 'No sales yet'),
      card('kpi-violet', 'Top Revenue Item', bestRevenue ? esc(bestRevenue.item.name) : '—', bestRevenue ? `${rs(bestRevenue.revenue)} billed` : 'No sales yet'),
      card('kpi-amber', 'Not Sold (90 days)', String(unsold), 'No sale in 90 days or never', 'unsold'),
      card('kpi-red', 'Low Stock', String(lowStock), 'Under 10 in stock (red under 5)', 'lowstock'),
      card('kpi-rose', 'Missing Details', String(missing), businessTaxMode() === 'gst' ? 'Missing / invalid HSN or ₹0 rate' : '₹0 rate', 'missing')
    ].join('');
  }

  function refreshItemDirectory() {
    const set = (selector, html) => { const el = $(selector); if (el) el.innerHTML = html; };
    set('#itemKpis', itemKpisHTML());
    set('#itemDirectoryResults', itemDirectoryResultsHTML());
    const select = $('#itemFilterSelect');
    if (select) select.value = itemFilter;
  }

  const ITEM_SORT_VALUES = {
    name: r => String(r.item.name || '').toLowerCase(),
    hsn: r => String(r.item.hsn || '').toLowerCase(),
    rate: r => +r.item.rate || 0,
    wholesale: r => +r.item.wholesaleRate || 0,
    cost: r => +r.item.cost || 0,
    margin: r => (r.margin === null ? -Infinity : r.margin),
    unit: r => String(r.item.unit || 'Nos').toLowerCase(),
    stock: r => (itemTracksStock(r.item) ? r.item.stock : -Infinity),
    gst: r => (businessTaxMode() === 'own' ? (+r.item.fee || 0) : normalizeItemGst(r.item.gst)),
    qty: r => r.qty,
    revenue: r => r.revenue,
    last: r => r.last,
    status: r => (r.active ? 1 : 0)
  };

  function itemBulkBarHTML() {
    if (!selectedItems.size && !bulkUndo) return '';
    const undoButton = bulkUndo ? `<button type="button" class="btn btn-sm btn-outline-dark" data-item-bulk="undo" title="Put the changed values back">↶ Undo: ${esc(bulkUndo.label)}</button>` : '';
    if (!selectedItems.size) return `<div class="bulk-bar" role="region" aria-label="Bulk actions">${undoButton}</div>`;
    return `<div class="bulk-bar" role="region" aria-label="Bulk actions">
      <span class="bulk-count"><strong>${selectedItems.size}</strong> selected</span>
      ${businessTaxMode() === 'gst' ? `<div class="bulk-gst">
        <select class="form-select form-select-sm" id="bulkGstSelect" aria-label="GST rate to apply">${GST_RATES.map(rate => `<option value="${rate}" ${rate === 18 ? 'selected' : ''}>${rate}%</option>`).join('')}</select>
        <button type="button" class="btn btn-sm btn-outline-primary" data-item-bulk="gst">Set GST %</button>
      </div>` : ''}
      <div class="bulk-gst">
        <select class="form-select form-select-sm" id="bulkUnitSelect" aria-label="Unit to apply">${QUANTITY_UNITS.map(unit => `<option value="${esc(unit)}" ${unit === 'Nos' ? 'selected' : ''}>${esc(unit)}</option>`).join('')}</select>
        <button type="button" class="btn btn-sm btn-outline-primary" data-item-bulk="unit">Set unit</button>
      </div>
      <button type="button" class="btn btn-sm btn-primary" data-item-bulk="price">Change prices…</button>
      <button type="button" class="btn btn-sm btn-primary" data-item-bulk="stock">Adjust stock…</button>
      <button type="button" class="btn btn-sm btn-outline-secondary" data-item-bulk="export">Export CSV</button>
      <button type="button" class="btn btn-sm btn-outline-success" data-item-bulk="activate">Mark active</button>
      <button type="button" class="btn btn-sm btn-outline-secondary" data-item-bulk="deactivate">Mark inactive</button>
      <button type="button" class="btn btn-sm btn-outline-danger" data-item-bulk="delete">Delete</button>
      ${undoButton}
      <button type="button" class="btn btn-sm btn-link" data-item-bulk="clear">Clear selection</button>
    </div>`;
  }

  function stockCellHTML(item) {
    const state = itemStockState(item);
    if (state === 'none') return '—';
    const badge = state === 'out' ? '<span class="badge text-bg-danger">Out</span>' : state === 'danger' ? '<span class="badge text-bg-danger">Very low</span>' : state === 'warning' ? '<span class="badge text-bg-warning">Low</span>' : '';
    return `${qtyText(item.stock)}${badge ? `<div class="stock-badge-line">${badge}</div>` : ''}`;   // the badge always on its own line, under the number
  }

  function itemDirectoryResultsHTML() {
    const query = directorySearch.item.trim().toLowerCase();
    const filtered = itemRows()
      .filter(itemMatchesFilter)
      .filter(({ item }) => [item.name, item.hsn, item.rate]
        .some(value => String(value ?? '').toLowerCase().includes(query)));
    applyTableSort('item', filtered, ITEM_SORT_VALUES);
    const pagination = directoryPagination.item;
    pagination.page = Math.min(pagination.page, Math.max(1, Math.ceil(filtered.length / pagination.pageSize)));
    const startIndex = (pagination.page - 1) * pagination.pageSize;
    const pageRows = filtered.slice(startIndex, startIndex + pagination.pageSize);
    const allPageSelected = pageRows.length > 0 && pageRows.every(row => selectedItems.has(row.index));
    const rows = filtered.length
      ? pageRows.map(({ item, index, qty, revenue, last, sold, margin, active, invalidHsn, duplicate }) => {
        return `<tr class="${active ? '' : 'item-inactive-row'} ${selectedItems.has(index) ? 'item-selected-row' : ''}">
          <th scope="row" class="item-select-cell directory-row-number"><div class="item-select-wrap"><input class="form-check-input" type="checkbox" data-item-select="${index}" ${selectedItems.has(index) ? 'checked' : ''} aria-label="Select ${esc(item.name)}"><span>${index + 1}</span></div></th>
          <td class="item-name-cell"><button type="button" class="item-name-link" data-item-detail="${index}" title="View item details">${esc(item.name)}</button>${duplicate ? ' <span class="badge text-bg-warning" title="Another item has the same or a very similar name">Duplicate?</span>' : ''}${itemHsnShown() ? `
            <div class="item-sub"><span class="item-sub-label">HSN/SAC</span> <span class="item-sub-value">${String(item.hsn || '').trim() ? esc(item.hsn) : '—'}</span>${invalidHsn ? ` <span class="badge text-bg-warning" title="HSN/SAC should be ${hsnBigTurnover() ? '6 or 8' : '4, 6 or 8'} digits">${String(item.hsn || '').trim() ? 'Invalid' : 'Missing'}</span> ${gstHsnLinkHTML('Check ↗')}` : ''}</div>` : ''}</td>
          <td class="text-end">${item.cost > 0 ? fmt(item.cost) : '—'}</td>
          <td class="text-end">${fmt(item.rate)}${!(+item.rate > 0) ? ' <span class="badge text-bg-warning">₹0</span>' : ''}${marginLineHTML(margin)}</td>
          <td class="text-end">${item.wholesaleRate > 0 ? fmt(item.wholesaleRate) + marginLineHTML(item.cost > 0 ? (item.wholesaleRate - item.cost) / item.wholesaleRate * 100 : null) : '—'}</td>
          <td class="text-end">${stockCellHTML(item)}</td>
          <td>${esc(item.unit || 'Nos')}</td>
          ${businessTaxMode() === 'none' ? '' : businessTaxMode() === 'own' ? `<td>${item.fee > 0 ? `${item.fee}%` : '—'}</td>` : `<td>${normalizeItemGst(item.gst)}%${isLegacyGst(item.gst) ? ' <span class="badge text-bg-warning" title="12% and 28% were removed in the 22 Sep 2025 GST reform – check the current rate">Old</span>' : ''}</td>`}
          <td class="text-end">${sold ? qtyText(qty) : '—'}</td>
          <td class="text-end">${sold ? rs(revenue) : '—'}</td>
          <td class="item-last-cell">${last ? esc(dt(last)) : '—'}</td>
          <td class="text-center"><div class="form-check form-switch item-status-switch"><input class="form-check-input" type="checkbox" role="switch" data-item-toggle="${index}" ${active ? 'checked' : ''} aria-label="${active ? 'Active' : 'Inactive'}: ${esc(item.name)}" title="${active ? 'Active – shown in the invoice item list' : 'Inactive – hidden from the invoice item list'}"></div></td>
          <td class="directory-row-actions">
            <button type="button" class="btn btn-sm btn-outline-primary" data-item-edit="${index}" aria-label="Edit ${esc(item.name)}">Edit</button>
            <button type="button" class="btn btn-sm btn-outline-danger" data-item-remove="${index}" aria-label="Delete ${esc(item.name)}">Delete</button>
          </td>
        </tr>`;
      }).join('')
      : `<tr><td colspan="${businessTaxMode() === 'none' ? 12 : 13}" class="customer-directory-empty">${query || itemFilter !== 'all' ? 'No items match your search or filter.' : 'No items added or imported yet.'}</td></tr>`;
    return `
      ${itemBulkBarHTML()}
      <div class="customer-directory-table-wrap item-table-wrap">
        <table class="table table-sm table-striped table-hover table-bordered align-middle customer-directory-table item-directory-table">
          <thead class="table-light"><tr>
            <th scope="col" class="item-select-cell"><div class="item-select-wrap"><input class="form-check-input" type="checkbox" data-item-select-all="${pageRows.map(row => row.index).join(',')}" ${allPageSelected ? 'checked' : ''} ${pageRows.length ? '' : 'disabled'} aria-label="Select all items on this page"><span>#</span></div></th>${sortHeader('item', 'name', 'Name', 'item-name-col')}${sortHeader('item', 'cost', 'Purchase Price', 'text-end item-price-col')}${sortHeader('item', 'rate', 'Retail Price', 'text-end item-price-col')}${sortHeader('item', 'wholesale', 'Wholesale Price', 'text-end item-price-col')}${sortHeader('item', 'stock', 'Stock', 'text-end')}${sortHeader('item', 'unit', 'Unit')}${businessTaxMode() === 'none' ? '' : sortHeader('item', 'gst', businessTaxMode() === 'own' ? esc(taxNameOf(S.seller)) : 'GST')}${sortHeader('item', 'qty', 'Qty Sold', 'text-end item-qty-col')}${sortHeader('item', 'revenue', 'Revenue', 'text-end')}${sortHeader('item', 'last', 'Last Sold', 'item-last-col')}${sortHeader('item', 'status', 'Active', 'text-center')}<th>Action</th>
          </tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      ${directoryPaginationHTML('item', filtered.length)}`;
  }

  /* ----- bulk price / stock editing, export and undo ----- */
  function undoEntryFor(item, patch) {
    const prev = {};
    Object.keys(patch).forEach(field => { prev[field] = item[field]; });
    return { key: itemDuplicateKey(item), prev };
  }

  // Applies { index → partial item } to the catalog, saves it, and remembers how to undo it.
  async function applyBulkPatches(label, patches, doneMessage) {
    const undoEntries = [];
    const updated = catalogItems.map((item, index) => {
      const patch = patches.get(index);
      if (!patch) return item;
      undoEntries.push(undoEntryFor(item, patch));
      return { ...item, ...patch };
    });
    await persistCatalogItems(updated, true);
    bulkUndo = { label, entries: undoEntries };
    selectedItems.clear();
    render();
    openEditor('itemDirectory');
    $('#itemImportStatus').className = 'customer-import-status success';
    $('#itemImportStatus').textContent = doneMessage;
  }

  async function undoBulkItemChange() {
    if (!bulkUndo) return;
    if (!itemCsvHandle) { showCsvHelp('items', 'Connect the item CSV before changing items.'); return; }
    const previous = new Map(bulkUndo.entries.map(entry => [entry.key, entry.prev]));
    const updated = catalogItems.map(item => (previous.has(itemDuplicateKey(item)) ? { ...item, ...previous.get(itemDuplicateKey(item)) } : item));
    try {
      await persistCatalogItems(updated, true);
      const label = bulkUndo.label;
      bulkUndo = null;
      render();
      openEditor('itemDirectory');
      $('#itemImportStatus').className = 'customer-import-status success';
      $('#itemImportStatus').textContent = `Undone: ${label}.`;
    } catch (error) {
      console.error('Could not undo the bulk change.', error);
      $('#itemImportStatus').className = 'customer-import-status error';
      $('#itemImportStatus').textContent = error.message;
    }
  }

  function exportSelectedItems() {
    const picked = catalogItems.filter((_, index) => selectedItems.has(index));
    if (!picked.length) return;
    const url = URL.createObjectURL(new Blob([itemCsvContent(picked)], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `items-selected-${isoDate(new Date())}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(`${picked.length} item${picked.length === 1 ? '' : 's'} exported to CSV.`, { type: 'success' });
  }

  const bulkRound = (value, mode) => {
    if (mode === '1') return Math.round(value);
    if (mode === '5') return Math.round(value / 5) * 5;
    if (mode === '10') return Math.round(value / 10) * 10;
    if (mode === '99') return Math.floor(value) + 0.99;
    return round2(value);
  };

  const BULK_PRICE_METHODS = [
    ['pct-up', 'Increase by %'], ['pct-down', 'Decrease by %'], ['amt-up', 'Increase by ₹'], ['amt-down', 'Decrease by ₹'],
    ['set', 'Set to exact value'], ['margin', 'Set margin % (from purchase price)']
  ];

  function bulkPriceFormHTML() {
    return `<div class="row g-2">
      <div class="col-6"><label class="form-label small mb-1" for="bulkPriceField">Change</label>
        <select class="form-select form-select-sm" id="bulkPriceField"><option value="rate">Retail price</option><option value="wholesaleRate">Wholesale price</option><option value="cost">Purchase price</option></select></div>
      <div class="col-6"><label class="form-label small mb-1" for="bulkPriceMethod">How</label>
        <select class="form-select form-select-sm" id="bulkPriceMethod"></select></div>
      <div class="col-6"><label class="form-label small mb-1" for="bulkPriceValue" id="bulkPriceValueLabel">Percent</label>
        <input class="form-control form-control-sm" id="bulkPriceValue" type="number" min="0" step="any" placeholder="Enter value"></div>
      <div class="col-6"><label class="form-label small mb-1" for="bulkPriceRound">Round the result</label>
        <select class="form-select form-select-sm" id="bulkPriceRound"><option value="none">No rounding (2 decimals)</option><option value="1">Nearest ₹1</option><option value="5">Nearest ₹5</option><option value="10">Nearest ₹10</option><option value="99">Ends in .99</option></select></div>
    </div>
    <div class="bulk-preview" id="bulkPreview" aria-live="polite"></div>`;
  }

  function bulkStockFormHTML() {
    return `<div class="row g-2">
      <div class="col-6"><label class="form-label small mb-1" for="bulkStockMethod">How</label>
        <select class="form-select form-select-sm" id="bulkStockMethod"><option value="add">Add stock (received)</option><option value="sub">Remove stock</option><option value="set">Set to exact quantity</option></select></div>
      <div class="col-6"><label class="form-label small mb-1" for="bulkStockValue">Quantity</label>
        <input class="form-control form-control-sm" id="bulkStockValue" type="number" min="0" step="any" placeholder="Enter quantity"></div>
    </div>
    <div class="form-text">Items whose stock is not tracked are skipped, except with "Set to exact quantity", which starts tracking them.</div>
    <div class="bulk-preview" id="bulkPreview" aria-live="polite"></div>`;
  }

  function openBulkModal(kind) {
    if (!selectedItems.size) return;
    if (!itemCsvHandle) { showCsvHelp('items', 'Connect the item CSV before changing items.'); return; }
    bulkModalKind = kind;
    $('#bulkItemTitle').textContent = kind === 'price' ? `Change prices · ${selectedItems.size} item${selectedItems.size === 1 ? '' : 's'}` : `Adjust stock · ${selectedItems.size} item${selectedItems.size === 1 ? '' : 's'}`;
    $('#bulkItemBody').innerHTML = kind === 'price' ? bulkPriceFormHTML() : bulkStockFormHTML();
    $('#bulkItemError').textContent = '';
    if (kind === 'price') syncBulkPriceMethods();
    refreshBulkPreview();
    bootstrap.Modal.getOrCreateInstance($('#bulkItemModal')).show();
  }

  // "Set margin" only makes sense for the selling rate.
  function syncBulkPriceMethods() {
    const field = $('#bulkPriceField').value;
    const select = $('#bulkPriceMethod');
    const current = select.value;
    const methods = BULK_PRICE_METHODS.filter(([value]) => field !== 'cost' || value !== 'margin');
    select.innerHTML = methods.map(([value, label]) => `<option value="${value}">${label}</option>`).join('');
    select.value = methods.some(([value]) => value === current) ? current : methods[0][0];
    const method = select.value;
    $('#bulkPriceValueLabel').textContent = method.startsWith('pct') ? 'Percent (%)' : method === 'margin' ? 'Target margin (%)' : method === 'set' ? 'Value (₹)' : 'Amount (₹)';
  }

  // One row per selected item: what it is now, what it would become, or why it is skipped.
  function bulkPlan() {
    const rows = [];
    const raw = $('#bulkPriceValue') ? $('#bulkPriceValue').value : $('#bulkStockValue')?.value;
    const entered = raw === '' || raw === undefined ? NaN : Number(raw);
    const selected = [...selectedItems].sort((a, b) => a - b).filter(index => catalogItems[index]);
    if (bulkModalKind === 'price') {
      const field = $('#bulkPriceField').value, method = $('#bulkPriceMethod').value, rounding = $('#bulkPriceRound').value;
      selected.forEach(index => {
        const item = catalogItems[index];
        const oldValue = +item[field] || 0;
        const base = oldValue || (field === 'wholesaleRate' ? +item.rate || 0 : 0);   // an unset wholesale rate starts from the retail rate
        let next = null, reason = '';
        if (!Number.isFinite(entered) || entered < 0) reason = 'Enter a value';
        else if (method === 'margin') {
          if (!(+item.cost > 0)) reason = 'No purchase price';
          else if (entered >= 100) reason = 'Margin must be under 100%';
          else next = item.cost / (1 - entered / 100);
        } else if (method === 'pct-up') next = base * (1 + entered / 100);
        else if (method === 'pct-down') next = base * (1 - entered / 100);
        else if (method === 'amt-up') next = base + entered;
        else if (method === 'amt-down') next = base - entered;
        else next = entered;
        if (next !== null) {
          next = bulkRound(next, rounding);
          if (!Number.isFinite(next) || next < 0) { next = null; reason = 'Would go below ₹0'; }
        }
        rows.push({ index, item, oldValue, next, reason, unchanged: next !== null && round2(next) === round2(oldValue) });
      });
    } else {
      const method = $('#bulkStockMethod').value;
      selected.forEach(index => {
        const item = catalogItems[index];
        const tracked = itemTracksStock(item);
        const oldValue = tracked ? item.stock : null;
        let next = null, reason = '';
        if (!Number.isFinite(entered) || entered < 0) reason = 'Enter a quantity';
        else if (method === 'set') next = entered;
        else if (!tracked) reason = 'Stock not tracked';
        else next = method === 'add' ? item.stock + entered : item.stock - entered;
        if (next !== null) next = round2(next);
        rows.push({ index, item, oldValue, next, reason, unchanged: next !== null && oldValue !== null && next === oldValue });
      });
    }
    return rows;
  }

  function refreshBulkPreview() {
    const box = $('#bulkPreview');
    if (!box) return;
    const rows = bulkPlan();
    const changing = rows.filter(row => row.next !== null && !row.unchanged);
    const skipped = rows.filter(row => row.next === null);
    const show = value => (value === null ? '—' : bulkModalKind === 'price' ? `₹${fmt(value)}` : qtyText(value));
    const preview = rows.slice(0, 8).map(row => `<tr class="${row.next === null ? 'is-skipped' : ''}">
      <td>${esc(row.item.name)}</td><td class="text-end">${show(row.oldValue)}</td>
      <td class="text-end">${row.next === null ? `<span class="text-muted">${esc(row.reason)}</span>` : `<strong>${show(row.next)}</strong>`}</td></tr>`).join('');
    box.innerHTML = `<div class="bulk-preview-summary"><strong>${changing.length}</strong> will change${skipped.length ? ` · <strong>${skipped.length}</strong> skipped` : ''}${rows.length - changing.length - skipped.length ? ` · ${rows.length - changing.length - skipped.length} unchanged` : ''}</div>
      <table class="table table-sm bulk-preview-table"><thead><tr><th>Item</th><th class="text-end">Now</th><th class="text-end">After</th></tr></thead><tbody>${preview}</tbody></table>
      ${rows.length > 8 ? `<div class="form-text">…and ${rows.length - 8} more.</div>` : ''}`;
    $('#bulkItemApply').disabled = !changing.length;
  }

  async function applyBulkModal() {
    const rows = bulkPlan().filter(row => row.next !== null && !row.unchanged);
    if (!rows.length) { $('#bulkItemError').textContent = 'Nothing to change. Check the value you entered.'; return; }
    const patches = new Map();
    let label, message;
    if (bulkModalKind === 'price') {
      const field = $('#bulkPriceField').value;
      rows.forEach(({ index, item, next }) => {
        if (field !== 'rate') { patches.set(index, { [field]: next }); return; }
        const history = [...(item.history || [])];
        if (!history.length) history.push({ date: '', rate: item.rate });
        history.push({ date: isoDate(new Date()), rate: next });
        patches.set(index, { rate: next, history });
      });
      const fieldName = { rate: 'retail rate', wholesaleRate: 'wholesale rate', cost: 'purchase price' }[field];
      label = `${fieldName} change`;
      message = `${rows.length} item${rows.length === 1 ? '' : 's'} updated: ${fieldName} changed and saved to items.csv.`;
    } else {
      rows.forEach(({ index, next }) => patches.set(index, { stock: next }));
      label = 'stock change';
      message = `Stock updated for ${rows.length} item${rows.length === 1 ? '' : 's'} and saved to items.csv.`;
    }
    try {
      $('#bulkItemApply').disabled = true;
      await applyBulkPatches(label, patches, message);
      bootstrap.Modal.getOrCreateInstance($('#bulkItemModal')).hide();
    } catch (error) {
      console.error('Bulk item edit failed.', error);
      $('#bulkItemError').textContent = error.message || 'Could not save the changes.';
      $('#bulkItemApply').disabled = false;
    }
  }

  /* ----- bulk actions + active toggle ----- */
  async function bulkUpdateItems(action, value) {
    if (!itemCsvHandle) {
      showCsvHelp('items', 'Connect the item CSV before changing items.');
      return;
    }
    const picked = new Set(selectedItems);
    if (!picked.size) return;
    const undoEntries = [];
    const patchOf = item => {
      if (action === 'gst') return { gst: normalizeItemGst(value) };
      if (action === 'unit') return { unit: normalizeItemUnit(value) };
      return { active: action === 'activate' };
    };
    const updated = action === 'delete'
      ? catalogItems.filter((_, index) => !picked.has(index))
      : catalogItems.map((item, index) => {
        if (!picked.has(index)) return item;
        const patch = patchOf(item);
        undoEntries.push(undoEntryFor(item, patch));
        return { ...item, ...patch };
      });
    const labels = { delete: 'deleted', gst: `set to ${value}% GST`, unit: `set to unit ${value}`, activate: 'marked active', deactivate: 'marked inactive' };
    const undoLabels = { gst: 'GST change', unit: 'unit change', activate: 'mark active', deactivate: 'mark inactive' };
    try {
      await persistCatalogItems(updated, true);
      bulkUndo = action === 'delete' ? null : { label: undoLabels[action], entries: undoEntries };
      selectedItems.clear();
      render();
      openEditor('itemDirectory');
      $('#itemImportStatus').className = 'customer-import-status success';
      $('#itemImportStatus').textContent = `${picked.size} item${picked.size === 1 ? '' : 's'} ${labels[action]} and saved to items.csv.`;
    } catch (error) {
      console.error('Bulk item update failed.', error);
      $('#itemImportStatus').className = 'customer-import-status error';
      $('#itemImportStatus').textContent = error.message;
    }
  }

  async function toggleItemActive(index, active) {
    const item = catalogItems[index];
    if (!item) return;
    if (!itemCsvHandle) {
      showCsvHelp('items', 'Connect the item CSV before changing an item.');
      refreshItemDirectory();
      return;
    }
    try {
      await persistCatalogItems(catalogItems.map((existing, i) => (i === index ? { ...existing, active } : existing)), true);
      render();
      refreshItemDirectory();
      $('#itemImportStatus').className = 'customer-import-status success';
      $('#itemImportStatus').textContent = `${item.name} is now ${active ? 'active' : 'inactive and hidden from the invoice item list'}.`;
    } catch (error) {
      console.error('Could not change the item status.', error);
      refreshItemDirectory();
      $('#itemImportStatus').className = 'customer-import-status error';
      $('#itemImportStatus').textContent = error.message;
    }
  }

  /* ----- item detail drawer ----- */
  function itemDetailHTML(index) {
    const item = catalogItems[index];
    const row = itemRows()[index];
    const lines = itemSalesLines(item);
    const margin = itemMargin(item);
    const notes = [];
    if (businessTaxMode() === 'gst' && !hsnIsValid(item.hsn)) notes.push(String(item.hsn || '').trim() ? (hsnBigTurnover() ? 'HSN/SAC should be 6 or 8 digits (your turnover is above ₹5 crore).' : 'HSN/SAC should be 4, 6 or 8 digits.') : 'HSN/SAC is missing.');
    if (!(+item.rate > 0)) notes.push('The selling rate is ₹0.');
    if (row.duplicate) notes.push('Another item has the same or a very similar name.');
    notes.push(...itemWarnings(item));

    const history = item.history || [];
    const historyRows = history.map((entry, i) => {
      const previous = history[i - 1];
      const change = previous && previous.rate > 0 ? (entry.rate - previous.rate) / previous.rate * 100 : null;
      const changeHtml = change === null ? '<span class="text-muted">First rate</span>'
        : change === 0 ? '<span class="text-muted">No change</span>'
          : `<span class="${change > 0 ? 'text-success' : 'text-danger'}">${change > 0 ? '▲' : '▼'} ${Math.abs(change).toFixed(1)}%</span>`;
      return `<tr><td>${entry.date ? esc(dt(entry.date)) : 'Earlier'}</td><td class="text-end">${rs(entry.rate)}</td><td class="text-end">${changeHtml}</td></tr>`;
    }).reverse().join('');

    const detail = (label, value) => `<div class="item-detail-cell"><span>${label}</span><strong>${value}</strong></div>`;
    return `
      ${notes.length ? `<div class="alert alert-warning py-2 px-3 small mb-3"><ul class="mb-0 ps-3">${notes.map(note => `<li>${esc(note)}</li>`).join('')}</ul></div>` : ''}
      <div class="item-detail-grid">
        ${detail('Purchase price', item.cost > 0 ? rs(item.cost) : '—')}
        ${detail('Retail price', rs(item.rate))}
        ${detail('Wholesale price', item.wholesaleRate > 0 ? rs(item.wholesaleRate) : '<span class="text-muted">Same as retail</span>')}
        ${detail('Retail margin', margin === null ? '—' : `<span class="${margin >= 0 ? 'text-success' : 'text-danger'}">${percentText(margin)} (${rs(item.rate - item.cost)})</span>`)}
        ${item.wholesaleRate > 0 && item.cost > 0 ? detail('Wholesale margin', (m => `<span class="${m >= 0 ? 'text-success' : 'text-danger'}">${percentText(m)} (${rs(item.wholesaleRate - item.cost)})</span>`)((item.wholesaleRate - item.cost) / item.wholesaleRate * 100)) : ''}
        ${businessTaxMode() === 'gst' ? detail('GST', `${normalizeItemGst(item.gst)}%`) : businessTaxMode() === 'own' ? detail(esc(taxNameOf(S.seller)), item.fee > 0 ? `${item.fee}%` : '—') : ''}
        ${detail('Unit', esc(item.unit || 'Nos'))}
        ${detail('Status', item.active === false ? 'Inactive' : 'Active')}
      </div>
      <h3 class="item-detail-heading">Sales</h3>
      <div class="item-detail-grid">
        ${detail('Invoices', String(lines.length))}
        ${detail('Quantity sold', row.sold ? `${qtyText(row.qty)} ${esc(item.unit || 'Nos')}` : '—')}
        ${detail('Revenue', row.sold ? rs(row.revenue) : '—')}
        ${detail('Last sold', row.last ? esc(dt(row.last)) : '—')}
      </div>
      <h3 class="item-detail-heading">Price history</h3>
      ${historyRows
        ? `<table class="table table-sm item-detail-table"><thead><tr><th>Date</th><th class="text-end">Rate</th><th class="text-end">Change</th></tr></thead><tbody>${historyRows}</tbody></table>`
        : '<p class="text-muted small">No rate changes recorded yet. Changes are tracked from now on when you edit the rate.</p>'}
      <h3 class="item-detail-heading">Recent invoices</h3>
      ${lines.length
        ? `<table class="table table-sm item-detail-table"><thead><tr><th>Invoice</th><th>Customer</th><th>Date</th><th class="text-end">Qty</th><th class="text-end">Amount</th></tr></thead><tbody>${lines.slice(0, 10).map(line => `<tr>
            <td>${esc(line.invoice.invoiceNo)}</td><td>${esc(line.invoice.customerName)}</td><td>${line.date ? esc(dt(line.date)) : '—'}</td>
            <td class="text-end">${qtyText(line.qty)}</td><td class="text-end">${rs(line.amount)}</td></tr>`).join('')}</tbody></table>
          ${lines.length > 10 ? `<p class="text-muted small">Showing the latest 10 of ${lines.length} invoices.</p>` : ''}`
        : '<p class="text-muted small">This item has not been billed on a saved invoice yet.</p>'}`;
  }

  let itemDetailIndex = -1;
  let itemDetailTrigger = null;

  function openItemDetail(index) {
    const item = catalogItems[index];
    if (!item) return;
    itemDetailTrigger = document.activeElement;
    itemDetailIndex = index;
    $('#itemDetailTitle').textContent = item.name;
    $('#itemDetailIntro').textContent = `HSN/SAC ${item.hsn} · ${item.unit || 'Nos'}`;
    $('#itemDetailBody').innerHTML = itemDetailHTML(index);
    const drawer = $('#itemDetailDrawer');
    drawer.inert = false;
    drawer.setAttribute('aria-hidden', 'false');
    drawer.classList.add('is-open');
    const backdrop = $('#itemDetailBackdrop');
    backdrop.hidden = false;
    requestAnimationFrame(() => backdrop.classList.add('is-open'));
  }

  function closeItemDetail() {
    const drawer = $('#itemDetailDrawer');
    if (itemDetailTrigger?.isConnected) itemDetailTrigger.focus();
    drawer.classList.remove('is-open');
    drawer.inert = true;
    drawer.setAttribute('aria-hidden', 'true');
    const backdrop = $('#itemDetailBackdrop');
    backdrop.classList.remove('is-open');
    backdrop.hidden = true;
    itemDetailTrigger = null;
    itemDetailIndex = -1;
  }

  /* ---------- invoice archive: date range + KPI cards ---------- */
  const ARCHIVE_RANGES = [
    ['all', 'All time'], ['this-month', 'This month'], ['last-month', 'Last month'],
    ['this-quarter', 'This quarter'], ['this-fy', 'This financial year'], ['custom', 'Custom range']
  ];

  const isoDate = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  function monthBounds(offset = 0) {
    const now = new Date();
    return [isoDate(new Date(now.getFullYear(), now.getMonth() + offset, 1)), isoDate(new Date(now.getFullYear(), now.getMonth() + offset + 1, 0))];
  }

  function archiveRangeBounds(range = archiveRange, from = archiveFrom, to = archiveTo) {
    const now = new Date();
    switch (range) {
      case 'this-month': return monthBounds(0);
      case 'last-month': return monthBounds(-1);
      case 'this-quarter': {
        const q = Math.floor(now.getMonth() / 3) * 3;
        return [isoDate(new Date(now.getFullYear(), q, 1)), isoDate(new Date(now.getFullYear(), q + 3, 0))];
      }
      case 'this-fy': {
        const y = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
        return [`${y}-04-01`, `${y + 1}-03-31`];
      }
      case 'custom': return [from, to];
      default: return ['', ''];
    }
  }

  function inDateRange(invoice, [from, to]) {
    if (!from && !to) return true;
    const date = String(invoice.invoiceDate || '');
    if (!date) return false;
    return (!from || date >= from) && (!to || date <= to);
  }

  const auditText = record => { const log = record.snapshot?.audit || []; return log.length ? ` History: ${log.map(a => `${a.action} on ${dt(a.date)}${a.reason ? ` (${a.reason})` : ''}`).join('; ')}.` : ''; };
  const invoiceKind = invoice => (invoice.status === 'cancelled' ? 'cancelled' : invoice.status === 'creditnote' ? 'creditnote' : invoice.status === 'debitnote' ? 'debitnote' : invoice.status === 'draft' ? (invoice.snapshot?.docType === 'quotation' ? 'quotation' : 'draft') : invoice.status === 'quotation' ? 'quotation' : 'saved');
  const sumTotals = list => round2(list.reduce((a, invoice) => a + (+invoice.total || 0), 0));

  /* ---------- reports: sales, GST, day book, party-wise, profit + CSV / Excel / PDF export ---------- */
  let reportRange = 'this-fy', reportFrom = '', reportTo = '', reportGroup = 'customer', reportChartBy = 'month', reportType = 'sales', reportParty = '';
  const REPORT_TYPES = [['sales', 'Sales'], ['pl', 'Profit & loss'], ['gstpay', 'Estimated GST position'], ['gst', 'GST by rate'], ['profit', 'Profit by item'], ['daybook', 'Day book'], ['party', 'Party-wise'], ['receivables', 'Receivables']];
  const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const monthLabel = ym => `${MONTH_NAMES[(+ym.slice(5, 7) || 1) - 1]} ${ym.slice(0, 4)}`;
  const shortMoney = v => {
    const n = Math.abs(v), sign = v < 0 ? '-' : '';
    if (n >= 1e7) return `${sign}₹${+(n / 1e7).toFixed(2)}Cr`;
    if (n >= 1e5) return `${sign}₹${+(n / 1e5).toFixed(2)}L`;
    if (n >= 1e3) return `${sign}₹${+(n / 1e3).toFixed(1)}K`;
    return `${sign}₹${Math.round(n)}`;
  };
  const paidState = invoice => ({ paid: 'Paid', part: 'Part paid', notpaid: 'Not paid' })[invoicePaymentState(invoice).state];   // from the payments recorded

  // Receivables: money owed today on every saved invoice (the period does not apply), by customer and by how late it is.
  const AGEING_BUCKETS = [
    ['nodue', 'No due date', '#94a3b8'], ['current', 'Not yet due', '#22c55e'], ['d30', '1–30 days late', '#eab308'],
    ['d60', '31–60 days late', '#f97316'], ['d90', '61–90 days late', '#ef4444'], ['d90p', 'Over 90 days late', '#991b1b']
  ];
  function receivablesData(from = '', to = '') {   // from / to: only invoices dated in that range (the Dashboard's filter); none = every saved invoice
    const buckets = Object.fromEntries(AGEING_BUCKETS.map(([key]) => [key, { amount: 0, count: 0 }]));
    const people = new Map();
    const totals = { owed: 0, count: 0, overdue: 0, overdueCount: 0, soon: 0, soonCount: 0 };
    archivedInvoices.filter(invoice => invoiceKind(invoice) === 'saved').forEach(invoice => {
      const day = String(invoice.invoiceDate || '').slice(0, 10);
      if ((from && day < from) || (to && day > to)) return;
      const info = invoicePaymentState(invoice);
      if (!(info.due > 0)) return;
      const d = invoiceDueInfo(invoice, info);
      const bucket = !d.dueDate ? 'nodue' : !d.overdue ? 'current' : d.days <= 30 ? 'd30' : d.days <= 60 ? 'd60' : d.days <= 90 ? 'd90' : 'd90p';
      buckets[bucket].amount = round2(buckets[bucket].amount + info.due); buckets[bucket].count++;
      totals.owed = round2(totals.owed + info.due); totals.count++;
      if (d.overdue) { totals.overdue = round2(totals.overdue + info.due); totals.overdueCount++; }
      if (d.soon) { totals.soon = round2(totals.soon + info.due); totals.soonCount++; }
      const name = String(invoice.customerName || '').trim() || '(no customer)';
      const e = people.get(name.toLowerCase()) || { name, count: 0, owed: 0, overdue: 0, oldestDue: '', daysLate: 0 };
      e.count++; e.owed = round2(e.owed + info.due);
      if (d.overdue) { e.overdue = round2(e.overdue + info.due); e.daysLate = Math.max(e.daysLate, d.days); }
      if (d.dueDate && (!e.oldestDue || d.dueDate < e.oldestDue)) e.oldestDue = d.dueDate;
      people.set(name.toLowerCase(), e);
    });
    return { buckets, totals, people: [...people.values()].sort((a, b) => b.owed - a.owed || b.overdue - a.overdue) };
  }

  function receivablesAgeingHTML(rd) {
    const total = rd.totals.owed;
    if (!total) return '<div class="rp-card"><div class="rp-card-head"><strong>Money owed by how late it is</strong></div><div class="rp-empty">Nobody owes you money. Every saved invoice is paid.</div></div>';
    const shown = AGEING_BUCKETS.filter(([key]) => rd.buckets[key].amount > 0);
    const bar = shown.map(([key, label, color]) => `<span class="ag-seg" style="width:${(rd.buckets[key].amount / total * 100).toFixed(2)}%;background:${color}" title="${esc(label)}: ${esc(rs(rd.buckets[key].amount))}"></span>`).join('');
    const legend = AGEING_BUCKETS.map(([key, label, color]) => {
      const b = rd.buckets[key];
      return `<li class="${b.amount ? '' : 'is-empty'}"><span class="ag-dot" style="background:${color}"></span><span class="ag-label">${label}</span><span class="ag-amt">${b.amount ? rs(b.amount) : '—'}</span><span class="ag-count">${b.count ? `${b.count} invoice${b.count === 1 ? '' : 's'}` : ''}</span></li>`;
    }).join('');
    return `<div class="rp-card"><div class="rp-card-head"><strong>Money owed by how late it is</strong></div>
      <div class="ag-bar" role="img" aria-label="Money owed by how late it is">${bar}</div>
      <ul class="ag-legend">${legend}</ul>
      <div class="form-text">Invoices without a due date are never counted as late. Set a due date on the invoice to track it.</div></div>`;
  }

  function receivablesTopHTML(rd) {
    const rows = rd.people.slice(0, 5);
    const max = rows.length ? rows[0].owed || 1 : 1;
    const body = rows.length ? rows.map((p, i) => `<li class="rp-top-row"><span class="rp-top-rank">${i + 1}</span><div class="rp-top-main"><div class="rp-top-name">${esc(p.name)}${p.overdue ? ` <span class="due-tag is-overdue d-inline-block mt-0">${rs(p.overdue)} overdue</span>` : ''}</div><div class="rp-top-meter is-owed"><span style="width:${(p.owed / max * 100).toFixed(1)}%"></span></div></div><span class="rp-top-value">${rs(p.owed)}</span></li>`).join('')
      : '<li class="rp-empty">Nobody owes you money.</li>';
    return `<div class="rp-card"><div class="rp-card-head"><strong>Who owes the most</strong></div><ol class="rp-top">${body}</ol></div>`;
  }

  function reportInvoices() {
    const bounds = archiveRangeBounds(reportRange, reportFrom, reportTo);
    return archivedInvoices.filter(invoice => invoiceKind(invoice) === 'saved' && inDateRange(invoice, bounds));
  }

  function reportPeriodLabel() {
    const [from, to] = archiveRangeBounds(reportRange, reportFrom, reportTo);
    const named = (ARCHIVE_RANGES.find(([value]) => value === reportRange) || [])[1] || 'All time';
    return from || to ? `${named} (${from ? dt(from) : 'start'} to ${to ? dt(to) : 'today'})` : named;
  }

  // The lines of one saved invoice with their taxable value and GST (after any bill-level discount).
  function reportLines(invoice) {
    const snap = invoice.snapshot || {};
    const gstDoc = taxModeOf(snap.seller) === 'gst';   // a plain bill or your own fee carries no GST
    const incl = snap.priceMode === 'incl';
    const factor = snapshotNetFactor(snap);
    return (snap.items || []).filter(line => String(line.name || '').trim() || +line.rate).map(line => {
      const g = gstDoc ? +line.gst || 0 : 0, q = +line.qty || 0, r = +line.rate || 0, d = +line.disc || 0;
      const base = Math.max(0, r * q - d);
      const taxable = (incl ? base / (1 + g / 100) : base) * factor;
      return { name: String(line.name || '').trim() || '(no name)', qty: q, g, taxable, tax: taxable * g / 100 };
    });
  }

  // Credit notes dated in the report period. They are taken off sales, GST and profit (returned goods also off the quantity).
  function reportCreditNotes() {
    const bounds = archiveRangeBounds(reportRange, reportFrom, reportTo);
    return archivedInvoices.filter(record => record.status === 'creditnote' && !isNoteCancelled(record) && inDateRange(record, bounds));
  }
  // Debit notes to customers in the period: they are added to sales and GST (money only, no quantity).
  function reportDebitNotes() {
    const bounds = archiveRangeBounds(reportRange, reportFrom, reportTo);
    return archivedInvoices.filter(record => record.status === 'debitnote' && !isNoteCancelled(record) && inDateRange(record, bounds));
  }
  const cnBaseName = name => String(name).replace(/ \((rate difference|discount after sale|adjustment|additional charge)\)$/, '');

  function reportAggregate() {
    const invoices = reportInvoices();
    const creditNotes = reportCreditNotes();
    const debitNotes = reportDebitNotes();
    const maps = { customer: new Map(), item: new Map(), month: new Map() };
    const totals = { count: invoices.length, taxable: 0, tax: 0, total: 0, creditNotes: creditNotes.length, debitNotes: debitNotes.length, credited: 0 };
    const records = [];
    const add = (map, key, label, v) => {
      const entry = map.get(key) || { label, count: 0, qty: 0, taxable: 0, tax: 0, total: 0 };
      entry.count += v.count || 0; entry.qty += v.qty || 0; entry.taxable += v.taxable; entry.tax += v.tax; entry.total += v.total;
      map.set(key, entry);
    };
    [...invoices.map(invoice => [invoice, 1]), ...creditNotes.map(note => [note, -1]), ...debitNotes.map(note => [note, 1])].forEach(([invoice, sign]) => {
      const isCreditNote = sign < 0, isDebitNote = invoice.status === 'debitnote';
      const returned = isCreditNote && invoice.snapshot?.creditNote?.mode === 'return';
      const lines = reportLines(invoice).map(l => (isCreditNote ? { ...l, name: cnBaseName(l.name), qty: returned ? -l.qty : 0, taxable: -l.taxable, tax: -l.tax } : isDebitNote ? { ...l, name: cnBaseName(l.name), qty: 0 } : l));
      const taxable = lines.reduce((a, l) => a + l.taxable, 0), tax = lines.reduce((a, l) => a + l.tax, 0);
      const total = (+invoice.total || 0) * sign;
      const snap = invoice.snapshot || {};
      const intra = Boolean(snap.seller?.state && snap.meta?.pos && snap.seller.state === snap.meta.pos);
      records.push({ invoice, lines, taxable, tax, total, intra, isCreditNote });
      totals.taxable += taxable; totals.tax += tax; totals.total += total;
      if (isCreditNote) totals.credited -= total;
      const count = isCreditNote || isDebitNote ? 0 : 1;
      const name = String(invoice.customerName || '').trim() || '(no customer)';
      add(maps.customer, name.toLowerCase(), name, { count, taxable, tax, total });
      const month = String(invoice.invoiceDate || '').slice(0, 7) || 'unknown';
      add(maps.month, month, month === 'unknown' ? 'No date' : monthLabel(month), { count, taxable, tax, total });
      lines.forEach(line => add(maps.item, line.name.toLowerCase(), line.name, { count, qty: line.qty, taxable: line.taxable, tax: line.tax, total: line.taxable + line.tax }));
    });
    return { invoices, maps, totals, records };
  }

  function reportRows(agg, group) {
    const rows = [...agg.maps[group].entries()].map(([key, value]) => ({ key, ...value }));
    if (group === 'month') return rows.sort((a, b) => a.key.localeCompare(b.key));
    return rows.sort((a, b) => b.total - a.total);
  }

  /* A dataset is one table: { title, file, cols: [{ h, kind }], rows: [[...]], foot: [...] | null, note }.
     kind: text | int | money | pct. The page, the CSV, the Excel file and the PDF are all made from it. */
  // Purchases, returns to suppliers and expenses in the report period (from purchases.js / expenses.js).
  function reportBuying() {
    const [from, to] = archiveRangeBounds(reportRange, reportFrom, reportTo);
    const inRange = d => Boolean(d) && (!from || d >= from) && (!to || d <= to);
    const bills = typeof purchases !== 'undefined' ? purchases.filter(b => inRange(b.billDate)) : [];
    const unbilled = typeof supplies !== 'undefined' ? supplies.filter(s => !supplyIsBilled(s) && inRange(s.date)) : [];
    const returns = typeof purchases !== 'undefined' ? purchases.flatMap(b => (b.returns || []).map(r => ({ ...r, bill: b }))).filter(r => inRange(r.date)) : [];
    const spent = typeof expenses !== 'undefined' ? expenses.filter(x => inRange(x.date)) : [];
    const hasGstin = b => Boolean(supplierById(b.supplierId)?.gstin) && !b.blocked;   // a bill marked as blocked credit (section 17(5)) gives none
    const heads = list => list.reduce((a, x) => ({ cgst: a.cgst + (+x.cgst || 0), sgst: a.sgst + (+x.sgst || 0), igst: a.igst + (+x.igst || 0) }), { cgst: 0, sgst: 0, igst: 0 });
    return { from, to, inRange, bills, unbilled, returns, spent, hasGstin, heads,
      itcBills: heads(bills.filter(hasGstin)), itcReturns: heads(returns.filter(r => hasGstin(r.bill))), itcExpenses: heads(spent.filter(x => expenseClaimable(x))),
      lostGst: round2(bills.filter(b => !hasGstin(b)).reduce((a, b) => a + b.cgst + b.sgst + b.igst, 0) + spent.filter(x => !expenseClaimable(x)).reduce((a, x) => a + expenseGst(x), 0)) };
  }
  // For the Dashboard (dashboard.js): the Reports code works out the figures, so the two pages always agree.
  window.dashboardBridge = {
    bounds: range => archiveRangeBounds(range),
    // sales, GST collected, purchases, expenses, profit and the estimated GST position for a date range
    figures(from, to) {
      const keep = [reportRange, reportFrom, reportTo, reportType];
      reportRange = 'custom'; reportFrom = from; reportTo = to;
      try {
        const agg = reportAggregate(), buy = reportBuying();
        reportType = 'pl';
        const pl = reportDataset(agg).pl || null;
        const heads = h => round2(h.cgst + h.sgst + h.igst);
        const credit = round2(heads(buy.itcBills) - heads(buy.itcReturns) + heads(buy.itcExpenses));
        return {
          invoices: agg.totals.count, sales: round2(agg.totals.total), taxable: round2(agg.totals.taxable), gst: round2(agg.totals.tax),
          purchases: round2(buy.bills.reduce((a, b) => a + b.total - billReturned(b), 0)),
          expenses: round2(buy.spent.reduce((a, x) => a + x.total, 0)),
          profit: pl ? round2(pl.net) : null, gstPosition: round2(agg.totals.tax - credit)
        };
      } finally { [reportRange, reportFrom, reportTo, reportType] = keep; }
    },
    month: offset => monthBounds(offset),
    // the five biggest customers and items by sales in a date range
    top(from, to) {
      const keep = [reportRange, reportFrom, reportTo];
      reportRange = 'custom'; reportFrom = from; reportTo = to;
      try {
        const agg = reportAggregate();
        return {
          customers: reportRows(agg, 'customer').slice(0, 5).map(r => ({ name: r.label, total: round2(r.total), count: r.count })),
          items: reportRows(agg, 'item').slice(0, 5).map(r => ({ name: r.label, total: round2(r.total), qty: r.qty }))
        };
      } finally { [reportRange, reportFrom, reportTo] = keep; }
    },
    receivables: (from, to) => receivablesData(from, to),
    lowStock: () => catalogItems.filter(item => ['warning', 'danger', 'out'].includes(itemStockState(item))).length,
    ewayOn: () => ewayTabOn(),
    go(target) {
      const [kind, what] = String(target).split(':');
      if (kind === 'report') { reportType = what; openEditor('reports'); }
      else if (kind === 'archive') { archiveTab = what; openEditor('invoiceArchive'); }
      else if (kind === 'newinvoice') { showGeneratePage(); document.getElementById('btnNew')?.click(); }
      else if (kind === 'newbill') { openEditor('purchases'); if (typeof openPurchaseDrawer === 'function') openPurchaseDrawer('', { kind: 'bill' }); }
      else if (kind === 'newexpense') { openEditor('expenses'); if (typeof openExpenseDrawer === 'function') openExpenseDrawer(); }
      else if (kind === 'gstr1' || kind === 'gstr3b') { gstrTab = kind; openEditor('gstr'); }
      else openEditor(kind === 'items' ? 'itemDirectory' : kind);
    }
  };
  const plCosts = () => { const m = new Map(); catalogItems.forEach(item => m.set(String(item.name || '').trim().toLowerCase(), +item.cost > 0 ? +item.cost : 0)); return m; };

  function reportDataset(agg) {
    if (businessTaxMode() !== 'gst' && ['gst', 'gstpay'].includes(reportType)) reportType = 'sales';   // GST reports are for GST sellers
    const money = v => (v === null || v === undefined ? null : round2(v));
    if (reportType === 'pl') {
      const costs = plCosts();
      let cogs = 0, uncosted = 0, uncostedSales = 0;
      reportRows(agg, 'item').forEach(r => { const c = costs.get(r.key) || 0; if (c) cogs += c * r.qty; else if (r.taxable) { uncosted++; uncostedSales += r.taxable; } });
      const buy = reportBuying();
      const byCat = new Map();
      // An expense counts without its GST when the GST is claimed back; otherwise the GST is part of the cost.
      buy.spent.forEach(x => byCat.set(x.category, (byCat.get(x.category) || 0) + (expenseClaimable(x) ? x.taxable : x.total)));
      const cats = [...byCat.entries()].sort((a, b) => b[1] - a[1]);
      const sales = agg.totals.taxable, gross = sales - cogs, spentTotal = cats.reduce((a, [, v]) => a + v, 0), net = gross - spentTotal;
      const bought = buy.bills.reduce((a, b) => a + b.taxable, 0) + buy.unbilled.reduce((a, s) => a + s.taxable, 0) - buy.returns.reduce((a, r) => a + r.taxable, 0);
      const rows = [
        ['Sales (before GST)', money(sales), agg.totals.creditNotes ? `${agg.totals.count} invoices, less ${agg.totals.creditNotes} credit note${agg.totals.creditNotes === 1 ? '' : 's'}` : `${agg.totals.count} saved invoice${agg.totals.count === 1 ? '' : 's'}`],
        ['Cost of the goods sold', money(-cogs), 'Quantity sold × purchase price in Item Details'],
        ['Gross profit', money(gross), sales ? `${(gross / sales * 100).toFixed(1)}% of sales` : ''],
        ...cats.map(([c, v]) => [`Expense: ${c}`, money(-v), '']),
        ['Total expenses', money(-spentTotal), `${buy.spent.length} expense${buy.spent.length === 1 ? '' : 's'}`]
      ];
      return {
        title: 'Profit & loss', file: 'profit-and-loss', strong: [0, 2, rows.length - 1], empty: 'No sales or expenses in this period yet.',
        pl: { sales, cogs, gross, expenses: spentTotal, net, bought, uncosted, uncostedSales, margin: sales ? net / sales * 100 : 0 },
        note: `Net profit = sales − cost of the goods sold − expenses (all before GST). Stock you bought is counted as a cost when it is sold, not when you buy it: goods bought in this period cost ${rs(round2(bought))} before GST${bought > cogs ? ', and what is not sold yet is still in your stock' : ''}.${uncosted ? ` ${uncosted} item${uncosted === 1 ? ' has' : 's have'} no purchase price (sales ${rs(round2(uncostedSales))}), so ${uncosted === 1 ? 'its' : 'their'} cost is missing and the profit is higher than it really is. Add the price in Item Details.` : ''}`,
        cols: [{ h: 'Particulars', kind: 'text' }, { h: 'Amount', kind: 'money' }, { h: 'How it is worked out', kind: 'text' }],
        rows, foot: ['Net profit', money(net), net >= 0 ? 'Profit' : 'Loss']
      };
    }
    if (reportType === 'gstpay') {
      const buy = reportBuying();
      const months = new Map();
      const add = (date, key, v) => { const m = String(date).slice(0, 7); const e = months.get(m) || { out: 0, bills: 0, exp: 0 }; e[key] += v; months.set(m, e); };
      agg.records.forEach(r => add(r.invoice.invoiceDate, 'out', r.tax));
      buy.bills.filter(buy.hasGstin).forEach(b => add(b.billDate, 'bills', b.cgst + b.sgst + b.igst));
      buy.returns.filter(r => buy.hasGstin(r.bill)).forEach(r => add(r.date, 'bills', -(r.cgst + r.sgst + r.igst)));
      buy.spent.filter(x => expenseClaimable(x)).forEach(x => add(x.date, 'exp', expenseGst(x)));
      const rows = [...months.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([m, e]) => [monthLabel(m), money(e.out), money(e.bills), money(e.exp), money(e.out - e.bills - e.exp)]);
      const sum = i => round2(rows.reduce((a, r) => a + r[i], 0));
      const out = { cgst: 0, sgst: 0, igst: 0 };
      agg.records.forEach(r => { if (r.intra) { out.cgst += r.tax / 2; out.sgst += r.tax / 2; } else out.igst += r.tax; });
      const credit = { cgst: buy.itcBills.cgst - buy.itcReturns.cgst + buy.itcExpenses.cgst, sgst: buy.itcBills.sgst - buy.itcReturns.sgst + buy.itcExpenses.sgst, igst: buy.itcBills.igst - buy.itcReturns.igst + buy.itcExpenses.igst };
      return {
        title: 'Estimated GST position, by month', file: 'gst-to-pay', empty: 'No sales, purchases or expenses in this period yet.',
        gstpay: { out, credit, lost: buy.lostGst },
        note: `Estimated GST position = GST collected on sales − GST credit (input tax credit) on purchase bills and expenses. This is NOT your return. Credit here counts bills from suppliers with a GSTIN that are not marked as blocked, less GST on goods returned to suppliers. In the real return, credit is allowed only if the supplier has filed their return and the bill shows in your GSTR-2B, and the blocked credit of section 17(5), reversals, reverse charge and interest are not worked out here. Compare with GSTR-2B and ask your accountant before paying or filing.`,
        cols: [{ h: 'Month', kind: 'text' }, { h: 'GST collected', kind: 'money' }, { h: 'Credit: purchases', kind: 'money' }, { h: 'Credit: expenses', kind: 'money' }, { h: 'GST to pay', kind: 'money' }],
        rows, foot: rows.length ? ['Total', sum(1), sum(2), sum(3), sum(4)] : null
      };
    }
    if (reportType === 'gst') {
      const byRate = new Map();
      agg.records.forEach(rec => rec.lines.forEach(line => {
        const e = byRate.get(line.g) || { taxable: 0, cgst: 0, sgst: 0, igst: 0 };
        e.taxable += line.taxable;
        if (rec.intra) { e.cgst += line.tax / 2; e.sgst += line.tax / 2; } else e.igst += line.tax;
        byRate.set(line.g, e);
      }));
      const rows = [...byRate.entries()].sort((a, b) => a[0] - b[0]).map(([g, e]) => [`${g}%`, money(e.taxable), money(e.cgst), money(e.sgst), money(e.igst), money(e.cgst + e.sgst + e.igst)]);
      const sum = i => round2(rows.reduce((a, r) => a + r[i], 0));
      return {
        title: 'GST collected by rate', file: 'gst-by-rate', note: `CGST and SGST are for sales within your state, IGST for sales to other states. Saved invoices${agg.totals.creditNotes ? `, less ${agg.totals.creditNotes} credit note${agg.totals.creditNotes === 1 ? '' : 's'} (${rs(round2(agg.totals.credited))})` : ' only'}.`,
        cols: [{ h: 'GST rate', kind: 'text' }, { h: 'Taxable value', kind: 'money' }, { h: 'CGST', kind: 'money' }, { h: 'SGST / UTGST', kind: 'money' }, { h: 'IGST', kind: 'money' }, { h: 'Total GST', kind: 'money' }],
        rows, foot: rows.length ? ['Total', sum(1), sum(2), sum(3), sum(4), sum(5)] : null
      };
    }
    if (reportType === 'daybook') {
      const recs = [...agg.records].sort((a, b) => String(a.invoice.invoiceDate).localeCompare(String(b.invoice.invoiceDate)) || String(a.invoice.invoiceNo).localeCompare(String(b.invoice.invoiceNo)));
      const rows = recs.map(r => [dt(r.invoice.invoiceDate), r.invoice.invoiceNo, r.invoice.customerName, money(r.taxable), money(r.tax), money(r.total), r.isCreditNote ? `Credit note (against ${r.invoice.snapshot?.creditNote?.against || ''})` : paidState(r.invoice)]);
      return {
        title: 'Day book', file: 'day-book', note: 'Every saved invoice and credit note in date order. Credit notes are shown in minus. The last column is the payment status.',
        cols: [{ h: 'Date', kind: 'text' }, { h: 'Invoice no.', kind: 'text' }, { h: 'Customer', kind: 'text' }, { h: 'Taxable', kind: 'money' }, { h: 'GST', kind: 'money' }, { h: 'Total', kind: 'money' }, { h: 'Status', kind: 'text' }],
        rows, foot: rows.length ? ['', '', 'Total', money(agg.totals.taxable), money(agg.totals.tax), money(agg.totals.total), ''] : null
      };
    }
    if (reportType === 'receivables') {
      const rd = receivablesData();
      return {
        title: 'Money owed by customer', file: 'receivables', asOf: true, statementLinks: true, receivables: rd,
        empty: 'Nobody owes you money. Every saved invoice is paid.',
        note: 'Money owed today on all saved invoices (the period does not apply). Click a customer to see their statement.',
        cols: [{ h: 'Customer', kind: 'text' }, { h: 'Invoices due', kind: 'int' }, { h: 'Money owed', kind: 'money' }, { h: 'Overdue', kind: 'money' }, { h: 'Oldest due date', kind: 'text' }, { h: 'Days late', kind: 'int' }],
        rows: rd.people.map(p => [p.name, p.count, p.owed, p.overdue || '', p.oldestDue ? dt(p.oldestDue) : '', p.daysLate || '']),
        foot: rd.people.length ? ['Total', rd.totals.count, rd.totals.owed, rd.totals.overdue, '', ''] : null
      };
    }
    if (reportType === 'party') {
      if (reportParty) {
        const recs = agg.records.filter(r => String(r.invoice.customerName || '').trim().toLowerCase() === reportParty.toLowerCase())
          .sort((a, b) => String(a.invoice.invoiceDate).localeCompare(String(b.invoice.invoiceDate)));
        const rows = recs.map(r => { if (r.isCreditNote) return [dt(r.invoice.invoiceDate), r.invoice.invoiceNo, money(r.taxable), money(r.tax), money(r.total), 0, 0, `Credit note (against ${r.invoice.snapshot?.creditNote?.against || ''})`]; const pay = invoicePaymentState(r.invoice); return [dt(r.invoice.invoiceDate), r.invoice.invoiceNo, money(r.taxable), money(r.tax), money(r.total), money(pay.paid), money(pay.due), paidState(r.invoice)]; });
        const sum = i => round2(rows.reduce((a, r) => a + r[i], 0));
        return {
          title: `Invoices of ${reportParty}`, file: `party-${reportParty.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'customer'}`, note: 'Received and balance due follow the payments recorded.',
          cols: [{ h: 'Date', kind: 'text' }, { h: 'Invoice no.', kind: 'text' }, { h: 'Taxable', kind: 'money' }, { h: 'GST', kind: 'money' }, { h: 'Total', kind: 'money' }, { h: 'Received', kind: 'money' }, { h: 'Balance due', kind: 'money' }, { h: 'Status', kind: 'text' }],
          rows, foot: rows.length ? ['', 'Total', sum(2), sum(3), sum(4), sum(5), sum(6), ''] : null
        };
      }
      const parties = new Map();
      agg.records.forEach(rec => {
        const name = String(rec.invoice.customerName || '').trim() || '(no customer)';
        const e = parties.get(name.toLowerCase()) || { name, count: 0, total: 0, paid: 0, due: 0, last: '' };
        e.total += rec.total;
        if (!rec.isCreditNote) {
          e.count++;
          const pay = invoicePaymentState(rec.invoice);
          e.paid += pay.paid; e.due += pay.due;
        }
        if (String(rec.invoice.invoiceDate) > e.last) e.last = String(rec.invoice.invoiceDate);
        parties.set(name.toLowerCase(), e);
      });
      const list = [...parties.values()].sort((a, b) => b.total - a.total);
      const rows = list.map(e => [e.name, e.count, money(e.total), money(e.paid), money(e.due), e.last ? dt(e.last) : '']);
      const sum = i => round2(rows.reduce((a, r) => a + r[i], 0));
      return {
        title: 'Party-wise sales', file: 'party-wise', partyLinks: true, note: 'Click a customer to see their invoices. Total billed is after credit notes. Received and balance due follow the payments recorded (including part payments).',
        cols: [{ h: 'Customer', kind: 'text' }, { h: 'Invoices', kind: 'int' }, { h: 'Total billed', kind: 'money' }, { h: 'Received', kind: 'money' }, { h: 'Balance due', kind: 'money' }, { h: 'Last invoice', kind: 'text' }],
        rows, foot: rows.length ? ['Total', rows.reduce((a, r) => a + r[1], 0), sum(2), sum(3), sum(4), ''] : null
      };
    }
    if (reportType === 'profit') {
      const costs = new Map();
      catalogItems.forEach(item => costs.set(String(item.name || '').trim().toLowerCase(), +item.cost > 0 ? +item.cost : 0));
      const items = reportRows(agg, 'item').map(r => {
        const cost = costs.get(r.key) || 0;
        if (!cost) return { label: r.label, qty: r.qty, revenue: r.taxable, cost: null, profit: null, margin: null };
        const costTotal = cost * r.qty;
        return { label: r.label, qty: r.qty, revenue: r.taxable, cost: costTotal, profit: r.taxable - costTotal, margin: r.taxable ? (r.taxable - costTotal) / r.taxable * 100 : 0 };
      }).sort((a, b) => (b.profit === null ? -Infinity : b.profit) - (a.profit === null ? -Infinity : a.profit));
      const costed = items.filter(i => i.cost !== null);
      const missing = items.length - costed.length;
      const rev = costed.reduce((a, i) => a + i.revenue, 0), cost = costed.reduce((a, i) => a + i.cost, 0);
      return {
        title: 'Profit by item', file: 'profit-by-item', profit: { revenue: rev, cost, profit: rev - cost, margin: rev ? (rev - cost) / rev * 100 : 0, missing },
        note: `Profit = sales before GST minus quantity sold × the purchase price in Item Details.${missing ? ` ${missing} item${missing === 1 ? ' has' : 's have'} no purchase price, so ${missing === 1 ? 'it is' : 'they are'} shown as “—” and left out of the totals.` : ''}`,
        cols: [{ h: 'Item', kind: 'text' }, { h: 'Qty sold', kind: 'int' }, { h: 'Sales (before GST)', kind: 'money' }, { h: 'Cost', kind: 'money' }, { h: 'Profit', kind: 'money' }, { h: 'Margin %', kind: 'pct' }],
        rows: items.map(i => [i.label, round2(i.qty), money(i.revenue), money(i.cost), money(i.profit), i.margin === null ? null : round2(i.margin)]),
        foot: costed.length ? ['Total (items with a cost)', '', money(rev), money(cost), money(rev - cost), rev ? round2((rev - cost) / rev * 100) : 0] : null
      };
    }
    // sales
    const rows = reportRows(agg, reportGroup);
    const showQty = reportGroup === 'item';
    const label = { customer: 'Customer', item: 'Item', month: 'Month' }[reportGroup];
    const grand = agg.totals.total || 1;
    const cols = [{ h: label, kind: 'text' }, { h: 'Invoices', kind: 'int' }, ...(showQty ? [{ h: 'Qty sold', kind: 'int' }] : []), { h: 'Taxable', kind: 'money' }, { h: 'GST', kind: 'money' }, { h: 'Total', kind: 'money' }, { h: 'Share %', kind: 'pct' }];
    return {
      title: `Sales by ${label.toLowerCase()}`, file: `sales-by-${reportGroup}`,
      note: `${showQty ? 'The invoice count is the number of invoices the item appears on.' : 'Saved invoices only. Drafts, quotations and cancelled invoices are not counted.'}${agg.totals.creditNotes ? ` Credit notes in this period (${rs(round2(agg.totals.credited))}) are taken off${showQty ? ', and returned quantities off the quantity sold' : ''}.` : ''}`,
      cols,
      rows: rows.map(r => [r.label, r.count, ...(showQty ? [round2(r.qty)] : []), money(r.taxable), money(r.tax), money(r.total), round2(r.total / grand * 100)]),
      foot: rows.length ? ['Total', showQty ? '' : agg.totals.count, ...(showQty ? [''] : []), money(agg.totals.taxable), money(agg.totals.tax), money(agg.totals.total), 100] : null
    };
  }

  const reportCell = (value, kind) => {
    if (value === null || value === undefined || value === '') return value === null ? '<span class="text-muted" title="Add a purchase price in Item Details">—</span>' : '';
    if (kind === 'money') return value < 0 ? `−${rs(-value)}` : rs(value);
    if (kind === 'pct') return `${(+value).toFixed(1)}%`;
    return esc(String(value));
  };

  function reportTableHTML(ds) {
    const head = ds.cols.map(c => `<th class="${c.kind === 'text' ? '' : 'text-end'}">${esc(c.h)}</th>`).join('');
    const body = ds.rows.length ? ds.rows.map((row, i) => `<tr class="${ds.strong?.includes(i) ? 'rp-strong' : ''}"><th scope="row" class="directory-row-number">${i + 1}</th>${row.map((v, ci) => {
      const kind = ds.cols[ci].kind;
      const statementIndex = ds.statementLinks && ci === 0 ? importedCustomers.findIndex(c => String(c.name || '').trim().toLowerCase() === String(v).trim().toLowerCase()) : -1;
      if (statementIndex >= 0) return `<td><button type="button" class="btn btn-link p-0 report-party-link" data-customer-statement="${statementIndex}" title="See the statement">${esc(String(v))}</button></td>`;
      const text = ds.partyLinks && ci === 0 ? `<button type="button" class="btn btn-link p-0 report-party-link" data-report-party="${esc(String(v))}">${esc(String(v))}</button>` : (kind === 'money' && ci === row.length - 1 && ds.cols[ci].h === 'Total' ? `<strong>${reportCell(v, kind)}</strong>` : reportCell(v, kind));
      const keep = kind === 'text' && /^(\d{1,2} \w{3,4} \d{4}|[A-Za-z]+\/\d{2}-\d{2}\/\d+)$/.test(String(v ?? ''));   // a date or document number is not broken across lines
      return `<td class="${kind === 'text' ? (keep ? 'text-nowrap' : '') : 'text-end'}">${text}</td>`;
    }).join('')}</tr>`).join('')
      : `<tr><td colspan="${ds.cols.length + 1}" class="customer-directory-empty">${esc(ds.empty || 'No saved invoices in this period yet.')}</td></tr>`;
    const foot = ds.foot ? `<tfoot><tr><th></th>${ds.foot.map((v, ci) => `<th class="${ds.cols[ci].kind === 'text' ? '' : 'text-end'}">${v === '' ? '' : ds.cols[ci].kind === 'text' ? esc(String(v)) : reportCell(v, ds.cols[ci].kind)}</th>`).join('')}</tr></tfoot>` : '';
    return `<div class="customer-directory-table-wrap"><table class="table table-sm table-striped table-hover table-bordered align-middle report-table"><thead><tr><th class="directory-row-number">#</th>${head}</tr></thead><tbody>${body}</tbody>${foot}</table></div>`;
  }

  function reportExportBarHTML(ds) {
    const off = ds.rows.length ? '' : 'disabled';
    return `<div class="rp-export" role="group" aria-label="Download this report">
      <button type="button" class="btn btn-sm btn-outline-primary" data-report-export="csv" ${off}>CSV</button>
      <button type="button" class="btn btn-sm btn-outline-primary" data-report-export="xlsx" ${off}>Excel</button>
      <button type="button" class="btn btn-sm btn-outline-primary" data-report-export="pdf" ${off}>PDF</button>
    </div>`;
  }

  function reportFilterHTML() {
    const options = ARCHIVE_RANGES.map(([value, label]) => `<option value="${value}" ${reportRange === value ? 'selected' : ''}>${label}</option>`).join('');
    return `<div class="archive-filter-bar">
      <label class="archive-filter-label" for="reportRangeSelect">Period</label>
      <select class="form-select form-select-sm archive-range-select" id="reportRangeSelect" data-report-range>${options}</select>
      ${reportRange === 'custom' ? `<div class="archive-custom-range">
        <input type="date" class="form-control form-control-sm" data-report-from value="${esc(reportFrom)}" max="${esc(reportTo)}" aria-label="From date">
        <span>to</span>
        <input type="date" class="form-control form-control-sm" data-report-to value="${esc(reportTo)}" min="${esc(reportFrom)}" aria-label="To date">
      </div>` : ''}
    </div>`;
  }

  function reportTypeTabsHTML() {
    return `<div class="archive-tabs rp-types" role="tablist" aria-label="Report">${REPORT_TYPES.filter(([key]) => businessTaxMode() === 'gst' || !['gst', 'gstpay'].includes(key)).map(([key, text]) => `<button type="button" class="archive-tab ${reportType === key ? 'is-active' : ''}" role="tab" aria-selected="${reportType === key}" data-report-type="${key}">${text}</button>`).join('')}</div>`;
  }

  function reportKpisHTML(agg, ds) {
    let t = agg.totals;
    if (reportType === 'party' && reportParty) {   // one customer chosen: the cards show only their figures
      const mine = agg.records.filter(r => String(r.invoice.customerName || '').trim().toLowerCase() === reportParty.toLowerCase());
      t = { count: mine.length, taxable: mine.reduce((a, r) => a + r.taxable, 0), tax: mine.reduce((a, r) => a + r.tax, 0), total: mine.reduce((a, r) => a + r.total, 0) };
    }
    const card = (cls, label, value, sub) => `<div class="kpi-card ${cls}"><span class="kpi-label">${label}</span><span class="kpi-value">${value}</span><span class="kpi-sub">${sub}</span></div>`;
    if (reportType === 'gst') {
      const f = ds.foot || ['', 0, 0, 0, 0, 0];
      return [card('kpi-blue', 'Taxable Value', rs(f[1]), 'Sales before GST'), card('kpi-green', 'CGST + SGST', rs(round2(f[2] + f[3])), 'Sales within your state'), card('kpi-violet', 'IGST', rs(f[4]), 'Sales to other states'), card('kpi-rose', 'Total GST', rs(f[5]), `${t.count} saved invoice${t.count === 1 ? '' : 's'}`)].join('');
    }
    if (reportType === 'receivables') {
      const r = ds.receivables, top = r.people[0];
      const n = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
      return [
        card('kpi-amber', 'Total Owed', rs(r.totals.owed), r.totals.count ? `${n(r.totals.count, 'invoice')} not fully paid` : 'Every invoice is paid'),
        card('kpi-rose', 'Overdue', rs(r.totals.overdue), r.totals.overdueCount ? `${n(r.totals.overdueCount, 'invoice')} past the due date` : 'Nothing is late'),
        card('kpi-violet', 'Due in 7 Days', rs(r.totals.soon), r.totals.soonCount ? n(r.totals.soonCount, 'invoice') : 'Nothing due this week'),
        card('kpi-blue', 'Customers Who Owe', String(r.people.length), top ? `Most: ${esc(top.name)}` : 'Nobody owes you')
      ].join('');
    }
    if (reportType === 'pl') {
      const p = ds.pl;
      return [
        card('kpi-blue', 'Sales (before GST)', rs(round2(p.sales)), `Gross profit ${rs(round2(p.gross))}`),
        card('kpi-amber', 'Cost of Goods Sold', rs(round2(p.cogs)), p.uncosted ? `${p.uncosted} item${p.uncosted === 1 ? '' : 's'} without a purchase price` : 'Qty sold × purchase price'),
        card('kpi-violet', 'Expenses', rs(round2(p.expenses)), 'Rent, salaries, bills and more'),
        card(p.net >= 0 ? 'kpi-green' : 'kpi-rose', p.net >= 0 ? 'Net Profit' : 'Net Loss', rs(round2(Math.abs(p.net))), p.sales ? `${p.margin.toFixed(1)}% of sales` : 'No sales in this period')
      ].join('');
    }
    if (reportType === 'gstpay') {
      const g = ds.gstpay, o = g.out.cgst + g.out.sgst + g.out.igst, c = g.credit.cgst + g.credit.sgst + g.credit.igst, net = round2(o - c);
      return [
        card('kpi-blue', 'GST Collected', rs(round2(o)), 'On sales, after credit notes'),
        card('kpi-violet', 'GST credit (estimate)', rs(round2(c)), 'Purchase bills and expenses; claim only what the portal allows'),
        card(net > 0 ? 'kpi-rose' : 'kpi-green', net > 0 ? 'GST To Pay' : 'Credit To Carry Forward', rs(Math.abs(net)), net > 0 ? 'Collected minus credit' : 'More credit than GST collected'),
        card('kpi-amber', 'GST You Cannot Claim', rs(g.lost), g.lost ? 'Bills without the supplier\'s GSTIN' : 'Every GST bill has a GSTIN')
      ].join('');
    }
    if (reportType === 'profit') {
      const p = ds.profit;
      return [card('kpi-blue', 'Sales (before GST)', rs(round2(p.revenue)), 'Items with a purchase price'), card('kpi-amber', 'Cost', rs(round2(p.cost)), 'Qty sold × purchase price'), card(p.profit >= 0 ? 'kpi-green' : 'kpi-rose', 'Profit', rs(round2(p.profit)), p.profit >= 0 ? 'Sales minus cost' : 'A loss in this period'), card('kpi-violet', 'Margin', `${p.margin.toFixed(1)}%`, p.missing ? `${p.missing} item${p.missing === 1 ? '' : 's'} without a cost` : 'All items have a cost')].join('');
    }
    return [
      card('kpi-blue', 'Total Sales', rs(t.total), `${t.count} saved invoice${t.count === 1 ? '' : 's'}${agg.totals.creditNotes && !(reportType === 'party' && reportParty) ? ` · less ${rs(round2(agg.totals.credited))} credit notes` : ''}`),
      card('kpi-green', 'Taxable Value', rs(round2(t.taxable)), 'Sales before GST'),
      card('kpi-violet', 'GST Collected', rs(round2(t.tax)), 'CGST + SGST + IGST'),
      card('kpi-rose', 'Average Invoice', rs(t.count ? t.total / t.count : 0), t.count ? 'Per saved invoice' : 'No saved invoices')
    ].join('');
  }

  function reportChartHTML(agg) {
    let points;
    if (reportChartBy === 'fy') {
      const byFy = new Map();
      agg.invoices.forEach(invoice => {
        const key = financialYearLabel(invoice.invoiceDate);
        byFy.set(key, (byFy.get(key) || 0) + (+invoice.total || 0));
      });
      points = [...byFy.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([key, value]) => ({ label: `FY ${key}`, value, tip: `Financial year 20${key.slice(0, 2)}-${key.slice(3)}` }));
    } else {
      const byMonth = new Map([...agg.maps.month.entries()].filter(([key]) => key !== 'unknown').map(([key, v]) => [key, v.total]));
      const keys = [...byMonth.keys()].sort();
      points = [];
      if (keys.length) {
        let [y, m] = keys[0].split('-').map(Number);
        const [ly, lm] = keys[keys.length - 1].split('-').map(Number);
        while (y < ly || (y === ly && m <= lm)) {
          const key = `${y}-${String(m).padStart(2, '0')}`;
          points.push({ label: `${MONTH_NAMES[m - 1]} ${String(y).slice(2)}`, value: byMonth.get(key) || 0, tip: monthLabel(key) });
          if (++m > 12) { m = 1; y++; }
        }
        if (points.length > 24) points = points.slice(-24);
      }
    }
    const toggle = `<div class="rp-toggle" role="group" aria-label="Chart period">
      <button type="button" class="btn btn-sm ${reportChartBy === 'month' ? 'btn-primary' : 'btn-outline-secondary'}" data-report-chart="month">Monthly</button>
      <button type="button" class="btn btn-sm ${reportChartBy === 'fy' ? 'btn-primary' : 'btn-outline-secondary'}" data-report-chart="fy">Financial year</button>
    </div>`;
    if (!points.length || points.every(p => !p.value)) {
      return `<div class="rp-card"><div class="rp-card-head"><strong>Revenue</strong>${toggle}</div><div class="rp-empty">No saved invoices in this period yet.</div></div>`;
    }
    const max = Math.max(...points.map(p => p.value)) || 1;
    const showAll = points.length <= 12;
    const bars = points.map(p => {
      const h = Math.max(p.value > 0 ? 2 : 0, p.value / max * 100);
      const label = p.value && (showAll || p.value === max) ? shortMoney(p.value) : '';
      return `<div class="rp-col" title="${esc(p.tip)}: ${esc(rs(p.value))}"><span class="rp-val">${label}</span><div class="rp-track"><div class="rp-bar" style="height:${h.toFixed(1)}%"></div></div><span class="rp-lbl">${esc(p.label)}</span></div>`;
    }).join('');
    return `<div class="rp-card"><div class="rp-card-head"><strong>Revenue</strong>${toggle}</div><div class="rp-chart" role="img" aria-label="Revenue by ${reportChartBy === 'fy' ? 'financial year' : 'month'}">${bars}</div><div class="form-text">Totals of saved invoices. The table below has the exact figures.</div></div>`;
  }

  function reportTopHTML(agg, group, title) {
    const rows = reportRows(agg, group).slice(0, 5);
    const max = rows.length ? rows[0].total || 1 : 1;
    const body = rows.length ? rows.map((r, i) => `<li class="rp-top-row"><span class="rp-top-rank">${i + 1}</span><div class="rp-top-main"><div class="rp-top-name">${esc(r.label)}</div><div class="rp-top-meter"><span style="width:${(r.total / max * 100).toFixed(1)}%"></span></div></div><span class="rp-top-value">${rs(round2(r.total))}</span></li>`).join('')
      : '<li class="rp-empty">No sales yet.</li>';
    return `<div class="rp-card"><div class="rp-card-head"><strong>${title}</strong></div><ol class="rp-top">${body}</ol></div>`;
  }

  function reportBodyHTML(agg, ds) {
    let tabs = '', extra = '', back = '';
    if (reportType === 'sales') {
      const tab = (key, text) => `<button type="button" class="archive-tab ${reportGroup === key ? 'is-active' : ''}" role="tab" aria-selected="${reportGroup === key}" data-report-group="${key}">${text}</button>`;
      tabs = `<div class="archive-tabs" role="tablist" aria-label="Group sales by">${tab('customer', 'By customer')}${tab('item', 'By item')}${tab('month', 'By month')}</div>`;
      extra = `${reportChartHTML(agg)}<div class="rp-two">${reportTopHTML(agg, 'customer', 'Top 5 customers')}${reportTopHTML(agg, 'item', 'Top 5 items')}</div>`;
    }
    if (reportType === 'gstpay') {
      const g = ds.gstpay, row = (l, a, cls = '') => `<tr class="${cls}"><th scope="row">${l}</th>${['cgst', 'sgst', 'igst'].map(k => `<td class="text-end">${reportCell(round2(a[k]), 'money')}</td>`).join('')}<td class="text-end"><b>${reportCell(round2(a.cgst + a.sgst + a.igst), 'money')}</b></td></tr>`;
      const net = { cgst: g.out.cgst - g.credit.cgst, sgst: g.out.sgst - g.credit.sgst, igst: g.out.igst - g.credit.igst };
      extra = `<div class="rp-card"><div class="rp-card-head"><strong>For the whole period, by tax</strong></div>
        <div class="customer-directory-table-wrap"><table class="table table-sm align-middle rp-gst-heads"><thead><tr><th></th><th class="text-end">CGST</th><th class="text-end">SGST</th><th class="text-end">IGST</th><th class="text-end">Total</th></tr></thead>
        <tbody>${row('GST collected on sales', g.out)}${row('Less: GST credit', { cgst: -g.credit.cgst, sgst: -g.credit.sgst, igst: -g.credit.igst })}${row('Estimated GST position', net, 'rp-strong')}</tbody></table></div>
        <div class="form-text">In the GST return, IGST credit is used first; CGST credit cannot be used to pay SGST (and the other way round), so the real amount to pay can differ. Your accountant works it out.</div></div>`;
    }
    if (reportType === 'pl') {
      const p = ds.pl, max = Math.max(p.sales, 1), bar = (label, v, cls) => `<div class="pl-bar-row"><span class="pl-bar-label">${label}</span><div class="pl-bar-track"><div class="pl-bar ${cls}" style="width:${Math.max(0, Math.min(100, v / max * 100)).toFixed(1)}%"></div></div><span class="pl-bar-value">${rs(round2(v))}</span></div>`;
      extra = `<div class="rp-card"><div class="rp-card-head"><strong>Where the money went</strong></div>
        ${bar('Sales', p.sales, 'is-sales')}${bar('Cost of goods', p.cogs, 'is-cost')}${bar('Expenses', p.expenses, 'is-exp')}${bar(p.net >= 0 ? 'Net profit' : 'Net loss', Math.abs(p.net), p.net >= 0 ? 'is-profit' : 'is-loss')}</div>`;
    }
    if (reportType === 'receivables') extra = `<div class="rp-two rp-receivables">${receivablesAgeingHTML(ds.receivables)}${receivablesTopHTML(ds.receivables)}</div>`;
    if (reportType === 'party' && reportParty) back = '<button type="button" class="btn btn-sm btn-outline-secondary" data-report-party="">← All parties</button>';
    return `${extra}<div class="invoice-archive-heading">
        <div><strong>${esc(ds.title)}</strong>${ds.note ? `<div class="form-text">${esc(ds.note)}</div>` : ''}</div>
        <div class="customer-directory-tools">${back}${reportExportBarHTML(ds)}</div>
      </div>${tabs}${reportTableHTML(ds)}`;
  }

  function reportsPageHTML() {
    const warn = invoiceCsvHandle ? '' : '<div class="alert alert-warning" role="status">Connect Database to load your saved invoices.</div>';
    const agg = reportAggregate(), ds = reportDataset(agg);
    return `${warn}<div id="reportFilterWrap" ${reportType === 'receivables' ? 'hidden' : ''}>${reportFilterHTML()}</div>${reportTypeTabsHTML()}
      <div class="kpi-grid" id="reportKpis">${reportKpisHTML(agg, ds)}</div>
      <div id="reportBody">${reportBodyHTML(agg, ds)}</div>`;
  }

  function refreshReports() {
    const agg = reportAggregate(), ds = reportDataset(agg);
    const kpis = $('#reportKpis'), body = $('#reportBody');
    if (kpis) kpis.innerHTML = reportKpisHTML(agg, ds);
    if (body) body.innerHTML = reportBodyHTML(agg, ds);
    const filterWrap = $('#reportFilterWrap');
    if (filterWrap) filterWrap.hidden = reportType === 'receivables';
    document.querySelectorAll('[data-report-type]').forEach(b => {
      b.classList.toggle('is-active', b.dataset.reportType === reportType);
      b.setAttribute('aria-selected', String(b.dataset.reportType === reportType));
    });
  }

  /* ---- exports ---- */
  const exportValue = (v, kind) => (v === null || v === undefined ? '' : v);
  const exportFileName = (ds, ext) => `${ds.file}-${todayISO()}.${ext}`;

  function reportCsvFile(ds) {
    const cell = v => `"${csvSafeText(v === null || v === undefined ? '' : v).replace(/"/g, '""')}"`;
    const lines = [ds.cols.map(c => cell(c.h)).join(',')]
      .concat(ds.rows.map(r => r.map(cell).join(',')))
      .concat(ds.foot ? [ds.foot.map(cell).join(',')] : []);
    return new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  }

  // A real .xlsx file (opens in Excel, Google Sheets, LibreOffice), written by hand so no extra library is needed.
  async function reportXlsxFile(ds) {
    const xml = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const col = n => { let s = ''; n++; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
    const cellXml = (v, ref, kind, style) => {
      if (v === null || v === undefined || v === '') return '';
      if (typeof v === 'number' && kind !== 'text') return `<c r="${ref}" s="${kind === 'money' || kind === 'pct' ? 2 : style}"><v>${v}</v></c>`;
      return `<c r="${ref}" t="inlineStr" s="${style}"><is><t xml:space="preserve">${xml(v)}</t></is></c>`;
    };
    const sheetRows = [];
    sheetRows.push(`<row r="1">${ds.cols.map((c, i) => cellXml(c.h, `${col(i)}1`, 'text', 1)).join('')}</row>`);
    ds.rows.forEach((r, ri) => sheetRows.push(`<row r="${ri + 2}">${r.map((v, i) => cellXml(v, `${col(i)}${ri + 2}`, ds.cols[i].kind, 0)).join('')}</row>`));
    if (ds.foot) { const n = ds.rows.length + 2; sheetRows.push(`<row r="${n}">${ds.foot.map((v, i) => cellXml(v, `${col(i)}${n}`, ds.cols[i].kind, 1)).join('')}</row>`); }
    const widths = ds.cols.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${i === 0 || c.kind === 'text' ? 26 : 16}" customWidth="1"/>`).join('');
    const zip = new JSZip();
    zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>');
    zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>');
    zip.file('xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${xml(ds.title.slice(0, 31).replace(/[\\/?*[\]:]/g, ' '))}" sheetId="1" r:id="rId1"/></sheets></workbook>`);
    zip.file('xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>');
    zip.file('xl/styles.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="2" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs></styleSheet>');
    zip.file('xl/worksheets/sheet1.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols>${widths}</cols><sheetData>${sheetRows.join('')}</sheetData></worksheet>`);
    return zip.generateAsync({ type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', compression: 'DEFLATE' });
  }

  function reportPdfHTML(ds) {
    const th = (c) => `<th style="border:1px solid #94a3b8;padding:5px 7px;background:#e2e8f0;text-align:${c.kind === 'text' ? 'left' : 'right'};font-size:11px">${esc(c.h)}</th>`;
    const td = (v, c, bold) => `<td style="border:1px solid #cbd5e1;padding:4px 7px;text-align:${c.kind === 'text' ? 'left' : 'right'};font-size:11px;${bold ? 'font-weight:700;background:#f1f5f9' : ''}">${v === null ? '—' : v === '' || v === undefined ? '' : c.kind === 'money' ? esc(v < 0 ? `−${rs(-v)}` : rs(v)) : c.kind === 'pct' ? `${(+v).toFixed(1)}%` : esc(String(v))}</td>`;
    const seller = (S.seller && S.seller.name) ? esc(S.seller.name) : 'InvoiceGen';
    return `<div style="font-family:Arial,Helvetica,sans-serif;color:#0f172a;padding:4px;width:100%;box-sizing:border-box;background:#fff">
      <div style="font-size:12px;color:#475569">${seller}</div>
      <h2 style="margin:2px 0 2px;font-size:20px">${esc(ds.title)}</h2>
      <div style="font-size:11px;color:#475569;margin-bottom:10px">${ds.asOf ? `Money owed as of ${esc(dt(todayISO()))}` : `Period: ${esc(reportPeriodLabel())} · Created ${esc(dt(todayISO()))}`}</div>
      <table style="border-collapse:collapse;width:100%;table-layout:auto"><thead><tr><th style="border:1px solid #94a3b8;padding:5px 7px;background:#e2e8f0;font-size:11px;text-align:left">#</th>${ds.cols.map(th).join('')}</tr></thead>
      <tbody>${ds.rows.map((r, i) => `<tr><td style="border:1px solid #cbd5e1;padding:4px 7px;font-size:11px">${i + 1}</td>${r.map((v, ci) => td(v, ds.cols[ci], ds.strong?.includes(i))).join('')}</tr>`).join('')}
      ${ds.foot ? `<tr><td style="border:1px solid #cbd5e1;background:#f1f5f9"></td>${ds.foot.map((v, ci) => td(v, ds.cols[ci], true)).join('')}</tr>` : ''}</tbody></table>
      ${ds.note ? `<div style="font-size:10px;color:#64748b;margin-top:8px">${esc(ds.note)}</div>` : ''}</div>`;
  }

  async function reportPdfFile(ds, asBlob) {
    const holder = document.createElement('div');
    holder.style.cssText = 'position:fixed;left:0;top:0;z-index:-1;opacity:0;pointer-events:none;background:#fff';
    holder.innerHTML = reportPdfHTML(ds);
    document.body.appendChild(holder);
    try {
      const job = html2pdf().set({
        margin: [8, 8, 8, 8], filename: exportFileName(ds, 'pdf'), image: { type: 'jpeg', quality: 0.95 },
        html2canvas: { scale: 2, backgroundColor: '#ffffff', scrollX: 0, scrollY: 0 }, jsPDF: { unit: 'mm', format: 'a4', orientation: ds.cols.length > 5 ? 'landscape' : 'portrait' },
        pagebreak: { mode: ['css', 'legacy'] }
      }).from(holder.firstElementChild);
      if (asBlob) return await job.outputPdf('blob');
      await job.save();
    } finally { holder.remove(); }
  }

  async function reportExport(kind) {
    const ds = reportDataset(reportAggregate());
    if (!ds.rows.length) return;
    try {
      if (kind === 'csv') downloadBlob(reportCsvFile(ds), exportFileName(ds, 'csv'));
      else if (kind === 'xlsx') downloadBlob(await reportXlsxFile(ds), exportFileName(ds, 'xlsx'));
      else if (kind === 'pdf') { showToast('Creating the PDF…', { source: REPORT_TOAST }); await reportPdfFile(ds); showToast('PDF saved to your Downloads folder.', { source: REPORT_TOAST, type: 'success' }); }
    } catch (error) {
      console.warn('Report export failed.', error);
      showToast('Could not create that file. Try CSV or Excel instead.', { type: 'error' });
    }
  }

  function invoiceArchiveFilterHTML() {
    const options = ARCHIVE_RANGES.map(([value, label]) => `<option value="${value}" ${archiveRange === value ? 'selected' : ''}>${label}</option>`).join('');
    return `<div class="archive-filter-bar">
      <label class="archive-filter-label" for="archiveRangeSelect">Period</label>
      <select class="form-select form-select-sm archive-range-select" id="archiveRangeSelect" data-archive-range>${options}</select>
      ${archiveRange === 'custom' ? `<div class="archive-custom-range">
        <input type="date" class="form-control form-control-sm" data-archive-from value="${esc(archiveFrom)}" max="${esc(archiveTo)}" aria-label="From date">
        <span>to</span>
        <input type="date" class="form-control form-control-sm" data-archive-to value="${esc(archiveTo)}" min="${esc(archiveFrom)}" aria-label="To date">
      </div>` : ''}
    </div>`;
  }

  function invoiceArchiveKpisHTML() {
    const bounds = archiveRangeBounds();
    const inRange = archivedInvoices.filter(invoice => inDateRange(invoice, bounds));
    const saved = inRange.filter(invoice => invoiceKind(invoice) === 'saved');
    const notesInRange = inRange.filter(invoice => invoiceKind(invoice) === 'creditnote' && !isNoteCancelled(invoice));
    const debitsInRange = sumTotals(inRange.filter(invoice => invoiceKind(invoice) === 'debitnote' && !isNoteCancelled(invoice)));
    const creditedInRange = sumTotals(notesInRange) - debitsInRange;   // credit notes less debit notes
    const rangeLabel = (ARCHIVE_RANGES.find(([value]) => value === archiveRange) || [])[1] || 'All time';

    // This-month vs last-month always compares calendar months, independent of the selected period.
    const allSaved = archivedInvoices.filter(invoice => invoiceKind(invoice) === 'saved');
    const thisMonth = allSaved.filter(invoice => inDateRange(invoice, monthBounds(0)));
    const lastMonth = allSaved.filter(invoice => inDateRange(invoice, monthBounds(-1)));
    const allNotes = archivedInvoices.filter(invoice => invoiceKind(invoice) === 'creditnote' && !isNoteCancelled(invoice));
    const allDebits = archivedInvoices.filter(invoice => invoiceKind(invoice) === 'debitnote' && !isNoteCancelled(invoice));
    const thisTotal = sumTotals(thisMonth) - sumTotals(allNotes.filter(n => inDateRange(n, monthBounds(0)))) + sumTotals(allDebits.filter(n => inDateRange(n, monthBounds(0)))), lastTotal = sumTotals(lastMonth) - sumTotals(allNotes.filter(n => inDateRange(n, monthBounds(-1)))) + sumTotals(allDebits.filter(n => inDateRange(n, monthBounds(-1))));
    let trend = '<span class="kpi-trend is-flat">No sales last month to compare</span>';
    if (lastTotal > 0) {
      const pct = (thisTotal - lastTotal) / lastTotal * 100;
      trend = `<span class="kpi-trend ${pct >= 0 ? 'is-up' : 'is-down'}">${pct >= 0 ? '▲' : '▼'} ${Math.abs(pct).toFixed(1)}% vs last month</span>`;
    } else if (thisTotal > 0) {
      trend = '<span class="kpi-trend is-up">▲ New this month</span>';
    }

    const byCustomer = new Map();
    saved.forEach(invoice => {
      const name = String(invoice.customerName || '').trim();
      if (!name) return;
      const key = name.toLowerCase();
      const entry = byCustomer.get(key) || { name, total: 0, count: 0 };
      entry.total += +invoice.total || 0;
      entry.count += 1;
      byCustomer.set(key, entry);
    });
    notesInRange.forEach(note => { const entry = byCustomer.get(String(note.customerName || '').trim().toLowerCase()); if (entry) entry.total -= +note.total || 0; });
    const top = [...byCustomer.values()].sort((a, b) => b.total - a.total)[0];

    // Money owed: saved invoices not paid or part paid (in the selected period). Clicking it shows just those.
    const owing = saved.map(invoice => invoicePaymentState(invoice)).filter(info => info.due > 0);
    const overdueCount = saved.filter(invoice => invoiceDueInfo(invoice).overdue).length;
    const owedTotal = owing.reduce((sum, info) => sum + info.due, 0);
    const owedSelected = archiveTab === 'saved' && archivePayFilter === 'due';
    const owedCard = `<button type="button" class="kpi-card kpi-amber is-clickable ${owedSelected ? 'is-selected' : ''}" data-invoice-pay-kpi aria-pressed="${owedSelected}" title="${owedSelected ? 'Show all saved invoices again' : 'Show the invoices not paid or part paid'}">
        <span class="kpi-label">Money Owed</span>
        <span class="kpi-value">${rs(owedTotal)}</span>
        <span class="kpi-sub">${owing.length ? `${owing.length} invoice${owing.length === 1 ? '' : 's'} not paid or part paid` : 'Every invoice is paid'}</span>
        ${overdueCount ? `<span class="kpi-overdue" data-invoice-overdue-kpi role="link" title="Show only the overdue invoices">${overdueCount} overdue</span>` : ''}
      </button>`;
    const card = (cls, label, value, sub, attrs = '') => `<${attrs ? 'button type="button"' : 'div'} class="kpi-card ${cls}" ${attrs}>
        <span class="kpi-label">${label}</span>
        <span class="kpi-value">${value}</span>
        <span class="kpi-sub">${sub}</span>
      </${attrs ? 'button' : 'div'}>`;

    return [
      card('kpi-blue', 'Total Invoiced', rs(sumTotals(saved) - creditedInRange), `${saved.length} saved invoice${saved.length === 1 ? '' : 's'} · ${esc(rangeLabel)}${creditedInRange > 0 ? ` · less ${rs(creditedInRange)} credit notes` : creditedInRange < 0 ? ` · plus ${rs(-creditedInRange)} debit notes` : ''}`),
      card('kpi-green', "This Month's Sales", rs(thisTotal), `${trend}`),
      card('kpi-violet', 'Average Invoice Value', rs(saved.length ? sumTotals(saved) / saved.length : 0), saved.length ? 'Per saved invoice' : 'No saved invoices'),
      card('kpi-rose', 'Top Customer', top ? esc(top.name) : '—', top ? `${rs(top.total)} · ${top.count} invoice${top.count === 1 ? '' : 's'}` : 'No customer data yet'),
      owedCard
    ].join('');
  }

  function refreshInvoiceArchive() {
    const set = (selector, html) => { const el = $(selector); if (el) el.innerHTML = html; };
    set('#invoiceArchiveKpis', invoiceArchiveKpisHTML());
    set('#invoiceArchiveTabs', invoiceArchiveTabsHTML());
    set('#invoiceArchiveCheck', savedInvoiceCheckHTML());
    set('#invoiceArchiveResults', invoiceArchiveResultsHTML());
  }

  // The E-way Bills tab is for a business that charges GST (the e-way bill code is in eway.js).
  const ewayTabOn = () => typeof ewayTabEntries === 'function' && businessTaxMode() === 'gst';

  function invoiceArchiveTabsHTML() {
    const bounds = archiveRangeBounds();
    const inTab = (invoice, tabKey) => invoiceKind(invoice) === tabKey || (tabKey === 'saved' && invoiceKind(invoice) === 'cancelled');
    const count = status => archivedInvoices.filter(invoice => inTab(invoice, status) && inDateRange(invoice, bounds)).length;
    const tab = (key, label, number = count(key)) => `<button type="button" class="archive-tab ${archiveTab === key ? 'is-active' : ''}" role="tab" aria-selected="${archiveTab === key}" data-archive-tab="${key}">${label}<span class="archive-tab-count">${number}</span></button>`;
    if (archiveTab === 'eway' && !ewayTabOn()) archiveTab = 'saved';
    return `<div class="archive-tabs" role="tablist" aria-label="Invoice type">${tab('saved', 'Saved Invoices')}${ewayTabOn() ? tab('eway', 'E-way Bills', ewayNeededCount(invoice => inDateRange(invoice, bounds))) : ''}${tab('draft', 'Draft Invoices')}${tab('quotation', 'Quotations')}${tab('creditnote', 'Credit Notes')}${tab('debitnote', 'Debit Notes')}</div>`;
  }

  /* ---------- saved-invoice check: invoices saved before the fixes for the test report ----------
     Lists saved invoices that may have been issued wrongly. Nothing is changed automatically. */
  function savedInvoiceIssues(record) {
    const snap = record.snapshot || {};
    const issues = [];
    const stateName = code => (STATES.find(([c]) => c === code) || [])[1] || code;
    const sellerState = String(snap.seller?.state || '');
    const pos = String(snap.meta?.pos || '');
    const gstState = String(snap.customer?.gstin || '').trim().slice(0, 2);
    const charged = sellerState && pos && sellerState === pos ? 'CGST + SGST' : 'IGST';
    if (STATES.some(([c]) => c === gstState) && sellerState) {
      const due = gstState === sellerState ? 'CGST + SGST' : 'IGST';
      if (due !== charged) issues.push(`Wrong tax type: charged ${charged}, but the customer's GSTIN is from ${stateName(gstState)}, so ${due} was due.`);
    }
    if (!pos) issues.push('No place of supply, so IGST was charged.');
    if (!String(record.invoiceDate || '').trim()) issues.push('No invoice date, so it is left out of date-based reports.');
    const named = (snap.items || []).filter(item => String(item.name || '').trim());
    if (!named.length || !(+record.total > 0)) issues.push('No items, or a total of ₹0.');
    else if (named.some(item => !(+item.qty > 0))) issues.push('An item has no quantity.');
    const date = String(snap.meta?.date || record.invoiceDate || ''), dueDate = String(snap.meta?.due || '');
    if (date && dueDate && dueDate < date) issues.push('The due date is before the invoice date.');
    return issues;
  }

  function savedInvoiceCheckHTML() {
    if (archiveTab !== 'saved') return '';
    const flagged = archivedInvoices.map((record, index) => ({ record, index }))
      .filter(({ record }) => record.status === 'saved')
      .map(entry => ({ ...entry, issues: savedInvoiceIssues(entry.record) }))
      .filter(entry => entry.issues.length);
    if (!flagged.length) return '';
    const rows = flagged.map(({ record, index, issues }) => `<li class="invoice-check-row">
        <div><strong>${esc(record.invoiceNo || 'No number')}</strong> · ${esc(record.customerName || 'No customer')}${record.invoiceDate ? ` · ${esc(dt(record.invoiceDate))}` : ''}
          <ul class="invoice-check-issues">${issues.map(issue => `<li>${esc(issue)}</li>`).join('')}</ul></div>
        <button type="button" class="btn btn-sm btn-outline-primary" data-invoice-view="${index}">View</button>
      </li>`).join('');
    return `<details class="invoice-check">
      <summary><span class="invoice-check-title">⚠ ${flagged.length} saved ${flagged.length === 1 ? 'invoice needs' : 'invoices need'} a look</span><span class="invoice-check-hint">Tap to see which and why</span></summary>
      <p class="invoice-check-note">These were saved before the app checked for these mistakes. Nothing has been changed. To correct one, create it again on Generate Invoice with the same invoice number and save it: the app asks before it replaces the saved one. For an invoice already sent to a customer, ask your accountant whether a credit note is needed.</p>
      <ul class="invoice-check-list">${rows}</ul>
    </details>`;
  }

  function invoiceArchiveHTML() {
    if (archiveTab === 'eway' && !ewayTabOn()) archiveTab = 'saved';
    return `${invoiceCsvHandle ? '' : '<div class="alert alert-warning" role="status">Connect Database to load and manage saved invoices.</div>'}
      ${invoiceArchiveFilterHTML()}
      <div class="kpi-grid" id="invoiceArchiveKpis">${invoiceArchiveKpisHTML()}</div>
      <div id="invoiceArchiveTabs">${invoiceArchiveTabsHTML()}</div>
      <div id="invoiceArchiveCheck">${savedInvoiceCheckHTML()}</div>
      <div class="invoice-archive-heading">
        <div>
          <strong>${archiveTab === 'eway' ? 'E-way bills' : archiveTab === 'draft' ? 'Draft invoices' : archiveTab === 'quotation' ? 'Quotations' : archiveTab === 'creditnote' ? 'Credit notes' : archiveTab === 'debitnote' ? 'Debit notes' : 'Saved invoices'}</strong>
          <div class="form-text">${archiveTab === 'eway' ? 'Saved invoices with goods. For the portal file, each invoice needs its places, distance and vehicle: press Details to fill them in. Some goods and short moves may not need an e-way bill, and some states have their own limit.' : archiveTab === 'creditnote' ? 'A credit note reduces a saved invoice: goods returned, a wrong rate, or a discount after the sale.' : archiveTab === 'debitnote' ? 'A debit note adds to a saved invoice: a rate that was too low, or an item or quantity that was not billed.' : archiveTab === 'quotation' ? 'Search by quotation number (for example QTN/25-26/001) or customer name.' : 'Search by invoice number (for example INV/25-26/0001) or customer name.'}</div>
        </div>
        <div class="customer-directory-tools ${archiveTab === 'eway' ? 'eway-tools' : ''}">
          <label class="visually-hidden" for="invoiceArchiveSearch">Search invoices</label>
          <div class="directory-search-control invoice-archive-search-control">
            <input class="form-control form-control-sm invoice-archive-search" id="invoiceArchiveSearch" type="search" data-invoice-search value="${esc(archiveSearch)}" placeholder="Type invoice number or customer name">
            <svg class="directory-search-icon" viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.5"></circle><path d="m10.5 10.5 3 3"></path></svg>
          </div>
          ${archiveTab === 'creditnote' ? '<button type="button" class="btn btn-primary directory-add-btn" data-credit-note-new="">+ Credit note</button>' : archiveTab === 'debitnote' ? '<button type="button" class="btn btn-primary directory-add-btn" data-debit-note-new="">+ Debit note</button>' : ''}
          ${archiveTab === 'eway' ? `<select class="form-select form-select-sm customer-filter-select invoice-pay-filter" data-eway-filter aria-label="E-way bill status">${EWAY_FILTERS.map(([value, label]) => `<option value="${value}" ${ewayTabFilter === value ? 'selected' : ''}>${label}</option>`).join('')}</select><button type="button" class="btn btn-primary btn-sm eway-bulk-btn" data-eway-download-picked ${ewayPicked.size ? '' : 'disabled'} title="A file for the e-way bill portal">Download file for the portal <span class="eway-picked-count" data-eway-picked-count>${ewayPicked.size ? `${ewayPicked.size} ticked` : ''}</span></button>` : ''}
          ${archiveTab === 'saved' ? `<select class="form-select form-select-sm customer-filter-select invoice-pay-filter" data-invoice-pay-filter aria-label="Payment status">${ARCHIVE_PAY_FILTERS.map(([value, label]) => `<option value="${value}" ${archivePayFilter === value ? 'selected' : ''}>${label}</option>`).join('')}</select>` : ''}
        </div>
      </div>
      <div id="invoiceArchiveStatus" class="customer-import-status" role="status" aria-live="polite"></div>
      <div id="invoiceArchiveResults">${invoiceArchiveResultsHTML()}</div>`;
  }

  const INVOICE_SORT_VALUES = {
    payment: r => paymentSortValue(r.invoice),   // most owed first
    balance: r => balanceSortValue(r.invoice),
    invoiceNo: r => String(r.invoice.invoiceNo || '').toLowerCase(),
    customerName: r => String(r.invoice.customerName || '').toLowerCase(),
    total: r => +r.invoice.total || 0,
    invoiceDate: r => String(r.invoice.invoiceDate || '')
  };

  // E-way Bills tab: saved invoices with goods, newest first, with what the portal file still needs.
  function ewayTabResultsHTML() {
    const query = archiveSearch.trim().toLowerCase();
    const bounds = archiveRangeBounds();
    const entries = ewayTabEntries(ewayTabFilter, record => inDateRange(record, bounds)
      && (!query || String(record.invoiceNo || '').toLowerCase().includes(query) || String(record.customerName || '').toLowerCase().includes(query)))
      .sort((a, b) => b.index - a.index);
    const pagination = directoryPagination.invoice;
    pagination.page = Math.min(pagination.page, Math.max(1, Math.ceil(entries.length / pagination.pageSize)));
    const startIndex = (pagination.page - 1) * pagination.pageSize;
    const rows = entries.length ? entries.slice(startIndex, startIndex + pagination.pageSize).map(({ record, index, state }) => {
      const built = ewayBuildSafe(record);
      const ready = built.problems.length === 0;
      const status = state === 'done' ? `<span class="eway-ok">Done · ${esc(record.snapshot.eway.no)}</span>`
        : state === 'below' ? '<span class="eway-below">Below the limit</span>'
        : ready ? '<span class="eway-ok">Ready for the file</span>'
        : `<span class="eway-bad" title="${esc(built.problems.join(' '))}">Details missing</span><small class="eway-why">${esc(built.problems[0])}${built.problems.length > 1 ? ` <span class="eway-more">and ${built.problems.length - 1} more</span>` : ''}</small>`;
      return `<tr>
          <td class="eway-pick-cell"><input type="checkbox" class="form-check-input" data-eway-pick="${esc(record.invoiceNo)}" ${ready ? '' : 'disabled'} ${ewayPicked.has(record.invoiceNo) ? 'checked' : ''} aria-label="Tick for the portal file"></td>
          <td class="invoice-number-cell">${displayInvoiceNo(record)}</td>
          <td>${esc(record.customerName)}</td>
          <td>${rs(record.total)}</td>
          <td class="eway-status-cell">${status}</td>
          <td class="invoice-date-cell">${esc(dt(record.invoiceDate))}</td>
          <td class="directory-row-actions"><div class="invoice-archive-actions"><button type="button" class="btn btn-sm btn-outline-primary" data-eway-details="${index}">Details</button><button type="button" class="btn btn-sm btn-outline-secondary" data-invoice-view="${index}">View</button></div></td>
        </tr>`;
    }).join('') : `<tr><td colspan="7" class="customer-directory-empty">${query || archiveRange !== 'all' ? 'No invoices match your search or selected period.' : ewayTabFilter === 'needed' ? 'No saved invoice needs an e-way bill right now.' : ewayTabFilter === 'done' ? 'No invoice has an e-way bill number saved yet.' : 'No invoice with goods is below the limit.'}</td></tr>`;
    return `${ewayTabFilter === 'below' ? '<div class="eway-below-note" role="note">Invoices going in one vehicle together may add up to more than the limit. For goods going to another state the transporter then has to make an e-way bill, so tell them. Goods sent to another state for job work need an e-way bill whatever the value. Check the rules in your state.</div>' : ''}<div class="customer-directory-table-wrap">
      <table class="table table-sm table-striped table-hover table-bordered align-middle customer-directory-table eway-tab-table">
        <thead class="table-light"><tr><th scope="col"><span class="visually-hidden">Tick</span></th><th scope="col">Invoice No.</th><th scope="col">Customer Name</th><th scope="col">Total Amount</th><th scope="col">E-way bill</th><th scope="col">Invoice Date</th><th scope="col">Actions</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
    ${directoryPaginationHTML('invoice', entries.length)}`;
  }

  function invoiceArchiveResultsHTML() {
    if (archiveTab === 'eway' && ewayTabOn()) return ewayTabResultsHTML();
    const query = archiveSearch.trim().toLowerCase();
    const bounds = archiveRangeBounds();
    const filtered = archivedInvoices.map((invoice, index) => ({ invoice, index }))
      .filter(({ invoice }) => invoiceKind(invoice) === archiveTab || (archiveTab === 'saved' && invoiceKind(invoice) === 'cancelled'))
      .filter(({ invoice }) => inDateRange(invoice, bounds))
      .filter(({ invoice }) => !query
        || invoice.invoiceNo.toLowerCase().includes(query)
        || invoice.customerName.toLowerCase().includes(query))
      .filter(({ invoice }) => {
        if (archiveTab !== 'saved' || archivePayFilter === 'all') return true;
        if (archivePayFilter === 'cancelled' || invoice.status === 'cancelled') return archivePayFilter === 'cancelled' && invoice.status === 'cancelled';
        const state = invoicePaymentState(invoice).state;
        if (archivePayFilter === 'overdue') return invoiceDueInfo(invoice).overdue;
        if (archivePayFilter === 'paid') return state === 'paid' || state === 'credited';
        return archivePayFilter === 'due' ? state !== 'paid' && state !== 'credited' : state === archivePayFilter;
      });
    // No column chosen: the newest first (invoices.csv keeps them oldest first, so a new invoice is the last row there).
    if (!tableSort.invoice.key) filtered.sort((a, b) => b.index - a.index);
    else applyTableSort('invoice', filtered, INVOICE_SORT_VALUES);
    const pagination = directoryPagination.invoice;
    pagination.page = Math.min(pagination.page, Math.max(1, Math.ceil(filtered.length / pagination.pageSize)));
    const startIndex = (pagination.page - 1) * pagination.pageSize;
    const showPayment = archiveTab === 'saved';   // drafts and quotations have no payment status
    const rows = filtered.length
      ? filtered.slice(startIndex, startIndex + pagination.pageSize).map(({ invoice, index }, position) => `<tr${invoice.status === 'cancelled' || isNoteCancelled(invoice) ? ' class="row-cancelled"' : ''}>
          <th scope="row" class="directory-row-number">${startIndex + position + 1}</th>
          <td class="invoice-number-cell">${invoice.status === 'cancelled' || isNoteCancelled(invoice) ? `<s>${displayInvoiceNo(invoice)}</s> <span class="badge cancelled-badge">CANCELLED</span>` : displayInvoiceNo(invoice)}${invoice.status === 'quotation' && invoice.snapshot?.convertedTo ? ` <span class="badge text-bg-success" title="Converted to invoice ${esc(invoice.snapshot.convertedTo)}">Invoiced</span>` : ''}${invoice.status === 'creditnote' ? `<div class="cn-against">Against ${esc(invoice.snapshot?.creditNote?.against || '')}</div><div class="cn-against cn-reason">${esc(invoice.snapshot?.creditNote?.reasonText || '')}</div>` : ''}</td>
          <td>${esc(invoice.customerName)}</td>
          <td>${invoice.status === 'cancelled' ? `<s class="text-muted">${rs(invoice.total)}</s>` : rs(invoice.total)}</td>
          ${showPayment ? `<td class="invoice-payment-cell"><div class="pay-cell">${paymentCellHTML(invoice, index)}</div></td><td class="invoice-balance-cell">${balanceCellHTML(invoice)}</td>` : ''}
          <td class="invoice-date-cell">${esc(dt(invoice.invoiceDate))}</td>
          <td class="directory-row-actions">
            <div class="invoice-archive-actions">
              <button type="button" class="btn btn-sm btn-outline-primary" data-invoice-view="${index}">View</button>
              ${invoice.status === 'saved' || (isNoteRecord(invoice) && !isNoteCancelled(invoice)) ? `<button type="button" class="btn btn-sm btn-outline-danger" data-invoice-cancel="${index}" title="A numbered document cannot be deleted. Cancel it instead: the number is kept.">Cancel</button>` : invoice.status === 'cancelled' || isNoteCancelled(invoice) ? `<button type="button" class="btn btn-sm btn-outline-success" data-invoice-restore="${index}" title="Bring this invoice back (its payments come back too).">Restore</button>` : ''}
              ${invoice.status === 'draft' ? '' : `<button type="button" class="btn btn-sm btn-outline-secondary" data-invoice-share="${index}">Share</button>`}
              ${canDeleteRecord(invoice) ? `<button type="button" class="btn btn-sm btn-outline-danger" data-invoice-delete="${index}">Delete</button>` : ''}
              ${SHOW_TEST_TOOLS && !canDeleteRecord(invoice) ? `<button type="button" class="btn btn-sm btn-outline-danger test-delete-btn" data-invoice-delete="${index}" data-test="1" title="For testing only: delete this numbered document for good. Removed before production." aria-label="Delete (testing only)">🗑</button>` : ''}
            </div>
          </td>
        </tr>`).join('')
      : `<tr><td colspan="${showPayment ? 8 : 6}" class="customer-directory-empty">${archiveTab === 'saved' && archivePayFilter !== 'all' && !query ? (archivePayFilter === 'overdue' ? 'No overdue invoices in this period.' : archivePayFilter === 'due' || archivePayFilter === 'notpaid' ? 'No unpaid invoices in this period. Everything is paid.' : 'No invoices with this payment status in this period.') : query || archiveRange !== 'all' ? 'No invoices match your search or selected period.' : archiveTab === 'draft' ? 'No draft invoices yet. Use Invoice Actions, then Save as Draft on the invoice page.' : archiveTab === 'quotation' ? 'No quotations yet. Turn on the Quotation switch on the Generate Invoice page, then save.' : archiveTab === 'creditnote' ? 'No credit notes yet. Use + Credit note, or open a saved invoice and choose Credit note.' : 'No invoices saved yet. Use Invoice Actions, then Save & Print Invoice on the invoice page.'}</td></tr>`;
    return `<div class="customer-directory-table-wrap">
      <table class="table table-sm table-striped table-hover table-bordered align-middle customer-directory-table invoice-archive-table ${showPayment ? 'has-payment' : ''} ${archiveTab === 'creditnote' ? 'is-creditnote' : ''}">
        <colgroup>
          <col class="invoice-row-number-column">
          <col class="invoice-number-column">
          <col class="invoice-customer-column">
          <col class="invoice-total-column">
          ${showPayment ? '<col class="invoice-payment-column"><col class="invoice-balance-column">' : ''}
          <col class="invoice-date-column">
          <col class="invoice-actions-column">
        </colgroup>
        <thead class="table-light"><tr><th scope="col">#</th>${sortHeader('invoice', 'invoiceNo', archiveTab === 'quotation' ? 'Quotation No.' : archiveTab === 'creditnote' ? 'Credit Note No.' : archiveTab === 'debitnote' ? 'Debit Note No.' : 'Invoice No.')}${sortHeader('invoice', 'customerName', 'Customer Name')}${sortHeader('invoice', 'total', 'Total Amount')}${showPayment ? sortHeader('invoice', 'payment', 'Payment') + sortHeader('invoice', 'balance', 'Balance due') : ''}${sortHeader('invoice', 'invoiceDate', archiveTab === 'quotation' ? 'Quotation Date' : archiveTab === 'creditnote' ? 'Credit Note Date' : archiveTab === 'debitnote' ? 'Debit Note Date' : 'Invoice Date')}<th scope="col">Actions</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
    ${directoryPaginationHTML('invoice', filtered.length)}`;
  }

  async function saveCurrentInvoiceToArchive(invoiceStatus = 'saved') {
    const isQuote = isQuotation();
    const isDraftSave = invoiceStatus === 'draft';
    if (isQuote && !isDraftSave) invoiceStatus = 'quotation';   // quotations are stored in invoices.csv with their own status
    const docWord = isQuote ? 'quotation' : 'invoice';
    const status = $('#invoiceSaveStatus');
    status.textContent = '';
    status.className = 'invoice-save-status no-print';
    if (!invoiceCsvHandle) {
      showCsvHelp('all', `Connect the database, including invoices.csv, before saving ${docWord === 'invoice' ? 'an' : 'a'} ${docWord}.`);
      return false;
    }

    if (!isQuote && !isDraftSave && clampStockQuantities().length) {   // never save an invoice that sells more than the stock
      render();
      return false;
    }

    const problem = isDraftSave ? '' : invoiceSaveProblem(S, docWord);
    if (problem) {   // checked before the number is used, so a refused invoice never takes up a number
      status.classList.add('text-danger');
      status.textContent = `${problem} The ${docWord} was not saved.`;
      return false;
    }

    if (!isQuote && !isDraftSave && S.watermark === 'partpaid') {
      const received = partPaidAmount();
      if (!(received > 0)) {
        status.classList.add('text-danger');
        status.textContent = 'Enter the amount received (beside Part paid), or choose Not paid. The invoice was not saved.';
        $('[data-part-amount]')?.focus();
        return false;
      }
      if (received >= money2(calc().total - currentCreditApplied())) { S.watermark = 'paid'; save(); }   // all of it was received (after the customer's credit)
    }

    if (!isDraftSave && !S.meta.pos) syncPlaceOfSupply();
    if (!isDraftSave && !S.meta.pos) {
      status.classList.add('text-danger');
      status.textContent = `Choose the Place of Supply under Invoice details (or add your state in Seller Info) before saving this ${docWord}. It decides between CGST + SGST and IGST.`;
      return false;
    }

    // A draft is saved without a number. It is numbered later, when it is saved and printed from the draft.
    if (isDraftSave) {
      const draftId = S.draftId || newDraftId();
      const draftRecord = {
        invoiceNo: '',
        customerName: String(S.customer.name || '').trim(),
        total: calc().total,
        invoiceDate: String(S.meta.date || ''),
        status: 'draft',
        snapshot: { ...structuredClone(S), draftId, watermark: 'draft', paper: invoicePaper(), meta: { ...structuredClone(S.meta), no: '' } }   // a saved draft is stamped DRAFT automatically
      };
      const draftArchive = [...archivedInvoices];
      const draftIndex = draftArchive.findIndex(item => item.snapshot?.draftId === draftId);
      if (draftIndex >= 0) draftArchive[draftIndex] = draftRecord; else draftArchive.push(draftRecord);
      try {
        await persistInvoiceArchive(draftArchive);
        S.draftId = draftId;   // saving the same draft again updates it instead of adding another
        showInvoiceToast(`Draft ${docWord} saved. It gets its ${docWord} number when you save and print it.`);
        return true;
      } catch (error) {
        console.error('Could not save the draft.', error);
        status.classList.add('text-danger');
        status.textContent = error.message || 'Could not save this draft.';
        return false;
      }
    }

    const invoiceNo = String(S.meta.no || '').trim();
    if (!invoiceNo) {
      status.classList.add('text-danger');
      status.textContent = `Enter ${docWord === 'invoice' ? 'an' : 'a'} ${docWord} number before saving this ${docWord}.`;
      return false;
    }
    if (!isQuote) {
      const lock = filedBlockMessage(S.meta.date, 'saving an invoice with this date');
      if (lock) { status.classList.add('text-danger'); status.textContent = lock; return false; }
    }
    const matchesInvoiceNo = invoice => invoice.status !== 'draft' && invoice.invoiceNo.trim().toLowerCase() === invoiceNo.toLowerCase();
    const existingIndex = archivedInvoices.findIndex(matchesInvoiceNo);
    const isOverride = existingIndex !== -1;
    const existingWasDraft = isOverride && isQuote && archivedInvoices[existingIndex].status === 'quotation';
    if (isOverride && !isQuote) {
      const existing = archivedInvoices[existingIndex];
      const notes = existing.status === 'saved' ? [...creditNotesFor(invoiceNo), ...debitNotesFor(invoiceNo)] : [];
      const stop = existing.status === 'cancelled'
        ? `Invoice ${invoiceNo} is cancelled, so its number cannot be used again. Start a new invoice.`
        : existing.status === 'creditnote' || existing.status === 'debitnote' ? `${invoiceNo} is a ${existing.status === 'debitnote' ? 'debit' : 'credit'} note number. Use a different invoice number.`
          : notes.length ? `Invoice ${invoiceNo} has credit or debit note${notes.length === 1 ? '' : 's'} ${notes.map(n => n.invoiceNo).join(', ')}, so it cannot be changed. Make another credit or debit note for any further correction.` : '';
      const stopFiled = !stop && existing.status === 'saved' ? filedBlockMessage(existing.invoiceDate, 'changing this invoice') : '';
      if (stop || stopFiled) {
        status.classList.add('text-danger');
        status.textContent = stop || stopFiled;
        return false;
      }
    }
    // Replacing a finalised (saved) invoice needs confirmation; saving a quotation over itself does not.
    if (isOverride && !existingWasDraft && !await confirmInvoiceOverride(invoiceNo, invoiceStatus, existingIndex)) return false;
    const record = {
      invoiceNo,
      customerName: String(S.customer.name || '').trim(),
      total: calc().total,
      invoiceDate: String(S.meta.date || ''),
      status: invoiceStatus,
      snapshot: { ...structuredClone(S), paper: invoicePaper(), ...(!isQuote && (S.watermark === 'paid' || S.watermark === 'partpaid') ? { payMode: S.payMode || defaultPayMode() } : {}), ...(!isQuote && S.watermark === 'partpaid' ? { paidAmount: partPaidAmount() } : {}), ...(!isQuote && invoiceStatus === 'saved' && currentCreditApplied() > 0 ? { creditUsed: currentCreditApplied() } : { creditUsed: 0 }) }
    };
    delete record.snapshot.history;
    if (isOverride && !isQuote && archivedInvoices[existingIndex].status === 'saved') {
      // The issued invoice is kept as an earlier version (pictures are not copied; they come from the current one).
      const old = archivedInvoices[existingIndex];
      const oldSnap = structuredClone(old.snapshot || {});
      const history = Array.isArray(oldSnap.history) ? oldSnap.history : [];
      delete oldSnap.history;
      if (oldSnap.seller) delete oldSnap.seller.logo;
      if (oldSnap.sign) delete oldSnap.sign.sig;
      record.snapshot.history = [...history, { replacedAt: new Date().toISOString(), total: old.total, invoiceDate: old.invoiceDate, customerName: old.customerName, snapshot: oldSnap }].slice(-10);
    }
    const updatedArchive = archivedInvoices.filter(invoice => !matchesInvoiceNo(invoice));
    if (isOverride) updatedArchive.splice(Math.min(existingIndex, updatedArchive.length), 0, record);
    else updatedArchive.push(record);
    if (!isQuote && invoiceStatus === 'saved' && S.quoteRef) {
      const quoteRecord = updatedArchive.find(invoice => invoice.status === 'quotation' && invoice.invoiceNo === S.quoteRef);
      if (quoteRecord) quoteRecord.snapshot = { ...quoteRecord.snapshot, convertedTo: invoiceNo };
    }
    try {
      await persistInvoiceArchive(updatedArchive);
      noteInvoiceNumberUsed(invoiceNo);
      if (!isQuote && invoiceStatus === 'saved') {   // "Paid" records the payment; "Not paid" takes the automatic one away
        try { await syncAutoPayment(record); render(); } catch (error) { console.error('The invoice was saved, but its payment could not be recorded.', error); showToast(`Invoice ${invoiceNo} was saved, but its payment could not be recorded: ${error.message}`, { type: 'error' }); }
      }
      if (isQuote) {
        showInvoiceToast(`Quotation ${invoiceNo} was saved.`);
      } else if (isOverride) {
        showInvoiceToast(`Invoice ${invoiceNo} is already saved. The previous saved invoice has been overridden.`);
      } else {
        status.classList.add('text-success');
        status.textContent = `Invoice ${invoiceNo} saved to invoices.csv.`;
      }
      return true;
    } catch (error) {
      console.error('Could not save invoice to the archive.', error);
      status.classList.add('text-danger');
      status.textContent = error.message || 'Could not save this invoice.';
      return false;
    }
  }

  let overrideExistingIndex = -1;
  function confirmInvoiceOverride(invoiceNo, status = 'saved', existingIndex = -1) {
    const issued = archivedInvoices[existingIndex]?.status === 'saved';
    overrideExistingIndex = issued ? existingIndex : -1;
    $('#btnOverrideToCreditNote').hidden = !issued;
    $('#invoiceOverrideTitle').textContent = issued ? 'Change an issued invoice?' : 'Override saved invoice?';
    $('#btnConfirmInvoiceOverride').textContent = issued ? 'Save over it anyway' : 'Yes, Override';
    $('#invoiceOverrideMessage').innerHTML = status === 'draft'
      ? `Invoice ${esc(invoiceNo)} is already saved. Saving it as a draft will replace the saved invoice with the current details and move it to the Draft tab. Continue?`
      : issued
        ? `<p>Invoice <b>${esc(invoiceNo)}</b> is already saved. Once an invoice is given to the customer, GST rules expect a correction to be made with a <b>credit note</b>, not by changing the invoice.</p>
           <ul class="override-list"><li>Goods returned, a wrong rate, or a discount after the sale: make a <b>credit note</b>.</li><li>Saved by mistake: <b>cancel</b> the invoice (View, then Cancel invoice).</li></ul>
           <p class="mb-0 text-muted small">If you save over it anyway, the earlier version is kept. You can see it from View All Invoices → View.</p>`
        : `Invoice ${esc(invoiceNo)} is already saved. Do you want to override the previously saved invoice with the current details?`;
    return new Promise(resolve => {
      pendingInvoiceOverrideResolve = resolve;
      bootstrap.Modal.getOrCreateInstance($('#invoiceOverrideModal')).show();
    });
  }

  function resolveInvoiceOverride(confirmed) {
    if (!pendingInvoiceOverrideResolve) return;
    const resolve = pendingInvoiceOverrideResolve;
    pendingInvoiceOverrideResolve = null;
    resolve(confirmed);
  }

  function showInvoiceToast(message) {
    const failed = /could not|couldn't|cannot|can't|failed|not valid|unable|already used|is no longer|enter /i.test(String(message));
    showToast(message, { type: failed ? 'error' : 'success' });
  }

  async function saveArchivePreviewEditsAndPrint(status = 'saved') {
    // Editing a draft, or finalising it straight from its read-only preview.
    if (!archivePreviewInvoice || (!archivePreviewEditing && archivePreviewInvoice.status !== 'draft')) return;
    if (!invoiceCsvHandle) {
      showCsvHelp('all', 'Connect the database, including invoices.csv, before saving this invoice.');
      return;
    }
    const isQuote = isQuotation();
    const finalising = archivePreviewInvoice.status === 'draft' && status === 'saved';
    const problem = status === 'saved' ? invoiceSaveProblem({ ...S, meta: { ...S.meta, date: S.meta.date || todayISO() } }, isQuote ? 'quotation' : 'invoice') : '';
    if (problem) {
      showInvoicePreviewSaveError(problem);
      return;
    }
    if (status === 'saved' && !S.meta.pos) syncPlaceOfSupply();
    if (status === 'saved' && !S.meta.pos) {
      showInvoicePreviewSaveError('Choose the Place of Supply before saving. It decides between CGST + SGST and IGST.');
      return;
    }
    const recordIndex = recordIndexOf(archivePreviewInvoice);
    if (recordIndex < 0) {
      showInvoicePreviewSaveError(`This ${isQuote ? 'quotation' : 'invoice'} is no longer in the saved list.`);
      return;
    }

    let invoiceNo = '';
    if (finalising) {
      // The draft gets the next free number and today's date only now, and goes to the end of the list.
      const today = todayISO();
      S.meta.date = today;
      if (isQuote && (!S.meta.valid || S.meta.valid < today)) S.meta.valid = addDays(today, QUOTE_VALID_DAYS);
      invoiceNo = nextInvoiceNumber(today, { quote: isQuote });
      S.meta.no = invoiceNo;
      delete S.draftId;
      if (S.watermark === 'draft') S.watermark = '';   // a finished invoice should not carry the DRAFT stamp
    } else {
      S.meta.no = '';
      S.watermark = 'draft';
      S.draftId = S.draftId || archivePreviewInvoice.snapshot?.draftId || newDraftId();
    }

    const updatedRecord = {
      invoiceNo,
      customerName: String(S.customer.name || '').trim(),
      total: calc().total,
      invoiceDate: String(S.meta.date || ''),
      status: finalising ? (isQuote ? 'quotation' : 'saved') : 'draft',
      snapshot: { ...structuredClone(S), paper: invoicePaper() }
    };
    const updatedArchive = archivedInvoices.filter((_, index) => index !== recordIndex);
    if (finalising) updatedArchive.push(updatedRecord);
    else updatedArchive.splice(recordIndex, 0, updatedRecord);
    try {
      await persistInvoiceArchive(updatedArchive);
      if (finalising) noteInvoiceNumberUsed(invoiceNo);
      archivePreviewInvoice = updatedRecord;
      updateArchivePreviewHeader(updatedRecord);
      $('#invoicePreviewSaveStatus').hidden = true;
      setArchivePreviewEditing(false);
      showInvoiceToast(finalising ? `${isQuote ? 'Quotation' : 'Invoice'} ${invoiceNo} was saved.` : `Draft ${isQuote ? 'quotation' : 'invoice'} was updated in invoices.csv.`);
      if (finalising) {
        archiveTab = isQuote ? 'quotation' : 'saved';
        printCurrentInvoice();
      }
    } catch (error) {
      console.error('Could not update the archived invoice.', error);
      showInvoicePreviewSaveError(error.message || 'Could not save this invoice.');
    }
  }

  function showInvoicePreviewSaveError(message) {
    const status = $('#invoicePreviewSaveStatus');
    status.textContent = message;
    status.hidden = false;
  }

  // Drafts and quotations have no GST number, so they can be deleted. A saved invoice, a cancelled one and a credit note keep their number (GST Rule 46: consecutive numbers).
  function canDeleteRecord(record) { return record?.status === 'draft' || record?.status === 'quotation'; }
  async function deleteArchivedInvoice(index, testOnly = false) {
    const invoice = archivedInvoices[index];
    if (!invoice || !(canDeleteRecord(invoice) || (SHOW_TEST_TOOLS && testOnly))) return;
    try {
      await persistInvoiceArchive(archivedInvoices.filter((_, invoiceIndex) => invoiceIndex !== index));
      const entry = addToTrash('invoice', `${invoiceLabel(invoice)}${invoice.customerName ? ` · ${invoice.customerName}` : ''}`, invoice, index);
      openEditor('invoiceArchive');
      offerUndo(entry, `${invoiceLabel(invoice)} was deleted.`);
    } catch (error) {
      console.error('Could not delete the archived invoice.', error);
      const status = $('#invoiceArchiveStatus');
      status.className = 'customer-import-status error';
      status.textContent = error.message || 'Could not delete this invoice.';
    }
  }


  /* ---------- trash: deleted invoices, customers and items can be brought back ---------- */
  const TRASH_KEY = 'invoicegen_trash_v1', TRASH_DAYS = 30, TRASH_MAX = 300, DAY_MS = 86400000;
  const TRASH_KINDS = [['invoice', 'Invoices'], ['customer', 'Customers'], ['item', 'Items']];
  let trashTab = 'invoice';

  function loadTrash() {
    try {
      const list = JSON.parse(localStorage.getItem(TRASH_KEY) || '[]');
      const cutoff = Date.now() - TRASH_DAYS * DAY_MS;
      return Array.isArray(list) ? list.filter(entry => entry && entry.data && entry.deletedAt > cutoff) : [];
    } catch (error) { return []; }
  }
  function saveTrash(list) {
    try { localStorage.setItem(TRASH_KEY, JSON.stringify(list.slice(-TRASH_MAX))); return true; } catch (error) { console.warn('Could not save the trash.', error); return false; }
  }
  function updateTrashBadge() {
    const badge = $('#trashCount');
    if (!badge) return;
    const count = loadTrash().length;
    badge.textContent = String(count);
    badge.hidden = !count;
  }
  function addToTrash(kind, label, data, index = null, batch = null) {
    const entry = { index, batch, id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`, kind, label, deletedAt: Date.now(), data: structuredClone(data) };
    saveTrash([...loadTrash(), entry]);
    updateTrashBadge();
    return entry;
  }
  function dropFromTrash(id) {
    saveTrash(loadTrash().filter(entry => entry.id !== id));
    updateTrashBadge();
  }
  // Shows "… deleted. Undo" for a few seconds right after a delete.
  function offerUndo(entry, message) {
    showToast(message, { type: 'info', duration: 9000, action: { label: 'Undo', run: () => restoreFromTrash(entry.id) } });
  }

  // Puts the item back where it was in the list (or at the end if the list is now shorter).
  const insertAt = (list, item, index) => { const copy = [...list]; copy.splice(Number.isInteger(index) ? Math.min(Math.max(index, 0), copy.length) : copy.length, 0, item); return copy; };

  async function restoreFromTrash(id) {
    const entry = loadTrash().find(item => item.id === id);
    if (!entry) { showToast('That item is no longer in the trash.', { type: 'error' }); return; }
    try {
      if (entry.kind === 'invoice') {
        const exists = entry.data.invoiceNo && archivedInvoices.some(invoice => invoice.invoiceNo === entry.data.invoiceNo && invoice.status === entry.data.status);
        if (exists) throw new Error(`${entry.label} already exists, so it was not restored again.`);
        await persistInvoiceArchive(insertAt(archivedInvoices, entry.data, entry.index));
      } else if (entry.kind === 'customer') {
        if (importedCustomers.some(customer => customerDuplicateKey(customer) === customerDuplicateKey(entry.data))) throw new Error('A customer with the same name and details already exists.');
        await persistCustomerList(insertAt(importedCustomers, entry.data, entry.index), true);
      } else {
        if (catalogItems.some(item => itemNameKey(item.name) === itemNameKey(entry.data.name))) throw new Error('An item with this name already exists.');
        await persistCatalogItems(insertAt(catalogItems, entry.data, entry.index), true);
      }
      dropFromTrash(id);
      showToast(`${entry.label} was restored.`, { type: 'success' });
      render();
      if (edSec && !$('#dashboardPage').hidden) openEditor(edSec);
    } catch (error) {
      console.error('Could not restore from the trash.', error);
      showToast(error.message || 'Could not restore this item.', { type: 'error' });
    }
  }

  // Brings everything back at once, in the reverse order it was deleted, so each item returns to its own place.
  async function restoreAllFromTrash() {
    const all = loadTrash();
    if (!all.length) return;
    const groups = new Map();
    all.forEach(entry => { const key = entry.batch || entry.id; (groups.get(key) || groups.set(key, []).get(key)).push(entry); });
    const ordered = [...groups.values()]
      .sort((a, b) => Math.max(...b.map(e => e.deletedAt)) - Math.max(...a.map(e => e.deletedAt)))
      .flatMap(group => group.sort((a, b) => (a.index ?? 1e9) - (b.index ?? 1e9)));
    let restored = 0, skipped = 0;
    const done = [];
    try {
      for (const [kind, isThere, put] of [
        ['invoice', (list, d) => d.invoiceNo && list.some(i => i.invoiceNo === d.invoiceNo && i.status === d.status), list => persistInvoiceArchive(list)],
        ['customer', (list, d) => list.some(c => customerDuplicateKey(c) === customerDuplicateKey(d)), list => persistCustomerList(list, true)],
        ['item', (list, d) => list.some(i => itemNameKey(i.name) === itemNameKey(d.name)), list => persistCatalogItems(list, true)]
      ]) {
        let list = kind === 'invoice' ? archivedInvoices : kind === 'customer' ? importedCustomers : catalogItems;
        let changed = false;
        for (const entry of ordered.filter(e => e.kind === kind)) {
          if (isThere(list, entry.data)) { skipped++; continue; }
          list = insertAt(list, entry.data, entry.index);
          done.push(entry.id); restored++; changed = true;
        }
        if (changed) await put(list);
      }
    } catch (error) {
      console.error('Could not restore everything from the trash.', error);
      showToast(error.message || 'Could not restore everything.', { type: 'error' });
    }
    saveTrash(loadTrash().filter(entry => !done.includes(entry.id)));
    updateTrashBadge();
    showToast(`${restored} item${restored === 1 ? '' : 's'} restored${skipped ? `, ${skipped} skipped because they already exist` : ''}.`, { type: restored ? 'success' : 'info' });
    render();
    openEditor('trash');
  }

  function trashDetail(entry) {
    const d = entry.data;
    if (entry.kind === 'invoice') return [d.customerName, rs(d.total), d.invoiceDate ? dt(d.invoiceDate) : ''].filter(Boolean).join(' · ');
    if (entry.kind === 'customer') return [d.phone, d.address].filter(Boolean).join(' · ');
    return [d.hsn ? `HSN ${d.hsn}` : '', rs(d.rate), d.unit].filter(Boolean).join(' · ');
  }

  function trashPageHTML() {
    const all = loadTrash();
    const counts = Object.fromEntries(TRASH_KINDS.map(([key]) => [key, all.filter(entry => entry.kind === key).length]));
    const tabs = TRASH_KINDS.map(([key, text]) => `<button type="button" class="archive-tab ${trashTab === key ? 'is-active' : ''}" role="tab" aria-selected="${trashTab === key}" data-trash-tab="${key}">${text} <span class="badge text-bg-secondary">${counts[key]}</span></button>`).join('');
    const list = all.filter(entry => entry.kind === trashTab).sort((a, b) => b.deletedAt - a.deletedAt);
    const rows = list.length ? list.map(entry => {
      const left = Math.max(1, Math.ceil((entry.deletedAt + TRASH_DAYS * DAY_MS - Date.now()) / DAY_MS));
      return `<tr>
        <td><strong>${esc(entry.label)}</strong><div class="form-text m-0">${esc(trashDetail(entry))}</div></td>
        <td>${esc(new Date(entry.deletedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }))}</td>
        <td>${left} day${left === 1 ? '' : 's'}</td>
        <td class="directory-row-actions"><div class="invoice-archive-actions">
          <button type="button" class="btn btn-sm btn-outline-primary" data-trash-restore="${esc(entry.id)}">Restore</button>
          <button type="button" class="btn btn-sm btn-outline-danger" data-trash-purge="${esc(entry.id)}">Delete forever</button>
        </div></td></tr>`;
    }).join('') : `<tr><td colspan="4" class="customer-directory-empty">Nothing here. Deleted invoices, customers and items stay in the trash for ${TRASH_DAYS} days so you can bring them back.</td></tr>`;
    return `<div class="invoice-archive-heading">
        <div><strong>Trash</strong><div class="form-text">Deleted things stay here for ${TRASH_DAYS} days. This list is kept in this browser. Restoring puts the item back in your data folder.</div></div>
        <div class="customer-directory-tools"><button type="button" class="btn btn-sm btn-outline-primary" data-trash-restore-all ${all.length ? '' : 'disabled'}>Restore all trash</button><button type="button" class="btn btn-sm btn-outline-danger" data-trash-empty ${all.length ? '' : 'disabled'}>Empty all trash</button></div>
      </div>
      <div class="archive-tabs" role="tablist" aria-label="Deleted items">${tabs}</div>
      <div class="customer-directory-table-wrap"><table class="table table-sm table-striped table-hover table-bordered align-middle">
        <thead><tr><th>Name</th><th>Deleted</th><th>Kept for</th><th>Action</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }
  setTimeout(updateTrashBadge, 0);   // after the page code has finished loading


  function profileCsvContent(kind, profiles) {
    const quote = value => `"${csvSafeText(value).replace(/"/g, '""')}"`;
    const headers = kind === 'seller'
      ? ['name', 'gstin', 'address', 'mobile', 'email', 'state', 'logo', 'signature', 'signature_name', 'show_gstin', 'tax_type', 'tax_name', 'bill_title']
      : kind === 'bank'
        ? ['bank', 'account', 'ifsc', 'branch', 'upi', 'include_invoice_total']
        : ['set_name', 'term'];
    const rows = [];
    profiles.forEach(profile => {
      if (kind === 'seller') rows.push([profile.name, profile.gstin, profile.addr, profile.mobile, profile.email, profile.state, profile.logo || '', profile.sig || '', profile.signName || '', profile.showGstin === false ? 'false' : 'true', taxModeRaw(profile), profile.taxName || '', profile.billTitle || '']);
      else if (kind === 'bank') rows.push([profile.bank, profile.acc, profile.ifsc, profile.branch, profile.upi, profile.qrAmt ? 'true' : 'false']);
      else profile.terms.forEach(term => rows.push([profile.profileName, term]));
    });
    return `\uFEFF${headers.join(',')}\r\n${rows.map(row => row.map(quote).join(',')).join('\r\n')}${rows.length ? '\r\n' : ''}`;
  }

  function parseProfileCsv(kind, text) {
    const rows = parseCsv(text);
    if (!rows.length) throw new Error('The CSV file is empty.');
    const normalize = value => value.replace(/^\uFEFF/, '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const headers = rows[0].map(normalize);
    const column = (...aliases) => headers.findIndex(header => aliases.includes(header));
    const requiredColumn = (...aliases) => {
      const index = column(...aliases);
      if (index < 0) throw new Error(`The CSV is missing a required column: ${aliases[0]}.`);
      return index;
    };
    const optionalColumn = (...aliases) => column(...aliases);
    // The example row(s) of the downloaded template start with "EXAMPLE" and are never imported.
    const withoutExamples = (list, nameOf) => {
      const kept = list.filter(p => !/^example\b/i.test(String(nameOf(p) || '')));
      if (!kept.length && list.length) throw new Error('The file only has the example row. Add your own details below it (or replace it), then import again.');
      return kept;
    };
    if (kind === 'seller') {
      const cols = {
        name: requiredColumn('name', 'businessname'), gstin: optionalColumn('gstin'), showGstin: optionalColumn('showgstin', 'showgstinoninvoices', 'showmygstinoninvoices'), taxMode: optionalColumn('taxtype', 'taxmode'), taxName: optionalColumn('taxname', 'feename'), billTitle: optionalColumn('billtitle', 'title'),
        addr: requiredColumn('address', 'addr', 'billingaddress'), mobile: optionalColumn('mobile', 'phone'),
        email: optionalColumn('email'), state: optionalColumn('state', 'sellerstate'), logo: optionalColumn('logo', 'logourl', 'logopath'),
        sig: optionalColumn('signature', 'sig', 'signatureimage'), signName: optionalColumn('signaturename', 'signname', 'namebelowsignature', 'nameshownbelowsignature')
      };
      const profiles = withoutExamples(rows.slice(1).filter(row => row.some(value => value.trim())).map(row => normalizeProfile('seller', Object.fromEntries(
        Object.entries(cols).map(([key, index]) => [key, index < 0 ? '' : row[index] || ''])
      ))), p => p.name);
      const invalidProfile = profiles.map(profile => { const problem = validateProfile('seller', profile, { forForm: true }); return problem ? `${profile.name || 'A row without a business name'}: ${problem}` : ''; }).find(Boolean);
      if (invalidProfile) throw new Error(invalidProfile);
      return profiles;
    }
    if (kind === 'bank') {
      const cols = {
        bank: requiredColumn('bank', 'bankname'),
        acc: optionalColumn('account', 'accountnumber', 'acc'), ifsc: optionalColumn('ifsc'),
        branch: optionalColumn('branch'), upi: optionalColumn('upi', 'upiid'), qrAmt: optionalColumn('includeinvoicetotal', 'includeinvoicetotalinqr', 'qramt', 'includeamount')
      };
      const profiles = withoutExamples(rows.slice(1).filter(row => row.some(value => value.trim())).map(row => normalizeProfile('bank', Object.fromEntries(
        Object.entries(cols).map(([key, index]) => [key, index < 0 ? '' : key === 'qrAmt' ? /^(true|yes|1)$/i.test(row[index] || '') : row[index] || ''])
      ))), p => p.bank);
      const invalidProfile = profiles.map(profile => { const problem = validateProfile('bank', profile, { forForm: true }); return problem ? `${profile.bank || 'A row without a bank name'}: ${problem}` : ''; }).find(Boolean);
      if (invalidProfile) throw new Error(invalidProfile);
      return profiles;
    }
    const nameColumn = requiredColumn('setname', 'profilename', 'name');
    const termColumn = requiredColumn('term', 'terms', 'condition');
    const grouped = new Map();
    rows.slice(1).forEach(row => {
      const name = String(row[nameColumn] || '').trim();
      const term = String(row[termColumn] || '').trim();
      if (!name && !term) return;
      if (!name || !term) throw new Error('Every terms CSV row needs both a set name and a term.');
      if (!grouped.has(name.toLowerCase())) grouped.set(name.toLowerCase(), { profileName: name, terms: [] });
      grouped.get(name.toLowerCase()).terms.push(term);
    });
    const profiles = withoutExamples([...grouped.values()].map(profile => normalizeProfile('terms', profile)), p => p.profileName);
    const invalidProfile = profiles.map(profile => validateProfile('terms', profile)).find(Boolean);
    if (invalidProfile) throw new Error(invalidProfile);
    return profiles;
  }

  function profileStatus(kind) {
    return $('#profileStatus');
  }

  function profileDirectoryHTML(kind) {
    const profiles = profileList(kind);
    const pagination = directoryPagination[kind];
    pagination.page = Math.min(pagination.page, Math.max(1, Math.ceil(profiles.length / pagination.pageSize)));
    const startIndex = (pagination.page - 1) * pagination.pageSize;
    const fields = profileFields(kind);
    const activeIndex = activeProfileIndex(kind);
    const filename = `${kind}.csv`;
    const title = kind === 'seller' ? 'seller profile' : kind === 'bank' ? 'bank profile' : 'terms set';
    const plural = kind === 'seller' ? 'seller profiles' : kind === 'bank' ? 'bank profiles' : 'terms sets';
    const options = fields;
    // Seller Info, Bank & UPI and Terms: the add form opens in a drawer from the right (button above the table)
    const drawerIntro = kind === 'seller' ? 'Your business name and address appear at the top of every invoice.'
      : kind === 'bank' ? 'Printed on your invoices so customers know how to pay you.'
        : 'Printed at the bottom of your invoices. Write one term per line.';
    const drawerField = field => {
      const [key, label, type] = field;
      if (type === 'taxmode') return taxModeSelectHTML('gst');
      if (type === 'file') return pictureFieldHTML(key, label, '');
      if (type === 'checkbox') return `<label class="form-check profile-drawer-check ${key === 'showGstin' ? 'profile-drawer-wide' : ''}" data-field="${key}" ${taxFieldHidden(key, 'gst') ? 'hidden' : ''}>${fieldInput(field, key === 'showGstin', false)}<span class="form-check-label">${profileCheckLabel(key, label)}</span></label>`;
      return `<label class="customer-drawer-field ${type === 'textarea' || key === 'taxName' || key === 'billTitle' ? 'profile-drawer-wide' : ''}" data-field="${key}" ${kind === 'seller' && taxFieldHidden(key, 'gst') ? 'hidden' : ''}>${esc(label)}${fieldInput(field, kind === 'terms' && key === 'terms' ? [] : '', false)}</label>`;
    };
    const fieldInput = ([key, label, type, required], value = '', editing = false) => {
      const attrs = `${required ? 'required' : ''} aria-label="${esc(label)}"`;
      const placeholders = {
        name: 'Enter business name',
        gstin: 'Enter GSTIN (optional)',
        addr: 'Enter business address',
        mobile: 'Enter mobile number',
        email: 'Enter email address',
        bank: 'Enter bank name',
        acc: 'Enter account number',
        ifsc: 'Enter IFSC code',
        branch: 'Enter bank branch',
        upi: 'Enter UPI ID',
        signName: 'Leave empty to use the business name',
        taxName: 'For example Mandi fee',
        billTitle: 'For example BILL or Cash memo. With a GSTIN the bill always says Bill of Supply.',
        profileName: 'Enter a name for this set',
        terms: 'Enter one term or condition per line'
      };
      if (type === 'checkbox') return `<input class="form-check-input" type="checkbox" name="${key}" ${value ? 'checked' : ''} ${editing ? `data-profile-edit-field="${key}"` : ''} ${attrs}>`;
      if (type === 'textarea') return `<textarea class="form-control" name="${key}" rows="3" placeholder="${placeholders[key]}" ${editing ? `data-profile-edit-field="${key}"` : ''} ${attrs}>${esc(Array.isArray(value) ? value.join('\n') : value)}</textarea>`;
      if (type === 'state') return `<select class="form-select form-select-sm" name="${key}" ${editing ? `data-profile-edit-field="${key}"` : ''} ${attrs}>${stateOpts(value)}</select>`;
      if (type === 'file') return `<input class="form-control form-control-sm" type="file" accept="image/*" name="${key}" title="Choose an image file" ${editing ? `data-profile-edit-field="${key}"` : ''} ${attrs}>${editing && value ? '<small class="form-text">Current image kept unless replaced.</small>' : ''}`;
      return `<input class="form-control form-control-sm" type="${type === 'email' ? 'text' : type}"${type === 'email' ? ' inputmode="email"' : ''} name="${key}" value="${esc(value)}" placeholder="${placeholders[key] || `Enter ${label.toLowerCase()}`}" ${editing ? `data-profile-edit-field="${key}"` : ''} ${attrs}>`;
    };
    const renderRow = (profile, index) => {
      const cells = kind === 'seller'
        ? `<td>${esc(profile.name)}${profileTaxBadgeHTML(profile)}</td><td>${esc(profile.gstin)}</td><td>${esc(profile.addr)}</td><td>${esc(profile.mobile)}</td><td>${esc(profile.email)}</td><td>${esc(profile.state)}</td><td>${profile.logo ? 'Set' : ''}</td><td>${profile.sig ? 'Set' : ''}</td>`
        : kind === 'bank'
          ? `<td>${esc(profile.bank)}</td><td>${esc(profile.acc)}</td><td>${esc(profile.ifsc)}</td><td>${esc(profile.branch)}</td><td>${esc(profile.upi)}</td><td>${profile.qrAmt ? 'Yes' : 'No'}</td>`
          : `<td>${esc(profile.profileName)}</td><td colspan="2">${profile.terms.map((term, termIndex) => `${termIndex + 1}. ${esc(term)}`).join('<br>')}</td>`;
      return `<tr class="${activeIndex === index ? 'profile-active-row' : ''}"><th scope="row" class="directory-row-number">${index + 1}</th>${cells}<td class="directory-row-actions">
        <button type="button" class="btn btn-sm ${activeIndex === index ? 'btn-success profile-active-btn' : 'btn-outline-primary'}" data-profile-activate="${kind}:${index}" ${activeIndex === index ? 'disabled aria-pressed="true"' : ''}>${activeIndex === index ? '✓ Active' : 'Use'}</button><button type="button" class="btn btn-sm btn-outline-secondary" data-profile-edit="${kind}:${index}">Edit</button><button type="button" class="btn btn-sm btn-outline-danger" data-profile-delete="${kind}:${index}">Delete</button>
      </td></tr>`;
    };
    const sh = (key, label) => sortHeader(kind, key, label);
    const columns = kind === 'seller'
      ? `<th scope="col">#</th>${sh('name', 'Business name')}${sh('gstin', 'GSTIN')}${sh('addr', 'Address')}${sh('mobile', 'Mobile')}${sh('email', 'Email')}${sh('state', 'State')}${sh('logo', 'Logo')}${sh('sig', 'Signature')}<th>Actions</th>`
      : kind === 'bank'
        ? `<th scope="col">#</th>${sh('bank', 'Bank')}${sh('acc', 'Account')}${sh('ifsc', 'IFSC')}${sh('branch', 'Branch')}${sh('upi', 'UPI ID')}${sh('qrAmt', 'QR total')}<th>Actions</th>`
        : `<th scope="col">#</th>${sh('profileName', 'Set name')}<th colspan="2">Terms</th><th>Actions</th>`;
    const rowSpan = kind === 'bank' ? 8 : kind === 'seller' ? 10 : 5;
    const text = key => entry => String(entry.profile[key] || '').toLowerCase();
    const sortValues = kind === 'seller'
      ? { name: text('name'), gstin: text('gstin'), addr: text('addr'), mobile: text('mobile'), email: text('email'), state: text('state'), logo: entry => (entry.profile.logo ? 1 : 0), sig: entry => (entry.profile.sig ? 1 : 0) }
      : kind === 'bank'
        ? { bank: text('bank'), acc: text('acc'), ifsc: text('ifsc'), branch: text('branch'), upi: text('upi'), qrAmt: entry => (entry.profile.qrAmt ? 1 : 0) }
        : { profileName: text('profileName') };
    const sortedProfiles = applyTableSort(kind, profiles.map((profile, index) => ({ profile, index })), sortValues);
    const rows = profiles.length
      ? sortedProfiles.slice(startIndex, startIndex + pagination.pageSize).map(({ profile, index }) => renderRow(profile, index)).join('')
      : `<tr><td colspan="${rowSpan}" class="customer-directory-empty">No ${plural} saved yet.</td></tr>`;
    return `
      <div class="customer-import-controls">
        <div class="customer-import-heading">
          <div><strong>Import ${plural} from another CSV</strong><div class="form-text">${kind === 'terms' ? 'Easiest: download the template. It has one example set (not imported). Columns: Set name, Term. Write one term per row; rows with the same set name become one set.' : kind === 'seller' ? 'Easiest: download the template. It has the same fields as this form and one example row (not imported). Required: Business name, Address. Optional: GSTIN, Show GSTIN on invoices (yes/no), Tax type (gst, none or own), Tax name, Bill title, Mobile, Email, Seller state, Name shown below signature. Add the logo and signature afterwards with Edit.' : 'Easiest: download the template. It has the same fields as this form and one example row (not imported). Required: Bank name. Optional: Account number, IFSC, Branch, UPI ID, Include invoice total in QR (yes/no).'}</div></div>
          <button class="btn btn-sm btn-outline-secondary" type="button" data-profile-template="${kind}">Download CSV template</button>
        </div>
        <label class="upload-drop" for="profileCsvFile"><input type="file" class="upload-input" id="profileCsvFile" accept=".csv,text/csv" data-profile-import="${kind}" title="Choose a CSV file to import">${UPLOAD_ICON}<strong>Choose a CSV file</strong><span>or drop it here</span></label>
      </div>
      <div class="customer-drawer-backdrop no-print" id="profileDrawerBackdrop" data-profile-drawer-close data-add-drawer-close hidden></div>
      <aside class="customer-drawer profile-drawer add-drawer no-print" id="profileDrawer" role="dialog" aria-modal="true" aria-labelledby="profileDrawerTitle" aria-hidden="true" inert>
        <form id="profileAddForm" class="customer-drawer-form profile-drawer-form add-drawer-form" data-profile-form="${kind}">
          <header class="customer-drawer-header">
            <div><h2 id="profileDrawerTitle">Add a ${esc(title)}</h2><p>${drawerIntro}</p></div>
            <button type="button" class="btn-close" data-profile-drawer-close data-add-drawer-close aria-label="Close"></button>
          </header>
          <div class="customer-drawer-body">
            <div class="customer-import-status" id="profileStatus" role="status" aria-live="polite"></div>
            <div class="profile-drawer-grid">${options.map(drawerField).join('')}</div>
          </div>
          <footer class="customer-drawer-footer">
            <button type="button" class="btn btn-outline-secondary" data-profile-drawer-close data-add-drawer-close>Cancel</button>
            <button type="submit" class="btn btn-primary">Add ${esc(kind === 'terms' ? 'Set' : kind === 'seller' ? 'Seller Profile' : 'Bank Profile')}</button>
          </footer>
        </form>
      </aside>
      <div class="customer-directory-heading profile-list-heading"><strong>Saved ${esc(plural)}</strong><button type="button" class="btn btn-primary btn-sm" data-profile-drawer-open data-add-drawer-open="profileDrawer">+ Add ${esc(title)}</button></div>
      <div class="customer-directory-table-wrap profile-table-wrap">
        <table class="table table-sm table-striped table-hover table-bordered align-middle customer-directory-table profile-directory-table profile-${kind}-table">
          <thead class="table-light"><tr>${columns}</tr></thead><tbody>${rows}</tbody>
        </table>
      </div>
      ${directoryPaginationHTML(kind, profiles.length)}`;
  }

  async function persistProfiles(kind, profiles, requireFile = true) {
    const handle = profileCsvHandles[kind];
    if (requireFile && !handle) throw new Error(`Choose csv\\${kind}.csv before saving changes.`);
    const previousProfiles = profileList(kind);
    if (!saveProfiles(kind, profiles)) throw new Error(`Could not save ${kind} profiles in browser storage.`);
    if (kind === 'seller') sellerProfiles = profiles;
    else if (kind === 'bank') bankProfiles = profiles;
    else termsProfiles = profiles;
    try {
      if (handle) {
        const writable = await handle.createWritable();
        try {
          await writable.write(profileCsvContent(kind, kind === 'seller' ? await externalizeSellerProfiles(profiles) : profiles));
          await writable.close();
        } catch (error) {
          try { await writable.abort(); } catch (abortError) { console.warn(`Could not abort the failed ${kind} CSV write.`, abortError); }
          throw error;
        }
      }
    } catch (error) {
      if (kind === 'seller') sellerProfiles = previousProfiles;
      else if (kind === 'bank') bankProfiles = previousProfiles;
      else termsProfiles = previousProfiles;
      if (!saveProfiles(kind, previousProfiles)) console.error(`Could not restore ${kind} profiles after a CSV write failure.`);
      throw new Error(`Could not update ${kind}.csv: ${error.message}`);
    }
    if (typeof auditList === 'function') auditList(kind === 'seller' ? 'Seller profile' : kind === 'bank' ? 'Bank profile' : 'Terms profile', previousProfiles, profiles, p => String(p.name || p.profileName || p.bank || '').toLowerCase(), p => p.name || p.profileName || p.bank || '(no name)');   // Rule 56 edit log
  }

  async function connectProfileCsv(kind, providedHandle = null, navigate = true) {
    try {
      const handle = providedHandle || await pickConnectedCsvFile(kind);
      const expectedName = `${kind}.csv`;
      const fileProfiles = parseProfileCsv(kind, await (await handle.getFile()).text());
      const merged = [...fileProfiles];   // the connected folder is the one source of truth
      const previousHandle = profileCsvHandles[kind];
      profileCsvHandles[kind] = handle;
      try {
        await persistProfiles(kind, merged, false);
      } catch (error) {
        profileCsvHandles[kind] = previousHandle;
        throw error;
      }
      directoryPagination[kind].page = 1;
      if (navigate) {
        openEditor(kind === 'terms' ? 'terms' : kind);
        profileStatus(kind).className = 'customer-import-status success';
        profileStatus(kind).textContent = `${expectedName} connected. ${pluralizeProfiles(kind, merged.length)} are saved in the file.`;
      }
      return true;
    } catch (error) {
      if (error.name === 'AbortError') return false;
      console.error(`Could not connect ${kind}.csv.`, error);
      if (navigate) showCsvHelp(kind, error.message || `Could not connect ${kind}.csv.`);
      else throw error;
      return false;
    }
  }

  function pluralizeProfiles(kind, count) {
    const label = kind === 'seller' ? 'seller profile' : kind === 'bank' ? 'bank profile' : 'terms set';
    return `${count} ${label}${count === 1 ? '' : 's'}`;
  }

  async function importProfileCsv(kind, file) {
    const status = profileStatus(kind);
    if (!file) return;
    try {
      if (!profileCsvHandles[kind]) {
        showCsvHelp(kind, `Connect the CSV file before importing ${CSV_FILE_LABELS[kind]}.`);
        return;
      }
      const additions = parseProfileCsv(kind, await file.text());
      const seen = new Set(profileList(kind).map(profile => profileIdentity(kind, profile)));
      const uniqueAdditions = additions.filter(profile => {
        const key = profileIdentity(kind, profile);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      if (!uniqueAdditions.length) throw new Error('No new profiles to add. All valid CSV entries already exist.');
      await persistProfiles(kind, [...profileList(kind), ...uniqueAdditions]);
      directoryPagination[kind].page = Math.ceil(profileList(kind).length / directoryPagination[kind].pageSize);
      openEditor(kind === 'terms' ? 'terms' : kind);
      profileStatus(kind).className = 'customer-import-status success';
      profileStatus(kind).textContent = `${uniqueAdditions.length} ${kind === 'terms' ? 'terms set(s)' : `${kind} profile(s)`} imported and saved.`;
    } catch (error) {
      console.error(`Could not import ${kind} CSV.`, error);
      status.className = 'customer-import-status error';
      status.textContent = error.message || `Could not read ${kind}.csv.`;
    }
  }

  // Templates use the field names and order of each "Add …" drawer and have one example (never imported).
  // Logo and signature are pictures, so they are added in the app after importing (Edit → Upload).
  function profileCsvTemplate(kind) {
    const rows = kind === 'seller' ? [
      ['Business name', 'GSTIN', 'Show GSTIN on invoices', 'Tax type', 'Tax name', 'Bill title', 'Address', 'Mobile', 'Email', 'Seller state', 'Name shown below signature'],
      ['EXAMPLE - Sunrise Traders (this row is not imported)', '07ABCPE1234F1ZD', 'yes', 'gst', '', '', 'Shop 12, Market Road, New Delhi 110001', '9876543210', 'sunrise@example.com', 'Delhi', 'Rakesh Kumar']
    ] : kind === 'bank' ? [
      ['Bank name', 'Account number', 'IFSC', 'Branch', 'UPI ID', 'Include invoice total in QR'],
      ['EXAMPLE - State Bank of India (this row is not imported)', '12345678901', 'SBIN0001234', 'Karol Bagh, New Delhi', 'sunrisetraders@okaxis', 'yes']
    ] : [
      ['Set name', 'Term'],
      ['EXAMPLE - Standard terms (these rows are not imported)', 'Goods once sold will not be taken back.'],
      ['EXAMPLE - Standard terms (these rows are not imported)', 'Payment is due within 15 days of the invoice date.']
    ];
    return `\uFEFF${rows.map(row => row.map(value => `"${String(value).replace(/"/g, '""')}"`).join(',')).join('\r\n')}\r\n`;
  }
  function downloadProfileTemplate(kind) {
    const url = URL.createObjectURL(new Blob([profileCsvTemplate(kind)], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${kind}-template.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // Reads a logo or signature image and shrinks it (longest side 500 px) so it stays small in the browser and in every saved invoice.
  const IMAGE_MAX_FILE_BYTES = 10 * 1024 * 1024;
  const IMAGE_MAX_SIDE = 500;
  function readFileDataUrl(file) {
    return new Promise((resolve, reject) => {
      if (!file || !/^image\//i.test(file.type || '')) { reject(new Error('Please choose an image file (PNG, JPG, WebP or GIF).')); return; }
      if (file.size > IMAGE_MAX_FILE_BYTES) { reject(new Error('That image is larger than 10 MB. Please choose a smaller one.')); return; }
      const url = URL.createObjectURL(file);
      const image = new Image();
      image.onload = () => {
        URL.revokeObjectURL(url);
        try {
          const scale = Math.min(1, IMAGE_MAX_SIDE / Math.max(image.naturalWidth || 1, image.naturalHeight || 1));
          const width = Math.max(1, Math.round((image.naturalWidth || IMAGE_MAX_SIDE) * scale));
          const height = Math.max(1, Math.round((image.naturalHeight || IMAGE_MAX_SIDE) * scale));
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          canvas.getContext('2d').drawImage(image, 0, 0, width, height);
          const keepsTransparency = /png|gif|webp|svg/i.test(file.type);
          resolve(keepsTransparency ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', 0.88));
        } catch (error) {
          reject(new Error('Could not process that image.'));
        }
      };
      image.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That file could not be read as an image.')); };
      image.src = url;
    });
  }

  async function readProfileForm(kind, form) {
    const data = new FormData(form);
    const values = Object.fromEntries(data.entries());
    profileFields(kind).forEach(([key, , type]) => {
      if (type === 'checkbox') values[key] = form.elements.namedItem(key).checked;
    });
    for (const [key, , type] of profileFields(kind)) {
      if (type !== 'file') continue;
      const file = form.elements.namedItem(key)?.files?.[0];
      values[key] = file ? await readFileDataUrl(file) : '';
    }
    return normalizeProfile(kind, values);
  }

  // forForm: also apply the stricter checks for typed details. Files that are read are not held to them, so old data still opens.
  function validateProfile(kind, profile, { forForm = false } = {}) {
    if (kind === 'seller') {
      if (!profile.name || !profile.addr) return 'Business name and address are required.';
      if (taxModeOf(profile) === 'own' && !profile.taxName) return 'Enter the name of your tax or fee, for example Mandi fee.';
      if (forForm && taxModeOf(profile) === 'own' && profile.gstin) return 'A seller with a GSTIN cannot use your own tax or fee instead of GST. Choose GST (a tax invoice), or No tax if everything you sell is exempt. Remove the GSTIN only if you are not registered.';
      if (forForm && !profile.gstin && /tax\s*invoice/i.test(profile.billTitle || '')) return 'A seller without a GSTIN must not call a bill a Tax Invoice or charge GST (section 32). Use BILL or Cash memo.';
      if (forForm && isComposition(profile) && !profile.gstin) return 'A composition scheme seller has a GSTIN. Enter it, or choose another tax type.';
      if (forForm) { const problem = sellerDetailsProblem(profile); if (problem) return problem; }   // the same phone / email checks as every other form
      if (profile.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(profile.email)) return 'Enter a valid business email address.';
      if (profile.gstin && !GST_RE.test(profile.gstin.toUpperCase())) return 'Enter a valid GSTIN or leave it blank.';
      const problem = forForm ? sellerDetailsProblem(profile) : '';
      if (problem) return problem;
    } else if (kind === 'bank') {
      if (!profile.bank) return 'Bank name is required.';
      if (profile.ifsc && !IFSC_RE.test(profile.ifsc.toUpperCase())) return 'Enter a valid IFSC code or leave it blank.';
      const problem = forForm ? bankDetailsProblem(profile) : '';
      if (problem) return problem;
    } else if (!profile.profileName || !profile.terms.length) return 'Set name and at least one term are required.';
    return '';
  }

  async function syncCurrentProfile(kind, profile) {
    const normalized = normalizeProfile(kind, profile);
    if (kind === 'bank' && !normalized.bank) return;
    if (kind === 'terms' && !normalized.terms.length) return;
    const profiles = profileList(kind);
    const activeIndex = activeProfileIndex(kind);
    const duplicateIndex = profiles.findIndex(item => profileIdentity(kind, item) === profileIdentity(kind, normalized));
    const targetIndex = activeIndex >= 0 ? activeIndex : duplicateIndex;
    const updated = targetIndex >= 0
      ? profiles.map((item, index) => index === targetIndex ? normalized : item)
      : [...profiles, normalized];
    await persistProfiles(kind, updated, false);
  }

  async function syncSetupProfiles() {
    await syncCurrentProfile('seller', { ...S.seller, sig: S.sign?.sig || '', signName: S.sign?.companyName && S.sign.companyName !== S.seller.name ? S.sign.companyName : '' });
    const hasBankDetails = [S.bank.bank, S.bank.acc, S.bank.ifsc, S.bank.branch, S.bank.upi].some(value => String(value || '').trim())
      || S.bank.qrAmt;
    if (hasBankDetails) {
      await syncCurrentProfile('bank', S.bank);
    }
    await syncCurrentProfile('terms', { profileName: 'Default terms', terms: S.terms.list });
  }

  async function saveProfileForm(kind, form) {
    const status = profileStatus(kind);
    if (!profileCsvHandles[kind]) {
      showCsvHelp(kind, `Connect the CSV file before adding ${kind === 'terms' ? 'a terms set' : `a ${kind} profile`}.`);
      return;
    }
    let profile;
    try {
      profile = await readProfileForm(kind, form);
    } catch (error) {
      status.className = 'customer-import-status error';
      status.textContent = error.message || 'Could not read the selected logo.';
      return;
    }
    const errorMessage = validateProfile(kind, profile, { forForm: true });
    if (errorMessage) {
      status.className = 'customer-import-status error';
      status.textContent = errorMessage;
      return;
    }
    const duplicateKey = profileIdentity(kind, profile);
    if (profileList(kind).some(existing => profileIdentity(kind, existing) === duplicateKey)) {
      status.className = 'customer-import-status error';
      status.textContent = `This ${kind} profile already exists.`;
      return;
    }
    const previousProfiles = profileList(kind);
    const previousCurrent = structuredClone(profileCurrent(kind));
    try {
      await persistProfiles(kind, [...previousProfiles, profile]);
      directoryPagination[kind].page = Math.ceil(profileList(kind).length / directoryPagination[kind].pageSize);
      applyProfile(kind, profile);
      if (!save()) throw new Error('Profile added, but the active invoice selection could not be saved.');
      openEditor(kind === 'terms' ? 'terms' : kind);
      profileStatus(kind).className = 'customer-import-status success';
      profileStatus(kind).textContent = `Profile added and set as active.`;
      render();
    } catch (error) {
      applyProfile(kind, previousCurrent);
      if (profileList(kind) !== previousProfiles) {
        try { await persistProfiles(kind, previousProfiles, false); }
        catch (rollbackError) { console.error(`Could not restore ${kind} profiles after a save failure.`, rollbackError); }
      }
      console.error(`Could not save ${kind} profile.`, error);
      status.className = 'customer-import-status error';
      status.textContent = error.message;
    }
  }

  async function saveProfileEdit(kind, index) {
    if (!profileCsvHandles[kind]) {
      showCsvHelp(kind, `Connect the CSV file before saving ${kind} profile edits.`);
      return;
    }
    const form = $('#directoryDrawerForm');
    const status = profileStatus(kind);
    const current = profileList(kind)[index];
    if (!current) return;
    const values = { ...current };
    for (const [key, , type] of profileFields(kind)) {
      const input = form.elements.namedItem(key);
      if (!input) continue;
      if (type === 'checkbox') values[key] = input.checked;
      else if (type === 'file') {
        if (form.elements.namedItem(`${key}__remove`)?.value === '1') values[key] = '';   // "Remove" was pressed
        if (input.files[0]) {
          try { values[key] = await readFileDataUrl(input.files[0]); }
          catch (error) {
            $('#directoryDrawerError').textContent = error.message || 'Could not read the selected logo.';
            $('#directoryDrawerError').hidden = false;
            return;
          }
        }
      } else values[key] = input.value;
    }
    const profile = normalizeProfile(kind, values);
    const errorMessage = validateProfile(kind, profile, { forForm: true });
    if (errorMessage) {
      $('#directoryDrawerError').textContent = errorMessage;
      $('#directoryDrawerError').hidden = false;
      return;
    }
    if (profileList(kind).some((existing, existingIndex) => existingIndex !== index
      && profileIdentity(kind, existing) === profileIdentity(kind, profile))) {
      $('#directoryDrawerError').textContent = `This ${kind} profile already exists.`;
      $('#directoryDrawerError').hidden = false;
      return;
    }
    const wasActive = profileMatchesCurrent(kind, current);
    const previousProfiles = profileList(kind);
    const previousCurrent = structuredClone(profileCurrent(kind));
    const updated = previousProfiles.map((item, itemIndex) => itemIndex === index ? profile : item);
    try {
      await persistProfiles(kind, updated);
      if (wasActive) applyProfile(kind, profile);
      if (!save()) throw new Error('Profile updated, but the active invoice selection could not be saved.');
      closeDirectoryDrawer();
      render();
      openEditor(kind === 'terms' ? 'terms' : kind);
      profileStatus(kind).className = 'customer-import-status success';
      profileStatus(kind).textContent = 'Profile updated.';
    } catch (error) {
      if (wasActive) applyProfile(kind, previousCurrent);
      if (profileList(kind) !== previousProfiles) {
        try { await persistProfiles(kind, previousProfiles, false); }
        catch (rollbackError) { console.error(`Could not restore ${kind} profiles after an edit failure.`, rollbackError); }
      }
      console.error(`Could not update ${kind} profile.`, error);
      $('#directoryDrawerError').textContent = error.message;
      $('#directoryDrawerError').hidden = false;
      status.className = 'customer-import-status error';
      status.textContent = error.message;
    }
  }

  async function deleteProfile(kind, index) {
    if (!profileCsvHandles[kind]) {
      showCsvHelp(kind, `Connect the CSV file before deleting ${kind === 'terms' ? 'a terms set' : `a ${kind} profile`}.`);
      return;
    }
    try {
      await persistProfiles(kind, profileList(kind).filter((_, profileIndex) => profileIndex !== index));
      openEditor(kind === 'terms' ? 'terms' : kind);
      profileStatus(kind).className = 'customer-import-status success';
      profileStatus(kind).textContent = 'Profile deleted. Current invoice details are unchanged.';
    } catch (error) {
      console.error(`Could not delete ${kind} profile.`, error);
      const status = profileStatus(kind);
      status.className = 'customer-import-status error';
      status.textContent = error.message;
    }
  }

  function activateProfile(kind, index) {
    const profile = profileList(kind)[index];
    if (!profile) return;
    const previousCurrent = structuredClone(profileCurrent(kind));
    applyProfile(kind, profile);
    if (!save()) {
      applyProfile(kind, previousCurrent);
      const status = profileStatus(kind);
      status.className = 'customer-import-status error';
      status.textContent = 'The active profile could not be saved in browser storage.';
      return;
    }
    render();
    openEditor(kind === 'terms' ? 'terms' : kind);
    profileStatus(kind).className = 'customer-import-status success';
    profileStatus(kind).textContent = `${profileTitle(kind, profile)} is now active for this invoice.`;
  }

  async function connectItemCsv(providedHandle = null, navigate = true) {
    try {
      const handle = providedHandle || await pickConnectedCsvFile('items');

      const { items: fileItems } = parseItemCsv(await (await handle.getFile()).text());
      const mergedItems = [...fileItems];   // the connected folder is the one source of truth
      const previousItems = catalogItems;
      const previousHandle = itemCsvHandle;
      if (!saveCatalogItems(mergedItems)) throw new Error('Could not save item details in browser storage.');
      catalogItems = mergedItems;
      itemCsvHandle = handle;
      try {
        await writeItemCsvFile(handle, mergedItems);
      } catch (error) {
        catalogItems = previousItems;
        itemCsvHandle = previousHandle;
        if (!saveCatalogItems(previousItems)) console.error('Could not restore the catalog after a CSV connection failure.');
        throw error;
      }
      if (navigate) {
        render();
        openEditor('itemDirectory');
        const result = $('#itemImportStatus');
        result.classList.add('success');
        result.textContent = 'items.csv is connected. Item changes will update this file directly.';
      }
      return true;
    } catch (error) {
      if (error.name === 'AbortError') return false;
      console.error('Could not connect items.csv.', error);
      if (navigate) showCsvHelp('items', error.message || 'Could not connect items.csv.');
      else throw error;
      return false;
    }
  }

  // Unzipping on Windows often gives a folder inside a folder, and the data is in the inner one.
  // True when the folder has all six data files and at least one of them has a record.
  async function folderDataState(directory) {
    let found = 0, records = false;
    for (const kind of CSV_FILES) {
      try {
        const text = await (await (await directory.getFileHandle(`${kind}.csv`)).getFile()).text();
        found++;
        if (text.split('\n').filter(line => line.trim()).length > 1) records = true;
      } catch (error) { if (error.name !== 'NotFoundError') throw error; }
    }
    return { complete: found === CSV_FILES.length, records };
  }
  // The chosen folder has no records, but exactly one folder inside it does: use that one.
  async function innerDataFolder(directory) {
    if (typeof directory.values !== 'function' || (await folderDataState(directory)).records) return null;
    const matches = [];
    for await (const entry of directory.values()) {
      if (entry.kind !== 'directory') continue;
      const state = await folderDataState(entry);
      if (state.complete && state.records) matches.push(entry);
    }
    return matches.length === 1 ? matches[0] : null;
  }

  async function connectAllCsvs(directoryHandle = null, {
    requestPermission = true,
    showPicker = true,
    showErrors = true,
    rememberDirectory = true,
    createMissing = false,   // the welcome window made this folder just now: create the data files without asking
    fromWelcome = false      // the welcome window carries on by itself afterwards (no second welcome)
  } = {}) {
    let handles;
    const createdFiles = [];
    const pickedByUser = !directoryHandle;   // only a folder chosen just now may get missing files created (never a remembered folder)
    try {
      if (!directoryHandle) {
        if (!showPicker || typeof window.showDirectoryPicker !== 'function') {
          throw new Error('Choose the csv folder again using Connect Database.');
        }
        directoryHandle = await window.showDirectoryPicker({
          id: 'invoice-all-csv-folder',
          mode: 'readwrite'
        });
      }
      let permission = await directoryHandle.queryPermission({ mode: 'readwrite' });
      if (permission !== 'granted' && requestPermission) {
        permission = await directoryHandle.requestPermission({ mode: 'readwrite' });
      }
      if (permission !== 'granted') throw new Error('Write permission was not granted for the selected csv folder.');

      handles = {};
      if (pickedByUser) {
        const inner = await innerDataFolder(directoryHandle);
        if (inner) {
          showToast(`Your data is in the folder “${inner.name}” inside “${directoryHandle.name}”, so that folder was connected.`, { type: 'info', duration: 9000 });
          directoryHandle = inner;
        }
        // A new, empty folder is fine: the app creates the data files itself. Ask first if the folder has none of them yet.
        const missing = [];
        for (const kind of CSV_FILES) {
          try { await directoryHandle.getFileHandle(`${kind}.csv`); } catch (error) {
            if (error.name !== 'NotFoundError') throw error;
            missing.push(kind);
          }
        }
        if (missing.length === CSV_FILES.length && !confirm(`The folder “${directoryHandle.name}” has no InvoiceGen data yet.

Set it up as your new data folder? Six empty data files (customers, items, seller, bank, terms, invoices) will be created in it.

Choose Cancel if this is the wrong folder.`)) return;
      }
      if (pickedByUser || createMissing) {
        const missing = [];
        for (const kind of CSV_FILES) {
          try { await directoryHandle.getFileHandle(`${kind}.csv`); } catch (error) {
            if (error.name !== 'NotFoundError') throw error;
            missing.push(kind);
          }
        }
        for (const kind of missing) {
          const created = await directoryHandle.getFileHandle(`${kind}.csv`, { create: true });
          const writable = await created.createWritable();
          try {
            await writable.write(emptyCsvContent(kind));
            await writable.close();
          } catch (error) {
            try { await writable.abort(); } catch { /* already closed */ }
            throw error;
          }
          createdFiles.push(`${kind}.csv`);
        }
      }
      for (const kind of CSV_FILES) {
        const filename = `${kind}.csv`;
        let handle;
        try {
          handle = await directoryHandle.getFileHandle(filename);
        } catch (error) {
          if (error.name === 'NotFoundError') {
            throw new Error(`The selected csv folder is missing ${filename}. Choose a folder that has all six data files, or an empty folder to start fresh.`);
          }
          throw error;
        }
        let filePermission = await handle.queryPermission({ mode: 'readwrite' });
        if (filePermission !== 'granted' && requestPermission) {
          filePermission = await handle.requestPermission({ mode: 'readwrite' });
        }
        if (filePermission !== 'granted') throw new Error(`Write permission was not granted for ${filename}.`);
        const contents = await (await handle.getFile()).text();
        if (kind === 'customers') parseCustomerCsv(contents);
        else if (kind === 'items') parseItemCsv(contents);
        else if (kind === 'invoices') parseInvoiceArchive(contents);
        else parseProfileCsv(kind, contents);
        handles[kind] = handle;
      }
    } catch (error) {
      if (error.name === 'AbortError') return;
      console.error('Could not prepare the app CSV files.', error);
      csvConnectionNotice = error.message || 'Could not access all required CSV files in the selected folder.';
      refreshCsvConnectionStatus();
      if (showErrors) showCsvHelp('all', csvConnectionNotice);
      return false;
    }

    const connectors = {
      customers: () => connectCustomerCsv(handles.customers, false),
      items: () => connectItemCsv(handles.items, false),
      seller: () => connectProfileCsv('seller', handles.seller, false),
      bank: () => connectProfileCsv('bank', handles.bank, false),
      terms: () => connectProfileCsv('terms', handles.terms, false),
      invoices: () => connectInvoiceCsv(handles.invoices)
    };
    const failures = [];
    for (const kind of CSV_FILES) {
      try {
        if (!await connectors[kind]()) failures.push(`${kind}.csv`);
      } catch (error) {
        console.error(`Could not connect ${kind}.csv.`, error);
        failures.push(`${kind}.csv (${error.message || 'connection failed'})`);
      }
    }

    refreshCsvConnectionStatus();
    if (failures.length) {
      csvConnectionNotice = `Could not connect: ${failures.join(', ')}. Correct the file or permissions and try again.`;
      refreshCsvConnectionStatus();
      if (showErrors) showCsvHelp('all', csvConnectionNotice);
      return false;
    }
    // A brand-new, empty database starts from scratch: forget the invoice in progress and the invoice numbers the browser kept from an earlier database.
    await connectPaymentsCsv(directoryHandle);
    await connectPurchaseFiles(directoryHandle);   // suppliers.csv and purchases.csv (created when missing)   // payments.csv (created when missing)
    const databaseIsEmpty = [importedCustomers, catalogItems, archivedInvoices, sellerProfiles, bankProfiles, termsProfiles].every(list => !list.length);
    if (databaseIsEmpty) startFreshDatabase();
    const folderNotes = await onFolderConnected(directoryHandle);   // pictures folder, one-time clean-up, app-settings.json
    csvConnectionNotice = '';
    if (rememberDirectory) {
      try {
        await saveCsvDirectory(directoryHandle);
      } catch (error) {
        console.error('CSV files are connected, but the folder could not be remembered.', error);
        csvConnectionNotice = 'Connected for this session, but this browser could not remember the folder. It may need to be selected again after refresh.';
      }
    }
    try { await syncSampleMode(directoryHandle); } catch (error) { console.warn('Could not check for the sample folder.', error); }
    // An existing folder in a browser without a business on the invoice (a new browser or computer): use the folder's own business.
    if (!sampleModeOn() && !String(S.seller.name || '').trim() && sellerProfiles.length) {
      applyProfile('seller', sellerProfiles[0]);
      if (bankProfiles.length && ![S.bank.bank, S.bank.acc, S.bank.upi].some(v => String(v || '').trim())) applyProfile('bank', bankProfiles[0]);
      if (termsProfiles.length && !(S.terms.list || []).some(t => String(t || '').trim())) applyProfile('terms', termsProfiles[0]);
      const signed = [...archivedInvoices].reverse().find(record => record.snapshot?.sign?.sig);
      if (!S.sign?.sig && signed) S.sign = { ...S.sign, sig: signed.snapshot.sign.sig };
      save();
    }
    // Signatures used to be one for the whole app; now each seller has its own. The active seller keeps the one in use.
    const activeSeller = activeProfileIndex('seller');
    if (S.sign?.sig && activeSeller >= 0 && !sellerProfiles[activeSeller].sig) {
      try {
        await persistProfiles('seller', sellerProfiles.map((profile, index) => index === activeSeller
          ? { ...profile, sig: S.sign.sig, signName: S.sign.companyName && S.sign.companyName !== profile.name ? S.sign.companyName : '' } : profile));
      } catch (error) { console.warn('Could not save the signature with the seller.', error); }
    }
    // A new invoice (no customer, no items yet) takes the next number of THIS folder: 3 saved invoices -> 004.
    // An invoice being edited keeps its number.
    const untouched = !String(S.customer?.name || '').trim() && !(S.items || []).some(item => String(item.name || '').trim());
    if (numbering.auto && (untouched || !archivedInvoices.some(record => record.status !== 'draft' && record.invoiceNo === S.meta.no))) {
      const next = nextInvoiceNumber(S.meta.date);
      if (S.meta.no !== next) { S.meta.no = next; save(); }
    }
    refreshCsvConnectionStatus();
    bootstrap.Modal.getOrCreateInstance($('#csvHelpModal')).hide();
    render();
    if (databaseIsEmpty && !fromWelcome && !String(S.seller.name || '').trim()) setTimeout(() => openOnboarding('start'), 450);   // a new, empty folder: a pop-up asks how to start (after the folder pop-up has closed)
    else if (edSec === 'invoiceArchive' && !$('#dashboardPage').hidden) openEditor('invoiceArchive');
    if (createdFiles.length) showToast(`New data folder ready: created ${createdFiles.join(', ')}. Start with Business & Invoice Setup.`, { type: 'success', duration: 9000 });
    folderNotes.forEach(note => showToast(note, { type: 'info' }));
    return true;
  }

  function startFreshDatabase() {
    S = blankInvoice();
    S.lang = uiLang;
    S.round = roundOffDefault;
    numbering.counters = {};
    numbering.ignored = [];
    setSampleMode(false);
    saveNumbering();
    if (numbering.auto) S.meta.no = nextInvoiceNumber(S.meta.date);
    save();
  }

  // The content of a brand-new data file: just the header row.
  function emptyCsvContent(kind) {
    if (kind === 'customers') return customerCsvContent([]);
    if (kind === 'items') return itemCsvContent([]);
    if (kind === 'invoices') return invoiceArchiveCsv([]);
    return profileCsvContent(kind, []);
  }

  async function restoreCsvConnection() {
    try {
      const directoryHandle = await withTimeout(getSavedCsvDirectory(), 4000, null);
      firstVisit = !directoryHandle;   // no folder remembered in this browser: welcome the user instead of asking for a database
      if (!directoryHandle) return;
      const permission = await directoryHandle.queryPermission({ mode: 'readwrite' });
      if (permission !== 'granted') {
        csvConnectionNotice = 'The saved CSV folder needs permission again. Use “Connect Database” to reconnect.';
        refreshCsvConnectionStatus();
        return;
      }
      await connectAllCsvs(directoryHandle, {
        requestPermission: false,
        showPicker: false,
        showErrors: false,
        rememberDirectory: false
      });
    } catch (error) {
      console.error('Could not restore the saved CSV connection.', error);
      csvConnectionNotice = 'The saved CSV folder could not be restored. Use “Connect Database” to reconnect.';
      refreshCsvConnectionStatus();
    }
  }

  // The template uses the names and order of the item list. Its example row is skipped when the file is imported.
  function itemCsvTemplate() {
    const rows = [
      ['Item name', 'HSN/SAC', 'Purchase price', 'Retail price', 'Wholesale price', 'Stock', 'Unit', 'GST %', 'Fee %', 'Active'],
      ['EXAMPLE - Basmati Rice (this row is not imported)', '1006', '78', '95', '90', '50', 'Kg', '5', '', 'yes']
    ];
    return `\uFEFF${rows.map(row => row.map(value => `"${String(value).replace(/"/g, '""')}"`).join(',')).join('\r\n')}\r\n`;
  }
  function downloadItemCsvTemplate() {
    const url = URL.createObjectURL(new Blob([itemCsvTemplate()], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'items-template.csv';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function importItemCsv(file) {
    const status = $('#itemImportStatus');
    if (!file) return;
    status.className = 'customer-import-status';
    status.textContent = '';
    try {
      if (!itemCsvHandle) {
        showCsvHelp('items', 'Connect the CSV file before importing items.');
        return;
      }
      if (!/\.csv$/i.test(file.name)) throw new Error('Choose a CSV file.');
      const parsed = parseItemCsv(await file.text());
      // Imported rows meet the same rules as the Add an item form (HSN/SAC of 4, 6 or 8 digits, no negative stock ...).
      const ruleProblems = parsed.items.map(item => itemValidationError(item, String(item.rate))).filter(Boolean);
      const items = parsed.items.filter(item => !itemValidationError(item, String(item.rate)));
      const invalidRows = parsed.invalidRows + ruleProblems.length;
      if (!items.length && ruleProblems.length) throw new Error(`No rows could be imported. ${ruleProblems[0]}`);
      const seen = new Set(itemOptions().map(itemDuplicateKey));
      const additions = items.filter(item => {
        const key = itemDuplicateKey(item);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      if (!additions.length) {
        status.classList.add('error');
        status.textContent = `No new items to add. ${invalidRows ? `${invalidRows} invalid row(s) skipped.` : 'All valid rows were already in the catalog.'}`;
        return;
      }
      await persistCatalogItems([...additions, ...catalogItems], true);
      selectedItems.clear();
      tableSort.item.key = null;
      itemFilter = 'all';
      directorySearch.item = '';
      directoryPagination.item.page = 1;
      render();
      openEditor('itemDirectory');
      const result = $('#itemImportStatus');
      result.classList.add('success');
      const n = parsed.notes || {};
      result.textContent = `${additions.length} item(s) imported and saved to items.csv. ${items.length - additions.length} duplicate(s) skipped.${invalidRows ? ` ${invalidRows} invalid row(s) skipped.` : ''}${ruleProblems.length ? ` For example: ${ruleProblems[0]}` : ''}${n.examples ? ` ${n.examples} example row(s) left out.` : ''}${n.unit ? ` ${n.unit} row(s) had a unit that is not in the list, so it was set to Nos.` : ''}${n.gst ? ` ${n.gst} row(s) had a GST % that is not used (0, 5, 18 or 40), so it was set to 18%. Check these items.` : ''}`;
      if (n.unit || n.gst) result.classList.replace('success', 'warning');
    } catch (error) {
      console.error('Could not import item CSV.', error);
      status.classList.add('error');
      status.textContent = error.message || 'Could not read the item CSV file.';
    }
  }

  async function addCatalogItem(form) {
    const formData = new FormData(form);
    const rate = Number(formData.get('rate'));
    const item = normalizeItem({
      name: formData.get('name'),
      hsn: formData.get('hsn') || '',
      rate,
      cost: formData.get('cost') || 0,
      stock: formData.get('stock'),
      wholesaleRate: formData.get('wholesaleRate'),
      unit: formData.get('unit'),
      gst: formData.has('gst') ? formData.get('gst') : 0,
      fee: formData.get('fee'),
      history: [{ date: isoDate(new Date()), rate }]
    });
    const status = $('#itemImportStatus');
    status.className = 'customer-import-status';
    status.textContent = '';
    if (!itemCsvHandle) {
      showCsvHelp('items', 'Connect the CSV file before adding an item.');
      return;
    }
    const feeText = String(formData.get('fee') || '').trim();
    if (feeText && !(Number(feeText) >= 0 && Number(feeText) <= 100)) {
      status.classList.add('error');
      status.textContent = 'The fee % must be between 0 and 100.';
      return;
    }
    const validationError = itemValidationError(item, String(formData.get('rate') || ''));
    if (validationError) {
      status.classList.add('error');
      status.textContent = validationError;
      return;
    }
    if (new Set(itemOptions().map(itemDuplicateKey)).has(itemDuplicateKey(item))) {
      status.classList.add('error');
      status.textContent = 'This item is already in the item list.';
      return;
    }
    const duplicateWarning = duplicateWarningFor(item);
    if (duplicateWarning) {
      status.classList.add('error');
      status.textContent = duplicateWarning;
      return;
    }
    try {
      // New items go to the top of the list; clear sort/filter/search so the new item is visible there.
      await persistCatalogItems([item, ...catalogItems], true);
      duplicateAcknowledged = '';
      selectedItems.clear();
      tableSort.item.key = null;
      itemFilter = 'all';
      directorySearch.item = '';
      directoryPagination.item.page = 1;
      render();
      openEditor('itemDirectory');
      const result = $('#itemImportStatus');
      result.classList.add('success');
      result.textContent = ['Item saved to items.csv.', ...itemWarnings(item)].join(' ');
    } catch (error) {
      console.error('Could not save catalog item.', error);
      status.classList.add('error');
      status.textContent = error.message;
    }
  }

  async function removeCatalogItem(index) {
    if (!itemCsvHandle) {
      showCsvHelp('items', 'Connect the item CSV before removing an item.');
      return;
    }
    const status = $('#itemImportStatus');
    const removedItem = catalogItems[index];
    try {
      await persistCatalogItems(catalogItems.filter((_, itemIndex) => itemIndex !== index), true);
      const entry = removedItem ? addToTrash('item', removedItem.name || 'Item', removedItem, index) : null;
      selectedItems.clear();
      render();
      openEditor('itemDirectory');
      if (entry) offerUndo(entry, `${entry.label} was deleted.`);
    } catch (error) {
      console.error('Could not remove catalog item.', error);
      status.className = 'customer-import-status error';
      status.textContent = error.message;
    }
  }

  async function saveCatalogItemEdit(index) {
    const form = $('#directoryDrawerForm');
    if (!itemCsvHandle) {
      showCsvHelp('items', 'Connect the item CSV before saving item edits.');
      return;
    }
    const status = $('#itemImportStatus');
    const field = key => String(new FormData(form).get(key) || '').trim();
    const rateValue = field('rate');
    const previous = catalogItems[index];
    const newRate = Number(rateValue);
    // Price history: keep every rate the item has had; log a new entry only when the rate changes.
    let history = [...(previous?.history || [])];
    if (previous && Number.isFinite(newRate) && newRate !== previous.rate) {
      if (!history.length) history.push({ date: '', rate: previous.rate });
      history.push({ date: isoDate(new Date()), rate: newRate });
    }
    const item = normalizeItem({
      name: field('name'),
      hsn: form.elements.namedItem('hsn') ? field('hsn') : (previous?.hsn || ''),
      rate: newRate,
      cost: field('cost') || 0,
      stock: field('stock'),
      wholesaleRate: field('wholesaleRate'),
      unit: field('unit'),
      gst: form.elements.namedItem('gst') ? field('gst') : previous?.gst,
      fee: form.elements.namedItem('fee') ? field('fee') : previous?.fee,
      active: previous?.active !== false,
      history
    });
    const showDrawerError = message => {
      $('#directoryDrawerError').textContent = message;
      $('#directoryDrawerError').hidden = false;
    };
    const feeText = field('fee');
    if (feeText && !(Number(feeText) >= 0 && Number(feeText) <= 100)) {
      showDrawerError('The fee % must be between 0 and 100.');
      return;
    }
    const validationError = itemValidationError(item, rateValue);
    if (validationError) {
      showDrawerError(validationError);
      return;
    }
    const key = itemDuplicateKey(item);
    if (itemOptions().some((existing, existingIndex) =>
      !(existingIndex === DEMO_ITEMS.length + index) && itemDuplicateKey(existing) === key)) {
      showDrawerError('An item with the same name and HSN/SAC already exists.');
      return;
    }
    const duplicateWarning = duplicateWarningFor(item, index);
    if (duplicateWarning) {
      showDrawerError(duplicateWarning.replace('Press the button again', 'Press Save changes again'));
      return;
    }
    const updatedItems = catalogItems.map((existing, itemIndex) => itemIndex === index ? item : existing);
    try {
      await persistCatalogItems(updatedItems, true);
      duplicateAcknowledged = '';
      directoryPagination.item.page = Math.min(
        directoryPagination.item.page,
        Math.max(1, Math.ceil(updatedItems.length / directoryPagination.item.pageSize))
      );
      closeDirectoryDrawer();
      render();
      openEditor('itemDirectory');
      $('#itemImportStatus').className = 'customer-import-status success';
      $('#itemImportStatus').textContent = ['Item details updated in items.csv.', ...itemWarnings(item)].join(' ');
    } catch (error) {
      console.error('Could not update item details.', error);
      $('#directoryDrawerError').textContent = error.message;
      $('#directoryDrawerError').hidden = false;
      status.className = 'customer-import-status error';
      status.textContent = error.message;
    }
  }

/* ---------- helpers ---------- */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const ml = s => esc(s).replace(/\s*\n\s*/g, ' ');
const round2 = n => Math.round((n + Number.EPSILON) * 100) / 100;
const fmt = n => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const rs = n => '₹' + fmt(n);
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dt = v => { const p = (v || '').split('-'); return p.length === 3 ? `${+p[2]} ${(docLang() === 'hi' ? HI_MON : MON)[+p[1] - 1]} ${p[0]}` : ''; };
const stName = c => { const x = STATES.find(a => a[0] === c); return x ? (docLang() === 'hi' ? (HI_STATES[x[1]] || x[1]) : x[1]) : c; };

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const two = n => n < 20 ? ONES[n] : TENS[Math.floor(n / 10)] + (n % 10 ? '-' + ONES[n % 10] : '');
const three = n => { const h = Math.floor(n / 100), r = n % 100; return (h ? ONES[h] + ' Hundred' + (r ? ' And ' : '') : '') + (r ? two(r) : ''); };
function words(n) {
  if (!n) return 'Zero';
  const p = [], cr = Math.floor(n / 1e7), la = Math.floor(n % 1e7 / 1e5), th = Math.floor(n % 1e5 / 1e3), rest = n % 1e3;
  if (cr) p.push(words(cr) + ' Crore');
  if (la) p.push(two(la) + ' Lakh');
  if (th) p.push(two(th) + ' Thousand');
  if (rest) p.push((p.length && rest < 100 ? 'And ' : '') + three(rest));
  return p.join(' ');   // Six Thousand Two Hundred And Five (no comma before And)
}
function totalWords(t) {
  t = round2(Math.abs(Number(t) || 0));               // never negative or fractional beyond paise
  if (docLang() === 'hi') return totalWordsHi(t);
  const r = Math.floor(t), ps = Math.round((t - r) * 100);
  return 'INR ' + words(r) + (r === 1 ? ' Rupee' : ' Rupees') + (ps ? ' And ' + two(ps) + (ps === 1 ? ' Paisa' : ' Paise') : '') + ' Only.';
}

/* ---------- GST calculation ---------- */
function calc() {
  const intra = Boolean(S.seller.state && S.meta.pos && S.seller.state === S.meta.pos);
  const mode = taxModeOf(S.seller), incl = S.priceMode === 'incl' && mode === 'gst';
  const rows = S.items.map(i => {
    const g = mode === 'none' ? 0 : Math.max(0, +i.gst || 0), q = Math.max(0, +i.qty || 0), r = Math.max(0, +i.rate || 0);
    const gross = r * q, wanted = Math.max(0, +i.disc || 0);
    const d = Math.min(wanted, gross);                 // a discount cannot be more than the line amount
    const capped = wanted > gross;
    const base = gross - d;
    let tx, tax, amt;
    if (incl) { amt = round2(base); tx = round2(base / (1 + g / 100)); tax = round2(amt - tx); }
    else { tx = round2(base); tax = round2(tx * g / 100); amt = round2(tx + tax); }
    const unit = incl ? r / (1 + g / 100) : r;
    const filled = Boolean(String(i.name || '').trim() || String(i.hsn || '').trim() || +i.rate || +i.disc);   // a quantity alone (the default 1) does not make a row count
    return { ...i, g, q, unit, tx, tax, amt, filled, capped };
  });
  const groups = {};
  rows.forEach(r => {
    if (r.filled) (groups[r.g] ||= { tax: 0 }).tax = round2(groups[r.g].tax + r.tax);
  });
  const beforeDiscount = round2(rows.reduce((a, r) => a + r.tx, 0));
  const grossBefore = round2(rows.reduce((a, r) => a + r.amt, 0));
  const disc = invoiceDiscountAmount(beforeDiscount, S.discount, grossBefore);
  let taxable = beforeDiscount;
  let sum = grossBefore;
  // Take `amount` off the taxable value, share it over the GST slabs in proportion to their taxable value,
  // then work the GST out again on what is left.
  const slabs = Object.keys(groups);
  const slabTaxable = {};
  rows.forEach(r => { if (r.filled) slabTaxable[r.g] = round2((slabTaxable[r.g] || 0) + r.tx); });
  const applyDiscount = amount => {
    let given = 0;
    slabs.forEach(g => {
      groups[g].taxable = slabTaxable[g] || 0;
      groups[g].discount = round2(amount * groups[g].taxable / beforeDiscount);
      given = round2(given + groups[g].discount);
    });
    const largest = slabs.reduce((best, g) => (groups[g].taxable > (groups[best]?.taxable ?? -1) ? g : best), slabs[0]);
    if (largest !== undefined) groups[largest].discount = round2(groups[largest].discount + amount - given);   // rounding leftover
    slabs.forEach(g => { groups[g].tax = round2((groups[g].taxable - groups[g].discount) * g / 100); });
    const net = round2(beforeDiscount - amount);
    return { net, gross: round2(net + slabs.reduce((a, g) => a + groups[g].tax, 0)) };
  };
  let discountAmount = disc.amount;
  let finalAdjust = 0;   // paise needed so a "discount on the final amount" leaves exactly the bill asked for
  if (disc.amount > 0) {
    let result = applyDiscount(discountAmount);
    if (S.discount?.basis === 'final' && S.discount?.type === 'amount' && disc.billDiscount) {
      // Paise rounding can leave the bill a paisa away from "bill amount minus the rupees given". Pick the nearest amount that hits it exactly.
      const target = round2(grossBefore - disc.billDiscount);
      const steps = [0];
      for (let p = 1; p <= 10; p++) steps.push(p / 100, -p / 100);   // try up to 10 paise either way, nearest first
      for (const step of steps) {
        const candidate = round2(disc.amount + step);
        if (candidate <= 0 || candidate > beforeDiscount) continue;
        const attempt = applyDiscount(candidate);
        if (attempt.gross === target) { discountAmount = candidate; result = attempt; break; }
      }
      if (discountAmount === disc.amount) {
        // GST is rounded per tax rate, so some bill totals cannot be reached by any discount. The 1-2 paise left over
        // are shown as a round-off line, so the customer pays exactly the figure asked for and the tax stays correct.
        result = applyDiscount(discountAmount);
        finalAdjust = round2(target - result.gross);
      }
    }
    taxable = result.net;
    sum = result.gross;
  }
  const total = S.round ? Math.round(sum) : round2(sum + finalAdjust);
  return { mode, intra, rows, groups, taxable, sum, total, roundoff: round2(total - sum), beforeDiscount, discount: discountAmount, discountPercent: beforeDiscount > 0 ? Math.round(discountAmount / beforeDiscount * 1e6) / 1e4 : 0, discountCapped: disc.capped, billDiscount: round2(grossBefore - sum) };
}

/* ---------- invoice markup ---------- */
// Phone layout of the invoice: which folded sections are open. Kept here so editing does not close them again.
const mobileOpen = new Set();
const mobileRowKey = key => /^row:/.test(key);
document.addEventListener('click', e => {
  const toggle = e.target.closest('[data-mtoggle]');
  if (!toggle) return;
  const key = toggle.dataset.mtoggle;
  if (mobileOpen.has(key)) mobileOpen.delete(key);
  else {
    if (mobileRowKey(key)) [...mobileOpen].filter(mobileRowKey).forEach(k => mobileOpen.delete(k));   // one item open at a time
    mobileOpen.add(key);
  }
  render();
  if (key === 'wm' && mobileOpen.has('wm')) showWatermarkSection();
  if (key === 'bottom' && mobileOpen.has('bottom') && matchMedia('(max-width: 767px)').matches) {   // opened: show it from the top, under the header
    requestAnimationFrame(() => { const bar = document.querySelector('#sheets [data-mtoggle="bottom"]'); if (bar) window.scrollTo({ top: bar.getBoundingClientRect().top + window.scrollY - 90, behavior: 'smooth' }); });
  }
});
function showWatermarkSection() {
  if (!matchMedia('(max-width: 767px)').matches) return;
  requestAnimationFrame(() => {
    const last = document.querySelector('#sheets .items-footer .part-pay-panel') || document.querySelector('#sheets .items-footer .wm-picker');
    const first = document.querySelector('#sheets .items-footer [data-mtoggle="wm"]');
    if (!last || !first) return;
    const bar = $('#mTotalBar')?.offsetHeight || 0, header = 84;
    const bottom = last.getBoundingClientRect().bottom, top = first.getBoundingClientRect().top;
    const hidden = bottom - (window.innerHeight - bar - 10);
    if (hidden > 0) window.scrollBy({ top: Math.min(hidden, top - header), behavior: 'smooth' });
  });
}

function sheetHTML(label) {
  label = L(label);
  const C = calc(), s = S.seller, m = S.meta, c = S.customer, b = S.bank;
  const customers = templatePreviewing ? [] : customerOptions();       // previews never list your real customers or items
  const availableItems = templatePreviewing ? [] : itemOptions();
  // HSN, value and GST are fetched from Item Details, so they are locked, and open up only on a custom item.
  // (An item whose name is not in Item Details, such as a row saved before custom items existed, counts as custom too.)
  const catalogNames = new Set(availableItems.map(item => String(item.name || '').trim().toLowerCase()));
  const isCustomRow = index => !templatePreviewing && (Boolean(S.items[index].custom) || (String(S.items[index].name || '').trim() !== '' && !catalogNames.has(String(S.items[index].name).trim().toLowerCase())));
  const hasItems = C.rows.some(r => r.filled);
  const hasCustomerDetails = ['name', 'gstin', 'phone', 'email', 'billing', 'shipping', 'shippingPhone', 'shippingEmail']
    .some(key => String(c[key] || '').trim());
  const signName = S.sign.companyName || s.name;
  const eb = (k, spacing = 'me-0') => k !== 'customer' || (archivePreviewInvoice && !archivePreviewEditing)
    ? ''
    : `<button class="eb no-print btn btn-sm btn-dark e ${spacing}" data-edit="${k}">Edit</button>`;
  const row = (l, v) => `<div>${l}</div><div>${v}</div>`;
  const dateRow = (l, v, key) => `<div>${l}</div><div class="inv-date-cell"><input type="date" class="inv-date-input no-print" value="${v || ''}" data-meta="${key}" ${key === 'due' || key === 'valid' ? `min="${esc(m.date || '')}"` : ''} aria-label="${l}" title="Select ${l.toLowerCase()}"><span class="inv-date-text">${dt(v)}</span></div>`;
  const taxMode = C.mode || 'gst', nonGst = taxMode !== 'gst', feeName = taxNameOf(s);
  const registeredBill = taxMode === 'none' && Boolean(s.gstin);   // the bill of supply of a GST-registered seller: it shows HSN/SAC and the buyer's GSTIN (CGST Rule 49)
  const showHsn = taxMode === 'gst' || registeredBill;
  const missingHsn = registeredBill ? C.rows.map((r, i) => (r.filled && !String(r.hsn || '').trim() ? i + 1 : 0)).filter(Boolean) : [];
  const stTax = stateTaxWord(s.state);   // SGST, or UTGST for a union territory without a legislature
  const taxLabel = taxMode === 'own' ? feeName : C.intra ? `CGST+${stTax}` : 'IGST';
  const cs1 = taxMode === 'none' ? (registeredBill ? 5 : 4) : taxMode === 'own' ? 5 : 6, cs2 = taxMode === 'none' ? 1 : 2;   // the printed totals span the columns that are shown
  const taxableLabel = taxMode === 'own' ? L('Amount') : L('Taxable Amount'), showTaxable = taxMode !== 'none';

  let taxRows = '';
  let printTaxRows = '';
  Object.keys(C.groups).sort((a, b) => a - b).forEach(g => {
    const t = C.groups[g].tax;
    if (taxMode === 'none') return;
    if (taxMode === 'own') {   // your own fee: one line for each rate, no CGST / SGST split
      if (!(+g > 0)) return;
      const label = `${esc(feeName)} ${g}%`;
      taxRows += row(label, rs(t));
      printTaxRows += `<tr><td colspan="${cs1}">${label}</td><td colspan="${cs2}">${rs(t)}</td></tr>`;
      return;
    }
    if (C.intra) {
      const h = round2(t / 2);
      const label = `GST ${g}% (CGST ${g / 2}% + ${stTax} ${g / 2}%)`;
      const value = `${rs(t)} (${rs(h)} + ${rs(round2(t - h))})`;
      taxRows += `<div>${label}</div><div>${value}</div>`;
      printTaxRows += `<tr><td colspan="${cs1}">${label}</td><td colspan="${cs2}">${value}</td></tr>`;
    }
    else {
      const label = `IGST ${g}%`;
      const value = rs(t);
      taxRows += row(label, value);
      printTaxRows += `<tr><td colspan="${cs1}">${label}</td><td colspan="${cs2}">${value}</td></tr>`;
    }
  });
  const roundRow = S.round || C.roundoff ? row(L('Round off'), (C.roundoff < 0 ? '-' : '') + rs(Math.abs(C.roundoff))) : '';
  const printRoundRow = S.round || C.roundoff
    ? `<tr><td colspan="${cs1}">${L('Round off')}</td><td colspan="${cs2}">${(C.roundoff < 0 ? '-' : '') + rs(Math.abs(C.roundoff))}</td></tr>`
    : '';
  const discountLabel = S.discount?.type === 'amount' && !nonGst ? L('Discount (before GST)') : `${L('Discount')} (${+C.discountPercent.toFixed(2)}%)`;
  const discountRows = C.discount ? row(L('Amount before discount'), rs(C.beforeDiscount)) + row(discountLabel, '- ' + rs(C.discount)) : '';
  const printDiscountRows = C.discount
    ? `<tr><td colspan="${cs1}">${L('Amount before discount')}</td><td colspan="${cs2}">${rs(C.beforeDiscount)}</td></tr><tr><td colspan="${cs1}">${discountLabel}</td><td colspan="${cs2}">- ${rs(C.discount)}</td></tr>`
    : '';
  const payInfo = currentInvoicePayment();
  const partPaid = payInfo && payInfo.state === 'part';
  // The customer's credit from a credit note: live while the invoice is being made, from its payments once saved.
  const liveCredit = !archivePreviewInvoice || archivePreviewEditing;
  const savedCredit = payInfo ? money2(payInfo.rows.filter(p => p.mode === 'credit').reduce((sum, p) => sum + money2(p.amount), 0)) : 0;
  const creditUsed = liveCredit ? (currentCreditApplied() || savedCredit) : savedCredit;
  const settleRows = [];   // [label, value, is the main line]
  if (hasItems && creditUsed > 0) settleRows.push([L('Less: customer credit'), `−${rs(creditUsed)}`, false]);
  if (partPaid) {
    const cash = money2(payInfo.paid - savedCredit);
    if (cash > 0) settleRows.push([L('Amount paid'), rs(cash), false]);
    settleRows.push([L('Balance due'), rs(payInfo.due), true]);
  } else if (hasItems && creditUsed > 0) {
    if (payInfo && payInfo.state === 'paid') { const cash = money2(payInfo.paid - savedCredit); if (cash > 0) settleRows.push([L('Amount paid'), rs(cash), false]); }
    else settleRows.push([L('Amount to pay'), rs(Math.max(0, money2(C.total - creditUsed))), true]);
  }
  const printPaidRows = settleRows.map(([l, v, main]) => `<tr class="${main ? 'due-row' : 'paid-row'}"><td colspan="${cs1}">${main ? `<b>${l}</b>` : l}</td><td colspan="${cs2}">${main ? `<b>${v}</b>` : v}</td></tr>`).join('');
  const amountToCollect = payInfo && !payInfo.legacy ? payInfo.due : money2(Math.max(0, C.total - creditUsed));
  const printTotals = `${printDiscountRows}${showTaxable ? `<tr><td colspan="${cs1}">${taxableLabel}</td><td colspan="${cs2}">${hasItems ? rs(C.taxable) : ''}</td></tr>` : ''}${printTaxRows}${printRoundRow}<tr><td colspan="${cs1}">${L('Total')}</td><td colspan="${cs2}"><b>${hasItems ? rs(C.total) : ''}</b></td></tr>${printPaidRows}`;
  const items = C.rows.map((r, i) => `<tr>
    <td class="c">${i + 1}</td><td ><b>${esc(r.name)}</b></td><td class="c">${esc(r.hsn)}</td>
    <td class="n">${rs(r.unit)}</td><td class="c">${r.q}</td><td class="n">${rs(r.tx)}</td>
    <td class="n">${rs(r.tax)}<br><b>${taxLabel} (${r.g}%)</b></td><td class="n">${rs(r.amt)}</td></tr>`).join('');

  let qr = '';
  if (b.upi && typeof qrcode !== 'undefined') {
    const q = qrcode(0, 'M');
    q.addData(`upi://pay?pa=${b.upi}&pn=${encodeURIComponent(s.name)}${b.qrAmt && amountToCollect > 0 ? '&am=' + amountToCollect.toFixed(2) : ''}&cu=INR`);
    q.make(); qr = q.createImgTag(3, 0);
  }
  const terms = S.terms.list.filter(term => term.trim()).map((term, i) => `${i + 1}. ${esc(term)}`).join('<br>');
  const ship = c.shipSame ? c.billing : c.shipping;
  const showCustGstin = Boolean(c.gstin) && showHsn;   // the buyer's GSTIN goes with the HSN: GST invoices and a registered seller's bill of supply. Rule 46(d) / 49(d): a registered buyer's GSTIN is compulsory, so it can no longer be hidden
  const shipContact = c.shipSame
    ? `${c.phone ? `<br><b>${L('Phone:')}</b> ` + esc(c.phone) : ''}${c.email ? `<br><b>${L('Email:')}</b> ` + esc(c.email) : ''}${showCustGstin ? '<br><b>GSTIN:</b> ' + esc(c.gstin) : ''}`
    : `${c.shippingPhone ? `<br><b>${L('Ph:')}</b> ` + esc(c.shippingPhone) : ''}${c.shippingEmail ? `<br><b>${L('Email:')}</b> ` + esc(c.shippingEmail) : ''}`;

  const st = invoiceStyle();
  const smallPaper = document.body.classList.contains('printing') && ['a5', 'a4half'].includes(invoicePaper());   // smaller pages use the compact layout
  const sheetClasses = ['sheet', `tpl-${st.template}`, st.compact || smallPaper ? 'is-compact' : '', nonGst ? `tax-${taxMode}` : '', registeredBill ? 'with-hsn' : '', st.showLogo ? '' : 'no-logo', st.accent.toLowerCase() === '#000000' ? '' : 'accented', st.fontSize !== 'md' ? `fs-${st.fontSize}` : '', st.logoPosition === 'left' ? 'logo-left' : '', ...['meta', 'ship', 'tax', 'bottom', 'wm'].filter(k => mobileOpen.has(k)).map(k => 'mo-' + k)].filter(Boolean).join(' ');

  /* ---- Shared pieces: every template shows the same content; a template only arranges these differently. ---- */
  const mToggle = (key, text) => `<button type="button" class="m-toggle no-print" data-mtoggle="${key}" aria-expanded="${mobileOpen.has(key)}">${text} <span class="m-chev" aria-hidden="true">▾</span></button>`;
  const sellerInfo = `<div class="m-seller"><b class="comp-name">${esc(s.name)}</b>${mToggle('meta', 'Invoice details')}<span class="m-more">${taxMode === 'gst' ? (s.gstin ? `<br><b>GSTIN:</b> ${esc(s.gstin)}` : '') : sellerGstinShown(s) ? `<br><b>GSTIN:</b> ${esc(s.gstin)}` : ''}<br><b>${L('Address:')}</b> <span class="address-text">${ml(s.addr)}</span><br><b>${L('Mobile:')}</b> ${esc(s.mobile)}<br><b>${L('Email:')}</b> ${esc(s.email)}</span></div>`;
  const sellerElegant = `<div class="le-seller m-seller"><b class="comp-name">${esc(s.name)}</b>${mToggle('meta', 'Invoice details')}<span class="m-more"><div class="le-contact">${[s.addr ? `<span class="address-text">${ml(s.addr)}</span>` : '', s.mobile ? `${L('Mobile:')} ${esc(s.mobile)}` : '', s.email ? `${L('Email:')} ${esc(s.email)}` : ''].filter(Boolean).join('<span class="le-dot">•</span>')}</div>${sellerGstinShown(s) ? `<div class="le-gstin">GSTIN: ${esc(s.gstin)}</div>` : ''}</span></div>`;
  const logoDiv = !st.showLogo ? '' : `<div class="logo">${imageSrc(s.logo) ? `<img src="${esc(imageSrc(s.logo))}" alt="Logo">` : ''}</div>`;
  const dateInput = (l, v, key) => `<input type="date" class="inv-date-input no-print" value="${v || ''}" data-meta="${key}" ${key === 'due' || key === 'valid' ? `min="${esc(m.date || '')}"` : ''} aria-label="${l}" title="Select ${l.toLowerCase()}"><span class="inv-date-text">${dt(v)}</span>`;
  const quote = isQuotation();
  const creditNote = S.docType === 'creditnote' ? (S.creditNote || {}) : S.docType === 'debitnote' ? (S.debitNote || {}) : null;   // a credit or a debit note
  const noteWord = S.docType === 'debitnote' ? 'Debit Note' : 'Credit Note';
  const compNote = isComposition(s) && !quote ? `<div class="composition-note">${L(COMPOSITION_WORDING)}</div>` : '';
  const docTitle = creditNote ? L(noteWord.toUpperCase()) : quote ? L('QUOTATION') : nonGst ? esc(L(billTitleOf(s))) : L('TAX INVOICE');
  if (quote) label = '';
  const numberText = archivePreviewInvoice && archivePreviewInvoice.status === 'draft' ? esc(L('Draft')) : esc(m.no);   // a draft has no number yet
  const metaItemsAll = creditNote
    ? [[L(noteWord + ' No'), numberText, false], [L(noteWord + ' Date'), esc(dt(m.date)), false], [L('Against Invoice'), `${esc(creditNote.against || '')}${creditNote.againstDate ? ` <span class="cn-against-date">(${esc(dt(creditNote.againstDate))})</span>` : ''}`, false], [L('Place of Supply'), stName(m.pos), false], [L('Reason'), `${esc(L(creditNote.reasonText || ''))}${creditNote.note ? ` – ${esc(creditNote.note)}` : ''}`, false]]
    : quote
    ? [[L('Quotation No'), numberText, false], [L('Quotation Date'), dateInput('Quotation Date', m.date, 'date'), true], [L('Place of Supply'), stName(m.pos), false], [L('Valid Until'), dateInput('Valid Until', m.valid, 'valid'), true]]
    : [[L(nonGst ? 'Bill No' : 'Invoice No'), numberText, false], [L(nonGst ? 'Bill Date' : 'Invoice Date'), dateInput(nonGst ? 'Bill Date' : 'Invoice Date', m.date, 'date'), true], [L('Place of Supply'), stName(m.pos), false], ...(nonGst ? [] : [[L('Reverse Charge'), L('No'), false]]), [L('Due Date'), dateInput('Due Date', m.due, 'due'), true]];   // Rule 46(p): the tax invoice says whether tax is payable on reverse charge
  const metaItems = nonGst ? metaItemsAll.filter(([l]) => l !== L('Place of Supply')) : metaItemsAll;   // a plain bill has no place of supply
  const metaRows = metaItems.map(([l, v, isDate]) => isDate ? `<div>${l}</div><div class="inv-date-cell">${v}</div>` : `<div>${l}</div><div>${v}</div>`).join('');
  const metaChips = metaItems.map(([l, v, isDate]) => `<div class="meta-chip"><span class="meta-chip-label">${l}</span><span class="meta-chip-value ${isDate ? 'inv-date-cell' : ''}">${v}</span></div>`).join('');
  const canToggleGstin = Boolean(c.gstin) && showHsn && !(archivePreviewInvoice && !archivePreviewEditing);
  // (the "Show GSTIN" tick was removed: Rule 46(d) and 49(d) make a registered buyer's GSTIN compulsory.) This slot now holds the old-rate tick.
  const gstinToggle = taxMode === 'gst' && !quote && !creditNote && !(archivePreviewInvoice && !archivePreviewEditing)
    ? `<label class="gstin-show-toggle no-print" title="Tick only if the supply or the advance was before 22 September 2025 (section 14): then 12% or 28% can be chosen"><input type="checkbox" class="form-check-input" data-oldrate="1" ${S.meta.oldRate === true ? 'checked' : ''}> Old rate (before 22 Sep 2025)</label>`
    : '';
  const gstinHiddenNote = '';
  // Rule 53(1A): a credit or debit note to a buyer WITHOUT a GSTIN shows the delivery address and the state name and code too.
  const unregNoteExtra = creditNote && !String(c.gstin || '').trim()
    ? `<br><b>${L('Delivery address:')}</b> <span class="address-text">${ml(c.shipSame === false && String(c.shipping || '').trim() ? c.shipping : c.billing)}</span>${m.pos ? `<br><b>${L('State:')}</b> ${esc(stName(m.pos))} (${esc(m.pos)})` : ''}`
    : '';
  const custInner = `    <div class="cust-header"><b class="cust-section-title cust-heading">${L('Customer Details:')}</b>
      <div class="cust-picker-wrap no-print">
        <input type="text" class="cust-search-input" placeholder="Search or select customer…" value="${esc(c.name)}" data-custpick="1" autocomplete="off">
        <div class="cust-dropdown" id="custDropdown">
          <div class="cust-dropdown-list">
            ${customers.map((dc, i) => dc.active === false ? '' : `<div class="cust-option" data-custidx="${i}">
            <span class="cust-opt-name">${esc(dc.name)}</span>
            <span class="cust-opt-loc">${esc(dc.billing.split('\n').pop())}</span>
            </div>`).join('')}
          </div>
        </div>
      </div>
      ${hasCustomerDetails ? eb('customer', '') : ''}
      ${hasCustomerDetails ? '<button type="button" class="cust-clear-btn no-print" data-custclear="1" aria-label="Clear selected customer" title="Clear selected customer">Clear</button>' : ''}
      <button type="button" class="cust-add-btn no-print ms-5" data-custedit="1" aria-label="Add custom customer" title="Add custom customer">Add Customer <svg width="14" height="14" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
            <path fill-rule="evenodd"
              d="M10 3a1 1 0 011 1v5h5a1 1 0 110 2h-5v5a1 1 0 11-2 0v-5H4a1 1 0 110-2h5V4a1 1 0 011-1z"
              clip-rule="evenodd" />
          </svg></button>
      </div>
      <span class="cust-name-print">${esc(c.name)}</span>
      <b class="cust-section-title cust-address-label">${L('Address:')}</b>
      <span class="cust-address cust-address-value fw-light"><span class="address-text">${ml(c.billing)}</span>${c.phone ? `<br><b>${L('Phone:')}</b> ` + esc(c.phone) : ''}${c.email ? `<br><b>${L('Email:')}</b> ` + esc(c.email) : ''}${showCustGstin ? '<br><b>GSTIN:</b> ' + esc(c.gstin) : ''}${unregNoteExtra}</span>
    <div class="price-list-corner no-print">${quote ? '' : mToggle('ship', 'Shipping address')}${gstinToggle}<select class="form-select form-select-sm price-list-select no-print" data-pricelist="1" aria-label="Price list for this invoice" title="Price list: decides which rate is used when you pick items">${PRICE_LISTS.map(([value, label]) => `<option value="${value}" ${value === normalizePriceList(c.priceList) ? 'selected' : ''}>${label}</option>`).join('')}</select>${gstinHiddenNote}</div>`;
  // "Shipping address:" with a dropdown beside it: same as billing (the default), a saved address, or another address.
  const shipOptions = customerShipOptions(c);
  const canPickShip = Boolean(String(c.name || '').trim()) && !(archivePreviewInvoice && !archivePreviewEditing);
  const shipValue = c.shipSame ? '' : (() => { const i = shipOptions.findIndex(a => a.address === c.shipping); return i >= 0 ? String(i) : 'other'; })();
  const shipLabel = (a, i) => {
    const short = String(a.address || '').replace(/\s+/g, ' ').trim();
    const text = short.length > 34 ? `${short.slice(0, 33)}…` : short;
    return a.label && a.label !== 'Shipping address' ? `${a.label}: ${text}` : text || `Saved address ${i + 1}`;
  };
  const shipPicker = canPickShip
    ? `<select class="form-select form-select-sm ship-to-select no-print" data-shipto="1" aria-label="Ship to" title="Where this invoice is shipped to">
        <option value="" ${shipValue === '' ? 'selected' : ''}>Same as billing</option>
        ${shipOptions.map((a, i) => `<option value="${i}" ${shipValue === String(i) ? 'selected' : ''}>${esc(shipLabel(a, i))}</option>`).join('')}
        <option value="other" ${shipValue === 'other' ? 'selected' : ''}>${shipValue === 'other' ? 'Other address (edit…)' : 'Other address…'}</option>
      </select>`
    : '';
  const shipInner = `<div class="ship-head"><b>${L('Shipping address:')}</b>${shipPicker}</div><span class="fw-light">${String(ship || '').trim() ? `<b>${L('Address:')}</b> ` : ''}<span class="address-text">${ml(ship)}</span>${shipContact}</span>`;
  const bankDetailsHTML = `<div><b>${L('Bank Details:')} </b><br> <span class="fw-light">${L('Bank:')} ${esc(b.bank)}<br>${L('Account #:')} ${esc(b.acc)}<br>IFSC: ${esc(b.ifsc)}<br>${L('Branch:')} ${esc(b.branch)}</span></div>`;
  const qrHTML = `<div><b>${L('Pay using UPI:')}</b><div class="qr qr-code">${qr}</div></div>`;
  const signInner = `<b>${L('Authorized Signatory')}</b>${imageSrc(S.sign.sig) ? `<img src="${esc(imageSrc(S.sign.sig))}" alt="Signature">` : '<span style="height:60px"></span>'}${signName ? `<span>${L('For')} ${esc(signName)}</span>` : ''}`;
  const termsInner = `<b>${L('Terms and Conditions:')}</b><br> <span class="fw-light">${terms}</span>`;

  const ewayTopLine = typeof ewayPrintHTML === 'function' ? ewayPrintHTML(L) : '';
  /* ---- Top section layouts (title, seller, invoice details, customer) ---- */
  const topLayouts = {
    classic: () => `<div class="top"><h1>${docTitle}</h1>${ewayTopLine}<span>${label}</span></div>

  <div class="blk two sellerrow border-bottom-0">
    <div class="cell border-end-0 align-items-center">${eb('seller')}
      ${sellerInfo}
      ${logoDiv}
    </div>
    <div class="cell p0 m-meta-box"><div class="meta sec pt-0">${eb('meta')}
      ${metaRows}
    </div></div>
  </div>

  <div class="blk two ${quote ? 'single' : ''}">
    <div class="cell cust-cell ${quote ? '' : 'border-end-0'}">${custInner}</div>
    ${quote ? '' : `<div class="cell Shipping1 ">${shipInner}</div>`}
  </div>`,
    modern: () => `<div class="lay-top lay-modern-top">
    <div class="lm-band">
      <div class="lm-brand cell">${eb('seller')}${logoDiv}${sellerInfo}</div>
      <div class="lm-title"><h1>${docTitle}</h1><span>${label}</span></div>
    </div>
    <div class="lm-chips cell m-meta-box">${eb('meta')}${metaChips}</div>
    <div class="lm-parties ${quote ? 'single' : ''}">
      <div class="lm-party cell cust-cell">${custInner}</div>
      ${quote ? '' : `<div class="lm-party cell Shipping1">${shipInner}</div>`}
    </div>
  </div>`,
    minimal: () => `<div class="lay-top lay-minimal-top">
    <div class="mn-head">
      <div class="mn-brand cell">${eb('seller')}${logoDiv}${sellerInfo}</div>
      <div class="mn-title">
        <h1>${docTitle}</h1><span>${label}</span>
        <div class="mn-meta m-meta-box">${metaItems.map(([l, v, isDate]) => `<div class="mn-meta-row"><span>${l}</span><b class="${isDate ? 'inv-date-cell' : ''}">${v}</b></div>`).join('')}</div>
      </div>
    </div>
    <div class="mn-parties ${quote ? 'single' : ''}">
      <div class="mn-party cell cust-cell">${custInner}</div>
      ${quote ? '' : `<div class="mn-party cell Shipping1">${shipInner}</div>`}
    </div>
  </div>`,
    corporate: () => `<div class="lay-top lay-corp-top">
    <div class="cp-head">
      <div class="cp-brand cell">${eb('seller')}${logoDiv}${sellerInfo}</div>
      <div class="cp-doc">
        <h1>${docTitle}</h1><span>${label}</span>
        <div class="cp-meta m-meta-box">${metaItems.map(([l, v, isDate]) => `<span>${l}</span><b class="${isDate ? 'inv-date-cell' : ''}">${v}</b>`).join('')}</div>
      </div>
    </div>
    <div class="cp-parties ${quote ? 'single' : ''}">
      <div class="cp-party cell cust-cell">${custInner}</div>
      ${quote ? '' : `<div class="cp-party cell Shipping1">${shipInner}</div>`}
    </div>
  </div>`,
    elegant: () => `<div class="lay-top lay-elegant-top">
    <div class="le-head cell">${eb('seller')}${logoDiv}${sellerElegant}</div>
    <div class="le-title"><div class="le-title-text"><h1>${docTitle}</h1><span>${label}</span></div></div>
    <div class="le-chips cell m-meta-box">${eb('meta')}${metaChips}</div>
    <div class="le-parties ${quote ? 'single' : ''}">
      <div class="le-party cell cust-cell">${custInner}</div>
      ${quote ? '' : `<div class="le-party cell Shipping1">${shipInner}</div>`}
    </div>
  </div>`
  };

  /* ---- Bottom section layouts (bank, UPI QR, signature, terms) ---- */
  const bottomLayouts = {
    classic: () => {
      const showQr = st.showQr && !quote;   // no payment QR on a quotation
      const bankCell = st.showBank || showQr;
      const bankInner = (st.showBank ? bankDetailsHTML : '') + (showQr ? qrHTML : '');
      const bankSign = bankCell || st.showSignature
        ? `<div class="blk two ${bankCell && st.showSignature ? '' : 'single'}">
    ${bankCell ? `<div class="cell">${eb('bank')}<div class="upi">${bankInner}</div></div>` : ''}
    ${st.showSignature ? `<div class="cell signbox">${eb('sign')}${signInner}</div>` : ''}
  </div>` : '';
      const termsBlock = st.showTerms
        ? `<div class="blk"><div class="cell terms-cell">${eb('terms')}${termsInner}</div></div>` : '';
      return bankSign + termsBlock;
    },
    modern: () => {
      const cards = [
        st.showBank ? `<div class="lm-card cell">${eb('bank')}${bankDetailsHTML}</div>` : '',
        st.showQr && !quote ? `<div class="lm-card cell">${qrHTML}</div>` : '',
        st.showSignature ? `<div class="lm-card cell signbox">${eb('sign')}${signInner}</div>` : ''
      ].filter(Boolean);
      const cardRow = cards.length ? `<div class="lm-bottom" style="--cols:${cards.length}">${cards.join('')}</div>` : '';
      const termsStrip = st.showTerms ? `<div class="lm-terms cell">${eb('terms')}${termsInner}</div>` : '';
      return cardRow + termsStrip;
    },
    minimal: () => {
      const cols = [
        st.showBank ? `<div class="mn-block cell">${eb('bank')}${bankDetailsHTML}</div>` : '',
        st.showQr && !quote ? `<div class="mn-block mn-qr cell">${qrHTML}</div>` : '',
        st.showSignature ? `<div class="mn-block mn-sign cell signbox">${eb('sign')}${signInner}</div>` : ''
      ].filter(Boolean);
      const colRow = cols.length ? `<div class="mn-cols" style="--cols:${cols.length}">${cols.join('')}</div>` : '';
      const termsStrip = st.showTerms ? `<div class="mn-terms cell">${eb('terms')}${termsInner}</div>` : '';
      return colRow + termsStrip;
    },
    corporate: () => {
      const cards = [
        st.showBank ? `<div class="cp-card cell">${eb('bank')}${bankDetailsHTML}</div>` : '',
        st.showQr && !quote ? `<div class="cp-card cp-qr cell">${qrHTML}</div>` : '',
        st.showSignature ? `<div class="cp-card cp-sign cell signbox">${eb('sign')}${signInner}</div>` : ''
      ].filter(Boolean);
      const cardRow = cards.length ? `<div class="cp-cards" style="--cols:${cards.length}">${cards.join('')}</div>` : '';
      const termsStrip = st.showTerms ? `<div class="cp-terms cell">${eb('terms')}${termsInner}</div>` : '';
      return cardRow + termsStrip;
    },
    elegant: () => {
      const cards = [
        st.showBank ? `<div class="le-card cell">${eb('bank')}${bankDetailsHTML}</div>` : '',
        st.showQr && !quote ? `<div class="le-card le-qr cell">${qrHTML}</div>` : '',
        st.showSignature ? `<div class="le-card cell signbox">${eb('sign')}${signInner}</div>` : ''
      ].filter(Boolean);
      const cardRow = cards.length ? `<div class="le-cards" style="--cols:${cards.length}">${cards.join('')}</div>` : '';
      const termsStrip = st.showTerms ? `<div class="le-terms cell">${eb('terms')}${termsInner}</div>` : '';
      return cardRow + termsStrip;
    }
  };
  const topHTML = (st.template && st.template !== 'classic' && topLayouts[st.template] ? ewayTopLine : '') + (topLayouts[st.template] || topLayouts.classic)();
  const bottomHTML = (bottomLayouts[st.template] || bottomLayouts.classic)();

  const watermark = S.cancelled ? CANCELLED_STAMP : invoiceStampFor(S.watermark);   // once payments are recorded: Paid / Part paid / Not paid

  // Thermal paper: a compact receipt. It is used only for print / PDF / picture output; the screen keeps the normal editable sheet.
  if (document.body.classList.contains('printing') && PAPERS[invoicePaper()].receipt) {
    const paperKey = invoicePaper();
    const filled = C.rows.map((r, i) => ({ r, line: S.items[i] || {} })).filter(({ r }) => r.filled);
    const rcLine = (left, right, cls = '') => `<div class="rc-row ${cls}"><span>${left}</span><span>${right}</span></div>`;
    const rcItems = filled.map(({ r, line }) => `<div class="rc-item">
      <div class="rc-item-name">${esc(r.name)}</div>
      ${rcLine(`${esc(String(r.q))}${line.unit ? ' ' + esc(line.unit) : ''} × ${rs(r.unit)}`, rs(r.amt))}
      ${taxMode === 'none' ? (registeredBill && r.hsn ? `<div class="rc-item-sub">HSN ${esc(r.hsn)}</div>` : '') : taxMode === 'own' && !(r.g > 0) ? '' : `<div class="rc-item-sub">${!nonGst && r.hsn ? 'HSN ' + esc(r.hsn) + ' · ' : ''}${taxLabel} ${r.g}% = ${rs(r.tax)}</div>`}
    </div>`).join('') || '<div class="rc-empty">No items</div>';
    const rcTax = taxMode === 'none' ? '' : Object.keys(C.groups).sort((a, b) => a - b).filter(g => taxMode !== 'own' || +g > 0).map(g => rcLine(`${taxLabel} ${g}%`, rs(C.groups[g].tax))).join('');
    const rcCustomer = c.name ? `<div class="rc-block"><b>${esc(c.name)}</b>${c.phone ? '<br>' + L('Phone:') + ' ' + esc(c.phone) : ''}${showCustGstin ? '<br>GSTIN: ' + esc(c.gstin) : ''}</div>` : '';
    return `<section class="sheet receipt receipt-${paperKey === 'thermal58' ? '58' : '80'}">
      ${watermark ? `<div class="inv-watermark ${watermark.cls}" aria-hidden="true">${watermark.text}</div>` : ''}
      <div class="rc-center rc-seller"><b class="rc-name">${esc(s.name)}</b>
        ${s.addr ? `<div>${ml(s.addr)}</div>` : ''}${s.mobile ? `<div>${L('Mobile:')} ${esc(s.mobile)}</div>` : ''}${sellerGstinShown(s) ? `<div>GSTIN: ${esc(s.gstin)}</div>` : ''}</div>
      ${isComposition(s) && !quote ? `<div class="rc-center composition-note">${L(COMPOSITION_WORDING)}</div>` : ''}
      <div class="rc-center rc-title">${S.docType === 'creditnote' ? L('CREDIT NOTE') : S.docType === 'debitnote' ? L('DEBIT NOTE') : quote ? L('QUOTATION') : nonGst ? esc(L(billTitleOf(s))) : L('TAX INVOICE')}</div>
      <div class="rc-block">${S.docType === 'creditnote' || S.docType === 'debitnote' ? rcLine(L('Against Invoice'), esc((S.creditNote || S.debitNote)?.against || '')) : ''}${rcLine(S.docType === 'creditnote' ? L('Credit Note No') : S.docType === 'debitnote' ? L('Debit Note No') : quote ? L('Quotation No') : L(nonGst ? 'Bill No' : 'Invoice No'), archivePreviewInvoice && archivePreviewInvoice.status === 'draft' ? esc(L('Draft')) : esc(m.no))}${rcLine(L('Date'), esc(dt(m.date)))}${m.pos && !nonGst ? rcLine(L('Place of Supply'), esc(stName(m.pos))) : ''}</div>
      ${rcCustomer}
      ${typeof ewayPrintHTML === 'function' ? ewayPrintHTML(L) : ''}
      <div class="rc-rule"></div>
      ${rcItems}
      <div class="rc-rule"></div>
      ${C.discount ? rcLine(L('Amount before discount'), rs(C.beforeDiscount)) + rcLine(discountLabel, '- ' + rs(C.discount)) : ''}
      ${showTaxable ? rcLine(taxableLabel, hasItems ? rs(C.taxable) : '') : ''}
      ${rcTax}
      ${S.round || C.roundoff ? rcLine(L('Round off'), (C.roundoff < 0 ? '-' : '') + rs(Math.abs(C.roundoff))) : ''}
      <div class="rc-rule rc-rule-strong"></div>
      ${rcLine(L('Total'), hasItems ? rs(C.total) : '', 'rc-total')}
      ${settleRows.map(([l, v, main]) => rcLine(main ? `<b>${l}</b>` : l, main ? `<b>${v}</b>` : v)).join('')}
      <div class="rc-rule"></div>
      ${qr && st.showQr && !quote ? `<div class="rc-center rc-qr"><div>${L('Pay using UPI:')}</div>${qr}</div>` : ''}
      ${st.showTerms && terms ? `<div class="rc-terms">${terms}</div>` : ''}
      <div class="rc-center rc-thanks">Thank you! Visit again.</div>
    </section>`;
  }

  const feeCss = text => "'" + String(text).replace(/[^\p{L}\p{N} %.\-]/gu, '') + "'";   // the fee's name as a CSS string for the phone and tablet card labels
  return `<section class="${sheetClasses}" style="${accentVars(st.accent)}${taxMode === 'own' ? `;--lbl-gst:${feeCss(feeName + ' %')};--lbl-tax:${feeCss(feeName)}` : ''}">
  ${watermark ? `<div class="inv-watermark ${watermark.cls}" aria-hidden="true">${watermark.text}</div>` : ''}
  ${topHTML}
  <div class="sec items-section">
  ${compNote}
  <table class="items"><thead style="background: #e3e3e385;"><tr><th>#</th><th class="text-start">${L('Item')}</th><th class="text-start">${L('HSN/SAC')}</th><th class="text-start">${L('Rate')}</th><th class="no-print text-start">Qty</th><th class="print-only-th">${L('Qty')}</th><th class="text-start">${L('Value')}</th><th class="no-print text-start">${taxMode === 'own' ? esc(feeName) + ' %' : 'GST %'}</th><th class="text-start">${taxMode === 'own' ? esc(feeName) : L('Tax Amount')}</th><th class="text-end">${taxMode === 'none' ? L('Amount') : L('Total Amount')}</th><th class="no-print">Delete</th></tr></thead>
  <tbody>${C.rows.map((r, i) => {
    const quantityUnit = QUANTITY_UNITS.includes(S.items[i].unit) ? S.items[i].unit : 'Nos';
    const quantityMenuOpen = openQuantityMenuRow === i;
    const rateFitsOneLine = Math.abs(r.unit) <= 10000000;
    const valueFitsOneLine = Math.abs(r.tx) <= 10000000;
    const taxFitsOneLine = Math.abs(r.tax) <= 10000000;
    const totalFitsOneLine = Math.abs(r.amt) <= 10000000;
    return `<tr class="m-row${isCustomRow(i) || mobileOpen.has('row:' + i) ? ' m-open' : ''}">
    <td class="c">${i + 1}</td>
    <td class="item-name-cell">
      <span class="print-only-text"><b>${esc(r.name)}</b></span>
${S.items[i].custom ? `      <div class="item-picker-wrap no-print is-custom">
        <input type="text" class="item-search-input" placeholder="Enter item name" value="${esc(r.name)}" data-icustomname="${i}" autocomplete="off" aria-label="Item name for item ${i + 1}">
        <button type="button" class="item-custom-back" data-icustomback="${i}" title="Choose item from list" aria-label="Choose item from list"><svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true"><path d="m3 6 5 5 5-5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
      </div>
` : `      <div class="item-picker-wrap no-print">
        <input type="text" class="item-search-input" placeholder="Search item…" value="${esc(r.name)}" data-itempick="${i}" autocomplete="off">
        <div class="item-dropdown">
          <div class="item-dd-opt item-dd-custom" data-itemcustom="${i}">
            <span class="item-dd-name">Custom Item <svg width="14" height="14" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
            <path fill-rule="evenodd"
              d="M10 3a1 1 0 011 1v5h5a1 1 0 110 2h-5v5a1 1 0 11-2 0v-5H4a1 1 0 110-2h5V4a1 1 0 011-1z"
              clip-rule="evenodd" /></svg></span>
          </div>
          ${availableItems.map((di, j) => di.active === false ? '' : `<div class="item-dd-opt" data-itemidx="${j}" data-itemrow="${i}">
            <span class="item-dd-name">${esc(di.name)}</span>
            <span class="item-dd-info">${showHsn ? `HSN ${esc(di.hsn)} · ` : ''}₹${fmt(itemRateFor(di, S.customer?.priceList))}</span>
          </div>`).join('')}
        </div>
      </div>
`}
    ${isCustomRow(i) ? '' : mToggle('row:' + i, 'Details')}
    </td>
    <td class="c text-start">
      <input class="inline-item-field inline-hsn no-print" type="text" placeholder="${isCustomRow(i) ? 'HSN/SAC' : 'Auto'}" value="${esc(r.hsn)}" data-ihsn="${i}" ${isCustomRow(i) ? '' : 'readonly tabindex="-1"'} title="${isCustomRow(i) ? 'Type the HSN/SAC code' : 'Fetched from Item Details'}" aria-label="HSN/SAC for item ${i + 1}">
      <span class="print-only-text">${esc(r.hsn)}</span>
    </td>
    <td class="n text-start ${rateFitsOneLine ? 'currency-one-line' : ''}">
      <span class="inline-money-field no-print"><span aria-hidden="true">₹</span><input class="inline-item-field inline-rate" type="number" min="0" step="any" placeholder="${isCustomRow(i) ? 'Rate' : 'Auto'}" value="${S.items[i].rate === '' ? '' : r.unit.toFixed(2)}" data-irate="${i}" ${isCustomRow(i) ? '' : 'readonly tabindex="-1"'} title="${isCustomRow(i) ? 'Type the rate' : 'Fetched from Item Details'}" aria-label="Rate for item ${i + 1}"></span>
      <span class="print-only-text">${r.filled ? rs(r.unit) : ''}</span>
    </td>
    <td class="c no-print text-start"><div class="quantity-unit-picker${quantityMenuOpen ? ' open' : ''}">
      <button type="button" class="quantity-unit-toggle" data-quantity-toggle="${i}" aria-expanded="${quantityMenuOpen}" aria-controls="quantityMenu${i}" aria-label="Quantity and unit for item ${i + 1}"><span class="quantity-unit-label">${+S.items[i].qty > 0 ? r.q : 'Qty'} ${esc(quantityUnit)}</span><span class="quantity-unit-caret" aria-hidden="true"></span></button>
      <div id="quantityMenu${i}" class="quantity-unit-menu${quantityMenuOpen ? ' show' : ''}">
        <div class="quantity-unit-columns">
          <div class="quantity-unit-column">
            <div class="quantity-unit-heading">Quantity</div>
            <div class="quantity-unit-options">
              <div class="quantity-custom-entry" data-custom-entry="${i}" ${openCustomQuantityRow === i ? '' : 'hidden'}>
                <input class="form-control form-control-sm" type="number" min="0.01" step="any" value="${openCustomQuantityRow === i && +S.items[i].qty > 0 ? esc(S.items[i].qty) : +S.items[i].qty > 100 ? esc(S.items[i].qty) : ''}" data-custom-quantity-input="${i}" aria-label="Custom quantity for item ${i + 1}" placeholder="Enter quantity">
                <div class="quantity-custom-error" data-custom-quantity-error="${i}" role="alert"></div>
              </div>
              <button type="button" class="quantity-unit-option quantity-custom-trigger ${+S.items[i].qty > 100 ? 'active' : ''}" data-custom-quantity="${i}" ${openCustomQuantityRow === i ? 'hidden' : ''}>Custom…</button>
              ${Array.from({ length: 100 }, (_, index) => index + 1).map(quantity => `<button type="button" class="quantity-unit-option ${+S.items[i].qty === quantity ? 'active' : ''}" data-quantity="${quantity}" data-row="${i}">${quantity}</button>`).join('')}
            </div>
          </div>
          <div class="quantity-unit-column">
            <div class="quantity-unit-heading">Unit</div>
            <div class="quantity-unit-options quantity-unit-list">${QUANTITY_UNITS.map(unit => `<button type="button" class="quantity-unit-option ${unit === quantityUnit ? 'active' : ''}" data-unit="${esc(unit)}" data-row="${i}">${esc(unit)}</button>`).join('')}</div>
          </div>
        </div>
      </div>
    </div></td>
    <td class="c print-only-td text-start">${+S.items[i].qty > 0 ? `${r.q} ${esc(quantityUnit)}` : ''}</td>
    <td class="n text-start ${valueFitsOneLine ? 'currency-one-line' : ''}">
      <span class="inline-money-field no-print"><span aria-hidden="true">₹</span><input class="inline-item-field inline-value" type="number" min="0" step="any" placeholder="Auto" value="${r.filled ? r.tx.toFixed(2) : ''}" data-ivalue="${i}" ${isCustomRow(i) ? '' : 'readonly tabindex="-1"'} title="${isCustomRow(i) ? 'Type the taxable value, or fill the rate and quantity' : 'Calculated from rate and quantity'}" aria-label="Taxable value for item ${i + 1}"></span>
      <span class="print-only-text">${r.filled ? rs(r.tx) : ''}</span>
    </td>
    <td class="c no-print text-start ">${taxMode === 'own' ? `<input class="inline-item-field inline-fee" type="number" min="0" max="100" step="any" data-igst="${i}" value="${S.items[i].gst === '' ? '' : r.g}" placeholder="%" ${isCustomRow(i) ? '' : 'readonly tabindex="-1" title="Fetched from Item Details"'} aria-label="${esc(feeName)} % for item ${i + 1}">` : `<select class="inline-gst" data-igst="${i}" ${isCustomRow(i) ? '' : 'disabled title="Fetched from Item Details"'}><option value="" disabled ${S.items[i].gst === '' ? 'selected' : ''}>GST</option>${gstOptionsFor(S.items[i].gst).map(g => `<option value="${g}" ${S.items[i].gst !== '' && g == r.g ? 'selected' : ''}>${gstLabel(g)}</option>`).join('')}</select>`}</td>
    <td class="n text-start ${taxFitsOneLine ? 'currency-one-line' : ''}">${r.filled ? `${rs(r.tax)}<br><b class="tax-label">(${taxLabel} ${r.g}%)</b>` : ''}</td>
    <td class="n ${totalFitsOneLine ? 'currency-one-line' : ''}">${r.filled ? rs(r.amt) : ''}</td>
    <td class="c no-print"><button class="inline-del" data-idel="${i}" title="Delete">✕</button></td>
  </tr>`;
  }).join('')}</tbody>
  </table>
  ${typeof ewayNoticeHTML === 'function' ? ewayNoticeHTML() : ''}
  ${C.rows.some(r => r.capped) ? `<div class="no-print discount-warning" role="alert">${C.rows.map((r, i) => r.capped ? i + 1 : 0).filter(Boolean).map(n => `Discount on item ${n} is more than its amount, so it was limited to the amount.`).join(' ')}</div>` : ''}
  ${C.discountCapped ? '<div class="no-print discount-warning" role="alert">The invoice discount is more than the amount, so it was limited to the amount.</div>' : ''}
  ${compositionInterstate(S) ? `<div class="no-print discount-warning" role="alert">You are a composition scheme seller, so you cannot sell to another state. The place of supply is ${esc(stName(S.meta.pos))}, but your state is ${esc(stName(S.seller.state))}. The invoice cannot be saved like this.</div>` : ''}
  ${missingHsn.length ? `<div class="no-print discount-warning" role="alert">HSN/SAC is missing on item${missingHsn.length === 1 ? '' : 's'} ${missingHsn.join(', ')}. A bill of supply from a GST-registered seller should show it. Add it in Item Details.</div>` : ''}
  <div class="no-print items-footer"><button class="inline-add-row" data-addrow="1">Add Row <svg width="14" height="14" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
            <path fill-rule="evenodd"
              d="M10 3a1 1 0 011 1v5h5a1 1 0 110 2h-5v5a1 1 0 11-2 0v-5H4a1 1 0 110-2h5V4a1 1 0 011-1z"
              clip-rule="evenodd" />
          </svg></button>${mToggle('wm', `<span>Watermark</span> <b class="wm-state is-${S.watermark || 'none'}">${INVOICE_WATERMARKS[S.watermark]?.label || 'None'}</b>`)}<div class="wm-picker" role="group" aria-label="Invoice watermark" title="Stamp across the invoice. Click the selected one again to remove it."><span class="inline-discount-title">Watermark</span><span class="disc-seg wm-seg">${Object.entries(INVOICE_WATERMARKS).filter(([key]) => key !== 'draft').map(([key, w]) => `<button type="button" class="disc-seg-btn ${S.watermark === key ? 'is-active' : ''}" data-wm="${key}" aria-pressed="${S.watermark === key}">${w.label}</button>`).join('')}</span>${payModePickerHTML()}${isQuotation() ? '' : `<div class="wm-note">${S.watermark === 'paid' ? 'The full amount is saved as received.' : S.watermark === 'notpaid' ? 'Nothing is received now. Record the payment later from View All Invoices.' : S.watermark === 'partpaid' ? 'Enter what the customer paid now.' : 'No stamp. Choose one, or leave it empty.'}</div>`}</div><div class="inline-footer-right"><div class="inline-discount" role="group" aria-label="Invoice discount"><span class="inline-discount-title">Discount</span><span class="disc-input-wrap"><input type="text" inputmode="decimal" autocomplete="off" placeholder="0" value="${esc(S.discount?.value ?? '')}" data-disc="value" aria-label="Invoice discount">${String(S.discount?.value ?? '') !== '' ? '<button type="button" class="disc-clear" data-disc-clear title="Clear discount" aria-label="Clear discount">✕</button>' : ''}</span><span class="disc-seg" role="group" aria-label="Discount type"><button type="button" class="disc-seg-btn ${S.discount?.type === 'amount' ? '' : 'is-active'}" data-disc-type="percent" aria-pressed="${S.discount?.type === 'amount' ? 'false' : 'true'}" aria-label="Discount in percent">%</button><button type="button" class="disc-seg-btn ${S.discount?.type === 'amount' ? 'is-active' : ''}" data-disc-type="amount" aria-pressed="${S.discount?.type === 'amount' ? 'true' : 'false'}" aria-label="Discount in rupees">₹</button></span>${C.discount ? `<span class="disc-result ${C.discountCapped ? 'is-capped' : ''}">= ${S.discount?.type !== 'amount' ? `−${rs(C.discount)}` : S.discount?.basis === 'final' ? `−${rs(C.discount)} before GST` : `${+C.discountPercent.toFixed(2)}%`}</span>` : ''}</div><div class="inline-roundoff"><input type="checkbox" id="inlineRo" class="setting-checkbox me-1" ${S.round ? 'checked' : ''}><label for="inlineRo" title="New invoices start with whatever you last chose here">Round off total</label></div></div>${creditPanelHTML()}${partPayPanelHTML()}</div>
  </div>

  <div class="blk tot no-print">${mToggle('tax', 'Tax breakdown')}<div class="m-tax-rows">${discountRows}${showTaxable ? row(taxableLabel, hasItems ? rs(C.taxable) : '') : ''}${taxRows}${roundRow}</div><div class="m-tot-label">${L('Total')}</div><div class="big">${hasItems ? rs(C.total) : ''}</div>${settleRows.length ? `<div class="m-tax-rows tot-paid-rows">${settleRows.map(([l, v, main]) => row(main ? `<b>${l}</b>` : l, main ? `<b>${v}</b>` : v)).join('')}</div><div class="m-paid-line">${settleRows.map(([l, v, main]) => main ? `<b>${l} ${v}</b>` : `${l} ${v}`).join(' · ')}</div>` : ''}${hasItems ? `<div class="m-words no-print">${L('Total amount (in words):')} <b>${totalWords(C.total)}</b></div>` : ''}</div>
  <div class="invoice-summary">
  <table class="invoice-totals print-only-totals"><tbody>${printTotals}</tbody></table>
  ${hasItems ? `<div class="blk words text-end inword"><span class="fw-light me-2">${L('Total amount (in words):')} </span>${totalWords(C.total)}</div>` : ''}

  ${mToggle('bottom', 'Bank, signature &amp; terms')}<div class="m-bottom">${bottomHTML}</div>
  </div>
  <div class="foot">${L('Page')} 1 / 1 &nbsp; ${quote ? (nonGst ? L('This is a quotation.') : L('This is a quotation, not a tax invoice.')) : L('This is a digitally signed document.')}</div>
</section>`;
}

function render(n = 1) {
  renderInto(archivePreviewInvoice ? $('#archivePreviewSheets') : $('#sheets'), n);
}

function invoiceSurface() {
  return archivePreviewInvoice ? $('#archivePreviewSheets') : $('#sheets');
}

// Stamp across the invoice, picked on the Generate Invoice page before printing or saving.
const INVOICE_WATERMARKS = {
  paid: { text: 'PAID', label: 'Paid', cls: 'is-paid' },
  partpaid: { text: 'PART PAID', label: 'Part paid', cls: 'is-partpaid' },   // some received at billing (the amount is beside it)
  notpaid: { text: 'NOT PAID', label: 'Not paid', cls: 'is-notpaid' },
  draft: { text: 'DRAFT', label: 'Draft', cls: 'is-draft' }
};

// The "Welcome!" and "Add your business details" banners: shown on Generate Invoice and on the Dashboard (the other pages hide them).
function syncWelcomeNotices() {
  const welcome = $('#firstRunNotice');
  const noBusiness = !archivePreviewInvoice && !String(S.seller.name || '').trim();
  const folderIsEmpty = [importedCustomers, catalogItems, archivedInvoices, sellerProfiles, bankProfiles, termsProfiles].every(list => !list.length);
  if (welcome) welcome.hidden = !(noBusiness && folderIsEmpty && !sampleModeOn());          // the full welcome only while the folder is empty
  const missing = $('#missingBusinessNotice');
  if (missing) missing.hidden = !(noBusiness && !folderIsEmpty && !sampleModeOn());          // the folder has data but no business details yet
}
function renderInto(target, n = 1) {
  enforceTaxMode();
  closeDiscountMenu();   // a rebuilt sheet would leave the suggestion list pointing at nothing
  closeSelectMenu();
  if (!archivePreviewInvoice) S.style = defaultTemplateStyle();
  const labels = invoiceLabels();
  target.innerHTML = labels.slice(0, isQuotation() ? 1 : n).map(sheetHTML).join('');   // a quotation is a single copy
  $('#pm').value = S.priceMode; $('#cp').value = Math.min(+S.copies || 1, labels.length);
  const thirdCopy = $('#cp').querySelector('option[value="3"]'); if (thirdCopy) thirdCopy.disabled = labels.length < 3;   // a services invoice has no third copy
  $('#paperSel').value = invoicePaper();
  updateInvoiceSettingsSummary();
  if (!archivePreviewInvoice && target === $('#sheets')) {
    const bar = $('#mTotalBar');
    if (bar) {
      const count = S.items.filter(item => String(item.name || '').trim()).length;
      $('#mTotalValue').textContent = rs(calc().total);
      $('#mTotalCount').textContent = `${count} item${count === 1 ? '' : 's'}`;
    }
  }
  syncWelcomeNotices();
  updateSampleBanner();
  syncQuotationToggle();
  refreshCsvConnectionStatus();
}

/* ---------- Invoice Templates page + side drawer ---------- */
const PREVIEW_ITEMS = [
  { name: 'Basmati Rice', hsn: '1006', rate: 95, qty: 10, unit: 'Kg', unitExplicit: true, gst: 5, disc: 0 },
  { name: 'Refined Sunflower Oil', hsn: '1512', rate: 140, qty: 5, unit: 'Litre', unitExplicit: true, gst: 5, disc: 0 },
  { name: 'LED Bulb 9W', hsn: '8539', rate: 120, qty: 4, unit: 'Nos', unitExplicit: true, gst: 18, disc: 0 }
];
const TEMPLATE_PAGE_WIDTH = 780; // px width the invoice is laid out at before it is scaled down for previews

// Sample invoice used for template previews, with the style being previewed.
function previewState(style) {
  // Always sample data, never what is being typed in Generate Invoice.
  const base = structuredClone(DEMO_DATA);
  base.items = structuredClone(PREVIEW_ITEMS);
  base.copies = 1;
  base.lang = uiLang;
  base.style = style;
  return base;
}

let templatePreviewing = false;
function templatePreviewHTML(style) {
  const live = S;
  S = previewState(style);
  templatePreviewing = true;
  try {
    return sheetHTML(LABELS[0]);
  } finally {
    S = live;
    templatePreviewing = false;
  }
}

function templateTileFooterHTML(key) {
  const [, label, description] = TEMPLATES.find(([templateKey]) => templateKey === key);
  const isDefault = templateSettings.defaultTemplate === key;
  return `<div class="template-tile-info">
    <strong>${esc(label)}</strong>${key === 'classic' ? '<span class="badge text-bg-dark ms-2">Default</span>' : ''}
    <small>${esc(description)}</small>
  </div>
  ${isDefault ? '<button type="button" class="btn btn-success template-tile-btn" disabled>Active template</button>' : `<button type="button" class="btn btn-primary template-tile-btn" data-template-default="${key}">Use this template</button>`}`;
}

function invoiceTemplatesHTML() {
  const tiles = TEMPLATES.map(([key, label, description]) => {
    const isDefault = templateSettings.defaultTemplate === key;
    return `<article class="template-tile ${isDefault ? 'is-default' : ''}" data-template-tile="${key}">
      <div class="template-tile-preview" role="button" tabindex="0" data-template-open="${key}" aria-label="Preview and style the ${esc(label)} template">
        <span class="template-thumb"><span class="template-thumb-inner tpl-preview">${templatePreviewHTML(templateStyle(key))}</span></span>
        <span class="template-tile-hint">Click to preview &amp; style</span>
      </div>
      <div class="template-tile-footer">${templateTileFooterHTML(key)}</div>
    </article>`;
  }).join('');
  return `<div class="template-page-intro">
      <strong>Choose how your invoice looks.</strong> Each template changes the layout of the top (company, invoice details, customer) and the bottom (bank, QR, signature, terms). The items table is the same in every template. The default template is used for every new invoice.
    </div>
    <div class="template-grid">${tiles}</div>`;
}

// Scale every invoice preview so it exactly fits the width of its box.
function fitTemplatePreviews() {
  document.querySelectorAll('.template-thumb, .template-drawer-stage').forEach(box => {
    const inner = box.firstElementChild;
    if (!inner || !box.clientWidth) return;
    const scale = box.clientWidth / TEMPLATE_PAGE_WIDTH;
    inner.style.setProperty('--tpl-scale', scale);
    box.style.setProperty('--tpl-height', `${inner.offsetHeight * scale}px`);
  });
}

let templateDrawerKey = null;
let templateDrawerTrigger = null;

function templateDrawerRefresh() {
  const key = templateDrawerKey;
  if (!key) return;
  const style = templateStyle(key);
  const isDefault = templateSettings.defaultTemplate === key;
  $('#templateDrawerPreview').innerHTML = templatePreviewHTML(style);
  fitTemplatePreviews();
  const drawer = $('#templateDrawer');
  drawer.querySelectorAll('[data-tpl-opt]').forEach(control => {
    const value = style[control.dataset.tplOpt];
    if (control.type === 'checkbox') control.checked = Boolean(value);
    else control.value = value;
  });
  drawer.querySelectorAll('[data-tpl-accent]').forEach(swatch => {
    swatch.classList.toggle('is-selected', swatch.dataset.tplAccent.toLowerCase() === style.accent.toLowerCase());
  });
  const paperSelect = drawer.querySelector('[data-paper-default]');
  if (paperSelect) paperSelect.value = templateSettings.paper;
  $('#templateDrawerBadge').hidden = !isDefault;
  const defaultButton = $('#btnTemplateSetDefault');
  defaultButton.disabled = isDefault;
  defaultButton.textContent = isDefault ? 'This is the active template' : 'Use this template';
}

function refreshTemplateTile(key) {
  const tile = document.querySelector(`[data-template-tile="${key}"]`);
  if (!tile) return;
  tile.classList.toggle('is-default', templateSettings.defaultTemplate === key);
  tile.querySelector('.template-tile-footer').innerHTML = templateTileFooterHTML(key);
  tile.querySelector('.template-thumb-inner').innerHTML = templatePreviewHTML(templateStyle(key));
  fitTemplatePreviews();
}

function openTemplateDrawer(key) {
  const entry = TEMPLATES.find(([templateKey]) => templateKey === key);
  if (!entry) return;
  templateDrawerTrigger = document.activeElement;
  templateDrawerKey = key;
  $('#templateDrawerTitle').textContent = `${entry[1]} template`;
  $('#templateDrawerIntro').textContent = entry[2];
  const drawer = $('#templateDrawer');
  drawer.inert = false;
  drawer.setAttribute('aria-hidden', 'false');
  drawer.classList.add('is-open');
  const backdrop = $('#templateDrawerBackdrop');
  backdrop.hidden = false;
  requestAnimationFrame(() => {
    backdrop.classList.add('is-open');
    templateDrawerRefresh();
  });
}

function closeTemplateDrawer() {
  const drawer = $('#templateDrawer');
  if (templateDrawerTrigger?.isConnected) templateDrawerTrigger.focus();
  drawer.classList.remove('is-open');
  drawer.inert = true;
  drawer.setAttribute('aria-hidden', 'true');
  const backdrop = $('#templateDrawerBackdrop');
  backdrop.classList.remove('is-open');
  backdrop.hidden = true;
  templateDrawerKey = null;
  templateDrawerTrigger = null;
}

function setDefaultTemplate(key) {
  if (!TEMPLATES.some(([templateKey]) => templateKey === key)) return;
  const previous = templateSettings.defaultTemplate;
  templateSettings.defaultTemplate = key;
  saveTemplateSettings();
  if (!archivePreviewInvoice) render();      // the invoice being edited now follows the new default
  refreshTemplateTile(previous);
  refreshTemplateTile(key);
  if (templateDrawerKey) templateDrawerRefresh();
}

function changeTemplateOption(key, changes) {
  templateSettings.options[key] = { ...(templateSettings.options[key] || {}), ...changes };
  saveTemplateSettings();
  templateDrawerRefresh();
  refreshTemplateTile(key);
  if (key === templateSettings.defaultTemplate && !archivePreviewInvoice) render();
}

document.addEventListener('click', e => {
  const t = e.target;
  const open = t.closest('[data-template-open]');
  if (open) { openTemplateDrawer(open.dataset.templateOpen); return; }
  const makeDefault = t.closest('[data-template-default]');
  if (makeDefault) { setDefaultTemplate(makeDefault.dataset.templateDefault); return; }
  if (t.closest('[data-template-drawer-close]') || t.id === 'templateDrawerBackdrop') { closeTemplateDrawer(); return; }
  if (t.closest('#btnTemplateSetDefault') && templateDrawerKey) { setDefaultTemplate(templateDrawerKey); return; }
  const swatch = t.closest('[data-tpl-accent]');
  if (swatch && templateDrawerKey) { changeTemplateOption(templateDrawerKey, { accent: swatch.dataset.tplAccent }); return; }
  if (t.closest('[data-tpl-reset]') && templateDrawerKey) {
    delete templateSettings.options[templateDrawerKey];
    saveTemplateSettings();
    templateDrawerRefresh();
    refreshTemplateTile(templateDrawerKey);
    if (templateDrawerKey === templateSettings.defaultTemplate && !archivePreviewInvoice) render();
  }
});

document.addEventListener('input', e => {
  const option = e.target.dataset?.tplOpt;
  if (!option || !templateDrawerKey) return;
  changeTemplateOption(templateDrawerKey, { [option]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
});

document.addEventListener('keydown', e => {
  const tile = e.target.closest?.('.template-tile-preview[data-template-open]');
  if (tile && (e.key === 'Enter' || e.key === ' ')) {
    e.preventDefault();
    openTemplateDrawer(tile.dataset.templateOpen);
    return;
  }
  if (e.key === 'Escape' && templateDrawerKey) closeTemplateDrawer();
});

window.addEventListener('resize', () => fitTemplatePreviews());

let customerDrawerTrigger = null;

// All saved shipping addresses of the invoice's customer, from the customer list as it is now (else the invoice's copy).
function customerShipOptions(customer) {
  const name = String(customer?.name || '').trim().toLowerCase();
  const gstin = String(customer?.gstin || '').trim().toUpperCase();
  const record = name ? customerOptions().find(c => String(c.name || '').trim().toLowerCase() === name
    && (!gstin || !c.gstin || String(c.gstin).trim().toUpperCase() === gstin)) : null;
  const saved = normalizeShipAddresses(record?.shippingAddresses);
  return saved.length ? saved : normalizeShipAddresses(customer?.shippingAddresses);
}

// The customer's saved shipping address: from the customer list as it is now (the invoice may hold an older copy of the
// customer, picked before the address was saved), else from the copy on the invoice.
function savedShippingFor(customer) {
  const name = String(customer?.name || '').trim().toLowerCase();
  const gstin = String(customer?.gstin || '').trim().toUpperCase();
  const record = name ? customerOptions().find(c => String(c.name || '').trim().toLowerCase() === name
    && (!gstin || !c.gstin || String(c.gstin).trim().toUpperCase() === gstin)) : null;
  return normalizeShipAddresses(record?.shippingAddresses)[0] || normalizeShipAddresses(customer?.shippingAddresses)[0] || null;
}

function openCustomerDrawer(mode) {
  customerDrawerTrigger = document.activeElement;
  const customer = mode === 'add'
    ? { name: '', gstin: '', phone: '', email: '', billing: '', shipSame: true, shipping: '', shippingPhone: '', shippingEmail: '' }
    : S.customer;
  const form = $('#invoiceCustomerForm');
  Object.entries({
    name: customer.name,
    gstin: customer.gstin,
    phone: customer.phone,
    email: customer.email,
    billing: customer.billing,
    // When the customer has no shipping details on this invoice yet, offer their saved shipping address.
    shipping: customer.shipping || savedShippingFor(customer)?.address,
    shippingPhone: customer.shipping ? customer.shippingPhone : savedShippingFor(customer)?.phone || customer.shippingPhone,
    shippingEmail: customer.shipping ? customer.shippingEmail : savedShippingFor(customer)?.email || customer.shippingEmail
  }).forEach(([key, value]) => { form.elements.namedItem(key).value = value || ''; });
  form.elements.namedItem('shipSame').checked = customer.shipSame !== false;
  $('[data-customer-shipping]').hidden = form.elements.namedItem('shipSame').checked;
  form.elements.namedItem('gstin').dispatchEvent(new Event('input', { bubbles: true }));
  $('#customerDrawerTitle').textContent = mode === 'add' ? 'Add customer to invoice' : 'Edit invoice customer';
  $('#customerDrawerIntro').textContent = 'Changes apply to this invoice only. The customer CSV will not be changed.';
  $('#customerDrawerSubmit').textContent = mode === 'add' ? 'Add to invoice' : 'Save changes';
  $('#customerDrawerError').hidden = true;
  const drawer = $('#customerDrawer');
  drawer.inert = false;
  drawer.setAttribute('aria-hidden', 'false');
  drawer.classList.add('is-open');
  const backdrop = $('#customerDrawerBackdrop');
  backdrop.hidden = false;
  requestAnimationFrame(() => backdrop.classList.add('is-open'));
  requestAnimationFrame(() => form.elements.namedItem('name').focus());
}

function closeCustomerDrawer() {
  const drawer = $('#customerDrawer');
  if (customerDrawerTrigger?.isConnected) customerDrawerTrigger.focus();
  drawer.classList.remove('is-open');
  drawer.inert = true;
  drawer.setAttribute('aria-hidden', 'true');
  const backdrop = $('#customerDrawerBackdrop');
  backdrop.classList.remove('is-open');
  backdrop.hidden = true;
  customerDrawerTrigger = null;
}

function openDirectoryDrawer(kind, index) {
  const record = kind === 'customer' ? importedCustomers[index] : catalogItems[index];
  if (!record) return;
  $('#directoryDrawerFields').classList.add('profile-drawer-grid');   // customers and items: the Add drawer's look
  $('#directoryDrawer').classList.add('profile-drawer');

  directoryDrawerTrigger = document.activeElement;
  directoryDrawerKind = kind;
  directoryDrawerIndex = index;
  const fields = kind === 'customer'
    ? [
      ['name', 'Customer name', record.name, 'text', 200, true],
      ['gstin', 'GSTIN', record.gstin, 'text', 30, false],
      ['phone', 'Phone', record.phone, 'tel', 50, false],
      ['email', 'Email', record.email, 'email', 254, false],
      ['billing', 'Billing address', record.billing, 'text', 500, true]
    ]
    : [
      ['name', 'Item name', record.name, 'text', 200, true],
      ...(itemFormTaxFields().hsn ? [['hsn', 'HSN/SAC', record.hsn, 'text', 50, businessTaxMode() === 'gst']] : []),
      ['cost', 'Purchase price', record.cost > 0 ? record.cost : '', 'number', null, false],
      ['rate', 'Retail price', record.rate, 'number', null, true],
      ['wholesaleRate', 'Wholesale price', record.wholesaleRate > 0 ? record.wholesaleRate : '', 'number', null, false],
      ['stock', 'Stock on hand', itemTracksStock(record) ? record.stock : '', 'number', null, false]
    ];
  const placeholders = {
    name: kind === 'customer' ? 'Enter customer name' : 'Enter product or service name',
    billing: 'Enter billing address',
    phone: 'Enter phone number',
    email: 'Enter email address',
    gstin: 'Enter GSTIN (optional)',
    hsn: 'Enter HSN/SAC code',
    rate: 'Price per unit for retail customers',
    cost: 'Optional – what you pay for it',
    wholesaleRate: 'Blank = retail rate',
    stock: 'Blank = not tracked'
  };
  $('#directoryDrawerFields').innerHTML = fields.map(([name, label, value, type, maxLength, required]) =>
    `<label class="customer-drawer-field ${kind === 'customer' && name === 'billing' ? 'profile-drawer-wide' : ''}" data-field="${name}">${label}<input class="form-control" name="${name}" type="${type === 'email' ? 'text' : type}"${type === 'email' ? ' inputmode="email"' : ''} value="${esc(value)}" placeholder="${placeholders[name]}" ${maxLength ? `maxlength="${maxLength}"` : 'min="0" step="any"'} ${required ? 'required' : ''} autocomplete="off">${name === 'gstin' ? `<span class="gstin-hint d-block" data-gstin-hint>${gstinHintHTML(value)}</span>` : ''}${kind === 'item' && name === 'hsn' ? hsnHintHTML(value) : ''}</label>`
  ).join('') + (kind === 'item'
    ? `<label class="customer-drawer-field" data-field="unit">Unit${itemUnitSelectHTML(normalizeItemUnit(record.unit))}</label>${itemFormTaxFields().gst ? `<label class="customer-drawer-field" data-field="gst">GST %${itemGstSelectHTML(normalizeItemGst(record.gst))}</label>` : ''}${itemFormTaxFields().fee ? `<label class="customer-drawer-field" data-field="fee">${esc(itemFormTaxFields().feeName)} %<input class="form-control" name="fee" type="number" min="0" max="100" step="any" value="${record.fee > 0 ? record.fee : ''}" placeholder="For example 1 or 1.05"></label>` : ''}`
    : `<label class="customer-drawer-field" data-field="priceList">Price list${priceListSelectHTML(record.priceList)}</label><div class="profile-drawer-wide customer-drawer-extras">${customerExtrasEditorHTML(record)}</div>`);
  $('#directoryDrawerTitle').textContent = kind === 'customer' ? 'Edit customer details' : 'Edit item details';
  $('#directoryDrawerIntro').textContent = `Changes will be saved to ${kind === 'customer' ? 'customers.csv' : 'items.csv'}.`;
  $('#directoryDrawerError').textContent = '';
  $('#directoryDrawerError').hidden = true;
  const drawer = $('#directoryDrawer');
  drawer.inert = false;
  drawer.setAttribute('aria-hidden', 'false');
  drawer.classList.add('is-open');
  const backdrop = $('#directoryDrawerBackdrop');
  backdrop.hidden = false;
  requestAnimationFrame(() => backdrop.classList.add('is-open'));
  requestAnimationFrame(() => $('#directoryDrawerFields input').focus());
}

function openProfileDrawer(kind, index) {
  const profile = profileList(kind)[index];
  if (!profile) return;

  directoryDrawerTrigger = document.activeElement;
  directoryDrawerKind = `profile:${kind}`;
  directoryDrawerIndex = index;
  const placeholders = {
    name: 'Enter business name',
    gstin: 'Enter GSTIN (optional)',
    addr: 'Enter business address',
    mobile: 'Enter mobile number',
    email: 'Enter email address',
    bank: 'Enter bank name',
    acc: 'Enter account number',
    ifsc: 'Enter IFSC code',
    branch: 'Enter bank branch',
    upi: 'Enter UPI ID',
    signName: 'Leave empty to use the business name',
    taxName: 'For example Mandi fee',
    billTitle: 'For example BILL or Cash memo. With a GSTIN the bill always says Bill of Supply.',
    profileName: 'Enter a name for this set',
    terms: 'Enter one term or condition per line'
  };
  const fields = profileFields(kind).map(([key, label, type, required]) => {
    const value = profile[key];
    if (type === 'taxmode') return taxModeSelectHTML(value);
    if (type === 'checkbox') {
      return `<div class="form-check mb-3 profile-drawer-check ${key === 'showGstin' ? 'profile-drawer-wide' : ''}" data-field="${key}" ${taxFieldHidden(key, taxModeRaw(profile)) ? 'hidden' : ''}><input class="form-check-input" id="profileDrawer-${key}" type="checkbox" name="${key}" ${value ? 'checked' : ''}><label class="form-check-label" for="profileDrawer-${key}">${profileCheckLabel(key, label)}</label></div>`;
    }
    if (type === 'state') {
      return `<label class="customer-drawer-field" data-field="${key}">${esc(label)}<select class="form-select" name="${key}" ${required ? 'required' : ''}>${stateOpts(value)}</select></label>`;
    }
    if (type === 'file') return pictureFieldHTML(key, label, value);   // the same upload button as the Add drawer, with the current picture
    if (type === 'textarea') {
      const text = Array.isArray(value) ? value.join('\n') : String(value || '');
      return `<label class="customer-drawer-field profile-drawer-wide" data-field="${key}">${esc(label)}<textarea class="form-control" name="${key}" rows="5" placeholder="${placeholders[key]}" ${required ? 'required' : ''}>${esc(text)}</textarea></label>`;
    }
    const inputType = type === 'tel' ? 'tel' : 'text';   // email: a text box with the email keyboard, checked by the app
    return `<label class="customer-drawer-field ${key === 'taxName' || key === 'billTitle' ? 'profile-drawer-wide' : ''}" data-field="${key}" ${kind === 'seller' && taxFieldHidden(key, taxModeOf(profile)) ? 'hidden' : ''}>${esc(label)}<input class="form-control" type="${inputType}"${type === 'email' ? ' inputmode="email"' : ''} name="${key}" value="${esc(value)}" placeholder="${placeholders[key] || `Enter ${label.toLowerCase()}`}" ${required ? 'required' : ''} autocomplete="off"></label>`;
  }).join('');

  $('#directoryDrawerFields').innerHTML = fields;
  $('#directoryDrawerFields').classList.add('profile-drawer-grid');
  $('#directoryDrawer').classList.add('profile-drawer');
  $('#directoryDrawerTitle').textContent = kind === 'seller' ? 'Edit seller info'
    : kind === 'bank' ? 'Edit bank & UPI details' : 'Edit terms & conditions';
  $('#directoryDrawerIntro').textContent = `Changes will be saved to ${kind}.csv.`;
  $('#directoryDrawerSubmit').textContent = 'Save changes';
  $('#directoryDrawerError').textContent = '';
  $('#directoryDrawerError').hidden = true;
  const drawer = $('#directoryDrawer');
  drawer.inert = false;
  drawer.setAttribute('aria-hidden', 'false');
  drawer.classList.add('is-open');
  const backdrop = $('#directoryDrawerBackdrop');
  backdrop.hidden = false;
  requestAnimationFrame(() => backdrop.classList.add('is-open'));
  requestAnimationFrame(() => $('#directoryDrawerFields').querySelector('input, textarea, select')?.focus());
}

function closeDirectoryDrawer() {
  const drawer = $('#directoryDrawer');
  if (directoryDrawerTrigger?.isConnected) directoryDrawerTrigger.focus();
  drawer.classList.remove('is-open');
  drawer.inert = true;
  drawer.setAttribute('aria-hidden', 'true');
  const backdrop = $('#directoryDrawerBackdrop');
  backdrop.classList.remove('is-open');
  backdrop.hidden = true;
  directoryDrawerTrigger = null;
  directoryDrawerKind = null;
  directoryDrawerIndex = -1;
}

function saveInvoiceCustomer(form, gstinConfirmed = false) {
  const data = new FormData(form);
  const contactProblem = formContactProblem(form, [
    ['phone', 'phone', 'Billing phone'], ['email', 'email', 'Billing email'],
    ['shippingPhone', 'phone', 'Shipping phone'], ['shippingEmail', 'email', 'Shipping email']
  ]);
  if (contactProblem) {
    $('#customerDrawerError').textContent = contactProblem;
    $('#customerDrawerError').hidden = false;
    return;
  }
  const gstinCheck = validateGstin(data.get('gstin'));
  if (gstinCheck.status === 'error') {
    $('#customerDrawerError').textContent = `GSTIN: ${gstinCheck.message}`;
    $('#customerDrawerError').hidden = false;
    return;
  }
  if (gstinCheck.status === 'warn' && !gstinConfirmed) {
    confirmDestructiveAction({
      title: 'This GSTIN may be mistyped',
      message: `${gstinCheck.message} Use it on this invoice anyway?`,
      confirmLabel: 'Use anyway',
      action: () => saveInvoiceCustomer(form, true)
    });
    return;
  }
  const previousCustomer = S.customer;
  S.customer = {
    ...S.customer,
    name: String(data.get('name') || '').trim(),
    gstin: String(data.get('gstin') || '').trim().toUpperCase(),
    phone: String(data.get('phone') || '').trim(),
    email: String(data.get('email') || '').trim(),
    billing: String(data.get('billing') || '').trim(),
    shipSame: form.elements.namedItem('shipSame').checked,
    shipping: String(data.get('shipping') || '').trim(),
    shippingPhone: String(data.get('shippingPhone') || '').trim(),
    shippingEmail: String(data.get('shippingEmail') || '').trim()
  };
  const previousPos = S.meta.pos;
  syncPlaceOfSupply();
  if (!save()) {
    S.customer = previousCustomer;
    S.meta.pos = previousPos;
    $('#customerDrawerError').textContent = 'Could not save the invoice customer details. Check browser storage and try again.';
    $('#customerDrawerError').hidden = false;
    return;
  }
  closeCustomerDrawer();
  render();
}

/* ---------- section editor ---------- */
const stateOpts = v => `<option value="" disabled ${v ? '' : 'selected'}>Select a state</option>${STATES.map(([c, n]) => `<option value="${c}" ${c === v ? 'selected' : ''}>${c}-${n}</option>`).join('')}`;
const SECT = {
  seller: ['Seller', [['name', 'Business name'], ['gstin', 'GSTIN', 'text', GST_RE], ['addr', 'Address', 'area'], ['mobile', 'Mobile'], ['email', 'Email'], ['state', 'Seller state', 'state'], ['logo', 'Logo (shows beside the address)', 'file']]],
  meta: ['Invoice details', [['no', 'Invoice #'], ['date', 'Invoice date', 'date'], ['due', 'Due date', 'date'], ['pos', 'Place of supply', 'state']]],
  customer: ['Customer', [['name', 'Customer name'], ['gstin', 'Customer GSTIN (optional)', 'text', GST_RE], ['phone', 'Billing phone number'], ['email', 'Billing email address', 'email'], ['billing', 'Billing address', 'area'], ['shipSame', 'Shipping same as billing', 'check'], ['shipping', 'Shipping address', 'area'], ['shippingPhone', 'Shipping phone number'], ['shippingEmail', 'Shipping email address', 'email']]],
  bank: ['Bank and UPI', [['bank', 'Bank'], ['acc', 'Account #'], ['ifsc', 'IFSC', 'text', IFSC_RE], ['branch', 'Branch'], ['upi', 'UPI ID'], ['qrAmt', 'Include invoice total in QR', 'check']]],
  sign: ['Signature', [['sig', 'Signature image', 'file'], ['companyName', 'Name shown below signature']]],

};

function fieldHTML(sec, [k, label, type, re]) {
  const v = sec === 'sign' && k === 'companyName' ? (S.sign.companyName ?? S.seller.name) : (S[sec][k] ?? ''), a = `data-p="${sec}.${k}"`;
  if (type === 'check') return `<div class="form-check mb-3"><input class="form-check-input" type="checkbox" id="f_${k}" ${a} ${v ? 'checked' : ''}><label class="form-check-label" for="f_${k}">${label}</label></div>`;
  const placeholders = {
    name: 'Enter business or customer name',
    gstin: 'Enter GSTIN (optional)',
    addr: 'Enter business address',
    mobile: 'Enter mobile number',
    email: 'Enter email address',
    no: 'Enter invoice number',
    phone: 'Enter phone number',
    billing: 'Enter billing address',
    shipping: 'Enter shipping address',
    shippingPhone: 'Enter shipping phone number',
    shippingEmail: 'Enter shipping email address',
    bank: 'Enter bank name',
    acc: 'Enter account number',
    ifsc: 'Enter IFSC code',
    branch: 'Enter bank branch',
    upi: 'Enter UPI ID',
    companyName: 'Enter name to show below signature',
    text: 'Enter one term per line'
  };
  let inp;
  const lockedNo = sec === 'meta' && k === 'no';   // the invoice number is made by the app
  if (type === 'area') inp = `<textarea class="form-control" rows="4" placeholder="${placeholders[k] || `Enter ${label.toLowerCase()}`}" ${a}>${esc(v)}</textarea>`;
  else if (type === 'state') inp = `<select class="form-select" ${a}>${stateOpts(v)}</select>`;
  else if (type === 'file') inp = `<input class="form-control" type="file" accept="image/*" ${a}>${v ? `<button class="btn btn-sm btn-link px-0" data-clear="${sec}.${k}">Remove image</button>` : '<div class="form-text">Upload a logo or signature image.</div>'}`;
  else inp = `<input class="form-control ${re && v && !re.test(String(v).toUpperCase()) ? 'is-invalid' : ''}" type="${type === 'date' ? 'date' : 'text'}"${type === 'email' || k === 'email' || /Email$/.test(k) ? ' inputmode="email"' : /^(mobile|phone)$|Phone$/.test(k) ? ' inputmode="tel"' : ''} value="${esc(v)}" aria-label="${esc(label)}" ${lockedNo ? 'readonly title="Invoice numbers are made automatically and cannot be changed"' : ''} ${type !== 'date' ? `placeholder="${placeholders[k] || `Enter ${label.toLowerCase()}`}"` : `title="Select ${label.toLowerCase()}"`} ${a} ${re ? `data-re="${re === GST_RE ? 'g' : 'i'}"` : ''}>${re === GST_RE ? `<span class="gstin-hint d-block" data-gstin-hint>${gstinHintHTML(v)}</span>` : re ? '<div class="invalid-feedback">Format looks wrong. Check it before sending.</div>' : ''}`;
  const hidden = sec === 'customer' && ['shippingPhone', 'shippingEmail'].includes(k) && S.customer.shipSame ? ' hidden' : '';
  return `<div class="mb-3"${hidden}><label class="form-label">${label}</label>${inp}</div>`;
}

function numberingPreviewText() {
  return nextInvoiceNumber(S.meta.date || todayISO(), { includeCurrent: true });
}

// The turnover question: asked at setup, and kept on the Invoice Details tab. The answer is the same one as on the GST Return page.
function turnoverQuestionHTML() {
  const big = gstr1Settings.bigTurnover === true;
  return `<div class="numbering-box" id="turnoverBox">
    <div class="numbering-title">Last year's turnover</div>
    <div class="form-text">Add up ALL your sales (taxable, exempt, nil-rated and exports), without GST, across ALL your GST registrations under the same PAN, in every state. Was the total for the last financial year (April to March) MORE than ₹5 crore? If it was, GST needs a 6-digit HSN code on your items (4 digits are enough up to ₹5 crore), and you file GSTR-1 every month. A new business can give its expected turnover. If you have more than one registration, the total of all of them counts, not just this one.</div>
    <div class="turnover-choice mt-2">
      <label class="form-check-inline"><input type="radio" class="form-check-input" name="turnoverBig" value="no" data-turnover-big ${big ? '' : 'checked'}> No, ₹5 crore or less</label>
      <label class="form-check-inline ms-3"><input type="radio" class="form-check-input" name="turnoverBig" value="yes" data-turnover-big ${big ? 'checked' : ''}> Yes, above ₹5 crore</label>
    </div>
    <label class="form-check mt-2"><input type="checkbox" class="form-check-input" data-turnover-ever ${gstr1Settings.everBig ? 'checked' : ''}> The same total was more than ₹5 crore in an EARLIER year since 2017-18, even if not last year <small class="text-muted">(e-invoicing then applies from the later of 1 August 2023 or the year after, and does not stop)</small></label>
    ${einvoiceApplies() ? einvoiceWarningHTML() : ''}
  </div>`;
}

function numberingSettingsHTML() {
  return `<div class="numbering-box" id="numberingBox">
    <div class="numbering-title">Invoice numbering</div>
    <div class="form-text">Invoice numbers are made automatically, for example <strong>INV/26-27/001</strong>: they follow the financial year (April to March), start at 001 and start again every April. They cannot be changed, so a number is never repeated or left out by mistake.</div>
    <div class="form-text mt-2">Next number: <strong id="numPreview">${esc(numberingPreviewText())}</strong></div>
    ${SHOW_TEST_TOOLS ? '<button class="btn btn-sm btn-outline-danger mt-2 ms-2" type="button" data-num-reset>Reset invoice number (testing)</button>' : ''}
  </div>`;
}

function itemsEditor() {
  const inp = (i, k, l, t = 'text') => `<div class="col-6"><label class="form-label small mb-0">${l}</label><input class="form-control form-control-sm" type="${t}" step="any" placeholder="${k === 'hsn' ? 'Enter HSN / SAC code' : k === 'rate' ? 'Enter unit rate' : k === 'qty' ? 'Enter quantity' : 'Enter discount (optional)'}" value="${esc(S.items[i][k])}" data-i="${i}" data-k="${k}"></div>`;
  return S.items.map((it, i) => `<div class="border rounded p-2 mb-3"><div class="row g-2">
    <div class="col-12"><label class="form-label small mb-0">Item ${i + 1}</label><input class="form-control form-control-sm" placeholder="Enter item or service name" value="${esc(it.name)}" data-i="${i}" data-k="name"></div>
    ${inp(i, 'hsn', 'HSN / SAC')}${inp(i, 'rate', 'Rate (₹)', 'number')}${inp(i, 'qty', 'Qty', 'number')}${inp(i, 'disc', 'Discount (₹)', 'number')}
    <div class="col-6"><label class="form-label small mb-0">GST %</label><select class="form-select form-select-sm" data-i="${i}" data-k="gst"><option value="" disabled ${it.gst === '' ? 'selected' : ''}>Select GST %</option>${gstOptionsFor(it.gst).map(g => `<option value="${g}" ${it.gst !== '' && g == it.gst ? 'selected' : ''}>${gstLabel(g)}</option>`).join('')}</select></div>
    <div class="col-6 d-flex align-items-end"><button class="btn btn-sm btn-outline-danger" data-del="${i}">Delete item</button></div>
  </div></div>`).join('') + '<button class="btn btn-sm btn-outline-primary" data-add="1">Add item</button>';
}

function termsEditor() {
  const terms = S.terms.list.length ? S.terms.list : [''];
  const fields = terms.map((term, index) => `
    <div class="terms-editor-row">
      <label class="form-label" for="term-${index}">Term ${index + 1}</label>
      <div class="terms-editor-input">
        <textarea class="form-control" id="term-${index}" rows="2" placeholder="Enter a term or condition" data-term-index="${index}">${esc(term)}</textarea>
        <button class="btn btn-outline-danger" type="button" aria-label="Delete term ${index + 1}" data-term-remove="${index}">Delete</button>
      </div>
    </div>`).join('');
  return `${fields}<button class="btn btn-outline-primary" type="button" data-term-add>Add more terms</button>`;
}

const SETUP_STEPS = [
  { section: 'seller', exclude: ['logo'], title: 'Business details', intro: 'Add your business details. These appear at the top of every invoice.' },
  { section: 'seller', only: ['logo'], title: 'Logo', intro: 'Add your logo. It is optional, and it shows beside your address on every invoice.' },
  { section: 'bank', title: 'Bank & UPI', intro: 'Add payment details so customers know how to pay you.' },
  { section: 'sign', title: 'Signature', intro: 'Add a signature image and the name shown below it.' },
  { section: 'terms', title: 'Terms & conditions', intro: 'Add the terms that should appear on your invoices.' },
  { section: 'first', title: 'Your first invoice', intro: 'Your business is set up. Now create your first invoice.' }
];
let edSec = null;
let setupWizard = false;
let setupStep = 0;

function highlightEditorSection(sec) {
  document.querySelectorAll('.nav-item').forEach(el => el.classList.remove('active'));
  const navSec = sec === 'customer' ? 'customerDirectory' : ['meta', 'bank', 'terms'].includes(sec) ? 'seller' : sec;   // the four setup tabs share one menu item
  const navBtn = sec === 'invoiceArchive'
    ? $('#nav-invoice-archive')
    : document.querySelector(`.nav-item[data-edit="${navSec}"]`);
  if (navBtn) navBtn.classList.add('active');
  const submenu = navBtn?.closest('.sidebar-nav .collapse');   // Purchases & Expenses, Business & Invoice Setup: open the one holding this page
  if (submenu) bootstrap.Collapse.getOrCreateInstance(submenu, { toggle: false }).show();
}

// Load a saved quotation into the Generate Invoice page, either to change it or to turn it into a tax invoice.
function openQuotationInEditor(record, mode) {
  if (!record || record.status !== 'quotation') return;
  if (mode === 'convert' && record.snapshot?.convertedTo
    && !confirm(`This quotation was already turned into invoice ${record.snapshot.convertedTo}. Create another invoice from it?`)) return;
  const snapshot = normalizeTerms(structuredClone(record.snapshot));
  leaveArchivePreview();
  applyUiLanguage(snapshot.lang || 'en');   // open it in the language it was written in
  S = snapshot;
  S.lang = uiLang;
  if (mode === 'convert') {
    delete S.convertedTo;
    const today = todayISO();
    S.docType = 'invoice';
    S.quoteRef = record.invoiceNo;
    S.meta.date = today;
    S.meta.due = '';
    delete S.meta.valid;
    S.meta.no = nextInvoiceNumber(today, { quote: false });
  } else {
    S.docType = 'quotation';
    delete S.quoteRef;
  }
  save();
  showGeneratePage();
  render();
  showInvoiceToast(mode === 'convert'
    ? `Quotation ${record.invoiceNo} is ready as invoice ${S.meta.no}. Check it, then use Invoice Actions to save.`
    : `Editing quotation ${record.invoiceNo}. Saving it replaces the saved quotation.`);
}

function leaveArchivePreview() {
  if (!archivePreviewInvoice) return;
  S = archivePreviewOriginalState;
  archivePreviewInvoice = null;
  archivePreviewOriginalState = null;
  archivePreviewEditing = false;
  document.body.classList.remove('invoice-preview-editing');
  const drawer = $('#invoicePreviewDrawer');
  drawer.classList.remove('is-open');
  drawer.classList.remove('is-editing');
  drawer.inert = true;
  drawer.setAttribute('aria-hidden', 'true');
  const backdrop = $('#invoicePreviewBackdrop');
  backdrop.classList.remove('is-open');
  backdrop.hidden = true;
  $('#archivePreviewSheets').innerHTML = '';
  render();
}

function setArchivePreviewEditing(editing) {
  // Only drafts can be edited; saved invoices are read-only.
  if (editing && archivePreviewInvoice?.status !== 'draft') return;
  archivePreviewEditing = editing;
  const drawer = $('#invoicePreviewDrawer');
  drawer.classList.toggle('is-editing', editing);
  document.body.classList.toggle('invoice-preview-editing', editing);
  $('#invoicePreviewReadActions').hidden = editing;
  $('#invoicePreviewEditActions').hidden = !editing;
  $('#invoicePreviewSaveStatus').hidden = true;
  if (!editing && archivePreviewInvoice) {
    S = normalizeTerms(structuredClone(archivePreviewInvoice.snapshot));
    openQuantityMenuRow = -1;
    openCustomQuantityRow = -1;
    render();
  }
}

// Title, intro and buttons of the invoice preview drawer for one record.
function updateArchivePreviewHeader(record) {
  const isDraft = record.status === 'draft';
  const versions = record.status === 'saved' && Array.isArray(record.snapshot?.history) ? record.snapshot.history : [];
  const versionBox = $('#invoicePreviewVersions');
  versionBox.hidden = !versions.length;
  versionBox.innerHTML = versions.length ? `<label class="preview-version-pick">Changed ${versions.length} time${versions.length === 1 ? '' : 's'} after it was first saved. Show:
      <select class="form-select form-select-sm" data-preview-version>
        <option value="">Current version (${esc(rs(record.total))})</option>
        ${versions.map((v, i) => ({ v, i })).reverse().map(({ v, i }) => `<option value="${i}">Version before ${esc(dt(String(v.replacedAt || '').slice(0, 10)))} ${esc(new Date(v.replacedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }))} (${esc(rs(v.total))})</option>`).join('')}
      </select></label><div class="preview-version-note" data-preview-version-note hidden>You are looking at an earlier version. It is kept for your records only.</div>` : '';
  $('#btnCreditNoteFromInvoice').hidden = record.status !== 'saved';
  $('#btnDebitNoteFromInvoice').hidden = record.status !== 'saved';
  const showEway = record.status === 'saved' && typeof ewayHasGoods === 'function' && ewayHasGoods(record.snapshot) && Boolean(String(record.snapshot?.seller?.gstin || '').trim());
  $('#btnEwayBill').hidden = !showEway;
  $('#btnEwayBill').textContent = record.snapshot?.eway?.no ? 'E-way bill ✓' : 'E-way bill';
  $('#btnCancelInvoice').hidden = record.status !== 'saved';
  $('#btnRestoreInvoice').hidden = record.status !== 'cancelled';
  $('#btnCancelInvoice').textContent = 'Cancel invoice'; $('#btnRestoreInvoice').textContent = 'Restore invoice';
  if (record.status === 'cancelled') {
    const info = record.snapshot?.cancelled || {};
    $('#invoicePreviewTitle').textContent = `Invoice ${record.invoiceNo} (cancelled)`;
    $('#invoicePreviewIntro').textContent = `Cancelled on ${dt(info.date)}${info.reason ? ` · ${info.reason}` : ''}${info.note ? ` · ${info.note}` : ''}. It is not counted anywhere.${auditText(record)}`;
    ['#btnSaveDraftArchivedInvoice', '#btnSavePrintDraftInvoice', '#btnEditArchivedInvoice', '#btnEditQuotation', '#btnConvertQuotation'].forEach(id => { $(id).hidden = true; });
    $('#btnPrintArchivedInvoice').hidden = false;
    $('#btnPrintArchivedInvoice').textContent = 'Print Invoice';
    return;
  }
  if (record.status === 'creditnote' || record.status === 'debitnote') {
    const debit = record.status === 'debitnote';
    const info = (debit ? record.snapshot?.debitNote : record.snapshot?.creditNote) || {};
    $('#invoicePreviewTitle').textContent = `${debit ? 'Debit' : 'Credit'} note ${record.invoiceNo}`;
    const noteGone = isNoteCancelled(record), gone = record.snapshot?.cancelled || {};
    $('#invoicePreviewIntro').textContent = noteGone ? `Cancelled on ${dt(gone.date)}${gone.reason ? ` · ${gone.reason}` : ''}${gone.note ? ` · ${gone.note}` : ''}. It is not counted anywhere.${auditText(record)}` : `Against invoice ${info.against || ''} for ${record.customerName || 'the customer'}${info.reasonText ? ` · ${info.reasonText}` : ''}.${auditText(record)}`;
    $('#btnCancelInvoice').hidden = noteGone; $('#btnCancelInvoice').textContent = `Cancel ${debit ? 'debit' : 'credit'} note`;
    $('#btnRestoreInvoice').hidden = !noteGone; $('#btnRestoreInvoice').textContent = `Restore ${debit ? 'debit' : 'credit'} note`;
    ['#btnSaveDraftArchivedInvoice', '#btnSavePrintDraftInvoice', '#btnEditArchivedInvoice', '#btnEditQuotation', '#btnConvertQuotation'].forEach(id => { $(id).hidden = true; });
    $('#btnPrintArchivedInvoice').hidden = false;
    $('#btnPrintArchivedInvoice').textContent = debit ? 'Print Debit Note' : 'Print Credit Note';
    return;
  }
  const quote = record.status === 'quotation' || record.snapshot?.docType === 'quotation';
  const word = quote ? 'quotation' : 'invoice';
  const customer = record.customerName || 'customer';
  $('#invoicePreviewTitle').textContent = isDraft ? `Draft ${word}` : `${quote ? 'Quotation' : 'Invoice'} ${record.invoiceNo}`;
  $('#invoicePreviewIntro').textContent = isDraft
    ? `Draft ${word} for ${customer}. It gets its number when you save and print it.`
    : quote ? `Quotation for ${customer}.` : `Saved invoice for ${customer}.`;
  $('#btnSaveDraftArchivedInvoice').hidden = !isDraft;
  $('#btnSavePrintDraftInvoice').hidden = !isDraft;
  $('#btnPrintArchivedInvoice').hidden = isDraft;
  $('#btnEditArchivedInvoice').hidden = !isDraft;
  $('#btnEditQuotation').hidden = record.status !== 'quotation';
  $('#btnConvertQuotation').hidden = record.status !== 'quotation';
  $('#btnPrintArchivedInvoice').textContent = quote ? 'Print Quotation' : 'Print Invoice';
  $('#btnSavePrintDraftInvoice').textContent = quote ? 'Save & Print Quotation' : 'Save & Print Invoice';
  $('#btnSavePrintArchivedInvoice').textContent = quote ? 'Save & Print Quotation' : 'Save & Print Invoice';
}

function viewArchivedInvoice(index) {
  const record = archivedInvoices[index];
  if (!record) return;
  if (archivePreviewInvoice) leaveArchivePreview();
  archivePreviewOriginalState = S;
  archivePreviewInvoice = record;
  archivePreviewEditing = false;
  S = normalizeTerms(structuredClone(record.snapshot));
  renderInto($('#archivePreviewSheets'));
  updateArchivePreviewHeader(record);
  requestAnimationFrame(() => requestAnimationFrame(fitInvoicePreview));
  const drawer = $('#invoicePreviewDrawer');
  drawer.inert = false;
  drawer.classList.remove('is-editing');
  drawer.setAttribute('aria-hidden', 'false');
  drawer.classList.add('is-open');
  const backdrop = $('#invoicePreviewBackdrop');
  backdrop.hidden = false;
  document.body.classList.remove('invoice-preview-editing');
  $('#invoicePreviewReadActions').hidden = false;
  $('#invoicePreviewEditActions').hidden = true;
  $('#invoicePreviewSaveStatus').hidden = true;
  requestAnimationFrame(() => backdrop.classList.add('is-open'));
  requestAnimationFrame(() => $('#btnPrintArchivedInvoice').focus());
  document.querySelectorAll('.nav-item').forEach(el => el.classList.remove('active'));
  $('#nav-invoice-archive').classList.add('active');
}

// Choose the language for the app screens and the current invoice / quotation.
function setLanguage(code) {
  if (archivePreviewInvoice) { const box = $('#langSelect'); if (box) box.value = uiLang; return; }
  applyUiLanguage(code);
  S.lang = code;
  save();
  render();
  if (!$('#dashboardPage').hidden && edSec) openEditor(edSec);
  else syncQuotationToggle();
}
document.addEventListener('change', e => {
  if (e.target.id === 'langSelect') setLanguage(e.target.value);
});

// Keep the Quotation switch, copies box and page title in step with the current document.
function syncQuotationToggle() {
  if (archivePreviewInvoice) return;
  const quote = isQuotation();
  const toggle = $('#quoteToggle');
  if (toggle) toggle.checked = quote;
  const langSelect = $('#langSelect');
  if (langSelect) langSelect.value = uiLang;
  const copies = document.querySelector('.topbar-copies-setting');
  if (copies) copies.hidden = quote;
  if (!$('#sheets').hidden) {
    $('#topbarTitle').textContent = quote ? 'Quotation Preview' : businessTaxMode() === 'gst' ? 'Tax Invoice Preview' : 'Bill Preview';
    $('#topbarIntro').textContent = quote ? 'Create and preview your quotation.' : businessTaxMode() === 'gst' ? 'Create and preview your GST invoice.' : 'Create and preview your bill.';
  }
}
document.addEventListener('change', e => {
  if (e.target.id === 'quoteToggle') setDocType(e.target.checked ? 'quotation' : 'invoice');
});

function showGeneratePage() {
  resetDashboardCsvImport();
  leaveArchivePreview();
  setupWizard = false;
  $('#dashboardPage').hidden = true;
  $('#sheets').hidden = false;
  $('#topbarTitle').textContent = isQuotation() ? 'Quotation Preview' : businessTaxMode() === 'gst' ? 'Tax Invoice Preview' : 'Bill Preview';
  $('#topbarIntro').textContent = isQuotation() ? 'Create and preview your quotation.' : businessTaxMode() === 'gst' ? 'Create and preview your GST invoice.' : 'Create and preview your bill.';
  document.title = 'Generate Invoice | GST Invoice Generator';
  document.body.classList.remove('dashboard-mode', 'on-dashboard');
  refreshCsvConnectionStatus();
  document.querySelectorAll('.nav-item').forEach(el => el.classList.remove('active'));
  $('#nav-generate').classList.add('active');
  document.querySelectorAll('.sidebar-nav .collapse').forEach(menu => bootstrap.Collapse.getOrCreateInstance(menu, { toggle: false }).hide());
}

// HSN/SAC: the official GST search page (opens in a new tab; from the installed app it opens in the browser).
const GST_HSN_SEARCH_URL = 'https://services.gst.gov.in/services/searchhsnsac';
const gstHsnLinkHTML = (text = 'Check on GST portal ↗') =>
  `<a class="hsn-check-link" href="${GST_HSN_SEARCH_URL}" target="_blank" rel="noopener noreferrer" title="Search the GST-approved HSN/SAC codes on services.gst.gov.in">${text}</a>`;
// The hint under the HSN/SAC box: the format check the app can do itself, and the link for checking the code itself.
// A GST seller whose yearly turnover is above ₹5 crore needs HSN codes of at least 6 digits (4 digits up to ₹5 crore).
const hsnBigTurnover = () => businessTaxMode() === 'gst' && typeof gstr1Settings !== 'undefined' && gstr1Settings.bigTurnover === true;
const hsnFormatOk = value => (hsnBigTurnover() ? /^(\d{6}|\d{8})$/ : /^(\d{4}|\d{6}|\d{8})$/).test(String(value || '').trim());
function hsnHintHTML(value) {
  const code = String(value || '').trim();
  const big = hsnBigTurnover();
  const state = !code ? '' : hsnFormatOk(code) ? 'ok' : 'bad';
  const text = state === 'ok' ? '✓ Format OK'
    : big ? (state === 'bad' ? 'Your turnover is above ₹5 crore: enter 6 digits (numbers only)' : 'Your turnover is above ₹5 crore, so enter a 6-digit HSN code')
    : state === 'bad' ? 'Numbers only: 4, 6 or 8 digits' : '4, 6 or 8 digits';
  return `<span class="hsn-hint ${state ? `is-${state}` : ''}" data-hsn-hint><span data-hsn-hint-text>${text}</span> · ${gstHsnLinkHTML()}</span>`;
}

// A file picker that looks like the app's buttons. The real <input type="file"> sits inside, hidden, so the existing
// change handlers, the keyboard and dropping a file still work.
const UPLOAD_ICON = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 16V4"/><path d="M7 9l5-5 5 5"/><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/></svg>';
function uploadButtonHTML({ inputAttrs, label, hint = '', accept = 'image/*' }) {
  return `<div class="upload-field">
      <label class="btn btn-outline-primary upload-btn"><input type="file" class="upload-input" accept="${accept}" ${inputAttrs}>${UPLOAD_ICON}<span>${label}</span></label>
      <span class="upload-hint" data-upload-name>${hint}</span>
    </div>`;
}

// A picture field in the seller drawers (logo, signature): preview, Upload/Change, and Remove when editing one that is set.
function pictureFieldHTML(key, label, value) {
  const src = imageSrc(value);
  // a divider before the pictures, separating them from the business details (it is placed by CSS order)
  return `${key === 'logo' ? '<div class="profile-drawer-divider" aria-hidden="true"></div>' : ''}<div class="customer-drawer-field picture-field" data-field="${key}"><span class="customer-drawer-label">${esc(label)}</span>
      <div class="picture-field-row">
        <div class="picture-preview ${src ? '' : 'is-empty'}" data-picture-preview>${src ? `<img src="${esc(src)}" alt="">` : '<span>None</span>'}</div>
        <div class="picture-field-controls">
          <div class="upload-field">
            <label class="btn btn-outline-primary upload-btn"><input type="file" class="upload-input" accept="image/*" name="${key}" title="Choose an image file">${UPLOAD_ICON}<span>${src ? 'Replace' : 'Upload'}</span></label>
            ${src ? `<button type="button" class="btn btn-outline-danger upload-remove" data-picture-remove="${key}">Remove</button><input type="hidden" name="${key}__remove" value="">` : ''}
          </div>
          <span class="upload-hint" data-upload-name>PNG or JPG, up to 10 MB</span>
        </div>
      </div>
    </div>`;
}


// Business & Invoice Setup is one page with four tabs; each tab is still opened by its own name (seller, meta, bank, terms).
const SETUP_TABS = [['seller', 'Seller Info'], ['meta', 'Invoice Details'], ['bank', 'Bank & UPI'], ['terms', 'Terms & Conditions']];
const setupTabsHTML = sec => `<div class="archive-tabs setup-tabs" role="tablist" aria-label="Business and invoice setup">${SETUP_TABS.map(([key, name]) => `<button type="button" class="archive-tab ${sec === key ? 'is-active' : ''}" role="tab" aria-selected="${sec === key}" data-edit="${key}">${name}</button>`).join('')}</div>`;
function openEditor(sec) {
  const toSignature = sec === 'sign';   // the old Signature page, and the signature box's Edit button
  if (toSignature) sec = 'seller';
  resetDashboardCsvImport();
  leaveArchivePreview();
  setupWizard = false;
  edSec = sec;
  const inSetup = SETUP_TABS.some(([key]) => key === sec);
  $('#dashboardPage').hidden = false;
  $('#sheets').hidden = true;
  const extraPage = (typeof homePageFor === 'function' && homePageFor(sec)) || (typeof gstrPageFor === 'function' && gstrPageFor(sec)) || (typeof purchasePageFor === 'function' ? purchasePageFor(sec) : null);   // GST Return (gstr1.js); Suppliers, Purchase Bills, Expenses (purchases.js)
  const pageTitle = extraPage ? extraPage.title : sec === 'seller' ? 'Seller Info'
    : sec === 'bank' ? 'Bank & UPI'
      : sec === 'terms' ? 'Terms & Conditions'
        : sec === 'customerDirectory' ? 'Customer Details'
          : sec === 'itemDirectory' ? 'Item Details'
            : sec === 'invoiceTemplates' ? 'Invoice Templates'
            : sec === 'backup' ? 'Backup & Restore'
            : sec === 'reports' ? 'Reports'
            : sec === 'trash' ? 'Trash'
            : sec === 'invoiceArchive' ? 'View All Invoices'
                : SECT[sec]?.[0] || 'Invoice Settings';
  document.title = `${inSetup ? 'Business & Invoice Setup' : pageTitle} | GST Invoice Generator`;
  document.body.classList.add('dashboard-mode');
  document.body.classList.toggle('on-dashboard', sec === 'home');   // the Dashboard shows the welcome banner
  if (sec === 'home') syncWelcomeNotices();
  const descriptions = {
    seller: 'Manage your business identity, contact details and signature shown on invoices.',
    meta: 'Set the invoice number, dates, and place of supply.',
    customer: 'Edit the customer details for this invoice.',
    customerDirectory: 'Import, add, edit, and manage customers saved in your local directory.',
    itemDirectory: 'Import, add, edit, and manage products and services in your local catalog.',
    invoiceArchive: 'Search, preview, and manage saved invoice records.',
    trash: 'Deleted invoices, customers and items. Restore them or delete them for good.',
    reports: 'Your sales, profit and loss, and the estimated GST position, for any period. Download any report as CSV, Excel or PDF.',
    invoiceTemplates: 'Pick the invoice layout and style used for new invoices.',
    backup: 'Download a ZIP of all your CSV files, restore from one, and set a backup reminder.',
    bank: 'Manage bank transfer and UPI payment details printed on invoices.',
    sign: 'Choose a signature image and the name shown below it.',
    terms: 'Manage the terms and conditions shown on invoices.'
  };
  highlightEditorSection(sec);
  $('#topbarTitle').textContent = extraPage ? extraPage.title : sec === 'seller' ? 'Seller Info'
    : sec === 'bank' ? 'Bank & UPI'
      : sec === 'customerDirectory' ? 'Customer Details'
    : sec === 'itemDirectory' ? 'Item Details'
    : sec === 'invoiceTemplates' ? 'Invoice Templates'
    : sec === 'backup' ? 'Backup & Restore'
    : sec === 'reports' ? 'Reports'
    : sec === 'trash' ? 'Trash'
    : sec === 'invoiceArchive' ? 'View All Invoices'
    : sec === 'terms' ? 'Terms & Conditions'
        : SECT[sec]?.[0] || 'Invoice settings';
  if (inSetup) $('#topbarTitle').textContent = 'Business & Invoice Setup';
  $('#topbarIntro').textContent = extraPage ? extraPage.intro : descriptions[sec] || '';
  const content = extraPage ? extraPage.html : sec === 'items' ? itemsEditor()
    : sec === 'seller' ? profileDirectoryHTML(sec)   // each seller's signature is in its Add / Edit drawer
    : sec === 'bank' || sec === 'terms' ? profileDirectoryHTML(sec)
      : sec === 'customerDirectory' ? customerDirectoryHTML()
        : sec === 'itemDirectory' ? itemDirectoryHTML()
          : sec === 'invoiceTemplates' ? invoiceTemplatesHTML()
          : sec === 'backup' ? backupPageHTML()
          : sec === 'invoiceArchive' ? invoiceArchiveHTML()
          : sec === 'reports' ? reportsPageHTML()
          : sec === 'trash' ? trashPageHTML()
          : (sec === 'meta' ? '<div class="meta-fields-grid">' : '') + SECT[sec][1].map(field => fieldHTML(sec, field)).join('') + (sec === 'meta' ? '</div>' + numberingSettingsHTML() + (businessTaxMode() === 'gst' ? turnoverQuestionHTML() : '') : '');
  refreshCsvConnectionStatus();
  $('#edBody').innerHTML = `<section class="dashboard-card ${sec === 'home' ? 'dash-home' : ''}">${inSetup ? setupTabsHTML(sec) : ''}${content}</section>`;
  if (toSignature) {   // the signature is edited with the seller: open the active seller's Edit drawer
    const active = activeProfileIndex('seller');
    if (active >= 0) openProfileDrawer('seller', active);
  }
  if (sec === 'invoiceTemplates') fitTemplatePreviews();
  updateBackupReminder();
  if (sec === 'backup' && typeof renderAutoBackupBox === 'function') renderAutoBackupBox();
  if (typeof updateAutoBackupNotice === 'function') updateAutoBackupNotice();
  // The CSV import panel is hidden by default. A "Show CSV import" button in the top right of the "Add …" card opens it inside that card, under the form fields.
  const csvImportControls = $('#edBody .customer-import-controls');
  const addHeading = $('#edBody .customer-add-form .customer-directory-heading');
  const drawerBody = $('#edBody .add-drawer-form .customer-drawer-body');
  if (csvImportControls && drawerBody) {   // pages with an "Add …" drawer: the CSV import sits at the bottom of the drawer
    const panel = document.createElement('div');
    panel.id = 'dashboardCsvImport';
    panel.className = 'dashboard-csv-import';
    panel.hidden = true;
    panel.append(csvImportControls);
    // "— or —" and a card that says what it is: import many at once from a spreadsheet (CSV).
    const heading = csvImportControls.querySelector('.customer-import-heading strong')?.textContent || '';
    const noun = (heading.match(/^Import (.+?) from/) || [])[1] || 'records';
    const callout = document.createElement('div');
    callout.className = 'csv-import-callout';
    callout.innerHTML = `<div class="csv-or"><span>or</span></div>
      <button type="button" id="btnToggleCsvImport" class="csv-import-card" aria-controls="dashboardCsvImport" aria-expanded="false">
        <span class="csv-import-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M8.5 12h7M8.5 15.5h7M12 12v7"/></svg></span>
        <span class="csv-import-text"><b>Import many ${esc(noun)} at once</b><small>Have a list in Excel or Google Sheets? Fill our ready-made CSV template and upload it. No typing one by one.</small></span>
        <span class="csv-import-chev" aria-hidden="true">▾</span>
      </button>`;
    callout.append(panel);
    drawerBody.append(callout);
  } else if (csvImportControls && addHeading) {
    const panel = document.createElement('div');
    panel.id = 'dashboardCsvImport';
    panel.className = 'dashboard-csv-import';
    panel.hidden = true;
    panel.append(csvImportControls);
    addHeading.closest('form').append(panel);   // inside the same card, under the form fields
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.id = 'btnToggleCsvImport';
    toggle.className = 'btn btn-sm btn-outline-secondary csv-import-toggle';
    toggle.setAttribute('aria-controls', 'dashboardCsvImport');
    toggle.setAttribute('aria-expanded', 'false');
    toggle.textContent = 'Show CSV import';
    addHeading.append(toggle);
  }
}

function resetDashboardCsvImport() {
  // The import panel and its button are rebuilt together with the page, so there is nothing left over to clear.
}

function renderSetupStep(message = '') {
  resetDashboardCsvImport();
  setupWizard = true;
  $('#dashboardPage').hidden = false;
  $('#sheets').hidden = true;
  document.title = 'Business Setup | GST Invoice Generator';
  document.body.classList.add('dashboard-mode');
  document.body.classList.remove('on-dashboard');
  const step = SETUP_STEPS[setupStep];
  edSec = step.section;
  highlightEditorSection(step.section);
  $('#topbarTitle').textContent = `Set up your invoice · ${setupStep + 1} of ${SETUP_STEPS.length}`;
  $('#topbarIntro').textContent = step.intro;
  refreshCsvConnectionStatus();
  const fields = step.section === 'terms'
    ? termsEditor()
    : step.section === 'first' ? setupFirstInvoiceHTML()
    : SECT[step.section][1].filter(field => step.only ? step.only.includes(field[0]) : !(step.exclude || []).includes(field[0])).map(field => fieldHTML(step.section, field)).join('')
      + (setupStep === 0 ? turnoverQuestionHTML() : '');   // the turnover question comes with the business details
  const back = setupStep > 0 ? '<button class="btn btn-outline-secondary" type="button" data-setup-back>Back</button>' : '<span></span>';
  const forward = setupStep === SETUP_STEPS.length - 1
    ? '<button class="btn btn-primary" type="button" data-setup-finish>Create my first invoice</button>'
    : '<button class="btn btn-primary" type="button" data-setup-next>Next</button>';
  $('#edBody').innerHTML = `
    <section class="dashboard-card setup-wizard-page">
    <div class="setup-wizard-content">
      <div class="setup-wizard-progress" aria-label="Setup progress">
        ${SETUP_STEPS.map((item, index) => `<span class="${index <= setupStep ? 'active' : ''}"></span>`).join('')}
      </div>
      ${fields}
    </div>
    <div class="setup-wizard-footer">
      <div class="setup-wizard-error" role="alert">${esc(message)}</div>
      <div class="setup-wizard-actions">${back}<button class="btn btn-link" type="button" data-setup-later>Do this later</button>${forward}</div>
    </div>
    </section>
  `;
}

// The last wizard step: a short checklist and the ways to get going.
function setupFirstInvoiceHTML() {
  const done = ok => `<span class="setup-check ${ok ? 'is-done' : ''}" aria-hidden="true">${ok ? '✓' : '–'}</span>`;
  const row = (ok, text, note) => `<li>${done(ok)}<span>${text}${note ? ` <span class="text-muted">${note}</span>` : ''}</span></li>`;
  return `<div class="setup-first">
    <h3>You are almost ready</h3>
    <ul class="setup-checklist">
      ${row(Boolean(String(S.seller.name || '').trim()), 'Business details')}
      ${row(Boolean(S.seller.logo), 'Logo', S.seller.logo ? '' : '(optional)')}
      ${row([S.bank.bank, S.bank.acc, S.bank.upi].some(v => String(v || '').trim()), 'Bank & UPI', '(optional)')}
      ${row(Boolean(S.sign.sig), 'Signature', '(optional)')}
      ${row((S.terms.list || []).some(t => String(t || '').trim()), 'Terms & conditions', '(optional)')}
    </ul>
    <p>Press <b>Create my first invoice</b>. On the invoice page, click the customer box to add your first customer, and the item box to add your first item.</p>
  </div>`;
}

function showSetupStepError(message, section = setupStep) {
  if (section !== setupStep) setupStep = section;
  renderSetupStep(message);
  if (setupStep === 0) $('#edBody [data-p="seller.name"]').focus();
}

function validateSetupStep() {
  const invalidPattern = [...$('#edBody').querySelectorAll('[data-re]')].find(input => {
    if (!input.value) return false;
    const pattern = input.dataset.re === 'g' ? GST_RE : IFSC_RE;
    const invalid = !pattern.test(input.value.toUpperCase());
    input.classList.toggle('is-invalid', invalid);
    return invalid;
  });
  if (invalidPattern) {
    invalidPattern.focus();
    $('#edBody .setup-wizard-error').textContent = 'Check the highlighted GSTIN or IFSC format before continuing.';
    return false;
  }
  if (setupStep === 0) {
    const required = ['seller.name', 'seller.addr', 'seller.state'];
    const missing = required.map(path => $(`#edBody [data-p="${path}"]`)).filter(input => !input?.value.trim());
    if (missing.length) {
      missing.forEach(input => input?.classList.add('is-invalid'));
      missing[0]?.focus();
      $('#edBody .setup-wizard-error').textContent = 'Enter your business name, address, and seller state to continue.';
      return false;
    }
    for (const [path, check] of [['seller.mobile', phoneProblem], ['seller.email', emailProblem]]) {
      const input = $(`#edBody [data-p="${path}"]`);
      const problem = input ? check(input.value) : '';
      if (problem) {
        markContactField(input, problem);
        input.focus();
        $('#edBody .setup-wizard-error').textContent = problem;
        return false;
      }
    }
  }
  return true;
}

function openSetupWizard() {
  setupStep = 0;
  renderSetupStep();
}

/* ---------- first-time welcome: a pop-up window that sets up the business, or loads sample data ---------- */
const SAMPLE_MODE_KEY = 'invoicegen_sample_mode_v1';
const sampleModeOn = () => { try { return localStorage.getItem(SAMPLE_MODE_KEY) === '1'; } catch (error) { return false; } };
function setSampleMode(on) {
  try { if (on) localStorage.setItem(SAMPLE_MODE_KEY, '1'); else localStorage.removeItem(SAMPLE_MODE_KEY); } catch (error) { /* storage blocked */ }
  updateSampleBanner();
}
const SAMPLE_ZIP_URL = 'sample-data/InvoiceGen-sample-data.zip';
const SAMPLE_ZIP_FOLDER = 'InvoiceGen-sample-data';

// The downloadable sample folder is known by its README.txt.
async function isSampleFolder(dir) {
  if (!dir || typeof dir.getFileHandle !== 'function') return false;
  try {
    const text = await (await (await dir.getFileHandle('README.txt')).getFile()).text();
    return /^\uFEFF?\s*InvoiceGen sample data/.test(text);
  } catch (error) { return false; }
}

// After a folder is connected: the sample folder turns sample mode on (with the sample business on the invoice);
// any other folder turns it off, and the sample business is taken off the invoice.
async function syncSampleMode(dir) {
  const sample = await isSampleFolder(dir);
  if (sample === sampleModeOn()) return;
  S = blankInvoice();
  S.lang = uiLang;
  S.round = roundOffDefault;
  if (sample) {
    const seller = sellerProfiles[0], bank = bankProfiles[0], terms = termsProfiles[0];
    if (seller) applyProfile('seller', seller);
    if (bank) applyProfile('bank', bank);
    if (terms) applyProfile('terms', terms);
    const signed = [...archivedInvoices].reverse().find(record => record.snapshot?.sign?.sig);
    if (signed) S.sign = { ...S.sign, sig: signed.snapshot.sign.sig, companyName: seller?.name || signed.snapshot.sign.companyName || '' };
  }
  if (numbering.auto) S.meta.no = nextInvoiceNumber(S.meta.date);
  save();
  setSampleMode(sample);
}

// The yellow bar's only button: the sample folder is let go (nothing in it is deleted) and the welcome window opens again.
async function disconnectSampleData() {
  await disconnectDatabase();
  if (backupDatabaseConnected()) return;   // the disconnect failed; its own message is showing
  S = blankInvoice();
  S.lang = uiLang;
  S.round = roundOffDefault;
  save();
  setSampleMode(false);
  location.reload();                        // starts like a first visit: no folder remembered, so the welcome window opens
}

function updateSampleBanner() {
  const banner = $('#sampleBanner');
  if (banner) banner.hidden = !sampleModeOn() || Boolean(archivePreviewInvoice);
  updateBackupReminder();
}

const ONBOARD_STEPS = [['folder', 'Data folder'], ['business', 'Your business'], ['payment', 'Payment details'], ['done', 'All set']];
let onboardStep = 'start';
let onboardFolderStep = false;   // the setup started without a data folder, so the folder is step 1
let onboardFolderNote = '';       // "✓ Data folder ready: ..." shown on the next step
const DATA_FOLDER_NAME = 'InvoiceGen Data';

// The user picks where the data goes; the app makes (or finds) the named folder there and connects it.
// A place that already is, or already holds, an InvoiceGen data folder is used as it is, so nothing is ever doubled.
async function createDataFolder(folderName) {
  const place = await window.showDirectoryPicker({ id: 'invoicegen-data-location', mode: 'readwrite', startIn: 'documents' });
  const holdsData = async dir => (await folderDataState(dir)).complete;
  let folder = null, existing = false;
  if (await holdsData(place)) { folder = place; existing = true; }
  if (!folder) {
    try {
      const inside = await place.getDirectoryHandle(folderName);
      if (await holdsData(inside)) { folder = inside; existing = true; }
    } catch (error) { if (error.name !== 'NotFoundError' && error.name !== 'TypeMismatchError') throw error; }
  }
  if (!folder) {
    // An empty folder (one the user just made in the folder window) is used as it is. A folder that already holds
    // other things gets the data in a folder of its own inside it, so the user's files are never mixed with the data.
    let empty = true;
    for await (const _ of place.keys()) { empty = false; break; }
    folder = empty || place.name === folderName ? place : await place.getDirectoryHandle(folderName, { create: true });
  }
  if (await isSampleFolder(folder)) {
    throw new Error('That is the sample data folder. For your own business, make a new, empty folder and choose that.');
  }
  const ok = await connectAllCsvs(folder, { requestPermission: true, showPicker: false, showErrors: false, rememberDirectory: true, createMissing: true, fromWelcome: true });
  if (ok !== true) throw new Error(csvConnectionNotice || 'The data folder could not be set up. Try another location.');
  firstVisit = false;
  return { folder, existing, place: place.name };
}

function onboardModal() { return bootstrap.Modal.getOrCreateInstance($('#onboardModal')); }

function openOnboarding(step = 'start') {
  if (step !== 'folder' && backupDatabaseConnected()) { onboardFolderStep = false; onboardFolderNote = ''; }   // the folder is already there
  onboardStep = step;
  renderOnboarding();
  onboardModal().show();
}

function onboardStepsBar() {
  const steps = onboardFolderStep ? ONBOARD_STEPS : ONBOARD_STEPS.filter(([key]) => key !== 'folder');
  const index = steps.findIndex(([key]) => key === onboardStep);
  return `<ol class="onboard-steps" aria-label="Setup progress">${steps.map(([key, label], i) => `<li class="${i < index ? 'is-done' : ''} ${i === index ? 'is-current' : ''}"><span>${i < index ? '✓' : i + 1}</span>${label}</li>`).join('')}</ol>`;
}

function onboardField(label, path, { type = 'text', placeholder = '', required = false, attrs = '' } = {}) {
  const [a, k] = path.split('.');
  return `<div class="onboard-field"><label class="form-label">${label}${required ? ' <span class="text-danger" aria-hidden="true">*</span>' : ' <span class="text-muted">(optional)</span>'}</label>
    <input class="form-control" type="${type}" value="${esc(S[a][k] ?? '')}" placeholder="${esc(placeholder)}" data-ob="${path}" ${attrs}></div>`;
}

function renderOnboarding(error = '') {
  const title = $('#onboardTitle'), sub = $('#onboardSub'), body = $('#onboardBody'), footer = $('#onboardFooter');
  const err = `<div class="onboard-error" id="onboardError" role="alert">${esc(error)}</div>`;
  const connected = backupDatabaseConnected();
  const canPick = typeof window.showDirectoryPicker === 'function';
  if (onboardStep === 'sample') {
    title.textContent = 'Try InvoiceGen with sample data';
    sub.textContent = 'A ready-made folder with a sample business, customers, items, invoices and reports. Your own data is not touched.';
    body.innerHTML = `<ol class="onboard-sample-steps">
        <li><div><strong>Download the sample folder.</strong></div><a class="btn btn-sm btn-outline-primary" href="${SAMPLE_ZIP_URL}" download>⬇ Download sample data (.zip)</a></li>
        <li><div><strong>Unzip it.</strong> <span>Open your Downloads folder, right-click the zip file, choose Extract All and press Extract.</span></div></li>
        <li><div><strong>Connect it.</strong> <span>Press Connect sample folder below, open the unzipped folder and press Select Folder. Allow the app to edit files when the browser asks.</span></div></li>
        <li><div><strong>Look around.</strong> <span>Make an invoice, and open View All Invoices, Reports, Customer Details and Item Details. Everything is made up, and what you change stays in the sample folder.</span></div></li>
        <li><div><strong>When you are done,</strong> <span>press Disconnect sample data on the yellow bar. This window opens again, and you can set up your own business in a new folder.</span></div></li>
      </ol>
      <p class="onboard-folder-note">The sample invoices are dated June to November 2026. In Reports, choose All time to see all of them.</p>
      ${canPick ? '' : '<div class="onboard-error">This browser cannot open a folder on your computer. Open the app in Chrome or Edge on a computer.</div>'}
      ${err}`;
    footer.innerHTML = `<button type="button" class="btn btn-outline-secondary" data-ob-go="start">Back</button><button type="button" class="btn btn-primary" data-ob-connect-sample ${canPick ? '' : 'disabled'}>📁 Connect sample folder</button>`;
    return;
  }
  if (onboardStep === 'folder') {
    title.textContent = 'Create your data folder';
    sub.textContent = 'Your invoices, customers and items are saved in a folder on this computer.';
    body.innerHTML = `${onboardStepsBar()}
      <div class="onboard-folder">
        <div class="onboard-folder-icon" aria-hidden="true">📁</div>
        <div>
          <p><strong>Make a new, empty folder for your data.</strong> <span>Suggested name:</span> <b class="onboard-folder-name">📁 ${esc(DATA_FOLDER_NAME)}</b></p>
          <ol class="onboard-folder-steps">
            <li>Press Choose location.</li>
            <li>In the window that opens, go to Documents or Desktop.</li>
            <li>Press New folder, type the name and press Enter.</li>
            <li>Open the new folder and press Select Folder.</li>
            <li>Allow the app to save files there when the browser asks.</li>
          </ol>
          <p class="onboard-folder-note">The browser does not let apps use Desktop, Documents or Downloads themselves, only a folder inside them.</p>
          <p class="onboard-folder-note">Back up this folder now and then (Backup &amp; Restore). It is the only copy of your invoices.</p>
        </div>
      </div>
      ${canPick ? '' : '<div class="onboard-error">This browser cannot save to a folder on your computer. Open the app in Chrome or Edge on a computer.</div>'}
      ${err}`;
    footer.innerHTML = `<button type="button" class="btn btn-outline-secondary" data-ob-go="start">Back</button><button type="button" class="btn btn-primary" data-ob-pick-location ${canPick ? '' : 'disabled'}>📁 Choose location</button>`;
    return;
  }
  if (onboardStep === 'start') {
    title.textContent = 'Welcome to InvoiceGen';
    sub.textContent = connected ? 'How would you like to start?' : 'Make GST invoices on your own computer. How would you like to start?';
    body.innerHTML = `${canPick ? '' : '<div class="onboard-error">This browser cannot save to a folder on your computer, so the app cannot keep your data here. Open the app in Chrome or Edge on a computer.</div>'}<div class="onboard-choices">
        <button type="button" class="onboard-choice is-primary" data-ob-choose="business" ${canPick || connected ? '' : 'disabled'}>
          <span class="onboard-choice-icon" aria-hidden="true">🏢</span>
          <strong>Set up my business</strong>
          <span>${connected ? 'Add your business name and address. It takes about two minutes. Then you can create invoices.' : 'Create a folder for your data, then add your business name and address. It takes about two minutes.'}</span>
          <em>Recommended</em>
        </button>
        <button type="button" class="onboard-choice" data-ob-choose="sample" ${canPick ? '' : 'disabled'}>
          <span class="onboard-choice-icon" aria-hidden="true">🧪</span>
          <strong>Try it with sample data</strong>
          <span>Download a ready-made sample folder and connect it, to see invoices, quotations, reports, customers and items. Your own data is kept separate.</span>
        </button>
      </div>${err}`;
    footer.innerHTML = connected
      ? '<button type="button" class="btn btn-link text-muted" data-bs-dismiss="modal">Skip for now</button>'
      : `<button type="button" class="btn btn-link" data-ob-existing ${canPick ? '' : 'disabled'}>I already have a data folder</button>`;
    return;
  }
  title.textContent = 'Set up your business';
  if (onboardStep === 'business') {
    sub.textContent = 'This appears at the top of every invoice. Fields marked * are needed.';
    const logo = S.seller.logo
      ? `<div class="onboard-logo"><img src="${esc(S.seller.logo)}" alt="Your logo"><button type="button" class="btn btn-sm btn-outline-secondary" data-ob-logo-remove>Remove logo</button></div>`
      : '';
    body.innerHTML = `${onboardStepsBar()}
      ${onboardFolderNote ? `<div class="onboard-folder-ready">✓ ${esc(onboardFolderNote)}</div>` : ''}
      ${onboardField('Business name', 'seller.name', { required: true, placeholder: 'For example: Sharma General Store', attrs: 'autocomplete="organization"' })}
      <div class="onboard-field"><label class="form-label">Address <span class="text-danger" aria-hidden="true">*</span></label>
        <textarea class="form-control" rows="2" placeholder="Shop number, street, city, PIN code" data-ob="seller.addr">${esc(S.seller.addr || '')}</textarea></div>
      <div class="onboard-row">
        <div class="onboard-field"><label class="form-label">State <span class="text-danger" aria-hidden="true">*</span></label>
          <select class="form-select" data-ob="seller.state">${stateOpts(S.seller.state)}</select></div>
        <div class="onboard-field"><label class="form-label">GSTIN <span class="text-muted">(optional)</span></label>
          <input class="form-control" type="text" value="${esc(S.seller.gstin || '')}" placeholder="15 characters" maxlength="15" data-ob="seller.gstin" data-ob-gstin>
          <span class="gstin-hint d-block" data-ob-gstin-hint>${gstinHintHTML(S.seller.gstin || '')}</span></div>
      </div>
      <div class="onboard-row">
        ${onboardField('Phone', 'seller.mobile', { placeholder: 'Mobile number', attrs: 'inputmode="tel"' })}
        ${onboardField('Email', 'seller.email', { placeholder: 'name@example.com', attrs: 'inputmode="email"' })}
      </div>
      <div class="onboard-field"><label class="form-label">Logo <span class="text-muted">(optional)</span></label>
        <input class="form-control" type="file" accept="image/*" data-ob-logo>${logo}</div>
      ${err}`;
    footer.innerHTML = '<button type="button" class="btn btn-outline-secondary" data-ob-go="start">Back</button><button type="button" class="btn btn-primary" data-ob-next>Next</button>';
  } else if (onboardStep === 'payment') {
    sub.textContent = 'So customers know how to pay you. You can skip this and add it later.';
    body.innerHTML = `${onboardStepsBar()}
      <div class="onboard-row">
        ${onboardField('Bank name', 'bank.bank', { placeholder: 'For example: State Bank' })}
        ${onboardField('Account number', 'bank.acc', { placeholder: 'Account number', attrs: 'inputmode="numeric"' })}
      </div>
      <div class="onboard-row">
        ${onboardField('IFSC code', 'bank.ifsc', { placeholder: 'For example: SBIN0001234', attrs: 'maxlength="11"' })}
        ${onboardField('Branch', 'bank.branch', { placeholder: 'Branch name' })}
      </div>
      ${onboardField('UPI ID', 'bank.upi', { placeholder: 'name@bank (shows as a QR code on the invoice)' })}
      <div class="onboard-field"><label class="form-label">Terms &amp; conditions <span class="text-muted">(optional, one per line)</span></label>
        <textarea class="form-control" rows="3" placeholder="For example: Goods once sold will not be taken back." data-ob-terms>${esc((S.terms.list || []).join('\n'))}</textarea></div>
      ${err}`;
    footer.innerHTML = '<button type="button" class="btn btn-outline-secondary" data-ob-go="business">Back</button><button type="button" class="btn btn-link" data-ob-skip>Skip for now</button><button type="button" class="btn btn-primary" data-ob-next>Next</button>';
  } else {
    sub.textContent = 'Your business is ready.';
    const done = ok => `<span class="setup-check ${ok ? 'is-done' : ''}" aria-hidden="true">${ok ? '✓' : '–'}</span>`;
    const row = (ok, text, note) => `<li>${done(ok)}<span>${text}${note ? ` <span class="text-muted">${note}</span>` : ''}</span></li>`;
    body.innerHTML = `${onboardStepsBar()}
      <div class="onboard-done"><h3>You are all set</h3>
      <ul class="setup-checklist">
        ${row(Boolean(String(S.seller.name || '').trim()), esc(S.seller.name || 'Business details'))}
        ${row(Boolean(S.seller.logo), 'Logo', S.seller.logo ? '' : '(not added)')}
        ${row([S.bank.bank, S.bank.acc, S.bank.upi].some(v => String(v || '').trim()), 'Bank & UPI', '(optional)')}
        ${row((S.terms.list || []).some(t => String(t || '').trim()), 'Terms & conditions', '(optional)')}
      </ul>
      <p>Press “Create my first invoice”. On the invoice page, click the customer box to add your first customer and the item box to add your first item. You can change any of this later in Business &amp; Invoice Setup.</p></div>${err}`;
    footer.innerHTML = '<button type="button" class="btn btn-outline-secondary" data-ob-go="payment">Back</button><button type="button" class="btn btn-primary" data-ob-finish>Create my first invoice</button>';
  }
}

function validateOnboardStep() {
  if (onboardStep === 'business') {
    if (!String(S.seller.name || '').trim()) return 'Enter your business name.';
    if (!String(S.seller.addr || '').trim()) return 'Enter your business address.';
    if (!String(S.seller.state || '').trim()) return 'Choose your state.';
    const gstin = String(S.seller.gstin || '').trim();
    if (gstin && !GST_RE.test(gstin.toUpperCase())) return 'The GSTIN does not look right. Check it, or clear the box and add it later.';
    const problem = sellerDetailsProblem(S.seller);
    if (problem) return problem;
  }
  if (onboardStep === 'payment') {
    const ifsc = String(S.bank.ifsc || '').trim();
    if (ifsc && !IFSC_RE.test(ifsc.toUpperCase())) return 'The IFSC code does not look right. It has 11 characters, for example SBIN0001234.';
    const problem = bankDetailsProblem(S.bank);
    if (problem) return problem;
  }
  return '';
}

async function finishOnboarding() {
  try {
    await syncSetupProfiles();
  } catch (error) {
    console.error('Could not save the setup.', error);
    renderOnboarding(error.message || 'Could not save your setup. Check that the database folder is connected.');
    return;
  }
  save();
  onboardModal().hide();
  showGeneratePage();
  render();
  showToast('Your business is set up. Create your first invoice below.', { type: 'success' });
}

document.addEventListener('click', async e => {
  const modal = e.target.closest('#onboardModal');
  if (modal) {
    const go = e.target.closest('[data-ob-go]');
    if (go) { onboardStep = go.dataset.obGo; renderOnboarding(); return; }
    const choice = e.target.closest('[data-ob-choose]');
    if (choice) {
      if (choice.dataset.obChoose === 'sample') onboardStep = 'sample';
      else if (!backupDatabaseConnected()) { onboardFolderStep = true; onboardStep = 'folder'; }   // no data folder yet: make one first
      else onboardStep = 'business';
      renderOnboarding();
      return;
    }
    const connectSample = e.target.closest('[data-ob-connect-sample]');
    if (connectSample) {
      let dir;
      try { dir = await window.showDirectoryPicker({ id: 'invoicegen-sample', mode: 'readwrite', startIn: 'downloads' }); }
      catch (error) { if (error?.name !== 'AbortError') renderOnboarding(error.message || 'The folder could not be opened.'); return; }
      try {
        // Windows "Extract All" can put the files one folder deeper: look inside too.
        let folder = await isSampleFolder(dir) ? dir : null;
        if (!folder) {
          for await (const entry of dir.values()) {
            if (entry.kind === 'directory' && await isSampleFolder(entry)) { folder = entry; break; }
          }
        }
        if (!folder) { renderOnboarding(`That is not the sample folder. Choose the unzipped “${SAMPLE_ZIP_FOLDER}” folder: it holds README.txt and the CSV files.`); return; }
        connectSample.disabled = true;
        connectSample.textContent = 'Connecting…';
        const ok = await connectAllCsvs(folder, { requestPermission: true, showPicker: false, showErrors: false, rememberDirectory: true, fromWelcome: true });
        if (ok !== true) { renderOnboarding(csvConnectionNotice || 'The sample folder could not be connected. Unzip it again and try once more.'); return; }
        firstVisit = false;
        onboardModal().hide();
        showToast('Sample data connected. Everything here is made up, so try any feature. When you are done, press Disconnect sample data on the yellow bar.', { type: 'success', duration: 9000 });
      } catch (error) {
        console.error('Could not connect the sample folder.', error);
        renderOnboarding(error.message || 'The sample folder could not be connected.');
      }
      return;
    }
    const pick = e.target.closest('[data-ob-pick-location]');
    if (pick) {
      const label = pick.innerHTML;
      pick.disabled = true;
      pick.textContent = 'Setting up…';
      try {
        const result = await createDataFolder(DATA_FOLDER_NAME);
        const where = result.folder === undefined ? '' : `${result.place === result.folder.name ? result.folder.name : `${result.place}\\${result.folder.name}`}`;
        onboardFolderNote = result.existing ? `Found your existing data in “${where}”.` : `Data folder ready: ${where}`;
        if (result.existing && String(S.seller.name || '').trim()) {   // a returning user: nothing to set up
          onboardModal().hide();
          showToast(onboardFolderNote, { type: 'success' });
          return;
        }
        onboardStep = 'business';
        renderOnboarding();
      } catch (error) {
        if (error?.name === 'AbortError') { pick.disabled = false; pick.innerHTML = label; return; }   // the folder window was closed: stay here
        console.error('Could not create the data folder.', error);
        renderOnboarding(error.message || 'The data folder could not be created. Try another location.');
      }
      return;
    }
    if (e.target.closest('[data-ob-existing]')) {   // a returning user: choose the folder that already holds the data
      const ok = await connectAllCsvs(null, { showErrors: false });
      if (ok === true) {
        firstVisit = false;
        onboardModal().hide();
      }
      else if (ok === false) renderOnboarding(csvConnectionNotice || 'That folder could not be opened. Choose the folder that holds your InvoiceGen data.');
      return;
    }
    if (e.target.closest('[data-ob-next]') || e.target.closest('[data-ob-skip]')) {
      const skipping = Boolean(e.target.closest('[data-ob-skip]'));
      const problem = skipping ? '' : validateOnboardStep();
      if (problem) { renderOnboarding(problem); return; }
      onboardStep = onboardStep === 'business' ? 'payment' : 'done';
      renderOnboarding();
      return;
    }
    if (e.target.closest('[data-ob-finish]')) { finishOnboarding(); return; }
    if (e.target.closest('[data-ob-logo-remove]')) { S.seller.logo = ''; save(); render(); renderOnboarding(); }
    return;
  }
  if (e.target.closest('#btnFirstRunSetup')) { openOnboarding(String(S.seller.name || '').trim() ? 'business' : 'start'); return; }
  if (e.target.closest('#btnFirstRunSample')) { openOnboarding('sample'); return; }
  if (e.target.closest('#btnMissingBusiness')) { openOnboarding('business'); return; }
  if (e.target.closest('#btnSampleDisconnect')) disconnectSampleData();
});

document.addEventListener('input', e => {
  const t = e.target;
  if (!t.closest?.('#onboardModal')) return;
  if (t.dataset.obTerms !== undefined) { S.terms.list = t.value.split(/\r?\n/).map(line => line.trim()).filter(Boolean); save(); return; }
  if (!t.dataset.ob) return;
  const [a, k] = t.dataset.ob.split('.');
  S[a][k] = t.value;
  if (t.dataset.obGstin !== undefined) {
    const hint = t.closest('.onboard-field').querySelector('[data-ob-gstin-hint]');
    if (hint) hint.innerHTML = gstinHintHTML(t.value);
  }
  const error = $('#onboardError');
  if (error) error.textContent = '';
  save();
});

document.addEventListener('change', e => {
  const t = e.target;
  if (!t.closest?.('#onboardModal')) return;
  if (t.dataset.ob === 'seller.state') { S.seller.state = t.value; save(); const error = $('#onboardError'); if (error) error.textContent = ''; return; }
  if (t.dataset.obLogo !== undefined && t.files[0]) {
    readFileDataUrl(t.files[0]).then(dataUrl => { S.seller.logo = dataUrl; save(); render(); renderOnboarding(); })
      .catch(error => { t.value = ''; renderOnboarding(error.message || 'Could not use that image.'); });
  }
});

$('#onboardModal').addEventListener('hide.bs.modal', () => { if (!backupDatabaseConnected()) welcomeDismissed = true; });

$('#onboardModal').addEventListener('hidden.bs.modal', async () => {
  // Closing half-way keeps what was typed. If the business details are complete, save them to the database too.
  if (String(S.seller.name || '').trim() && String(S.seller.addr || '').trim() && String(S.seller.state || '').trim() && profileCsvHandles.seller) {
    try { await syncSetupProfiles(); } catch (error) { console.warn('Could not save the setup details.', error); }
  }
  render();
});

document.addEventListener('change', e => {
  const input = e.target.closest?.('.upload-field .upload-input');
  const name = input?.closest('.upload-field').querySelector('[data-upload-name]');
  if (name && input.files?.[0]) { name.textContent = `✓ ${input.files[0].name}`; name.classList.add('is-set'); }
});
document.addEventListener('change', e => {   // a chosen picture shows in the preview at once
  const input = e.target.closest?.('.picture-field .upload-input');
  const preview = input?.closest('.picture-field').querySelector('[data-picture-preview]');
  if (!preview || !input.files?.[0] || !/^image\//.test(input.files[0].type)) return;
  const url = URL.createObjectURL(input.files[0]);
  preview.classList.remove('is-empty');
  preview.innerHTML = `<img src="${url}" alt="">`;
  const removeFlag = input.closest('.picture-field').querySelector('input[type=hidden][name$="__remove"]');
  if (removeFlag) removeFlag.value = '';
});
document.addEventListener('click', e => {   // Remove in the Edit drawer: cleared when the drawer is saved
  const button = e.target.closest?.('[data-picture-remove]');
  if (!button) return;
  const field = button.closest('.picture-field');
  field.querySelector(`input[name="${button.dataset.pictureRemove}__remove"]`).value = '1';
  field.querySelector('.upload-input').value = '';
  const preview = field.querySelector('[data-picture-preview]');
  preview.classList.add('is-empty');
  preview.innerHTML = '<span>Removed</span>';
  const hint = field.querySelector('[data-upload-name]');
  hint.textContent = 'Removed when you save';
  hint.classList.remove('is-set');
});
document.addEventListener('change', e => {   // "Was it above ₹5 crore in an earlier year since 2017-18?"
  if (!e.target?.matches?.('[data-turnover-ever]')) return;
  setEverBig(e.target.checked);
  document.querySelectorAll('#turnoverBox').forEach(box => { box.outerHTML = turnoverQuestionHTML(); });
  if (e.target.checked) showToast(EINVOICE_WARNING, { type: 'info', duration: 12000 });
});
document.addEventListener('change', e => {   // "Is your yearly turnover above ₹5 crore?"
  const choice = e.target?.closest?.('[data-turnover-big]');
  if (!choice) return;
  const yes = choice.value === 'yes';
  setBigTurnover(yes);
  document.querySelectorAll('#turnoverBox').forEach(box => { box.outerHTML = turnoverQuestionHTML(); });   // shows or hides the e-invoicing warning
  if (yes) showToast(EINVOICE_WARNING, { type: 'info', duration: 12000 });
});
document.addEventListener('input', e => {   // HSN/SAC hint: updates while typing
  const input = e.target;
  if (input?.name !== 'hsn') return;
  const hint = input.parentElement?.querySelector('[data-hsn-hint]');
  if (hint) hint.outerHTML = hsnHintHTML(input.value);
});
document.addEventListener('dragover', e => { const drop = e.target.closest?.('.upload-drop'); if (drop) drop.classList.add('is-over'); });
document.addEventListener('dragleave', e => { const drop = e.target.closest?.('.upload-drop'); if (drop) drop.classList.remove('is-over'); });
document.addEventListener('drop', e => { const drop = e.target.closest?.('.upload-drop'); if (drop) drop.classList.remove('is-over'); });

/* ---------- "Add …" drawers (sellers, bank, terms, customers): open from the button above the list ---------- */
let addDrawerTrigger = null;
function openAddDrawer(id) {
  const drawer = document.getElementById(id), backdrop = document.getElementById(`${id}Backdrop`);
  if (!drawer) return;
  addDrawerTrigger = document.activeElement;
  drawer.inert = false;
  drawer.setAttribute('aria-hidden', 'false');
  drawer.classList.add('is-open');
  if (backdrop) { backdrop.hidden = false; requestAnimationFrame(() => backdrop.classList.add('is-open')); }
  setTimeout(() => drawer.querySelector('input:not([type=file]):not([type=hidden]), textarea, select')?.focus(), 260);   // after it has slid in
}
function closeAddDrawer() {
  const drawer = document.querySelector('.add-drawer.is-open');
  if (!drawer) return;
  drawer.classList.remove('is-open');
  drawer.inert = true;
  drawer.setAttribute('aria-hidden', 'true');
  const backdrop = document.getElementById(`${drawer.id}Backdrop`);
  if (backdrop) { backdrop.classList.remove('is-open'); backdrop.hidden = true; }
  if (addDrawerTrigger?.isConnected) addDrawerTrigger.focus();
  addDrawerTrigger = null;
}
document.addEventListener('click', e => {
  const opener = e.target.closest('[data-add-drawer-open]');
  if (opener) openAddDrawer(opener.dataset.addDrawerOpen);
  else if (e.target.closest('[data-add-drawer-close]')) closeAddDrawer();
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeAddDrawer(); });

/* ---------- events ---------- */
document.addEventListener('click', async e => {
  const t = e.target;
  if (t.closest('#btnToggleCsvImport')) {
    const button = t.closest('#btnToggleCsvImport');
    const importSection = $('#dashboardCsvImport');
    importSection.hidden = !importSection.hidden;
    const expanded = !importSection.hidden;
    if (!button.querySelector('.csv-import-text')) button.textContent = expanded ? 'Hide CSV import' : 'Show CSV import';   // the small button on pages without a drawer
    button.setAttribute('aria-expanded', String(expanded));
    if (expanded) requestAnimationFrame(() => importSection.scrollIntoView({ behavior: 'smooth', block: 'nearest' }));
    return;
  }
  const surface = invoiceSurface();
  const invoiceAction = t.closest('[data-invoice-action]');
  if (invoiceAction) {
    if (invoiceAction.dataset.invoiceAction === 'save-print') {
      if (await saveCurrentInvoiceToArchive('saved')) {
        archiveTab = isQuotation() ? 'quotation' : 'saved';
        printCurrentInvoice({ startNewAfter: true });   // saved first, then printed; a fresh invoice follows
      }
    } else if (invoiceAction.dataset.invoiceAction === 'save-draft') {
      if (await saveCurrentInvoiceToArchive('draft')) {
        archiveTab = isQuotation() ? 'quotation' : 'draft';
        archiveSearch = '';
        directoryPagination.invoice.page = 1;
        startNewInvoice();
      }
    }
    return;
  }
  const quantityToggle = t.closest('[data-quantity-toggle]');
  if (quantityToggle) {
    const row = +quantityToggle.dataset.quantityToggle;
    openCustomQuantityRow = -1;
    openQuantityMenuRow = openQuantityMenuRow === row ? -1 : row;
    render();
    return;
  }
  if (!t.closest('.quantity-unit-picker')) {
    surface.querySelectorAll('.quantity-unit-menu.show').forEach(menu => menu.classList.remove('show'));
    surface.querySelectorAll('.quantity-unit-picker.open').forEach(picker => picker.classList.remove('open'));
    surface.querySelectorAll('.quantity-unit-toggle[aria-expanded="true"]').forEach(toggle => toggle.setAttribute('aria-expanded', 'false'));
    openQuantityMenuRow = -1;
    openCustomQuantityRow = -1;
  }
  const pageButton = t.closest('[data-directory-page]');
  if (pageButton && !pageButton.disabled) {
    const [kind, page] = pageButton.dataset.directoryPage.split(':');
    directoryPagination[kind].page = Number(page);
    openEditor(kind === 'customer' ? 'customerDirectory' : kind === 'item' ? 'itemDirectory' : kind === 'invoice' ? 'invoiceArchive' : kind);
    return;
  }
  if (t.closest('[data-csv-help-connect]')) {
    const kind = t.closest('[data-csv-help-connect]').dataset.csvHelpConnect;
    if (kind === 'all') {
      await connectAllCsvs();
      return;
    }
    const connection = kind === 'customers' ? connectCustomerCsv()
      : kind === 'items' ? connectItemCsv()
        : connectProfileCsv(kind);
    bootstrap.Modal.getOrCreateInstance($('#csvHelpModal')).hide();
    await connection;
    return;
  }
  if (t.closest('#btnConnectAllCsv')) {
    showCsvHelp('all');
    return;
  }
  if (t.closest('#btnConfirmAction')) {
    const action = pendingActionConfirmation;
    pendingActionConfirmation = null;
    bootstrap.Modal.getOrCreateInstance('#actionConfirmModal').hide();
    if (action) await action();
    return;
  }
  if (t.closest('#btnOverrideToCreditNote')) {
    const index = overrideExistingIndex;
    resolveInvoiceOverride(false);
    bootstrap.Modal.getOrCreateInstance($('#invoiceOverrideModal')).hide();
    if (index >= 0) setTimeout(() => openCreditNoteDrawer(index), 300);
    return;
  }
  if (t.closest('#btnConfirmInvoiceOverride')) {
    resolveInvoiceOverride(true);
    bootstrap.Modal.getOrCreateInstance($('#invoiceOverrideModal')).hide();
    return;
  }
  if (t.closest('[data-customer-drawer-close]') || t.id === 'customerDrawerBackdrop') {
    closeCustomerDrawer();
    return;
  }
  if (t.closest('[data-invoice-preview-close]') || t.id === 'invoicePreviewBackdrop') {
    leaveArchivePreview();
    openEditor('invoiceArchive');
    return;
  }
  if (t.closest('[data-directory-drawer-close]') || t.id === 'directoryDrawerBackdrop') {
    closeDirectoryDrawer();
    return;
  }
  if (t.closest('#btnSetup')) openOnboarding('business');
  if (t.closest('[data-page="generate"]')) {
    showGeneratePage();
    return;
  }
  if (t.closest('[data-page="invoiceArchive"]')) {
    openEditor('invoiceArchive');
    return;
  }
  const itemDetailButton = t.closest('[data-item-detail]');
  if (itemDetailButton) {
    openItemDetail(+itemDetailButton.dataset.itemDetail);
    return;
  }
  if (t.closest('[data-item-detail-close]') || t.id === 'itemDetailBackdrop') {
    closeItemDetail();
    return;
  }
  if (t.closest('[data-item-detail-edit]')) {
    const index = itemDetailIndex;
    closeItemDetail();
    if (index >= 0) openDirectoryDrawer('item', index);
    return;
  }
  const customerDetailButton = t.closest('[data-customer-detail]');
  if (customerDetailButton) {
    openCustomerDetail(+customerDetailButton.dataset.customerDetail);
    return;
  }
  if (t.closest('[data-customer-detail-close]') || t.id === 'customerDetailBackdrop') {
    closeCustomerDetail();
    return;
  }
  if (t.closest('[data-customer-detail-edit]')) {
    const index = customerDetailIndex;
    closeCustomerDetail();
    if (index >= 0) openDirectoryDrawer('customer', index);
    return;
  }
  if (t.closest('[data-customer-detail-new]')) {
    if (customerDetailIndex >= 0) startInvoiceForCustomer(customerDetailIndex);
    return;
  }
  const customerInvoiceView = t.closest('[data-customer-invoice-view]');
  if (customerInvoiceView) {
    closeCustomerDetail();
    viewArchivedInvoice(+customerInvoiceView.dataset.customerInvoiceView);
    return;
  }
  const copyButton = t.closest('[data-copy-text]');
  if (copyButton) {
    navigator.clipboard?.writeText(copyButton.dataset.copyText).then(() => {
      copyButton.classList.add('is-copied');
      copyButton.title = 'Copied!';
      setTimeout(() => { copyButton.classList.remove('is-copied'); copyButton.title = 'Copy'; }, 1400);
    }).catch(error => console.warn('Could not copy to the clipboard.', error));
    return;
  }
  const waSendButton = t.closest('[data-wa-send]');
  if (waSendButton) {
    sendCustomerWhatsapp(+waSendButton.dataset.waSend, waSendButton);
    return;
  }
  const customerBulkButton = t.closest('[data-customer-bulk]');
  if (customerBulkButton) {
    const action = customerBulkButton.dataset.customerBulk;
    if (action === 'clear') {
      selectedCustomers.clear();
      refreshCustomerDirectory();
    } else if (action === 'whatsapp') {
      openCustomerWhatsapp();
    } else if (action === 'export') {
      exportSelectedCustomers();
    } else if (action === 'delete') {
      const count = selectedCustomers.size;
      confirmDestructiveAction({
        title: `Delete ${count} selected customer${count === 1 ? '' : 's'}?`,
        message: `${count === 1 ? 'This customer' : 'These customers'} will be deleted from the saved customers.csv file. Saved invoices are not affected.`,
        confirmLabel: 'Delete',
        action: () => bulkUpdateCustomers('delete')
      });
    } else {
      bulkUpdateCustomers(action);
    }
    return;
  }
  const bulkButton = t.closest('[data-item-bulk]');
  if (bulkButton) {
    const action = bulkButton.dataset.itemBulk;
    if (action === 'clear') {
      selectedItems.clear();
      refreshItemDirectory();
    } else if (action === 'gst') {
      bulkUpdateItems('gst', $('#bulkGstSelect').value);
    } else if (action === 'unit') {
      bulkUpdateItems('unit', $('#bulkUnitSelect').value);
    } else if (action === 'price' || action === 'stock') {
      openBulkModal(action);
    } else if (action === 'export') {
      exportSelectedItems();
    } else if (action === 'undo') {
      undoBulkItemChange();
    } else if (action === 'delete') {
      const count = selectedItems.size;
      confirmDestructiveAction({
        title: `Delete ${count} selected item${count === 1 ? '' : 's'}?`,
        message: `${count === 1 ? 'This item' : 'These items'} will be deleted from the saved items.csv file.`,
        confirmLabel: 'Delete',
        action: () => bulkUpdateItems('delete')
      });
    } else {
      bulkUpdateItems(action);
    }
    return;
  }
  const sortButton = t.closest('[data-table-sort]');
  if (sortButton) {
    const [kind, key] = sortButton.dataset.tableSort.split(':');
    const sort = tableSort[kind];
    // Click cycles: ascending → descending → unsorted.
    if (sort.key !== key) { sort.key = key; sort.dir = 'asc'; }
    else if (sort.dir === 'asc') sort.dir = 'desc';
    else sort.key = null;
    directoryPagination[kind].page = 1;
    if (kind === 'item') refreshItemDirectory();
    else if (kind === 'customer') refreshCustomerDirectory();
    else if (kind === 'invoice') refreshInvoiceArchive();
    else openEditor(kind);
    return;
  }
  const itemFilterCard = t.closest('[data-item-filter]');
  if (itemFilterCard) {
    itemFilter = itemFilterCard.dataset.itemFilter;
    directoryPagination.item.page = 1;
    refreshItemDirectory();
    return;
  }
  const customerFilterCard = t.closest('[data-customer-filter]');
  if (customerFilterCard) {
    customerFilter = customerFilterCard.dataset.customerFilter;
    directoryPagination.customer.page = 1;
    refreshCustomerDirectory();
    return;
  }
  const archiveTabButton = t.closest('[data-archive-tab]');
  if (archiveTabButton) {
    archiveTab = ['eway', 'draft', 'quotation', 'creditnote', 'debitnote'].includes(archiveTabButton.dataset.archiveTab) ? archiveTabButton.dataset.archiveTab : 'saved';
    directoryPagination.invoice.page = 1;
    openEditor('invoiceArchive');
    return;
  }
  if (t.closest('[data-invoice-share]')) {
    const record = archivedInvoices[Number(t.closest('[data-invoice-share]').dataset.invoiceShare)];
    if (record && record.status !== 'draft') openShareInvoiceModal(record);
    return;
  }
  if (t.closest('#btnShareCopyImage')) {
    copyShareImage();
    return;
  }
  if (t.closest('[data-invoice-view]')) {
    viewArchivedInvoice(Number(t.closest('[data-invoice-view]').dataset.invoiceView));
    return;
  }
  if (t.closest('[data-invoice-restore]')) {
    restoreCancelledInvoice(Number(t.closest('[data-invoice-restore]').dataset.invoiceRestore));
    return;
  }
  if (t.closest('[data-invoice-cancel]')) {
    openCancelInvoice(Number(t.closest('[data-invoice-cancel]').dataset.invoiceCancel));
    return;
  }
  if (t.closest('[data-invoice-delete]')) {
    const index = Number(t.closest('[data-invoice-delete]').dataset.invoiceDelete);
    const invoice = archivedInvoices[index];
    if (!invoice) return;
    const testOnly = t.closest('[data-invoice-delete]').dataset.test === '1';
    if (!canDeleteRecord(invoice) && !(SHOW_TEST_TOOLS && testOnly)) { showToast('A numbered invoice cannot be deleted, so the number series has no gaps. Cancel it instead.', { type: 'error' }); return; }
    const notes = invoice.status === 'saved' ? [...creditNotesFor(invoice.invoiceNo), ...debitNotesFor(invoice.invoiceNo)] : [];
    if (notes.length) {
      showToast(`Invoice ${invoice.invoiceNo} has credit note${notes.length === 1 ? '' : 's'} ${notes.map(n => n.invoiceNo).join(', ')}. Delete ${notes.length === 1 ? 'it' : 'them'} first (Credit Notes tab).`, { type: 'error', duration: 8000 });
      return;
    }
    confirmDestructiveAction({
      title: invoice.status === 'creditnote' ? 'Delete this credit note?' : invoice.status === 'debitnote' ? 'Delete this debit note?' : 'Delete this invoice?',
      message: `${invoiceLabel(invoice)}${invoice.customerName ? ` for ${invoice.customerName}` : ''} will be deleted from invoices.csv.`,
      confirmLabel: invoice.status === 'creditnote' ? 'Delete Credit Note' : invoice.status === 'debitnote' ? 'Delete Debit Note' : 'Delete Invoice',
      action: () => deleteArchivedInvoice(index, testOnly)
    });
    return;
  }
  if (t.closest('#btnBackToInvoices')) {
    leaveArchivePreview();
    openEditor('invoiceArchive');
    return;
  }
  if (t.closest('#btnEditArchivedInvoice')) {
    setArchivePreviewEditing(true);
    return;
  }
  if (t.closest('#btnEditQuotation')) {
    openQuotationInEditor(archivePreviewInvoice, 'edit');
    return;
  }
  if (t.closest('#btnConvertQuotation')) {
    openQuotationInEditor(archivePreviewInvoice, 'convert');
    return;
  }
  if (t.closest('#btnCancelArchivedEdit')) {
    setArchivePreviewEditing(false);
    return;
  }
  if (t.closest('#btnSaveDraftArchivedInvoice')) {
    await saveArchivePreviewEditsAndPrint('draft');
    return;
  }
  if (t.closest('#btnSavePrintArchivedInvoice') || t.closest('#btnSavePrintDraftInvoice')) {
    await saveArchivePreviewEditsAndPrint('saved');
    return;
  }
  if (t.closest('#btnPrintArchivedInvoice')) {
    printCurrentInvoice();
    return;
  }
  if (t.closest('[data-setup-back]')) {
    setupStep = Math.max(0, setupStep - 1);
    renderSetupStep();
  }
  if (t.closest('[data-setup-next]')) {
    if (validateSetupStep()) {
      setupStep = Math.min(SETUP_STEPS.length - 1, setupStep + 1);
      renderSetupStep();
    }
  }
  if (t.closest('[data-setup-finish]')) {
    if (!validateSetupStep()) return;
    const missingSeller = ['name', 'addr', 'state'].some(key => !String(S.seller[key] ?? '').trim());
    if (missingSeller) {
      showSetupStepError('Complete your business name, address, and seller state before finishing.', 0);
      return;
    }
    try {
      await syncSetupProfiles();
    } catch (error) {
      console.error('Could not save setup profiles.', error);
      $('#edBody .setup-wizard-error').textContent = error.message;
      return;
    }
    if (!save()) {
      $('#edBody .setup-wizard-error').textContent = 'Your setup could not be saved. Check browser storage and try again.';
      return;
    }
    setupWizard = false;
    showGeneratePage();
    render();
  }
  if (t.closest('[data-setup-later]')) {
    try {
      await syncSetupProfiles();
    } catch (error) {
      console.error('Could not save setup profiles.', error);
      $('#edBody .setup-wizard-error').textContent = error.message;
      return;
    }
    setupWizard = false;
    showGeneratePage();
  }
  if (t.closest('[data-term-add]')) {
    S.terms.list.push('');
    save();
    render();
    if (setupWizard) renderSetupStep();
    else openEditor('terms');
  }
  if (t.closest('[data-term-remove]')) {
    const index = +t.closest('[data-term-remove]').dataset.termRemove;
    const term = S.terms.list[index];
    confirmDestructiveAction({
      title: 'Delete this term?',
      message: term ? `"${term}" will be deleted from your terms and conditions.` : 'This term will be deleted from your terms and conditions.',
      action: () => {
        S.terms.list.splice(index, 1);
        save();
        render();
        if (setupWizard) renderSetupStep();
        else openEditor('terms');
      }
    });
    return;
  }
  if (t.closest('[data-profile-template]')) {
    const kind = t.closest('[data-profile-template]').dataset.profileTemplate;
    try {
      downloadProfileTemplate(kind);
    } catch (error) {
      console.error('Could not download the profile CSV template.', error);
      const status = profileStatus(kind);
      status.className = 'customer-import-status error';
      status.textContent = 'Could not download the CSV template.';
    }
    return;
  }
  if (t.closest('[data-profile-edit]')) {
    const [kind, index] = t.closest('[data-profile-edit]').dataset.profileEdit.split(':');
    openProfileDrawer(kind, Number(index));
    return;
  }
  if (t.closest('[data-profile-delete]')) {
    const [kind, index] = t.closest('[data-profile-delete]').dataset.profileDelete.split(':');
    const profileIndex = Number(index);
    const profile = profileList(kind)[profileIndex];
    if (!profile) return;
    confirmDestructiveAction({
      title: `Delete this ${kind === 'terms' ? 'terms set' : `${kind} profile`}?`,
      message: `${profileTitle(kind, profile)} will be deleted from the saved ${kind === 'terms' ? 'terms sets' : `${kind} profiles`} CSV. Current invoice details will not change.`,
      action: () => deleteProfile(kind, profileIndex)
    });
    return;
  }
  if (t.closest('[data-profile-activate]')) {
    const [kind, index] = t.closest('[data-profile-activate]').dataset.profileActivate.split(':');
    activateProfile(kind, Number(index));
    return;
  }
  if (t.closest('[data-customer-edit]')) {
    openDirectoryDrawer('customer', +t.closest('[data-customer-edit]').dataset.customerEdit);
    return;
  }
  if (t.closest('[data-customer-remove]')) {
    const index = +t.closest('[data-customer-remove]').dataset.customerRemove;
    const customer = importedCustomers[index];
    if (!customer) return;
    confirmDestructiveAction({
      title: 'Delete this customer?',
      message: `${customer.name} will be deleted from the saved customers.csv file.`,
      action: () => removeCustomer(index)
    });
    return;
  }
  if (t.closest('[data-item-template]')) {
    try {
      downloadItemCsvTemplate();
    } catch (error) {
      console.error('Could not download the item CSV template.', error);
      const status = $('#itemImportStatus');
      status.className = 'customer-import-status error';
      status.textContent = 'Could not download the item CSV template.';
    }
    return;
  }
  if (t.closest('[data-item-edit]')) {
    openDirectoryDrawer('item', +t.closest('[data-item-edit]').dataset.itemEdit);
    return;
  }
  if (t.closest('[data-item-remove]')) {
    const index = +t.closest('[data-item-remove]').dataset.itemRemove;
    const item = catalogItems[index];
    if (!item) return;
    confirmDestructiveAction({
      title: 'Delete this item?',
      message: `${item.name} will be deleted from the saved items.csv file.`,
      action: () => removeCatalogItem(index)
    });
    return;
  }
  if (t.closest('[data-customer-template]')) {
    try {
      downloadCustomerCsv(null, 'customers-template.csv');
    } catch (error) {
      console.error('Could not download the customer CSV template.', error);
      const status = $('#customerImportStatus');
      status.className = 'customer-import-status error';
      status.textContent = 'Could not download the CSV template.';
    }
  }
  const editTrigger = t.closest('[data-edit]');
  if (editTrigger?.dataset.edit === 'customer') {
    openCustomerDrawer('edit');
    return;
  }
  if (editTrigger) openEditor(editTrigger.dataset.edit);
  if (t.dataset.add) { S.items.push({ name: '', hsn: '', rate: 0, qty: 0, unit: S.items[0]?.unit || 'Nos', unitExplicit: false, gst: 18, disc: 0 }); save(); render(); openEditor('items'); }
  if (t.dataset.del) {
    const index = +t.dataset.del;
    const itemName = S.items[index]?.name.trim();
    confirmDestructiveAction({
      title: 'Delete this invoice item?',
      message: itemName ? `${itemName} and its quantity, rate, and tax will be deleted from this invoice.` : 'This item row will be deleted from this invoice.',
      action: () => {
        S.items.splice(index, 1);
        save();
        render();
        openEditor('items');
      }
    });
    return;
  }
  if (t.dataset.clear) {
    const [a, k] = t.dataset.clear.split('.');
    const label = k === 'logo' ? 'business logo' : 'signature image';
    confirmDestructiveAction({
      title: `Remove the ${label}?`,
      message: `The ${label} will be removed from your invoice details.`,
      action: () => {
        S[a][k] = null;
        save();
        render();
        if (setupWizard) renderSetupStep();
        else openEditor(edSec);
      }
    });
    return;
  }

  // Customer dropdown: select a saved customer
  if (t.closest('[data-custidx]')) {
    const idx = +t.closest('[data-custidx]').dataset.custidx;
    const dc = customerOptions()[idx];
    if (!dc) return;
    S.customer = structuredClone(dc);
    S.customer.priceList = normalizePriceList(dc.priceList);
    syncPlaceOfSupply();
    repriceInvoiceRows();   // the customer's price list decides the rates of rows already picked
    save(); render();
  }
  // Customer dropdown: add custom (clear fields first)
  if (t.closest('[data-custedit]')) {
    openCustomerDrawer('add');
    return;
  }
  if (t.closest('[data-custclear]')) {
    const customerName = S.customer.name.trim();
    confirmDestructiveAction({
      title: 'Clear the selected customer?',
      message: customerName
        ? `${customerName} and its details will be cleared from this invoice. Your saved customer records will not be affected.`
        : 'The customer details will be cleared from this invoice. Your saved customer records will not be affected.',
      confirmLabel: 'Clear Customer',
      action: () => {
        S.customer = structuredClone(EMPTY_STATE.customer);
        syncPlaceOfSupply();
        save();
        render();
      }
    });
    return;
  }

  const customQuantityTrigger = t.closest('[data-custom-quantity]');
  if (customQuantityTrigger) {
    const row = +customQuantityTrigger.dataset.customQuantity;
    openQuantityMenuRow = row;
    openCustomQuantityRow = row;
    render();
    invoiceSurface().querySelector(`[data-custom-quantity-input="${row}"]`)?.focus();
    return;
  }

  const quantityOption = t.closest('[data-quantity]');
  const unitOption = t.closest('[data-unit][data-row]');
  if (quantityOption || unitOption) {
    const option = quantityOption || unitOption;
    const row = +option.dataset.row;
    if (!S.items[row]) return;
    if (quantityOption) {
      S.items[row].qty = +quantityOption.dataset.quantity;
      openCustomQuantityRow = -1;
    } else {
      S.items[row].unit = option.dataset.unit;
      S.items[row].unitExplicit = true;
      S.items.forEach(item => {
        if (!item.unitExplicit) item.unit = option.dataset.unit;
      });
    }
    openQuantityMenuRow = shouldCloseQuantityMenu(row) ? -1 : row;
    save();
    render();
    return;
  }

  // Item dropdown: select an item
  if (t.closest('[data-itemidx]')) {
    const el = t.closest('[data-itemidx]');
    const j = +el.dataset.itemidx;
    const row = +el.dataset.itemrow;
    const di = itemOptions()[j];
    if (!di) return;
    S.items[row].name = di.name;
    S.items[row].hsn = di.hsn;
    S.items[row].rate = itemRateFor(di, S.customer?.priceList);
    S.items[row].unit = normalizeItemUnit(di.unit);
    S.items[row].unitExplicit = true;
    S.items[row].gst = itemTaxFor(di);
    if (!(+S.items[row].qty > 0)) S.items[row].qty = 1;   // every item starts with a quantity of 1
    save(); render();
  }
  // Item dropdown: custom item
  if (t.closest('[data-itemcustom]')) {
    const row = +t.closest('[data-itemcustom]').dataset.itemcustom;
    S.items[row] = { name: '', hsn: '', rate: 0, qty: S.items[row]?.qty || 1, unit: S.items[row]?.unit || S.items[0]?.unit || 'Nos', unitExplicit: S.items[row]?.unitExplicit || false, gst: invoiceTaxMode() === 'gst' ? (S.items[row]?.gst || 18) : 0, disc: 0, custom: true };
    save(); render();
    const nameBox = document.querySelector(`[data-icustomname="${row}"]`);   // ready to type the name
    if (nameBox) nameBox.focus();
  }

  // Custom row: back to choosing from the list
  if (t.closest('[data-icustomback]')) {
    const row = +t.closest('[data-icustomback]').dataset.icustomback;
    const old = S.items[row] || {};
    S.items[row] = { name: '', hsn: '', rate: 0, qty: old.qty || 1, unit: old.unit || 'Nos', unitExplicit: false, gst: invoiceTaxMode() === 'gst' ? 18 : 0, disc: 0 };
    save(); render();
    return;
  }

  // Inline add row
  if (t.dataset.addrow || t.closest('[data-addrow]')) {
    S.items.push({ name: '', hsn: '', rate: 0, qty: 1, unit: S.items[0]?.unit || 'Nos', unitExplicit: false, gst: 18, disc: 0 });
    save(); render();
    // open the item list in the new row with the cursor in the search box
    const newInput = invoiceSurface().querySelector(`[data-itempick="${S.items.length - 1}"]`);
    if (newInput) { newInput.focus(); newInput.scrollIntoView({ block: 'nearest' }); }
    return;
  }

  // Inline delete row
  if (t.dataset.idel !== undefined || t.closest('[data-idel]')) {
    const el = t.dataset.idel !== undefined ? t : t.closest('[data-idel]');
    const idx = +el.dataset.idel;
    const itemName = S.items[idx]?.name.trim();
    confirmDestructiveAction({
      title: 'Delete this invoice item?',
      message: itemName ? `${itemName} and its quantity, rate, and tax will be deleted from this invoice.` : 'This item row will be deleted from this invoice.',
      action: () => {
        S.items.splice(idx, 1);
        if (S.items.length === 0) S.items.push({ name: '', hsn: '', rate: 0, qty: 0, unit: 'Nos', unitExplicit: false, gst: 18, disc: 0 });
        save();
        render();
      }
    });
  }

  // Close all dropdowns if clicking outside
  if (!t.closest('.cust-picker-wrap')) {
    invoiceSurface().querySelectorAll('.cust-dropdown.open').forEach(d => d.classList.remove('open'));
  }
  if (!t.closest('.item-picker-wrap')) {
    invoiceSurface().querySelectorAll('.item-dropdown.open').forEach(d => d.classList.remove('open'));
  }
});

document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && openQuantityMenuRow >= 0) {
    const surface = invoiceSurface();
    surface.querySelectorAll('.quantity-unit-menu.show').forEach(menu => menu.classList.remove('show'));
    surface.querySelectorAll('.quantity-unit-picker.open').forEach(picker => picker.classList.remove('open'));
    surface.querySelectorAll('.quantity-unit-toggle[aria-expanded="true"]').forEach(toggle => toggle.setAttribute('aria-expanded', 'false'));
    openQuantityMenuRow = -1;
    openCustomQuantityRow = -1;
    return;
  }
  if (e.key === 'Enter' && e.target.dataset.customQuantityInput !== undefined) {
    e.preventDefault();
    const row = +e.target.dataset.customQuantityInput;
    const value = Number(e.target.value);
    const error = invoiceSurface().querySelector(`[data-custom-quantity-error="${row}"]`);
    if (!Number.isFinite(value) || value <= 0) {
      if (error) error.textContent = 'Enter a quantity greater than zero.';
      e.target.focus();
      return;
    }
    S.items[row].qty = value;
    openCustomQuantityRow = -1;
    openQuantityMenuRow = shouldCloseQuantityMenu(row) ? -1 : row;
    save();
    render();
    return;
  }
  if (e.key === 'Escape' && $('#customerDetailDrawer').classList.contains('is-open')) {
    closeCustomerDetail();
    return;
  }
  if (e.key === 'Escape' && $('#itemDetailDrawer').classList.contains('is-open')) {
    closeItemDetail();
    return;
  }
  if (e.key === 'Escape' && $('#directoryDrawer').classList.contains('is-open')) {
    closeDirectoryDrawer();
    return;
  }
  if (e.key === 'Escape' && $('#customerDrawer').classList.contains('is-open')) {
    closeCustomerDrawer();
    return;
  }
  if (e.key === 'Escape' && $('#invoicePreviewDrawer').classList.contains('is-open')) {
    if (archivePreviewEditing) setArchivePreviewEditing(false);
    else {
      leaveArchivePreview();
      openEditor('invoiceArchive');
    }
  }
});

// Open/filter customer dropdown
document.addEventListener('input', e => {
  const surface = invoiceSurface();
  if (e.target.dataset.customQuantityInput !== undefined) {
    const row = +e.target.dataset.customQuantityInput;
    const value = Number(e.target.value);
    const error = surface.querySelector(`[data-custom-quantity-error="${row}"]`);
    if (!Number.isFinite(value) || value <= 0) {
      if (error) error.textContent = e.target.value ? 'Enter a quantity greater than zero.' : '';
      return;
    }
    if (error) error.textContent = '';
    S.items[row].qty = value;
    save();
    if (S.items[row].qty !== value) { e.target.value = S.items[row].qty; if (error) error.textContent = `Only ${S.items[row].qty} in stock.`; }
    const unit = QUANTITY_UNITS.includes(S.items[row].unit) ? S.items[row].unit : 'Nos';
    const toggleLabel = surface.querySelector(`[data-quantity-toggle="${row}"] .quantity-unit-label`);
    const printQuantity = surface.querySelectorAll('.print-only-td')[row];
    if (toggleLabel) toggleLabel.textContent = `${S.items[row].qty} ${unit}`;
    if (printQuantity) printQuantity.textContent = `${S.items[row].qty} ${unit}`;
    return;
  }
  if (e.target.dataset.custpick) {
    const val = e.target.value.toLowerCase();
    const dd = e.target.nextElementSibling;
    dd.classList.add('open');
    dd.querySelectorAll('.cust-option[data-custidx]').forEach(opt => {
      const name = (customerOptions()[+opt.dataset.custidx]?.name || '').toLowerCase();
      opt.style.display = name.includes(val) ? '' : 'none';
    });
  }
  // Open/filter item dropdown
  if (e.target.dataset.itempick !== undefined) {
    const row = +e.target.dataset.itempick;
    S.items[row].name = e.target.value;
    save();
    const val = e.target.value.toLowerCase();
    const dd = e.target.nextElementSibling;
    dd.classList.add('open');
    dd.querySelectorAll('.item-dd-opt[data-itemidx]').forEach(opt => {
      const name = (itemOptions()[+opt.dataset.itemidx]?.name || '').toLowerCase();
      opt.style.display = name.includes(val) ? '' : 'none';
    });
  }
});

document.addEventListener('focusout', e => {
  if (e.target.dataset.customQuantityInput === undefined) return;
  const row = +e.target.dataset.customQuantityInput;
  setTimeout(() => {
    const surface = invoiceSurface();
    const input = surface.querySelector(`[data-custom-quantity-input="${row}"]`);
    if (!input || surface.querySelector('.quantity-unit-menu.show')) return;
    openCustomQuantityRow = -1;
    render();
  }, 0);
});

// Show dropdown on focus
document.addEventListener('focusin', e => {
  if (e.target.dataset.custpick) {
    const dd = e.target.nextElementSibling;
    dd.classList.add('open');
    dd.querySelectorAll('.cust-option[data-custidx]').forEach(opt => {
      const name = (customerOptions()[+opt.dataset.custidx]?.name || '').toLowerCase();
      opt.style.display = name.includes(e.target.value.toLowerCase()) ? '' : 'none';
    });
  }
  if (e.target.dataset.itempick !== undefined) {
    const dd = e.target.nextElementSibling;
    dd.classList.add('open');
    dd.querySelectorAll('.item-dd-opt[data-itemidx]').forEach(opt => {
      const name = (itemOptions()[+opt.dataset.itemidx]?.name || '').toLowerCase();
      opt.style.display = name.includes(e.target.value.toLowerCase()) ? '' : 'none';
    });
  }
});

/* ----- one look for every dropdown -----
   Every <select> in the app opens the same white list as the discount suggestions. The real <select> stays in the page
   (it keeps the value, the keyboard focus and the change events), and only its pop-up is replaced. Phones and tablets keep
   their own native picker. Put data-native-select on a <select> to keep the browser's list for it. */
const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)');
let selectMenu = null;
let selectMenuOwner = null;
let selectMenuIndex = -1;

function closeSelectMenu() {
  if (selectMenu) selectMenu.remove();
  selectMenu = null;
  selectMenuOwner = null;
  selectMenuIndex = -1;
}

const selectUsesMenu = select => Boolean(select) && select.tagName === 'SELECT' && finePointer.matches && !select.disabled
  && !select.multiple && !(select.size > 1) && !select.hasAttribute('data-native-select');

function selectMenuButtons() {
  return selectMenu ? [...selectMenu.querySelectorAll('.disc-menu-item:not(:disabled)')] : [];
}

function highlightSelectMenuItem(index) {
  const buttons = selectMenuButtons();
  if (!buttons.length) return;
  selectMenuIndex = (index + buttons.length) % buttons.length;
  buttons.forEach((button, position) => button.classList.toggle('is-highlight', position === selectMenuIndex));
  buttons[selectMenuIndex].scrollIntoView({ block: 'nearest' });
}

function placeSelectMenu() {
  if (!selectMenu || !selectMenuOwner) return;
  if (!selectMenuOwner.isConnected) { closeSelectMenu(); return; }
  const rect = selectMenuOwner.getBoundingClientRect();
  const height = selectMenu.offsetHeight;
  const roomBelow = window.innerHeight - rect.bottom - 8;
  const above = height > roomBelow && rect.top > roomBelow;
  selectMenu.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - selectMenu.offsetWidth - 8))}px`;
  selectMenu.style.top = `${above ? Math.max(8, rect.top - height - 4) : rect.bottom + 4}px`;
}

function openSelectMenu(select) {
  closeSelectMenu();
  closeDiscountMenu();
  const choices = [...select.options].map((option, index) => ({ option, index }))
    .filter(({ option }) => !option.hidden && !(option.disabled && option.value === ''));   // leave out empty placeholders
  if (!choices.length) return;
  const menu = document.createElement('div');
  menu.className = 'disc-menu select-menu no-print';
  menu.setAttribute('role', 'listbox');
  menu.innerHTML = choices.map(({ option, index }) => `<button type="button" role="option" tabindex="-1" class="disc-menu-item ${option.selected ? 'is-active' : ''}" data-select-index="${index}" ${option.disabled ? 'disabled' : ''}>${esc(option.textContent.trim())}</button>`).join('');
  const rect = select.getBoundingClientRect();
  menu.style.minWidth = `${Math.max(rect.width, 96)}px`;
  menu.style.visibility = 'hidden';
  document.body.appendChild(menu);
  selectMenu = menu;
  selectMenuOwner = select;
  placeSelectMenu();
  menu.style.visibility = '';
  const activeIndex = selectMenuButtons().findIndex(button => button.classList.contains('is-active'));
  highlightSelectMenuItem(activeIndex >= 0 ? activeIndex : 0);
}

function chooseSelectOption(index) {
  const select = selectMenuOwner;
  closeSelectMenu();
  if (!select || !select.isConnected || select.selectedIndex === index) return;
  select.selectedIndex = index;
  select.dispatchEvent(new Event('input', { bubbles: true }));
  select.dispatchEvent(new Event('change', { bubbles: true }));
}

document.addEventListener('mousedown', e => {
  if (e.button !== 0 || e.target.closest?.('.select-menu')) return;
  const select = e.target.closest?.('select');
  if (!selectUsesMenu(select)) { if (selectMenu) closeSelectMenu(); return; }
  e.preventDefault();                       // stops the browser's own list from opening
  select.focus();
  if (selectMenu && selectMenuOwner === select) closeSelectMenu();
  else openSelectMenu(select);
}, true);

document.addEventListener('click', e => {
  const item = e.target.closest?.('.select-menu .disc-menu-item');
  if (item) { chooseSelectOption(Number(item.dataset.selectIndex)); return; }
  if (selectMenu && !e.target.closest?.('.select-menu') && !(selectUsesMenu(e.target.closest?.('select')))) closeSelectMenu();
});

document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && selectMenu) { closeSelectMenu(); return; }
  const select = e.target.closest?.('select');
  if (selectMenu && selectMenuOwner === select) {
    if (e.key === 'ArrowDown') { e.preventDefault(); highlightSelectMenuItem(selectMenuIndex + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); highlightSelectMenuItem(selectMenuIndex - 1); }
    else if (e.key === 'Home') { e.preventDefault(); highlightSelectMenuItem(0); }
    else if (e.key === 'End') { e.preventDefault(); highlightSelectMenuItem(selectMenuButtons().length - 1); }
    else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      const button = selectMenuButtons()[selectMenuIndex];
      if (button) chooseSelectOption(Number(button.dataset.selectIndex)); else closeSelectMenu();
    } else if (e.key === 'Escape' || e.key === 'Tab') closeSelectMenu();
    return;
  }
  if (selectUsesMenu(select) && (e.key === ' ' || e.key === 'Enter' || e.key === 'F4' || (e.altKey && e.key === 'ArrowDown'))) {
    e.preventDefault();
    openSelectMenu(select);
  }
});

document.addEventListener('focusout', e => {
  if (selectMenu && e.target === selectMenuOwner) closeSelectMenu();
});
window.addEventListener('resize', placeSelectMenu);
window.addEventListener('scroll', e => { if (!e.target.closest?.('.select-menu') && selectMenu) placeSelectMenu(); }, true);

/* ----- invoice discount: live while typing, % / ₹ switch, quick chips, clear ----- */
// Suggestions that drop down under the discount box. The box itself stays as it is, so a value can still be typed.
const DISCOUNT_SUGGESTIONS = { percent: [5, 10, 15, 20], amount: [50, 100, 250, 500, 1000] };
let discountMenu = null;
let discountMenuMuted = false;   // true while the code itself puts the cursor back in the box

function closeDiscountMenu() {
  if (discountMenu) discountMenu.remove();
  discountMenu = null;
}

function openDiscountMenu(box) {
  if (discountMenuMuted || !box) return;
  closeDiscountMenu();
  const type = S.discount?.type === 'amount' ? 'amount' : 'percent';
  const current = Number(S.discount?.value);
  const menu = document.createElement('div');
  menu.className = 'disc-menu no-print';
  menu.setAttribute('role', 'listbox');
  menu.innerHTML = DISCOUNT_SUGGESTIONS[type].map(n => `<button type="button" role="option" tabindex="-1" class="disc-menu-item ${current === n ? 'is-active' : ''}" data-disc-option="${n}">${type === 'percent' ? `${n}%` : `₹${n.toLocaleString('en-IN')}`}</button>`).join('');
  const rect = box.getBoundingClientRect();
  menu.style.left = `${rect.left}px`;
  menu.style.top = `${rect.bottom + 4}px`;
  menu.style.minWidth = `${Math.max(rect.width, 96)}px`;
  document.body.appendChild(menu);
  discountMenu = menu;
}

function setDiscount(changes) {
  S.discount = { type: 'percent', value: '', ...(S.discount || {}), ...changes };
  save();
  render();
}

document.addEventListener('input', e => {
  const box = e.target.closest?.('[data-disc="value"]');
  if (!box) return;
  const caret = box.selectionStart ?? box.value.length;
  let text = box.value.replace(/[^0-9.]/g, '');
  const firstDot = text.indexOf('.');
  if (firstDot >= 0) text = text.slice(0, firstDot + 1) + text.slice(firstDot + 1).replace(/\./g, '');
  S.discount = { type: 'percent', value: '', ...(S.discount || {}), value: text };
  closeDiscountMenu();
  save();
  render();
  const fresh = document.querySelector('[data-disc="value"]');   // the sheet was rebuilt, so put the cursor back
  if (fresh) {
    discountMenuMuted = true;
    fresh.focus();
    discountMenuMuted = false;
    const position = Math.min(caret - (box.value.length - text.length), text.length);
    fresh.setSelectionRange(position, position);
  }
});

document.addEventListener('focusin', e => {
  if (e.target.matches?.('[data-disc="value"]')) openDiscountMenu(e.target);
});
document.addEventListener('focusout', e => {
  if (e.target.matches?.('[data-disc="value"]') && !discountMenuMuted) closeDiscountMenu();
});
document.addEventListener('mousedown', e => {
  if (e.target.closest?.('.disc-menu')) e.preventDefault();   // keep the cursor in the box while an option is clicked
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' || e.key === 'Tab') closeDiscountMenu();
});
// The list stays attached to the box when the page scrolls or resizes.
function placeDiscountMenu() {
  const box = document.querySelector('[data-disc="value"]');
  if (!discountMenu) return;
  if (!box) { closeDiscountMenu(); return; }
  const rect = box.getBoundingClientRect();
  discountMenu.style.left = `${rect.left}px`;
  discountMenu.style.top = `${rect.bottom + 4}px`;
}
window.addEventListener('resize', placeDiscountMenu);
window.addEventListener('scroll', placeDiscountMenu, true);

document.addEventListener('click', e => {
  const option = e.target.closest?.('[data-disc-option]');
  if (option) {
    const type = S.discount?.type === 'amount' ? 'amount' : 'percent';
    closeDiscountMenu();
    setDiscount({ type, value: option.dataset.discOption });
    return;
  }
  if (e.target.matches?.('[data-disc="value"]')) { if (!discountMenu) openDiscountMenu(e.target); return; }
  if (!e.target.closest?.('.disc-menu')) closeDiscountMenu();
  const typeButton = e.target.closest?.('[data-disc-type]');
  if (typeButton) {
    const type = typeButton.dataset.discType === 'amount' ? 'amount' : 'percent';
    if ((S.discount?.type || 'percent') === type) return;
    const current = calc();   // keep the same discount when switching between % and ₹
    const value = type === 'amount' ? (S.discount?.basis === 'final' ? current.billDiscount : current.discount) : current.discountPercent;
    setDiscount({ type, value: value ? String(+value.toFixed(type === 'amount' ? 2 : 4)) : '' });
    return;
  }
  const chip = e.target.closest?.('[data-disc-chip]');
  if (chip) { setDiscount({ type: 'percent', value: chip.dataset.discChip }); return; }
  if (e.target.closest?.('[data-disc-clear]')) setDiscount({ value: '' });
});

// Inline qty and GST changes
document.addEventListener('change', e => {
  if (e.target.dataset.icustomname !== undefined) {
    S.items[+e.target.dataset.icustomname].name = e.target.value.trim();
    save(); render();
  }
  if (e.target.dataset.ihsn !== undefined) {
    S.items[+e.target.dataset.ihsn].hsn = e.target.value;
    save(); render();
  }
  if (e.target.dataset.irate !== undefined) {
    const item = S.items[+e.target.dataset.irate];
    const displayedRate = e.target.value === '' ? '' : +e.target.value;
    item.rate = displayedRate === '' ? '' : displayedRate * (S.priceMode === 'incl' && invoiceTaxMode() === 'gst' ? 1 + (+item.gst || 0) / 100 : 1);
    save(); render();
  }
  if (e.target.dataset.ivalue !== undefined) {
    const item = S.items[+e.target.dataset.ivalue];
    if (e.target.value === '') {
      item.rate = '';
    } else if (!(+item.qty > 0)) {
      alert('Set the item quantity before editing its value.');
      render();
      return;
    } else {
      const taxableValue = +e.target.value;
      const amountBeforeTax = S.priceMode === 'incl' && invoiceTaxMode() === 'gst'
        ? taxableValue * (1 + (+item.gst || 0) / 100)
        : taxableValue;
      item.rate = (amountBeforeTax + (+item.disc || 0)) / +item.qty;
    }
    save(); render();
  }
  if (e.target.dataset.iqty !== undefined) {
    S.items[+e.target.dataset.iqty].qty = +e.target.value || 0;
    save(); render();
  }
  if (e.target.dataset.igst !== undefined) {
    S.items[+e.target.dataset.igst].gst = +e.target.value;
    save(); render();
  }
  if (e.target.dataset.meta) {
    S.meta[e.target.dataset.meta] = e.target.value;
    if (e.target.dataset.meta === 'date') syncInvoiceNumberWithDate();
    save(); render();
  }
});

$('#edBody').addEventListener('submit', e => {
  if (e.target.id === 'profileAddForm') {
    e.preventDefault();
    saveProfileForm(e.target.dataset.profileForm, e.target);
    return;
  }
  if (e.target.id === 'itemAddForm') {
    e.preventDefault();
    if (e.target.reportValidity()) addCatalogItem(e.target);
    return;
  }
  if (e.target.id !== 'customerAddForm') return;
  e.preventDefault();
  if (!e.target.reportValidity()) return;
  addCustomerFromForm(e.target);
});

$('#invoiceCustomerForm').addEventListener('submit', e => {
  e.preventDefault();
  if (!e.target.reportValidity()) return;
  saveInvoiceCustomer(e.target);
});

$('#directoryDrawerForm').addEventListener('submit', e => {
  e.preventDefault();
  if (!e.target.reportValidity()) return;
  if (directoryDrawerKind === 'customer') saveCustomerEdit(directoryDrawerIndex);
  else if (directoryDrawerKind === 'item') saveCatalogItemEdit(directoryDrawerIndex);
  else if (directoryDrawerKind?.startsWith('profile:')) {
    saveProfileEdit(directoryDrawerKind.slice('profile:'.length), directoryDrawerIndex);
  }
});

$('#edBody').addEventListener('change', e => {
  const t = e.target;
  if (t.dataset.customerSelect !== undefined) {
    const index = +t.dataset.customerSelect;
    if (t.checked) selectedCustomers.add(index); else selectedCustomers.delete(index);
    refreshCustomerDirectory();
  } else if (t.dataset.customerSelectAll !== undefined) {
    t.dataset.customerSelectAll.split(',').filter(Boolean).map(Number)
      .forEach(index => (t.checked ? selectedCustomers.add(index) : selectedCustomers.delete(index)));
    refreshCustomerDirectory();
  } else if (t.dataset.customerToggle !== undefined) {
    toggleCustomerActive(+t.dataset.customerToggle, t.checked);
  } else if (t.dataset.itemSelect !== undefined) {
    const index = +t.dataset.itemSelect;
    if (t.checked) selectedItems.add(index); else selectedItems.delete(index);
    refreshItemDirectory();
  } else if (t.dataset.itemSelectAll !== undefined) {
    const indexes = t.dataset.itemSelectAll.split(',').filter(Boolean).map(Number);
    indexes.forEach(index => (t.checked ? selectedItems.add(index) : selectedItems.delete(index)));
    refreshItemDirectory();
  } else if (t.dataset.itemToggle !== undefined) {
    toggleItemActive(+t.dataset.itemToggle, t.checked);
  } else if (t.dataset.itemFilterSelect !== undefined) {
    itemFilter = t.value;
    directoryPagination.item.page = 1;
    refreshItemDirectory();
  } else if (t.dataset.customerFilterSelect !== undefined) {
    customerFilter = t.value;
    directoryPagination.customer.page = 1;
    refreshCustomerDirectory();
  } else if (t.dataset.archiveRange !== undefined) {
    archiveRange = t.value;
    if (archiveRange === 'custom' && !archiveFrom && !archiveTo) [archiveFrom, archiveTo] = monthBounds(0);
    directoryPagination.invoice.page = 1;
    openEditor('invoiceArchive');
  } else if (t.dataset.archiveFrom !== undefined || t.dataset.archiveTo !== undefined) {
    if (t.dataset.archiveFrom !== undefined) archiveFrom = t.value; else archiveTo = t.value;
    directoryPagination.invoice.page = 1;
    refreshInvoiceArchive();
  }
});

$('#edBody').addEventListener('change', e => {
  const t = e.target;
  if (t.dataset.reportRange !== undefined) {
    reportRange = t.value;
    if (reportRange === 'custom' && !reportFrom && !reportTo) [reportFrom, reportTo] = monthBounds(0);
    openEditor('reports');
  } else if (t.dataset.reportFrom !== undefined || t.dataset.reportTo !== undefined) {
    if (t.dataset.reportFrom !== undefined) reportFrom = t.value; else reportTo = t.value;
    refreshReports();
  }
});

$('#edBody').addEventListener('click', e => {
  const t = e.target;
  const chart = t.closest('[data-report-chart]');
  if (chart) { reportChartBy = chart.dataset.reportChart; refreshReports(); return; }
  const group = t.closest('[data-report-group]');
  if (group) { reportGroup = group.dataset.reportGroup; refreshReports(); return; }
  const type = t.closest('[data-report-type]');
  if (type) { reportType = type.dataset.reportType; reportParty = ''; refreshReports(); return; }
  const party = t.closest('[data-report-party]');
  if (party) { reportParty = party.dataset.reportParty; refreshReports(); return; }
  const exportButton = t.closest('[data-report-export]');
  if (exportButton && !exportButton.disabled) reportExport(exportButton.dataset.reportExport);
});

$('#edBody').addEventListener('click', e => {
  const t = e.target;
  const tab = t.closest('[data-trash-tab]');
  if (tab) { trashTab = tab.dataset.trashTab; openEditor('trash'); return; }
  const restore = t.closest('[data-trash-restore]');
  if (restore) { restoreFromTrash(restore.dataset.trashRestore); return; }
  const purge = t.closest('[data-trash-purge]');
  if (purge) {
    const entry = loadTrash().find(item => item.id === purge.dataset.trashPurge);
    if (!entry) return;
    confirmDestructiveAction({
      title: 'Delete forever?', message: `${entry.label} will be deleted for good. It cannot be brought back.`, confirmLabel: 'Delete forever',
      action: () => { dropFromTrash(entry.id); openEditor('trash'); }
    });
    return;
  }
  if (t.closest('[data-trash-restore-all]')) { restoreAllFromTrash(); return; }
  if (t.closest('[data-trash-empty]')) {
    confirmDestructiveAction({
      title: 'Empty all trash?', message: 'Everything in the trash will be deleted for good. It cannot be brought back.', confirmLabel: 'Empty all trash',
      action: () => { saveTrash([]); updateTrashBadge(); openEditor('trash'); }
    });
  }
});


$('#invoiceCustomerForm').addEventListener('change', e => {
  if (e.target.name !== 'shipSame') return;
  $('[data-customer-shipping]').hidden = e.target.checked;
  if (e.target.checked) return;
  // Unticked: an empty shipping address is filled from the customer's saved one (typed text is never replaced).
  const form = e.target.form;
  const field = name => form.elements.namedItem(name);
  if (String(field('shipping').value || '').trim()) return;
  const saved = savedShippingFor({ name: field('name').value, gstin: field('gstin').value, shippingAddresses: S.customer?.shippingAddresses });
  if (!saved) return;
  field('shipping').value = saved.address || '';
  if (!String(field('shippingPhone').value || '').trim()) field('shippingPhone').value = saved.phone || '';
  if (!String(field('shippingEmail').value || '').trim()) field('shippingEmail').value = saved.email || '';
});

// View All Invoices: "Money Owed" card and the payment-status dropdown
function setArchivePayFilter(value, scrollToTable = false) {
  archivePayFilter = ARCHIVE_PAY_FILTERS.some(([key]) => key === value) ? value : 'all';
  archiveTab = 'saved';
  directoryPagination.invoice.page = 1;
  openEditor('invoiceArchive');
  if (scrollToTable) requestAnimationFrame(() => $('#invoiceArchiveTabs')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
}
$('#edBody').addEventListener('click', e => {
  if (!e.target.closest('[data-invoice-pay-kpi]')) return;
  if (e.target.closest('[data-invoice-overdue-kpi]')) { setArchivePayFilter(archiveTab === 'saved' && archivePayFilter === 'overdue' ? 'all' : 'overdue', true); return; }
  setArchivePayFilter(archiveTab === 'saved' && archivePayFilter === 'due' ? 'all' : 'due', true);
});
$('#edBody').addEventListener('change', e => {
  const select = e.target.closest('[data-invoice-pay-filter]');
  if (select) setArchivePayFilter(select.value);
  const ewayFilter = e.target.closest('[data-eway-filter]');
  if (ewayFilter) {
    ewayTabFilter = EWAY_FILTERS.some(([key]) => key === ewayFilter.value) ? ewayFilter.value : 'needed';
    directoryPagination.invoice.page = 1;
    openEditor('invoiceArchive');
  }
});

$('#edBody').addEventListener('input', e => {
  const t = e.target;
  if (t.dataset.invoiceSearch !== undefined) {
    archiveSearch = t.value;
    directoryPagination.invoice.page = 1;
    $('#invoiceArchiveResults').innerHTML = invoiceArchiveResultsHTML();
    return;
  }
  if (t.dataset.directorySearch) {
    const kind = t.dataset.directorySearch;
    directorySearch[kind] = t.value;
    directoryPagination[kind].page = 1;
    const results = kind === 'customer' ? $('#customerDirectoryResults') : $('#itemDirectoryResults');
    results.innerHTML = kind === 'customer' ? customerDirectoryResultsHTML() : itemDirectoryResultsHTML();
    return;
  }
  if (t.dataset.num) {
    if (t.dataset.num === 'auto') numbering.auto = t.checked;
    else if (t.dataset.num === 'prefix') numbering.prefix = t.value.replace(/[^A-Za-z0-9-]/g, '').toUpperCase().slice(0, 10) || 'INV';
    saveNumbering();
    const preview = $('#numPreview');
    if (preview) preview.textContent = numberingPreviewText();
    return;
  }
  if (t.type === 'file') return;
  const v = t.type === 'checkbox' ? t.checked : t.value;
  if (t.dataset.termIndex !== undefined) {
    S.terms.list[+t.dataset.termIndex] = v;
  } else if (t.dataset.i !== undefined) {
    const num = ['rate', 'qty', 'disc', 'gst'].includes(t.dataset.k);
    S.items[+t.dataset.i][t.dataset.k] = num ? (v === '' ? 0 : +v) : v;
  } else if (t.dataset.p) {
    const [a, k] = t.dataset.p.split('.');
    S[a][k] = v;
    if (a === 'meta' && k === 'date') syncInvoiceNumberWithDate();
    if (t.dataset.re) t.classList.toggle('is-invalid', !!v && !(t.dataset.re === 'g' ? GST_RE : IFSC_RE).test(v.toUpperCase()));
    if (setupWizard && v && !t.classList.contains('is-invalid')) t.classList.remove('is-invalid');
    if (setupWizard && t.value.trim()) $('#edBody .setup-wizard-error').textContent = '';
  }
  save(); render();
});

$('#dashboardPage').addEventListener('change', e => {
  const t = e.target;
  if (t.dataset.directoryPageSize) {
    const pagination = directoryPagination[t.dataset.directoryPageSize];
    pagination.pageSize = Number(t.value);
    pagination.page = 1;
    const kind = t.dataset.directoryPageSize;
    openEditor(kind === 'customer' ? 'customerDirectory' : kind === 'item' ? 'itemDirectory' : kind === 'invoice' ? 'invoiceArchive' : kind);
    return;
  }
  if (t.dataset.profileImport) {
    importProfileCsv(t.dataset.profileImport, t.files[0]);
    t.value = '';
    return;
  }
  if (t.dataset.profileEditField && t.type === 'file') return;
  if (t.id === 'itemCsvFile') {
    importItemCsv(t.files[0]);
    t.value = '';
    return;
  }
  if (t.id === 'customerCsvFile') {
    importCustomerCsv(t.files[0]);
    t.value = '';
    return;
  }
  if (t.dataset.p === 'customer.shipSame') {
    S.customer.shipSame = t.checked;
    save();
    render();
    ['shippingPhone', 'shippingEmail'].forEach(field => {
      const input = $(`#edBody [data-p="customer.${field}"]`);
      if (input) input.parentElement.hidden = t.checked;
    });
    return;
  }
  if (t.type !== 'file' || !t.files[0] || !t.dataset.p) return;   // only picture boxes (logo, signature); other file boxes such as Restore have their own handlers
  const [a, k] = t.dataset.p.split('.');
  readFileDataUrl(t.files[0]).then(dataUrl => {
    S[a][k] = dataUrl;
    save();
    render();
    if (setupWizard) renderSetupStep();
    else openEditor(edSec);
  }).catch(error => {
    t.value = '';
    showInvoiceToast(error.message || 'Could not use that image.');
  });
});

$('#pm').onchange = e => { S.priceMode = e.target.value; save(); render(); };
$('#paperSel').onchange = e => { S.paper = PAPERS[e.target.value] ? e.target.value : ''; save(); render(); };
$('#cp').onchange = e => { S.copies = +e.target.value; save(); };

// Inline round off checkbox
document.addEventListener('change', e => {
  if (e.target.id === 'inlineRo') {
    S.round = e.target.checked;
    setRoundOffDefault(S.round);
    save(); render();
  }
});



// Paper this invoice is printed on: its own choice, else the default from Invoice Templates (saved invoices keep what they were saved with).
function invoicePaper(state = S) {
  if (PAPERS[state?.paper]) return state.paper;
  return archivePreviewInvoice ? 'a4' : templateSettings.paper;
}
const isReceiptPaper = () => Boolean(PAPERS[invoicePaper()].receipt);

// Page size for printing / PDF. A receipt page is as tall as the receipt itself, so it is measured after drawing.
function applyPaperOutput() {
  const key = invoicePaper();
  const paper = PAPERS[key];
  document.body.classList.remove(...Object.keys(PAPERS).map(name => `paper-${name}`));
  document.body.classList.add(`paper-${key}`);
  let style = document.getElementById('paperPageStyle');
  if (!style) {
    style = document.createElement('style');
    style.id = 'paperPageStyle';
    document.head.appendChild(style);
  }
  let heightMm = paper.h;
  if (paper.receipt) {
    const tallest = Math.max(0, ...[...document.querySelectorAll('#sheets .sheet')].map(sheet => sheet.getBoundingClientRect().height));
    heightMm = Math.max(60, Math.ceil(tallest * 25.4 / 96) + 4);
    style.textContent = `@page { size: ${paper.w}mm ${heightMm}mm; margin: 0; }`;
  } else {
    style.textContent = key === 'a4' ? '' : `@page { size: ${paper.w}mm ${paper.h}mm; margin: ${paper.margin}; }`;
  }
  return { key, paper, heightMm };
}

function clearPaperOutput() {
  document.body.classList.remove(...Object.keys(PAPERS).map(name => `paper-${name}`));
  const style = document.getElementById('paperPageStyle');
  if (style) style.textContent = '';
}

// jsPDF page settings for a paper.
function pdfPageFor({ key, paper, heightMm }) {
  if (key === 'a4') return { unit: 'mm', format: 'a4', orientation: 'portrait' };
  if (key === 'a5') return { unit: 'mm', format: 'a5', orientation: 'portrait' };
  if (key === 'a4half') return { unit: 'mm', format: [148.5, 210], orientation: 'landscape' };
  return { unit: 'mm', format: [paper.w, heightMm], orientation: 'portrait' };
}

function preparePrintRows() {
  if (isReceiptPaper()) return;   // a receipt has no items table to tidy up
  $('#sheets').querySelectorAll('.sheet').forEach(sheet => {
    const body = sheet.querySelector('.items tbody');
    const printRows = [];

    const descriptionLines = row => {
      const textNode = row.querySelector('.item-name-cell .print-only-text b')?.firstChild;
      if (!textNode || textNode.nodeType !== Node.TEXT_NODE || !textNode.textContent) return [];
      const range = document.createRange();
      const lines = [];
      let line = '';
      let lineTop = null;
      for (let offset = 0; offset < textNode.length; offset++) {
        range.setStart(textNode, offset);
        range.setEnd(textNode, offset + 1);
        const rect = range.getBoundingClientRect();
        if (lineTop !== null && Math.abs(rect.top - lineTop) > 1) {
          lines.push(line.trim());
          line = '';
        }
        lineTop = rect.top;
        line += textNode.textContent[offset];
      }
      if (line.trim()) lines.push(line.trim());
      return lines.filter(Boolean);
    };

    [...body.querySelectorAll(':scope > tr')].forEach(sourceRow => {
      const lines = descriptionLines(sourceRow);
      if (lines.length < 2) {
        printRows.push(sourceRow);
        return;
      }

      lines.forEach((line, lineIndex) => {
        const row = sourceRow.cloneNode(true);
        const description = row.querySelector('.item-name-cell .print-only-text b');
        if (description) description.textContent = line;
        if (lineIndex > 0) {
          row.classList.add('item-description-continuation');
          [...row.cells].forEach((cell, cellIndex) => {
            if (cellIndex !== 1) cell.textContent = '';
          });
        }
        if (lineIndex < lines.length - 1) row.classList.add('item-description-fragment');
        printRows.push(row);
      });
    });

    body.replaceChildren(...printRows);
  });

  const printableHeight = (PAPERS[invoicePaper()].printable || 277) * 96 / 25.4;
  $('#sheets').querySelectorAll('.sheet').forEach(sheet => {
    const fitsOnPage = sheet.getBoundingClientRect().height <= printableHeight * 0.9;
    sheet.classList.toggle('invoice-single-page', fitsOnPage);
    if (!fitsOnPage) return;

    const body = sheet.querySelector('.items tbody');
    const lastRow = body.querySelector(':scope > tr:last-child');
    if (!lastRow) return;
    const filler = lastRow.cloneNode(true);
    filler.className = 'print-body-filler';
    [...filler.cells].forEach(cell => cell.replaceChildren());
    filler.style.height = '100%';
    body.append(filler);
  });
}

document.addEventListener('click', e => {
  if (e.target.closest('#btnPrintPreview')) printCurrentInvoice();
});

/* ---------- WhatsApp share ---------- */
// Renders the invoice exactly like the print layout and captures it as an A4 PDF blob.
async function buildInvoicePdfBlob() {
  const sheets = $('#sheets'), dashboard = $('#dashboardPage');
  const wasSheetsHidden = sheets.hidden, wasDashboardHidden = dashboard.hidden;
  try {
    if (archivePreviewInvoice) { dashboard.hidden = true; sheets.hidden = false; }
    document.body.classList.add('printing');
    renderInto(sheets, 1);
    await new Promise(r => requestAnimationFrame(r));
    const output = applyPaperOutput();
    preparePrintRows();
    return await html2pdf().set({
      margin: 0,
      image: { type: 'jpeg', quality: 0.95 },
      html2canvas: { scale: 2, useCORS: true, backgroundColor: '#ffffff' },
      jsPDF: pdfPageFor(output),
      pagebreak: { mode: ['css', 'legacy'] }
    }).from(sheets).outputPdf('blob');
  } finally {
    document.body.classList.remove('printing');
    clearPaperOutput();
    render(1);
    sheets.hidden = wasSheetsHidden;
    dashboard.hidden = wasDashboardHidden;
  }
}

/* ----- Share window: the invoice as a picture that can be copied and pasted into WhatsApp (or any app) ----- */
let shareImageBlob = null;
let shareImageUrl = '';
let shareImageToken = 0;

// Draws a saved invoice the same way it prints and returns it as one PNG picture (the whole invoice, even when it is long).
async function buildRecordImageBlob(record) {
  const sheets = $('#sheets'), dashboard = $('#dashboardPage');
  const wasSheetsHidden = sheets.hidden, wasDashboardHidden = dashboard.hidden;
  const liveState = S, livePreview = archivePreviewInvoice;
  try {
    S = normalizeTerms(structuredClone(record.snapshot));
    archivePreviewInvoice = record;
    dashboard.hidden = true;
    sheets.hidden = false;
    document.body.classList.add('printing');
    renderInto(sheets, 1);
    await new Promise(resolve => requestAnimationFrame(resolve));
    applyPaperOutput();
    preparePrintRows();
    const draw = async ignoreFileImages => {
      const canvas = await html2pdf().set({
        margin: 0,
        html2canvas: {
          scale: 2, useCORS: true, backgroundColor: '#ffffff',
          // Pictures that come from the app's own folder (the demo logo and signature) make the browser lock the canvas when the app is
          // opened from a file. Uploaded logos are stored inside the data, so they are never affected.
          ignoreElements: ignoreFileImages ? element => element.tagName === 'IMG' && !/^(data|blob):/i.test(element.getAttribute('src') || '') : undefined
        }
      }).from(sheets).toCanvas().get('canvas');
      return new Promise((resolve, reject) => canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('Could not make the picture.'))), 'image/png'));
    };
    try {
      return await draw(false);
    } catch (error) {
      if (error?.name !== 'SecurityError' && !/tainted/i.test(error?.message || '')) throw error;
      return await draw(true);
    }
  } finally {
    document.body.classList.remove('printing');
    clearPaperOutput();
    S = liveState;
    archivePreviewInvoice = livePreview;
    render(1);
    sheets.hidden = wasSheetsHidden;
    dashboard.hidden = wasDashboardHidden;
  }
}

function setShareStatus(message, type = '') {
  const status = $('#shareImageStatus');
  status.textContent = message;
  status.className = `share-image-status ${type}`;
  status.hidden = !message;
}

async function openShareInvoiceModal(record) {
  const quote = record.status === 'quotation' || record.snapshot?.docType === 'quotation';
  const token = ++shareImageToken;
  if (shareImageUrl) URL.revokeObjectURL(shareImageUrl);
  shareImageBlob = null;
  shareImageUrl = '';
  $('#shareInvoiceTitle').textContent = `Share ${quote ? 'quotation' : 'invoice'} ${record.invoiceNo}`;
  $('#shareImagePreview').removeAttribute('src');
  $('#shareImagePreview').hidden = true;
  $('#shareImageLoading').hidden = false;
  $('#btnShareCopyImage').disabled = true;
  $('#btnShareCopyImage').textContent = 'Copy as image';
  setShareStatus('');
  bootstrap.Modal.getOrCreateInstance($('#shareInvoiceModal')).show();
  if (typeof html2pdf === 'undefined') {
    $('#shareImageLoading').hidden = true;
    setShareStatus('The picture tool could not be loaded. Check your internet connection and reload the page.', 'is-error');
    return;
  }
  try {
    const blob = await buildRecordImageBlob(record);
    if (token !== shareImageToken) return;               // the window was closed or another invoice was opened
    shareImageBlob = blob;
    shareImageUrl = URL.createObjectURL(blob);
    $('#shareImagePreview').src = shareImageUrl;
    $('#shareImagePreview').hidden = false;
    $('#btnShareCopyImage').disabled = false;
  } catch (error) {
    console.error('Could not make the invoice picture.', error);
    if (token === shareImageToken) setShareStatus(error.message || 'Could not make the picture of this invoice.', 'is-error');
  } finally {
    if (token === shareImageToken) $('#shareImageLoading').hidden = true;
  }
}

async function copyShareImage() {
  if (!shareImageBlob) return;
  const button = $('#btnShareCopyImage');
  try {
    if (!navigator.clipboard || typeof ClipboardItem === 'undefined') throw new Error('This browser cannot copy pictures.');
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': shareImageBlob })]);
    button.textContent = 'Copied ✓';
    setShareStatus('Picture copied. Open the WhatsApp chat (or any app) and press Ctrl+V to paste it.', 'is-success');
    showToast('Invoice picture copied. Paste it into the chat with Ctrl+V.', { type: 'success' });
  } catch (error) {
    console.warn('Could not copy the picture.', error);
    button.textContent = 'Copy as image';
    setShareStatus('The browser did not allow copying. Right-click the picture above and choose "Copy image", or save it and attach it.', 'is-error');
  }
}

document.addEventListener('hidden.bs.modal', event => {
  if (event.target.id !== 'shareInvoiceModal') return;
  shareImageToken++;
  if (shareImageUrl) URL.revokeObjectURL(shareImageUrl);
  shareImageBlob = null;
  shareImageUrl = '';
});

async function shareInvoiceOnWhatsapp() {
  const btn = $('#btnInvoiceActions');
  const status = $('#invoiceSaveStatus');
  const C = calc(), s = S.seller, m = S.meta, c = S.customer;
  const money = n => Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const lines = [
    `*${isQuotation() ? 'Quotation' : 'Invoice'} ${m.no || ''}*`,
    s.name ? `From: ${s.name}` : '',
    c.name ? `To: ${c.name}` : '',
    m.date ? `Date: ${m.date}` : '',
    isQuotation() ? (m.valid ? `Valid until: ${m.valid}` : '') : (m.due ? `Due date: ${m.due}` : ''),
    '',
    ...C.rows.filter(r => r.filled).map((r, i) => `${i + 1}. ${r.name || 'Item'} - ${r.q} x ${money(r.rate)} = Rs. ${money(r.amt)}`),
    '',
    C.discount ? `Discount${S.discount?.type === 'amount' ? ' (before GST)' : ` (${+C.discountPercent.toFixed(2)}%)`}: -Rs. ${money(C.discount)}` : '',
    `*Total: Rs. ${money(C.total)}*`,
    '',
    s.mobile ? `Contact: ${s.mobile}` : '',
    isQuotation() ? 'We look forward to working with you.' : 'Thank you for your business!'
  ];
  const text = lines.filter((l, i) => l || (i && lines[i - 1] !== '')).join('\n');
  // Use the customer's number if present (10-digit numbers get India's +91), else let the user pick a chat.
  let digits = String(c.phone || '').replace(/\D/g, '');
  if (digits.length === 10) digits = '91' + digits;
  const url = `https://wa.me/${digits.length >= 11 ? digits : ''}?text=${encodeURIComponent(text)}`;
  const fileName = `${isQuotation() ? 'Quotation' : 'Invoice'}-${String(m.no || 'invoice').replace(/[^\w.-]+/g, '_')}.pdf`;

  btn.disabled = true;
  if (status) status.textContent = 'Preparing invoice PDF…';
  try {
    if (typeof html2pdf === 'undefined') throw new Error('PDF library failed to load. Check your internet connection.');
    const blob = await buildInvoicePdfBlob();
    const file = new File([blob], fileName, { type: 'application/pdf' });

    // Phones and some desktop browsers: share the PDF itself; user picks WhatsApp.
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: fileName, text });
        if (status) { status.textContent = ''; dismissStatusToast(status); }
        return true;
      } catch (err) {
        if (err.name === 'AbortError') { if (status) { status.textContent = ''; dismissStatusToast(status); } return false; }
        // other errors: fall through to download + WhatsApp link
      }
    }

    // Fallback: download the PDF, open WhatsApp with the message so the user can attach it.
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = fileName;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
    window.open(url, '_blank', 'noopener');
    if (status) status.textContent = `${fileName} was downloaded. Attach it in the WhatsApp chat (use the + / paperclip button).`;
    return true;
  } catch (err) {
    console.error(err);
    if (status) status.textContent = `Could not create the PDF (${err.message}). Opened WhatsApp with the invoice text only.`;
    window.open(url, '_blank', 'noopener');
    return true;
  } finally {
    btn.disabled = false;
  }
}

function printCurrentInvoice({ startNewAfter = false } = {}) {
  startNewAfterPrint = startNewAfter && !archivePreviewInvoice;
  if (archivePreviewInvoice) {
    $('#dashboardPage').hidden = true;
    $('#sheets').hidden = false;
  }
  document.body.classList.add('printing');
  renderInto($('#sheets'), S.copies);
  printing = true;
  requestAnimationFrame(() => {
    applyPaperOutput();
    preparePrintRows();
    window.print();
  });
}

window.onafterprint = () => {
  if (!printing) return;
  printing = false;
  document.body.classList.remove('printing');
  clearPaperOutput();
  if (archivePreviewInvoice) {
    startNewAfterPrint = false;
    render();
    $('#sheets').hidden = true;
    $('#dashboardPage').hidden = false;
  } else {
    render(1);
    if (startNewAfterPrint) {
      startNewAfterPrint = false;
      startNewInvoice();
    }
  }
};

/* ----- Testing tool: start again as a first-time visitor -----
   Removes only what this browser keeps for this app (its own localStorage / sessionStorage keys and the remembered data
   folder). The data folder and its files are not touched. Hidden when SHOW_TEST_TOOLS is false. */
if (SHOW_TEST_TOOLS) document.querySelectorAll('[data-test-tool]').forEach(el => { el.hidden = false; });
async function clearBrowserData() {
  [localStorage, sessionStorage].forEach(store => {
    try { Object.keys(store).filter(k => /^(gst_invoice|invoicegen)/.test(k)).forEach(k => store.removeItem(k)); } catch (error) { console.warn('Could not clear the browser storage.', error); }
  });
  await new Promise(resolve => {
    const request = indexedDB.deleteDatabase('invoice-generator-csv-access');   // the remembered data folder
    request.onsuccess = request.onerror = request.onblocked = () => resolve();
    setTimeout(resolve, 3000);
  });
  location.reload();
}
document.addEventListener('click', e => {
  if (!e.target.closest('#btnClearBrowserData') || !SHOW_TEST_TOOLS) return;
  confirmDestructiveAction({
    title: 'Clear browser data?',
    message: 'For testing. The app forgets what this browser keeps for it: the connected data folder, the invoice in progress, templates, numbering settings, language and Trash. It then reloads as on a first visit. Your data folder and its files are not changed.',
    confirmLabel: 'Clear and reload', action: clearBrowserData
  });
});

document.addEventListener('click', e => {
  if (e.target.closest('[data-num-reset]') && SHOW_TEST_TOOLS) {
    if (!confirm('Start invoice numbers again from 001? Saved invoices stay in the database; only the numbering starts over.')) return;
    numbering.counters = {};
    numbering.ignored = archivedInvoices.map(invoice => String(invoice.invoiceNo).toLowerCase());
    saveNumbering();
    S.meta.no = '';
    S.meta.no = numberingPreviewText();
    save();
    render();
    openEditor('meta');
    return;
  }
  if (!e.target.closest('[data-num-apply]')) return;
  S.meta.no = numberingPreviewText();
  save();
  render();
  const field = $('#edBody [data-p="meta.no"]');
  if (field) field.value = S.meta.no;
});

function startNewInvoice() {
  delete S.quoteRef;
  delete S.eway;
  delete S.draftId;
  S.watermark = 'paid';
  delete S.paidAmount;   // "Part paid": a new invoice starts with no amount received
  delete S.useCredit;    // a new invoice uses the customer's credit (if any) unless it is unticked
  S.paper = '';   // follow the default paper size again
  S.round = roundOffDefault;
  const today = todayISO();
  if (numbering.auto) {
    if (!invoiceCsvHandle) noteInvoiceNumberUsed(S.meta.no);   // no saved list to look at, so remember this one
    S.meta.no = nextInvoiceNumber(today);
    if (isQuotation()) S.meta.valid = addDays(today, QUOTE_VALID_DAYS);
  } else {
    S.meta.no = S.meta.no.replace(/\d+$/, n => String(+n + 1).padStart(n.length, '0'));
  }
  S.meta.date = today;
  S.meta.due = '';
  if (isQuotation()) S.meta.valid = addDays(today, QUOTE_VALID_DAYS);
  S.customer = { name: '', gstin: '', phone: '', email: '', billing: '', shipSame: true, shipping: '', shippingPhone: '', shippingEmail: '' };
  syncPlaceOfSupply();
  S.items = [{ name: '', hsn: '', rate: 0, qty: 1, unit: 'Nos', unitExplicit: false, gst: 18, disc: 0 }];
  S.discount = { type: 'percent', value: '', basis: 'taxable' };
  openQuantityMenuRow = -1;
  openCustomQuantityRow = -1;
  save();
  render();
}

function currentInvoiceIsBlank() {
  const customerEmpty = ['name', 'gstin', 'phone', 'email', 'billing', 'shipping', 'shippingPhone', 'shippingEmail']
    .every(key => !String(S.customer[key] || '').trim());
  const itemsEmpty = S.items.every(item => !String(item.name || '').trim() && !String(item.hsn || '').trim()
    && !Number(item.rate) && !Number(item.disc));
  return customerEmpty && itemsEmpty;
}

$('#btnNew').onclick = () => {
  if (currentInvoiceIsBlank()) {
    startNewInvoice();
    return;
  }
  confirmDestructiveAction({
    title: 'Discard the current invoice?',
    message: 'The invoice you are working on has not been saved. Discard it and start a new invoice, or cancel to keep working on it.',
    confirmLabel: 'Discard',
    action: startNewInvoice
  });
};

$('#btnReset').onclick = () => {
  bootstrap.Modal.getOrCreateInstance('#resetConfirmModal').show();
};

$('#btnDisconnectDatabase').onclick = () => {
  $('#disconnectDatabaseError').hidden = true;
  $('#disconnectDatabaseError').textContent = '';
  bootstrap.Modal.getOrCreateInstance('#disconnectDatabaseModal').show();
};

$('#actionConfirmModal').addEventListener('hidden.bs.modal', () => {
  pendingActionConfirmation = null;
});

$('#invoiceOverrideModal').addEventListener('hidden.bs.modal', () => {
  resolveInvoiceOverride(false);
});

async function disconnectDatabase() {
  try {
    await removeSavedCsvDirectory();
  } catch (error) {
    console.error('Could not disconnect the saved CSV folder.', error);
    $('#disconnectDatabaseError').textContent = 'The database could not be disconnected. Check browser storage permissions and try again.';
    $('#disconnectDatabaseError').hidden = false;
    bootstrap.Modal.getOrCreateInstance('#disconnectDatabaseModal').show();
    return;
  }

  customerCsvHandle = null;
  itemCsvHandle = null;
  Object.keys(profileCsvHandles).forEach(kind => {
    profileCsvHandles[kind] = null;
  });
  invoiceCsvHandle = null;
  archivedInvoices = [];
  disconnectPayments();
  disconnectPurchaseFiles();
  csvDirectoryHandle = null;
  csvConnectionNotice = '';
  refreshCsvConnectionStatus();
}

$('#btnConfirmDisconnectDatabase').onclick = () => {
  $('#disconnectDatabaseModal').dataset.confirmed = 'true';
  bootstrap.Modal.getOrCreateInstance('#disconnectDatabaseModal').hide();
};

$('#disconnectDatabaseModal').addEventListener('hidden.bs.modal', () => {
  if (!$('#disconnectDatabaseModal').dataset.confirmed) return;
  delete $('#disconnectDatabaseModal').dataset.confirmed;
  disconnectDatabase();
});

function resetInvoiceToBlank() {
  S = blankInvoice();
  S.lang = uiLang;
  save();
  render();
}

$('#btnConfirmReset').onclick = () => {
  $('#resetConfirmModal').dataset.confirmed = 'true';
  bootstrap.Modal.getOrCreateInstance('#resetConfirmModal').hide();
};

$('#resetConfirmModal').addEventListener('hidden.bs.modal', () => {
  if (!$('#resetConfirmModal').dataset.confirmed) return;
  delete $('#resetConfirmModal').dataset.confirmed;
  resetInvoiceToBlank();
});


/* ----- notifications -----
   Every status message in the app (saved, imported, deleted, failed…) is shown as a dark toast at the top right and
   closes by itself after 5 seconds. The old status lines are still written to by the page code; this watches them,
   turns each message into a toast and empties the line, so nothing shows in the page itself. */
const TOAST_VISIBLE_MS = 5000;
const TOAST_MAX = 4;
const STATUS_SELECTOR = '.customer-import-status, .invoice-save-status, .backup-status';
const toastBySource = new WeakMap();
const ownClears = new WeakSet();

function toastLayerElement() {
  let layer = document.getElementById('toastLayer');
  if (!layer) {
    layer = document.createElement('div');
    layer.id = 'toastLayer';
    layer.className = 'toast-layer no-print';
    layer.setAttribute('aria-live', 'polite');
    layer.setAttribute('role', 'status');
    document.body.appendChild(layer);
  }
  return layer;
}

function dismissToast(toast) {
  if (!toast || toast.dataset.closing) return;
  toast.dataset.closing = '1';
  clearTimeout(toast._timer);
  toast.classList.add('is-leaving');
  setTimeout(() => toast.remove(), 220);
}

function startToastClock(toast) {
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => dismissToast(toast), toast._duration || TOAST_VISIBLE_MS);
}

// type: 'success', 'error' or 'info'. source: the status line the message came from (a newer message replaces its older toast).
function showToast(message, { type = 'info', source = null, duration = TOAST_VISIBLE_MS, action = null } = {}) {
  const text = String(message ?? '').trim();
  if (!text) return null;
  const layer = toastLayerElement();
  let toast = source ? toastBySource.get(source) : null;
  if (!toast || !toast.isConnected || toast.dataset.closing) {
    toast = document.createElement('div');
    toast.className = 'app-toast';
    toast.innerHTML = '<span class="app-toast-text"></span><button type="button" class="app-toast-close" aria-label="Close"><svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 2l8 8M10 2l-8 8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" fill="none"/></svg></button>';
    toast.addEventListener('mouseenter', () => clearTimeout(toast._timer));
    toast.addEventListener('mouseleave', () => startToastClock(toast));
    toast.querySelector('.app-toast-close').addEventListener('click', () => dismissToast(toast));
    layer.appendChild(toast);
    while (layer.children.length > TOAST_MAX) layer.firstElementChild.remove();
    if (source) toastBySource.set(source, toast);
  }
  toast.dataset.type = type;
  toast._duration = duration;
  toast.querySelector('.app-toast-text').textContent = text;
  toast.querySelector('.app-toast-action')?.remove();
  if (action) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'app-toast-action';
    button.textContent = action.label;
    button.addEventListener('click', () => { dismissToast(toast); action.run(); });
    toast.querySelector('.app-toast-text').after(button);
  }
  startToastClock(toast);
  return toast;
}

function statusType(element) {
  const classes = element.className || '';
  if (/\b(error|text-danger)\b/.test(classes)) return 'error';
  if (/\b(success|text-success)\b/.test(classes)) return 'success';
  return 'info';
}

// Used when the page code finishes a step that had shown a progress message (such as "Preparing…").
function dismissStatusToast(element) {
  const toast = toastBySource.get(element);
  if (toast) dismissToast(toast);
}

function convertStatusToToast(element) {
  const text = element.textContent.trim();
  if (!text) {
    if (ownClears.has(element)) { ownClears.delete(element); return; }   // our own emptying
    const toast = toastBySource.get(element);                           // the page code cleared it (e.g. "Preparing…" is over)
    if (toast) dismissToast(toast);
    return;
  }
  showToast(text, { type: statusType(element), source: element });
  ownClears.add(element);
  element.textContent = '';
  if (element.classList.contains('backup-status')) element.hidden = true;
}

new MutationObserver(mutations => {
  const touched = new Set();
  mutations.forEach(mutation => {
    const host = mutation.target.nodeType === 1 ? mutation.target : mutation.target.parentElement;
    const owner = host?.closest?.(STATUS_SELECTOR);
    if (owner) touched.add(owner);
    mutation.addedNodes.forEach(node => {
      if (node.nodeType !== 1) return;
      if (node.matches(STATUS_SELECTOR)) touched.add(node);
      node.querySelectorAll?.(STATUS_SELECTOR).forEach(inner => touched.add(inner));
    });
  });
  touched.forEach(convertStatusToToast);
}).observe(document.body, { childList: true, characterData: true, subtree: true });

/* ----- Database lock -----
   Everything the app saves goes into the CSV files, so nothing can be done until the database is connected.
   While it is not connected, a window covers the app. It has no close button and cannot be dismissed with Esc or a click outside;
   it goes away by itself as soon as the database is connected, and comes back if the database is disconnected. */
// Waits for a promise, but gives up after `ms` and returns `fallback` (also when it fails), so a stuck browser store can never freeze the lock window.
function withTimeout(promise, ms, fallback) {
  return Promise.race([Promise.resolve(promise).catch(() => fallback), new Promise(resolve => setTimeout(() => resolve(fallback), ms))]);
}

let databaseGateReady = false;
let welcomeDismissed = false;   // the welcome window was closed without a data folder: it stays closed (the Welcome bar reopens it)
let firstVisit = false;   // no data folder remembered in this browser yet (set at start-up)   // set once the automatic reconnect at start-up has finished, so the window does not flash for nothing

function updateDatabaseGate() {
  if (!databaseGateReady) return;
  if (typeof refreshStartPage === 'function' && !startDataDrawn && backupDatabaseConnected()) { startDataDrawn = true; setTimeout(refreshStartPage, 0); }   // data connected: draw the Dashboard again once
  const element = document.getElementById('databaseGateModal');
  if (!element) return;
  const connected = backupDatabaseConnected();
  const shown = element.classList.contains('show') || element.classList.contains('showing');
  const modal = bootstrap.Modal.getOrCreateInstance(element, { backdrop: 'static', keyboard: false });
  const notice = $('#databaseGateNotice');
  notice.textContent = csvConnectionNotice || '';
  notice.hidden = !csvConnectionNotice;
  const canPick = typeof window.showDirectoryPicker === 'function';
  $('#btnGateConnect').hidden = !canPick;
  $('#databaseGateUnsupported').hidden = canPick;
  const welcome = document.getElementById('onboardModal');
  const welcomeOpen = welcome && (welcome.classList.contains('show') || welcome.classList.contains('showing'));
  if (!connected && firstVisit) {          // first visit: the welcome window leads to the data folder
    if (shown) modal.hide();
    if (!welcomeOpen && !welcomeDismissed) openOnboarding('start');
    return;
  }
  if (!connected && !shown && !welcomeOpen) modal.show();
  else if (connected && shown) modal.hide();
}

async function connectFromGate() {
  const button = $('#btnGateConnect');
  const label = button.textContent;
  button.disabled = true;
  button.textContent = 'Connecting…';
  $('#databaseGateError').hidden = true;
  try {
    let result;
    const saved = await withTimeout(getSavedCsvDirectory(), 3000, null);     // the folder used last time (never waits forever)
    if (saved) {
      let permission = await saved.queryPermission({ mode: 'readwrite' });
      if (permission !== 'granted') permission = await saved.requestPermission({ mode: 'readwrite' });   // allowed here: it follows a click
      if (permission === 'granted') result = await connectAllCsvs(saved, { requestPermission: false, showPicker: false, showErrors: false, rememberDirectory: false });
    }
    if (result !== true) result = await connectAllCsvs(null, { showErrors: false });                      // otherwise choose the folder
    if (result === false) {
      $('#databaseGateError').textContent = csvConnectionNotice || 'The database could not be connected. Choose your data folder (an empty folder is fine).';
      $('#databaseGateError').hidden = false;
    }
  } catch (error) {
    console.error('Could not connect the database.', error);
    $('#databaseGateError').textContent = error.message || 'The database could not be connected.';
    $('#databaseGateError').hidden = false;
  } finally {
    button.disabled = false;
    button.textContent = label;
  }
}

document.addEventListener('click', e => {
  if (e.target.closest('#btnGateConnect')) connectFromGate();
});

showGeneratePage();
render();
// The app opens on the Dashboard straight away, for everyone. A new business sees it empty with the welcome window on top; once the data
// folder is loaded the Dashboard is drawn again with the real figures.
openEditor('home');
let startDataDrawn = false;   // the Dashboard is redrawn once, when the data folder has loaded
// Only if the Dashboard is really on screen: edSec stays 'home' after the user leaves for Generate Invoice, so it is not enough on its own.
function refreshStartPage() { if (edSec === 'home' && !$('#dashboardPage').hidden) openEditor('home'); }
restoreCsvConnection().finally(() => {
  databaseGateReady = true;
  updateDatabaseGate();
  startDataDrawn = backupDatabaseConnected();   // already loaded: redraw now. Not connected yet: redraw once, when the folder is connected later
  refreshStartPage();
});



/* ---------- phones and tablets ---------- */
// Tables turn into stacked cards on narrow screens. Each cell is labelled with its column heading (CSS shows the label).
function labelTableCells(root = document) {
  root.querySelectorAll('table').forEach(table => {
    const heads = [...table.querySelectorAll('thead tr:last-child > *')];
    if (!heads.length || table.closest('.sheet, #sheets, #archivePreviewSheets')) return;
    const labels = heads.map(th => th.textContent.replace(/[⇅↕⇵▲▼↑↓]/g, '').replace(/\s+/g, ' ').trim());
    table.classList.add('mobile-cards');
    table.querySelectorAll('tbody tr, tfoot tr').forEach(row => {
      [...row.children].forEach((cell, index) => {
        if (cell.colSpan > 1) return;
        const label = labels[index] || '';
        if (cell.dataset.label !== label) cell.dataset.label = label;
      });
    });
  });
}
let labelTablesTimer = 0;
function scheduleLabelTables() {
  cancelAnimationFrame(labelTablesTimer);
  labelTablesTimer = requestAnimationFrame(() => labelTableCells($('#edBody') || document));
}
if (typeof MutationObserver === 'function') {
  const watch = new MutationObserver(scheduleLabelTables);
  [$('#edBody'), $('#invoicePreviewDrawer')].forEach(node => { if (node) watch.observe(node, { childList: true, subtree: true, characterData: true }); });
  scheduleLabelTables();
}

// On a phone the invoice settings (price mode, copies, paper, quotation) fold into one bar that says what is chosen.
function updateInvoiceSettingsSummary() {
  const out = $('#invoiceSettingsSummary');
  if (!out) return;
  const copies = +S.copies || 1;
  const paper = $('#paperSel')?.selectedOptions?.[0]?.textContent || '';
  const word = text => (typeof uiLang !== 'undefined' && uiLang === 'hi' ? (hiLookup(text) ?? text) : text);
  out.textContent = [isQuotation() ? word('Quotation') : '', word(S.priceMode === 'incl' ? 'GST included' : 'GST on top'), word(`${copies} ${copies === 1 ? 'copy' : 'copies'}`), paper.replace(/\s*\(.*\)/, '')].filter(Boolean).join(' · ');
}
document.addEventListener('click', e => {
  const toggle = e.target.closest('#invoiceSettingsToggle');
  if (!toggle) return;
  const bar = toggle.closest('.invoice-body-actions');
  const open = bar.classList.toggle('settings-open');
  toggle.setAttribute('aria-expanded', String(open));
});
document.addEventListener('change', e => { if (e.target.closest?.('.invoice-body-settings')) updateInvoiceSettingsSummary(); });

// On a phone the "Add a customer / item / profile" forms start folded away. Tap the heading to open one.
document.addEventListener('click', e => {
  const heading = e.target.closest('.customer-add-form > .customer-directory-heading');
  if (!heading || e.target.closest('button') || window.innerWidth >= 768) return;
  heading.closest('.customer-add-form').classList.toggle('is-open');
});

// The invoice is wide (it is a printed page). In the preview window on a phone it is shrunk to fit the screen. Pinch to zoom in.
function fitInvoicePreview() {
  const holder = $('#archivePreviewSheets');
  if (!holder) return;
  holder.querySelectorAll('.sheet').forEach(sheet => { sheet.style.zoom = ''; });
  if (window.innerWidth >= 992 || archivePreviewEditing) return;
  holder.querySelectorAll('.sheet').forEach(sheet => {
    const available = holder.clientWidth - 8;
    if (sheet.offsetWidth > available && available > 0) sheet.style.zoom = String(Math.max(0.3, available / sheet.offsetWidth));
  });
}
window.addEventListener('resize', () => { fitInvoicePreview(); });

/* ---------- responsive sidebar (small screens) ---------- */
function setSidebarOpen(open) {
  document.body.classList.toggle('sidebar-open', open);
  const toggle = document.getElementById('btnSidebarToggle');
  if (toggle) {
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
  }
}
document.addEventListener('click', e => {
  if (e.target.closest('#btnSidebarToggle')) {
    setSidebarOpen(!document.body.classList.contains('sidebar-open'));
  } else if (e.target.closest('#sidebarBackdrop')) {
    setSidebarOpen(false);
  } else if (e.target.closest('#sidebar .nav-item[data-page], #sidebar .nav-item[data-edit]')) {
    setSidebarOpen(false);
  }
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') setSidebarOpen(false); });
window.addEventListener('resize', () => { if (window.innerWidth >= 992) setSidebarOpen(false); });


// Bulk price / stock dialog: live preview while typing, apply button.
document.addEventListener('input', e => { if (e.target.closest?.('#bulkItemModal')) refreshBulkPreview(); });
document.addEventListener('change', e => {
  if (!e.target.closest?.('#bulkItemModal')) return;
  if (e.target.id === 'bulkPriceField') syncBulkPriceMethods();
  if (e.target.id === 'bulkPriceMethod') {
    const method = e.target.value;
    $('#bulkPriceValueLabel').textContent = method.startsWith('pct') ? 'Percent (%)' : method === 'margin' ? 'Target margin (%)' : method === 'set' ? 'Value (₹)' : 'Amount (₹)';
  }
  refreshBulkPreview();
});
document.addEventListener('click', e => { if (e.target.closest?.('#bulkItemApply')) applyBulkModal(); });


// Show GSTIN (beside the price list): hides or shows the customer's GSTIN on this invoice only. The GSTIN itself stays in the data (tax type, GSTR-1).
document.addEventListener('change', e => {
  if (e.target.dataset?.oldrate === undefined) return;
  if (e.target.checked) S.meta.oldRate = true; else delete S.meta.oldRate;   // lets 12% / 28% be chosen on this invoice (section 14)
  save();
  render();
});

// Price list selector on the invoice: switching it re-prices the rows picked from the item list.
document.addEventListener('change', e => {
  if (e.target.dataset?.pricelist === undefined) return;
  S.customer.priceList = normalizePriceList(e.target.value);
  repriceInvoiceRows();
  save();
  render();
  showToast(`${S.customer.priceList === 'wholesale' ? 'Wholesale' : 'Retail'} price list applied to this invoice.`, { type: 'info' });
});

document.addEventListener('click', e => {
  const add = e.target.closest?.('[data-rep-add]');
  if (add) {
    const block = add.closest('[data-rep]');
    const rows = block.querySelector('.rep-rows');
    if (rows.children.length >= MAX_CUSTOMER_ENTRIES) return;
    rows.insertAdjacentHTML('beforeend', REP_KINDS[add.dataset.repAdd]());
    rows.lastElementChild.querySelector('input,textarea')?.focus();
    return;
  }
  const remove = e.target.closest?.('[data-rep-remove]');
  if (remove) remove.closest('[data-rep-row]')?.remove();
});

document.addEventListener('change', e => {
  const select = e.target.closest?.('[data-shipto]');
  if (!select) return;
  if (select.value === 'other') {   // another address: the customer drawer opens with "same as billing" unticked
    render();   // the dropdown shows the current choice again until the drawer is saved
    openCustomerDrawer('edit');
    const form = $('#invoiceCustomerForm');
    const box = form.elements.namedItem('shipSame');
    if (box.checked) { box.checked = false; box.dispatchEvent(new Event('change', { bubbles: true })); }
    setTimeout(() => form.elements.namedItem('shipping').focus(), 260);
    return;
  }
  const options = customerShipOptions(S.customer);
  const address = options[+select.value];
  if (select.value === '' || !address) {
    S.customer.shipSame = true;
  } else {
    S.customer.shippingAddresses = options;   // keep the invoice's copy of the customer up to date
    S.customer.shipSame = false;
    S.customer.shipping = address.address;
    S.customer.shippingPhone = address.phone || '';
    S.customer.shippingEmail = address.email || '';
  }
  save();
  render();
});

document.addEventListener('input', e => {
  const input = e.target;
  if (!input?.matches?.('input[name="gstin"], input[data-p$=".gstin"]')) return;
  const result = validateGstin(input.value);
  input.classList.toggle('is-invalid', result.status === 'error');
  input.classList.toggle('gstin-warn', result.status === 'warn');
  input.title = result.status === 'error' || result.status === 'warn' ? result.message : '';
  const hint = input.parentElement.querySelector('[data-gstin-hint]');
  if (hint) hint.innerHTML = gstinHintHTML(input.value);
});

document.addEventListener('click', e => {
  const button = e.target.closest?.('[data-gst-verify]');
  if (!button) return;
  e.preventDefault();
  const gstin = button.dataset.gstVerify;
  try { navigator.clipboard?.writeText(gstin); } catch (error) { /* clipboard may be blocked; the user can still type it */ }
  window.open(GST_PORTAL_URL, '_blank', 'noopener');
  showToast(`GSTIN ${gstin} copied. Paste it on the GST portal’s “Search Taxpayer” page.`, { type: 'info' });
});

document.addEventListener('click', e => {
  const button = e.target.closest?.('[data-wm]');
  if (!button || archivePreviewInvoice) return;
  S.watermark = S.watermark === button.dataset.wm ? '' : button.dataset.wm;   // clicking the selected one again removes the stamp
  save();
  render();
  showWatermarkSection();
});

document.addEventListener('change', e => {
  const select = e.target.closest?.('[data-paper-default]');
  if (!select || !PAPERS[select.value]) return;
  templateSettings.paper = select.value;
  saveTemplateSettings();
  if (!archivePreviewInvoice) render();   // the invoice you are working on follows the new default unless it has its own paper
  showToast(`Default paper size: ${PAPERS[select.value].label}. You can still change it for a single invoice on the Generate Invoice page.`, { type: 'info' });
});

/* ---------- Installable app (PWA) ----------
   Works when the app is opened from https:// or http://localhost (not from a double-clicked file). */
if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
  window.addEventListener('load', () => {
    // updateViaCache 'none': the browser never uses a stored copy of sw.js, so a new version is found on every start.
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' })
      .then(registration => registration.update())
      .catch(error => console.warn('Offline start is not available.', error));
  });
}
let installPromptEvent = null;
const setInstallButtons = visible => document.querySelectorAll('[data-app-install]').forEach(b => { b.hidden = !visible; });
window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  installPromptEvent = event;
  setInstallButtons(true);
});
window.addEventListener('appinstalled', () => {
  installPromptEvent = null;
  setInstallButtons(false);
  showToast('InvoiceGen is installed. Open it from your desktop or Start menu, then use Connect Database to pick your data folder.', { type: 'success', duration: 9000 });
});
// An installed app window has no browser toolbar, so it gets its own Refresh button.
const runningAsInstalledApp = () => (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
function updateRefreshButton() { document.querySelectorAll('[data-app-refresh]').forEach(b => { b.hidden = !runningAsInstalledApp(); }); }
updateRefreshButton();
if (window.matchMedia) { const q = matchMedia('(display-mode: standalone)'); if (q.addEventListener) q.addEventListener('change', updateRefreshButton); }
document.addEventListener('click', async e => {
  if (!e.target.closest?.('[data-app-refresh]')) return;
  const button = e.target.closest('[data-app-refresh]');
  button.disabled = true;
  button.textContent = 'Refreshing…';
  try {   // look for a newer version first, then reload
    const registration = await navigator.serviceWorker?.getRegistration();
    if (registration) await Promise.race([registration.update(), new Promise(resolve => setTimeout(resolve, 3000))]);
  } catch (error) { /* offline: just reload */ }
  location.reload();
});
document.addEventListener('click', async e => {
  if (!e.target.closest?.('[data-app-install]') || !installPromptEvent) return;
  installPromptEvent.prompt();
  await installPromptEvent.userChoice.catch(() => null);
  installPromptEvent = null;
  setInstallButtons(false);
});

document.addEventListener('click', e => {
});
