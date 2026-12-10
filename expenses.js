/* Expenses: money spent to run the business that is not stock bought for sale: rent, electricity, salaries,
   transport, phone and so on. Saved in expenses.csv in the data folder. An expense with a GST bill from a supplier
   with a GSTIN gives input tax credit, like a purchase bill.
   Loaded after purchases.js and before app.js — it only declares things; app.js globals are used when it runs. */

const EXPENSES_FILE = 'expenses.csv';
const EXPENSE_HEADERS = ['id', 'date', 'category', 'paid_to', 'bill_no', 'gstin', 'taxable', 'gst_rate', 'cgst', 'sgst', 'igst', 'total', 'pay_mode', 'reference', 'note', 'created', 'credit_blocked'];
const EXPENSE_CATEGORIES = ['Rent', 'Electricity', 'Salaries & wages', 'Transport & delivery', 'Phone & internet', 'Repairs & maintenance', 'Office & shop supplies', 'Fuel', 'Bank charges', 'Advertising', 'Accountant & legal fees', 'Packing material', 'Water', 'Tea & refreshments', 'Other'];
const EXPENSE_RANGES = [['this-month', 'This month'], ['last-month', 'Last month'], ['this-quarter', 'This quarter'], ['this-fy', 'This financial year'], ['last-fy', 'Last financial year'], ['all', 'All time']];

let expenses = [];
let expensesHandle = null;
let expenseRange = 'this-fy';
let expenseCategory = '';
let expenseSearch = '';
let expenseEditId = '';
let expenseTrigger = null;
let expenseDraft = null;
let expenseCatsOpen = false;   // more categories than fit on one line: all of them are shown

/* ---------- the file ---------- */
function expensesCsv(list) {
  return `﻿${EXPENSE_HEADERS.join(',')}\r\n${list.map(x => [x.id, x.date, x.category, x.paidTo, x.billNo, x.gstin, money2(x.taxable).toFixed(2), x.gstRate, money2(x.cgst).toFixed(2), money2(x.sgst).toFixed(2), money2(x.igst).toFixed(2), money2(x.total).toFixed(2), x.payMode, x.reference, x.note, x.created, x.blocked ? 'yes' : ''].map(v => csvQuote(v ?? '')).join(',')).join('\r\n')}${list.length ? '\r\n' : ''}`;
}
function parseExpensesCsv(text) {
  const t = csvTable(text);
  const c = { id: t.col('id'), date: t.col('date'), category: t.col('category'), paidTo: t.col('paidto', 'payee'), billNo: t.col('billno'), gstin: t.col('gstin'), taxable: t.col('taxable', 'amount'), gstRate: t.col('gstrate', 'gst'), cgst: t.col('cgst'), sgst: t.col('sgst'), igst: t.col('igst'), total: t.col('total'), payMode: t.col('paymode', 'mode'), reference: t.col('reference'), note: t.col('note'), created: t.col('created'), blocked: t.col('creditblocked') };
  return t.rows.map(r => {
    const v = k => cell(r, c[k]);
    const taxable = money2(v('taxable')), cgst = money2(v('cgst')), sgst = money2(v('sgst')), igst = money2(v('igst'));
    return {
      id: v('id') || newRecordId('E'), date: v('date'), category: v('category') || 'Other', paidTo: v('paidTo'), billNo: v('billNo'), gstin: String(v('gstin')).toUpperCase(),
      taxable, gstRate: +v('gstRate') || 0, cgst, sgst, igst, total: money2(v('total')) || money2(taxable + cgst + sgst + igst),
      payMode: v('payMode') || 'cash', reference: v('reference'), note: v('note'), created: v('created'), blocked: /^(yes|true|1)$/i.test(String(v('blocked') || '').trim())
    };
  }).filter(x => x.date && x.total > 0);
}
async function connectExpenseFile(directory) {
  expenses = []; expensesHandle = null;
  if (!directory) return;
  try {
    const f = await openDataFile(directory, EXPENSES_FILE, expensesCsv([]));
    expenses = parseExpensesCsv(f.text); expensesHandle = f.handle;
  } catch (error) { console.warn('Could not open expenses.csv.', error); }
}
async function reloadExpenseFile() {
  try { if (expensesHandle) expenses = parseExpensesCsv(await (await expensesHandle.getFile()).text()); } catch (error) { console.warn('Could not read expenses.csv.', error); }
}
function disconnectExpenseFile() { expenses = []; expensesHandle = null; }
async function persistExpenses(list) {
  if (!expensesHandle) throw new Error('expenses.csv is not connected. Connect the data folder again.');
  await writeFileBytes(expensesHandle, expensesCsv(list));
  if (typeof auditList === 'function') auditList('Expense', expenses, list, x => x.id, x => `${x.category} ${dt(x.date)}`);   // Rule 56 edit log
  expenses = list;
}
async function addExpenseFileToZip(zip) {
  if (expensesHandle) zip.file(`csv/${EXPENSES_FILE}`, await (await expensesHandle.getFile()).text());
}
async function restoreExpenseFileFromZip(zip) {
  const entry = zip.file(/(^|\/)expenses\.csv$/i)[0];
  if (!entry || !expensesHandle) return;
  try { const text = await entry.async('string'); parseExpensesCsv(text); await writeFileBytes(expensesHandle, text.startsWith('﻿') ? text : `﻿${text}`); }
  catch (error) { console.warn('expenses.csv in the backup could not be restored.', error); }
  await reloadExpenseFile();
}

/* ---------- figures ---------- */
const expenseGst = x => money2(x.cgst + x.sgst + x.igst);
const expenseClaimable = x => Boolean(x.gstin) && expenseGst(x) > 0 && !x.blocked;   // GST credit needs the supplier's GSTIN on the bill
const inExpenseRange = (x, range) => { const [from, to] = statementBounds(range); return (!from || x.date >= from) && (!to || x.date <= to); };
// The GST inside an amount paid (the amount paid includes GST).
function expenseSplit(total, rate, gstin) {
  total = money2(total); rate = +rate || 0;
  const taxable = rate ? money2(total * 100 / (100 + rate)) : total;
  const tax = money2(total - taxable);
  const own = typeof sellerStateCode === 'function' ? sellerStateCode() : '', theirs = gstin ? stateFromGstin(gstin) : '';
  const intra = !own || !theirs || own === theirs;
  return { taxable, tax, cgst: intra ? money2(tax / 2) : 0, sgst: intra ? money2(tax - money2(tax / 2)) : 0, igst: intra ? 0 : tax, total };
}
const expenseCategoriesInUse = () => [...new Set([...EXPENSE_CATEGORIES, ...expenses.map(x => x.category)].filter(Boolean))];

/* ---------- the page ---------- */
function expensePageFor(sec) {
  if (sec !== 'expenses') return null;
  return { title: 'Expenses', intro: 'Money spent to run the business: rent, electricity, salaries, transport and more.', html: expensesPageHTML() };
}
function expensesPageHTML() {
  const card = (cls, label, value, sub) => `<div class="kpi-card ${cls}"><span class="kpi-label">${label}</span><span class="kpi-value">${value}</span><span class="kpi-sub">${sub}</span></div>`;
  const sum = list => money2(list.reduce((a, x) => a + x.total, 0));
  const month = expenses.filter(x => inExpenseRange(x, 'this-month')), lastMonth = expenses.filter(x => inExpenseRange(x, 'last-month')), fy = expenses.filter(x => inExpenseRange(x, 'this-fy'));
  const byCat = list => { const m = new Map(); list.forEach(x => m.set(x.category, money2((m.get(x.category) || 0) + x.total))); return [...m.entries()].sort((a, b) => b[1] - a[1]); };
  const topMonth = byCat(month)[0];
  const itcFy = money2(fy.filter(expenseClaimable).reduce((a, x) => a + expenseGst(x), 0));
  const diff = money2(sum(month) - sum(lastMonth));

  const q = expenseSearch.trim().toLowerCase();
  const inPeriod = expenses.filter(x => inExpenseRange(x, expenseRange));
  const cats = byCat(inPeriod);
  const periodTotal = sum(inPeriod);
  const list = inPeriod.map((x, index) => ({ x, index }))
    .filter(({ x }) => (!expenseCategory || x.category === expenseCategory) && (!q || [x.category, x.paidTo, x.billNo, x.note, x.reference].some(v => String(v || '').toLowerCase().includes(q))))
    .sort((a, b) => String(b.x.date).localeCompare(String(a.x.date)) || String(b.x.created).localeCompare(String(a.x.created)));
  purchaseTableState('expenses');
  applyTableSort('expenses', list, { date: r => r.x.date, category: r => r.x.category.toLowerCase(), paidTo: r => String(r.x.paidTo || '').toLowerCase(), taxable: r => r.x.taxable, gst: r => expenseGst(r.x), total: r => r.x.total, mode: r => r.x.payMode });
  const page = pageOf('expenses', list);
  const shownTotal = sum(list.map(r => r.x));
  const rows = list.length ? page.rows.map(({ x }, i) => `<tr>
      <th scope="row" class="directory-row-number">${page.start + i + 1}</th>
      <td class="text-nowrap">${esc(dt(x.date))}</td>
      <td><span class="expense-cat">${esc(x.category)}</span></td>
      <td><div class="cell-stack"><span>${esc(x.paidTo || '—')}</span>${x.billNo || x.note ? `<div class="item-sub">${[x.billNo ? `Bill ${esc(x.billNo)}` : '', esc(x.note || '')].filter(Boolean).join(' · ')}</div>` : ''}</div></td>
      <td class="text-end"><div class="cell-stack">${expenseGst(x) ? `<span class="text-nowrap">${rs(expenseGst(x))}</span><div class="item-sub">${x.gstRate}%${expenseClaimable(x) ? ' · claimable' : x.blocked ? ' · credit blocked' : ' · no GSTIN'}</div>` : '<span class="text-muted">—</span>'}</div></td>
      <td class="text-end text-nowrap"><b>${rs(x.total)}</b></td>
      <td><div class="cell-stack"><span>${esc(payModeLabel(x.payMode))}</span>${x.reference ? `<div class="item-sub">Ref. ${esc(x.reference)}</div>` : ''}</div></td>
      <td class="directory-row-actions"><button type="button" class="btn btn-sm btn-outline-primary" data-expense-edit="${esc(x.id)}">Edit</button><button type="button" class="btn btn-sm btn-outline-danger" data-expense-delete="${esc(x.id)}">Delete</button></td>
    </tr>`).join('')
    : `<tr><td colspan="8" class="customer-directory-empty">${q || expenseCategory ? 'No expenses match.' : expenses.length ? 'No expenses in this period.' : 'No expenses yet. Add rent, electricity, salaries and other running costs with + Add expense.'}</td></tr>`;
  const share = v => { const pct = periodTotal ? v / periodTotal * 100 : 0; return pct && pct < 1 ? '<1%' : `${Math.round(pct)}%`; };
  const tile = (value, name, pct, amount, width) => `<button type="button" class="expense-tile ${expenseCategory === value ? 'is-active' : ''}" data-expense-cat="${esc(value)}" aria-pressed="${expenseCategory === value}" title="${esc(name)}: ${esc(rs(amount))}">
          <span class="expense-tile-name">${esc(name)}</span>
          <span class="expense-tile-amount">${rs(amount)}</span>
          <span class="expense-tile-foot"><span class="expense-tile-track"><span style="width:${width.toFixed(1)}%"></span></span><span class="expense-tile-share">${pct}</span></span>
        </button>`;
  // One line, no scrolling: "All", then each category, biggest first. With too many for the line, the smallest go behind "+ N more".
  const FIT = 8;   // cards on one line, "All" included
  const tooMany = cats.length + 1 > FIT;
  const open = tooMany && (expenseCatsOpen || cats.findIndex(([c]) => c === expenseCategory) >= FIT - 2);
  const shown = tooMany && !open ? cats.slice(0, FIT - 2) : cats;
  const rest = cats.slice(shown.length);
  const moreCard = !tooMany ? '' : `<button type="button" class="expense-tile expense-tile-more" data-expense-more="${open ? 'less' : 'more'}" aria-expanded="${open}">
          ${open ? '<span class="expense-tile-amount">Show less</span>' : `<span class="expense-tile-name">+ ${rest.length} more</span><span class="expense-tile-amount">${rs(sum(rest.map(([, v]) => ({ total: v }))))}</span><span class="expense-tile-foot">Show all ▾</span>`}
        </button>`;
  const categories = cats.length || expenseCategory ? `<section class="expense-cats" aria-label="Spending by category">
      <div class="expense-cats-head"><strong>Spending by category</strong><span>Click a category to see only its expenses.</span></div>
      <div class="expense-cats-row" style="--cols:${Math.max(5, Math.min(cats.length + 1, FIT))}">${tile('', 'All', cats.length ? '100%' : '0%', periodTotal, cats.length ? 100 : 0)}${shown.map(([c, v]) => tile(c, c, share(v), v, periodTotal ? v / periodTotal * 100 : 0)).join('')}${moreCard}</div>
    </section>` : '';
  return `
    <div class="kpi-grid">
      ${card('kpi-blue', 'This Month', rs(sum(month)), `${month.length} expense${month.length === 1 ? '' : 's'}${lastMonth.length ? ` · ${diff > 0 ? `${rs(diff)} more than last month` : diff < 0 ? `${rs(-diff)} less than last month` : 'the same as last month'}` : ''}`)}
      ${card('kpi-green', 'This Financial Year', rs(sum(fy)), `${fy.length} expense${fy.length === 1 ? '' : 's'}`)}
      ${card('kpi-violet', 'GST credit (estimate)', rs(itcFy), 'This financial year, from GST bills with the GSTIN, not blocked')}
      ${card('kpi-amber', 'Biggest This Month', topMonth ? esc(topMonth[0]) : '—', topMonth ? rs(topMonth[1]) : 'No expenses this month')}
    </div>
    ${expensesHandle ? '' : '<div class="alert alert-warning" role="status">Connect your data folder to add expenses. They are saved in expenses.csv.</div>'}
    <div class="customer-directory-heading purchase-heading">
      <div class="purchase-heading-text"><strong>Expenses</strong><div class="form-text">Running costs of the business, not stock you buy to sell (that goes in Purchase Bills). They are taken off your profit in Reports.</div></div>
      <div class="customer-directory-tools purchase-tools">
        <div class="directory-search-control"><input class="form-control form-control-sm" type="search" data-expense-search value="${esc(expenseSearch)}" placeholder="Paid to, category, bill no. or note" aria-label="Search expenses"><svg class="directory-search-icon" viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.5"></circle><path d="m10.5 10.5 3 3"></path></svg></div>
        <select class="form-select form-select-sm customer-filter-select" data-expense-range aria-label="Period">${EXPENSE_RANGES.map(([v, l]) => `<option value="${v}" ${expenseRange === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
        <div class="purchase-add-group"><button type="button" class="btn btn-primary directory-add-btn" data-expense-new>+ Add expense</button></div>
      </div>
    </div>
    ${categories}
    <div class="customer-directory-table-wrap"><table class="table table-sm table-striped table-hover table-bordered align-middle customer-directory-table expense-table">
      <thead class="table-light"><tr><th scope="col">#</th>${sortHeader('expenses', 'date', 'Date')}${sortHeader('expenses', 'category', 'Category')}${sortHeader('expenses', 'paidTo', 'Paid To')}${sortHeader('expenses', 'gst', 'GST', 'text-end')}${sortHeader('expenses', 'total', 'Amount Paid', 'text-end')}${sortHeader('expenses', 'mode', 'Paid By')}<th scope="col">Action</th></tr></thead>
      <tbody>${rows}</tbody>
      ${list.length ? `<tfoot><tr><th></th><th colspan="4">${expenseCategory ? esc(expenseCategory) : 'Total'} · ${list.length} expense${list.length === 1 ? '' : 's'}</th><th class="text-end text-nowrap">${rs(shownTotal)}</th><th colspan="2"></th></tr></tfoot>` : ''}
    </table></div>
    ${directoryPaginationHTML('expenses', list.length)}`;
}

/* ---------- add / edit drawer ---------- */
function expenseDrawerHTML() {
  const d = expenseDraft;
  const split = expenseSplit(d.total, d.hasGst ? d.gstRate : 0, d.hasGst ? d.gstin : '');
  const payees = [...new Set([...expenses.map(x => x.paidTo), ...(typeof suppliers !== 'undefined' ? suppliers.map(s => s.name) : [])].filter(Boolean))].sort();
  $('#expenseTitle').textContent = expenseEditId ? 'Edit expense' : 'Add an expense';
  $('#expenseSubmit').textContent = expenseEditId ? 'Save changes' : 'Save expense';
  $('#expenseBody').innerHTML = `
    <div class="profile-drawer-grid">
      <label class="customer-drawer-field">Date<input class="form-control" type="date" name="exDate" value="${esc(d.date)}" max="${todayISO()}"></label>
      <label class="customer-drawer-field">Category<input class="form-control" name="exCategory" list="exCategories" maxlength="40" value="${esc(d.category)}" placeholder="Choose or type" autocomplete="off">
        <datalist id="exCategories">${expenseCategoriesInUse().map(c => `<option value="${esc(c)}"></option>`).join('')}</datalist></label>
      <label class="customer-drawer-field">Amount paid (₹)<input class="form-control" name="exTotal" inputmode="decimal" value="${esc(d.total)}" placeholder="0.00" autocomplete="off"></label>
      <label class="customer-drawer-field">Paid to <small class="text-muted">optional</small><input class="form-control" name="exPaidTo" list="exPayees" maxlength="80" value="${esc(d.paidTo)}" placeholder="Landlord, staff name, shop…" autocomplete="off">
        <datalist id="exPayees">${payees.map(p => `<option value="${esc(p)}"></option>`).join('')}</datalist></label>
      <label class="customer-drawer-field">Paid by<select class="form-select" name="exMode">${PAYMENT_MODES.map(([k, l]) => `<option value="${k}" ${k === d.payMode ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="customer-drawer-field">Reference no. <small class="text-muted">optional</small><input class="form-control" name="exRef" maxlength="60" value="${esc(d.reference)}" placeholder="UPI ref. or cheque no." autocomplete="off"></label>
    </div>
    <div class="expense-gst-box">
      <label class="cn-check"><input type="checkbox" class="form-check-input" name="exHasGst" ${d.hasGst ? 'checked' : ''}> I have a GST bill for this (the amount includes GST)</label>
      ${d.hasGst ? `<div class="profile-drawer-grid mt-2">
        <label class="customer-drawer-field">GST rate<select class="form-select" name="exRate">${[5, 12, 18, 28, 40].map(g => `<option value="${g}" ${+d.gstRate === g ? 'selected' : ''}>${g}%</option>`).join('')}</select></label>
        <label class="customer-drawer-field">Bill no. <small class="text-muted">optional</small><input class="form-control" name="exBillNo" maxlength="40" value="${esc(d.billNo)}" autocomplete="off"></label>
        <label class="customer-drawer-field profile-drawer-wide">Their GSTIN <small class="text-muted">needed to claim the GST</small><input class="form-control text-uppercase" name="exGstin" maxlength="15" value="${esc(d.gstin)}" placeholder="As printed on the bill" autocomplete="off"></label>
      </div>
      <div class="expense-split" id="exSplit">${expenseSplitHTML(split, d)}</div>
      <label class="cn-check mt-2"><input type="checkbox" class="form-check-input" name="exBlocked" ${d.blocked ? 'checked' : ''}> Credit not allowed (section 17(5)): tick this for food and drink, outdoor catering, cars (up to 13 seats), club or gym fees, health or beauty services, building work for yourself, or personal use. The GST then counts as part of the expense.</label>` : ''}
    </div>
    <label class="customer-drawer-field cn-note">Note <small class="text-muted">(optional)</small><input class="form-control" name="exNote" maxlength="200" value="${esc(d.note)}" placeholder="For example: October rent"></label>`;
  $('#expenseError').hidden = true;
}
function expenseSplitHTML(split, d) {
  if (!(split.total > 0)) return '<span class="text-muted">Enter the amount paid to see the GST in it.</span>';
  return `Before GST <b>${rs(split.taxable)}</b> + GST <b>${rs(split.tax)}</b>${split.igst ? ' (IGST)' : ' (CGST + SGST)'} = <b>${rs(split.total)}</b>
    <div class="${d.gstin && !d.blocked ? 'text-success' : 'text-warning-emphasis'}">${d.blocked ? 'Credit blocked: the GST is counted as part of the expense.' : d.gstin ? `You may be able to claim ${rs(split.tax)} as GST credit, if the supplier has filed their return and the bill shows in your GSTR-2B.` : 'Without their GSTIN the GST cannot be claimed; it is counted as part of the expense.'}</div>`;
}
function openExpenseDrawer(id = '') {
  if (!expensesHandle) { showToast('Connect your data folder first. Expenses are saved in expenses.csv.', { type: 'error' }); return; }
  const x = id ? expenses.find(e => e.id === id) : null;
  expenseEditId = x ? x.id : '';
  const last = expenses.slice().sort((a, b) => String(b.created).localeCompare(String(a.created)))[0];
  expenseDraft = x
    ? { date: x.date, category: x.category, total: x.total.toFixed(2), paidTo: x.paidTo, payMode: x.payMode, reference: x.reference, hasGst: expenseGst(x) > 0, gstRate: x.gstRate || 18, billNo: x.billNo, gstin: x.gstin, note: x.note, blocked: Boolean(x.blocked) }
    : { date: todayISO(), category: expenseCategory || '', total: '', paidTo: '', payMode: last?.payMode || defaultPayMode(), reference: '', hasGst: false, gstRate: 18, billNo: '', gstin: '', note: '', blocked: false };
  expenseTrigger = document.activeElement;
  expenseDrawerHTML();
  const drawer = $('#expenseDrawer');
  drawer.inert = false; drawer.setAttribute('aria-hidden', 'false'); drawer.classList.add('is-open');
  const backdrop = $('#expenseBackdrop'); backdrop.hidden = false; requestAnimationFrame(() => backdrop.classList.add('is-open'));
  setTimeout(() => $(x ? '[name="exTotal"]' : '[name="exCategory"]')?.focus(), 260);
}
function closeExpenseDrawer() {
  const drawer = $('#expenseDrawer');
  if (!drawer?.classList.contains('is-open')) return;
  drawer.classList.remove('is-open'); drawer.inert = true; drawer.setAttribute('aria-hidden', 'true');
  const backdrop = $('#expenseBackdrop'); backdrop.classList.remove('is-open'); backdrop.hidden = true;
  if (expenseTrigger?.isConnected) expenseTrigger.focus();
  expenseTrigger = null; expenseDraft = null; expenseEditId = '';
}
async function saveExpense() {
  const d = expenseDraft;
  if (!d) return;
  $('#expenseBody').querySelectorAll('.is-invalid').forEach(el => el.classList.remove('is-invalid'));
  const err = (m, f) => { $('#expenseError').textContent = m; $('#expenseError').hidden = false; if (f) { f.classList.add('is-invalid'); f.focus(); } };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.date)) return err('Choose the date you paid.', $('[name="exDate"]'));
  if (d.date > todayISO()) return err('The date cannot be in the future.', $('[name="exDate"]'));
  const category = String(d.category || '').trim();
  if (!category) return err('Choose a category, for example Rent or Electricity.', $('[name="exCategory"]'));
  const totalText = String(d.total || '').replace(/[,\s₹]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(totalText) || !(+totalText > 0)) return err('Enter the amount paid, for example 15000 or 1250.50.', $('[name="exTotal"]'));
  const gstin = d.hasGst ? String(d.gstin || '').trim().toUpperCase() : '';
  if (gstin && validateGstin(gstin).status === 'error') return err('This GSTIN is not valid. Check it, or leave it blank.', $('[name="exGstin"]'));
  const split = expenseSplit(totalText, d.hasGst ? d.gstRate : 0, gstin);
  const old = expenseEditId ? expenses.find(x => x.id === expenseEditId) : null;
  const record = {
    id: old?.id || newRecordId('E'), date: d.date, category, paidTo: String(d.paidTo || '').trim(), billNo: d.hasGst ? String(d.billNo || '').trim() : '', gstin,
    taxable: split.taxable, gstRate: d.hasGst ? +d.gstRate : 0, cgst: split.cgst, sgst: split.sgst, igst: split.igst, total: split.total,
    payMode: d.payMode || 'cash', reference: String(d.reference || '').trim(), note: String(d.note || '').trim(), created: old?.created || new Date().toISOString(), blocked: d.hasGst && Boolean(d.blocked)
  };
  const button = $('#expenseSubmit');
  button.disabled = true;
  try {
    await persistExpenses(old ? expenses.map(x => (x.id === old.id ? record : x)) : [...expenses, record]);
    rememberPayMode(record.payMode);
    if (!inExpenseRange(record, expenseRange)) expenseRange = 'all';   // keep the new expense in view
    closeExpenseDrawer();
    openEditor('expenses');
    showToast(`${old ? 'Expense updated' : 'Expense saved'}: ${category} ${rs(record.total)}${record.paidTo ? ` to ${record.paidTo}` : ''}.${expenseClaimable(record) ? ` GST credit ${rs(expenseGst(record))}.` : ''}`, { type: 'success' });
  } catch (error) { err(error.message || 'Could not save the expense.'); }
  finally { button.disabled = false; }
}
function deleteExpense(id) {
  const x = expenses.find(e => e.id === id);
  if (!x) return;
  confirmDestructiveAction({
    title: 'Delete this expense?', message: `${x.category}, ${rs(x.total)}${x.paidTo ? ` to ${x.paidTo}` : ''} on ${dt(x.date)} will be deleted.`, confirmLabel: 'Delete Expense',
    action: async () => { await persistExpenses(expenses.filter(e => e.id !== id)); openEditor('expenses'); showToast('Expense deleted.', { type: 'info' }); }
  });
}

/* ---------- events ---------- */
document.addEventListener('click', e => {
  const t = e.target;
  if (t.closest?.('[data-expense-new]')) { openExpenseDrawer(); return; }
  const ed = t.closest?.('[data-expense-edit]'); if (ed) { openExpenseDrawer(ed.dataset.expenseEdit); return; }
  const dl = t.closest?.('[data-expense-delete]'); if (dl) { deleteExpense(dl.dataset.expenseDelete); return; }
  const cat = t.closest?.('[data-expense-cat]'); if (cat) { expenseCategory = expenseCategory === cat.dataset.expenseCat ? '' : cat.dataset.expenseCat; purchaseTableState('expenses').page = 1; openEditor('expenses'); return; }
  const more = t.closest?.('[data-expense-more]');
  if (more) {
    expenseCatsOpen = more.dataset.expenseMore === 'more';
    if (!expenseCatsOpen) expenseCategory = '';   // a hidden category cannot stay chosen
    openEditor('expenses'); return;
  }
  if (t.closest?.('[data-expense-close]')) closeExpenseDrawer();
});
let expenseSearchTimer = null;
document.addEventListener('input', e => {
  const t = e.target;
  if (t.matches?.('[data-expense-search]')) {
    expenseSearch = t.value;
    clearTimeout(expenseSearchTimer);
    expenseSearchTimer = setTimeout(() => { purchaseTableState('expenses').page = 1; openEditor('expenses'); const box = document.querySelector('[data-expense-search]'); if (box) { box.focus(); box.setSelectionRange(box.value.length, box.value.length); } }, 250);
    return;
  }
  if (!expenseDraft || !t.closest?.('#expenseDrawer')) return;
  if (t.name === 'exTotal') { const clean = t.value.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1'); if (clean !== t.value) t.value = clean; expenseDraft.total = clean; }
  if (t.name === 'exCategory') expenseDraft.category = t.value;
  if (t.name === 'exPaidTo') expenseDraft.paidTo = t.value;
  if (t.name === 'exRef') expenseDraft.reference = t.value;
  if (t.name === 'exBillNo') expenseDraft.billNo = t.value;
  if (t.name === 'exGstin') expenseDraft.gstin = t.value.toUpperCase();
  if (t.name === 'exNote') expenseDraft.note = t.value;
  if (['exTotal', 'exGstin'].includes(t.name) && $('#exSplit')) $('#exSplit').innerHTML = expenseSplitHTML(expenseSplit(expenseDraft.total, expenseDraft.gstRate, expenseDraft.gstin), expenseDraft);
});
document.addEventListener('change', e => {
  const t = e.target;
  if (t.matches?.('[data-expense-range]')) { expenseRange = t.value; purchaseTableState('expenses').page = 1; openEditor('expenses'); return; }
  if (!expenseDraft || !t.closest?.('#expenseDrawer')) return;
  if (t.name === 'exDate') expenseDraft.date = t.value;
  if (t.name === 'exMode') expenseDraft.payMode = t.value;
  if (t.name === 'exBlocked') { expenseDraft.blocked = t.checked; $('#exSplit').innerHTML = expenseSplitHTML(expenseSplit(expenseDraft.total, expenseDraft.gstRate, expenseDraft.gstin), expenseDraft); }
  if (t.name === 'exHasGst') { expenseDraft.hasGst = t.checked; expenseDrawerHTML(); }
  if (t.name === 'exRate') { expenseDraft.gstRate = +t.value; $('#exSplit').innerHTML = expenseSplitHTML(expenseSplit(expenseDraft.total, expenseDraft.gstRate, expenseDraft.gstin), expenseDraft); }
});
document.addEventListener('submit', e => {
  if (e.target.id !== 'expenseForm') return;
  e.preventDefault();
  saveExpense();
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && $('#expenseDrawer')?.classList.contains('is-open') && !document.querySelector('.modal.show')) { e.stopImmediatePropagation(); closeExpenseDrawer(); }
}, true);
