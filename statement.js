/* Customer statement (ledger): every saved invoice and payment for one customer, with a running balance.
   Opens in a drawer from Customer Details; can be downloaded or shared as a PDF.
   Loaded after payments.js and before app.js — it only declares things; app.js globals are used when it runs. */

const STATEMENT_RANGES = [
  ['this-month', 'This month'], ['last-month', 'Last month'], ['this-quarter', 'This quarter'],
  ['this-fy', 'This financial year'], ['last-fy', 'Last financial year'], ['all', 'All time'], ['custom', 'Custom range']
];
let statementCustomerIndex = -1;
let statementRange = 'this-fy';
let statementFrom = '';
let statementTo = '';
let statementTrigger = null;
// Another document shown in this drawer (a supplier statement, a challan summary): a function returning
// { title, intro, period, html, fileName, shareText, phone }. null = the customer statement.
let docSource = null;

const stIso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const stSameName = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();

function statementBounds(range = statementRange) {
  const now = new Date();
  const fyStart = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
  switch (range) {
    case 'this-month': return [stIso(new Date(now.getFullYear(), now.getMonth(), 1)), stIso(new Date(now.getFullYear(), now.getMonth() + 1, 0))];
    case 'last-month': return [stIso(new Date(now.getFullYear(), now.getMonth() - 1, 1)), stIso(new Date(now.getFullYear(), now.getMonth(), 0))];
    case 'this-quarter': { const q = Math.floor(now.getMonth() / 3) * 3; return [stIso(new Date(now.getFullYear(), q, 1)), stIso(new Date(now.getFullYear(), q + 3, 0))]; }
    case 'this-fy': return [`${fyStart}-04-01`, `${fyStart + 1}-03-31`];
    case 'last-fy': return [`${fyStart - 1}-04-01`, `${fyStart}-03-31`];
    case 'custom': return [statementFrom, statementTo];
    default: return ['', ''];
  }
}

// All entries for a customer, oldest first. Invoices add to what is owed (debit); payments take it down (credit).
function customerLedgerEntries(customerName) {
  const invoices = archivedInvoices.filter(r => r.status === 'saved' && stSameName(r.customerName, customerName));
  const entries = [];
  invoices.forEach(record => {
    const date = String(record.invoiceDate || '').slice(0, 10);
    const info = invoicePaymentState(record);
    entries.push({ kind: 'invoice', date, record, invoiceNo: record.invoiceNo, debit: money2(record.total), credit: 0, info, dueInfo: invoiceDueInfo(record, info) });
    if (info.legacy) {   // saved as "Paid" before payments were recorded: count it as paid on the invoice date
      entries.push({ kind: 'payment', date, invoiceNo: record.invoiceNo, debit: 0, credit: money2(record.total), mode: '', reference: '', note: 'Marked as paid on the invoice' });
    } else {
      info.rows.forEach(p => entries.push(p.mode === 'credit'
        // customer credit used on this invoice: no new money, the credit note already lowered the balance
        ? { kind: 'info', date: String(p.date || date).slice(0, 10), invoiceNo: record.invoiceNo, debit: 0, credit: 0, amount: money2(p.amount) }
        : { kind: 'payment', date: String(p.date || date).slice(0, 10), invoiceNo: record.invoiceNo, debit: 0, credit: money2(p.amount), mode: p.mode, reference: p.reference, note: p.note }));
    }
  });
  archivedInvoices.filter(r => r.status === 'creditnote' && !isNoteCancelled(r) && stSameName(r.customerName, customerName)).forEach(cn => {
    const date = String(cn.invoiceDate || '').slice(0, 10), info = cn.snapshot?.creditNote || {};
    entries.push({ kind: 'creditnote', date, record: cn, invoiceNo: cn.invoiceNo, against: info.against, reason: info.reasonText, debit: 0, credit: money2(cn.total) });
    if (info.refund?.amount > 0) entries.push({ kind: 'refund', date: String(info.refund.date || date).slice(0, 10), invoiceNo: cn.invoiceNo, debit: money2(info.refund.amount), credit: 0, mode: info.refund.mode, reference: info.refund.reference });
  });
  archivedInvoices.filter(r => r.status === 'debitnote' && !isNoteCancelled(r) && stSameName(r.customerName, customerName)).forEach(dn => {
    const date = String(dn.invoiceDate || '').slice(0, 10), info = dn.snapshot?.debitNote || {};
    entries.push({ kind: 'debitnote', date, record: dn, invoiceNo: dn.invoiceNo, against: info.against, reason: info.reasonText, debit: money2(dn.total), credit: 0 });
  });
  const order = { invoice: 0, debitnote: 1, payment: 2, creditnote: 3, refund: 4, info: 5 };
  return entries.sort((a, b) => a.date.localeCompare(b.date) || order[a.kind] - order[b.kind]);
}

function customerStatement(index) {
  const customer = importedCustomers[index];
  if (!customer) return null;
  const [from, to] = statementBounds();
  const all = customerLedgerEntries(customer.name);
  const before = all.filter(e => from && e.date < from);
  const inPeriod = all.filter(e => (!from || e.date >= from) && (!to || e.date <= to));
  const opening = money2(before.reduce((sum, e) => sum + e.debit - e.credit, 0));
  let balance = opening;
  const rows = inPeriod.map(e => ({ ...e, balance: (balance = money2(balance + e.debit - e.credit)) }));
  const sumOf = (kind, side) => money2(inPeriod.filter(e => e.kind === kind).reduce((sum, e) => sum + e[side], 0));
  const invoiced = money2(sumOf('invoice', 'debit') + sumOf('debitnote', 'debit'));   // debit notes add to what was billed
  const received = sumOf('payment', 'credit');
  const credits = money2(sumOf('creditnote', 'credit') - sumOf('refund', 'debit'));   // credit notes, less what was refunded
  const totalDebit = money2(inPeriod.reduce((sum, e) => sum + e.debit, 0));
  const totalCredit = money2(inPeriod.reduce((sum, e) => sum + e.credit, 0));
  const today = todayISO();
  const shownTo = !to || to > today ? today : to;
  const firstDate = all[0]?.date || '';
  const period = from ? `${dt(from)} to ${dt(shownTo)}` : firstDate ? `${dt(firstDate)} to ${dt(shownTo)}` : `Up to ${dt(shownTo)}`;
  // Money owed today, whatever the period (overdue counted on the current state of each invoice).
  const owedNow = money2(all.reduce((sum, e) => sum + e.debit - e.credit, 0));
  const overdue = all.filter(e => e.kind === 'invoice' && e.dueInfo.overdue);
  return { customer, from, to, rows, opening, invoiced, received, credits, hasCredits: inPeriod.some(e => e.kind === 'creditnote' || e.kind === 'refund'), totalDebit, totalCredit, closing: balance, period, owedNow, overdue, hasAny: all.length > 0 };
}

const stMoney = n => Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// The statement page itself. Inline styles so the same HTML is shown in the drawer and turned into the PDF.
function statementDocHTML(st) {
  const s = S.seller || {}, c = st.customer;
  const cell = 'padding:6px 8px;border-bottom:1px solid #e2e8f0;font-size:11.5px;vertical-align:top';
  const num = `${cell};text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums`;
  const head = 'padding:7px 8px;background:#1e293b;color:#fff;font-size:11px;font-weight:700;text-align:left;text-transform:uppercase;letter-spacing:.03em';
  const headR = `${head};text-align:right`;
  const box = (label, value, color = '#0f172a', bg = '#f8fafc', border = '#e2e8f0', pad = '0 4px') => `<td style="width:25%;padding:${pad}"><div style="border:1px solid ${border};background:${bg};border-radius:6px;padding:8px 10px"><div style="font-size:10px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:.03em">${label}</div><div style="font-size:15px;font-weight:700;color:${color};white-space:nowrap">₹${stMoney(value)}</div></div></td>`;
  const particulars = e => {
    if (e.kind === 'invoice') {
      const due = e.record.snapshot?.meta?.due;
      const tag = e.dueInfo.overdue ? ` <span style="display:inline-block;padding:0 6px;border-radius:9px;background:#fee2e2;color:#b91c1c;font-size:10px;font-weight:700">Overdue · ${e.dueInfo.days} day${e.dueInfo.days === 1 ? '' : 's'}</span>` : '';
      return `<b>Invoice ${esc(e.invoiceNo)}</b>${tag}${due ? `<div style="font-size:10.5px;color:#64748b">Due date ${esc(dt(due))}</div>` : ''}`;
    }
    if (e.kind === 'debitnote') return `<b>Debit note ${esc(e.invoiceNo)}</b><div style="font-size:10.5px;color:#64748b">Against invoice ${esc(e.against || '')}${e.reason ? ` · ${esc(e.reason)}` : ''}</div>`;
    if (e.kind === 'creditnote') return `<b>Credit note ${esc(e.invoiceNo)}</b><div style="font-size:10.5px;color:#64748b">Against invoice ${esc(e.against || '')}${e.reason ? ` · ${esc(e.reason)}` : ''}</div>`;
    if (e.kind === 'info') return `<span style="color:#64748b">Customer credit of ₹${stMoney(e.amount)} used</span><div style="font-size:10.5px;color:#64748b">Against invoice ${esc(e.invoiceNo)} (no new money)</div>`;
    const how = [e.mode ? payModeLabel(e.mode) : '', e.reference ? `Ref. ${esc(e.reference)}` : ''].filter(Boolean).join(' · ');
    if (e.kind === 'refund') return `Refund paid${how ? ` · ${how}` : ''}<div style="font-size:10.5px;color:#64748b">For credit note ${esc(e.invoiceNo)}</div>`;
    return `Payment received${how ? ` · ${how}` : ''}<div style="font-size:10.5px;color:#64748b">Against invoice ${esc(e.invoiceNo)}${e.note && !how ? ` · ${esc(e.note)}` : ''}</div>`;
  };
  const rows = [
    st.from ? `<tr><td style="${cell}">${esc(dt(st.from))}</td><td style="${cell}"><b>Opening balance</b></td><td style="${num}"></td><td style="${num}"></td><td style="${num};font-weight:700">${stMoney(st.opening)}</td></tr>` : '',
    ...st.rows.map(e => `<tr><td style="${cell};white-space:nowrap">${esc(dt(e.date))}</td><td style="${cell}">${particulars(e)}</td><td style="${num}">${e.debit ? stMoney(e.debit) : ''}</td><td style="${num};color:#15803d">${e.credit ? stMoney(e.credit) : ''}</td><td style="${num};font-weight:600">${stMoney(e.balance)}</td></tr>`)
  ].join('');
  const empty = !st.rows.length ? `<tr><td colspan="5" style="${cell};text-align:center;color:#64748b;padding:16px">No invoices or payments in this period.</td></tr>` : '';
  const sellerLines = [s.addr ? esc(s.addr).replace(/\n/g, '<br>') : '', sellerGstinShown(s) ? `GSTIN: ${esc(s.gstin)}` : '', [s.mobile ? `Phone: ${esc(s.mobile)}` : '', s.email ? esc(s.email) : ''].filter(Boolean).join(' · ')].filter(Boolean).join('<br>');
  const custLines = [c.billing ? esc(c.billing).replace(/\n/g, '<br>') : '', c.gstin ? `GSTIN: ${esc(c.gstin)}` : '', c.phone ? `Phone: ${esc(c.phone)}` : ''].filter(Boolean).join('<br>');
  return `<div class="statement-doc" style="font-family:Inter,Arial,Helvetica,sans-serif;color:#0f172a;background:#fff;width:100%;box-sizing:border-box;padding:4px 6px">
    <table style="width:100%;border-collapse:collapse"><tr>
      <td style="vertical-align:top">${s.logo ? `<img src="${esc(s.logo)}" alt="" style="max-height:48px;max-width:140px;margin-bottom:6px;display:block">` : ''}<div style="font-size:17px;font-weight:800">${esc(s.name || 'Your business')}</div><div style="font-size:11px;color:#475569;line-height:1.5">${sellerLines}</div></td>
      <td style="vertical-align:top;text-align:right;padding-right:4px;width:45%"><div style="font-size:18px;font-weight:800;color:#1e293b;white-space:nowrap">STATEMENT OF ACCOUNT</div><div style="font-size:11.5px;color:#475569;margin-top:2px">${esc(st.period)}</div><div style="font-size:11px;color:#64748b">Created on ${esc(dt(todayISO()))}</div></td>
    </tr></table>
    <div style="margin:12px 0;padding:9px 12px;border:1px solid #e2e8f0;border-radius:6px"><div style="font-size:10px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:.03em">Statement for</div><div style="font-size:14px;font-weight:700">${esc(c.name)}</div><div style="font-size:11px;color:#475569;line-height:1.5">${custLines}</div></div>
    <table style="width:100%;margin:0 0 12px;border-collapse:collapse;table-layout:fixed"><tr>
      ${box('Opening balance', st.opening, undefined, undefined, undefined, '0 6px 0 0')}${box('Invoiced', st.invoiced)}${box('Received', st.received, '#15803d')}${st.hasCredits ? box('Credit notes', st.credits, '#7c3aed') : ''}${box('Balance due', st.closing, st.closing > 0 ? '#b91c1c' : '#15803d', st.closing > 0 ? '#fef2f2' : '#f0fdf4', st.closing > 0 ? '#fca5a5' : '#bbf7d0', '0 0 0 6px')}
    </tr></table>
    <table style="width:100%;border-collapse:collapse">
      <thead><tr><th style="${head};width:13%">Date</th><th style="${head}">Particulars</th><th style="${headR};width:15%">Debit (₹)</th><th style="${headR};width:15%">Credit (₹)</th><th style="${headR};width:16%">Balance (₹)</th></tr></thead>
      <tbody>${rows}${empty}</tbody>
      <tfoot><tr><td style="${cell};background:#f1f5f9"></td><td style="${cell};background:#f1f5f9;font-weight:700">Closing balance</td><td style="${num};background:#f1f5f9;font-weight:700">${stMoney(st.totalDebit)}</td><td style="${num};background:#f1f5f9;font-weight:700;color:#15803d">${stMoney(st.totalCredit)}</td><td style="${num};background:#f1f5f9;font-weight:800;color:${st.closing > 0 ? '#b91c1c' : '#15803d'}">${stMoney(st.closing)}</td></tr></tfoot>
    </table>
    <div style="margin-top:10px;font-size:10.5px;color:#64748b">Debit: invoices billed${st.hasCredits ? ' and refunds paid' : ''}. Credit: payments received${st.hasCredits ? ' and credit notes' : ''}. A positive balance is the amount still to be paid.${st.overdue.length ? ` ${st.overdue.length} invoice${st.overdue.length === 1 ? ' is' : 's are'} past the due date.` : ''}</div>
    <div style="margin-top:4px;font-size:10px;color:#94a3b8">This is a computer-generated statement.</div>
  </div>`;
}

function statementControlsHTML() {
  return `<div class="statement-controls">
      <label class="statement-period"><span>Period</span>
        <select class="form-select form-select-sm" data-statement-range>${STATEMENT_RANGES.map(([v, l]) => `<option value="${v}" ${v === statementRange ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      ${statementRange === 'custom' ? `<div class="statement-custom">
        <input type="date" class="form-control form-control-sm" data-statement-from value="${esc(statementFrom)}" ${statementTo ? `max="${esc(statementTo)}"` : ''} aria-label="From date">
        <span>to</span>
        <input type="date" class="form-control form-control-sm" data-statement-to value="${esc(statementTo)}" ${statementFrom ? `min="${esc(statementFrom)}"` : ''} aria-label="To date"></div>` : ''}
    </div>`;
}

// The document now in the drawer, in one shape for every kind.
function activeDoc() {
  if (docSource) return docSource();
  const st = customerStatement(statementCustomerIndex);
  if (!st) return null;
  return {
    title: `Statement: ${st.customer.name}`,
    intro: st.owedNow > 0 ? `Owes ${rs(st.owedNow)} today${st.overdue.length ? ` · ${st.overdue.length} overdue` : ''}`
      : st.hasAny ? 'Nothing owed today. All invoices are paid.' : 'No saved invoices for this customer yet.',
    period: true, html: statementDocHTML(st), fileName: statementFileName(st), shareText: statementShareText(st), phone: st.customer.phone
  };
}
function renderStatement() {
  const d = activeDoc();
  if (!d) return;
  $('#statementDrawerTitle').textContent = d.title;
  $('#statementDrawerIntro').textContent = d.intro;
  $('#statementControls').innerHTML = d.period ? statementControlsHTML() : '';
  $('#statementPaper').innerHTML = d.html;
  fitStatementPaper();
}
// Small screens: shrink the page to fit, like a PDF preview (it is laid out for A4 width).
const STATEMENT_PAGE_WIDTH = 640;
function fitStatementPaper() {
  const paper = $('#statementPaper'), doc = paper?.querySelector('.statement-doc');
  if (!doc) return;
  doc.style.zoom = '';
  const room = paper.clientWidth - parseFloat(getComputedStyle(paper).paddingLeft) - parseFloat(getComputedStyle(paper).paddingRight);
  if (room > 0 && room < STATEMENT_PAGE_WIDTH) doc.style.zoom = String(room / STATEMENT_PAGE_WIDTH);
}
window.addEventListener('resize', () => { if ($('#statementDrawer')?.classList.contains('is-open')) fitStatementPaper(); });

function openStatement(index) {
  if (!importedCustomers[index]) return;
  if (typeof closeCustomerDetail === 'function' && $('#customerDetailDrawer')?.classList.contains('is-open')) closeCustomerDetail();
  docSource = null;
  statementCustomerIndex = index;
  showStatementDrawer();
}
// Any other document (it opens on top of the drawer it was opened from).
function openDocDrawer(source) {
  docSource = source;
  statementCustomerIndex = -1;
  showStatementDrawer();
}
function showStatementDrawer() {
  statementTrigger = document.activeElement;
  renderStatement();
  $('#statementBody').scrollTop = 0;
  requestAnimationFrame(fitStatementPaper);
  const drawer = $('#statementDrawer');
  drawer.inert = false;
  drawer.setAttribute('aria-hidden', 'false');
  drawer.classList.add('is-open');
  const backdrop = $('#statementDrawerBackdrop');
  backdrop.hidden = false;
  requestAnimationFrame(() => backdrop.classList.add('is-open'));
}

function closeStatement() {
  const drawer = $('#statementDrawer');
  if (!drawer?.classList.contains('is-open')) return;
  drawer.classList.remove('is-open');
  drawer.inert = true;
  drawer.setAttribute('aria-hidden', 'true');
  const backdrop = $('#statementDrawerBackdrop');
  backdrop.classList.remove('is-open');
  backdrop.hidden = true;
  if (statementTrigger?.isConnected) statementTrigger.focus();
  statementTrigger = null;
  statementCustomerIndex = -1;
  docSource = null;
}

const statementFileName = st => `Statement-${String(st.customer.name || 'customer').replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '')}-${todayISO()}.pdf`;

const STATEMENT_PDF_OPTIONS = fileName => ({
  margin: [10, 10, 10, 10], filename: fileName, image: { type: 'jpeg', quality: 0.95 },
  html2canvas: { scale: 2, useCORS: true, backgroundColor: '#ffffff', scrollX: 0, scrollY: 0 }, jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' },
  pagebreak: { mode: ['css', 'legacy'], avoid: 'tr' }
});
async function withStatementHolder(d, job) {
  if (typeof html2pdf === 'undefined') throw new Error('PDF library failed to load.');
  const holder = document.createElement('div');
  holder.style.cssText = 'position:fixed;left:0;top:0;width:700px;z-index:-1;opacity:0;pointer-events:none;background:#fff';
  holder.setAttribute('translate', 'no');
  holder.innerHTML = d.html;
  holder.firstElementChild.style.width = '700px';   // a little narrower than the A4 printable width (718px), so nothing is cut on the right
  document.body.appendChild(holder);
  try { return await job(html2pdf().set(STATEMENT_PDF_OPTIONS(d.fileName)).from(holder.firstElementChild)); } finally { holder.remove(); }
}
const statementPdfBlob = d => withStatementHolder(d, worker => worker.outputPdf('blob'));
// The picture the PDF is made from (used to check the layout).
const statementCanvasPng = d => withStatementHolder(d, async worker => {
  const canvas = await worker.toCanvas().get('canvas');
  return new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
});

function statementShareText(st) {
  return [
    `*Statement of account: ${st.customer.name}*`,
    st.period,
    `Invoiced: Rs. ${stMoney(st.invoiced)}`,
    `Received: Rs. ${stMoney(st.received)}`,
    st.hasCredits ? `Credit notes: Rs. ${stMoney(st.credits)}` : '',
    `*Balance due: Rs. ${stMoney(st.closing)}*`,
    '',
    S.seller?.name ? `From: ${S.seller.name}${S.seller.mobile ? ` (${S.seller.mobile})` : ''}` : ''
  ].filter((line, i, all) => line || (i && all[i - 1] !== '')).join('\n');
}

async function statementAction(kind) {
  const d = activeDoc();
  if (!d) return;
  const buttons = [...document.querySelectorAll('[data-statement-download], [data-statement-share]')];
  buttons.forEach(b => { b.disabled = true; });
  showToast('Creating the PDF…');
  try {
    const blob = await statementPdfBlob(d);
    const name = d.fileName;
    if (kind === 'share') {
      const file = new File([blob], name, { type: 'application/pdf' });
      const text = d.shareText;
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try { await navigator.share({ files: [file], title: name, text }); return; }
        catch (err) { if (err.name === 'AbortError') return; }
      }
      downloadBlob(blob, name);
      let digits = String(d.phone || '').replace(/\D/g, '');
      if (digits.length === 10) digits = '91' + digits;
      window.open(`https://wa.me/${digits.length >= 11 ? digits : ''}?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
      showToast(`${name} was downloaded. Attach it in the WhatsApp chat (use the + / paperclip button).`, { type: 'success' });
      return;
    }
    downloadBlob(blob, name);
    showToast(`${name} saved to your Downloads folder.`, { type: 'success' });
  } catch (error) {
    console.warn('Statement PDF failed.', error);
    showToast('Could not create the PDF. Please try again.', { type: 'error' });
  } finally {
    buttons.forEach(b => { b.disabled = false; });
  }
}

document.addEventListener('click', e => {
  const open = e.target.closest?.('[data-customer-statement]');
  if (open) { openStatement(+open.dataset.customerStatement); return; }
  if (e.target.closest?.('[data-statement-close]')) { closeStatement(); return; }
  if (e.target.closest?.('[data-statement-download]')) { statementAction('download'); return; }
  if (e.target.closest?.('[data-statement-share]')) statementAction('share');
});
document.addEventListener('change', e => {
  const t = e.target;
  if (!t.closest?.('#statementDrawer')) return;
  if (t.matches('[data-statement-range]')) {
    statementRange = t.value;
    if (statementRange === 'custom' && !statementFrom) { const [f, to] = statementBounds('this-month'); statementFrom = f; statementTo = to; }
    renderStatement();
  } else if (t.matches('[data-statement-from]')) { statementFrom = t.value; renderStatement(); }
  else if (t.matches('[data-statement-to]')) { statementTo = t.value; renderStatement(); }
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && $('#statementDrawer')?.classList.contains('is-open')) { e.stopImmediatePropagation(); closeStatement(); }
}, true);
