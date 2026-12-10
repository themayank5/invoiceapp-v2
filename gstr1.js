/* GST Return page (Reports & GST > GST Return), tab GSTR-1: the sales of one month or quarter arranged the way the GST return asks for them,
   with the problems to fix first, and downloads for the GST Offline Tool and Excel. Nothing is sent anywhere.
   Loaded after expenses.js and before app.js — it only declares things; app.js globals are used when it runs. */

const GSTR1_KEY = 'gst_invoice_gstr1_v1';
const GSTR1_ZERO_TYPES = [['nil', 'Nil-rated'], ['exempt', 'Exempt'], ['nongst', 'Non-GST']];
// The app's units as GST "unit quantity codes" (all in the official template's list).
const GSTR1_UQC = { 'nos': 'NOS', 'kg': 'KGS', 'gm': 'GMS', 'litre': 'LTR', 'metre': 'MTR', 'sq. metre': 'SQM', 'box': 'BOX', 'packet': 'PAC', 'set': 'SET', 'pair': 'PRS', 'dozen': 'DOZ', 'quintal': 'QTL', 'tonne': 'TON', 'bag': 'BAG', 'bunch': 'BUN' };
const GSTR1_SECTIONS = [
  ['b2b', 'B2B', 'Table 4', 'Invoices to customers with a GSTIN'],
  ['b2cl', 'B2C Large', 'Table 5', 'Other-state sales to customers without a GSTIN, above ₹1 lakh each'],
  ['b2cs', 'B2C Small', 'Table 7', 'All other sales without a GSTIN, added up by state and rate (after their credit notes)'],
  ['cdnr', 'Credit / debit notes (registered)', 'Table 9B', 'Credit and debit notes to customers with a GSTIN'],
  ['cdnur', 'Credit / debit notes (unregistered)', 'Table 9B', 'Credit and debit notes for B2C Large invoices; other unregistered ones are added to or taken off B2C Small'],
  ['nil', 'Nil-rated, exempt, non-GST', 'Table 8', 'Sales at 0%'],
  ['hsnb2b', 'HSN summary: B2B', 'Table 12', 'Goods and services sold to registered customers, by HSN code'],
  ['hsnb2c', 'HSN summary: B2C', 'Table 12', 'Goods and services sold to unregistered customers, by HSN code'],
  ['docs', 'Documents issued', 'Table 13', 'Compulsory since the May 2025 return. Invoices, credit notes and debit notes each have their own rows, with cancelled ones']
];

let gstr1Settings = loadGstr1Settings();
let gstr1Period = '';          // 'M:2026-11' or 'Q:2026-3' (financial year start, quarter 1-4)
let gstr1Gstin = '';           // chosen business GSTIN, when the invoices carry more than one
const gstr1Open = new Set();   // sections left open
let gstr1ShowAll = false;      // the whole problem list

function gstr1Defaults() { return { frequency: 'monthly', bigTurnover: false, everBig: false, zero: {}, filed: [] }; }
function cleanGstr1Settings(raw) {
  const d = gstr1Defaults();
  if (!raw || typeof raw !== 'object') return d;
  d.bigTurnover = raw.bigTurnover === true;
  d.everBig = raw.everBig === true;   // above ₹5 crore in ANY earlier year since 2017-18: e-invoicing applies for good
  d.frequency = raw.frequency === 'quarterly' && !d.bigTurnover ? 'quarterly' : 'monthly';   // quarterly (QRMP) is only for up to ₹5 crore
  d.filed = [...new Set((Array.isArray(raw.filed) ? raw.filed : []).filter(id => /^(M:\d{4}-\d{2}|Q:\d{4}-[1-4])$/.test(id)))];
  Object.entries(raw.zero || {}).forEach(([k, v]) => { if (GSTR1_ZERO_TYPES.some(([t]) => t === v)) d.zero[k] = v; });
  return d;
}
function loadGstr1Settings() {
  try { return cleanGstr1Settings(JSON.parse(localStorage.getItem(GSTR1_KEY) || 'null')); } catch { return gstr1Defaults(); }
}
function saveGstr1Settings() {
  try { localStorage.setItem(GSTR1_KEY, JSON.stringify(gstr1Settings)); } catch (error) { console.warn('Could not save the GSTR-1 choices.', error); }
  if (typeof touchSettings === 'function') touchSettings();   // also kept in the data folder
}
// "Yearly turnover is above ₹5 crore": one answer, asked at setup and shown on the GST Return page. It sets the HSN digits
// (6 instead of 4) and allows monthly filing only.
// Above ₹5 crore the law needs e-invoicing (an IRN from the government portal). The app cannot do it: said plainly, wherever the turnover answer is "Yes".
const EINVOICE_WARNING = 'If your turnover was above ₹5 crore in any year since 2017-18, GST needs e-invoicing: each invoice to a registered business must be reported to the government e-invoice portal to get an IRN. InvoiceGen cannot do this. Use the government e-invoice portal or your accountant, and do not rely on InvoiceGen invoices alone.';
const einvoiceWarningHTML = () => `<div class="einvoice-warning" role="note"><strong>E-invoicing is not covered.</strong> ${EINVOICE_WARNING}</div>`;
const einvoiceApplies = () => gstr1Settings.bigTurnover === true || gstr1Settings.everBig === true;
function setEverBig(on) { gstr1Settings.everBig = Boolean(on); saveGstr1Settings(); }
function setBigTurnover(on) {
  gstr1Settings.bigTurnover = Boolean(on);
  const switched = gstr1Settings.bigTurnover && gstr1Settings.frequency === 'quarterly';
  if (switched) { gstr1Settings.frequency = 'monthly'; gstr1Period = ''; gstr1ShowAll = false; }
  saveGstr1Settings();
  if (switched) showToast('Filing changed to Monthly: quarterly filing is only for a yearly turnover up to ₹5 crore.', { type: 'info', duration: 7000 });
}
// The data folder's own choices (called when a folder is connected).
function useGstr1Settings(raw) {
  gstr1Settings = cleanGstr1Settings(raw);
  gstr1Period = ''; gstr1Gstin = ''; gstr1Open.clear();
  try { localStorage.setItem(GSTR1_KEY, JSON.stringify(gstr1Settings)); } catch { /* storage blocked */ }
}

/* ---------- periods ---------- */
const GSTR1_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const gstr1Pad = n => String(n).padStart(2, '0');
function gstr1PeriodInfo(id) {
  const [kind, value] = String(id).split(':');
  if (kind === 'M') {
    const [y, m] = value.split('-').map(Number);
    const last = new Date(y, m, 0).getDate();
    const due = new Date(y, m, 11);
    return { id, from: `${value}-01`, to: `${value}-${gstr1Pad(last)}`, label: `${GSTR1_MONTHS[m - 1]} ${y}`, due: `${due.getFullYear()}-${gstr1Pad(due.getMonth() + 1)}-11` };
  }
  const [fy, q] = value.split('-').map(Number);
  const startMonth = 3 + (q - 1) * 3;   // April = 3
  const from = new Date(fy, startMonth, 1), to = new Date(fy, startMonth + 3, 0), due = new Date(fy, startMonth + 3, 13);
  const iso = d => `${d.getFullYear()}-${gstr1Pad(d.getMonth() + 1)}-${gstr1Pad(d.getDate())}`;
  return { id, from: iso(from), to: iso(to), label: `${GSTR1_MONTHS[from.getMonth()]}–${GSTR1_MONTHS[to.getMonth()]} ${to.getFullYear()} (Q${q}, FY ${fy}-${String(fy + 1).slice(2)})`, due: iso(due) };
}
// Newest first, from the current period back to the oldest saved document.
function gstr1PeriodList() {
  const dates = archivedInvoices.filter(r => ['saved', 'cancelled', 'creditnote', 'debitnote'].includes(r.status)).map(r => String(r.invoiceDate || '').slice(0, 10)).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  const today = todayISO(), first = dates[0] && dates[0] < today ? dates[0] : today;
  const out = [];
  let y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7));
  const seen = new Set();
  for (let i = 0; i < 120; i++) {
    const id = gstr1Settings.frequency === 'quarterly' ? `Q:${m >= 4 ? y : y - 1}-${m >= 4 ? Math.floor((m - 4) / 3) + 1 : 4}` : `M:${y}-${gstr1Pad(m)}`;
    if (!seen.has(id)) { seen.add(id); out.push(gstr1PeriodInfo(id)); }
    if (`${y}-${gstr1Pad(m)}` <= first.slice(0, 7)) break;
    if (--m === 0) { m = 12; y--; }
  }
  if (out.length < 2) {   // always offer the period just finished
    if (--m === 0) { m = 12; y--; }
    const id = gstr1Settings.frequency === 'quarterly' ? `Q:${m >= 4 ? y : y - 1}-${m >= 4 ? Math.floor((m - 4) / 3) + 1 : 4}` : `M:${y}-${gstr1Pad(m)}`;
    if (!seen.has(id)) out.push(gstr1PeriodInfo(id));
  }
  return out;
}

// A month (or quarter) the user has marked as filed: documents dated in it are locked, so the filed return cannot change.
function gstr1FiledPeriodOf(dateStr) {
  const d = String(dateStr || '').slice(0, 10);
  return d ? gstr1Settings.filed.map(gstr1PeriodInfo).find(p => d >= p.from && d <= p.to) || null : null;
}
function filedBlockMessage(dateStr, what) {
  const p = gstr1FiledPeriodOf(dateStr);
  return p ? `${p.label} is marked as filed in GST Return, so ${what} is not allowed: it would change the return you filed. Make a credit note or debit note dated in an open month instead (or untick "I have filed" in GST Return if it is not really filed).` : '';
}

/* ---------- credit note deadline (section 34(2)) ---------- */
// A credit note can cut your tax only if it is declared by 30 November after the end of the financial year of the invoice
// (or the annual return date, if that is earlier: the app cannot know it). Invoice of 2025-26 -> 30 November 2026.
function creditNoteDeadlineYear(invoiceDate) { const y = +String(invoiceDate).slice(0, 4), m = +String(invoiceDate).slice(5, 7); return m >= 4 ? y + 1 : y; }
const creditNoteDeadline = invoiceDate => (/^\d{4}-\d{2}-\d{2}/.test(String(invoiceDate || '')) ? `${creditNoteDeadlineYear(invoiceDate)}-11-30` : '');
const creditNoteDeadlineText = invoiceDate => (creditNoteDeadline(invoiceDate) ? `30 November ${creditNoteDeadlineYear(invoiceDate)}` : '');
const creditNoteIsLate = (invoiceDate, noteDate) => Boolean(creditNoteDeadline(invoiceDate)) && String(noteDate || '').slice(0, 10) > creditNoteDeadline(invoiceDate);

/* ---------- reading one saved document ---------- */
const gstr1ZeroKey = name => String(name || '').replace(/ \((rate difference|discount after sale|adjustment|additional charge)\)$/, '').trim().toLowerCase();
const gstr1SellerGstin = r => String(r.snapshot?.seller?.gstin || '').trim().toUpperCase();
const gstr1CustomerGstin = r => String(r.snapshot?.customer?.gstin || '').trim().toUpperCase();
const gstr1State = value => (typeof normalizeSellerState === 'function' ? normalizeSellerState(value) : value) || '';
const gstr1Threshold = date => (date >= '2024-08-01' ? 100000 : 250000);   // B2C Large limit
const isInterState = r => { const own = gstr1State(r.snapshot?.seller?.state), pos = gstr1State(r.snapshot?.meta?.pos); return Boolean(own && pos && own !== pos); };
// Lines with taxable value and GST, after the bill discount (the same working as the reports).
// A GST seller's sales are in GSTR-1. So are the "No tax" (bill of supply) sales of a seller who HAS a GSTIN: exempt and nil-rated supplies
// still go in Table 8 and the HSN table. A composition seller files CMP-08 and GSTR-4 instead, and a seller with no GSTIN files nothing.
const gstr1InReturn = seller => taxModeOf(seller) === 'gst' || (taxModeOf(seller) === 'none' && !isComposition(seller) && Boolean(String(seller?.gstin || '').trim()));
function gstr1Lines(record) {
  const snap = record.snapshot || {}, incl = snap.priceMode === 'incl', factor = snapshotNetFactor(snap);
  const isNoteDoc = record.status === 'creditnote' || record.status === 'debitnote';
  const original = isNoteDoc ? archivedInvoices.find(r => r.invoiceNo === (snap.creditNote || snap.debitNote)?.against) : null;
  return (snap.items || []).filter(l => String(l.name || '').trim() || +l.rate).map(l => {
    const g = taxModeOf(snap.seller) === 'gst' ? (+l.gst || 0) : 0, qty = +l.qty || 0, base = Math.max(0, (+l.rate || 0) * qty - (+l.disc || 0));
    const taxable = (incl ? base / (1 + g / 100) : base) * factor;
    const adjustment = record.status === 'debitnote' || (record.status === 'creditnote' && snap.creditNote?.mode !== 'return');   // money only: no goods moved
    const unit = String(l.unit || original?.snapshot?.items?.[l.cnLine]?.unit || 'Nos');
    return { name: String(l.name || '').replace(/ \((rate difference|discount after sale|adjustment|additional charge)\)$/, '').trim() || '(no name)', hsn: String(l.hsn || '').trim(), unit, qty: adjustment ? 0 : qty, g, taxable, tax: taxable * g / 100 };
  });
}
const gstr1Blank = () => ({ taxable: 0, igst: 0, cgst: 0, sgst: 0 });
function gstr1Add(target, taxable, tax, inter, sign = 1) {
  target.taxable += sign * taxable;
  if (inter) target.igst += sign * tax; else { target.cgst += sign * tax / 2; target.sgst += sign * tax / 2; }
}
const gstr1Round = o => { ['taxable', 'igst', 'cgst', 'sgst', 'value', 'qty'].forEach(k => { if (k in o) o[k] = money2(o[k]); }); return o; };
const gstr1Gst = o => money2((o.igst || 0) + (o.cgst || 0) + (o.sgst || 0));

/* ---------- HSN/SAC codes against the GST portal's own list ----------
   The GST Offline Tool and the portal turn away an HSN/SAC code that is not in the GST HSN master (110310 was refused; 110311 was not).
   The master is the official list in hsn-codes.js, loaded the first time it is needed (hsn-rates.js). Until it is there the codes are
   not checked, and the page draws again when it arrives. */
let gstr1KnownFor = null, gstr1KnownCodes = null;
function gstr1CodesReady() {
  if (typeof hsnCodes !== 'undefined' && hsnCodes) {
    if (gstr1KnownFor !== hsnCodes) { gstr1KnownFor = hsnCodes; gstr1KnownCodes = new Set([...hsnCodes.hsn, ...hsnCodes.sac].map(r => r.c)); }
    return true;
  }
  if (typeof hsnCodesEnsure === 'function') hsnCodesEnsure(() => { if (typeof gstr1Redraw === 'function' && document.querySelector('#gstrBody')) gstr1Redraw(); });
  return false;
}
const gstr1CodeKnown = code => gstr1KnownCodes.has(code);
// Up to three real codes close to a wrong one: those that share all but its last digit, then its first four digits.
function gstr1CodeNear(code) {
  const lists = [code.slice(0, -1), code.slice(0, 4)];
  for (const prefix of lists) {
    if (prefix.length < 4) continue;
    const near = hsnCodes.hsn.filter(r => r.c.startsWith(prefix) && r.c.length >= Math.min(code.length, 6));
    near.sort((a, b) => Math.abs(a.c.length - code.length) - Math.abs(b.c.length - code.length) || a.c.localeCompare(b.c));
    if (near.length) return near.slice(0, 3).map(r => { const d = String(hsnCodeText(r) || '').replace(/\s+/g, ' ').replace(/\s+,/g, ',').replace(/\s*:\s*(—|$)/, ' $1').trim(); return `${r.c} (${d.length > 60 ? d.slice(0, 60) + '…' : d})`; });
  }
  return [];
}

/* ---------- the return for one period ---------- */
function gstr1Data(period, gstin = '') {
  const inPeriod = r => { const d = String(r.invoiceDate || '').slice(0, 10); return d >= period.from && d <= period.to; };
  const documents = archivedInvoices.map((r, index) => ({ r, index })).filter(({ r }) => ['saved', 'cancelled', 'creditnote', 'debitnote'].includes(r.status) && inPeriod(r) && gstr1InReturn(r.snapshot?.seller));   // plain bills of a seller WITHOUT a GSTIN, own-fee bills and composition bills are not in GSTR-1
  const gstins = [...new Set(documents.map(({ r }) => gstr1SellerGstin(r)).filter(Boolean))].sort();
  const chosen = gstins.length > 1 ? (gstins.includes(gstin) ? gstin : gstins[0]) : '';
  const mine = documents.filter(({ r }) => !chosen || gstr1SellerGstin(r) === chosen);

  const b2b = [], b2cl = [], cdnr = [], cdnur = [];
  const b2cs = new Map(), nil = new Map(), hsn = { b2b: new Map(), b2c: new Map() }, zeroItems = new Map();
  const problems = [], seenProblem = new Set();
  const problem = (level, text, extra = {}) => { const key = `${level}|${text}`; if (!seenProblem.has(key)) { seenProblem.add(key); problems.push({ level, text, ...extra }); } };
  const totals = { ...gstr1Blank(), invoices: 0, creditNotes: 0, debitNotes: 0, cancelled: 0 };
  const big = gstr1Settings.bigTurnover;
  const codesReady = gstr1CodesReady();   // false until the official code list has loaded

  if (!mine.length) return { period, gstins, chosen, empty: true, b2b, b2cl, b2cs: [], cdnr, cdnur, nil: [], hsnb2b: [], hsnb2c: [], docs: [], problems, zeroItems: [], totals };

  const sellerGstin = chosen || gstins[0] || '';
  if (!sellerGstin) problem('error', 'Your business GSTIN is missing on these invoices. Add it in Seller Info; GSTR-1 is filed for a GSTIN.', { edit: 'seller' });
  else if (validateGstin(sellerGstin).status === 'error') problem('error', `Your business GSTIN ${sellerGstin} is not valid. Correct it in Seller Info.`, { edit: 'seller' });
  if (!chosen && mine.some(({ r }) => !gstr1SellerGstin(r)) && sellerGstin) mine.filter(({ r }) => !gstr1SellerGstin(r)).forEach(({ r, index }) => problem('error', `${r.invoiceNo || 'A document without a number'} has no business GSTIN on it.`, { view: index }));

  const numbers = new Map();
  mine.forEach(({ r, index }) => {
    const no = String(r.invoiceNo || '').trim();
    const word = r.status === 'creditnote' ? 'Credit note' : r.status === 'debitnote' ? 'Debit note' : 'Invoice';
    if (!no) problem('error', `${word === 'Invoice' ? 'An invoice' : `A ${word.toLowerCase()}`} dated ${dt(r.invoiceDate)} has no number.`, { view: index });
    else {
      if (no.length > 16) problem('error', `${word} number ${no} is longer than 16 characters, which GST does not accept. Use a shorter prefix.`, { view: index });
      if (!/^[A-Za-z0-9/-]+$/.test(no)) problem('error', `${word} number ${no} has characters GST does not accept. Only letters, numbers, / and - are allowed.`, { view: index });
      if (numbers.has(no.toLowerCase())) problem('error', `${no} is used more than once.`, { view: index });
      numbers.set(no.toLowerCase(), true);
    }
  });

  mine.forEach(({ r, index }) => {
    if (r.status === 'cancelled' || isNoteCancelled(r)) { totals.cancelled++; return; }
    const snap = r.snapshot || {}, isDebitNote = r.status === 'debitnote', isNote = r.status === 'creditnote' || isDebitNote, sign = r.status === 'creditnote' ? -1 : 1;   // a debit note adds, a credit note takes off
    const noteInfo = snap.creditNote || snap.debitNote || {}, noteWord = isDebitNote ? 'Debit note' : 'Credit note';
    const gst = gstr1CustomerGstin(r), registered = Boolean(gst);
    const pos = gstr1State(snap.meta?.pos), inter = isInterState(r);
    const lines = gstr1Lines(r);
    const original = isNote ? archivedInvoices.find(x => x.invoiceNo === noteInfo.against && x.status !== 'creditnote' && x.status !== 'debitnote') : null;
    if (isDebitNote) totals.debitNotes++; else if (isNote) totals.creditNotes++; else totals.invoices++;
    const noteAgainstDate = noteInfo.againstDate || original?.invoiceDate || '';
    if (r.status === 'creditnote' && creditNoteIsLate(noteAgainstDate, r.invoiceDate)) problem('warning', `Credit note ${r.invoiceNo} is dated after ${creditNoteDeadlineText(noteAgainstDate)}, the last date for a credit note against invoice ${noteInfo.against || ''} (section 34(2)). After that date it cannot reduce your tax. Ask your accountant before filing it.`, { view: index });
    if (r.status === 'creditnote' && noteInfo.taxReturned === 'no') problem('warning', `Credit note ${r.invoiceNo} is to a buyer without a GSTIN and the GST was not given back to the buyer. Then it cannot reduce your tax (section 34(2)). Ask your accountant how to report it.`, { view: index });
    if (isNote && !original) problem('warning', `${noteWord} ${r.invoiceNo} refers to invoice ${noteInfo.against || '(none)'}, which is not in your records.`, { view: index });
    if (registered && validateGstin(gst).status === 'error') problem('error', `${r.invoiceNo}: the customer GSTIN ${gst} is not valid.`, { view: index });
    if (!pos) problem('error', `${r.invoiceNo} has no place of supply, so its state and tax type are unknown.`, { view: index });

    const rates = new Map();
    lines.forEach(line => {
      if (!GSTR1_RATES.includes(line.g)) problem('error', `${r.invoiceNo}: ${line.g}% on ${line.name} is not a GST rate the tool accepts.`, { view: index });
      gstr1Add(totals, line.taxable, line.tax, inter, sign);
      if (line.g > 0) {
        const e = rates.get(line.g) || { rate: line.g, ...gstr1Blank() };
        gstr1Add(e, line.taxable, line.tax, inter);
        rates.set(line.g, e);
      } else if (line.taxable) {
        const key = gstr1ZeroKey(line.name);
        const type = gstr1Settings.zero[key] || '';
        const z = zeroItems.get(key) || { key, name: line.name, type, taxable: 0 };
        z.taxable += sign * line.taxable;
        zeroItems.set(key, z);
        const rowKey = `${inter ? 'Inter-state' : 'Intra-state'}|${registered ? 'Registered' : 'Unregistered'}`;
        const row = nil.get(rowKey) || { supply: inter ? 'Inter-state' : 'Intra-state', to: registered ? 'Registered' : 'Unregistered', nil: 0, exempt: 0, nongst: 0, unknown: 0 };
        row[type || 'unknown'] += sign * line.taxable;
        nil.set(rowKey, row);
      }

      // HSN summary
      const side = registered ? 'b2b' : 'b2c';
      const service = /^99/.test(line.hsn);
      const uqc = service ? 'NA' : (GSTR1_UQC[line.unit.trim().toLowerCase()] || 'OTH');
      if (!service && uqc === 'OTH') problem('warning', `${r.invoiceNo}: the unit “${line.unit}” of ${line.name} has no GST unit code, so it is shown as OTH.`, { view: index });
      const need = big ? 6 : 4;
      const strict = registered || big;
      if (!line.hsn) problem(strict ? 'error' : 'warning', `${r.invoiceNo}: ${line.name} has no HSN/SAC code${strict ? '' : ' (optional for sales without a GSTIN)'}.`, { view: index });
      else if (!/^\d+$/.test(line.hsn) || line.hsn.length < need) problem(strict ? 'error' : 'warning', `${r.invoiceNo}: the HSN/SAC ${line.hsn} of ${line.name} needs at least ${need} digits.`, { view: index });
      else if (codesReady && !gstr1CodeKnown(line.hsn)) {
        const near = gstr1CodeNear(line.hsn);
        problem('error', `${r.invoiceNo}: the HSN/SAC ${line.hsn} of ${line.name} is not in the GST HSN list. The GST tool and portal reject it.${near.length ? ` Closest codes: ${near.join(', ')}.` : ''} Correct the code in Item Details. This invoice is already saved, so cancel it and make it again with the right code, or ask your accountant.`, { view: index });
      }
      const hKey = `${line.hsn}|${uqc}|${line.g}`;
      const h = hsn[side].get(hKey) || { hsn: line.hsn, description: line.name, uqc, rate: line.g, qty: 0, value: 0, ...gstr1Blank() };
      h.qty += service ? 0 : sign * line.qty;
      h.value += sign * (line.taxable + line.tax);
      gstr1Add(h, line.taxable, line.tax, inter, sign);
      hsn[side].set(hKey, h);
    });

    const rateRows = [...rates.values()].sort((a, b) => a.rate - b.rate).map(gstr1Round);
    const doc = { index, no: r.invoiceNo, date: r.invoiceDate, name: r.customerName || '(no customer)', gstin: gst, pos, inter, value: money2(r.total), rates: rateRows };
    const addSmall = () => rateRows.forEach(row => {
      const key = `${pos}|${row.rate}`;
      const e = b2cs.get(key) || { pos, inter, rate: row.rate, ...gstr1Blank() };
      ['taxable', 'igst', 'cgst', 'sgst'].forEach(k => { e[k] += sign * row[k]; });
      b2cs.set(key, e);
    });
    if (!rateRows.length) return;   // only 0% lines: they are in the nil / exempt table
    if (!isNote) {
      if (registered) b2b.push(doc);
      else if (inter && doc.value > gstr1Threshold(r.invoiceDate)) b2cl.push(doc);
      else addSmall();
    } else {
      const note = { ...doc, against: noteInfo.against || '', reason: noteInfo.reasonText || '', noteType: isDebitNote ? 'D' : 'C' };
      if (registered) cdnr.push(note);
      else if (original && !gstr1CustomerGstin(original) && isInterState(original) && money2(original.total) > gstr1Threshold(original.invoiceDate)) cdnur.push(note);
      else addSmall();
    }
  });

  // 0% items still to be classified
  const zeroList = [...zeroItems.values()].map(gstr1Round).sort((a, b) => a.name.localeCompare(b.name));
  const unclassified = zeroList.filter(z => !z.type);
  if (unclassified.length) problem('error', `${unclassified.length} item${unclassified.length === 1 ? '' : 's'} sold at 0% ${unclassified.length === 1 ? 'is' : 'are'} not marked as nil-rated, exempt or non-GST. Mark ${unclassified.length === 1 ? 'it' : 'them'} below.`);

  // documents issued: per number series, first to last, with cancelled and missing numbers
  const series = new Map();
  mine.forEach(({ r }) => {
    const parsed = parseFinancialYearNumber(r.invoiceNo);
    const type = r.status === 'creditnote' ? 'Credit Note' : r.status === 'debitnote' ? 'Debit Note' : 'Invoices for outward supply';
    const key = `${type}|${parsed ? `${parsed.prefix}/${parsed.fy}` : String(r.invoiceNo)}`;
    const e = series.get(key) || { type, parsed: Boolean(parsed), items: [] };
    e.items.push({ no: String(r.invoiceNo), seq: parsed?.seq ?? 0, cancelled: r.status === 'cancelled' || isNoteCancelled(r) });
    series.set(key, e);
  });
  const everyNumber = new Set(archivedInvoices.map(r => String(r.invoiceNo || '').trim().toLowerCase()));
  const docs = [...series.values()].map(s => {
    const items = s.items.sort((a, b) => a.seq - b.seq || a.no.localeCompare(b.no));
    const first = items[0], last = items.at(-1);
    const missing = [];
    if (s.parsed) {
      const stem = first.no.slice(0, first.no.lastIndexOf('/') + 1), width = first.no.length - stem.length;
      for (let n = first.seq + 1; n < last.seq && n - first.seq <= 20000; n++) {   // every gap counts (the limit only guards against a mistyped huge number)
        const no = `${stem}${String(n).padStart(width, '0')}`;
        if (!everyNumber.has(no.toLowerCase())) missing.push(no);
      }
    }
    if (missing.length) problem('warning', `${missing.length === 1 ? `Number ${missing[0]} is` : `${missing.length} numbers (${missing.slice(0, 4).join(', ')}${missing.length > 4 ? '…' : ''}) are`} missing from your records. A missing number is counted as cancelled in Table 13: check that each one was really spoiled or never issued, and keep proof.`);
    const cancelled = items.filter(i => i.cancelled).length + missing.length;
    return { type: s.type, from: first.no, to: last.no, total: items.length + missing.length, cancelled, net: items.length + missing.length - cancelled };
  }).sort((a, b) => a.type.localeCompare(b.type) || a.from.localeCompare(b.from));

  const byDate = (a, b) => String(a.date).localeCompare(String(b.date)) || String(a.no).localeCompare(String(b.no));
  const hsnRows = map => [...map.values()].map(gstr1Round).sort((a, b) => a.hsn.localeCompare(b.hsn) || a.rate - b.rate);
  if ([...hsn.b2b.values(), ...hsn.b2c.values()].some(h => h.taxable < -0.005 || h.qty < -0.005)) problem('error', 'An HSN code has more returns than sales in this period, so its total is below zero. The GST tool does not accept that: ask your accountant how to report it.');
  if ([...nil.values()].some(r => r.nil < -0.005 || r.exempt < -0.005 || r.nongst < -0.005)) problem('error', 'Returns of 0% goods are more than their sales in this period. The GST tool does not accept a figure below zero: ask your accountant.');
  problems.sort((a, b) => (a.level === b.level ? 0 : a.level === 'error' ? -1 : 1));
  return {
    period, gstins, chosen, sellerGstin, empty: false,
    b2b: b2b.sort(byDate), b2cl: b2cl.sort(byDate), cdnr: cdnr.sort(byDate), cdnur: cdnur.sort(byDate),
    b2cs: [...b2cs.values()].map(gstr1Round).filter(r => r.taxable || gstr1Gst(r)).sort((a, b) => String(a.pos).localeCompare(String(b.pos)) || a.rate - b.rate),
    nil: [...nil.values()].map(r => { ['nil', 'exempt', 'nongst', 'unknown'].forEach(k => { r[k] = money2(r[k]); }); return r; }),
    hsnb2b: hsnRows(hsn.b2b), hsnb2c: hsnRows(hsn.b2c),
    docs, problems, zeroItems: zeroList, totals: gstr1Round(totals)
  };
}

// Count, taxable value and GST shown on a section's card.
function gstr1SectionFigures(data, key) {
  const rows = data[key];
  if (['b2b', 'b2cl', 'cdnr', 'cdnur'].includes(key)) {
    const all = rows.flatMap(r => r.rates);
    return { count: rows.length, unit: key.startsWith('cdn') ? 'note' : 'invoice', taxable: money2(all.reduce((a, r) => a + r.taxable, 0)), gst: money2(all.reduce((a, r) => a + gstr1Gst(r), 0)) };
  }
  if (key === 'nil') return { count: rows.length, unit: 'row', taxable: money2(rows.reduce((a, r) => a + r.nil + r.exempt + r.nongst + r.unknown, 0)), gst: 0 };
  if (key === 'docs') return { count: rows.reduce((a, r) => a + r.total, 0), unit: 'number', cancelled: rows.reduce((a, r) => a + r.cancelled, 0) };
  return { count: rows.length, unit: 'row', taxable: money2(rows.reduce((a, r) => a + r.taxable, 0)), gst: money2(rows.reduce((a, r) => a + gstr1Gst(r), 0)) };
}

/* ---------- the screen ---------- */
const gstr1Money = v => (v < 0 ? `−${rs(-v)}` : rs(v));
const gstr1StateName = code => (code ? `${code} · ${stName(code)}` : '—');
function gstr1Table(head, rows) {
  return `<div class="gstr1-table-wrap"><table class="table table-sm table-striped table-hover table-bordered align-middle report-table gstr1-table"><thead><tr>${head.map(([h, num]) => `<th class="${num ? 'text-end' : ''}">${h}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(r => `<tr>${r.map((v, i) => `<td class="${head[i][1] ? 'text-end text-nowrap' : ''}">${v}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}
const gstr1DocLink = d => `<button type="button" class="btn btn-link p-0 gstr1-link" data-invoice-view="${d.index}" title="View this document">${esc(d.no)}</button>`;
function gstr1SectionBody(data, key) {
  const rows = data[key];
  if (!rows.length) return '<p class="gstr1-none">Nothing for this section in this period.</p>';
  if (['b2b', 'b2cl', 'cdnr', 'cdnur'].includes(key)) {
    const note = key.startsWith('cdn'), withGstin = key === 'b2b' || key === 'cdnr';
    const head = [[note ? 'Note no.' : 'Invoice no.'], ['Date'], ['Customer'], ...(withGstin ? [['GSTIN']] : []), ['Place of supply'], ...(note ? [['Against']] : []), [note ? 'Note value' : 'Invoice value', true], ['Rate', true], ['Taxable', true], ['IGST', true], ['CGST', true], ['SGST', true]];
    // an invoice with two tax rates has two rows, each with the invoice details (as in the GST file)
    return gstr1Table(head, rows.flatMap(d => d.rates.map(r => [gstr1DocLink(d), `<span class="text-nowrap">${esc(dt(d.date))}</span>`, esc(d.name), ...(withGstin ? [esc(d.gstin)] : []), esc(gstr1StateName(d.pos)), ...(note ? [esc(d.against)] : []), gstr1Money(d.value), `${r.rate}%`, gstr1Money(r.taxable), gstr1Money(r.igst), gstr1Money(r.cgst), gstr1Money(r.sgst)])));
  }
  if (key === 'b2cs') return gstr1Table([['Place of supply'], ['Type'], ['Rate', true], ['Taxable', true], ['IGST', true], ['CGST', true], ['SGST', true]], rows.map(r => [esc(gstr1StateName(r.pos)), r.inter ? 'Inter-state' : 'Intra-state', `${r.rate}%`, gstr1Money(r.taxable), gstr1Money(r.igst), gstr1Money(r.cgst), gstr1Money(r.sgst)]));
  if (key === 'nil') return gstr1Table([['Supply'], ['Sold to'], ['Nil-rated', true], ['Exempt', true], ['Non-GST', true], ['Not marked yet', true]], rows.map(r => [r.supply, r.to, gstr1Money(r.nil), gstr1Money(r.exempt), gstr1Money(r.nongst), r.unknown ? `<b class="text-danger">${gstr1Money(r.unknown)}</b>` : gstr1Money(0)]));
  if (key === 'docs') return gstr1Table([['Nature of document'], ['First no.'], ['Last no.'], ['Total', true], ['Cancelled', true], ['Net issued', true]], rows.map(r => [r.type, esc(r.from), esc(r.to), r.total, r.cancelled, r.net]));
  return gstr1Table([['HSN/SAC'], ['Description'], ['Unit'], ['Quantity', true], ['Rate', true], ['Total value', true], ['Taxable', true], ['IGST', true], ['CGST', true], ['SGST', true]], rows.map(r => [r.hsn ? esc(r.hsn) : '<span class="text-danger">missing</span>', esc(r.description), esc(r.uqc), money2(r.qty), `${r.rate}%`, gstr1Money(r.value), gstr1Money(r.taxable), gstr1Money(r.igst), gstr1Money(r.cgst), gstr1Money(r.sgst)]));
}
function gstr1CurrentData() {
  const periods = gstr1PeriodList();
  // by default the period just finished (that is the one being filed), when there is one
  if (!periods.some(p => p.id === gstr1Period)) gstr1Period = (periods[1] || periods[0]).id;
  const period = periods.find(p => p.id === gstr1Period);
  return { periods, data: gstr1Data(period, gstr1Gstin) };
}
// A period with nothing in it: the return must still be filed (a "nil return"), by the due date.
function gstrNilReturnNote(period, form) {
  const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  if (!period || period.to > today) return '';   // a period that has not ended yet
  const quarterly = gstr1Settings.frequency === 'quarterly';
  const due = form === 'GSTR-1' ? (quarterly ? 'the 13th of the month after the quarter' : 'the 11th of the next month') : 'its due date';
  return `<div class="gstr1-status is-warning gstr-nil-note"><b>If you had no sales in ${esc(period.label)}, a nil ${form} must still be filed.</b> The law needs the return even when there is no business (due ${due}${form === 'GSTR-1' ? '' : ': the 20th of the next month for most sellers, the 22nd or 24th for quarterly filers'}). On the GST portal, create the summary and file it with no entries. Nothing needs to be entered here. Dates can change by notification, so check the portal.</div>`;
}
function gstr1PageHTML() {
  const { periods, data } = gstr1CurrentData();
  const period = data.period, f = gstr1Settings.frequency;
  const errors = data.problems.filter(p => p.level === 'error'), warnings = data.problems.filter(p => p.level === 'warning');
  const t = data.totals;
  const card = (cls, label, value, sub) => `<div class="kpi-card ${cls}"><span class="kpi-label">${label}</span><span class="kpi-value">${value}</span><span class="kpi-sub">${sub}</span></div>`;
  const controls = `<div class="gstr1-controls">
      <label class="gstr1-field">Filing<select class="form-select form-select-sm" data-gstr1-frequency><option value="monthly" ${f === 'monthly' ? 'selected' : ''}>Monthly</option><option value="quarterly" ${f === 'quarterly' ? 'selected' : ''} ${gstr1Settings.bigTurnover ? 'disabled' : ''}>Quarterly (QRMP)</option></select></label>
      <label class="gstr1-field">${f === 'quarterly' ? 'Quarter' : 'Month'}<select class="form-select form-select-sm" data-gstr1-period>${periods.map(p => `<option value="${p.id}" ${p.id === period.id ? 'selected' : ''}>${p.label}</option>`).join('')}</select></label>
      ${data.gstins.length > 1 ? `<label class="gstr1-field">Business GSTIN<select class="form-select form-select-sm" data-gstr1-gstin>${data.gstins.map(g => `<option value="${esc(g)}" ${g === data.chosen ? 'selected' : ''}>${esc(g)}</option>`).join('')}</select></label>` : ''}
      <label class="gstr1-check"><input type="checkbox" class="form-check-input" data-gstr1-filed="${esc(period.id)}" ${gstr1Settings.filed.includes(period.id) ? 'checked' : ''}> I have filed ${f === 'quarterly' ? 'this quarter' : 'this month'} <span class="text-muted">(locks cancelling and changing documents dated in it)</span></label>
      <label class="gstr1-check"><input type="checkbox" class="form-check-input" data-gstr1-big ${gstr1Settings.bigTurnover ? 'checked' : ''}> Last financial year's turnover was above ₹5 crore, all your GST registrations under the same PAN added together <span class="text-muted">(monthly filing only, 6-digit HSN)</span></label>
      ${einvoiceApplies() ? einvoiceWarningHTML() : ''}
    </div>`;
  if (data.empty) return `${controls}<div class="gstr1-status is-empty">No saved invoices or credit notes in ${esc(period.label)}. Choose another ${f === 'quarterly' ? 'quarter' : 'month'}.</div>${gstrNilReturnNote(period, 'GSTR-1')}`;

  const status = errors.length
    ? `<div class="gstr1-status is-error"><b>${errors.length} problem${errors.length === 1 ? '' : 's'} to fix before filing</b>${warnings.length ? ` · ${warnings.length} thing${warnings.length === 1 ? '' : 's'} to check` : ''}</div>`
    : warnings.length ? `<div class="gstr1-status is-warning"><b>${warnings.length} thing${warnings.length === 1 ? '' : 's'} to check</b> · no errors found</div>`
      : '<div class="gstr1-status is-ok"><b>No problems found.</b> Check the totals below with your records.</div>';
  const shown = gstr1ShowAll ? data.problems : data.problems.slice(0, 6);
  const problemList = data.problems.length ? `<ul class="gstr1-problems">${shown.map(p => `<li class="is-${p.level}"><span class="gstr1-level">${p.level === 'error' ? 'Fix' : 'Check'}</span><span class="gstr1-text">${esc(p.text)}</span>${p.view !== undefined ? `<button type="button" class="btn btn-sm btn-outline-primary" data-invoice-view="${p.view}">View</button>` : p.edit ? `<button type="button" class="btn btn-sm btn-outline-primary" data-edit="${p.edit}">Open</button>` : ''}</li>`).join('')}</ul>${data.problems.length > 6 ? `<button type="button" class="btn btn-sm btn-link" data-gstr1-all>${gstr1ShowAll ? 'Show fewer' : `Show all ${data.problems.length}`}</button>` : ''}` : '';
  const zero = data.zeroItems.length ? `<div class="rp-card gstr1-zero"><div class="rp-card-head"><strong>Items sold at 0%: what are they?</strong></div>
      <p class="form-text">GST asks for these three separately. Ask your accountant if you are not sure. Your choice is remembered.</p>
      ${data.zeroItems.map(z => `<label class="gstr1-zero-row"><span><b>${esc(z.name)}</b><small>${gstr1Money(z.taxable)}</small></span><select class="form-select form-select-sm ${z.type ? '' : 'is-invalid'}" data-gstr1-zero="${esc(z.key)}"><option value="">Choose…</option>${GSTR1_ZERO_TYPES.map(([v, l]) => `<option value="${v}" ${z.type === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>`).join('')}
    </div>` : '';
  const sections = GSTR1_SECTIONS.map(([key, name, table, help]) => {
    const g = gstr1SectionFigures(data, key);
    const figures = key === 'docs' ? `<span><b>${g.count}</b> number${g.count === 1 ? '' : 's'}</span><span><b>${g.cancelled}</b> cancelled</span>`
      : `<span><b>${g.count}</b> ${g.unit}${g.count === 1 ? '' : 's'}</span><span>Taxable <b>${gstr1Money(g.taxable)}</b></span>${key === 'nil' ? '' : `<span>GST <b>${gstr1Money(g.gst)}</b></span>`}`;
    return `<details class="gstr1-section ${data[key].length ? '' : 'is-none'}" data-gstr1-section="${key}" ${gstr1Open.has(key) ? 'open' : ''}>
      <summary><span class="gstr1-name"><b>${name}</b><small>${table} · ${help}</small></span><span class="gstr1-figures">${figures}</span></summary>
      <div class="gstr1-body">${gstr1SectionBody(data, key)}</div></details>`;
  }).join('');
  return `${controls}
    <div class="kpi-grid gstr1-kpis">
      ${card('kpi-blue', 'Taxable Value', gstr1Money(t.taxable), 'Sales less credit notes, plus debit notes')}
      ${card('kpi-violet', 'Total GST', gstr1Money(gstr1Gst(t)), `IGST ${gstr1Money(t.igst)} · CGST ${gstr1Money(t.cgst)} · SGST ${gstr1Money(t.sgst)}`)}
      ${card('kpi-green', 'Documents', String(t.invoices + t.creditNotes + t.debitNotes), `${t.invoices} invoice${t.invoices === 1 ? '' : 's'} · ${t.creditNotes} credit note${t.creditNotes === 1 ? '' : 's'}${t.debitNotes ? ` · ${t.debitNotes} debit note${t.debitNotes === 1 ? '' : 's'}` : ''}${t.cancelled ? ` · ${t.cancelled} cancelled` : ''}`)}
      ${card(errors.length ? 'kpi-rose' : 'kpi-amber', 'To Fix', String(errors.length), errors.length ? `and ${warnings.length} to check` : `${warnings.length} to check`)}
    </div>
    ${status}${problemList}${zero}${gstr1DownloadHTML(data, errors.length)}
    <h3 class="gstr1-heading">Return sections · ${esc(period.label)}</h3>
    <p class="form-text">Usually due ${esc(dt(period.due))}. Click a section to see its rows.</p>
    ${sections}
    <div class="gstr1-foot"><b>Not covered yet:</b> exports, SEZ sales, reverse charge, sales through online marketplaces, advances and changes to earlier returns. If you have any of these, tell your accountant.<br>
      The app does not file the return: check the figures, then you or your accountant upload them.</div>`;
}

/* ---------- downloads ----------
   One CSV per section with the columns of the GST Offline Tool's own CSV files (Section_wise_CSV_files, release 3.2.4),
   dates as 24-May-2017, places of supply and unit codes as in its lists. And one Excel file for the accountant. */
const GSTR1_RATES = [0, 0.1, 0.25, 1, 1.5, 3, 5, 6, 7.5, 12, 18, 28, 40];
// Place of supply exactly as the tool writes it
const GSTR1_POS = { '01': 'Jammu & Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand', '06': 'Haryana', '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh', '10': 'Bihar', '11': 'Sikkim', '12': 'Arunachal Pradesh', '13': 'Nagaland', '14': 'Manipur', '15': 'Mizoram', '16': 'Tripura', '17': 'Meghalaya', '18': 'Assam', '19': 'West Bengal', '20': 'Jharkhand', '21': 'Odisha', '22': 'Chhattisgarh', '23': 'Madhya Pradesh', '24': 'Gujarat', '25': 'Daman & Diu', '26': 'Dadra & Nagar Haveli & Daman & Diu', '27': 'Maharashtra', '29': 'Karnataka', '30': 'Goa', '31': 'Lakshdweep', '32': 'Kerala', '33': 'Tamil Nadu', '34': 'Puducherry', '35': 'Andaman & Nicobar Islands', '36': 'Telangana', '37': 'Andhra Pradesh', '38': 'Ladakh', '97': 'Other Territory' };
const GSTR1_UQC_NAMES = { NOS: 'NUMBERS', KGS: 'KILOGRAMS', GMS: 'GRAMMES', LTR: 'LITRES', MTR: 'METERS', SQM: 'SQUARE METERS', BOX: 'BOX', PAC: 'PACKS', SET: 'SETS', PRS: 'PAIRS', DOZ: 'DOZENS', QTL: 'QUINTAL', TON: 'TONNES', BAG: 'BAGS', BUN: 'BUNCHES', OTH: 'OTHERS' };
const gstr1Pos = code => (GSTR1_POS[code] ? `${code}-${GSTR1_POS[code]}` : '');
const gstr1Date = iso => { const [y, m, d] = String(iso || '').slice(0, 10).split('-'); return y && m && d ? `${d}-${GSTR1_MONTHS[Number(m) - 1]}-${y}` : ''; };
const gstr1Amt = v => money2(v).toFixed(2);

// [file name, sheet name, column titles, rows]. A value is a string, or a number written with 2 decimals.
function gstr1Files(data) {
  const files = [];
  const add = (file, sheet, head, rows) => { if (rows.length) files.push({ file: `${file}.csv`, sheet, head, rows }); };
  const perRate = (list, build) => list.flatMap(d => d.rates.map(r => build(d, r)));
  add('b2b,sez,de', 'b2b', ['GSTIN/UIN of Recipient', 'Receiver Name', 'Invoice Number', 'Invoice date', 'Invoice Value', 'Place Of Supply', 'Reverse Charge', 'Applicable % of Tax Rate', 'Invoice Type', 'E-Commerce GSTIN', 'Rate', 'Taxable Value', 'Cess Amount'],
    perRate(data.b2b, (d, r) => [d.gstin, d.name, d.no, gstr1Date(d.date), d.value, gstr1Pos(d.pos), 'N', '', 'Regular B2B', '', String(r.rate), r.taxable, '']));
  add('b2cl', 'b2cl', ['Invoice Number', 'Invoice date', 'Invoice Value', 'Place Of Supply', 'Applicable % of Tax Rate', 'Rate', 'Taxable Value', 'Cess Amount', 'E-Commerce GSTIN'],
    perRate(data.b2cl, (d, r) => [d.no, gstr1Date(d.date), d.value, gstr1Pos(d.pos), '', String(r.rate), r.taxable, '', '']));
  add('b2cs', 'b2cs', ['Type', 'Place Of Supply', 'Rate', 'Applicable % of Tax Rate', 'Taxable Value', 'Cess Amount', 'E-Commerce GSTIN'],
    data.b2cs.map(r => ['OE', gstr1Pos(r.pos), String(r.rate), '', r.taxable, '', '']));
  add('cdnr', 'cdnr', ['GSTIN/UIN of Recipient', 'Receiver Name', 'Note Number', 'Note Date', 'Note Type', 'Place Of Supply', 'Reverse Charge', 'Note Supply Type', 'Note Value', 'Applicable % of Tax Rate', 'Rate', 'Taxable Value', 'Cess Amount'],
    perRate(data.cdnr, (d, r) => [d.gstin, d.name, d.no, gstr1Date(d.date), d.noteType || 'C', gstr1Pos(d.pos), 'N', 'Regular B2B', d.value, '', String(r.rate), r.taxable, '']));
  add('cdnur', 'cdnur', ['UR Type', 'Note Number', 'Note Date', 'Note Type', 'Place Of Supply', 'Note Value', 'Applicable % of Tax Rate', 'Rate', 'Taxable Value', 'Cess Amount'],
    perRate(data.cdnur, (d, r) => ['B2CL', d.no, gstr1Date(d.date), d.noteType || 'C', gstr1Pos(d.pos), d.value, '', String(r.rate), r.taxable, '']));
  // Table 8: always the four lines of the template, when anything was sold at 0%
  if (data.nil.some(r => r.nil || r.exempt || r.nongst)) {
    const line = (supply, to, text) => { const r = data.nil.find(x => x.supply === supply && x.to === to) || {}; return [text, r.nil || 0, r.exempt || 0, r.nongst || 0]; };
    add('exemp', 'exemp', ['Description', 'Nil Rated Supplies', 'Exempted(other than nil rated/non GST supply)', 'Non-GST Supplies'], [
      line('Inter-state', 'Registered', 'Inter-State supplies to registered persons'),
      line('Intra-state', 'Registered', 'Intra-State supplies to registered persons'),
      line('Inter-state', 'Unregistered', 'Inter-State supplies to unregistered persons'),
      line('Intra-state', 'Unregistered', 'Intra-State supplies to unregistered persons')].map(row => row));
  }
  const hsnHead = ['HSN', 'Description', 'UQC', 'Total Quantity', 'Total Value', 'Taxable Value', 'Integrated Tax Amount', 'Central Tax Amount', 'State/UT Tax Amount', 'Cess Amount', 'Rate'];
  const hsnRow = h => {
    const service = h.uqc === 'NA';   // services: unit and quantity are left blank
    return [h.hsn, String(h.description || '').slice(0, 30), service ? '' : `${h.uqc}-${GSTR1_UQC_NAMES[h.uqc] || 'OTHERS'}`, service ? '' : h.qty, h.value, h.taxable, h.igst, h.cgst, h.sgst, '', String(h.rate)];
  };
  add('hsn(b2b)', 'hsn(b2b)', hsnHead, data.hsnb2b.map(hsnRow));
  add('hsn(b2c)', 'hsn(b2c)', hsnHead, data.hsnb2c.map(hsnRow));
  add('docs', 'docs', ['Nature of Document', 'Sr. No. From', 'Sr. No. To', 'Total Number', 'Cancelled'],
    data.docs.map(d => [d.type, d.from, d.to, String(d.total), String(d.cancelled)]));
  return files;
}
const gstr1CsvCell = v => { const text = typeof v === 'number' ? gstr1Amt(v) : csvSafeText(v ?? ''); return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text; };
const gstr1CsvText = f => [f.head, ...f.rows].map(row => row.map(gstr1CsvCell).join(',')).join('\r\n') + '\r\n';
const gstr1FileStem = data => `GSTR1_${(data.sellerGstin || 'no-GSTIN').replace(/[^A-Z0-9-]/gi, '')}_${data.period.label.replace(/\s*\(.*$/, '').replace(/[^A-Za-z0-9]+/g, '-')}`;

async function gstr1CsvZip(data) {
  const zip = new JSZip();
  const files = gstr1Files(data);
  files.forEach(f => zip.file(f.file, gstr1CsvText(f)));
  zip.file('READ-ME.txt', [
    `GSTR-1 files for ${data.sellerGstin || '(GSTIN missing)'}, ${data.period.label}`,
    `Made by InvoiceGen on ${gstr1Date(todayISO())}.`,
    '',
    'How to use them in the GST Returns Offline Tool (from gst.gov.in):',
    '1. Extract this ZIP.',
    '2. In the tool, start a new GSTR-1 for your GSTIN, financial year and tax period.',
    '3. Import the files one section at a time (CSV import), choosing the matching section for each file.',
    '4. Check the tool\'s summary against the figures in the app, then create the file for upload.',
    '',
    'Files in this ZIP (a section with nothing to report has no file):',
    ...files.map(f => `  ${f.file}  (${f.rows.length} row${f.rows.length === 1 ? '' : 's'})`),
    '',
    'Not covered: exports, SEZ, reverse charge, e-commerce sales, advances, changes to earlier returns.',
    'Check the figures, or ask your accountant, before you file.'
  ].join('\r\n'));
  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
}
// One workbook from a list of sheets: { name, rows: [{ cells: [...], bold }] }. Text is written as text (never as a formula).
async function gstrXlsxBook(sheets) {
  const xml = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
  const col = n => { let s = ''; n++; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
  const cellXml = (v, ref, bold) => (v === '' || v === null || v === undefined ? '' : typeof v === 'number' ? `<c r="${ref}" s="${bold ? 3 : 2}"><v>${v}</v></c>` : `<c r="${ref}" t="inlineStr" s="${bold ? 1 : 0}"><is><t xml:space="preserve">${xml(v)}</t></is></c>`);
  const sheetXml = rows => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols>${Array.from({ length: Math.max(...rows.map(r => r.cells.length)) }, (_, i) => `<col min="${i + 1}" max="${i + 1}" width="${i === 0 ? 34 : 18}" customWidth="1"/>`).join('')}</cols><sheetData>${rows.map((r, ri) => `<row r="${ri + 1}">${r.cells.map((v, i) => cellXml(v, `${col(i)}${ri + 1}`, r.bold)).join('')}</row>`).join('')}</sheetData></worksheet>`;
  const zip = new JSZip();
  zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`);
  zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>');
  zip.file('xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${xml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`);
  zip.file('xl/styles.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs></styleSheet>');
  sheets.forEach((s, i) => zip.file(`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s.rows)));
  return zip.generateAsync({ type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', compression: 'DEFLATE' });
}
// One workbook for the accountant: a summary sheet, then one sheet per section with the same columns as the CSV files.
async function gstr1Xlsx(data) {
  const problems = data.problems.length ? data.problems.map(x => ({ cells: [x.level === 'error' ? 'Fix' : 'Check', x.text] })) : [{ cells: ['None found'] }];
  const summary = [
    { cells: [`GSTR-1: ${data.period.label}`], bold: true }, { cells: ['Business GSTIN', data.sellerGstin || '(missing)'] }, { cells: ['Created', gstr1Date(todayISO())] }, { cells: [''] },
    { cells: ['Section', 'Count', 'Taxable value', 'GST'], bold: true },
    ...GSTR1_SECTIONS.map(([key, name, table]) => { const g = gstr1SectionFigures(data, key); return { cells: [`${name} (${table})`, g.count, key === 'docs' ? '' : g.taxable, key === 'docs' || key === 'nil' ? '' : g.gst] }; }),
    { cells: [''] }, { cells: ['Total taxable value (sales less credit notes)', '', data.totals.taxable], bold: true },
    { cells: ['IGST', '', data.totals.igst] }, { cells: ['CGST', '', data.totals.cgst] }, { cells: ['SGST / UTGST', '', data.totals.sgst] },
    { cells: [''] }, { cells: ['Problems to look at'], bold: true }, ...problems
  ];
  const numeric = new Set(['Invoice Value', 'Note Value', 'Taxable Value', 'Total Value', 'Total Quantity', 'Integrated Tax Amount', 'Central Tax Amount', 'State/UT Tax Amount', 'Nil Rated Supplies', 'Exempted(other than nil rated/non GST supply)', 'Non-GST Supplies', 'Rate', 'Total Number', 'Cancelled']);
  const sheets = [{ name: 'Summary', rows: summary }, ...gstr1Files(data).map(f => ({ name: f.sheet, rows: [{ cells: f.head, bold: true }, ...f.rows.map(r => ({ cells: r.map((v, i) => (numeric.has(f.head[i]) && v !== '' && Number.isFinite(Number(v)) ? Number(v) : v)) }))] }))];
  return gstrXlsxBook(sheets);
}
function gstr1DownloadHTML(data, errorCount) {
  const files = gstr1Files(data);
  return `<div class="gstr1-download ${errorCount ? 'has-errors' : ''}">
      <div class="gstr1-download-text"><strong>Download for ${esc(data.period.label)}</strong>
        <span>${errorCount ? `Fix the ${errorCount} problem${errorCount === 1 ? '' : 's'} above first: the GST tool may reject the files as they are.` : `${files.length} CSV file${files.length === 1 ? '' : 's'} for the GST Offline Tool, with steps inside. Or one Excel file for your accountant.`}</span></div>
      <div class="gstr1-download-buttons">
        <button type="button" class="btn btn-primary" data-gstr1-download="csv" ${files.length ? '' : 'disabled'}>Files for GST tool (ZIP)</button>
        <button type="button" class="btn btn-outline-primary" data-gstr1-download="xlsx" ${files.length ? '' : 'disabled'}>Excel for accountant</button>
      </div></div>`;
}
async function gstr1Download(kind) {
  const { data } = gstr1CurrentData();
  if (data.empty) return;
  const errors = data.problems.filter(x => x.level === 'error').length;
  try {
    const name = `${gstr1FileStem(data)}${kind === 'csv' ? '_CSV.zip' : '.xlsx'}`;
    downloadBlob(kind === 'csv' ? await gstr1CsvZip(data) : await gstr1Xlsx(data), name);
    showToast(`${name} saved to your Downloads folder.${errors ? ` It still has ${errors} problem${errors === 1 ? '' : 's'} to fix.` : ''}`, { type: errors ? 'info' : 'success', duration: 7000 });
  } catch (error) {
    console.warn('GSTR-1 download failed.', error);
    showToast('Could not create the file. Please try again.', { type: 'error' });
  }
}

/* ---------- the GST Return page: one tab per return (GSTR-1 now; others can be added to GSTR_TABS) ---------- */
const GSTR_TABS = [['gstr1', 'GSTR-1', () => gstr1PageHTML()]];
let gstrTab = 'gstr1';
function gstrBodyHTML() { return (GSTR_TABS.find(([key]) => key === gstrTab) || GSTR_TABS[0])[2](); }
function gstrPageFor(sec) {
  if (sec !== 'gstr') return null;
  const warn = invoiceCsvHandle ? '' : '<div class="alert alert-warning" role="status">Connect Database to load your saved invoices.</div>';
  const compositionNote = (typeof isComposition === 'function' && isComposition(S.seller))
    ? '<div class="alert alert-info" role="note"><strong>You are a composition scheme seller.</strong> You do not file GSTR-1. You pay a small tax on your turnover with form CMP-08 each quarter and file GSTR-4 each year. InvoiceGen prepares only GSTR-1, so the pages below do not apply to your bills.</div>' : '';
  return {
    title: 'GST Return', intro: 'Prepare your GST returns from your saved invoices. Nothing is sent anywhere.',
    html: `${warn}${compositionNote}<div class="archive-tabs gstr-tabs" role="tablist" aria-label="GST returns">${GSTR_TABS.map(([key, name]) => `<button type="button" class="archive-tab ${gstrTab === key ? 'is-active' : ''}" role="tab" aria-selected="${gstrTab === key}" data-gstr-tab="${key}">${name}</button>`).join('')}</div>
      <div id="gstrBody">${gstrBodyHTML()}</div>`
  };
}

/* ---------- events ---------- */
const gstr1Redraw = () => { const body = $('#gstrBody'); if (body) body.innerHTML = gstrBodyHTML(); };
document.addEventListener('click', e => {
  const tab = e.target.closest?.('[data-gstr-tab]');
  if (!tab) return;
  gstrTab = tab.dataset.gstrTab;
  openEditor('gstr');
});
document.addEventListener('change', e => {
  const t = e.target;
  if (t.matches?.('[data-gstr1-frequency]')) { gstr1Settings.frequency = t.value; gstr1Period = ''; saveGstr1Settings(); gstr1Redraw(); }
  else if (t.matches?.('[data-gstr1-period]')) { gstr1Period = t.value; gstr1ShowAll = false; gstr1Redraw(); }
  else if (t.matches?.('[data-gstr1-gstin]')) { gstr1Gstin = t.value; gstr1Redraw(); }
  else if (t.matches?.('[data-gstr1-big]')) {
    setBigTurnover(t.checked);
    gstr1Redraw();
  }
  else if (t.matches?.('[data-gstr1-filed]')) {
    const id = t.dataset.gstr1Filed;
    gstr1Settings.filed = t.checked ? [...new Set([...gstr1Settings.filed, id])] : gstr1Settings.filed.filter(x => x !== id);
    saveGstr1Settings(); gstr1Redraw();
    showToast(t.checked ? `${gstr1PeriodInfo(id).label} is marked as filed. Its invoices and notes are now locked.` : `${gstr1PeriodInfo(id).label} is open again.`, { type: 'info', duration: 6000 });
  }
  else if (t.matches?.('[data-gstr1-zero]')) {
    if (t.value) gstr1Settings.zero[t.dataset.gstr1Zero] = t.value; else delete gstr1Settings.zero[t.dataset.gstr1Zero];
    saveGstr1Settings(); gstr1Redraw();
  }
});
document.addEventListener('click', e => {
  if (e.target.closest?.('[data-gstr1-all]')) { gstr1ShowAll = !gstr1ShowAll; gstr1Redraw(); return; }
  const download = e.target.closest?.('[data-gstr1-download]');
  if (download) gstr1Download(download.dataset.gstr1Download);
});
document.addEventListener('toggle', e => {
  const section = e.target.closest?.('[data-gstr1-section]');
  if (!section) return;
  if (section.open) gstr1Open.add(section.dataset.gstr1Section); else gstr1Open.delete(section.dataset.gstr1Section);
}, true);
