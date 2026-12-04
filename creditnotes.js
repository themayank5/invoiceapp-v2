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

const isCreditNoteRecord = record => record?.status === 'creditnote';
const cnReason = key => CN_REASONS.find(([k]) => k === key) || CN_REASONS[0];

// Credit notes issued against an invoice, oldest first.
function creditNotesFor(invoiceNo) {
  const key = invoiceKey(invoiceNo);
  if (!key) return [];
  return archivedInvoices.filter(r => isCreditNoteRecord(r) && invoiceKey(r.snapshot?.creditNote?.against) === key)
    .sort((a, b) => String(a.invoiceDate).localeCompare(String(b.invoiceDate)));
}
const creditedTotal = invoiceNo => money2(creditNotesFor(invoiceNo).reduce((sum, r) => sum + money2(r.total), 0));
const refundedOn = record => money2(record?.snapshot?.creditNote?.refund?.amount);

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
function creditableInvoices(customerName) {
  const name = String(customerName || '').trim().toLowerCase();
  return archivedInvoices.map((record, index) => ({ record, index }))
    .filter(({ record }) => record.status === 'saved' && (!name || String(record.customerName || '').trim().toLowerCase() === name))
    .filter(({ record }) => money2(record.total) - creditedTotal(record.invoiceNo) > 0.009)
    .sort((a, b) => String(b.record.invoiceDate).localeCompare(String(a.record.invoiceDate)));
}

// Credit a customer can still use: paid more than the invoices are now worth, less refunds and credit already used.
function customerCreditAvailable(customerName) {
  const name = String(customerName || '').trim().toLowerCase();
  if (!name) return 0;
  const mine = archivedInvoices.filter(r => String(r.customerName || '').trim().toLowerCase() === name);
  const excess = mine.filter(r => r.status === 'saved').reduce((sum, r) => sum + invoicePaymentState(r).excess, 0);
  const refunded = mine.filter(isCreditNoteRecord).reduce((sum, r) => sum + refundedOn(r), 0);
  const keys = new Set(mine.filter(r => r.status === 'saved').map(r => invoiceKey(r.invoiceNo)));
  const used = payments.filter(p => p.mode === 'credit' && keys.has(invoiceKey(p.invoiceNo))).reduce((sum, p) => sum + money2(p.amount), 0);
  return money2(Math.max(0, excess - refunded - used));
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
  const [reasonKey, , mode] = cnReason(draft.reason);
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
      return { name: `${l.name} (${CN_LINE_SUFFIX[reasonKey] || 'adjustment'})`, hsn: line.hsn || '', unit: '', qty: 1, rate: draft.amt[l.i], disc: 0, gst: line.gst, cnLine: l.i };
    });
    snap.priceMode = 'excl';
    snap.discount = { type: 'percent', value: '' };
    snap.round = false;
  }
  snap.items = items;
  snap.docType = 'creditnote';
  snap.watermark = '';
  delete snap.payMode; delete snap.paidAmount; delete snap.draftId; delete snap.quoteRef; delete snap.convertedTo;
  snap.meta = { ...snap.meta, no: draft.no, date: draft.date, due: '', valid: '' };
  snap.bank = { ...(snap.bank || {}), upi: '' };   // no "pay using UPI" QR on a credit note
  snap.creditNote = {
    against: record.invoiceNo, againstDate: record.invoiceDate, reason: reasonKey, reasonText: cnReason(reasonKey)[1], mode,
    restock: mode === 'return' && Boolean(draft.restock), note: draft.note || '',
    refund: draft.refund && draft.refund.amount > 0 ? draft.refund : null
  };
  return snap;
}

/* ---------- the drawer ---------- */
let cnDraft = null;
let cnTrigger = null;

function newCnDraft(index) {
  const record = archivedInvoices[index];
  return {
    index: record ? index : -1, customer: record ? record.customerName : '', fixed: Boolean(record),
    reason: 'return', date: todayISO(), qty: {}, amt: {}, restock: true, excess: 'credit', refundMode: defaultPayMode(), refundRef: '', note: ''
  };
}

// What the tax on this invoice is called: GST, your own fee, or nothing (a plain bill).
const cnTaxWord = record => { const seller = record?.snapshot?.seller, mode = taxModeOf(seller); return mode === 'gst' ? 'GST' : mode === 'own' ? taxNameOf(seller) : ''; };
function cnFigures() {
  const record = archivedInvoices[cnDraft.index];
  if (!record) return null;
  const [, , mode] = cnReason(cnDraft.reason);
  const draft = { ...cnDraft, no: 'CN', refund: null };
  const snap = buildCreditNoteSnapshot(record, draft);
  const C = snap.items.length ? snapshotCalc(snap) : { taxable: 0, total: 0, sum: 0 };
  const total = money2(C.total);
  const info = invoicePaymentState(record);
  const already = creditedTotal(record.invoiceNo);
  const netAfter = money2(Math.max(0, money2(record.total) - already - total));
  const dueAfter = money2(Math.max(0, netAfter - info.paid));
  const excess = money2(Math.max(0, info.paid - netAfter) - info.excess);   // only the extra this credit note creates
  return { record, mode, taxable: money2(C.taxable), gst: money2(C.total - C.taxable), total, info, already, dueAfter, excess: Math.max(0, excess), maxCredit: money2(money2(record.total) - already) };
}

function cnSummaryHTML() {
  const f = cnFigures();
  if (!f) return '';
  const row = (label, value, cls = '') => `<div class="${cls}"><span>${label}</span><b>${value}</b></div>`;
  return `<div class="cn-summary">
      <div class="cn-sum-card is-credit">${row('Taxable value', rs(f.taxable))}${cnTaxWord(f.record) ? row(esc(cnTaxWord(f.record)), rs(f.gst)) : ''}${row('Credit note total', rs(f.total), 'is-total')}</div>
      <div class="cn-sum-card">${row('Invoice total', rs(f.record.total))}${f.already ? row('Earlier credit notes', `−${rs(f.already)}`) : ''}${row('Received', rs(f.info.paid))}${row('Balance due after this', f.dueAfter > 0 ? rs(f.dueAfter) : 'Nil', f.dueAfter > 0 ? 'is-due' : 'is-nil')}</div>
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
  const [, , mode] = cnReason(cnDraft.reason);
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
    return `<tr class="${l.valueLeft <= 0 ? 'is-done' : ''}"><td><b>${esc(l.name)}</b><div class="cn-sub">${tw ? `${esc(tw)} ${l.gst}%` : ''}</div></td>
      <td class="text-end">${rs(l.value)}${l.creditedValue ? `<div class="cn-sub">${rs(l.creditedValue)} credited earlier</div>` : ''}</td>
      <td class="text-end"><input class="form-control form-control-sm cn-input" inputmode="decimal" autocomplete="off" data-cn-amt="${l.i}" value="${esc(v)}" placeholder="0.00" ${l.valueLeft <= 0 ? 'disabled' : ''} aria-label="Amount to credit${before}: ${esc(l.name)}"><div class="cn-sub">max ${rs(l.valueLeft)}</div></td></tr>`;
  }).join('');
  return `<table class="table table-sm cn-lines"><thead><tr><th>Item</th><th class="text-end">${mode === 'return' ? 'Sold' : `Billed${before ? ` (${before.trim()})` : ''}`}</th><th class="text-end cn-col-input">${mode === 'return' ? 'Qty returned' : `Credit${before ? ` (${before.trim()})` : ''}`}</th></tr></thead><tbody>${rows}</tbody></table>
    ${mode === 'return' ? `<label class="cn-check"><input type="checkbox" class="form-check-input" name="cnRestock" ${cnDraft.restock ? 'checked' : ''}> Put the returned items back in stock</label>` : (tw === 'GST' ? '<p class="cn-hint">Enter the amount to take off each item, before GST. The GST on it is worked out at the item\'s rate.</p>' : `<p class="cn-hint">Enter the amount to take off each item${before}.${tw ? ` The ${esc(tw)} on it is worked out at the item\'s rate.` : ''}</p>`)}`;
}

function renderCreditNoteDrawer() {
  const body = $('#creditNoteBody');
  const record = archivedInvoices[cnDraft.index];
  const customers = [...new Map(creditableInvoices('').map(({ record: r }) => [String(r.customerName || '').trim().toLowerCase(), r.customerName])).values()].sort((a, b) => String(a).localeCompare(String(b)));
  const invoices = cnDraft.customer ? creditableInvoices(cnDraft.customer) : [];
  const pick = cnDraft.fixed ? '' : `<div class="profile-drawer-grid">
      <label class="customer-drawer-field">Customer<select class="form-select" name="cnCustomer"><option value="">Choose a customer…</option>${customers.map(name => `<option value="${esc(name)}" ${String(name).toLowerCase() === String(cnDraft.customer).toLowerCase() ? 'selected' : ''}>${esc(name || '(no customer)')}</option>`).join('')}</select></label>
      <label class="customer-drawer-field">Against invoice<select class="form-select" name="cnInvoice" ${cnDraft.customer ? '' : 'disabled'}><option value="">${cnDraft.customer ? (invoices.length ? 'Choose the invoice…' : 'No invoice left to credit') : 'Choose the customer first'}</option>${invoices.map(({ record: r, index }) => `<option value="${index}" ${index === cnDraft.index ? 'selected' : ''}>${esc(r.invoiceNo)} · ${esc(dt(r.invoiceDate))} · ${rs(r.total)}</option>`).join('')}</select></label>
    </div>${customers.length ? '' : '<p class="cn-hint">There are no saved invoices to credit yet.</p>'}`;
  $('#creditNoteIntro').textContent = record ? `Against invoice ${record.invoiceNo} (${dt(record.invoiceDate)}) · ${record.customerName || 'No customer'}` : 'Choose the invoice this credit note is for.';
  $('#creditNoteSubmit').disabled = !record;
  if (!record) { body.innerHTML = pick; return; }
  body.innerHTML = `${pick}
    <div class="profile-drawer-grid">
      <label class="customer-drawer-field">Credit note date<input class="form-control" type="date" name="cnDate" value="${esc(cnDraft.date)}" min="${esc(record.invoiceDate || '')}"></label>
      <label class="customer-drawer-field">Reason<select class="form-select" name="cnReason">${CN_REASONS.map(([k, l]) => `<option value="${k}" ${k === cnDraft.reason ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    </div>
    <div class="cn-lines-wrap">${cnLinesHTML(record)}</div>
    <div id="cnSummary">${cnSummaryHTML()}</div>
    <label class="customer-drawer-field cn-note">Note <small class="text-muted">(optional, printed on the credit note)</small><input class="form-control" name="cnNote" maxlength="200" autocomplete="off" value="${esc(cnDraft.note)}"></label>
    <div class="customer-drawer-error" id="creditNoteError" role="alert" hidden></div>`;
}

function openCreditNoteDrawer(index = -1) {
  if (!invoiceCsvHandle) { showToast('Connect your data folder first. Credit notes are saved in invoices.csv.', { type: 'error' }); return; }
  const record = archivedInvoices[index];
  if (record && record.status !== 'saved') return;
  if (record && money2(record.total) - creditedTotal(record.invoiceNo) <= 0.009) { showToast(`Invoice ${record.invoiceNo} is already fully credited.`, { type: 'info' }); return; }
  cnDraft = newCnDraft(index);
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
  const [, , mode] = cnReason(cnDraft.reason);
  const date = cnDraft.date;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return showCreditNoteError('Choose the credit note date.', $('[name="cnDate"]'));
  if (record.invoiceDate && date < record.invoiceDate) return showCreditNoteError(`The credit note date is before the invoice date (${dt(record.invoiceDate)}).`, $('[name="cnDate"]'));
  const lines = creditableLines(record);
  for (const l of lines) {
    if (mode === 'return' && (cnDraft.qty[l.i] || 0) > l.qtyLeft + 0.0001) return showCreditNoteError(`${l.name}: only ${qtyText(l.qtyLeft)} ${l.unit} can be returned.`, $(`[data-cn-qty="${l.i}"]`));
    if (mode === 'amount' && (cnDraft.amt[l.i] || 0) > l.valueLeft + 0.001) return showCreditNoteError(`${l.name}: at most ${rs(l.valueLeft)} can be credited.`, $(`[data-cn-amt="${l.i}"]`));
  }
  const f = cnFigures();
  if (!(f.total > 0)) return showCreditNoteError(mode === 'return' ? 'Enter the quantity returned for at least one item.' : 'Enter the amount to credit for at least one item.', $(mode === 'return' ? '[data-cn-qty]:not([disabled])' : '[data-cn-amt]:not([disabled])'));
  if (f.total > f.maxCredit + 0.01) return showCreditNoteError(`The credit note (${rs(f.total)}) is more than what is left on the invoice (${rs(f.maxCredit)}).`);
  const no = nextCreditNoteNumber(date);
  const refund = f.excess > 0 && cnDraft.excess === 'refund' ? { amount: f.excess, mode: cnDraft.refundMode, reference: cnDraft.refundRef.trim(), date } : null;
  const snapshot = buildCreditNoteSnapshot(record, { ...cnDraft, no, refund });
  const total = money2(snapshotCalc(snapshot).total);
  const creditNote = { invoiceNo: no, customerName: record.customerName, total, invoiceDate: date, status: 'creditnote', snapshot };
  const button = $('#creditNoteSubmit');
  button.disabled = true;
  try {
    await persistInvoiceArchive([...archivedInvoices, creditNote]);
    noteInvoiceNumberUsed(no);
    if (refund) rememberPayMode(refund.mode);
    const after = invoicePaymentState(record);
    closeCreditNoteDrawer();
    if (typeof archivePreviewInvoice !== 'undefined' && archivePreviewInvoice) leaveArchivePreview();
    archiveTab = 'creditnote';
    openEditor('invoiceArchive');
    showToast(`Credit note ${no} saved: ${rs(total)} against ${record.invoiceNo}.${refund ? ` Refund of ${rs(refund.amount)} recorded.` : f.excess > 0 ? ` ${rs(f.excess)} kept as ${record.customerName || 'the customer'}'s credit.` : after.due > 0 ? ` Balance due now ${rs(after.due)}.` : ''}`, { type: 'success', duration: 8000 });
  } catch (error) {
    console.error('Could not save the credit note.', error);
    showCreditNoteError(error.message || 'Could not save the credit note.');
  } finally {
    button.disabled = false;
  }
}

// Read every field of the drawer into the draft (the boxes keep their own text while typing).
function readCnField(t) {
  if (t.name === 'cnCustomer') { cnDraft.customer = t.value; cnDraft.index = -1; cnDraft.qty = {}; cnDraft.amt = {}; renderCreditNoteDrawer(); return; }
  if (t.name === 'cnInvoice') { cnDraft.index = t.value === '' ? -1 : Number(t.value); cnDraft.qty = {}; cnDraft.amt = {}; const r = archivedInvoices[cnDraft.index]; if (r && r.invoiceDate > cnDraft.date) cnDraft.date = r.invoiceDate; renderCreditNoteDrawer(); return; }
  if (t.name === 'cnReason') {
    const was = cnReason(cnDraft.reason)[2];
    cnDraft.reason = t.value;
    if (cnReason(t.value)[2] !== was) { cnDraft.qty = {}; cnDraft.amt = {}; }
    cnDraft.restock = t.value !== 'damaged';
    renderCreditNoteDrawer();
    return;
  }
  if (t.name === 'cnDate') { cnDraft.date = t.value; return; }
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
const CANCEL_REASONS = ['Entered by mistake', 'Wrong customer or details', 'The sale did not happen', 'Duplicate invoice', 'Other'];
const CANCELLED_STAMP = { text: 'CANCELLED', label: 'Cancelled', cls: 'is-cancelled' };
const isCancelledRecord = record => record?.status === 'cancelled';
let cancelIndex = -1;
let cancelTrigger = null;

function cancelDrawerHTML() {
  const record = archivedInvoices[cancelIndex];
  if (!record) return;
  const notes = creditNotesFor(record.invoiceNo);
  const rows = paymentsForInvoice(record.invoiceNo);
  const money = rows.filter(p => p.mode !== 'credit'), credit = rows.filter(p => p.mode === 'credit');
  const sum = list => money2(list.reduce((s, p) => s + money2(p.amount), 0));
  $('#cancelInvoiceTitle').textContent = `Cancel invoice ${record.invoiceNo}`;
  $('#cancelInvoiceIntro').textContent = `${record.customerName || 'No customer'} · ${dt(record.invoiceDate)} · ${rs(record.total)}`;
  $('#cancelInvoiceSubmit').hidden = notes.length > 0;
  if (notes.length) {
    $('#cancelInvoiceBody').innerHTML = `<div class="cancel-block is-stop"><b>This invoice cannot be cancelled.</b> It has credit note${notes.length === 1 ? '' : 's'} ${notes.map(n => esc(n.invoiceNo)).join(', ')}. Delete ${notes.length === 1 ? 'it' : 'them'} first (Credit Notes tab), or keep the invoice.</div>`;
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
      <label class="customer-drawer-field">Reason<select class="form-select" name="cancelReason">${CANCEL_REASONS.map(r => `<option>${r}</option>`).join('')}</select></label>
      <label class="customer-drawer-field">Note <small class="text-muted">(optional)</small><input class="form-control" name="cancelNote" maxlength="200" autocomplete="off"></label>
    </div>
    <div class="customer-drawer-error" id="cancelInvoiceError" role="alert" hidden></div>`;
}

function openCancelInvoice(index) {
  const record = archivedInvoices[index];
  if (!record || record.status !== 'saved') return;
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
  const key = invoiceKey(record.invoiceNo);
  const removed = payments.filter(p => invoiceKey(p.invoiceNo) === key);
  const kept = record.snapshot?.cancelled?.payments || [];   // the payments taken off when it was cancelled
  const updated = { ...record, status: cancel ? 'cancelled' : 'saved', snapshot: { ...record.snapshot } };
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

async function confirmCancelInvoice() {
  const record = archivedInvoices[cancelIndex];
  if (!record) return;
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
  ['#btnCreditNoteFromInvoice', '#btnCancelInvoice'].forEach(id => { const b = $(id); if (b) b.hidden = Boolean(version) || record.status !== 'saved'; });
});
