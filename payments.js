/* InvoiceGen – payments received against saved invoices.

   Every payment is one row in payments.csv, in the connected data folder:
     payment_id, date, invoice_no, customer_name, amount, mode, reference, note, auto
   A saved invoice itself is never changed by a payment; its status is worked out from the payments:
     Paid (nothing due), Part paid (some received), Not paid (nothing received).
   An invoice saved with the "Paid" stamp gets a payment for the full amount automatically ("auto" = yes),
   in the mode chosen beside the stamp. Invoices saved before payments existed and with no payment rows
   keep what their stamp says.

   Loaded before app.js; it only declares things, and is called from app.js once the page is running. */

const PAYMENTS_FILE = 'payments.csv';
const PAYMENT_MODES = [['cash', 'Cash'], ['upi', 'UPI'], ['bank', 'Bank transfer'], ['cheque', 'Cheque'], ['card', 'Card'], ['other', 'Other']];
const PAY_MODE_KEY = 'gst_invoice_pay_mode_v1';
const PAYMENT_HEADERS = ['payment_id', 'date', 'invoice_no', 'customer_name', 'amount', 'mode', 'reference', 'note', 'auto'];
let payments = [];          // every payment in the connected folder
let paymentsHandle = null;  // payments.csv

const money2 = value => Math.round((Number(value) || 0) * 100) / 100;
const invoiceKey = no => String(no || '').trim().toLowerCase();
// "credit": paid with the customer's credit from a credit note (not new money). Offered only when the customer has credit.
const CREDIT_PAY_MODE = ['credit', 'Customer credit'];
const payModeLabel = mode => (mode === 'credit' ? CREDIT_PAY_MODE[1] : (PAYMENT_MODES.find(([key]) => key === mode) || PAYMENT_MODES[PAYMENT_MODES.length - 1])[1]);
const newPaymentId = () => `P${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.toUpperCase();

// The "Paid by" choice beside the Paid stamp starts with whatever was used last.
function defaultPayMode() {
  try { const mode = localStorage.getItem(PAY_MODE_KEY); return PAYMENT_MODES.some(([key]) => key === mode) ? mode : 'cash'; } catch { return 'cash'; }
}
function rememberPayMode(mode) { try { localStorage.setItem(PAY_MODE_KEY, mode); } catch { /* storage blocked */ } }

/* ---------- payments.csv ---------- */
function paymentsCsv(list) {
  const quote = value => `"${csvSafeText(value).replace(/"/g, '""')}"`;
  const rows = list.map(p => [p.id, p.date, p.invoiceNo, p.customerName, money2(p.amount).toFixed(2), p.mode, p.reference, p.note, p.auto ? 'yes' : '']);
  return `﻿${PAYMENT_HEADERS.join(',')}\r\n${rows.map(row => row.map(quote).join(',')).join('\r\n')}${rows.length ? '\r\n' : ''}`;
}

function parsePaymentsCsv(text) {
  const rows = parseCsv(String(text || '').replace(/^﻿/, ''));
  if (!rows.length) return [];
  const headers = rows[0].map(h => String(h).replace(/^﻿/, '').trim().toLowerCase().replace(/[^a-z0-9]/g, ''));
  const col = (...names) => headers.findIndex(h => names.includes(h));
  const c = {
    id: col('paymentid', 'id'), date: col('date', 'paymentdate'), invoiceNo: col('invoiceno', 'invoice', 'invoicenumber'),
    customerName: col('customername', 'customer'), amount: col('amount'), mode: col('mode', 'paymentmode'),
    reference: col('reference', 'ref', 'referenceno'), note: col('note', 'notes'), auto: col('auto')
  };
  const get = (row, index) => (index < 0 ? '' : csvUnguard(String(row[index] ?? '').trim()));
  return rows.slice(1).filter(row => row.some(value => String(value).trim())).map(row => ({
    id: get(row, c.id) || newPaymentId(),
    date: get(row, c.date),
    invoiceNo: get(row, c.invoiceNo),
    customerName: get(row, c.customerName),
    amount: money2(get(row, c.amount)),
    mode: [...PAYMENT_MODES, CREDIT_PAY_MODE].some(([key]) => key === get(row, c.mode).toLowerCase()) ? get(row, c.mode).toLowerCase() : 'other',
    reference: get(row, c.reference),
    note: get(row, c.note),
    auto: /^(yes|true|1)$/i.test(get(row, c.auto))
  })).filter(p => p.invoiceNo && p.amount > 0);
}

// Opens (or creates) payments.csv in the data folder. A folder from before payments existed simply gets the file.
async function connectPaymentsCsv(directory) {
  payments = [];
  paymentsHandle = null;
  if (!directory) return;
  try {
    const handle = await directory.getFileHandle(PAYMENTS_FILE, { create: true });
    const text = await (await handle.getFile()).text();
    if (!text.trim()) await writeFileBytes(handle, paymentsCsv([]));
    payments = text.trim() ? parsePaymentsCsv(text) : [];
    paymentsHandle = handle;
  } catch (error) {
    console.warn('Could not open payments.csv.', error);
  }
}

async function reloadPayments() {
  if (!paymentsHandle) return;
  try { payments = parsePaymentsCsv(await (await paymentsHandle.getFile()).text()); } catch (error) { console.warn('Could not read payments.csv.', error); }
}

async function persistPayments(list) {
  if (!paymentsHandle) throw new Error('payments.csv is not connected. Connect the data folder again.');
  await writeFileBytes(paymentsHandle, paymentsCsv(list));
  if (typeof auditList === 'function') auditList('Payment', payments, list, p => p.id, p => `${p.invoiceNo || p.id} ${dt(p.date || '')}`);   // Rule 56 edit log
  payments = list;
}

function disconnectPayments() {
  payments = [];
  paymentsHandle = null;
}

// The amount typed beside "Part paid" on the invoice page.
const partPaidAmount = () => money2(String(S?.paidAmount ?? '').replace(/[^\d.]/g, ''));

/* ---------- the status of a saved invoice ---------- */
function paymentsForInvoice(invoiceNo) {
  const key = invoiceKey(invoiceNo);
  return payments.filter(p => invoiceKey(p.invoiceNo) === key).sort((a, b) => String(a.date).localeCompare(String(b.date)));
}

// { state: 'paid' | 'part' | 'notpaid' | 'credited', paid, due, rows, legacy, credited, excess, net }
// Credit notes lower what the invoice is worth (net), debit notes raise it; "excess" is what the customer paid above that.
function invoicePaymentState(record) {
  const total = money2(record?.total);
  const credited = record?.status === 'saved' && typeof creditedTotal === 'function' ? creditedTotal(record.invoiceNo) : 0;
  const debited = record?.status === 'saved' && typeof debitedTotal === 'function' ? debitedTotal(record.invoiceNo) : 0;
  const net = money2(Math.max(0, total - credited + debited));
  const rows = paymentsForInvoice(record?.invoiceNo);
  const legacy = !rows.length && record?.snapshot?.watermark === 'paid';   // saved as "Paid" before payments existed
  const paid = legacy ? total : money2(rows.reduce((sum, p) => sum + money2(p.amount), 0));
  const due = money2(Math.max(0, net - paid));
  const excess = money2(Math.max(0, paid - net));
  const state = due > 0 ? (paid > 0 ? 'part' : 'notpaid') : (paid > 0 || !(credited > 0) ? 'paid' : 'credited');
  return { state, paid, due, rows, legacy, credited, debited, excess, net };
}

function savedInvoiceRecord(invoiceNo) {
  const key = invoiceKey(invoiceNo);
  return key ? archivedInvoices.find(r => r.status === 'saved' && invoiceKey(r.invoiceNo) === key) : null;
}

// For the invoice on screen / printed: the payment status, once it is a saved invoice with payments.
function currentInvoicePayment() {
  if (typeof S === 'undefined' || isQuotation() || !S?.meta?.no) return null;
  if (archivePreviewInvoice && archivePreviewInvoice.status !== 'saved') return null;
  const record = savedInvoiceRecord(S.meta.no);
  if (!record) return null;
  const info = invoicePaymentState(record);
  return info.legacy ? null : info;
}

const PART_PAID_STAMP = { text: 'PART PAID', label: 'Part paid', cls: 'is-partpaid' };
// The stamp printed across the invoice: once payments are recorded, it follows them (Paid / Part paid / Not paid).
function invoiceStampFor(watermarkKey) {
  if (!watermarkKey || watermarkKey === 'draft') return INVOICE_WATERMARKS[watermarkKey];
  const info = currentInvoicePayment();
  if (!info) return INVOICE_WATERMARKS[watermarkKey];
  return info.state === 'part' ? PART_PAID_STAMP : INVOICE_WATERMARKS[info.state];
}

/* ---------- when an invoice is saved ---------- */
// "Paid" stamp: a payment for the full amount (less anything already received), in the mode chosen beside the stamp.
// "Part paid": a payment for the amount received at billing. "Not paid": the automatic payment is taken away again.
// Saving again replaces the automatic payment (never doubles it). Payments recorded by hand are never touched.
async function syncAutoPayment(record) {
  if (!paymentsHandle || !record || record.status !== 'saved') return;
  const key = invoiceKey(record.invoiceNo);
  const oldCredit = money2(payments.filter(p => invoiceKey(p.invoiceNo) === key && p.auto && p.mode === 'credit').reduce((sum, p) => sum + money2(p.amount), 0));
  let kept = payments.filter(p => !(invoiceKey(p.invoiceNo) === key && p.auto));
  let list = kept;
  // The customer's credit used on this invoice comes first (no new money; it is paid with a credit note).
  const wantCredit = money2(record.snapshot?.creditUsed);
  if (wantCredit > 0 && typeof customerCreditAvailable === 'function') {
    const byHandNow = money2(kept.filter(p => invoiceKey(p.invoiceNo) === key).reduce((sum, p) => sum + money2(p.amount), 0));
    const amount = money2(Math.min(wantCredit, money2(customerCreditAvailable(record.customerName) + oldCredit), money2(Number(record.total) - byHandNow)));
    if (amount > 0) {
      kept = [...kept, {
        id: newPaymentId(), date: record.invoiceDate || todayISO(), invoiceNo: record.invoiceNo, customerName: record.customerName,
        amount, mode: 'credit', reference: '', note: 'Customer credit used when the invoice was saved', auto: true
      }];
      list = kept;
    }
  }
  const stamp = record.snapshot?.watermark;
  if (stamp === 'paid' || stamp === 'partpaid') {
    const byHand = money2(kept.filter(p => invoiceKey(p.invoiceNo) === key).reduce((sum, p) => sum + money2(p.amount), 0));
    const rest = money2(Number(record.total) - byHand);
    const amount = stamp === 'paid' ? rest : money2(Math.min(rest, money2(record.snapshot.paidAmount)));   // part paid: what was received at billing
    if (amount > 0) {
      list = [...kept, {
        id: newPaymentId(), date: record.invoiceDate || todayISO(), invoiceNo: record.invoiceNo, customerName: record.customerName,
        amount, mode: record.snapshot.payMode || defaultPayMode(), reference: '',
        note: stamp === 'paid' ? 'Paid when the invoice was saved' : 'Received when the invoice was saved', auto: true
      }];
    }
  }
  if (JSON.stringify(list) !== JSON.stringify(payments)) await persistPayments(list);
}

// Beside the Paid stamp on the invoice page: how the customer paid. ("Part paid" has its own panel, below.)
const payModeOptions = mode => PAYMENT_MODES.map(([key, label]) => `<option value="${key}" ${key === mode ? 'selected' : ''}>${label}</option>`).join('');
function payModePickerHTML() {
  if (typeof S === 'undefined' || S.watermark !== 'paid' || isQuotation() || archivePreviewInvoice) return '';
  return `<label class="pay-mode-pick" title="How the customer paid. Saved with the payment when the invoice is saved."><span>by</span><select class="form-select form-select-sm pay-mode-select" data-pay-mode aria-label="Paid by">${payModeOptions(S.payMode || defaultPayMode())}</select></label>`;
}

// "Part paid": a panel across the full width under the toolbar — what was received now, how, and what is left.
function partPayPanelHTML() {
  if (typeof S === 'undefined' || S.watermark !== 'partpaid' || isQuotation() || archivePreviewInvoice) return '';
  const f = partPayFigures();
  return `<div class="part-pay-panel no-print" role="group" aria-label="Part payment">
      <label class="pp-field"><span class="pp-label">Received now</span>
        <span class="pp-amount"><span aria-hidden="true">₹</span><input type="text" inputmode="decimal" autocomplete="off" data-part-amount value="${esc(S.paidAmount ?? '')}" placeholder="0.00" aria-label="Amount received now"></span></label>
      <label class="pp-field"><span class="pp-label">Paid by</span>
        <select class="form-select pp-mode" data-pay-mode aria-label="Paid by">${payModeOptions(S.payMode || defaultPayMode())}</select></label>
      <div class="pp-summary">
        <div><span>Bill total</span><b data-pp-total>${rs(f.total)}</b></div>
        ${f.credit ? `<div class="is-credit"><span>Customer credit</span><b>−${rs(f.credit)}</b></div>` : ''}
        <div><span>Received</span><b class="is-received" data-pp-received>${rs(f.received)}</b></div>
        <div class="${f.full ? 'is-full' : 'is-due'}"><span data-pp-due-label>${f.full ? 'Balance due' : 'Balance due'}</span><b data-part-due>${f.full ? 'Nil' : rs(f.due)}</b></div>
      </div>
      <div class="pp-hint" data-pp-hint>${f.hint}</div>
    </div>`;
}
function partPayFigures() {
  const total = money2(calc().total);
  const credit = typeof currentCreditApplied === 'function' ? currentCreditApplied() : 0;
  const toPay = money2(total - credit);
  const received = partPaidAmount();
  const full = received > 0 && received >= toPay;
  const hint = !(received > 0) ? 'Enter the amount the customer paid now. The rest is shown as balance due.'
    : full ? 'This is the full amount, so the invoice will be saved as Paid.'
      : 'Record the rest later from View All Invoices (+ Record payment).';
  return { total, credit, received, due: money2(Math.max(0, toPay - received)), full, hint };
}
document.addEventListener('input', e => {   // the amount box takes only a number; the figures follow it
  const box = e.target.closest?.('[data-part-amount]');
  if (!box) return;
  const clean = box.value.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1').replace(/^(\d+\.\d{2}).+$/, '$1');
  if (clean !== box.value) box.value = clean;
  S.paidAmount = clean;
  save();
  const panel = box.closest('.part-pay-panel');
  if (!panel) return;
  const f = partPayFigures();
  panel.querySelector('[data-pp-received]').textContent = rs(f.received);
  panel.querySelector('[data-part-due]').textContent = f.full ? 'Nil' : rs(f.due);
  panel.querySelector('[data-part-due]').parentElement.className = f.full ? 'is-full' : 'is-due';
  panel.querySelector('[data-pp-hint]').textContent = f.hint;
});
document.addEventListener('change', e => {
  const select = e.target.closest?.('[data-pay-mode]');
  if (!select) return;
  S.payMode = select.value;
  rememberPayMode(select.value);
  save();
});

/* ---------- View All Invoices: the cells ---------- */
// The status tag opens the payments of that invoice; "+ Record payment" appears while something is due.
// Overdue: money still due and the due date has passed. "Due soon": due within the next 7 days.
// An invoice without a due date is never overdue.
const DUE_SOON_DAYS = 7;
function invoiceDueInfo(record, info = invoicePaymentState(record)) {
  const due = String(record?.snapshot?.meta?.due || '').slice(0, 10);
  if (!(info.due > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(due)) return { overdue: false, soon: false, days: 0, dueDate: due };
  const day = iso => { const [y, m, d] = iso.split('-').map(Number); return Date.UTC(y, m - 1, d) / 86400000; };
  const diff = day(due) - day(todayISO());   // days left; negative = days late
  return { overdue: diff < 0, soon: diff >= 0 && diff <= DUE_SOON_DAYS, days: Math.abs(diff), left: diff, dueDate: due };
}
function dueTagHTML(record, info) {
  const d = invoiceDueInfo(record, info);
  if (d.overdue) return `<span class="due-tag is-overdue" title="Due date ${dt(d.dueDate)}">Overdue · ${d.days} day${d.days === 1 ? '' : 's'}</span>`;
  if (d.soon) return `<span class="due-tag is-soon" title="Due date ${dt(d.dueDate)}">${d.left === 0 ? 'Due today' : d.left === 1 ? 'Due tomorrow' : `Due in ${d.left} days`}</span>`;
  return '';
}

function paymentCellHTML(record, index) {
  if (record?.status === 'cancelled') return `<span class="badge pay-badge is-cancelled">Cancelled</span><div class="pay-sub">${esc(record.snapshot?.cancelled?.reason || '')}</div>`;
  const info = invoicePaymentState(record);
  const dueTag = dueTagHTML(record, info);
  const tag = (cls, text) => `<button type="button" class="badge pay-badge ${cls}" data-invoice-payment="${index}" title="See the payments received for this invoice">${text}</button>`;
  const record_ = info.due > 0 ? `<button type="button" class="pay-record-link" data-invoice-payment="${index}">+ Record payment</button>` : '';
  const cnSub = info.credited ? `<div class="pay-sub cn-pay-sub">Credit note −${rs(info.credited)}</div>` : '';
  if (info.state === 'credited') return `${tag('is-credited', 'Credited')}${cnSub}`;
  if (info.state === 'paid') return `${tag('is-paid', 'Paid')}${cnSub}`;
  if (info.state === 'part') return `${tag('is-part', 'Part paid')}${dueTag}<div class="pay-sub">${rs(info.paid)} of ${rs(info.net)}</div>${cnSub}${record_}`;
  return `${tag('is-notpaid', 'Not paid')}${dueTag}${cnSub}${record_}`;
}
function balanceCellHTML(record) {
  if (record?.status === 'cancelled') return '<span class="text-muted">—</span>';
  const info = invoicePaymentState(record);
  return info.due > 0 ? `<b class="pay-due">${rs(info.due)}</b>` : '<span class="text-muted">—</span>';
}
const paymentSortValue = record => { const info = invoicePaymentState(record); return { notpaid: 0, part: 1, paid: 2, credited: 2 }[info.state] * 1e12 - info.due - (invoiceDueInfo(record, info).overdue ? 1e11 : 0); };   // overdue, then most owed first
const balanceSortValue = record => invoicePaymentState(record).due;

/* ---------- the "Record payment" drawer ---------- */
let paymentDrawerIndex = -1;
let paymentDrawerTrigger = null;
let paymentDeleteId = '';

function paymentDrawerHTML() {
  const record = archivedInvoices[paymentDrawerIndex];
  if (!record) return;
  const info = invoicePaymentState(record);
  const credit = typeof customerCreditAvailable === 'function' ? customerCreditAvailable(record.customerName) : 0;
  const today = todayISO();
  const startDate = record.invoiceDate && record.invoiceDate > today ? record.invoiceDate : today;
  $('#paymentDrawerTitle').textContent = info.due > 0 ? 'Record payment' : 'Payments';
  $('#paymentDrawerIntro').textContent = `Invoice ${record.invoiceNo} · ${record.customerName || 'No customer'}`;
  $('#paymentSummary').innerHTML = `<div class="pay-summary">
      <div><span>Invoice total</span><b>${rs(record.total)}</b></div>
      ${info.credited ? `<div><span>Credit notes</span><b>−${rs(info.credited)}</b></div>` : ''}
      <div><span>Received so far</span><b class="text-success">${rs(info.paid)}</b></div>
      <div><span>Balance due</span><b class="${info.due > 0 ? 'text-danger' : 'text-success'}">${info.due > 0 ? rs(info.due) : info.state === 'credited' ? 'Credited' : 'Fully paid'}</b></div>
    </div>`;
  $('#paymentFields').innerHTML = info.due > 0 ? `
      <label class="customer-drawer-field" data-field="payAmount">Amount received (₹)<input class="form-control" name="amount" inputmode="decimal" autocomplete="off" value="${info.due.toFixed(2)}" required></label>
      <label class="customer-drawer-field" data-field="payDate">Date<input class="form-control" name="date" type="date" value="${startDate}" required></label>
      <label class="customer-drawer-field" data-field="payMode">Mode<select class="form-select" name="mode">${PAYMENT_MODES.map(([key, label]) => `<option value="${key}" ${key === defaultPayMode() ? 'selected' : ''}>${label}</option>`).join('')}${credit > 0 ? `<option value="credit">Customer credit (${rs(credit)} available)</option>` : ''}</select></label>
      ${credit > 0 ? `<p class="pay-credit-hint profile-drawer-wide">${esc(record.customerName || 'This customer')} has <b>${rs(credit)}</b> credit from a credit note. Choose <b>Customer credit</b> as the mode to use it for this invoice.</p>` : ''}
      <label class="customer-drawer-field" data-field="payRef">Reference no.<input class="form-control" name="reference" maxlength="60" autocomplete="off" placeholder="UPI ref. or cheque no. (optional)"></label>
      <label class="customer-drawer-field profile-drawer-wide" data-field="payNote">Note<input class="form-control" name="note" maxlength="200" autocomplete="off" placeholder="Optional"></label>`
    : (info.legacy
      ? '<p class="pay-legacy">This invoice was saved as <b>Paid</b> before payments were recorded in the app, so there are no payment details.</p>'
      : '<p class="pay-legacy">This invoice is <b>fully paid</b>. Delete a payment below if it was recorded by mistake.</p>');
  $('#paymentSubmit').hidden = !(info.due > 0);
  $('#paymentError').hidden = true;
  $('#paymentHistory').innerHTML = info.rows.length ? `<div class="pay-history">
      <div class="pay-history-title">Payments received</div>
      ${info.rows.map(p => `<div class="pay-row">
        <div class="pay-row-main"><b>${rs(p.amount)}</b><span>${esc(dt(p.date))} · ${esc(payModeLabel(p.mode))}${p.reference ? ` · Ref. ${esc(p.reference)}` : ''}</span>${p.note ? `<span class="pay-row-note">${esc(p.note)}</span>` : ''}</div>
        ${paymentDeleteId === p.id
          ? `<div class="pay-row-confirm"><span>Delete?</span><button type="button" class="btn btn-sm btn-danger" data-payment-delete-yes="${esc(p.id)}">Yes</button><button type="button" class="btn btn-sm btn-outline-secondary" data-payment-delete-no>No</button></div>`
          : `<button type="button" class="pay-row-delete" data-payment-delete="${esc(p.id)}" title="Delete this payment" aria-label="Delete this payment">✕</button>`}
      </div>`).join('')}
    </div>` : '';
}

function openPaymentDrawer(index) {
  if (!archivedInvoices[index] || archivedInvoices[index].status !== 'saved') return;
  if (!paymentsHandle) { showToast('Connect your data folder first. Payments are saved in payments.csv in that folder.', { type: 'error' }); return; }
  paymentDrawerIndex = index;
  paymentDeleteId = '';
  paymentDrawerTrigger = document.activeElement;
  paymentDrawerHTML();
  const drawer = $('#paymentDrawer');
  drawer.inert = false;
  drawer.setAttribute('aria-hidden', 'false');
  drawer.classList.add('is-open');
  const backdrop = $('#paymentDrawerBackdrop');
  backdrop.hidden = false;
  requestAnimationFrame(() => backdrop.classList.add('is-open'));
  setTimeout(() => $('#paymentForm [name="amount"]')?.select(), 260);
}

function closePaymentDrawer() {
  const drawer = $('#paymentDrawer');
  if (!drawer?.classList.contains('is-open')) return;
  drawer.classList.remove('is-open');
  drawer.inert = true;
  drawer.setAttribute('aria-hidden', 'true');
  const backdrop = $('#paymentDrawerBackdrop');
  backdrop.classList.remove('is-open');
  backdrop.hidden = true;
  if (paymentDrawerTrigger?.isConnected) paymentDrawerTrigger.focus();
  paymentDrawerTrigger = null;
  paymentDrawerIndex = -1;
}

function showPaymentError(message, field) {
  $('#paymentError').textContent = message;
  $('#paymentError').hidden = false;
  if (field) { field.classList.add('is-invalid'); field.focus(); }
}

async function savePaymentFromDrawer() {
  const record = archivedInvoices[paymentDrawerIndex];
  if (!record) return;
  const form = $('#paymentForm');
  form.querySelectorAll('.is-invalid').forEach(el => el.classList.remove('is-invalid'));
  const info = invoicePaymentState(record);
  const amountBox = form.elements.namedItem('amount');
  const dateBox = form.elements.namedItem('date');
  const amountText = String(amountBox.value || '').replace(/[,\s₹]/g, '');
  const amount = money2(amountText);
  if (!/^\d+(\.\d{1,2})?$/.test(amountText) || !(amount > 0)) return showPaymentError('Enter the amount received, for example 5000 or 5000.50.', amountBox);
  if (amount > info.due + 0.001) return showPaymentError(`The amount is more than the balance due (${rs(info.due)}).`, amountBox);
  const date = String(dateBox.value || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return showPaymentError('Choose the date the payment was received.', dateBox);
  if (record.invoiceDate && date < record.invoiceDate) return showPaymentError(`The payment date is before the invoice date (${dt(record.invoiceDate)}).`, dateBox);
  const mode = String(form.elements.namedItem('mode').value || 'cash');
  if (mode === 'credit') {
    const credit = customerCreditAvailable(record.customerName);
    if (amount > credit + 0.001) return showPaymentError(`Only ${rs(credit)} of customer credit is available.`, amountBox);
  }
  const payment = {
    id: newPaymentId(), date, invoiceNo: record.invoiceNo, customerName: record.customerName, amount, mode,
    reference: String(form.elements.namedItem('reference').value || '').trim(),
    note: String(form.elements.namedItem('note').value || '').trim(), auto: false
  };
  const button = $('#paymentSubmit');
  button.disabled = true;
  try {
    await persistPayments([...payments, payment]);
    if (mode !== 'credit') rememberPayMode(mode);
    const after = invoicePaymentState(record);
    closePaymentDrawer();
    refreshInvoiceArchive();
    showToast(after.due > 0
      ? `${rs(amount)} received for ${record.invoiceNo}. Balance due ${rs(after.due)}.`
      : `${rs(amount)} received for ${record.invoiceNo}. The invoice is now fully paid.`, { type: 'success' });
  } catch (error) {
    console.error('Could not save the payment.', error);
    showPaymentError(error.message || 'Could not save the payment.');
  } finally {
    button.disabled = false;
  }
}

document.addEventListener('click', async e => {
  const open = e.target.closest?.('[data-invoice-payment]');
  if (open) { openPaymentDrawer(Number(open.dataset.invoicePayment)); return; }
  if (e.target.closest?.('[data-payment-close]')) { closePaymentDrawer(); return; }
  const del = e.target.closest?.('[data-payment-delete]');
  if (del) { paymentDeleteId = del.dataset.paymentDelete; paymentDrawerHTML(); return; }
  if (e.target.closest?.('[data-payment-delete-no]')) { paymentDeleteId = ''; paymentDrawerHTML(); return; }
  const yes = e.target.closest?.('[data-payment-delete-yes]');
  if (yes) {
    const id = yes.dataset.paymentDeleteYes;
    const removed = payments.find(p => p.id === id);
    try {
      await persistPayments(payments.filter(p => p.id !== id));
      paymentDeleteId = '';
      paymentDrawerHTML();
      refreshInvoiceArchive();
      if (removed) showToast(`Payment of ${rs(removed.amount)} deleted.`, { type: 'info' });
    } catch (error) {
      showPaymentError(error.message || 'Could not delete the payment.');
    }
  }
});
document.addEventListener('submit', e => {
  if (e.target.id !== 'paymentForm') return;
  e.preventDefault();
  savePaymentFromDrawer();
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') closePaymentDrawer(); });
document.addEventListener('input', e => {   // the amount box takes only a number
  if (e.target.matches?.('#paymentForm [name="amount"]')) {
    const clean = e.target.value.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1');
    if (clean !== e.target.value) e.target.value = clean;
    e.target.classList.remove('is-invalid');
  }
});
