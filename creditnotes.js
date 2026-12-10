/* InvoiceGen – credit notes (GST, section 34 of the CGST Act).

   A credit note reduces a saved invoice: goods returned, damaged goods, a wrong rate or amount, or a discount given
   after the sale. It is a separate document with its own number (CN/26-27/001) and always refers to the original
   invoice. It is stored in invoices.csv with the status "creditnote"; its snapshot is a copy of the original invoice
   with only the credited lines, plus snapshot.creditNote = { against, againstDate, reason, mode, restock, refund, note }.

   - Returned goods go back into stock (unless switched off, e.g. damaged goods).
   - The credit note lowers the invoice's balance due. If the customer had already paid more than is left, the extra
     is refunded now (kept on the credit note) or kept as the customer's credit, which can pay another invoice
     (a payment with the mode "credit" in payments.csv).

   Loaded after payments.js and statement.js, before app.js; it only declares things. */

const CN_PREFIX = 'CN';
// [key, label, how it is credited]
const CN_REASONS = [
  ['return', 'Goods returned', 'return'],
  ['damaged', 'Damaged or defective goods returned', 'return'],
  ['rate', 'Wrong rate or amount charged', 'amount'],
  ['discount', 'Discount given after the sale', 'amount'],
  ['other', 'Other correction', 'amount']
];
const CN_LINE_SUFFIX = { rate: 'rate difference', discount: 'discount after sale', other: 'adjustment' };

/* Debit notes to customers (section 34 again): the opposite of a credit note. It raises what a saved invoice is worth:
   a rate that was too low, an item or quantity that was not billed. Money only (no stock moves). Numbered DN/26-27/001
   in the same series as the debit notes to suppliers (purchases.js). Stored in invoices.csv with the status "debitnote";
   snapshot.debitNote = { against, againstDate, reason, reasonText, mode, note }. */
const DN_PREFIX = 'DN';
const SALE_DN_REASONS = [
  ['rate', 'Rate was too low or wrong amount charged', 'amount'],
  ['extra', 'Extra item or quantity not billed', 'amount'],
  ['other', 'Other correction', 'amount']
];
const DN_LINE_SUFFIX = { rate: 'rate difference', extra: 'additional charge', other: 'adjustment' };
const isDebitNoteRecord = record => record?.status === 'debitnote';
const isNoteRecord = record => record?.status === 'creditnote' || record?.status === 'debitnote';
// A cancelled note keeps its number but counts nowhere (like a cancelled invoice: snapshot.cancelled holds the date and reason).
const isNoteCancelled = record => isNoteRecord(record) && Boolean(record.snapshot?.cancelled);

const isCreditNoteRecord = record => record?.status === 'creditnote';
const cnReason = (key, kind = 'credit') => { const list = kind === 'debit' ? SALE_DN_REASONS : CN_REASONS; return list.find(([k]) => k === key) || list[0]; };
const cnWord = kind => (kind === 'debit' ? 'debit note' : 'credit note');

// Credit notes issued against an invoice, oldest first.
function creditNotesFor(invoiceNo) {
  const key = invoiceKey(invoiceNo);
  if (!key) return [];
  return archivedInvoices.filter(r => isCreditNoteRecord(r) && !isNoteCancelled(r) && invoiceKey(r.snapshot?.creditNote?.against) === key)
    .sort((a, b) => String(a.invoiceDate).localeCompare(String(b.invoiceDate)));
}
// Debit notes issued against an invoice, oldest first.
function debitNotesFor(invoiceNo) {
  const key = invoiceKey(invoiceNo);
  if (!key) return [];
  return archivedInvoices.filter(r => isDebitNoteRecord(r) && !isNoteCancelled(r) && invoiceKey(r.snapshot?.debitNote?.against) === key)
    .sort((a, b) => String(a.invoiceDate).localeCompare(String(b.invoiceDate)));
}
const debitedTotal = invoiceNo => money2(debitNotesFor(invoiceNo).reduce((sum, r) => sum + money2(r.total), 0));
const creditedTotal = invoiceNo => money2(creditNotesFor(invoiceNo).reduce((sum, r) => sum + money2(r.total), 0));
const refundedOn = record => money2(record?.snapshot?.creditNote?.refund?.amount);

// One DN series for the business: the debit notes to customers (here) and to suppliers (purchases.js).
function nextSalesDebitNoteNumber(dateStr) {
  const fy = financialYearLabel(dateStr);
  let max = Number(numbering.counters[`D:${fy}`]) || 0;
  archivedInvoices.forEach(r => { const p = parseFinancialYearNumber(r.invoiceNo); if (p && p.fy === fy && p.prefix.toUpperCase() === DN_PREFIX) max = Math.max(max, p.seq); });
  if (typeof purchases !== 'undefined') purchases.forEach(b => (b.returns || []).forEach(r => { const x = parseFinancialYearNumber(r.no); if (x && x.fy === fy && x.prefix.toUpperCase() === DN_PREFIX) max = Math.max(max, x.seq); }));
  return `${DN_PREFIX}/${fy}/${String(max + 1).padStart(3, '0')}`;
}

function nextCreditNoteNumber(dateStr) {
  const fy = financialYearLabel(dateStr);
  let max = Number(numbering.counters[`C:${fy}`]) || 0;
  archivedInvoices.forEach(r => {
    const p = parseFinancialYearNumber(r.invoiceNo);
    if (p && p.fy === fy && p.prefix.toUpperCase() === CN_PREFIX) max = Math.max(max, p.seq);
  });
  return `${CN_PREFIX}/${fy}/${String(max + 1).padStart(3, '0')}`;
}

// The totals of any saved document, worked out exactly as the invoice page does.
function snapshotCalc(snapshot) {
  const live = S;
  try { S = normalizeTerms(structuredClone(snapshot)); return calc(); } finally { S = live; }
}

// Each line of an invoice: what was sold, what is already credited, and what can still be credited.
function creditableLines(record) {
  const snap = record.snapshot || {};
  const C = snapshotCalc(snap);
  const factor = C.beforeDiscount > 0 ? C.taxable / C.beforeDiscount : 1;
  const lines = (snap.items || []).map((line, i) => {
    const row = C.rows[i];
    return {
      i, line, filled: row.filled, name: String(line.name || '').trim() || `Line ${i + 1}`, unit: line.unit || '',
      sold: +line.qty || 0, gst: row.g, value: money2(row.tx * factor), unitValue: row.q ? row.tx * factor / row.q : 0,
      returnedQty: 0, creditedValue: 0
    };
  }).filter(l => l.filled);
  creditNotesFor(record.invoiceNo).forEach(cn => {
    const cs = cn.snapshot;
    const CC = snapshotCalc(cs);
    const f = CC.beforeDiscount > 0 ? CC.taxable / CC.beforeDiscount : 1;
    (cs.items || []).forEach((item, j) => {
      const target = lines.find(l => l.i === item.cnLine);
      if (!target) return;
      if (cs.creditNote?.mode === 'return') target.returnedQty = money2(target.returnedQty + (+item.qty || 0));
      target.creditedValue = money2(target.creditedValue + CC.rows[j].tx * f);
    });
  });
  return lines.map(l => ({ ...l, qtyLeft: money2(Math.max(0, l.sold - l.returnedQty)), valueLeft: money2(Math.max(0, l.value - l.creditedValue)) }));
}

// Saved invoices of a customer that can still be credited.
function creditableInvoices(customerName, kind = 'credit') {
  const name = String(customerName || '').trim().toLowerCase();
  return archivedInvoices.map((record, index) => ({ record, index }))
    .filter(({ record }) => record.status === 'saved' && (!name || String(record.customerName || '').trim().toLowerCase() === name))
    .filter(({ record }) => kind === 'debit' || money2(record.total) + debitedTotal(record.invoiceNo) - creditedTotal(record.invoiceNo) > 0.009)
    .sort((a, b) => String(b.record.invoiceDate).localeCompare(String(a.record.invoiceDate)));
}

// Credit a customer can still use: paid more than the invoices are now worth, less refunds and credit already used.
function customerCreditAvailable(customerName) { return money2(Math.max(0, customerCreditRaw(customerName))); }
function customerCreditRaw(customerName) {
  const name = String(customerName || '').trim().toLowerCase();
  if (!name) return 0;
  const mine = archivedInvoices.filter(r => String(r.customerName || '').trim().toLowerCase() === name);
  const excess = mine.filter(r => r.status === 'saved').reduce((sum, r) => sum + invoicePaymentState(r).excess, 0);
  const refunded = mine.filter(r => isCreditNoteRecord(r) && !isNoteCancelled(r)).reduce((sum, r) => sum + refundedOn(r), 0);
  const keys = new Set(mine.filter(r => r.status === 'saved').map(r => invoiceKey(r.invoiceNo)));
  const used = payments.filter(p => p.mode === 'credit' && keys.has(invoiceKey(p.invoiceNo))).reduce((sum, p) => sum + money2(p.amount), 0);
  return money2(excess - refunded - used);
}

/* ---------- using the customer's credit on the invoice page ---------- */
// The credit this invoice can use: the customer's free credit, plus what this same invoice already used when it was saved before.
function currentCreditInfo() {
  if (typeof S === 'undefined' || !S?.customer || isQuotation() || S.docType === 'creditnote') return null;
  if (archivePreviewInvoice && (!archivePreviewEditing || archivePreviewInvoice.status !== 'saved')) return null;
  const name = String(S.customer.name || '').trim();
  if (!name) return null;
  const key = invoiceKey(S.meta?.no);
  const own = key ? payments.filter(p => p.mode === 'credit' && p.auto && invoiceKey(p.invoiceNo) === key).reduce((sum, p) => sum + money2(p.amount), 0) : 0;
  const available = money2(customerCreditAvailable(name) + own);
  if (!(available > 0)) return null;
  const total = money2(calc().total);
  const use = S.useCredit !== false;
  const applied = use ? money2(Math.min(available, total)) : 0;
  return { name, available, use, applied, left: money2(available - applied), total };
}
const currentCreditApplied = () => currentCreditInfo()?.applied || 0;

function creditPanelHTML() {
  const ci = currentCreditInfo();
  if (!ci) return '';
  return `<div class="use-credit-panel no-print" role="group" aria-label="Customer credit">
      <label class="use-credit-check"><input type="checkbox" class="form-check-input" data-use-credit ${ci.use ? 'checked' : ''}>
        <span><b>${esc(ci.name)}</b> has <b>${rs(ci.available)}</b> credit from a credit note. <b>Use it on this invoice</b>${ci.use && ci.applied ? ` <span class="text-nowrap">(−${rs(ci.applied)})</span>` : ''}</span></label>
      <span class="use-credit-note">${ci.use ? (ci.left > 0 ? `${rs(ci.left)} stays as credit for later.` : 'Amount to pay is the total less this credit.') : 'Not used: the credit stays for later.'}</span>
    </div>`;
}
document.addEventListener('change', e => {
  const box = e.target.closest?.('[data-use-credit]');
  if (!box) return;
  S.useCredit = box.checked;
  save();
  render();
});

/* ---------- building the credit note ---------- */
function buildCreditNoteSnapshot(record, draft) {
  const orig = record.snapshot;
  const isDebit = draft.kind === 'debit';
  const [reasonKey, , mode] = cnReason(draft.reason, draft.kind);
  const lines = creditableLines(record);
  const snap = normalizeTerms(structuredClone(orig));
  let items;
  if (mode === 'return') {
    const C = snapshotCalc(orig);
    const factor = C.beforeDiscount > 0 ? C.taxable / C.beforeDiscount : 1;
    items = lines.filter(l => (draft.qty[l.i] || 0) > 0).map(l => {
      const q = draft.qty[l.i];
      const line = structuredClone(orig.items[l.i]);
      return { ...line, qty: q, disc: round2((+line.disc || 0) * q / (l.sold || 1)), cnLine: l.i };
    });
    snap.discount = factor < 0.99995 ? { type: 'percent', value: String(Math.round((1 - factor) * 1e6) / 1e4) } : { type: 'percent', value: '' };
    snap.round = false;
  } else {
    items = lines.filter(l => (draft.amt[l.i] || 0) > 0).map(l => {
      const line = orig.items[l.i];
      return { name: `${l.name} (${(isDebit ? DN_LINE_SUFFIX : CN_LINE_SUFFIX)[reasonKey] || 'adjustment'})`, hsn: line.hsn || '', unit: '', qty: 1, rate: draft.amt[l.i], disc: 0, gst: line.gst, cnLine: l.i };
    });
    snap.priceMode = 'excl';
    snap.discount = { type: 'percent', value: '' };
    snap.round = false;
  }
  snap.items = items;
  snap.docType = isDebit ? 'debitnote' : 'creditnote';
  snap.watermark = '';
  delete snap.payMode; delete snap.paidAmount; delete snap.draftId; delete snap.quoteRef; delete snap.convertedTo;
  snap.meta = { ...snap.meta, no: draft.no, date: draft.date, due: '', valid: '' };
  snap.bank = { ...(snap.bank || {}), upi: '' };   // no "pay using UPI" QR on a credit or debit note
  delete snap.creditNote; delete snap.debitNote;
  if (isDebit) snap.debitNote = { against: record.invoiceNo, againstDate: record.invoiceDate, reason: reasonKey, reasonText: cnReason(reasonKey, 'debit')[1], mode: 'amount', note: draft.note || '' };
  else snap.creditNote = {
    against: record.invoiceNo, againstDate: record.invoiceDate, reason: reasonKey, reasonText: cnReason(reasonKey)[1], mode, taxReturned: draft.taxReturned || '',
    restock: mode === 'return' && Boolean(draft.restock), note: draft.note || '',
    refund: draft.refund && draft.refund.amount > 0 ? draft.refund : null
  };
  return snap;
}

/* ---------- the drawer ---------- */
let cnDraft = null;
let cnTrigger = null;
let cnLateOK = false;   // the user has already confirmed saving a credit note past its deadline
// Section 34(2) proviso: a credit note to a buyer WITHOUT a GSTIN cuts your tax only if the GST was not passed on to someone else, in practice given back to the buyer.
const cnNeedsTaxReturned = () => { const r = archivedInvoices[cnDraft?.index]; return Boolean(r) && cnDraft.kind !== 'debit' && taxModeOf(r.snapshot?.seller) === 'gst' && !gstr1CustomerGstin(r); };
function cnBuyerHTML() {
  if (!cnNeedsTaxReturned()) return '<div id="cnBuyer"></div>';
  const v = cnDraft.taxReturned;
  return `<div id="cnBuyer" class="cn-deadline"><label class="customer-drawer-field mb-1">The buyer has no GSTIN. Was the GST on this note given back to the buyer (refunded, or taken off what they owe)?<select class="form-select" name="cnTaxReturned"><option value="">Choose…</option><option value="yes" ${v === 'yes' ? 'selected' : ''}>Yes, given back</option><option value="no" ${v === 'no' ? 'selected' : ''}>No, not given back</option></select></label>${v === 'no' ? '<div class="mt-1 text-danger-emphasis">If the GST was not given back, this note cannot reduce your tax (section 34(2)). Ask your accountant.</div>' : '<div class="mt-1">Keep proof, such as the refund record or a cash memo.</div>'}</div>`;
}
// Section 34(2): the last date for a credit note, shown under the date box (red when the note is dated after it).
function cnDeadlineHTML() {
  const record = archivedInvoices[cnDraft?.index];
  if (!record || cnDraft.kind === 'debit' || !creditNoteDeadlineText(record.invoiceDate)) return '<div id="cnDeadline"></div>';
  const last = creditNoteDeadlineText(record.invoiceDate);
  return creditNoteIsLate(record.invoiceDate, cnDraft.date)
    ? `<div id="cnDeadline" class="cn-deadline is-late" role="alert"><b>This credit note is dated after ${last}.</b> That is the last date for a credit note against an invoice of this financial year (section 34(2)). After it, the credit note cannot reduce your tax. You can still save it, but ask your accountant first.</div>`
    : `<div id="cnDeadline" class="cn-deadline">Last date for a credit note against this invoice: <b>${last}</b> (section 34(2)). A registered buyer must also reduce the credit they claimed.</div>`;
}

function newCnDraft(index, kind = 'credit') {
  const record = archivedInvoices[index];
  return {
    kind, index: record ? index : -1, customer: record ? record.customerName : '', fixed: Boolean(record),
    reason: kind === 'debit' ? 'rate' : 'return', date: todayISO(), qty: {}, amt: {}, restock: true, excess: 'credit', refundMode: defaultPayMode(), refundRef: '', note: '', taxReturned: ''
  };
}

// What the tax on this invoice is called: GST, your own fee, or nothing (a plain bill).
const cnTaxWord = record => { const seller = record?.snapshot?.seller, mode = taxModeOf(seller); return mode === 'gst' ? 'GST' : mode === 'own' ? taxNameOf(seller) : ''; };
function cnFigures() {
  const record = archivedInvoices[cnDraft.index];
  if (!record) return null;
  const isDebit = cnDraft.kind === 'debit';
  const [, , mode] = cnReason(cnDraft.reason, cnDraft.kind);
  const draft = { ...cnDraft, no: isDebit ? 'DN' : 'CN', refund: null };
  const snap = buildCreditNoteSnapshot(record, draft);
  const C = snap.items.length ? snapshotCalc(snap) : { taxable: 0, total: 0, sum: 0 };
  const total = money2(C.total);
  const info = invoicePaymentState(record);
  const already = creditedTotal(record.invoiceNo), debitedBefore = debitedTotal(record.invoiceNo);
  const worth = money2(record.total) + debitedBefore - already;   // what the invoice is worth now
  const netAfter = money2(Math.max(0, isDebit ? worth + total : worth - total));
  const dueAfter = money2(Math.max(0, netAfter - info.paid));
  const excess = isDebit ? 0 : money2(Math.max(0, info.paid - netAfter) - info.excess);   // only the extra this credit note creates
  return { record, isDebit, mode, taxable: money2(C.taxable), gst: money2(C.total - C.taxable), total, info, already, debitedBefore, dueAfter, excess: Math.max(0, excess), maxCredit: isDebit ? Infinity : money2(worth) };
}

function cnSummaryHTML() {
  const f = cnFigures();
  if (!f) return '';
  const row = (label, value, cls = '') => `<div class="${cls}"><span>${label}</span><b>${value}</b></div>`;
  return `<div class="cn-summary">
      <div class="cn-sum-card is-credit">${row('Taxable value', rs(f.taxable))}${cnTaxWord(f.record) ? row(esc(cnTaxWord(f.record)), rs(f.gst)) : ''}${row(f.isDebit ? 'Debit note total' : 'Credit note total', rs(f.total), 'is-total')}</div>
      <div class="cn-sum-card">${row('Invoice total', rs(f.record.total))}${f.already ? row('Earlier credit notes', `−${rs(f.already)}`) : ''}${f.debitedBefore ? row('Earlier debit notes', `+${rs(f.debitedBefore)}`) : ''}${row('Received', rs(f.info.paid))}${row('Balance due after this', f.dueAfter > 0 ? rs(f.dueAfter) : 'Nil', f.dueAfter > 0 ? 'is-due' : 'is-nil')}</div>
    </div>
    ${f.excess > 0 ? `<div class="cn-excess">
      <div class="cn-excess-head">The customer has paid <b>${rs(f.excess)}</b> more than the invoice is now worth.</div>
      <label class="cn-radio"><input type="radio" name="cnExcess" value="credit" ${cnDraft.excess === 'credit' ? 'checked' : ''}> Keep it as the customer's credit <small>(use it to pay another invoice)</small></label>
      <label class="cn-radio"><input type="radio" name="cnExcess" value="refund" ${cnDraft.excess === 'refund' ? 'checked' : ''}> Refund ${rs(f.excess)} now</label>
      ${cnDraft.excess === 'refund' ? `<div class="profile-drawer-grid cn-refund-grid">
        <label class="customer-drawer-field">Refunded by<select class="form-select" name="cnRefundMode">${PAYMENT_MODES.map(([k, l]) => `<option value="${k}" ${k === cnDraft.refundMode ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <label class="customer-drawer-field">Reference no.<input class="form-control" name="cnRefundRef" maxlength="60" autocomplete="off" value="${esc(cnDraft.refundRef)}" placeholder="Optional"></label>
      </div>` : ''}
    </div>` : ''}`;
}

function cnLinesHTML(record) {
  const isDebit = cnDraft.kind === 'debit';
  const [, , mode] = cnReason(cnDraft.reason, cnDraft.kind);
  const lines = creditableLines(record);
  const tw = cnTaxWord(record);   // 'GST', your fee's name, or '' for a plain bill
  const before = tw ? ` before ${esc(tw)}` : '';
  const rows = lines.map(l => {
    if (mode === 'return') {
      const v = cnDraft.qty[l.i] ?? '';
      return `<tr class="${l.qtyLeft <= 0 ? 'is-done' : ''}"><td><b>${esc(l.name)}</b><div class="cn-sub">${rs(l.unitValue)} per ${esc(l.unit || 'unit')}${before}${tw ? ` · ${esc(tw)} ${l.gst}%` : ''}</div></td>
        <td class="text-end">${qtyText(l.sold)} ${esc(l.unit)}${l.returnedQty ? `<div class="cn-sub">${qtyText(l.returnedQty)} returned earlier</div>` : ''}</td>
        <td class="text-end"><input class="form-control form-control-sm cn-input" inputmode="decimal" autocomplete="off" data-cn-qty="${l.i}" value="${esc(v)}" placeholder="0" ${l.qtyLeft <= 0 ? 'disabled' : ''} aria-label="Quantity returned: ${esc(l.name)}"><div class="cn-sub">max ${qtyText(l.qtyLeft)}</div></td></tr>`;
    }
    const v = cnDraft.amt[l.i] ?? '';
    return `<tr class="${!isDebit && l.valueLeft <= 0 ? 'is-done' : ''}"><td><b>${esc(l.name)}</b><div class="cn-sub">${tw ? `${esc(tw)} ${l.gst}%` : ''}</div></td>
      <td class="text-end">${rs(l.value)}${!isDebit && l.creditedValue ? `<div class="cn-sub">${rs(l.creditedValue)} credited earlier</div>` : ''}</td>
      <td class="text-end"><input class="form-control form-control-sm cn-input" inputmode="decimal" autocomplete="off" data-cn-amt="${l.i}" value="${esc(v)}" placeholder="0.00" ${!isDebit && l.valueLeft <= 0 ? 'disabled' : ''} aria-label="Amount to ${isDebit ? 'add' : 'credit'}${before}: ${esc(l.name)}">${isDebit ? '' : `<div class="cn-sub">max ${rs(l.valueLeft)}</div>`}</td></tr>`;
  }).join('');
  return `<table class="table table-sm cn-lines"><thead><tr><th>Item</th><th class="text-end">${mode === 'return' ? 'Sold' : `Billed${before ? ` (${before.trim()})` : ''}`}</th><th class="text-end cn-col-input">${mode === 'return' ? 'Qty returned' : `${isDebit ? 'Add' : 'Credit'}${before ? ` (${before.trim()})` : ''}`}</th></tr></thead><tbody>${rows}</tbody></table>
    ${mode === 'return' ? `<label class="cn-check"><input type="checkbox" class="form-check-input" name="cnRestock" ${cnDraft.restock ? 'checked' : ''}> Put the returned items back in stock</label>` : (tw === 'GST' ? `<p class="cn-hint">Enter the amount to ${isDebit ? 'add to' : 'take off'} each item, before GST. The GST on it is worked out at the item\'s rate.</p>` : `<p class="cn-hint">Enter the amount to ${isDebit ? 'add to' : 'take off'} each item${before}.${tw ? ` The ${esc(tw)} on it is worked out at the item\'s rate.` : ''}</p>`)}`;
}

function renderCreditNoteDrawer() {
  const body = $('#creditNoteBody');
  const record = archivedInvoices[cnDraft.index];
  const kind = cnDraft.kind, word = cnWord(kind), Word = kind === 'debit' ? 'Debit note' : 'Credit note';
  const customers = [...new Map(creditableInvoices('', kind).map(({ record: r }) => [String(r.customerName || '').trim().toLowerCase(), r.customerName])).values()].sort((a, b) => String(a).localeCompare(String(b)));
  const invoices = cnDraft.customer ? creditableInvoices(cnDraft.customer, kind) : [];
  const pick = cnDraft.fixed ? '' : `<div class="profile-drawer-grid">
      <label class="customer-drawer-field">Customer<select class="form-select" name="cnCustomer"><option value="">Choose a customer…</option>${customers.map(name => `<option value="${esc(name)}" ${String(name).toLowerCase() === String(cnDraft.customer).toLowerCase() ? 'selected' : ''}>${esc(name || '(no customer)')}</option>`).join('')}</select></label>
      <label class="customer-drawer-field">Against invoice<select class="form-select" name="cnInvoice" ${cnDraft.customer ? '' : 'disabled'}><option value="">${cnDraft.customer ? (invoices.length ? 'Choose the invoice…' : (kind === 'debit' ? 'No saved invoice' : 'No invoice left to credit')) : 'Choose the customer first'}</option>${invoices.map(({ record: r, index }) => `<option value="${index}" ${index === cnDraft.index ? 'selected' : ''}>${esc(r.invoiceNo)} · ${esc(dt(r.invoiceDate))} · ${rs(r.total)}</option>`).join('')}</select></label>
    </div>${customers.length ? '' : `<p class="cn-hint">There are no saved invoices to ${kind === 'debit' ? 'add to' : 'credit'} yet.</p>`}`;
  $('#creditNoteIntro').textContent = record ? `Against invoice ${record.invoiceNo} (${dt(record.invoiceDate)}) · ${record.customerName || 'No customer'}` : `Choose the invoice this ${word} is for.`;
  $('#creditNoteSubmit').disabled = !record;
  if (!record) { body.innerHTML = pick; return; }
  body.innerHTML = `${pick}
    <div class="profile-drawer-grid">
      <label class="customer-drawer-field">${Word} date<input class="form-control" type="date" name="cnDate" value="${esc(cnDraft.date)}" min="${esc(record.invoiceDate || '')}"></label>
      <label class="customer-drawer-field">Reason<select class="form-select" name="cnReason">${(kind === 'debit' ? SALE_DN_REASONS : CN_REASONS).map(([k, l]) => `<option value="${k}" ${k === cnDraft.reason ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    </div>
    ${cnDeadlineHTML()}
    ${cnBuyerHTML()}
    <div class="cn-lines-wrap">${cnLinesHTML(record)}</div>
    <div id="cnSummary">${cnSummaryHTML()}</div>
    <label class="customer-drawer-field cn-note">Note <small class="text-muted">(optional, printed on the ${word})</small><input class="form-control" name="cnNote" maxlength="200" autocomplete="off" value="${esc(cnDraft.note)}"></label>
    <div class="customer-drawer-error" id="creditNoteError" role="alert" hidden></div>`;
}

function openCreditNoteDrawer(index = -1, kind = 'credit') {
  if (!invoiceCsvHandle) { showToast(`Connect your data folder first. ${kind === 'debit' ? 'Debit' : 'Credit'} notes are saved in invoices.csv.`, { type: 'error' }); return; }
  const record = archivedInvoices[index];
  if (record && record.status !== 'saved') return;
  if (kind === 'credit' && record && money2(record.total) + debitedTotal(record.invoiceNo) - creditedTotal(record.invoiceNo) <= 0.009) { showToast(`Invoice ${record.invoiceNo} is already fully credited.`, { type: 'info' }); return; }
  cnDraft = newCnDraft(index, kind);
  cnLateOK = false;
  $('#creditNoteTitle').textContent = kind === 'debit' ? 'New debit note' : 'New credit note';
  $('#creditNoteSubmit').textContent = kind === 'debit' ? 'Save debit note' : 'Save credit note';
  if (record && record.invoiceDate > cnDraft.date) cnDraft.date = record.invoiceDate;
  cnTrigger = document.activeElement;
  renderCreditNoteDrawer();
  const drawer = $('#creditNoteDrawer');
  drawer.inert = false;
  drawer.setAttribute('aria-hidden', 'false');
  drawer.classList.add('is-open');
  const backdrop = $('#creditNoteBackdrop');
  backdrop.hidden = false;
  requestAnimationFrame(() => backdrop.classList.add('is-open'));
  setTimeout(() => $('#creditNoteBody [data-cn-qty]:not([disabled]), #creditNoteBody [name="cnCustomer"]')?.focus(), 260);
}

function closeCreditNoteDrawer() {
  const drawer = $('#creditNoteDrawer');
  if (!drawer?.classList.contains('is-open')) return;
  drawer.classList.remove('is-open');
  drawer.inert = true;
  drawer.setAttribute('aria-hidden', 'true');
  const backdrop = $('#creditNoteBackdrop');
  backdrop.classList.remove('is-open');
  backdrop.hidden = true;
  if (cnTrigger?.isConnected) cnTrigger.focus();
  cnTrigger = null;
  cnDraft = null;
}

function showCreditNoteError(message, field) {
  const box = $('#creditNoteError');
  if (box) { box.textContent = message; box.hidden = false; }
  if (field) { field.classList.add('is-invalid'); field.focus(); }
}

async function saveCreditNote() {
  const record = archivedInvoices[cnDraft?.index];
  if (!record) return;
  $('#creditNoteBody').querySelectorAll('.is-invalid').forEach(el => el.classList.remove('is-invalid'));
  const isDebit = cnDraft.kind === 'debit', word = cnWord(cnDraft.kind);
  const [, , mode] = cnReason(cnDraft.reason, cnDraft.kind);
  const date = cnDraft.date;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return showCreditNoteError(`Choose the ${word} date.`, $('[name="cnDate"]'));
  if (record.invoiceDate && date < record.invoiceDate) return showCreditNoteError(`The ${word} date is before the invoice date (${dt(record.invoiceDate)}).`, $('[name="cnDate"]'));
  const lockedDate = filedBlockMessage(date, `a ${word} dated in it`);
  if (lockedDate) return showCreditNoteError(lockedDate, $('[name="cnDate"]'));
  const lines = creditableLines(record);
  for (const l of isDebit ? [] : lines) {
    if (mode === 'return' && (cnDraft.qty[l.i] || 0) > l.qtyLeft + 0.0001) return showCreditNoteError(`${l.name}: only ${qtyText(l.qtyLeft)} ${l.unit} can be returned.`, $(`[data-cn-qty="${l.i}"]`));
    if (mode === 'amount' && (cnDraft.amt[l.i] || 0) > l.valueLeft + 0.001) return showCreditNoteError(`${l.name}: at most ${rs(l.valueLeft)} can be credited.`, $(`[data-cn-amt="${l.i}"]`));
  }
  const f = cnFigures();
  if (!(f.total > 0)) return showCreditNoteError(mode === 'return' ? 'Enter the quantity returned for at least one item.' : isDebit ? 'Enter the amount to add for at least one item.' : 'Enter the amount to credit for at least one item.', $(mode === 'return' ? '[data-cn-qty]:not([disabled])' : '[data-cn-amt]:not([disabled])'));
  if (!isDebit && f.total > f.maxCredit + 0.01) return showCreditNoteError(`The credit note (${rs(f.total)}) is more than what is left on the invoice (${rs(f.maxCredit)}).`);
  if (!isDebit && creditNoteIsLate(record.invoiceDate, date) && !cnLateOK) {
    confirmDestructiveAction({ title: 'This credit note is past its deadline', message: `It is dated after ${creditNoteDeadlineText(record.invoiceDate)}, the last date for a credit note against invoice ${record.invoiceNo} (section 34(2)). After that date a credit note cannot reduce your tax. Save it anyway?`, confirmLabel: 'Save anyway', action: () => { cnLateOK = true; saveCreditNote(); } });
    return;
  }
  if (cnNeedsTaxReturned() && !cnDraft.taxReturned) return showCreditNoteError('Say whether the GST on this note was given back to the buyer.', $('[name="cnTaxReturned"]'));
  const no = isDebit ? nextSalesDebitNoteNumber(date) : nextCreditNoteNumber(date);
  const refund = f.excess > 0 && cnDraft.excess === 'refund' ? { amount: f.excess, mode: cnDraft.refundMode, reference: cnDraft.refundRef.trim(), date } : null;
  const snapshot = buildCreditNoteSnapshot(record, { ...cnDraft, no, refund });
  const total = money2(snapshotCalc(snapshot).total);
  const creditNote = { invoiceNo: no, customerName: record.customerName, total, invoiceDate: date, status: isDebit ? 'debitnote' : 'creditnote', snapshot };
  const button = $('#creditNoteSubmit');
  button.disabled = true;
  try {
    await persistInvoiceArchive([...archivedInvoices, creditNote]);
    noteInvoiceNumberUsed(no);
    if (refund) rememberPayMode(refund.mode);
    const after = invoicePaymentState(record);
    closeCreditNoteDrawer();
    if (typeof archivePreviewInvoice !== 'undefined' && archivePreviewInvoice) leaveArchivePreview();
    archiveTab = isDebit ? 'debitnote' : 'creditnote';
    openEditor('invoiceArchive');
    if (isDebit) showToast(`Debit note ${no} saved: ${rs(total)} added to ${record.invoiceNo}.${after.due > 0 ? ` Balance due now ${rs(after.due)}.` : ''}`, { type: 'success', duration: 8000 });
    else showToast(`Credit note ${no} saved: ${rs(total)} against ${record.invoiceNo}.${refund ? ` Refund of ${rs(refund.amount)} recorded.` : f.excess > 0 ? ` ${rs(f.excess)} kept as ${record.customerName || 'the customer'}'s credit.` : after.due > 0 ? ` Balance due now ${rs(after.due)}.` : ''}`, { type: 'success', duration: 8000 });
  } catch (error) {
    console.error('Could not save the note.', error);
    showCreditNoteError(error.message || 'Could not save the note.');
  } finally {
    button.disabled = false;
  }
}

// Read every field of the drawer into the draft (the boxes keep their own text while typing).
function readCnField(t) {
  if (t.name === 'cnCustomer') { cnDraft.customer = t.value; cnDraft.index = -1; cnDraft.qty = {}; cnDraft.amt = {}; renderCreditNoteDrawer(); return; }
  if (t.name === 'cnInvoice') { cnDraft.index = t.value === '' ? -1 : Number(t.value); cnDraft.qty = {}; cnDraft.amt = {}; const r = archivedInvoices[cnDraft.index]; if (r && r.invoiceDate > cnDraft.date) cnDraft.date = r.invoiceDate; renderCreditNoteDrawer(); return; }
  if (t.name === 'cnReason') {
    const was = cnReason(cnDraft.reason, cnDraft.kind)[2];
    cnDraft.reason = t.value;
    if (cnReason(t.value, cnDraft.kind)[2] !== was) { cnDraft.qty = {}; cnDraft.amt = {}; }
    cnDraft.restock = t.value !== 'damaged';
    renderCreditNoteDrawer();
    return;
  }
  if (t.name === 'cnDate') { cnDraft.date = t.value; cnLateOK = false; const box = $('#cnDeadline'); if (box) box.outerHTML = cnDeadlineHTML(); return; }
  if (t.name === 'cnTaxReturned') { cnDraft.taxReturned = t.value; const box = $('#cnBuyer'); if (box) box.outerHTML = cnBuyerHTML(); return; }
  if (t.name === 'cnRestock') { cnDraft.restock = t.checked; return; }
  if (t.name === 'cnExcess') { cnDraft.excess = t.value; $('#cnSummary').innerHTML = cnSummaryHTML(); return; }
  if (t.name === 'cnRefundMode') { cnDraft.refundMode = t.value; return; }
  if (t.name === 'cnRefundRef') { cnDraft.refundRef = t.value; return; }
  if (t.name === 'cnNote') { cnDraft.note = t.value; }
}

document.addEventListener('input', e => {
  const t = e.target;
  if (!cnDraft || !t.closest?.('#creditNoteDrawer')) return;
  if (t.matches('[data-cn-qty], [data-cn-amt]')) {
    const clean = t.value.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1').replace(/^(\d+\.\d{2}).+$/, '$1');
    if (clean !== t.value) t.value = clean;
    t.classList.remove('is-invalid');
    if (t.dataset.cnQty !== undefined) cnDraft.qty[t.dataset.cnQty] = Number(clean) || 0;
    else cnDraft.amt[t.dataset.cnAmt] = money2(clean);
    $('#cnSummary').innerHTML = cnSummaryHTML();
    return;
  }
  if (['cnRefundRef', 'cnNote'].includes(t.name)) readCnField(t);
});
document.addEventListener('change', e => {
  const t = e.target;
  if (!cnDraft || !t.closest?.('#creditNoteDrawer') || t.matches('[data-cn-qty], [data-cn-amt]')) return;
  readCnField(t);
});
document.addEventListener('click', e => {
  const open = e.target.closest?.('[data-credit-note-new]');
  if (open) { openCreditNoteDrawer(open.dataset.creditNoteNew === '' ? -1 : Number(open.dataset.creditNoteNew)); return; }
  const openDebit = e.target.closest?.('[data-debit-note-new]');
  if (openDebit) { openCreditNoteDrawer(openDebit.dataset.debitNoteNew === '' ? -1 : Number(openDebit.dataset.debitNoteNew), 'debit'); return; }
  if (e.target.closest?.('#btnDebitNoteFromInvoice') && archivePreviewInvoice) {
    const index = archivedInvoices.indexOf(archivePreviewInvoice);
    if (index >= 0) openCreditNoteDrawer(index, 'debit');
    return;
  }
  if (e.target.closest?.('#btnCreditNoteFromInvoice') && archivePreviewInvoice) {
    const index = archivedInvoices.indexOf(archivePreviewInvoice);
    if (index >= 0) openCreditNoteDrawer(index);
    return;
  }
  if (e.target.closest?.('[data-cn-close]')) closeCreditNoteDrawer();
});
document.addEventListener('submit', e => {
  if (e.target.id !== 'creditNoteForm') return;
  e.preventDefault();
  saveCreditNote();
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && $('#creditNoteDrawer')?.classList.contains('is-open')) { e.stopPropagation(); closeCreditNoteDrawer(); }
}, true);

/* ---------- cancelling an invoice ----------
   For an invoice that should not have existed (entered by mistake, wrong customer, sale did not happen, duplicate).
   The record stays in invoices.csv with the status "cancelled", so its number is never used again (GST does not allow
   gaps in the series). A cancelled invoice is left out of stock, sales, GST, receivables and statements, and prints with a
   CANCELLED stamp. Payments recorded on it are removed (customer credit used on it goes back to the customer).
   An invoice that has credit notes cannot be cancelled. A cancelled invoice can be restored. */
const NOTE_CANCEL_REASONS = ['Made by mistake', 'Wrong invoice picked', 'Wrong amount', 'Not needed any more', 'Other'];
const CANCEL_REASONS = ['Entered by mistake', 'Wrong customer or details', 'The sale did not happen', 'Duplicate invoice', 'Other'];
const CANCELLED_STAMP = { text: 'CANCELLED', label: 'Cancelled', cls: 'is-cancelled' };
const isCancelledRecord = record => record?.status === 'cancelled';
let cancelIndex = -1;
let cancelTrigger = null;

// Why a credit / debit note cannot be cancelled or restored right now ('' when it can).
function noteChangeBlock(record, cancel) {
  const word = record.status === 'debitnote' ? 'debit note' : 'credit note';
  const lock = filedBlockMessage(record.invoiceDate, `${cancel ? 'cancelling' : 'restoring'} this ${word}`);
  if (lock) return lock;
  const index = archivedInvoices.indexOf(record);
  if (record.status === 'creditnote' && cancel) {
    if (refundedOn(record) > 0) return `A refund of ${rs(refundedOn(record))} was paid on credit note ${record.invoiceNo}, so it cannot be cancelled.`;
    const keep = record.snapshot.cancelled;
    record.snapshot.cancelled = { date: todayISO() };
    const left = customerCreditRaw(record.customerName);
    if (keep) record.snapshot.cancelled = keep; else delete record.snapshot.cancelled;
    if (left < -0.005) return `The customer has already used credit from ${record.invoiceNo} on another invoice. Take that credit off first, then cancel this credit note.`;
  }
  if (record.status === 'creditnote' && !cancel) {
    const inv = archivedInvoices.find(r => r.status === 'saved' && invoiceKey(r.invoiceNo) === invoiceKey(record.snapshot?.creditNote?.against));
    if (!inv) return `The invoice ${record.snapshot?.creditNote?.against || ''} is not a saved invoice any more, so this credit note cannot be restored.`;
    if (money2(record.total) > money2(inv.total) + debitedTotal(inv.invoiceNo) - creditedTotal(inv.invoiceNo) + 0.009) return `Invoice ${inv.invoiceNo} has since been credited again, so ${record.invoiceNo} is more than what is left on it.`;
  }
  if (record.status === 'debitnote' && !cancel) {
    const inv = archivedInvoices.find(r => r.status === 'saved' && invoiceKey(r.invoiceNo) === invoiceKey(record.snapshot?.debitNote?.against));
    if (!inv) return `The invoice ${record.snapshot?.debitNote?.against || ''} is not a saved invoice any more, so this debit note cannot be restored.`;
  }
  return '';
}

function cancelDrawerHTML() {
  const record = archivedInvoices[cancelIndex];
  if (!record) return;
  if (isNoteRecord(record)) {
    const debit = record.status === 'debitnote', word = debit ? 'debit note' : 'credit note';
    const against = (debit ? record.snapshot?.debitNote : record.snapshot?.creditNote)?.against || '';
    $('#cancelInvoiceTitle').textContent = `Cancel ${word} ${record.invoiceNo}`;
    $('#cancelInvoiceIntro').textContent = `${record.customerName || 'No customer'} · ${dt(record.invoiceDate)} · ${rs(record.total)} · against ${against}`;
    $('#cancelInvoiceSubmit').hidden = false;
    $('#cancelInvoiceSubmit').textContent = `Cancel ${word}`;
    const keep = document.querySelector('#cancelInvoiceForm [data-cancel-close]'); if (keep) keep.textContent = 'Keep note';
    $('#cancelInvoiceBody').innerHTML = `
      <div class="cancel-block">
        <b>What happens</b>
        <ul>
          <li>The number <b>${esc(record.invoiceNo)}</b> stays in your series, marked <b>CANCELLED</b>. It is never used again.</li>
          <li>It is left out of sales, GST, money owed and the customer's statement.</li>
          <li>Invoice <b>${esc(against)}</b> goes back to the amount it had without this ${word}.</li>
          ${!debit && record.snapshot?.creditNote?.restock ? '<li>The goods it put back in stock are taken out of stock again.</li>' : ''}
          <li>You can restore it later if you cancel it by mistake.</li>
        </ul>
      </div>
      <div class="profile-drawer-grid">
        <label class="customer-drawer-field" style="grid-column: 1 / -1">Reason<select class="form-select" name="cancelReason">${NOTE_CANCEL_REASONS.map(r => `<option>${r}</option>`).join('')}</select></label>
        <label class="customer-drawer-field" style="grid-column: 1 / -1">Note <small class="text-muted">(optional)</small><input class="form-control" name="cancelNote" maxlength="200" autocomplete="off"></label>
      </div>
      <div class="customer-drawer-error" id="cancelInvoiceError" role="alert" hidden></div>`;
    return;
  }
  $('#cancelInvoiceSubmit').textContent = 'Cancel invoice';
  const keepBtn = document.querySelector('#cancelInvoiceForm [data-cancel-close]'); if (keepBtn) keepBtn.textContent = 'Keep invoice';
  const notes = [...creditNotesFor(record.invoiceNo), ...debitNotesFor(record.invoiceNo)];
  const rows = paymentsForInvoice(record.invoiceNo);
  const money = rows.filter(p => p.mode !== 'credit'), credit = rows.filter(p => p.mode === 'credit');
  const sum = list => money2(list.reduce((s, p) => s + money2(p.amount), 0));
  $('#cancelInvoiceTitle').textContent = `Cancel invoice ${record.invoiceNo}`;
  $('#cancelInvoiceIntro').textContent = `${record.customerName || 'No customer'} · ${dt(record.invoiceDate)} · ${rs(record.total)}`;
  $('#cancelInvoiceSubmit').hidden = notes.length > 0;
  if (notes.length) {
    $('#cancelInvoiceBody').innerHTML = `<div class="cancel-block is-stop"><b>This invoice cannot be cancelled.</b> It has credit or debit note${notes.length === 1 ? '' : 's'} ${notes.map(n => esc(n.invoiceNo)).join(', ')}. Delete ${notes.length === 1 ? 'it' : 'them'} first (Credit Notes or Debit Notes tab), or keep the invoice.</div>`;
    return;
  }
  $('#cancelInvoiceBody').innerHTML = `
    <div class="cancel-block">
      <b>What happens</b>
      <ul>
        <li>The number <b>${esc(record.invoiceNo)}</b> stays in your series, marked <b>CANCELLED</b>. It is never used again.</li>
        <li>It is left out of sales, GST, money owed and the customer's statement.</li>
        <li>The items on it go back into stock.</li>
        <li>You can restore it later if you cancel it by mistake (its payments come back too).</li>
      </ul>
    </div>
    ${money.length ? `<div class="cancel-block is-warn"><b>Payments recorded on this invoice (${rs(sum(money))}) will be removed:</b><ul>${money.map(p => `<li>${rs(p.amount)} · ${esc(dt(p.date))} · ${esc(payModeLabel(p.mode))}${p.reference ? ` · Ref. ${esc(p.reference)}` : ''}</li>`).join('')}</ul>Return this money to the customer if you received it.</div>` : ''}
    ${credit.length ? `<div class="cancel-block"><b>${rs(sum(credit))}</b> of customer credit used on this invoice goes back to ${esc(record.customerName || 'the customer')}'s credit.</div>` : ''}
    <div class="cancel-block is-gst">If this invoice was already sent to the customer or reported in GSTR-1, issue a <button type="button" class="btn btn-link p-0 align-baseline" data-cancel-to-cn>credit note</button> for the full amount instead.</div>
    <div class="profile-drawer-grid">
      <label class="customer-drawer-field" style="grid-column: 1 / -1">Reason<select class="form-select" name="cancelReason">${CANCEL_REASONS.map(r => `<option>${r}</option>`).join('')}</select></label>
      <label class="customer-drawer-field" style="grid-column: 1 / -1">Note <small class="text-muted">(optional)</small><input class="form-control" name="cancelNote" maxlength="200" autocomplete="off"></label>
    </div>
    <div class="customer-drawer-error" id="cancelInvoiceError" role="alert" hidden></div>`;
}

function openCancelInvoice(index) {
  const record = archivedInvoices[index];
  if (!record || !(record.status === 'saved' || (isNoteRecord(record) && !isNoteCancelled(record)))) return;
  const lock = isNoteRecord(record) ? noteChangeBlock(record, true) : filedBlockMessage(record.invoiceDate, 'cancelling it');
  if (lock) { showToast(lock, { type: 'error', duration: 10000 }); return; }
  if (!invoiceCsvHandle) { showToast('Connect your data folder first.', { type: 'error' }); return; }
  cancelIndex = index;
  cancelTrigger = document.activeElement;
  cancelDrawerHTML();
  const drawer = $('#cancelInvoiceDrawer');
  drawer.inert = false;
  drawer.setAttribute('aria-hidden', 'false');
  drawer.classList.add('is-open');
  const backdrop = $('#cancelInvoiceBackdrop');
  backdrop.hidden = false;
  requestAnimationFrame(() => backdrop.classList.add('is-open'));
}
function closeCancelInvoice() {
  const drawer = $('#cancelInvoiceDrawer');
  if (!drawer?.classList.contains('is-open')) return;
  drawer.classList.remove('is-open');
  drawer.inert = true;
  drawer.setAttribute('aria-hidden', 'true');
  const backdrop = $('#cancelInvoiceBackdrop');
  backdrop.classList.remove('is-open');
  backdrop.hidden = true;
  if (cancelTrigger?.isConnected) cancelTrigger.focus();
  cancelTrigger = null;
  cancelIndex = -1;
}

// Cancel (or restore) one record: everything else follows from its status.
async function setInvoiceCancelled(index, cancel, details = {}) {
  const record = archivedInvoices[index];
  if (!record) return false;
  const lock = filedBlockMessage(record.invoiceDate, cancel ? 'cancelling this invoice' : 'restoring this invoice');
  if (lock) throw new Error(lock);
  const key = invoiceKey(record.invoiceNo);
  const removed = payments.filter(p => invoiceKey(p.invoiceNo) === key);
  const kept = record.snapshot?.cancelled?.payments || [];   // the payments taken off when it was cancelled
  const updated = { ...record, status: cancel ? 'cancelled' : 'saved', snapshot: { ...record.snapshot } };
  updated.snapshot.audit = [...(record.snapshot?.audit || []), { action: cancel ? 'Cancelled' : 'Restored', date: todayISO(), reason: cancel ? (details.reason || 'Other') : '' }];   // the history stays when an invoice is restored
  if (cancel) updated.snapshot.cancelled = { date: todayISO(), reason: details.reason || 'Other', note: details.note || '', payments: structuredClone(removed) };
  else delete updated.snapshot.cancelled;
  const list = archivedInvoices.map((r, i) => (i === index ? updated : r));
  await persistInvoiceArchive(list);   // stock follows: a cancelled invoice no longer uses stock
  if (!paymentsHandle) return true;
  if (cancel && removed.length) await persistPayments(payments.filter(p => invoiceKey(p.invoiceNo) !== key));
  if (!cancel && kept.length) {
    // Put the same payments back. Customer credit only as far as the customer still has it (it may have been used since).
    let credit = customerCreditAvailable(record.customerName);
    const back = [];
    kept.forEach(p => {
      if (p.mode !== 'credit') { back.push(p); return; }
      const amount = money2(Math.min(money2(p.amount), credit));
      if (amount > 0) { back.push({ ...p, amount }); credit = money2(credit - amount); }
    });
    if (back.length) await persistPayments([...payments.filter(p => !back.some(b => b.id === p.id)), ...back]);
  }
  return true;
}

// Cancel (or restore) a credit or debit note.
async function setNoteCancelled(index, cancel, details = {}) {
  const record = archivedInvoices[index];
  if (!isNoteRecord(record)) return false;
  const block = noteChangeBlock(record, cancel);
  if (block) throw new Error(block);
  const updated = { ...record, snapshot: { ...record.snapshot } };
  if (cancel) updated.snapshot.cancelled = { date: todayISO(), reason: details.reason || 'Other', note: details.note || '' };
  else delete updated.snapshot.cancelled;
  updated.snapshot.audit = [...(record.snapshot?.audit || []), { action: cancel ? 'Cancelled' : 'Restored', date: todayISO(), reason: cancel ? (details.reason || 'Other') : '' }];
  await persistInvoiceArchive(archivedInvoices.map((r, i) => (i === index ? updated : r)));   // stock follows
  return true;
}

async function confirmCancelInvoice() {
  const record = archivedInvoices[cancelIndex];
  if (!record) return;
  if (isNoteRecord(record)) {
    const reason = $('[name="cancelReason"]')?.value || 'Other', note = String($('[name="cancelNote"]')?.value || '').trim();
    const button = $('#cancelInvoiceSubmit');
    button.disabled = true;
    try {
      const index = cancelIndex;
      await setNoteCancelled(index, true, { reason, note });
      closeCancelInvoice();
      if (archivePreviewInvoice) leaveArchivePreview();
      archiveTab = record.status;
      openEditor('invoiceArchive');
      showToast(`${record.status === 'debitnote' ? 'Debit' : 'Credit'} note ${record.invoiceNo} was cancelled.`, { type: 'success', duration: 7000 });
    } catch (error) {
      console.error('Could not cancel the note.', error);
      const box = $('#cancelInvoiceError');
      if (box) { box.textContent = error.message || 'Could not cancel the note.'; box.hidden = false; }
    } finally {
      button.disabled = false;
    }
    return;
  }
  const reason = $('[name="cancelReason"]')?.value || 'Other';
  const note = String($('[name="cancelNote"]')?.value || '').trim();
  const button = $('#cancelInvoiceSubmit');
  button.disabled = true;
  try {
    const index = cancelIndex;
    await setInvoiceCancelled(index, true, { reason, note });
    closeCancelInvoice();
    if (archivePreviewInvoice) leaveArchivePreview();
    archiveTab = 'saved';
    openEditor('invoiceArchive');
    showToast(`Invoice ${record.invoiceNo} was cancelled. Its items are back in stock.`, { type: 'success', duration: 7000 });
  } catch (error) {
    console.error('Could not cancel the invoice.', error);
    const box = $('#cancelInvoiceError');
    if (box) { box.textContent = error.message || 'Could not cancel the invoice.'; box.hidden = false; }
  } finally {
    button.disabled = false;
  }
}

async function restoreCancelledInvoice(index) {
  const record = archivedInvoices[index];
  if (isNoteCancelled(record)) {
    try {
      await setNoteCancelled(index, false);
      if (archivePreviewInvoice) leaveArchivePreview();
      archiveTab = record.status;
      openEditor('invoiceArchive');
      showToast(`${record.status === 'debitnote' ? 'Debit' : 'Credit'} note ${record.invoiceNo} was restored.`, { type: 'success', duration: 7000 });
    } catch (error) {
      console.error('Could not restore the note.', error);
      showToast(error.message || 'Could not restore the note.', { type: 'error', duration: 10000 });
    }
    return;
  }
  if (!isCancelledRecord(record)) return;
  try {
    await setInvoiceCancelled(index, false);
    if (archivePreviewInvoice) leaveArchivePreview();
    archiveTab = 'saved';
    openEditor('invoiceArchive');
    const back = record.snapshot?.cancelled?.payments?.length || 0;
    showToast(`Invoice ${record.invoiceNo} was restored${back ? ' with its payments' : ''}. Its items are taken from stock again.`, { type: 'success', duration: 7000 });
  } catch (error) {
    console.error('Could not restore the invoice.', error);
    showToast(error.message || 'Could not restore the invoice.', { type: 'error' });
  }
}

document.addEventListener('click', e => {
  if (e.target.closest?.('#btnCancelInvoice') && archivePreviewInvoice) { openCancelInvoice(archivedInvoices.indexOf(archivePreviewInvoice)); return; }
  if (e.target.closest?.('#btnRestoreInvoice') && archivePreviewInvoice) { restoreCancelledInvoice(archivedInvoices.indexOf(archivePreviewInvoice)); return; }
  if (e.target.closest?.('[data-cancel-close]')) { closeCancelInvoice(); return; }
  if (e.target.closest?.('[data-cancel-to-cn]')) { const index = cancelIndex; closeCancelInvoice(); openCreditNoteDrawer(index); return; }
});
document.addEventListener('submit', e => {
  if (e.target.id !== 'cancelInvoiceForm') return;
  e.preventDefault();
  confirmCancelInvoice();
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && $('#cancelInvoiceDrawer')?.classList.contains('is-open')) { e.stopPropagation(); closeCancelInvoice(); }
}, true);

/* ---------- earlier versions of an invoice that was saved over (View drawer) ---------- */
document.addEventListener('change', e => {
  const pick = e.target.closest?.('[data-preview-version]');
  if (!pick || !archivePreviewInvoice) return;
  const record = archivePreviewInvoice;
  const version = pick.value === '' ? null : record.snapshot?.history?.[Number(pick.value)];
  const base = structuredClone(version ? version.snapshot : record.snapshot);
  delete base.history;
  if (version) {   // pictures come from the current version
    base.seller = { ...(base.seller || {}), logo: record.snapshot?.seller?.logo ?? null };
    base.sign = { ...(base.sign || {}), sig: record.snapshot?.sign?.sig ?? null };
  }
  S = normalizeTerms(base);
  renderInto($('#archivePreviewSheets'));
  requestAnimationFrame(() => requestAnimationFrame(fitInvoicePreview));
  const note = $('[data-preview-version-note]');
  if (note) note.hidden = !version;
  ['#btnCreditNoteFromInvoice', '#btnDebitNoteFromInvoice', '#btnCancelInvoice'].forEach(id => { const b = $(id); if (b) b.hidden = Boolean(version) || record.status !== 'saved'; });
});
