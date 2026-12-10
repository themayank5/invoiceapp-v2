/* InvoiceGen – suppliers, supplies (delivery challans) and purchase bills (the buying side).

   A supply is one delivery with its challan (supplies.csv). It adds stock when saved and can be paid in advance.
   At the end of the month the supplier's final bill is made from the supplies it covers ("Make final bill"):
   it records the GST (input tax credit) and what you owe; it never adds stock again. A bill can also be entered
   directly (one bill per delivery): then the bill itself adds stock, as before.

   Two files in the connected data folder (created when missing, like payments.csv):
     suppliers.csv  id, name, gstin, phone, email, address, state, active
     purchases.csv  id, bill_no, bill_date, supplier_id, supplier, taxable, cgst, sgst, igst, total, lines, note, created
   A purchase bill is what a supplier gave you. Saving it:
     - adds the quantities to stock for items in Item Details that track stock,
     - can update each item's purchase price (on by default),
     - records the GST you paid (input tax credit), split into CGST + SGST (same state) or IGST.
   Editing or deleting a bill moves stock back by the difference.

   Loaded after creditnotes.js and before app.js; it only declares things. */

const SUPPLIERS_FILE = 'suppliers.csv';
const PURCHASES_FILE = 'purchases.csv';
const SUPPLIES_FILE = 'supplies.csv';
const SUPPLY_HEADERS = ['id', 'challan_no', 'supply_date', 'supplier_id', 'supplier', 'taxable', 'cgst', 'sgst', 'igst', 'total', 'lines', 'note', 'created', 'bill_id', 'payments'];
const SUPPLIER_HEADERS = ['id', 'name', 'gstin', 'phone', 'email', 'address', 'state', 'active'];
const PURCHASE_HEADERS = ['id', 'bill_no', 'bill_date', 'supplier_id', 'supplier', 'taxable', 'cgst', 'sgst', 'igst', 'total', 'lines', 'note', 'created', 'due_date', 'payments', 'from_supplies', 'returns', 'credit_blocked'];
let purchaseFilter = 'all';   // all | paid | part | notpaid | due | overdue
let suppliers = [];
let purchases = [];
let suppliersHandle = null;
let purchasesHandle = null;
let supplies = [];
let suppliesHandle = null;
let supplierSearch = '';
let purchaseSearch = '';
let supplierEditId = '';

const newRecordId = prefix => `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.toUpperCase();
const csvQuote = value => `"${csvSafeText(value).replace(/"/g, '""')}"`;
const supplierKey = name => String(name || '').trim().toLowerCase();
const stateFromGstin = gstin => { const code = String(gstin || '').trim().slice(0, 2); return STATES.some(([c]) => c === code) ? code : ''; };

/* ---------- the two files ---------- */
function suppliersCsv(list) {
  return `﻿${SUPPLIER_HEADERS.join(',')}\r\n${list.map(s => [s.id, s.name, s.gstin, s.phone, s.email, s.address, s.state, s.active === false ? 'no' : 'yes'].map(csvQuote).join(',')).join('\r\n')}${list.length ? '\r\n' : ''}`;
}
function purchasesCsv(list) {
  return `﻿${PURCHASE_HEADERS.join(',')}\r\n${list.map(b => [b.id, b.billNo, b.billDate, b.supplierId, b.supplierName, money2(b.taxable).toFixed(2), money2(b.cgst).toFixed(2), money2(b.sgst).toFixed(2), money2(b.igst).toFixed(2), money2(b.total).toFixed(2), JSON.stringify(b.lines || []), b.note || '', b.created || '', b.dueDate || '', JSON.stringify(b.payments || []), JSON.stringify(b.fromSupplies || []), JSON.stringify(b.returns || []), b.blocked ? 'yes' : ''].map(csvQuote).join(',')).join('\r\n')}${list.length ? '\r\n' : ''}`;
}
function csvTable(text) {
  const rows = parseCsv(String(text || '').replace(/^﻿/, ''));
  if (!rows.length) return { rows: [], col: () => -1 };
  const headers = rows[0].map(h => String(h).replace(/^﻿/, '').trim().toLowerCase().replace(/[^a-z0-9]/g, ''));
  return { rows: rows.slice(1).filter(r => r.some(v => String(v).trim())), col: (...names) => headers.findIndex(h => names.includes(h)) };
}
const cell = (row, index) => (index < 0 ? '' : csvUnguard(String(row[index] ?? '').trim()));

function normalizeSupplier(raw) {
  const gstin = String(raw.gstin || '').trim().toUpperCase();
  return {
    id: String(raw.id || '').trim() || newRecordId('S'),
    name: String(raw.name || '').trim(), gstin,
    phone: String(raw.phone || '').trim(), email: String(raw.email || '').trim(),
    address: String(raw.address || '').trim(),
    state: normalizeSellerState(raw.state) || stateFromGstin(gstin),
    active: !/^(false|no|0|inactive)$/i.test(String(raw.active ?? '').trim())
  };
}
function parseSuppliersCsv(text) {
  const t = csvTable(text);
  const c = { id: t.col('id'), name: t.col('name', 'suppliername'), gstin: t.col('gstin'), phone: t.col('phone', 'mobile'), email: t.col('email'), address: t.col('address'), state: t.col('state'), active: t.col('active') };
  return t.rows.map(r => normalizeSupplier(Object.fromEntries(Object.entries(c).map(([k, i]) => [k, cell(r, i)])))).filter(s => s.name);
}
function parsePurchasesCsv(text) {
  const t = csvTable(text);
  const c = { id: t.col('id'), billNo: t.col('billno'), billDate: t.col('billdate'), supplierId: t.col('supplierid'), supplierName: t.col('supplier'), taxable: t.col('taxable'), cgst: t.col('cgst'), sgst: t.col('sgst'), igst: t.col('igst'), total: t.col('total'), lines: t.col('lines'), note: t.col('note'), created: t.col('created'), dueDate: t.col('duedate'), payments: t.col('payments'), fromSupplies: t.col('fromsupplies'), returns: t.col('returns'), blocked: t.col('creditblocked') };
  return t.rows.map(r => {
    const v = k => cell(r, c[k]);
    let lines = [], paid = [], from = [], back = [];
    try { back = JSON.parse(v('returns') || '[]'); } catch { back = []; }
    try { lines = JSON.parse(v('lines') || '[]'); } catch { lines = []; }
    try { paid = JSON.parse(v('payments') || '[]'); } catch { paid = []; }
    try { from = JSON.parse(v('fromSupplies') || '[]'); } catch { from = []; }
    return {
      fromSupplies: Array.isArray(from) ? from.map(String) : [],
      returns: Array.isArray(back) ? back.filter(r => r && r.id && Array.isArray(r.lines)) : [],
      id: v('id') || newRecordId('B'), billNo: v('billNo'), billDate: v('billDate'), supplierId: v('supplierId'), supplierName: v('supplierName'),
      taxable: money2(v('taxable')), cgst: money2(v('cgst')), sgst: money2(v('sgst')), igst: money2(v('igst')), total: money2(v('total')),
      lines: Array.isArray(lines) ? lines : [], note: v('note'), created: v('created'), dueDate: v('dueDate'),
      payments: cleanPayments(paid), blocked: /^(yes|true|1)$/i.test(String(v('blocked') || '').trim())   // section 17(5): no GST credit on this bill
    };
  }).filter(b => b.billNo || b.lines.length);
}
function cleanPayments(list) {
  return (Array.isArray(list) ? list : []).filter(p => p && money2(p.amount) > 0).map(p => ({ id: p.id || newRecordId('Q'), date: p.date || '', amount: money2(p.amount), mode: p.mode || 'cash', reference: p.reference || '', note: p.note || '', ...(p.debitNote ? { debitNote: String(p.debitNote) } : {}) }));
}
function suppliesCsv(list) {
  return `\uFEFF${SUPPLY_HEADERS.join(',')}\r\n${list.map(s => [s.id, s.challanNo, s.date, s.supplierId, s.supplierName, money2(s.taxable).toFixed(2), money2(s.cgst).toFixed(2), money2(s.sgst).toFixed(2), money2(s.igst).toFixed(2), money2(s.total).toFixed(2), JSON.stringify(s.lines || []), s.note || '', s.created || '', s.billId || '', JSON.stringify(s.payments || [])].map(csvQuote).join(',')).join('\r\n')}${list.length ? '\r\n' : ''}`;
}
function parseSuppliesCsv(text) {
  const t = csvTable(text);
  const c = { id: t.col('id'), challanNo: t.col('challanno'), date: t.col('supplydate', 'date'), supplierId: t.col('supplierid'), supplierName: t.col('supplier'), taxable: t.col('taxable'), cgst: t.col('cgst'), sgst: t.col('sgst'), igst: t.col('igst'), total: t.col('total'), lines: t.col('lines'), note: t.col('note'), created: t.col('created'), billId: t.col('billid'), payments: t.col('payments') };
  return t.rows.map(r => {
    const v = k => cell(r, c[k]);
    let lines = [], paid = [];
    try { lines = JSON.parse(v('lines') || '[]'); } catch { lines = []; }
    try { paid = JSON.parse(v('payments') || '[]'); } catch { paid = []; }
    return {
      id: v('id') || newRecordId('C'), challanNo: v('challanNo'), date: v('date'), supplierId: v('supplierId'), supplierName: v('supplierName'),
      taxable: money2(v('taxable')), cgst: money2(v('cgst')), sgst: money2(v('sgst')), igst: money2(v('igst')), total: money2(v('total')),
      lines: Array.isArray(lines) ? lines : [], note: v('note'), created: v('created'), billId: v('billId'), payments: cleanPayments(paid)
    };
  }).filter(s => s.challanNo || s.lines.length);
}

async function openDataFile(directory, name, emptyText) {
  const handle = await directory.getFileHandle(name, { create: true });
  const text = await (await handle.getFile()).text();
  if (!text.trim()) await writeFileBytes(handle, emptyText);
  return { handle, text };
}
// Opens (or creates) suppliers.csv and purchases.csv. A folder from before purchases existed simply gets the files.
async function connectPurchaseFiles(directory) {
  disconnectPurchaseFiles();
  if (!directory) return;
  try {
    const s = await openDataFile(directory, SUPPLIERS_FILE, suppliersCsv([]));
    suppliers = parseSuppliersCsv(s.text); suppliersHandle = s.handle;
    const p = await openDataFile(directory, PURCHASES_FILE, purchasesCsv([]));
    purchases = parsePurchasesCsv(p.text); purchasesHandle = p.handle;
    const c = await openDataFile(directory, SUPPLIES_FILE, suppliesCsv([]));
    supplies = parseSuppliesCsv(c.text); suppliesHandle = c.handle;
  } catch (error) { console.warn('Could not open suppliers.csv / purchases.csv.', error); }
  if (typeof connectExpenseFile === 'function') await connectExpenseFile(directory);
  if (typeof connectAuditFile === 'function') await connectAuditFile(directory);
}
async function reloadPurchaseFiles() {
  try {
    if (suppliersHandle) suppliers = parseSuppliersCsv(await (await suppliersHandle.getFile()).text());
    if (purchasesHandle) purchases = parsePurchasesCsv(await (await purchasesHandle.getFile()).text());
    if (suppliesHandle) supplies = parseSuppliesCsv(await (await suppliesHandle.getFile()).text());
  } catch (error) { console.warn('Could not read the purchase files.', error); }
  if (typeof reloadExpenseFile === 'function') await reloadExpenseFile();
}
function disconnectPurchaseFiles() { if (typeof disconnectAuditFile === 'function') disconnectAuditFile(); suppliers = []; purchases = []; supplies = []; suppliersHandle = null; purchasesHandle = null; suppliesHandle = null; if (typeof disconnectExpenseFile === 'function') disconnectExpenseFile(); }
async function persistSupplies(list) {
  if (!suppliesHandle) throw new Error('supplies.csv is not connected. Connect the data folder again.');
  await writeFileBytes(suppliesHandle, suppliesCsv(list));
  if (typeof auditList === 'function') auditList('Stock in', supplies, list, r => r.id || r.challanNo, r => r.challanNo || r.id || 'stock in');   // Rule 56 edit log
  supplies = list;
}
async function persistSuppliers(list) {
  if (!suppliersHandle) throw new Error('suppliers.csv is not connected. Connect the data folder again.');
  await writeFileBytes(suppliersHandle, suppliersCsv(list));
  if (typeof auditList === 'function') auditList('Supplier', suppliers, list, r => r.id, r => r.name || r.id);   // Rule 56 edit log
  suppliers = list;
}
async function persistPurchases(list) {
  if (!purchasesHandle) throw new Error('purchases.csv is not connected. Connect the data folder again.');
  await writeFileBytes(purchasesHandle, purchasesCsv(list));
  if (typeof auditList === 'function') auditList('Purchase bill', purchases, list, r => r.id, r => `${r.billNo || r.id} (${(typeof supplierById === 'function' && supplierById(r.supplierId)?.name) || 'supplier'})`);   // Rule 56 edit log
  purchases = list;
}
// Backup: both files go into the ZIP; restore writes them back when the backup has them.
async function addPurchaseFilesToZip(zip) {
  if (suppliersHandle) zip.file(`csv/${SUPPLIERS_FILE}`, await (await suppliersHandle.getFile()).text());
  if (purchasesHandle) zip.file(`csv/${PURCHASES_FILE}`, await (await purchasesHandle.getFile()).text());
  if (suppliesHandle) zip.file(`csv/${SUPPLIES_FILE}`, await (await suppliesHandle.getFile()).text());
  if (typeof addExpenseFileToZip === 'function') await addExpenseFileToZip(zip);
  if (typeof addAuditFileToZip === 'function') await addAuditFileToZip(zip);
}
async function restorePurchaseFilesFromZip(zip) {
  for (const [name, handle, parse] of [[SUPPLIERS_FILE, suppliersHandle, parseSuppliersCsv], [PURCHASES_FILE, purchasesHandle, parsePurchasesCsv], [SUPPLIES_FILE, suppliesHandle, parseSuppliesCsv]]) {
    const entry = zip.file(new RegExp(`(^|/)${name.replace('.', '\\.')}$`, 'i'))[0];
    if (!entry || !handle) continue;
    try { const text = await entry.async('string'); parse(text); await writeFileBytes(handle, text.startsWith('﻿') ? text : `﻿${text}`); }
    catch (error) { console.warn(`${name} in the backup could not be restored.`, error); }
  }
  await reloadPurchaseFiles();
  if (typeof restoreExpenseFileFromZip === 'function') await restoreExpenseFileFromZip(zip);
  if (typeof restoreAuditFileFromZip === 'function') await restoreAuditFileFromZip();
}

/* ---------- figures ---------- */
const supplierById = id => suppliers.find(s => s.id === id);
const billsOfSupplier = id => purchases.filter(b => b.supplierId === id);
const sellerStateCode = () => normalizeSellerState(S?.seller?.state);
function purchaseIsIntra(supplier) {
  const own = sellerStateCode(), theirs = supplier?.state || stateFromGstin(supplier?.gstin);
  return !own || !theirs || own === theirs;   // unknown: treated as the same state (CGST + SGST)
}
// Totals of a bill from its lines (rates are before GST).
function purchaseTotals(lines, intra) {
  let taxable = 0, tax = 0;
  const bySlab = {};
  lines.forEach(l => {
    const amount = money2((+l.qty || 0) * (+l.rate || 0));
    const g = +l.gst || 0;
    taxable += amount;
    bySlab[g] = money2((bySlab[g] || 0) + amount);
  });
  Object.entries(bySlab).forEach(([g, amount]) => { tax += money2(amount * g / 100); });
  taxable = money2(taxable); tax = money2(tax);
  const cgst = intra ? money2(tax / 2) : 0, sgst = intra ? money2(tax - money2(tax / 2)) : 0, igst = intra ? 0 : tax;
  return { taxable, cgst, sgst, igst, tax, total: money2(taxable + tax) };
}
const sumPaid = list => money2((list || []).reduce((a, p) => a + money2(p.amount), 0));
const suppliesOfSupplier = id => supplies.filter(s => s.supplierId === id);
const supplyBill = s => (s.billId ? purchases.find(b => b.id === s.billId) : null);
const supplyIsBilled = s => Boolean(supplyBill(s));
const billSupplies = bill => (bill.fromSupplies || []).map(id => supplies.find(s => s.id === id)).filter(Boolean);
// An unbilled supply: { state, paid (advance), due }. Once billed, its advance counts on the bill.
function supplyPayState(s) {
  const paid = sumPaid(s.payments);
  const due = money2(Math.max(0, money2(s.total) - paid));
  return { state: due <= 0 ? 'paid' : paid > 0 ? 'part' : 'notpaid', paid, due, billed: supplyIsBilled(s) };
}
// Goods sent back (debit notes) lower the bill; money the supplier gave back (refund, or adjusted on another bill) lowers what was paid.
// A debit note holds the refund given when it was saved (refund) and the ones recorded later (refunds).
const laterRefunds = r => r.refunds || [];
const dnRefunded = r => money2(money2(r.refund?.amount) + laterRefunds(r).reduce((a, x) => a + money2(x.amount), 0));
const billReturned = bill => money2((bill.returns || []).reduce((a, r) => a + money2(r.total), 0));
const billReturnedGst = bill => money2((bill.returns || []).reduce((a, r) => a + money2(r.cgst) + money2(r.sgst) + money2(r.igst), 0));
const billMoneyBack = bill => money2((bill.returns || []).reduce((a, r) => a + dnRefunded(r) + money2(r.adjust?.amount), 0));
// { state: 'paid' | 'part' | 'notpaid', paid, due, net, excess, overdue, daysLate }  (paid includes advances on the bill's supplies)
function billPayState(bill) {
  const advance = sumPaid(billSupplies(bill).flatMap(s => s.payments || []));
  const net = money2(money2(bill.total) - billReturned(bill));
  const paid = money2(sumPaid(bill.payments) + advance - billMoneyBack(bill));
  const due = money2(Math.max(0, net - paid));
  const excess = money2(Math.max(0, paid - net));   // paid more than the goods kept: the supplier owes it back
  const state = due <= 0 ? 'paid' : paid > 0 ? 'part' : 'notpaid';
  const late = due > 0 && bill.dueDate && bill.dueDate < todayISO();
  const daysLate = late ? Math.round((Date.parse(todayISO()) - Date.parse(bill.dueDate)) / 86400000) : 0;
  return { state, paid, due, net, excess, overdue: Boolean(late), daysLate };
}
const owedToSupplier = id => money2(billsOfSupplier(id).reduce((a, b) => { const x = billPayState(b); return a + x.due - x.excess; }, 0) + suppliesOfSupplier(id).filter(s => !supplyIsBilled(s)).reduce((a, s) => a + supplyPayState(s).due, 0));
const isoMonth = (offset = 0) => { const d = new Date(); const m = new Date(d.getFullYear(), d.getMonth() + offset, 1); return `${m.getFullYear()}-${String(m.getMonth() + 1).padStart(2, '0')}`; };

/* ---------- the two tables: the same sorting and pages as the other tables ---------- */
function purchaseTableState(kind) {
  tableSort[kind] ||= { key: null, dir: 'asc' };
  directoryPagination[kind] ||= { page: 1, pageSize: 10 };
  return directoryPagination[kind];
}
function pageOf(kind, list) {
  const pagination = purchaseTableState(kind);
  pagination.page = Math.min(pagination.page, Math.max(1, Math.ceil(list.length / pagination.pageSize)));
  const start = (pagination.page - 1) * pagination.pageSize;
  return { rows: list.slice(start, start + pagination.pageSize), start };
}

/* ---------- Suppliers page ---------- */
const STATE_OPTIONS = (selected = '') => `<option value="">Choose the state</option>${STATES.map(([code, name]) => `<option value="${code}" ${code === selected ? 'selected' : ''}>${esc(name)} (${code})</option>`).join('')}`;

function suppliersPageHTML() {
  const stats = new Map(suppliers.map(s => [s.id, { count: 0, total: 0, last: '' }]));
  purchases.forEach(b => { const e = stats.get(b.supplierId); if (!e) return; e.count++; e.total = money2(e.total + b.total); if (b.billDate > e.last) e.last = b.billDate; });
  const top = [...suppliers].sort((a, b) => (stats.get(b.id)?.total || 0) - (stats.get(a.id)?.total || 0))[0];
  const card = (cls, label, value, sub) => `<div class="kpi-card ${cls}"><span class="kpi-label">${label}</span><span class="kpi-value">${value}</span><span class="kpi-sub">${sub}</span></div>`;
  const noGstin = suppliers.filter(s => !s.gstin).length;
  const owedAll = money2(purchases.reduce((a, b) => a + billPayState(b).due, 0));
  const owingSuppliers = suppliers.filter(s => owedToSupplier(s.id) > 0).length;
  const q = supplierSearch.trim().toLowerCase();
  purchaseTableState('suppliers');
  const list = suppliers.map((s, index) => ({ s, index, st: stats.get(s.id) })).filter(({ s }) => !q || [s.name, s.gstin, s.phone, s.address].some(v => String(v || '').toLowerCase().includes(q)))
    .sort((a, b) => a.s.name.localeCompare(b.s.name));
  applyTableSort('suppliers', list, {
    name: r => r.s.name.toLowerCase(), gstin: r => r.s.gstin.toLowerCase(), phone: r => r.s.phone, address: r => r.s.address.toLowerCase(),
    bills: r => r.st.count, total: r => r.st.total, owed: r => owedToSupplier(r.s.id), last: r => r.st.last
  });
  const page = pageOf('suppliers', list);
  const rows = list.length ? page.rows.map(({ s, st }, i) => `<tr>
      <th scope="row" class="directory-row-number">${page.start + i + 1}</th>
      <td><div class="cell-stack"><b>${esc(s.name)}</b>${s.state ? `<div class="item-sub">${esc(stName(s.state))}</div>` : ''}</div></td>
      <td>${s.gstin ? esc(s.gstin) + gstinBadgeHTML(s.gstin) : '<span class="badge text-bg-light border">Missing</span>'}</td>
      <td class="text-nowrap">${esc(s.phone) || '—'}</td>
      <td>${esc(s.address) || '—'}</td>
      <td class="text-center">${st.count ? `<button type="button" class="bills-link" data-supplier-bills="${esc(s.id)}" title="See the bills from ${esc(s.name)} on the Purchase Bills page">${st.count} ›</button>` : '0'}</td>
      <td class="text-end text-nowrap">${st.count ? rs(st.total) : '—'}</td>
      <td class="text-end text-nowrap">${(o => (st.count ? (o > 0 ? `<b class="pay-due">${rs(o)}</b>` : '<span class="text-success fw-semibold">Nil</span>') : '—'))(owedToSupplier(s.id))}</td>
      <td class="text-nowrap">${st.last ? esc(dt(st.last)) : '—'}</td>
      <td class="directory-row-actions"><button type="button" class="btn btn-sm btn-outline-primary" data-supplier-edit="${esc(s.id)}">Edit</button><button type="button" class="btn btn-sm btn-outline-danger" data-supplier-delete="${esc(s.id)}">Delete</button></td>
    </tr>`).join('')
    : `<tr><td colspan="10" class="customer-directory-empty">${q ? 'No suppliers match your search.' : 'No suppliers yet. Add the businesses you buy from with + Add supplier.'}</td></tr>`;
  return `
    <div class="kpi-grid">
      ${card('kpi-blue', 'Total Suppliers', String(suppliers.length), `${suppliers.filter(s => stats.get(s.id)?.count).length} with purchase bills`)}
      ${card('kpi-green', 'Total Purchases', rs(money2(purchases.reduce((a, b) => a + b.total - billReturned(b), 0))), `${purchases.length} bill${purchases.length === 1 ? '' : 's'}`)}
      ${card('kpi-amber', 'You Owe', rs(owedAll), owedAll ? `to ${owingSuppliers} supplier${owingSuppliers === 1 ? '' : 's'}` : 'Every bill is paid')}
      ${card('kpi-violet', 'Top Supplier', top && stats.get(top.id)?.total ? esc(top.name) : '—', top && stats.get(top.id)?.total ? `${rs(stats.get(top.id).total)} bought` : 'No purchases yet')}
      ${card('kpi-rose', 'Missing GSTIN', String(noGstin), noGstin ? 'No input tax credit on their bills' : 'Every supplier has a GSTIN')}
    </div>
    ${suppliersHandle ? '' : '<div class="alert alert-warning" role="status">Connect your data folder to add suppliers. They are saved in suppliers.csv.</div>'}
    <div class="customer-import-controls">
      <div class="customer-import-heading">
        <div><strong>Import suppliers from another CSV</strong><div class="form-text">Easiest: download the template. It has the same fields as this form and one example row (not imported). Required: Supplier name. Optional: GSTIN, Phone, Email, Address, State. Suppliers already in the list are skipped.</div></div>
        <button class="btn btn-sm btn-outline-secondary" type="button" data-supplier-template>Download CSV template</button>
      </div>
      <label class="upload-drop" for="supplierCsvFile"><input type="file" class="upload-input" id="supplierCsvFile" accept=".csv,text/csv" title="Choose a supplier CSV file to import">${UPLOAD_ICON}<strong>Choose a CSV file</strong><span>or drop it here</span></label>
    </div>
    <div class="customer-directory-heading">
      <strong>Supplier list</strong>
      <div class="customer-directory-tools">
        <div class="directory-search-control"><input class="form-control form-control-sm" type="search" data-supplier-search value="${esc(supplierSearch)}" placeholder="Search suppliers..." aria-label="Search suppliers"><svg class="directory-search-icon" viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.5"></circle><path d="m10.5 10.5 3 3"></path></svg></div>
        <button type="button" class="btn btn-primary directory-add-btn" data-supplier-new>+ Add supplier</button>
      </div>
    </div>
    <div class="customer-directory-table-wrap"><table class="table table-sm table-striped table-hover table-bordered align-middle customer-directory-table supplier-table">
      <thead class="table-light"><tr><th scope="col">#</th>${sortHeader('suppliers', 'name', 'Supplier')}${sortHeader('suppliers', 'gstin', 'GSTIN')}${sortHeader('suppliers', 'phone', 'Phone')}${sortHeader('suppliers', 'address', 'Address')}${sortHeader('suppliers', 'bills', 'Bills', 'text-center')}${sortHeader('suppliers', 'total', 'Total Bought', 'text-end')}${sortHeader('suppliers', 'owed', 'You Owe', 'text-end')}${sortHeader('suppliers', 'last', 'Last Bill')}<th scope="col">Action</th></tr></thead>
      <tbody>${rows}</tbody></table></div>
    ${directoryPaginationHTML('suppliers', list.length)}
    <div class="customer-drawer-backdrop no-print" id="supplierAddDrawerBackdrop" data-add-drawer-close hidden></div>
    <aside class="customer-drawer profile-drawer add-drawer no-print" id="supplierAddDrawer" role="dialog" aria-modal="true" aria-labelledby="supplierDrawerTitle" aria-hidden="true" inert>
      <form id="supplierForm" class="customer-drawer-form add-drawer-form" novalidate>
        <header class="customer-drawer-header"><div><h2 id="supplierDrawerTitle">Add a supplier</h2><p id="supplierDrawerIntro">A business you buy goods or services from.</p></div><button type="button" class="btn-close" data-add-drawer-close aria-label="Close"></button></header>
        <div class="customer-drawer-body">
          <div class="profile-drawer-grid">
            <label class="customer-drawer-field">Supplier name<input class="form-control" name="name" maxlength="200" required placeholder="Business name"></label>
            <label class="customer-drawer-field">GSTIN<input class="form-control" name="gstin" maxlength="15" placeholder="Optional – needed for input tax credit" autocomplete="off"></label>
            <label class="customer-drawer-field">Phone<input class="form-control" name="phone" inputmode="tel" maxlength="20" placeholder="Optional"></label>
            <label class="customer-drawer-field">Email<input class="form-control" name="email" type="text" inputmode="email" maxlength="254" placeholder="Optional"></label>
            <label class="customer-drawer-field profile-drawer-wide">Address<input class="form-control" name="address" maxlength="500" placeholder="Optional"></label>
            <label class="customer-drawer-field">State<select class="form-select" name="state">${STATE_OPTIONS()}</select></label>
          </div>
          <div class="customer-drawer-error" id="supplierError" role="alert" hidden></div>
        </div>
        <footer class="customer-drawer-footer"><button type="button" class="btn btn-outline-secondary" data-add-drawer-close>Cancel</button><button type="submit" class="btn btn-primary" id="supplierSubmit">Add Supplier</button></footer>
      </form>
    </aside>`;
}

function openSupplierDrawer(id = '') {
  const s = id ? supplierById(id) : null;
  supplierEditId = s ? s.id : '';
  const form = $('#supplierForm');
  if (!form) return;
  form.reset();
  ['name', 'gstin', 'phone', 'email', 'address'].forEach(k => { form.elements[k].value = s ? s[k] || '' : ''; form.elements[k].classList.remove('is-invalid'); });
  form.elements.state.value = s?.state || '';
  $('#supplierDrawerTitle').textContent = s ? `Edit ${s.name}` : 'Add a supplier';
  $('#supplierSubmit').textContent = s ? 'Save changes' : 'Add Supplier';
  $('#supplierError').hidden = true;
  openAddDrawer('supplierAddDrawer');
}

async function saveSupplierForm() {
  const form = $('#supplierForm');
  const err = (message, field) => { $('#supplierError').textContent = message; $('#supplierError').hidden = false; if (field) { field.classList.add('is-invalid'); field.focus(); } };
  const v = k => String(form.elements[k].value || '').trim();
  const supplier = normalizeSupplier({ id: supplierEditId || '', name: v('name'), gstin: v('gstin'), phone: v('phone'), email: v('email'), address: v('address'), state: v('state') });
  if (!supplier.name) return err('Enter the supplier name.', form.elements.name);
  if (supplier.gstin && validateGstin(supplier.gstin).status === 'error') return err('This GSTIN is not valid. Check it, or leave it blank.', form.elements.gstin);
  if (supplier.phone && phoneProblem(supplier.phone)) return err(phoneProblem(supplier.phone), form.elements.phone);
  if (supplier.email && emailProblem(supplier.email)) return err(emailProblem(supplier.email), form.elements.email);
  if (!v('state') && supplier.gstin) supplier.state = stateFromGstin(supplier.gstin);
  if (suppliers.some(s => s.id !== supplier.id && supplierKey(s.name) === supplierKey(supplier.name))) return err('A supplier with this name is already in the list.', form.elements.name);
  try {
    const list = supplierEditId ? suppliers.map(s => (s.id === supplierEditId ? supplier : s)) : [...suppliers, supplier];
    if (supplierEditId) purchases.forEach(b => { if (b.supplierId === supplier.id) b.supplierName = supplier.name; });
    await persistSuppliers(list);
    if (supplierEditId) await persistPurchases(purchases);
    closeAddDrawer();
    openEditor(edSec);
    if (pbDraft) { pbDraft.supplierId = supplier.id; refreshChallanNo(); renderPurchaseDrawer(); }
    showToast(supplierEditId ? `${supplier.name} was updated.` : `${supplier.name} was added to your suppliers.`, { type: 'success' });
  } catch (error) { err(error.message || 'Could not save the supplier.'); }
}

function supplierCsvTemplate() {
  const rows = [['Supplier name', 'GSTIN', 'Phone', 'Email', 'Address', 'State'],
    ['EXAMPLE - Agarwal Wholesale (this row is not imported)', '07ABCPE1234F1ZD', '9876543210', 'agarwal@example.com', 'Naya Bazar, New Delhi 110006', 'Delhi']];
  return `﻿${rows.map(r => r.map(csvQuote).join(',')).join('\r\n')}\r\n`;
}
async function importSuppliersFile(file) {
  if (!file) return;
  try {
    if (!suppliersHandle) throw new Error('Connect your data folder first.');
    const all = parseSuppliersCsv(await file.text());
    const examples = all.filter(s => /^example\b/i.test(s.name)).length;
    const rows = all.filter(s => !/^example\b/i.test(s.name)).map(s => ({ ...s, id: newRecordId('S') }));
    if (!rows.length) throw new Error(examples ? 'The file only has the example row. Add your suppliers below it (or replace it), then import again.' : 'No supplier rows were found. Each row needs a Supplier name.');
    const seen = new Set(suppliers.map(s => supplierKey(s.name)));
    const additions = rows.filter(s => { const k = supplierKey(s.name); if (seen.has(k)) return false; seen.add(k); return true; });
    if (!additions.length) throw new Error('No new suppliers: they are all in the list already.');
    const badGstin = additions.filter(s => s.gstin && validateGstin(s.gstin).status !== 'ok').length;
    const badPhone = additions.filter(s => s.phone && phoneProblem(s.phone)).length;
    await persistSuppliers([...suppliers, ...additions]);
    closeAddDrawer();
    openEditor('suppliers');
    showToast(`${additions.length} supplier(s) imported. ${rows.length - additions.length} already in the list.${examples ? ' The example row was left out.' : ''}${badGstin ? ` ${badGstin} GSTIN(s) need checking.` : ''}${badPhone ? ` ${badPhone} phone number(s) look wrong.` : ''}`, { type: badGstin || badPhone ? 'warning' : 'success', duration: 8000 });
  } catch (error) { showToast(error.message || 'Could not read the CSV file.', { type: 'error' }); }
}

async function deleteSupplier(id) {
  const s = supplierById(id);
  if (!s) return;
  const bills = billsOfSupplier(id).length;
  if (bills) { showToast(`${s.name} has ${bills} purchase bill${bills === 1 ? '' : 's'}, so it cannot be deleted. Delete the bills first.`, { type: 'error', duration: 7000 }); return; }
  const challans = suppliesOfSupplier(id).length;
  if (challans) { showToast(`${s.name} has ${challans} challan${challans === 1 ? '' : 's'}, so it cannot be deleted. Delete the challans first (Purchase Bills › Not billed).`, { type: 'error', duration: 7000 }); return; }
  confirmDestructiveAction({
    title: 'Delete this supplier?', message: `${s.name} will be deleted from suppliers.csv.`, confirmLabel: 'Delete Supplier',
    action: async () => { await persistSuppliers(suppliers.filter(x => x.id !== id)); openEditor('suppliers'); showToast(`${s.name} was deleted.`, { type: 'info' }); }
  });
}

/* ---------- Purchase Bills page ----------
   Tabs: Bills (final bills and one-delivery bills), Supplies (challans; billed or not yet), Items bought.
   A supplier's name opens their drawer (all their supplies, and "Make final bill"). */
let purchaseTab = 'bills';          // bills | supplies | items
let purchaseSupplierFilter = '';    // a supplier id; '' = all suppliers
let supplyStatusFilter = 'unbilled'; // Supplies tab: unbilled | billed | all (the tab is for the challans waiting for a final bill)
const expandedBills = new Set();     // rows opened with "Show items"
const collapsedBySearch = new Set(); // rows a search opened, closed again with "Hide items"

function purchasesPageHTML() {
  const thisMonth = purchases.filter(b => String(b.billDate).slice(0, 7) === isoMonth(0));
  const unbilledAll = supplies.filter(s => !supplyIsBilled(s));
  const unbilledMonth = unbilledAll.filter(s => String(s.date).slice(0, 7) === isoMonth(0));
  // Input tax credit: only on bills (not supplies yet), and only from suppliers with a GSTIN.
  const claimable = b => Boolean(supplierById(b.supplierId)?.gstin) && !b.blocked;
  const gstOf = b => b.cgst + b.sgst + b.igst;
  const netGst = b => gstOf(b) - billReturnedGst(b);   // GST on goods returned is not claimed
  const itc = money2(purchases.filter(claimable).reduce((a, b) => a + netGst(b), 0));
  const itcMonth = money2(thisMonth.filter(claimable).reduce((a, b) => a + netGst(b), 0));
  const notClaimable = money2(purchases.filter(b => !claimable(b)).reduce((a, b) => a + netGst(b), 0));
  const card = (cls, label, value, sub) => `<div class="kpi-card ${cls}"><span class="kpi-label">${label}</span><span class="kpi-value">${value}</span><span class="kpi-sub">${sub}</span></div>`;
  const owingBills = purchases.map(billPayState).filter(x => x.due > 0);
  const owedTotal = money2(owingBills.reduce((a, x) => a + x.due, 0) + unbilledAll.reduce((a, s) => a + supplyPayState(s).due, 0));
  const overdueCount = owingBills.filter(x => x.overdue).length;
  const owedSelected = purchaseFilter === 'due';
  const owedCard = `<button type="button" class="kpi-card kpi-amber is-clickable ${owedSelected ? 'is-selected' : ''}" data-purchase-due-kpi aria-pressed="${owedSelected}" title="${owedSelected ? 'Show all bills again' : 'Show the bills not fully paid'}">
      <span class="kpi-label">You Owe</span><span class="kpi-value">${rs(owedTotal)}</span>
      <span class="kpi-sub">${owingBills.length ? `${owingBills.length} bill${owingBills.length === 1 ? '' : 's'} not fully paid` : 'Every bill is paid'}${unbilledAll.length ? ` · ${unbilledAll.length} suppl${unbilledAll.length === 1 ? 'y' : 'ies'} not billed yet` : ''}</span>
      ${overdueCount ? `<span class="kpi-overdue">${overdueCount} overdue</span>` : ''}</button>`;

  const supplier = purchaseSupplierFilter ? supplierById(purchaseSupplierFilter) : null;
  if (purchaseSupplierFilter && !supplier) purchaseSupplierFilter = '';
  const q = purchaseSearch.trim().toLowerCase();
  const mine = r => !supplier || r.supplierId === supplier.id;
  const billsShown = purchases.filter(mine), suppliesShown = supplies.filter(mine);
  const lineMatches = r => q && r.lines.some(l => String(l.name).toLowerCase().includes(q));
  const tabKey = ['bills', 'supplies', 'items'].includes(purchaseTab) ? purchaseTab : 'bills';
  const supplierLink = (id, name) => `<button type="button" class="bills-link" data-spd-open="${esc(id)}" title="Open ${esc(name)}: every supply, and the final bill">${esc(name)}</button>`;
  const lineList = (r, label) => `<div class="bill-lines">
      <div class="bl-row bl-head"><span>${label}</span><span>Qty</span><span>Rate (before GST)</span><span>GST</span><span>Amount</span></div>
      ${r.lines.map(l => `<div class="bl-row ${q && String(l.name).toLowerCase().includes(q) ? 'is-match' : ''}"><span class="bl-name">${esc(l.name)}${catalogItemNamed(l.name) ? '' : ' <span class="badge text-bg-light border" title="Not in Item Details: stock was not changed">not in items</span>'}</span><span class="bl-qty">${qtyText(+l.qty)} ${esc(l.unit || 'Nos')}</span><span class="bl-rate"><span class="bl-x">× </span>${rs(+l.rate)}</span><span class="bl-gst"><span class="bl-x">GST </span>${+l.gst || 0}%</span><span class="bl-amt">${rs(money2((+l.qty || 0) * (+l.rate || 0)))}</span></div>`).join('')}
      <div class="bl-total">Taxable ${rs(r.taxable)} + GST ${rs(gstOf(r))} = <b>${rs(r.total)}</b></div>${r.note ? `<div class="bill-lines-note">Note: ${esc(r.note)}</div>` : ''}
    </div>`;
  const toggle = (id, count, open) => `<button type="button" class="bill-expand" data-bill-expand="${esc(id)}" aria-expanded="${open}">${open ? 'Hide items ▴' : `Show ${count} item${count === 1 ? '' : 's'} ▾`}</button>`;
  purchaseTableState('purchases');
  let list, head, body, cols;

  if (tabKey === 'bills') {
    const matchesFilter = b => { if (purchaseFilter === 'all') return true; const x = billPayState(b); return purchaseFilter === 'due' ? x.due > 0 : purchaseFilter === 'overdue' ? x.overdue : x.state === purchaseFilter; };
    list = billsShown.map((b, index) => ({ b, index }))
      .filter(({ b }) => (!q || [b.billNo, b.supplierName].some(v => String(v || '').toLowerCase().includes(q)) || lineMatches(b)) && matchesFilter(b))
      .sort((x, y) => String(y.b.created || y.b.billDate).localeCompare(String(x.b.created || x.b.billDate)));
    applyTableSort('purchases', list, {
      billNo: r => r.b.billNo.toLowerCase(), supplier: r => r.b.supplierName.toLowerCase(), date: r => r.b.billDate, gst: r => gstOf(r.b), total: r => r.b.total,
      payment: r => { const x = billPayState(r.b); return { notpaid: 0, part: 1, paid: 2 }[x.state] * 1e12 - x.due - (x.overdue ? 1e11 : 0); }, balance: r => billPayState(r.b).due
    });
    const page = pageOf('purchases', list);
    const payCell = b => {
      const x = billPayState(b);
      const tag = (cls, text) => `<button type="button" class="badge pay-badge ${cls}" data-bill-pay="${esc(b.id)}" title="See the payments made for this bill">${text}</button>`;
      const late = x.overdue ? `<span class="due-tag is-overdue">Overdue · ${x.daysLate} day${x.daysLate === 1 ? '' : 's'}</span>` : '';
      const link = x.due > 0 ? `<button type="button" class="pay-record-link" data-bill-pay="${esc(b.id)}">+ Pay</button>` : '';
      if (x.net <= 0 && x.paid <= 0) return tag('is-paid', 'All returned');
      if (x.state === 'paid') return `${tag('is-paid', 'Paid')}${x.excess > 0 ? `<div class="pay-sub text-success">Supplier owes you ${rs(x.excess)}</div><button type="button" class="pay-record-link" data-bill-pay="${esc(b.id)}" title="The supplier gave the money back">Record refund</button>` : ''}`;
      if (x.state === 'part') return `${tag('is-part', 'Part paid')}${late}<div class="pay-sub">${rs(x.paid)} of ${rs(x.net)}</div>${link}`;
      return `${tag('is-notpaid', 'Not paid')}${late}${link}`;
    };
    cols = 9;
    head = `<th scope="col">#</th>${sortHeader('purchases', 'billNo', 'Bill No.')}${sortHeader('purchases', 'supplier', 'Supplier')}${sortHeader('purchases', 'date', 'Bill Date')}${sortHeader('purchases', 'gst', 'GST Paid', 'text-end')}${sortHeader('purchases', 'total', 'Total', 'text-end')}${sortHeader('purchases', 'payment', 'Payment')}${sortHeader('purchases', 'balance', 'Balance Due', 'text-end')}<th scope="col">Action</th>`;
    body = list.length ? page.rows.map(({ b }, i) => {
      const final = Boolean(b.fromSupplies?.length);
      const open = !final && (expandedBills.has(b.id) || (lineMatches(b) && !collapsedBySearch.has(b.id)));
      const ret = billReturned(b);
      return `<tr class="${open ? 'is-expanded' : ''}">
        <th scope="row" class="directory-row-number">${page.start + i + 1}</th>
        <td><b>${esc(b.billNo)}</b>${final ? `<div class="item-sub">Final bill</div><button type="button" class="bill-expand" data-spd-open="${esc(b.supplierId)}" title="Open ${esc(b.supplierName)}: each challan with its items">${b.fromSupplies.length} challan${b.fromSupplies.length === 1 ? '' : 's'} ›</button>` : toggle(b.id, b.lines.length, open)}</td>
        <td>${supplierLink(b.supplierId, b.supplierName)}</td>
        <td><div class="cell-stack"><span class="text-nowrap">${esc(dt(b.billDate))}</span>${b.dueDate ? `<div class="item-sub">Due ${esc(dt(b.dueDate))}</div>` : ''}</div></td>
        <td class="text-end"><div class="cell-stack"><span class="text-nowrap">${rs(gstOf(b))}</span><div class="item-sub">${b.igst ? 'IGST' : 'CGST + SGST'}</div></div></td>
        <td class="text-end text-nowrap"><div class="cell-stack"><b>${rs(b.total)}</b>${ret ? `<div class="item-sub text-danger">Returned − ${rs(ret)}</div>` : ''}</div></td>
        <td class="invoice-payment-cell"><div class="pay-cell">${payCell(b)}</div></td>
        <td class="text-end text-nowrap">${(d => (d > 0 ? `<b class="pay-due">${rs(d)}</b>` : '<span class="text-muted">—</span>'))(billPayState(b).due)}</td>
        <td class="directory-row-actions"><button type="button" class="btn btn-sm btn-outline-primary" data-purchase-edit="${esc(b.id)}">Edit</button><button type="button" class="btn btn-sm btn-outline-secondary" data-dn-open="${esc(b.id)}" title="Goods sent back to the supplier (debit note)">Return${(b.returns || []).length ? ` (${b.returns.length})` : ''}</button><button type="button" class="btn btn-sm btn-outline-danger" data-purchase-delete="${esc(b.id)}">Delete</button></td>
      </tr>${open ? `<tr class="bill-lines-row"><td colspan="9">${lineList(b, 'Item on this bill')}</td></tr>` : ''}`;
    }).join('') : `<tr><td colspan="9" class="customer-directory-empty">${supplier && !billsShown.length ? `No bills from ${esc(supplier.name)} yet. Open ${esc(supplier.name)} to make the final bill from their supplies.` : purchaseFilter !== 'all' && !q ? (purchaseFilter === 'paid' ? 'No fully paid bills.' : 'Nothing owed here: every matching bill is paid.') : q ? 'No bills match your search.' : 'No bills yet. Supplies (challans) wait in the Supplies tab; open a supplier to make their final bill. A bill for a single delivery can be added with + Purchase bill.'}</td></tr>`;
  } else if (tabKey === 'supplies') {
    list = suppliesShown.map((s, index) => ({ s, index }))
      .filter(({ s }) => supplyStatusFilter === 'all' || (supplyStatusFilter === 'billed') === supplyIsBilled(s))
      .filter(({ s }) => !q || [s.challanNo, s.supplierName].some(v => String(v || '').toLowerCase().includes(q)) || lineMatches(s))
      .sort((x, y) => String(y.s.date).localeCompare(String(x.s.date)) || String(y.s.created).localeCompare(String(x.s.created)));
    applyTableSort('purchases', list, {
      challan: r => r.s.challanNo.toLowerCase(), supplier: r => r.s.supplierName.toLowerCase(), date: r => r.s.date, total: r => r.s.total,
      advance: r => sumPaid(r.s.payments), status: r => (supplyIsBilled(r.s) ? 1 : 0)
    });
    const page = pageOf('purchases', list);
    cols = 8;
    head = `<th scope="col">#</th>${sortHeader('purchases', 'challan', 'Challan No.')}${sortHeader('purchases', 'supplier', 'Supplier')}${sortHeader('purchases', 'date', 'Supply Date')}${sortHeader('purchases', 'total', 'Value', 'text-end')}${sortHeader('purchases', 'advance', 'Paid in Advance', 'text-end')}${sortHeader('purchases', 'status', 'Status')}<th scope="col">Action</th>`;
    body = list.length ? page.rows.map(({ s }, i) => {
      const open = expandedBills.has(s.id) || (lineMatches(s) && !collapsedBySearch.has(s.id));
      const billed = supplyBill(s), adv = sumPaid(s.payments), ps = supplyPayState(s);
      return `<tr class="${open ? 'is-expanded' : ''}">
        <th scope="row" class="directory-row-number">${page.start + i + 1}</th>
        <td><b>${esc(s.challanNo)}</b>${toggle(s.id, s.lines.length, open)}</td>
        <td>${supplierLink(s.supplierId, s.supplierName)}</td>
        <td class="text-nowrap">${esc(dt(s.date))}</td>
        <td class="text-end text-nowrap"><b>${rs(s.total)}</b></td>
        <td class="text-end text-nowrap">${adv ? rs(adv) : '<span class="text-muted">—</span>'}${!billed && ps.due > 0 ? `<div><button type="button" class="pay-record-link ms-auto" data-bill-pay="${esc(s.id)}">+ Pay in advance</button></div>` : ''}</td>
        <td>${billed ? `<span class="badge pay-badge-sm is-paid">Billed in ${esc(billed.billNo)}</span>` : `<button type="button" class="badge pay-badge-sm is-notbilled border-0" data-spd-open="${esc(s.supplierId)}" title="Open ${esc(s.supplierName)} to make the final bill">Not billed</button>`}</td>
        <td class="directory-row-actions">${billed ? `<button type="button" class="btn btn-sm btn-outline-primary" data-purchase-edit="${esc(billed.id)}">Open bill</button>` : `<button type="button" class="btn btn-sm btn-outline-primary" data-supply-edit="${esc(s.id)}">Edit</button><button type="button" class="btn btn-sm btn-outline-danger" data-supply-delete="${esc(s.id)}">Delete</button>`}</td>
      </tr>${open ? `<tr class="bill-lines-row"><td colspan="8">${lineList(s, 'Item in this supply')}</td></tr>` : ''}`;
    }).join('') : `<tr><td colspan="8" class="customer-directory-empty">${q ? 'No supplies match your search.' : supplyStatusFilter === 'unbilled' && suppliesShown.length ? `Every challan${supplier ? ` from ${esc(supplier.name)}` : ''} is in a final bill. Nothing is waiting. Choose “Billed” or “All” to see past challans.` : supplyStatusFilter === 'billed' && suppliesShown.length ? 'No challan is billed yet.' : supplier ? `No supplies from ${esc(supplier.name)} yet.` : 'No supplies yet. When goods arrive with a challan, add them with + New supply: stock goes up, and the supply waits for the month\'s final bill.'}</td></tr>`;
  } else {
    // Items bought: from supplies and from one-delivery bills (a final bill repeats its supplies, so it is not counted)
    const agg = new Map();
    const add = (rec, date, no) => rec.lines.forEach(l => {
      const key = `${supplierKey(l.name)}|${rec.supplierId}`;
      const e = agg.get(key) || { name: l.name, supplierId: rec.supplierId, supplier: rec.supplierName, unit: l.unit || 'Nos', qty: 0, amount: 0, times: 0, lastDate: '', lastRate: 0, lastNo: '' };
      e.qty = money2(e.qty + (+l.qty || 0)); e.amount = money2(e.amount + (+l.qty || 0) * (+l.rate || 0)); e.times++;
      if (date >= e.lastDate) { e.lastDate = date; e.lastRate = +l.rate || 0; e.lastNo = no; }
      agg.set(key, e);
    });
    suppliesShown.forEach(s => add(s, s.date, `Challan ${s.challanNo}`));
    billsShown.filter(b => !b.fromSupplies?.length).forEach(b => add(b, b.billDate, `Bill ${b.billNo}`));
    list = [...agg.values()].map((e, index) => ({ e, index }))
      .filter(({ e }) => !q || e.name.toLowerCase().includes(q) || e.supplier.toLowerCase().includes(q))
      .sort((x, y) => String(y.e.lastDate).localeCompare(String(x.e.lastDate)) || x.e.name.localeCompare(y.e.name));
    applyTableSort('purchases', list, { item: r => r.e.name.toLowerCase(), supplier: r => r.e.supplier.toLowerCase(), times: r => r.e.times, qty: r => r.e.qty, rate: r => r.e.lastRate, last: r => r.e.lastDate, amount: r => r.e.amount });
    const page = pageOf('purchases', list);
    cols = 8;
    head = `<th scope="col">#</th>${sortHeader('purchases', 'item', 'Item')}${sortHeader('purchases', 'supplier', 'Supplier')}${sortHeader('purchases', 'times', 'Times Bought', 'text-center')}${sortHeader('purchases', 'qty', 'Total Qty', 'text-end')}${sortHeader('purchases', 'rate', 'Last Rate', 'text-end')}${sortHeader('purchases', 'last', 'Last Bought')}${sortHeader('purchases', 'amount', 'Amount (before GST)', 'text-end')}`;
    body = list.length ? page.rows.map(({ e }, i) => `<tr>
        <th scope="row" class="directory-row-number">${page.start + i + 1}</th>
        <td><b>${esc(e.name)}</b>${catalogItemNamed(e.name) ? '' : '<div class="item-sub">Not in Item Details</div>'}</td>
        <td>${supplierLink(e.supplierId, e.supplier)}</td>
        <td class="text-center">${e.times}</td>
        <td class="text-end text-nowrap">${qtyText(e.qty)} ${esc(e.unit)}</td>
        <td class="text-end text-nowrap">${rs(e.lastRate)}</td>
        <td><div class="cell-stack"><span class="text-nowrap">${esc(dt(e.lastDate))}</span><div class="item-sub">${esc(e.lastNo)}</div></div></td>
        <td class="text-end text-nowrap">${rs(e.amount)}</td>
      </tr>`).join('') : `<tr><td colspan="8" class="customer-directory-empty">${q ? 'No items match your search.' : 'Nothing bought yet.'}</td></tr>`;
  }

  const itemCount = new Set([...suppliesShown, ...billsShown.filter(b => !b.fromSupplies?.length)].flatMap(r => r.lines.map(l => `${supplierKey(l.name)}|${r.supplierId}`))).size;
  const tab = (key, label, count) => `<button type="button" class="archive-tab ${tabKey === key ? 'is-active' : ''}" role="tab" aria-selected="${tabKey === key}" data-purchase-tab="${key}">${label}<span class="archive-tab-count">${count}</span></button>`;
  const supplierSelect = `<select class="form-select form-select-sm customer-filter-select purchase-supplier-filter" data-purchase-supplier aria-label="Supplier"><option value="">All suppliers</option>${[...suppliers].sort((a, b) => a.name.localeCompare(b.name)).map(s => `<option value="${esc(s.id)}" ${s.id === purchaseSupplierFilter ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select>`;
  const intro = { bills: 'Final bills (made from supplies) and bills for a single delivery. Click a supplier\'s name to see their supplies.', supplies: supplyStatusFilter === 'unbilled' ? 'Challans not in a final bill yet. Their stock is already added; at the month\'s end, click the supplier\'s name and make the final bill.' : 'Each supply is one delivery with its challan. It adds stock now; at the month\'s end, open the supplier and make the final bill.', items: 'What you bought, from which supplier, how much and at what price.' }[tabKey];
  return `
    <div class="kpi-grid">
      ${card('kpi-blue', 'Total Purchases', rs(money2(purchases.reduce((a, b) => a + b.total - billReturned(b), 0) + unbilledAll.reduce((a, s) => a + s.total, 0))), `${purchases.length} bill${purchases.length === 1 ? '' : 's'}${unbilledAll.length ? ` + ${unbilledAll.length} suppl${unbilledAll.length === 1 ? 'y' : 'ies'} not billed` : ''}`)}
      ${card('kpi-green', "This Month's Purchases", rs(money2(thisMonth.reduce((a, b) => a + b.total - billReturned(b), 0) + unbilledMonth.reduce((a, s) => a + s.total, 0))), `${thisMonth.length} bill${thisMonth.length === 1 ? '' : 's'}${unbilledMonth.length ? ` + ${unbilledMonth.length} suppl${unbilledMonth.length === 1 ? 'y' : 'ies'}` : ''}`)}
      ${card('kpi-violet', 'GST paid on purchases (estimate)', rs(itc), `${rs(itcMonth)} this month${notClaimable ? ` · ${rs(notClaimable)} not claimable (no supplier GSTIN, or marked as blocked credit)` : ''}${unbilledAll.length ? ' · supplies count once billed' : ''}`)}
      ${owedCard}
    </div>
    ${purchasesHandle ? '' : '<div class="alert alert-warning" role="status">Connect your data folder to add purchases. They are saved in purchases.csv and supplies.csv.</div>'}
    <div class="archive-tabs purchase-tabs" role="tablist" aria-label="Purchases">${tab('bills', 'Bills', billsShown.length)}${tab('supplies', 'Not billed (challans)', suppliesShown.filter(s => !supplyIsBilled(s)).length)}${tab('items', 'Items bought', itemCount)}</div>
    <div class="customer-directory-heading purchase-heading">
      <div class="purchase-heading-text"><strong>${{ bills: 'Bills', supplies: { unbilled: 'Challans not billed yet', billed: 'Billed challans', all: 'All challans' }[supplyStatusFilter], items: 'Items bought' }[tabKey]}</strong><div class="form-text">${intro}</div></div>
      <div class="customer-directory-tools purchase-tools">
        <div class="directory-search-control"><input class="form-control form-control-sm" type="search" data-purchase-search value="${esc(purchaseSearch)}" placeholder="${tabKey === 'items' ? 'Item or supplier' : tabKey === 'supplies' ? 'Challan, supplier or item' : 'Bill no., supplier or item'}" aria-label="Search"><svg class="directory-search-icon" viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.5"></circle><path d="m10.5 10.5 3 3"></path></svg></div>
        ${supplierSelect}
        ${tabKey === 'bills' ? `<select class="form-select form-select-sm customer-filter-select invoice-pay-filter" data-purchase-filter aria-label="Payment status">${[['all', 'All statuses'], ['paid', 'Paid'], ['part', 'Part paid'], ['notpaid', 'Not paid'], ['due', 'Not paid or part paid'], ['overdue', 'Overdue']].map(([v, l]) => `<option value="${v}" ${purchaseFilter === v ? 'selected' : ''}>${l}</option>`).join('')}</select>` : ''}
        ${tabKey === 'supplies' ? `<select class="form-select form-select-sm customer-filter-select" data-supply-status aria-label="Challans to show">${[['unbilled', 'Not billed'], ['billed', 'Billed'], ['all', 'All challans']].map(([v, l]) => `<option value="${v}" ${supplyStatusFilter === v ? 'selected' : ''}>${l}</option>`).join('')}</select>` : ''}
        <div class="purchase-add-group">
        <button type="button" class="btn btn-primary directory-add-btn has-hint" data-supply-new aria-describedby="hintSupplyNew">+ Challan (bill later)<span class="btn-hint" id="hintSupplyNew" role="tooltip">Goods came with a challan. Stock is added now; the supplier's bill comes later (month end).</span></button>
        ${tabKey === 'bills' ? `<button type="button" class="btn btn-outline-primary directory-add-btn has-hint" data-purchase-new aria-describedby="hintPurchaseNew">+ Bill (billed now)<span class="btn-hint" id="hintPurchaseNew" role="tooltip">Goods came with the supplier's bill. Stock and the bill are saved together.</span></button>` : ''}
        </div>
      </div>
    </div>
    ${tabKey === 'bills' && typeof matchBoxHTML === 'function' ? matchBoxHTML() : ''}
    <div class="customer-directory-table-wrap"><table class="table table-sm table-striped table-hover table-bordered align-middle customer-directory-table purchase-table purchase-tab-${tabKey}">
      <thead class="table-light"><tr>${head}</tr></thead><tbody>${body}</tbody>
    </table></div>
    ${directoryPaginationHTML('purchases', list.length)}`;
}

/* ---------- the purchase bill drawer ---------- */
let pbDraft = null;
let pbTrigger = null;
const pbBlankLine = () => ({ name: '', hsn: '', qty: '', unit: 'Nos', rate: '', gst: 18 });
const catalogItemNamed = name => catalogItems.find(i => supplierKey(i.name) === supplierKey(name));

function pbFigures() {
  const supplier = supplierById(pbDraft.supplierId);
  const intra = purchaseIsIntra(supplier);
  const lines = pbDraft.lines.filter(l => String(l.name).trim() && +l.qty > 0);
  return { supplier, intra, lines, ...purchaseTotals(lines, intra) };
}
function pbTotalsHTML() {
  const f = pbFigures();
  const row = (l, v, cls = '') => `<div class="${cls}"><span>${l}</span><b>${v}</b></div>`;
  if (pbIsSupply()) return `<div class="cn-sum-card pb-totals">${row('Taxable value', rs(f.taxable))}${f.intra ? row('CGST', rs(f.cgst)) + row('SGST', rs(f.sgst)) : row('IGST', rs(f.igst))}${row('Supply value', rs(f.total), 'is-total')}</div>
    <div class="pb-itc">The GST is claimed on the supplier's final bill, when you make it from the supplies.</div>`;
  return `<div class="cn-sum-card pb-totals">${row('Taxable value', rs(f.taxable))}${f.intra ? row('CGST', rs(f.cgst)) + row('SGST', rs(f.sgst)) : row('IGST', rs(f.igst))}${row('Bill total', rs(f.total), 'is-total')}</div>
    <div class="pb-itc">GST you paid on this bill: <b>${rs(f.tax)}</b>${f.supplier && !f.supplier.gstin ? ' <span class="text-danger">(the supplier has no GSTIN, so you cannot claim it)</span>' : ' — counted as input tax credit.'}${f.supplier && !(f.supplier.state || stateFromGstin(f.supplier.gstin)) ? '<br><small>The supplier\'s state is not known, so CGST + SGST is assumed. Set the state on the Suppliers page.</small>' : ''}</div>`;
}
const pbIsSupply = () => pbDraft?.kind === 'supply';
const pbFromSupplies = () => Boolean(pbDraft?.fromSupplies?.length);
function pbLineHTML(l, i) {
  const item = catalogItemNamed(l.name);
  const locked = pbFromSupplies() && l.fromSupply;   // a final bill: the quantities come from the supplies
  const amount = money2((+l.qty || 0) * (+l.rate || 0));
  const extra = pbFromSupplies() && !l.fromSupply && String(l.name).trim();   // a line on the final bill that is on no challan
  const note = !String(l.name).trim() ? '' : extra ? 'Not on any challan, so stock is not added. If goods came, add a challan for them.' : item
    ? (item.stock === null || item.stock === undefined ? 'Stock is not tracked for this item' : `In stock: ${qtyText(item.stock)} ${esc(item.unit || '')}`)
    : 'Not in Item Details – stock is not changed';
  return `<tr data-pb-row="${i}">
    <td data-label="Item"><input class="form-control form-control-sm" list="pbItemNames" data-pb-field="name" value="${esc(l.name)}" placeholder="Item name" aria-label="Item"><div class="cn-sub ${item && !extra ? '' : 'text-warning-emphasis'}">${note}${item && !extra ? ` · <button type="button" class="pb-edit-item" data-pb-edit-item="${i}">Edit item</button>` : ''}</div>${!item && String(l.name).trim() ? `<button type="button" class="pb-new-item" data-pb-new-item="${i}">+ Add “${esc(String(l.name).trim())}” as a new item</button>` : ''}</td>
    <td data-label="HSN/SAC"><input class="form-control form-control-sm" data-pb-field="hsn" value="${esc(l.hsn)}" placeholder="HSN" aria-label="HSN/SAC"></td>
    <td data-label="Qty"><input class="form-control form-control-sm text-end ${locked ? 'pb-locked' : ''}" inputmode="decimal" data-pb-field="qty" value="${esc(l.qty)}" placeholder="0" aria-label="Quantity" ${locked ? 'readonly tabindex="-1" title="From the supplies. Change it on the supply."' : ''}><div class="cn-sub text-end">${esc(l.unit || 'Nos')}</div></td>
    <td data-label="Rate (before GST)"><input class="form-control form-control-sm text-end" inputmode="decimal" data-pb-field="rate" value="${esc(l.rate)}" placeholder="0.00" aria-label="Rate before GST"></td>
    <td data-label="GST"><select class="form-select form-select-sm" data-pb-field="gst" aria-label="GST %">${KNOWN_GST_RATES.map(g => `<option value="${g}" ${+l.gst === g ? 'selected' : ''}>${g}%</option>`).join('')}</select></td>
    <td class="text-end text-nowrap" data-label="Amount" data-pb-amount>${rs(amount)}</td>
    <td class="pb-remove-cell"><button type="button" class="btn btn-sm btn-outline-danger pb-remove" data-pb-remove="${i}" title="Remove this line" aria-label="Remove this line" ${pbDraft.lines.length === 1 || locked ? 'disabled' : ''}>✕</button></td>
  </tr>`;
}
// New bill: was it paid when you got it? (A saved bill's payments are managed with + Pay in the list.)
function pbPaymentHTML() {
  if (pbDraft.id) {
    const old = (pbIsSupply() ? supplies : purchases).find(b => b.id === pbDraft.id);
    const p = old ? (pbIsSupply() ? supplyPayState(old) : billPayState(old)) : null;
    return p && p.paid ? `<p class="cn-hint">${pbIsSupply() ? 'Paid in advance' : 'Paid so far'}: <b>${rs(p.paid)}</b>. Record or delete payments with <b>+ Pay</b>.</p>` : '';
  }
  const advance = pbFromSupplies() ? sumPaid(pbDraft.fromSupplies.map(id => supplies.find(s => s.id === id)).filter(Boolean).flatMap(s => s.payments || [])) : 0;
  const seg = (v, l) => `<button type="button" class="disc-seg-btn ${pbDraft.payStatus === v ? 'is-active' : ''}" data-pb-pay="${v}" aria-pressed="${pbDraft.payStatus === v}">${l}</button>`;
  return `${advance ? `<p class="cn-hint">Already paid in advance on these supplies: <b>${rs(advance)}</b>. It counts on this bill.</p>` : ''}<div class="pb-pay">
      <span class="pp-label">${pbIsSupply() ? 'Paid now (advance)' : advance ? 'Paid now (besides the advance)' : 'Payment'}</span>
      <span class="disc-seg">${seg('notpaid', 'Not paid')}${seg('paid', 'Paid in full')}${seg('part', 'Part paid')}</span>
      ${pbDraft.payStatus === 'part' ? `<label class="pb-pay-field">Paid now ₹<input class="form-control form-control-sm" inputmode="decimal" name="pbPaidAmount" value="${esc(pbDraft.paidAmount)}" placeholder="0.00"></label>` : ''}
      ${pbDraft.payStatus !== 'notpaid' ? `<label class="pb-pay-field">by<select class="form-select form-select-sm" name="pbPayMode">${PAYMENT_MODES.map(([k, l]) => `<option value="${k}" ${k === pbDraft.payMode ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <label class="pb-pay-field">Ref.<input class="form-control form-control-sm" name="pbPayRef" maxlength="60" value="${esc(pbDraft.payRef)}" placeholder="Optional"></label>` : ''}
    </div>`;
}
// A new supply's challan no. / a new bill's no.: the next number in this supplier's series
// (BE/C-152 -> BE/C-153, BE/3290 -> BE/3291), or CH-001 / BILL-001 for their first. The user types over it.
const pbNoKind = () => (pbIsSupply() ? 'challan' : 'bill');
const docsOf = (kind, supplierId) => (kind === 'challan' ? suppliesOfSupplier(supplierId).map(s => ({ no: s.challanNo, created: s.created })) : billsOfSupplier(supplierId).map(b => ({ no: b.billNo, created: b.created || b.billDate })));
const lastNoOf = (kind, supplierId) => docsOf(kind, supplierId).sort((a, b) => String(b.created).localeCompare(String(a.created)))[0]?.no || '';
function nextDocNo(kind, supplierId) {
  if (!supplierId) return '';
  const taken = new Set(docsOf(kind, supplierId).map(d => supplierKey(d.no)));
  const m = lastNoOf(kind, supplierId).match(/^(.*?)(\d+)(\D*)$/);
  let [prefix, n, width, suffix] = m ? [m[1], Number(m[2]), m[2].length, m[3]] : [kind === 'challan' ? 'CH-' : 'BILL-', 0, 3, ''];
  let no;
  do { n++; no = `${prefix}${String(n).padStart(width, '0')}${suffix}`; } while (taken.has(supplierKey(no)));
  return no;
}
function pbChallanHint() {
  if (!pbDraft || pbDraft.id) return '';
  if (!pbDraft.supplierId) return 'Choose the supplier first.';
  const kind = pbNoKind(), last = lastNoOf(kind, pbDraft.supplierId);
  if (pbDraft.autoNo) return kind === 'challan'
    ? `Filled in for you${last ? ` (last challan: ${last})` : ''}. If the supplier's challan has a different number, type that instead.`
    : `Filled in for you${last ? ` (last bill: ${last})` : ''}. Type the number printed on the supplier's bill if it is different.`;
  return last ? (kind === 'challan' ? `Last challan from this supplier: ${last}` : `Last bill from this supplier: ${last}`) : '';
}
function refreshChallanNo() {   // after the supplier changes: a number we filled in follows the supplier
  if (!pbDraft || pbDraft.id) return;
  if (pbDraft.autoNo || !String(pbDraft.billNo).trim()) {
    pbDraft.billNo = nextDocNo(pbNoKind(), pbDraft.supplierId); pbDraft.autoNo = Boolean(pbDraft.billNo);
    const box = $('[name="pbBillNo"]'); if (box) box.value = pbDraft.billNo;
  }
  const hint = $('#pbNoHint'); if (hint) hint.textContent = pbChallanHint();
}
function renderPurchaseDrawer() {
  const editing = Boolean(pbDraft.id);
  const supply = pbIsSupply(), fromSupplies = pbFromSupplies();
  const covered = fromSupplies ? pbDraft.fromSupplies.map(id => supplies.find(s => s.id === id)).filter(Boolean) : [];
  $('#purchaseDrawerTitle').textContent = supply ? (editing ? `Supply · challan ${pbDraft.billNo}` : 'New supply (challan)')
    : fromSupplies ? (editing ? `Final bill ${pbDraft.billNo}` : 'Make the final bill') : editing ? `Purchase bill ${pbDraft.billNo}` : 'New purchase bill';
  $('#purchaseDrawerIntro').textContent = supply ? 'One delivery from a supplier, with its challan. Saving it adds the items to stock.'
    : fromSupplies ? `For ${covered.length} suppl${covered.length === 1 ? 'y' : 'ies'}: challan ${covered.map(s => s.challanNo).join(', ')}. Stock was added by the supplies, so this bill does not add it again.`
      : editing ? 'Change the bill and save. Stock moves by the difference.' : 'A bill for one delivery. Saving it adds the items to stock.';
  $('#purchaseSubmit').textContent = editing ? 'Save changes' : supply ? 'Save supply' : fromSupplies ? 'Save final bill' : 'Save purchase bill';
  $('#purchaseBody').innerHTML = `
    <div class="profile-drawer-grid">
      <label class="customer-drawer-field">Supplier<select class="form-select" name="pbSupplier" ${fromSupplies ? 'disabled' : ''}><option value="">Choose the supplier…</option>${[...suppliers].sort((a, b) => a.name.localeCompare(b.name)).map(s => `<option value="${esc(s.id)}" ${s.id === pbDraft.supplierId ? 'selected' : ''}>${esc(s.name)}${s.gstin ? ` · ${esc(s.gstin)}` : ''}</option>`).join('')}</select>
        ${fromSupplies ? '' : '<button type="button" class="btn btn-link btn-sm p-0 align-self-start" data-pb-new-supplier>+ New supplier</button>'}</label>
      <label class="customer-drawer-field">${supply ? 'Challan no.' : "Supplier's bill no."}<input class="form-control" name="pbBillNo" maxlength="40" value="${esc(pbDraft.billNo)}" placeholder="${supply ? 'As printed on the challan' : 'As printed on their bill'}">${!editing ? `<div class="cn-sub pb-no-hint" id="pbNoHint">${esc(pbChallanHint())}</div>` : ''}</label>
      <label class="customer-drawer-field">${supply ? 'Supply date' : 'Bill date'}<input class="form-control" type="date" name="pbDate" value="${esc(pbDraft.date)}" max="${todayISO()}"></label>
      ${supply ? '' : `<label class="customer-drawer-field">Pay by (due date) <small class="text-muted">optional</small><input class="form-control" type="date" name="pbDue" value="${esc(pbDraft.dueDate)}" min="${esc(pbDraft.date)}"></label>`}
    </div>
    ${fromSupplies ? '<p class="cn-hint pb-from-note">Check the rates and GST against the supplier\'s bill. Quantities come from the supplies. You can add a line for extra charges such as transport.</p>' : ''}
    <datalist id="pbItemNames">${catalogItems.filter(i => i.active !== false).map(i => `<option value="${esc(i.name)}"></option>`).join('')}</datalist>
    <div class="pb-lines-wrap"><table class="table table-sm pb-lines">
      <thead><tr><th>Item</th><th class="pb-col-hsn">HSN/SAC</th><th class="pb-col-qty text-end">Qty</th><th class="pb-col-rate text-end">Rate (before GST)</th><th class="pb-col-gst">GST</th><th class="text-end">Amount</th><th></th></tr></thead>
      <tbody>${pbDraft.lines.map(pbLineHTML).join('')}</tbody></table></div>
    <button type="button" class="btn btn-sm btn-outline-primary" data-pb-add-line>+ Add line</button>
    ${supply ? '' : `<label class="cn-check mt-3"><input type="checkbox" class="form-check-input" name="pbBlocked" ${pbDraft.blocked ? 'checked' : ''}> Credit not allowed (section 17(5)): tick this for food and drink, outdoor catering, cars (up to 13 seats), club or gym fees, health or beauty services, building work for yourself, or personal use. The GST then counts as part of the cost.</label>`}
    <label class="cn-check mt-3"><input type="checkbox" class="form-check-input" name="pbUpdateCost" ${pbDraft.updateCost ? 'checked' : ''}> Update the purchase price in Item Details to these rates</label>
    <div id="pbTotals">${pbTotalsHTML()}</div>
    ${pbPaymentHTML()}
    <label class="customer-drawer-field cn-note">Note <small class="text-muted">(optional)</small><input class="form-control" name="pbNote" maxlength="200" value="${esc(pbDraft.note)}"></label>
    <div class="customer-drawer-error" id="purchaseError" role="alert" hidden></div>`;
}
function openPurchaseDrawer(id = '', { kind = 'bill', supplierId = '', fromSupplies = [] } = {}) {
  if (!purchasesHandle || !suppliesHandle) { showToast('Connect your data folder first. Purchases are saved in purchases.csv and supplies.csv.', { type: 'error' }); return; }
  const isSupply = kind === 'supply';
  const rec = id ? (isSupply ? supplies : purchases).find(b => b.id === id) : null;
  if (rec && isSupply && supplyIsBilled(rec)) { showToast(`Supply ${rec.challanNo} is in bill ${supplyBill(rec).billNo}, so it cannot be changed. To change it, delete that bill first.`, { type: 'error', duration: 8000 }); return; }
  const fresh = { payStatus: 'notpaid', paidAmount: '', payMode: defaultPayMode(), payRef: '' };
  pbDraft = rec
    ? { kind, id: rec.id, supplierId: rec.supplierId, billNo: isSupply ? rec.challanNo : rec.billNo, date: isSupply ? rec.date : rec.billDate, dueDate: rec.dueDate || '', fromSupplies: [...(rec.fromSupplies || [])], lines: rec.lines.map(l => ({ ...l, fromSupply: Boolean(rec.fromSupplies?.length) && l.fromSupply !== false })), updateCost: true, note: rec.note || '' }
    : { kind, id: '', supplierId: supplierId || (suppliers.length === 1 ? suppliers[0].id : ''), billNo: '', date: todayISO(), dueDate: '', fromSupplies: [...fromSupplies], lines: [pbBlankLine()], updateCost: true, note: '', ...fresh };
  pbDraft.blocked = Boolean(rec?.blocked);   // section 17(5)
  if (!rec && fromSupplies.length) {   // the final bill: every supply's items, the same item at the same rate and GST together
    const merged = new Map();
    fromSupplies.map(sid => supplies.find(s => s.id === sid)).filter(Boolean).forEach(s => s.lines.forEach(l => {
      const key = `${supplierKey(l.name)}|${money2(l.rate)}|${+l.gst || 0}|${l.unit || 'Nos'}`;
      const m = merged.get(key) || { name: l.name, hsn: l.hsn || '', qty: 0, unit: l.unit || 'Nos', rate: money2(l.rate), gst: +l.gst || 0, fromSupply: true, linked: true };
      m.qty = money2(m.qty + (+l.qty || 0));
      merged.set(key, m);
    }));
    pbDraft.lines = [...merged.values()];
  }
  if (!pbDraft.lines.length) pbDraft.lines.push(pbBlankLine());
  if (!rec) { pbDraft.billNo = nextDocNo(isSupply ? 'challan' : 'bill', pbDraft.supplierId); pbDraft.autoNo = Boolean(pbDraft.billNo); }
  pbTrigger = document.activeElement;
  renderPurchaseDrawer();
  const drawer = $('#purchaseDrawer');
  drawer.inert = false; drawer.setAttribute('aria-hidden', 'false'); drawer.classList.add('is-open');
  const backdrop = $('#purchaseBackdrop'); backdrop.hidden = false; requestAnimationFrame(() => backdrop.classList.add('is-open'));
}
function closePurchaseDrawer() {
  const drawer = $('#purchaseDrawer');
  if (!drawer?.classList.contains('is-open')) return;
  drawer.classList.remove('is-open'); drawer.inert = true; drawer.setAttribute('aria-hidden', 'true');
  const backdrop = $('#purchaseBackdrop'); backdrop.classList.remove('is-open'); backdrop.hidden = true;
  if (pbTrigger?.isConnected) pbTrigger.focus();
  pbTrigger = null; pbDraft = null;
  if ($('#supplierPurchDrawer')?.classList.contains('is-open')) renderSupplierPurchDrawer();
}
function pbError(message, field) {
  const box = $('#purchaseError'); if (box) { box.textContent = message; box.hidden = false; }
  if (field) { field.classList.add('is-invalid'); field.focus(); }
}

// Stock moves by what the bill adds now, less what the earlier version of the same bill added.
function stockAfterPurchase(oldLines, newLines, updateCost, billDate) {
  const qtyBy = lines => { const m = new Map(); (lines || []).forEach(l => { const k = supplierKey(l.name); if (k && +l.qty > 0) m.set(k, (m.get(k) || 0) + (+l.qty || 0)); }); return m; };
  const oldQty = qtyBy(oldLines), newQty = qtyBy(newLines);
  let changed = false;
  const updated = catalogItems.map(item => {
    const k = supplierKey(item.name);
    let next = item;
    const delta = (newQty.get(k) || 0) - (oldQty.get(k) || 0);
    if (delta && item.stock !== null && item.stock !== undefined) { next = { ...next, stock: money2(item.stock + delta) }; changed = true; }
    const line = updateCost ? (newLines || []).find(l => supplierKey(l.name) === k && +l.rate > 0) : null;
    if (line && money2(line.rate) !== money2(item.cost)) {
      const newer = !purchases.some(b => b.billDate > billDate && b.lines.some(l => supplierKey(l.name) === k));   // an older bill does not overwrite a newer price
      if (newer) { next = { ...next, cost: money2(line.rate) }; changed = true; }
    }
    return next;
  });
  return changed ? updated : null;
}

async function savePurchaseBill() {
  $('#purchaseBody').querySelectorAll('.is-invalid').forEach(el => el.classList.remove('is-invalid'));
  const d = pbDraft;
  const isSupply = d.kind === 'supply', fromSupplies = Boolean(d.fromSupplies?.length);
  if (!d.supplierId || !supplierById(d.supplierId)) return pbError('Choose the supplier. Add a new one with + New supplier.', $('[name="pbSupplier"]'));
  if (!String(d.billNo).trim()) return pbError(isSupply ? 'Enter the challan number.' : "Enter the supplier's bill number.", $('[name="pbBillNo"]'));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.date)) return pbError(isSupply ? 'Choose the supply date.' : 'Choose the bill date.', $('[name="pbDate"]'));
  if (d.date > todayISO()) return pbError('The date cannot be in the future.', $('[name="pbDate"]'));
  if (fromSupplies) {
    const covered = d.fromSupplies.map(id => supplies.find(s => s.id === id)).filter(Boolean);
    const latest = covered.reduce((m, s) => (s.date > m ? s.date : m), '');
    if (latest && d.date < latest) return pbError(`The bill date is before the last supply it covers (${dt(latest)}).`, $('[name="pbDate"]'));
  }
  const used = d.lines.filter(l => String(l.name).trim() || String(l.qty).trim() || String(l.rate).trim());
  if (!used.length) return pbError('Add at least one item: name, quantity and rate.', $('[data-pb-field="name"]'));
  for (const l of used) {
    const row = $(`[data-pb-row="${d.lines.indexOf(l)}"]`);
    if (!String(l.name).trim()) return pbError('Every line needs an item name.', row?.querySelector('[data-pb-field="name"]'));
    if (!(+l.qty > 0)) return pbError(`${l.name}: enter the quantity bought.`, row?.querySelector('[data-pb-field="qty"]'));
    if (!(+l.rate >= 0) || String(l.rate).trim() === '') return pbError(`${l.name}: enter the rate before GST.`, row?.querySelector('[data-pb-field="rate"]'));
  }
  if (d.dueDate && d.dueDate < d.date) return pbError('The due date is before the bill date.', $('[name="pbDue"]'));
  const supplier = supplierById(d.supplierId);
  if (isSupply && supplies.some(s => s.id !== d.id && s.supplierId === d.supplierId && supplierKey(s.challanNo) === supplierKey(d.billNo))) return pbError(`Challan ${d.billNo} from ${supplier.name} is already saved.`, $('[name="pbBillNo"]'));
  if (!isSupply && purchases.some(b => b.id !== d.id && b.supplierId === d.supplierId && supplierKey(b.billNo) === supplierKey(d.billNo))) return pbError(`Bill ${d.billNo} from ${supplier.name} is already saved.`, $('[name="pbBillNo"]'));
  const lines = used.map(l => ({ name: String(l.name).trim(), hsn: String(l.hsn || '').trim(), qty: +l.qty, unit: l.unit || 'Nos', rate: money2(l.rate), gst: +l.gst || 0, ...(fromSupplies ? { fromSupply: Boolean(l.fromSupply) } : {}) }));
  if (isSupply) return saveSupply(d, supplier, lines);
  const totals = purchaseTotals(lines, purchaseIsIntra(supplier));
  const old = d.id ? purchases.find(b => b.id === d.id) : null;
  const advance = fromSupplies ? sumPaid(d.fromSupplies.map(id => supplies.find(s => s.id === id)).filter(Boolean).flatMap(s => s.payments || [])) : 0;
  const paidBefore = old ? money2(billPayState(old).paid) : advance;
  if (old && paidBefore > totals.total + 0.001) return pbError(`Payments of ${rs(paidBefore)} are recorded on this bill, more than the new total (${rs(totals.total)}). Delete a payment first (+ Pay in the list).`);
  let payments = old ? old.payments || [] : [];
  if (!old && paidBefore > totals.total + 0.001) return pbError(`The advance already paid (${rs(paidBefore)}) is more than this bill (${rs(totals.total)}). Check the rates.`);
  if (!old && d.payStatus !== 'notpaid') {
    const amount = d.payStatus === 'paid' ? money2(totals.total - paidBefore) : money2(String(d.paidAmount).replace(/[^\d.]/g, ''));
    if (!(amount > 0)) return pbError(d.payStatus === 'paid' ? 'The advance already covers this bill. Choose Not paid.' : 'Enter the amount paid now, or choose Not paid.', $('[name="pbPaidAmount"]'));
    if (amount > money2(totals.total - paidBefore) + 0.001) return pbError(`The amount paid (${rs(amount)}) is more than what is left to pay (${rs(money2(totals.total - paidBefore))}).`, $('[name="pbPaidAmount"]'));
    payments = [{ id: newRecordId('Q'), date: d.date, amount, mode: d.payMode || 'cash', reference: String(d.payRef || '').trim(), note: 'Paid when the bill was entered' }];
  }
  if (old?.returns?.length) {
    const back = new Map();
    old.returns.forEach(r => r.lines.forEach(l => back.set(supplierKey(l.name), (back.get(supplierKey(l.name)) || 0) + (+l.qty || 0))));
    for (const [k, q] of back) {
      const kept = lines.filter(l => supplierKey(l.name) === k).reduce((a, l) => a + l.qty, 0);
      if (kept < q - 0.0001) return pbError(`${old.returns.flatMap(r => r.lines).find(l => supplierKey(l.name) === k)?.name}: ${qtyText(q)} were returned on a debit note, so the bill must have at least that many. Delete the debit note first to lower it.`);
    }
    if (paidBefore > money2(totals.total - billReturned(old)) + 0.001) return pbError(`After the goods returned (${rs(billReturned(old))}), the bill would be less than what was paid. Check the rates.`);
  }
  const bill = { id: d.id || newRecordId('B'), returns: old?.returns || [], dueDate: d.dueDate || '', payments, fromSupplies: [...(d.fromSupplies || [])], billNo: String(d.billNo).trim(), billDate: d.date, supplierId: supplier.id, supplierName: supplier.name, taxable: totals.taxable, cgst: totals.cgst, sgst: totals.sgst, igst: totals.igst, total: totals.total, lines, note: String(d.note || '').trim(), created: old?.created || new Date().toISOString(), blocked: Boolean(d.blocked) };
  const button = $('#purchaseSubmit');
  button.disabled = true;
  try {
    // a final bill never moves stock (its supplies did); it can still update the purchase price
    const stock = fromSupplies ? stockAfterPurchase(lines, lines, d.updateCost, d.date) : stockAfterPurchase(old?.lines, lines, d.updateCost, d.date);
    const negative = stock ? stock.find((item, i) => item.stock !== null && item.stock !== undefined && item.stock < 0 && item.stock < (catalogItems[i]?.stock ?? 0)) : null;
    if (negative) { button.disabled = false; return pbError(`${negative.name}: this change would make its stock ${qtyText(negative.stock)} ${negative.unit || ''}. Only ${qtyText(catalogItems.find(i => i.name === negative.name)?.stock ?? 0)} are in stock now (some were sold). Check the quantity, or correct the stock on the Item Details page first.`); }
    // exactly what moved, for the message (an item can be on the bill without its stock changing)
    const moved = stock ? stock.map((item, i) => ({ item, before: catalogItems[i]?.stock })).filter(({ item, before }) => item.stock !== before && before !== null && before !== undefined) : [];
    await persistPurchases(old ? purchases.map(b => (b.id === old.id ? bill : b)) : [...purchases, bill]);
    if (fromSupplies) await persistSupplies(supplies.map(s => (bill.fromSupplies.includes(s.id) ? { ...s, billId: bill.id } : s)));
    if (stock) await persistCatalogItems(stock);
    closePurchaseDrawer();
    openEditor('purchases');
    if (fromSupplies && $('#supplierPurchDrawer')?.classList.contains('is-open')) renderSupplierPurchDrawer();
    const ps = billPayState(bill);
    const stockText = fromSupplies ? ` ${bill.fromSupplies.length} suppl${bill.fromSupplies.length === 1 ? 'y is' : 'ies are'} now billed. Stock was already added by them.` : moved.length ? ` Stock: ${moved.slice(0, 3).map(({ item, before }) => `${item.name} ${qtyText(before)} → ${qtyText(item.stock)} ${item.unit || ''}`.trim()).join(', ')}${moved.length > 3 ? ` and ${moved.length - 3} more` : ''}.` : ' Stock not changed.';
    showToast(`${fromSupplies ? 'Final bill' : 'Bill'} ${bill.billNo} from ${supplier.name} saved: ${rs(bill.total)}, GST paid ${rs(totals.tax)}. ${ps.due > 0 ? `You owe ${rs(ps.due)}.` : 'Paid in full.'}${stockText}`, { type: 'success', duration: 8000 });
  } catch (error) {
    console.error('Could not save the purchase bill.', error);
    pbError(error.message || 'Could not save the purchase bill.');
  } finally { button.disabled = false; }
}

function deletePurchaseBill(id) {
  const bill = purchases.find(b => b.id === id);
  if (!bill) return;
  if ((bill.returns || []).length) { showToast(`Bill ${bill.billNo} has ${bill.returns.length} debit note${bill.returns.length === 1 ? '' : 's'} (goods returned). Delete ${bill.returns.length === 1 ? 'it' : 'them'} first with Return.`, { type: 'error', duration: 8000 }); return; }
  if (bill.fromSupplies?.length) {
    confirmDestructiveAction({
      title: 'Delete this final bill?', message: `Bill ${bill.billNo} from ${bill.supplierName} (${rs(bill.total)}) will be deleted. Its ${bill.fromSupplies.length} supplies become "not billed" again, so you can make the bill again. Stock does not change.${(bill.payments || []).length ? ` Payments made on the bill (${rs(sumPaid(bill.payments))}) are deleted too; advances on the supplies are kept.` : ''}`, confirmLabel: 'Delete Bill',
      action: async () => {
        await persistPurchases(purchases.filter(b => b.id !== id));
        await persistSupplies(supplies.map(s => (s.billId === id ? { ...s, billId: '' } : s)));
        openEditor('purchases');
        if ($('#supplierPurchDrawer')?.classList.contains('is-open')) renderSupplierPurchDrawer();
        showToast(`Bill ${bill.billNo} was deleted. Its supplies are not billed again.`, { type: 'info', duration: 7000 });
      }
    });
    return;
  }
  confirmDestructiveAction({
    title: 'Delete this purchase bill?', message: `Bill ${bill.billNo} from ${bill.supplierName} (${rs(bill.total)}) will be deleted. The quantities on it are taken off stock again.${(bill.payments || []).length ? ` Its ${bill.payments.length} payment record${bill.payments.length === 1 ? '' : 's'} (${rs(billPayState(bill).paid)}) will be deleted too.` : ''}`, confirmLabel: 'Delete Bill',
    action: async () => {
      const stock = stockAfterPurchase(bill.lines, [], false, bill.billDate);
      const negative = stock ? stock.find((item, i) => item.stock !== null && item.stock !== undefined && item.stock < 0 && item.stock < (catalogItems[i]?.stock ?? 0)) : null;
      if (negative) { showToast(`Bill ${bill.billNo} was not deleted: ${negative.name} would go to ${qtyText(negative.stock)} ${negative.unit || ''} in stock (some were sold). Correct the stock on the Item Details page first.`, { type: 'error', duration: 9000 }); return; }
      const moved = stock ? stock.map((item, i) => ({ item, before: catalogItems[i]?.stock })).filter(({ item, before }) => item.stock !== before && before !== null && before !== undefined) : [];
      await persistPurchases(purchases.filter(b => b.id !== id));
      if (stock) await persistCatalogItems(stock);
      openEditor('purchases');
      showToast(`Bill ${bill.billNo} was deleted.${moved.length ? ` Stock: ${moved.slice(0, 3).map(({ item, before }) => `${item.name} ${qtyText(before)} → ${qtyText(item.stock)} ${item.unit || ''}`.trim()).join(', ')}${moved.length > 3 ? ` and ${moved.length - 3} more` : ''}.` : ''}`, { type: 'info', duration: 8000 });
    }
  });
}

/* ---------- the pages, for openEditor ---------- */
function purchasePageFor(sec) {
  if (sec === 'expenses') return typeof expensePageFor === 'function' ? expensePageFor(sec) : null;
  if (sec === 'suppliers') return { title: 'Suppliers', intro: 'The businesses you buy from: their GSTIN, contact details and how much you bought.', html: suppliersPageHTML() };
  if (sec === 'purchases') return { title: 'Purchase Bills', intro: 'Bills from your suppliers. They add stock and record the GST you paid (input tax credit).', html: purchasesPageHTML() };
  return null;
}

/* ---------- events ---------- */
document.addEventListener('click', e => {
  const t = e.target;
  if (t.closest('[data-supplier-new]')) { openSupplierDrawer(); return; }
  const se = t.closest('[data-supplier-edit]'); if (se) { openSupplierDrawer(se.dataset.supplierEdit); return; }
  const sd = t.closest('[data-supplier-delete]'); if (sd) { deleteSupplier(sd.dataset.supplierDelete); return; }
  if (t.closest('[data-supplier-template]')) {
    const url = URL.createObjectURL(new Blob([supplierCsvTemplate()], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a'); a.href = url; a.download = 'suppliers-template.csv'; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    return;
  }
  if (t.closest('[data-purchase-new]')) { openPurchaseDrawer('', { kind: 'bill', supplierId: supplierById(purchaseSupplierFilter) ? purchaseSupplierFilter : '' }); return; }
  if (t.closest('[data-supply-new]')) { openPurchaseDrawer('', { kind: 'supply', supplierId: supplierById(purchaseSupplierFilter) ? purchaseSupplierFilter : '' }); return; }
  const sed = t.closest('[data-supply-edit]'); if (sed) { openPurchaseDrawer(sed.dataset.supplyEdit, { kind: 'supply' }); return; }
  const sdl = t.closest('[data-supply-delete]'); if (sdl) { deleteSupply(sdl.dataset.supplyDelete); return; }
  const pe = t.closest('[data-purchase-edit]'); if (pe) { openPurchaseDrawer(pe.dataset.purchaseEdit); return; }
  const pd = t.closest('[data-purchase-delete]'); if (pd) { deletePurchaseBill(pd.dataset.purchaseDelete); return; }
  if (t.closest('[data-purchase-close]')) { closePurchaseDrawer(); return; }
  const ptab = t.closest('[data-purchase-tab]'); if (ptab) { purchaseTab = ptab.dataset.purchaseTab; tableSort.purchases.key = null; purchaseTableState('purchases').page = 1; openEditor('purchases'); return; }
  const exp = t.closest('[data-bill-expand]'); if (exp) { const id = exp.dataset.billExpand; if (exp.getAttribute('aria-expanded') === 'true') { expandedBills.delete(id); collapsedBySearch.add(id); } else { expandedBills.add(id); collapsedBySearch.delete(id); } openEditor('purchases'); return; }
  const sb = t.closest('[data-supplier-bills]'); if (sb) { purchaseSupplierFilter = sb.dataset.supplierBills; purchaseTab = 'bills'; purchaseFilter = 'all'; purchaseSearch = ''; tableSort.purchases ||= { key: null, dir: 'asc' }; tableSort.purchases.key = null; purchaseTableState('purchases').page = 1; openEditor('purchases'); return; }
  if (t.closest('[data-purchase-due-kpi]')) { purchaseFilter = purchaseFilter === 'due' ? 'all' : 'due'; purchaseTableState('purchases').page = 1; openEditor('purchases'); return; }
  const bp = t.closest('[data-bill-pay]'); if (bp) { openBillPayDrawer(bp.dataset.billPay); return; }
  if (t.closest('[data-bill-pay-close]')) { closeBillPayDrawer(); return; }
  const bpd = t.closest('[data-bill-pay-delete]'); if (bpd) { billPayDeleteId = bpd.dataset.billPayDelete; billPayDrawerHTML(); return; }
  if (t.closest('[data-bill-pay-delete-no]')) { billPayDeleteId = ''; billPayDrawerHTML(); return; }
  const bpy = t.closest('[data-bill-pay-delete-yes]'); if (bpy) { deleteBillPayment(bpy.dataset.billPayDeleteYes); return; }
  const pbp = t.closest('[data-pb-pay]'); if (pbp && pbDraft) { pbDraft.payStatus = pbp.dataset.pbPay; renderPurchaseDrawer(); return; }
  if (!pbDraft || !t.closest('#purchaseDrawer')) return;
  if (t.closest('[data-pb-add-line]')) { pbDraft.lines.push(pbBlankLine()); renderPurchaseDrawer(); $(`[data-pb-row="${pbDraft.lines.length - 1}"] [data-pb-field="name"]`)?.focus(); return; }
  const rm = t.closest('[data-pb-remove]'); if (rm) { pbDraft.lines.splice(Number(rm.dataset.pbRemove), 1); if (!pbDraft.lines.length) pbDraft.lines.push(pbBlankLine()); renderPurchaseDrawer(); return; }
  if (t.closest('[data-pb-new-supplier]')) {
    // the supplier form lives on the Suppliers page: open it there, and come back to this bill afterwards
    const draft = pbDraft;
    closePurchaseDrawer();
    openEditor('suppliers');
    openSupplierDrawer();
    pendingPurchaseDraft = draft;
  }
});
let pendingPurchaseDraft = null;
document.addEventListener('submit', e => {
  if (e.target.id === 'supplierForm') {
    e.preventDefault();
    saveSupplierForm().then(() => {
      if (!pendingPurchaseDraft || $('#supplierAddDrawer')?.classList.contains('is-open')) return;
      const draft = pendingPurchaseDraft; pendingPurchaseDraft = null;
      const added = suppliers[suppliers.length - 1];
      openEditor('purchases');
      openPurchaseDrawer(draft.id);
      Object.assign(pbDraft, draft, { supplierId: added?.id || draft.supplierId });
      renderPurchaseDrawer();
    });
    return;
  }
  if (e.target.id === 'purchaseForm') { e.preventDefault(); savePurchaseBill(); }
});
document.addEventListener('input', e => {
  const t = e.target;
  if (t.matches?.('[data-supplier-search]')) { supplierSearch = t.value; purchaseTableState('suppliers').page = 1; const pos = t.selectionStart; openEditor('suppliers'); const box = $('[data-supplier-search]'); box?.focus(); box?.setSelectionRange(pos, pos); return; }
  if (t.matches?.('[data-purchase-search]')) { purchaseSearch = t.value; collapsedBySearch.clear(); purchaseTableState('purchases').page = 1; const pos = t.selectionStart; openEditor('purchases'); const box = $('[data-purchase-search]'); box?.focus(); box?.setSelectionRange(pos, pos); return; }
  if (t.matches?.('#supplierForm [name="gstin"]')) {
    const form = t.form, code = stateFromGstin(t.value.toUpperCase());
    if (code && !form.elements.state.value) form.elements.state.value = code;
    return;
  }
  if (!pbDraft || !t.closest?.('#purchaseDrawer')) return;
  const row = t.closest('[data-pb-row]');
  if (row && t.dataset.pbField) {
    const line = pbDraft.lines[Number(row.dataset.pbRow)];
    const field = t.dataset.pbField;
    if (field === 'qty' || field === 'rate') { const clean = t.value.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1'); if (clean !== t.value) t.value = clean; line[field] = clean; }
    else line[field] = t.value;
    if (field === 'name') {
      const item = catalogItemNamed(t.value);
      if (item && !line.linked) {   // picked from the list: fill in what Item Details knows
        Object.assign(line, { name: item.name, hsn: item.hsn || '', unit: item.unit || 'Nos', gst: +item.gst || 0, rate: line.rate || (item.cost > 0 ? String(item.cost) : ''), linked: true });
        renderPurchaseDrawer();
        $(`[data-pb-row="${row.dataset.pbRow}"] [data-pb-field="qty"]`)?.focus();
        return;
      }
      if (!item) line.linked = false;
    }
    row.querySelector('[data-pb-amount]').textContent = rs(money2((+line.qty || 0) * (+line.rate || 0)));
    $('#pbTotals').innerHTML = pbTotalsHTML();
    return;
  }
  if (t.name === 'pbBillNo') { pbDraft.billNo = t.value; if (pbDraft.autoNo) { pbDraft.autoNo = false; const hint = $('#pbNoHint'); if (hint) hint.textContent = pbChallanHint(); } }
  if (t.name === 'pbPaidAmount') { const clean = t.value.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1'); if (clean !== t.value) t.value = clean; pbDraft.paidAmount = clean; }
  if (t.name === 'pbPayRef') pbDraft.payRef = t.value;
  if (t.name === 'pbNote') pbDraft.note = t.value;
});
document.addEventListener('change', e => {
  const t = e.target;
  if (t.id === 'supplierCsvFile') { importSuppliersFile(t.files[0]); t.value = ''; return; }
  if (t.matches?.('[data-purchase-supplier]')) { purchaseSupplierFilter = t.value; purchaseTableState('purchases').page = 1; openEditor('purchases'); return; }
  if (t.matches?.('[data-purchase-filter]')) { purchaseFilter = t.value; purchaseTableState('purchases').page = 1; openEditor('purchases'); return; }
  if (t.matches?.('[data-supply-status]')) { supplyStatusFilter = t.value; purchaseTableState('purchases').page = 1; openEditor('purchases'); return; }
  if (!pbDraft || !t.closest?.('#purchaseDrawer')) return;
  const row = t.closest('[data-pb-row]');
  if (row && t.dataset.pbField === 'gst') { pbDraft.lines[Number(row.dataset.pbRow)].gst = Number(t.value); $('#pbTotals').innerHTML = pbTotalsHTML(); return; }
  if (row && t.dataset.pbField === 'name') { renderPurchaseDrawer(); return; }   // show whether it is in Item Details
  if (t.name === 'pbSupplier') { pbDraft.supplierId = t.value; $('#pbTotals').innerHTML = pbTotalsHTML(); refreshChallanNo(); }
  if (t.name === 'pbDate') { pbDraft.date = t.value; const due = $('[name="pbDue"]'); if (due) due.min = t.value; }
  if (t.name === 'pbDue') pbDraft.dueDate = t.value;
  if (t.name === 'pbPayMode') pbDraft.payMode = t.value;
  if (t.name === 'pbUpdateCost') pbDraft.updateCost = t.checked;
  if (t.name === 'pbBlocked') pbDraft.blocked = t.checked;
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && $('#pbItemHost .add-drawer.is-open')) { e.stopImmediatePropagation(); closeAddDrawer(); return; }
  if (e.key === 'Escape' && $('#purchaseDrawer')?.classList.contains('is-open')) { e.stopImmediatePropagation(); closePurchaseDrawer(); }
  if (e.key === 'Enter' && e.target.closest?.('#purchaseForm') && e.target.matches('input')) e.preventDefault();   // Enter does not save the bill by accident
}, true);

/* ---------- paying a supplier: the "+ Pay" drawer (a bill, or an advance on a supply) ---------- */
let billPayId = '';
let billPayDeleteId = '';
let billPayTrigger = null;
const payTarget = () => {
  const bill = purchases.find(b => b.id === billPayId);
  if (bill) return { kind: 'bill', rec: bill, state: billPayState(bill), date: bill.billDate, no: bill.billNo };
  const s = supplies.find(x => x.id === billPayId);
  return s ? { kind: 'supply', rec: s, state: supplyPayState(s), date: s.date, no: s.challanNo } : null;
};

function billPayDrawerHTML() {
  const t = payTarget();
  if (!t) return;
  const { rec, state: p } = t;
  const isSupply = t.kind === 'supply';
  const today = todayISO();
  const refunding = !isSupply && p.excess > 0;   // the supplier owes money back for returned goods
  $('#billPayTitle').textContent = refunding ? 'Record refund' : p.due > 0 ? (isSupply ? 'Pay in advance' : 'Pay supplier') : 'Payments made';
  $('#billPayIntro').textContent = isSupply ? `Supply · challan ${rec.challanNo} · ${rec.supplierName} · not billed yet` : `Bill ${rec.billNo} · ${rec.supplierName}${rec.dueDate ? ` · due ${dt(rec.dueDate)}` : ''}`;
  $('#billPaySummary').innerHTML = `<div class="pay-summary">
      <div><span>${isSupply ? 'Supply value' : 'Bill total'}</span><b>${rs(rec.total)}</b></div>${!isSupply && billReturned(rec) ? `<div><span>Goods returned</span><b class="text-danger">− ${rs(billReturned(rec))}</b></div>` : ''}
      <div><span>${isSupply ? 'Paid in advance' : 'Paid so far'}</span><b class="text-success">${rs(p.paid)}</b></div>
      <div><span>${isSupply ? 'Still to pay' : p.excess > 0 ? 'Supplier owes you' : 'You owe'}</span><b class="${p.due > 0 ? 'text-danger' : 'text-success'}">${p.due > 0 ? rs(p.due) : p.excess > 0 ? rs(p.excess) : 'Fully paid'}</b></div>
    </div>${isSupply ? '<p class="cn-hint">An advance is counted on the supplier\'s final bill when you make it.</p>' : ''}`;
  $('#billPayFields').innerHTML = refunding ? `
      <label class="customer-drawer-field">Amount received back (₹)<input class="form-control" name="amount" inputmode="decimal" autocomplete="off" value="${p.excess.toFixed(2)}"></label>
      <label class="customer-drawer-field">Date<input class="form-control" name="date" type="date" value="${today}" min="${esc(firstReturnDate(rec))}" max="${today}"></label>
      <label class="customer-drawer-field">Mode<select class="form-select" name="mode">${PAYMENT_MODES.map(([k, l]) => `<option value="${k}" ${k === defaultPayMode() ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="customer-drawer-field">Reference no.<input class="form-control" name="reference" maxlength="60" autocomplete="off" placeholder="UPI ref. or cheque no. (optional)"></label>
      <label class="customer-drawer-field profile-drawer-wide">Note<input class="form-control" name="note" maxlength="200" autocomplete="off" placeholder="Optional"></label>`
    : p.due > 0 ? `
      <label class="customer-drawer-field">Amount paid (₹)<input class="form-control" name="amount" inputmode="decimal" autocomplete="off" value="${p.due.toFixed(2)}"></label>
      <label class="customer-drawer-field">Date<input class="form-control" name="date" type="date" value="${t.date > today ? t.date : today}" min="${esc(t.date)}" max="${today}"></label>
      <label class="customer-drawer-field">Mode<select class="form-select" name="mode">${PAYMENT_MODES.map(([k, l]) => `<option value="${k}" ${k === defaultPayMode() ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="customer-drawer-field">Reference no.<input class="form-control" name="reference" maxlength="60" autocomplete="off" placeholder="UPI ref. or cheque no. (optional)"></label>
      <label class="customer-drawer-field profile-drawer-wide">Note<input class="form-control" name="note" maxlength="200" autocomplete="off" placeholder="Optional"></label>`
    : `<p class="pay-legacy">This ${isSupply ? 'supply' : 'bill'} is <b>fully paid</b>. Delete a payment below if it was recorded by mistake.</p>`;
  $('#billPaySubmit').hidden = !(p.due > 0 || refunding);
  $('#billPaySubmit').textContent = refunding ? 'Save refund' : 'Save payment';
  $('#billPayError').hidden = true;
  // a final bill also lists the advances paid on its supplies (they are changed on the supply)
  const own = [...(rec.payments || [])].map(x => ({ ...x, own: true, lockedBy: x.debitNote || '' }));
  const advances = isSupply ? [] : billSupplies(rec).flatMap(s => (s.payments || []).map(x => ({ ...x, own: false, from: s.challanNo })));
  const back = isSupply ? [] : (rec.returns || []).flatMap(r => [
    ...(r.refund?.amount ? [{ id: `${r.id}-r`, date: r.refund.date, amount: -r.refund.amount, mode: r.refund.mode, reference: r.refund.reference, own: false, note: `Refund from the supplier for debit note ${r.no}` }] : []),
    ...(r.adjust?.amount ? [{ id: `${r.id}-a`, date: r.date, amount: -r.adjust.amount, mode: 'other', reference: r.no, own: false, note: `Adjusted on bill ${purchases.find(b => b.id === r.adjust.billId)?.billNo || ''}` }] : []),
    ...laterRefunds(r).map(x => ({ ...x, amount: -x.amount, own: true, isRefund: true, note: `Refund from the supplier for debit note ${r.no}${x.note ? ` · ${x.note}` : ''}` }))]);
  const rows = [...own, ...advances, ...back].sort((a, b) => String(a.date).localeCompare(String(b.date)));
  $('#billPayHistory').innerHTML = rows.length ? `<div class="pay-history"><div class="pay-history-title">Payments made</div>
      ${rows.map(x => `<div class="pay-row">
        <div class="pay-row-main"><b class="${x.amount < 0 ? 'text-danger' : ''}">${x.amount < 0 ? `− ${rs(-x.amount)}` : rs(x.amount)}</b><span>${esc(dt(x.date))} · ${esc(payModeLabel(x.mode))}${x.reference ? ` · Ref. ${esc(x.reference)}` : ''}</span>${x.from ? `<span class="pay-row-note">Advance on supply · challan ${esc(x.from)}</span>` : x.note ? `<span class="pay-row-note">${esc(x.note)}</span>` : ''}</div>
        ${!x.own || x.lockedBy ? '' : billPayDeleteId === x.id
          ? `<div class="pay-row-confirm"><span>Delete?</span><button type="button" class="btn btn-sm btn-danger" data-bill-pay-delete-yes="${esc(x.id)}">Yes</button><button type="button" class="btn btn-sm btn-outline-secondary" data-bill-pay-delete-no>No</button></div>`
          : `<button type="button" class="pay-row-delete" data-bill-pay-delete="${esc(x.id)}" title="${x.isRefund ? 'Delete this refund' : 'Delete this payment'}" aria-label="${x.isRefund ? 'Delete this refund' : 'Delete this payment'}">✕</button>`}
      </div>`).join('')}</div>` : '';
}
function openBillPayDrawer(id) {
  billPayId = id;
  if (!payTarget()) { billPayId = ''; return; }
  billPayDeleteId = '';
  billPayTrigger = document.activeElement;
  billPayDrawerHTML();
  const drawer = $('#billPayDrawer');
  drawer.inert = false; drawer.setAttribute('aria-hidden', 'false'); drawer.classList.add('is-open');
  const backdrop = $('#billPayBackdrop'); backdrop.hidden = false; requestAnimationFrame(() => backdrop.classList.add('is-open'));
  setTimeout(() => $('#billPayForm [name="amount"]')?.select(), 260);
}
function closeBillPayDrawer() {
  const drawer = $('#billPayDrawer');
  if (!drawer?.classList.contains('is-open')) return;
  drawer.classList.remove('is-open'); drawer.inert = true; drawer.setAttribute('aria-hidden', 'true');
  const backdrop = $('#billPayBackdrop'); backdrop.classList.remove('is-open'); backdrop.hidden = true;
  if (billPayTrigger?.isConnected) billPayTrigger.focus();
  billPayTrigger = null; billPayId = '';
}
async function updatePayRecord(kind, id, change) {
  if (kind === 'supply') await persistSupplies(supplies.map(s => (s.id === id ? change(s) : s)));
  else await persistPurchases(purchases.map(b => (b.id === id ? change(b) : b)));
}
function refreshAfterPayment() {
  openEditor(edSec === 'suppliers' ? 'suppliers' : 'purchases');
  if ($('#supplierPurchDrawer')?.classList.contains('is-open')) renderSupplierPurchDrawer();
}
// money cannot come back before the goods went back
const firstReturnDate = bill => (bill.returns || []).map(r => r.date).sort()[0] || bill.billDate;
// A refund recorded later is kept on the newest debit note that was not settled when it was saved.
async function saveBillRefund(t) {
  const form = $('#billPayForm');
  form.querySelectorAll('.is-invalid').forEach(el => el.classList.remove('is-invalid'));
  const err = (m, f) => { $('#billPayError').textContent = m; $('#billPayError').hidden = false; if (f) { f.classList.add('is-invalid'); f.focus(); } };
  const excess = t.state.excess;
  const amountText = String(form.elements.amount.value || '').replace(/[,\s₹]/g, '');
  const amount = money2(amountText);
  if (!/^\d+(\.\d{1,2})?$/.test(amountText) || !(amount > 0)) return err('Enter the amount you got back, for example 500 or 500.50.', form.elements.amount);
  if (amount > excess + 0.001) return err(`The amount is more than the supplier owes you (${rs(excess)}).`, form.elements.amount);
  const date = String(form.elements.date.value || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return err('Choose the date the money came back.', form.elements.date);
  if (date < firstReturnDate(t.rec)) return err(`The date is before the goods went back (${dt(firstReturnDate(t.rec))}).`, form.elements.date);
  if (date > todayISO()) return err('The date cannot be in the future.', form.elements.date);
  const returns = [...(t.rec.returns || [])].sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.no).localeCompare(String(b.no)));
  const target = [...returns].reverse().find(r => !r.refund && !r.adjust) || returns.at(-1);
  if (!target) return err('There is no debit note on this bill.');
  const mode = form.elements.mode.value || 'cash';
  const refund = { id: newRecordId('Q'), date, amount, mode, reference: String(form.elements.reference.value || '').trim(), note: String(form.elements.note.value || '').trim() };
  const button = $('#billPaySubmit');
  button.disabled = true;
  try {
    await updatePayRecord('bill', t.rec.id, b => ({ ...b, returns: b.returns.map(r => (r.id === target.id ? { ...r, refunds: [...laterRefunds(r), refund] } : r)) }));
    rememberPayMode(mode);
    const after = payTarget().state;
    closeBillPayDrawer();
    refreshAfterPayment();
    showToast(`Refund of ${rs(amount)} from ${t.rec.supplierName} recorded for bill ${t.no}.${after.excess > 0 ? ` They still owe you ${rs(after.excess)}.` : ' Nothing more is owed to you on this bill.'}`, { type: 'success', duration: 7000 });
  } catch (error) { err(error.message || 'Could not save the refund.'); }
  finally { button.disabled = false; }
}
async function saveBillPayment() {
  const t = payTarget();
  if (!t) return;
  const form = $('#billPayForm');
  form.querySelectorAll('.is-invalid').forEach(el => el.classList.remove('is-invalid'));
  const err = (m, f) => { $('#billPayError').textContent = m; $('#billPayError').hidden = false; if (f) { f.classList.add('is-invalid'); f.focus(); } };
  const p = t.state;
  if (t.kind === 'bill' && p.excess > 0) return saveBillRefund(t);
  const amountText = String(form.elements.amount.value || '').replace(/[,\s₹]/g, '');
  const amount = money2(amountText);
  if (!/^\d+(\.\d{1,2})?$/.test(amountText) || !(amount > 0)) return err('Enter the amount paid, for example 5000 or 5000.50.', form.elements.amount);
  if (amount > p.due + 0.001) return err(`The amount is more than what is left to pay (${rs(p.due)}).`, form.elements.amount);
  const date = String(form.elements.date.value || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return err('Choose the date you paid.', form.elements.date);
  if (date < t.date) return err(`The payment date is before the ${t.kind === 'supply' ? 'supply' : 'bill'} date (${dt(t.date)}).`, form.elements.date);
  if (date > todayISO()) return err('The payment date cannot be in the future.', form.elements.date);
  const mode = form.elements.mode.value || 'cash';
  const payment = { id: newRecordId('Q'), date, amount, mode, reference: String(form.elements.reference.value || '').trim(), note: String(form.elements.note.value || '').trim() || (t.kind === 'supply' ? 'Advance' : '') };
  const button = $('#billPaySubmit');
  button.disabled = true;
  try {
    await updatePayRecord(t.kind, t.rec.id, r => ({ ...r, payments: [...(r.payments || []), payment] }));
    rememberPayMode(mode);
    const after = payTarget().state;
    closeBillPayDrawer();
    refreshAfterPayment();
    showToast(t.kind === 'supply'
      ? `${rs(amount)} paid in advance to ${t.rec.supplierName} for challan ${t.no}.${after.due > 0 ? ` Still to pay ${rs(after.due)}.` : ''} It counts on the final bill.`
      : after.due > 0 ? `${rs(amount)} paid to ${t.rec.supplierName} for bill ${t.no}. You still owe ${rs(after.due)}.` : `${rs(amount)} paid to ${t.rec.supplierName}. Bill ${t.no} is now fully paid.`, { type: 'success', duration: 7000 });
  } catch (error) { err(error.message || 'Could not save the payment.'); }
  finally { button.disabled = false; }
}
async function deleteBillPayment(paymentId) {
  const t = payTarget();
  if (!t) return;
  const removed = (t.rec.payments || []).find(x => x.id === paymentId);
  const refund = removed || t.kind !== 'bill' ? null : (t.rec.returns || []).flatMap(laterRefunds).find(x => x.id === paymentId);
  // the money given back cannot be more than the money paid
  if (removed && t.kind === 'bill' && billMoneyBack(t.rec) > 0 && money2(t.state.paid - removed.amount) < -0.001) {
    billPayDeleteId = '';
    billPayDrawerHTML();
    $('#billPayError').textContent = `This payment cannot be deleted: ${rs(billMoneyBack(t.rec))} came back from the supplier on this bill. Delete the refund or its debit note first.`;
    $('#billPayError').hidden = false;
    return;
  }
  try {
    await updatePayRecord(t.kind, t.rec.id, r => (refund
      ? { ...r, returns: r.returns.map(n => (n.refunds ? { ...n, refunds: n.refunds.filter(x => x.id !== paymentId) } : n)) }
      : { ...r, payments: (r.payments || []).filter(x => x.id !== paymentId) }));
    billPayDeleteId = '';
    billPayDrawerHTML();
    refreshAfterPayment();
    if (removed) showToast(`Payment of ${rs(removed.amount)} deleted.`, { type: 'info' });
    else if (refund) showToast(`Refund of ${rs(refund.amount)} deleted.`, { type: 'info' });
  } catch (error) { $('#billPayError').textContent = error.message || 'Could not delete the payment.'; $('#billPayError').hidden = false; }
}
document.addEventListener('submit', e => {
  if (e.target.id !== 'billPayForm') return;
  e.preventDefault();
  saveBillPayment();
});
document.addEventListener('input', e => {
  if (e.target.matches?.('#billPayForm [name="amount"]')) { const clean = e.target.value.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1'); if (clean !== e.target.value) e.target.value = clean; }
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && $('#billPayDrawer')?.classList.contains('is-open')) { e.stopImmediatePropagation(); closeBillPayDrawer(); }
}, true);

/* ---------- supplies (challans): save and delete ---------- */
async function saveSupply(d, supplier, lines) {
  const totals = purchaseTotals(lines, purchaseIsIntra(supplier));
  const old = d.id ? supplies.find(s => s.id === d.id) : null;
  if (old && supplyIsBilled(old)) return pbError(`This supply is in bill ${supplyBill(old).billNo}. Delete that bill first to change it.`);
  const paidBefore = old ? sumPaid(old.payments) : 0;
  if (old && paidBefore > totals.total + 0.001) return pbError(`Advances of ${rs(paidBefore)} are recorded on this supply, more than its new value (${rs(totals.total)}). Delete an advance first (+ Pay).`);
  let payments = old ? old.payments || [] : [];
  if (!old && d.payStatus !== 'notpaid') {
    const amount = d.payStatus === 'paid' ? totals.total : money2(String(d.paidAmount).replace(/[^\d.]/g, ''));
    if (!(amount > 0)) return pbError('Enter the amount paid now, or choose Not paid.', $('[name="pbPaidAmount"]'));
    if (amount > totals.total + 0.001) return pbError(`The amount paid (${rs(amount)}) is more than the supply value (${rs(totals.total)}).`, $('[name="pbPaidAmount"]'));
    payments = [{ id: newRecordId('Q'), date: d.date, amount, mode: d.payMode || 'cash', reference: String(d.payRef || '').trim(), note: 'Advance, paid when the supply came' }];
  }
  const supply = { id: d.id || newRecordId('C'), challanNo: String(d.billNo).trim(), date: d.date, supplierId: supplier.id, supplierName: supplier.name, ...totals, lines, note: String(d.note || '').trim(), created: old?.created || new Date().toISOString(), billId: old?.billId || '', payments };
  delete supply.tax;
  const button = $('#purchaseSubmit');
  button.disabled = true;
  try {
    const stock = stockAfterPurchase(old?.lines, lines, d.updateCost, d.date);
    const negative = stock ? stock.find((item, i) => item.stock !== null && item.stock !== undefined && item.stock < 0 && item.stock < (catalogItems[i]?.stock ?? 0)) : null;
    if (negative) { button.disabled = false; return pbError(`${negative.name}: this change would make its stock ${qtyText(negative.stock)} ${negative.unit || ''}. Only ${qtyText(catalogItems.find(i => i.name === negative.name)?.stock ?? 0)} are in stock now (some were sold). Check the quantity.`); }
    const moved = stock ? stock.map((item, i) => ({ item, before: catalogItems[i]?.stock })).filter(({ item, before }) => item.stock !== before && before !== null && before !== undefined) : [];
    await persistSupplies(old ? supplies.map(s => (s.id === old.id ? supply : s)) : [...supplies, supply]);
    if (stock) await persistCatalogItems(stock);
    closePurchaseDrawer();
    openEditor('purchases');
    if ($('#supplierPurchDrawer')?.classList.contains('is-open')) renderSupplierPurchDrawer();
    const stockText = moved.length ? ` Stock: ${moved.slice(0, 3).map(({ item, before }) => `${item.name} ${qtyText(before)} → ${qtyText(item.stock)} ${item.unit || ''}`.trim()).join(', ')}${moved.length > 3 ? ` and ${moved.length - 3} more` : ''}.` : ' Stock not changed.';
    showToast(`Supply from ${supplier.name} saved (challan ${supply.challanNo}, ${rs(supply.total)}).${stockText} It waits for the final bill.`, { type: 'success', duration: 8000 });
  } catch (error) {
    console.error('Could not save the supply.', error);
    pbError(error.message || 'Could not save the supply.');
  } finally { button.disabled = false; }
}
function deleteSupply(id) {
  const s = supplies.find(x => x.id === id);
  if (!s) return;
  if (supplyIsBilled(s)) { showToast(`Supply ${s.challanNo} is in bill ${supplyBill(s).billNo}. Delete that bill first.`, { type: 'error', duration: 7000 }); return; }
  confirmDestructiveAction({
    title: 'Delete this supply?', message: `Challan ${s.challanNo} from ${s.supplierName} (${rs(s.total)}) will be deleted. The quantities on it are taken off stock again.${(s.payments || []).length ? ` Its advance payments (${rs(sumPaid(s.payments))}) are deleted too.` : ''}`, confirmLabel: 'Delete Supply',
    action: async () => {
      const stock = stockAfterPurchase(s.lines, [], false, s.date);
      const negative = stock ? stock.find((item, i) => item.stock !== null && item.stock !== undefined && item.stock < 0 && item.stock < (catalogItems[i]?.stock ?? 0)) : null;
      if (negative) { showToast(`Supply ${s.challanNo} was not deleted: ${negative.name} would go to ${qtyText(negative.stock)} in stock (some were sold). Correct the stock on the Item Details page first.`, { type: 'error', duration: 9000 }); return; }
      await persistSupplies(supplies.filter(x => x.id !== id));
      if (stock) await persistCatalogItems(stock);
      openEditor('purchases');
      if ($('#supplierPurchDrawer')?.classList.contains('is-open')) renderSupplierPurchDrawer();
      showToast(`Supply ${s.challanNo} was deleted. Its quantities were taken off stock.`, { type: 'info', duration: 7000 });
    }
  });
}

/* ---------- the supplier drawer (click a supplier's name on Purchase Bills) ----------
   One section per supply, newest first. Unbilled supplies are ticked; "Make final bill" turns them into the month's bill. */
let spdId = '';
let spdTrigger = null;
const spdSelected = new Set();
const spdSeen = new Set();   // supplies already shown: a new one is ticked, one the user unticked stays unticked

function renderSupplierPurchDrawer() {
  const supplier = supplierById(spdId);
  if (!supplier) return;
  const list = suppliesOfSupplier(supplier.id).sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.created).localeCompare(String(a.created)));
  const unbilled = list.filter(s => !supplyIsBilled(s));
  unbilled.forEach(s => { if (!spdSeen.has(s.id)) { spdSeen.add(s.id); spdSelected.add(s.id); } });
  [...spdSelected].forEach(id => { if (!unbilled.some(s => s.id === id)) spdSelected.delete(id); });
  const chosen = unbilled.filter(s => spdSelected.has(s.id));
  const chosenValue = money2(chosen.reduce((a, s) => a + s.total, 0));
  const bills = billsOfSupplier(supplier.id).sort((a, b) => String(b.billDate).localeCompare(String(a.billDate)));
  const advance = money2(unbilled.reduce((a, s) => a + sumPaid(s.payments), 0));
  const unbilledValue = money2(unbilled.reduce((a, s) => a + s.total, 0));
  const card = (label, value, sub = '') => `<div class="item-detail-cell"><span>${label}</span><strong>${value}</strong>${sub ? `<small class="text-muted">${sub}</small>` : ''}</div>`;
  const number = s => list.length - list.indexOf(s);
  const lineRows = lines => lines.map(l => `<div class="bl-row"><span class="bl-name">${esc(l.name)}</span><span class="bl-qty">${qtyText(+l.qty)} ${esc(l.unit || 'Nos')}</span><span class="bl-rate"><span class="bl-x">× </span>${rs(+l.rate)}</span><span class="bl-gst"><span class="bl-x">GST </span>${+l.gst || 0}%</span><span class="bl-amt">${rs(money2((+l.qty || 0) * (+l.rate || 0)))}</span></div>`).join('');
  const sections = list.map((s, n) => {
    const billed = supplyBill(s), adv = sumPaid(s.payments), ps = supplyPayState(s);
    return `<details class="supply ${billed ? 'is-billed' : ''}" ${s === unbilled[0] ? 'open' : ''}>
      <summary>
        ${billed ? '<span class="supply-tick is-done" title="Already billed">✓</span>' : `<input type="checkbox" class="form-check-input supply-tick" data-spd-pick="${esc(s.id)}" ${spdSelected.has(s.id) ? 'checked' : ''} aria-label="Include challan ${esc(s.challanNo)} in the final bill" title="Include in the final bill">`}
        <span class="supply-no">Supply ${number(s)}</span><b>Challan ${esc(s.challanNo)}</b><span class="text-muted">${esc(dt(s.date))}</span><span class="supply-count">${s.lines.length} item${s.lines.length === 1 ? '' : 's'}</span>
        <b class="supply-total">${rs(s.total)}</b>
        ${billed ? `<span class="badge pay-badge-sm is-paid">Billed in ${esc(billed.billNo)}</span>` : '<span class="badge pay-badge-sm is-notbilled">Not billed</span>'}
        ${!billed && adv ? `<span class="badge pay-badge-sm is-part">${rs(adv)} advance</span>` : ''}
      </summary>
      <div class="bill-lines supply-body">
        <div class="bl-row bl-head"><span>Item</span><span>Qty</span><span>Rate (before GST)</span><span>GST</span><span>Amount</span></div>
        ${lineRows(s.lines)}
        <div class="bl-total">Taxable ${rs(s.taxable)} + GST ${rs(s.cgst + s.sgst + s.igst)} = <b>${rs(s.total)}</b>${adv ? ` · Paid in advance ${rs(adv)}` : ''}</div>
        ${s.note ? `<div class="bill-lines-note">Note: ${esc(s.note)}</div>` : ''}
        <div class="supply-actions">
          ${billed ? `<button type="button" class="btn btn-sm btn-outline-primary" data-spd-open-bill="${esc(billed.id)}">Open bill ${esc(billed.billNo)}</button>`
            : `<button type="button" class="btn btn-sm btn-outline-primary" data-spd-edit-supply="${esc(s.id)}">Edit supply</button>${ps.due > 0 ? `<button type="button" class="btn btn-sm btn-outline-success" data-spd-pay-supply="${esc(s.id)}">+ Pay in advance</button>` : ''}<button type="button" class="btn btn-sm btn-outline-danger" data-spd-delete-supply="${esc(s.id)}">Delete</button>`}
        </div>
      </div>
    </details>`;
  }).join('');
  const billRows = bills.map(b => { const ps = billPayState(b); return `<div class="spd-bill">
      <div><b>${esc(b.billNo)}</b> <span class="text-muted">· ${esc(dt(b.billDate))}${b.fromSupplies?.length ? ` · for ${b.fromSupplies.length} suppl${b.fromSupplies.length === 1 ? 'y' : 'ies'}` : ' · one delivery'}</span></div>
      <div class="spd-bill-right"><b>${rs(b.total)}</b>${billReturned(b) ? `<span class="badge pay-badge-sm is-notpaid">− ${rs(billReturned(b))} returned</span>` : ''}${ps.state === 'paid' ? `<span class="badge pay-badge-sm is-paid">${ps.excess > 0 ? `Supplier owes you ${rs(ps.excess)}` : 'Paid'}</span>` : `<span class="badge pay-badge-sm ${ps.state === 'part' ? 'is-part' : 'is-notpaid'}">${rs(ps.due)} due</span>`}
        <button type="button" class="btn btn-sm btn-outline-primary" data-spd-open-bill="${esc(b.id)}">Open</button><button type="button" class="btn btn-sm btn-outline-secondary" data-dn-open="${esc(b.id)}" title="Goods sent back to the supplier (debit note)">Return</button>${ps.due > 0 ? `<button type="button" class="btn btn-sm btn-outline-success" data-spd-pay-bill="${esc(b.id)}">+ Pay</button>` : ps.excess > 0 ? `<button type="button" class="btn btn-sm btn-outline-success" data-spd-pay-bill="${esc(b.id)}" title="The supplier gave the money back">Record refund</button>` : ''}</div>
    </div>`; }).join('');

  $('#spdTitle').textContent = supplier.name;
  $('#spdIntro').textContent = [supplier.gstin ? `GSTIN ${supplier.gstin}` : 'No GSTIN', supplier.state ? stName(supplier.state) : '', supplier.phone].filter(Boolean).join(' · ');
  $('#spdBody').innerHTML = `
    <div class="item-detail-grid">
      ${card('Not billed yet', unbilled.length ? `${unbilled.length} suppl${unbilled.length === 1 ? 'y' : 'ies'}` : 'None', unbilled.length ? rs(unbilledValue) : 'Every supply is billed')}
      ${card('Paid in advance', advance ? rs(advance) : '—', advance ? 'On supplies not billed yet' : '')}
      ${(o => (o < 0 ? card('Supplier owes you', `<span class="text-success">${rs(-o)}</span>`, 'For goods returned') : card('You owe', o > 0 ? `<span class="text-danger">${rs(o)}</span>` : '<span class="text-success">Nil</span>', 'Bills and supplies')))(owedToSupplier(supplier.id))}
      ${card('Last supply', list.length ? esc(dt(list[0].date)) : '—', list.length ? `${list.length} suppl${list.length === 1 ? 'y' : 'ies'} in all` : '')}
    </div>
    <div class="spd-share"><span class="spd-share-label">Send to the supplier (PDF)</span>
      <button type="button" class="btn btn-sm btn-outline-primary" data-spd-challan-summary ${chosen.length ? '' : 'disabled'} title="${chosen.length ? 'The ticked challans with their items, to check before the supplier makes the bill' : 'Tick the challans to put in the summary'}">Challan summary${chosen.length ? ` (${chosen.length})` : ''}</button>
      <button type="button" class="btn btn-sm btn-outline-primary" data-spd-statement title="Every bill, challan and payment with the balance you owe">Statement of account</button>
    </div>
    ${bills.length ? `<h3 class="item-detail-heading">Final bills</h3><div class="spd-bills">${billRows}</div>` : ''}
    <div class="spd-head ${bills.length ? 'spd-head-gap' : ''}"><h3 class="item-detail-heading">Supplies (challans)</h3><button type="button" class="btn btn-sm btn-outline-primary" data-spd-new-supply title="Goods came with a challan. Stock is added now; the bill comes later.">+ Challan (bill later)</button></div>
    ${sections || '<p class="text-muted small">No supplies from this supplier yet. Add one with “+ New supply” when goods arrive with a challan.</p>'}`;
  const make = $('#spdMakeBill');
  make.disabled = !chosen.length;
  make.textContent = chosen.length ? `Make final bill from ${chosen.length} suppl${chosen.length === 1 ? 'y' : 'ies'} · ${rs(chosenValue)}` : unbilled.length ? 'Tick the supplies for the final bill' : 'All supplies are billed';
}
function openSupplierPurchDrawer(id) {
  if (!supplierById(id)) return;
  spdId = id;
  spdSelected.clear(); spdSeen.clear();   // all unbilled supplies are ticked, by default
  spdTrigger = document.activeElement;
  renderSupplierPurchDrawer();
  $('#spdBody').scrollTop = 0;
  const drawer = $('#supplierPurchDrawer');
  drawer.inert = false; drawer.setAttribute('aria-hidden', 'false'); drawer.classList.add('is-open');
  const backdrop = $('#supplierPurchBackdrop'); backdrop.hidden = false; requestAnimationFrame(() => backdrop.classList.add('is-open'));
}
function closeSupplierPurchDrawer(keepFocus = true) {
  const drawer = $('#supplierPurchDrawer');
  if (!drawer?.classList.contains('is-open')) return;
  drawer.classList.remove('is-open'); drawer.inert = true; drawer.setAttribute('aria-hidden', 'true');
  const backdrop = $('#supplierPurchBackdrop'); backdrop.classList.remove('is-open'); backdrop.hidden = true;
  if (keepFocus && spdTrigger?.isConnected) spdTrigger.focus();
  spdTrigger = null;
}
document.addEventListener('click', e => {
  const t = e.target;
  const open = t.closest?.('[data-spd-open]'); if (open) { openSupplierPurchDrawer(open.dataset.spdOpen); return; }
  if (!t.closest?.('#supplierPurchDrawer, #supplierPurchBackdrop')) return;
  if (t.closest('[data-spd-close]')) { closeSupplierPurchDrawer(); return; }
  if (t.closest('[data-spd-pick]')) return;   // the tick box (handled on change)
  if (t.closest('[data-spd-statement]')) { const id = spdId; openDocDrawer(() => supplierStatementDoc(id)); return; }
  if (t.closest('[data-spd-challan-summary]')) {
    const id = spdId, ids = suppliesOfSupplier(id).filter(s => !supplyIsBilled(s) && spdSelected.has(s.id)).map(s => s.id);
    if (ids.length) openDocDrawer(() => challanSummaryDoc(id, ids));
    return;
  }
  // the drawers below open on top of this one; it stays open behind them
  if (t.closest('[data-spd-new-supply]')) { openPurchaseDrawer('', { kind: 'supply', supplierId: spdId }); return; }
  const es = t.closest('[data-spd-edit-supply]'); if (es) { openPurchaseDrawer(es.dataset.spdEditSupply, { kind: 'supply' }); return; }
  const ds = t.closest('[data-spd-delete-supply]'); if (ds) { deleteSupply(ds.dataset.spdDeleteSupply); return; }
  const ps = t.closest('[data-spd-pay-supply]'); if (ps) { openBillPayDrawer(ps.dataset.spdPaySupply); return; }
  const pb = t.closest('[data-spd-pay-bill]'); if (pb) { openBillPayDrawer(pb.dataset.spdPayBill); return; }
  const ob = t.closest('[data-spd-open-bill]'); if (ob) { openPurchaseDrawer(ob.dataset.spdOpenBill); return; }
  if (t.closest('#spdMakeBill')) {
    const ids = suppliesOfSupplier(spdId).filter(s => !supplyIsBilled(s) && spdSelected.has(s.id)).sort((a, b) => String(a.date).localeCompare(String(b.date))).map(s => s.id);
    if (ids.length) openPurchaseDrawer('', { kind: 'bill', supplierId: spdId, fromSupplies: ids });
  }
});
document.addEventListener('change', e => {
  const pick = e.target.closest?.('[data-spd-pick]');
  if (!pick) return;
  if (pick.checked) spdSelected.add(pick.dataset.spdPick); else spdSelected.delete(pick.dataset.spdPick);
  const open = [...document.querySelectorAll('#spdBody details.supply')].map(d => d.open);
  renderSupplierPurchDrawer();
  document.querySelectorAll('#spdBody details.supply').forEach((d, i) => { d.open = open[i]; });
});
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape' || !$('#supplierPurchDrawer')?.classList.contains('is-open')) return;
  if ($('#purchaseDrawer')?.classList.contains('is-open') || $('#billPayDrawer')?.classList.contains('is-open') || $('#statementDrawer')?.classList.contains('is-open') || $('#debitNoteDrawer')?.classList.contains('is-open') || document.querySelector('.modal.show')) return;   // those close first
  e.stopPropagation(); closeSupplierPurchDrawer();
}, true);

/* ---------- a new item from a bill line ----------
   The same "Add an item" drawer as Item Details (same fields and checks), opened on top of the bill and filled in from
   the line. Saving adds the item to Item Details and links the line to it; the bill's quantity goes into stock when the
   bill itself is saved. */
let pbNewItemLine = -1;
let pbEditItemName = '';   // set when the drawer edits an item that is already in Item Details

function openNewItemFromLine(index, existing = null) {
  const line = pbDraft?.lines[index];
  if (!line) return;
  pbEditItemName = existing ? existing.name : '';
  if (!itemCsvHandle) { pbError('Connect your data folder first (items.csv).'); return; }
  document.getElementById('pbItemHost')?.remove();
  const host = document.createElement('div');
  host.id = 'pbItemHost';
  const page = document.createElement('div');
  page.innerHTML = itemDirectoryHTML();   // borrow the drawer from the Item Details page
  host.append(page.querySelector('#itemAddDrawerBackdrop'), page.querySelector('#itemAddDrawer'));
  document.body.append(host);
  const form = host.querySelector('#itemAddForm');
  const set = (name, value) => {
    const el = form.elements[name];
    if (!el || value === undefined || value === null) return;
    // a select without this value (e.g. the old 12% or 28% GST rate): add it, so it is kept and not changed to 18%
    if (el.tagName === 'SELECT' && ![...el.options].some(o => o.value === String(value))) el.add(new Option(name === 'gst' ? gstLabel(value) : String(value), String(value)));
    el.value = String(value);
  };
  if (existing) {   // edit: the item's own details
    set('name', existing.name); set('hsn', existing.hsn || ''); set('cost', existing.cost > 0 ? existing.cost : '');
    set('rate', existing.rate); set('wholesaleRate', existing.wholesaleRate > 0 ? existing.wholesaleRate : '');
    set('unit', existing.unit || 'Nos'); set('gst', +existing.gst || 0);
    set('stock', existing.stock === null || existing.stock === undefined ? '' : existing.stock);
  } else {
    set('name', String(line.name).trim());
    set('hsn', line.hsn || '');
    set('cost', line.rate || '');
    set('stock', +line.qty > 0 ? String(+line.qty) : '0');   // the bill line's quantity (see saveNewItemFromLine)
    set('unit', line.unit || 'Nos');
    set('gst', +line.gst || 0);
  }
  form.elements.hsn?.dispatchEvent(new Event('input', { bubbles: true }));   // the HSN hint
  host.querySelector('#itemAddDrawerTitle').textContent = existing ? `Edit ${existing.name}` : 'Add a new item';
  host.querySelector('#itemAddDrawerTitle').nextElementSibling.textContent = existing
    ? 'Changes are saved to Item Details and used on every bill and invoice.'
    : `From bill ${pbDraft.billNo || '(new)'}. Saved to Item Details, ready to pick on any invoice.`;
  // New item: this box IS the bill line's quantity (changing it changes the bill; the bill adds it to stock once).
  // Existing item: its stock today, shown only (bills and invoices move it; Item Details → Edit corrects it).
  const stockField = form.querySelector('[data-field="stock"]');
  if (stockField && existing) {
    stockField.firstChild.textContent = 'In stock now';
    const box = stockField.querySelector('input');
    box.readOnly = true; box.tabIndex = -1; box.classList.add('pb-stock-readonly');
    if (box.value === '') box.placeholder = 'Stock is not tracked';
    stockField.insertAdjacentHTML('beforeend', '<small class="form-text">Bills and invoices change it. To correct it, use Edit on the Item Details page.</small>');
    const nameBox = form.elements.name;
    nameBox.readOnly = true; nameBox.tabIndex = -1; nameBox.classList.add('pb-stock-readonly');
    nameBox.closest('label').insertAdjacentHTML('beforeend', '<small class="form-text">Rename it on the Item Details page.</small>');
  } else if (stockField) {
    stockField.firstChild.textContent = 'Quantity bought (stock)';
    const box = stockField.querySelector('input');
    box.dataset.pbStockFromBill = String(index);
    box.min = '0';
    box.placeholder = 'Quantity on this bill';
    box.classList.add('pb-stock-from-bill');
    stockField.insertAdjacentHTML('beforeend', '<small class="form-text">The same as the quantity on the bill line: change it here or on the bill. It goes into stock once, when you save the bill.</small>');
  }
  form.querySelector('.customer-drawer-body').insertAdjacentHTML('beforeend', '<div class="customer-drawer-error" id="pbItemError" role="alert" hidden></div>');
  host.querySelector('#itemAddForm [type="submit"]')?.replaceChildren(existing ? 'Save item' : 'Add item to the bill');
  pbNewItemLine = index;
  openAddDrawer('itemAddDrawer');
  setTimeout(() => (existing ? form.elements.hsn : form.elements.rate)?.focus(), 280);   // new: the retail price is the one thing left to fill in
}

async function saveNewItemFromLine(form) {
  const err = (message, field) => { const box = $('#pbItemError'); box.textContent = message; box.hidden = false; if (field) { field.classList.add('is-invalid'); field.focus(); } };
  form.querySelectorAll('.is-invalid').forEach(el => el.classList.remove('is-invalid'));
  const data = new FormData(form);
  const rate = Number(data.get('rate'));
  if (pbEditItemName) {
    const index = catalogItems.findIndex(i => i.name === pbEditItemName);
    const previous = catalogItems[index];
    if (!previous) return err('This item is no longer in Item Details.');
    const history = [...(previous.history || [])];
    if (Number.isFinite(rate) && rate !== previous.rate) { if (!history.length) history.push({ date: '', rate: previous.rate }); history.push({ date: todayISO(), rate }); }
    const item = normalizeItem({ ...previous, hsn: data.get('hsn'), rate, cost: data.get('cost') || 0, wholesaleRate: data.get('wholesaleRate'), unit: data.get('unit'), gst: data.get('gst'), history, stock: previous.stock, name: previous.name });
    if (String(data.get('rate') || '').trim() === '') return err('Enter the retail price: the price you sell it at.', form.elements.rate);
    const problem = itemValidationError(item, String(data.get('rate') || ''));
    if (problem) return err(problem, /HSN/.test(problem) ? form.elements.hsn : null);
    try {
      await persistCatalogItems(catalogItems.map((it, i) => (i === index ? item : it)), true);
      const line = pbDraft?.lines[pbNewItemLine];
      if (line) Object.assign(line, { hsn: item.hsn, unit: item.unit, gst: +item.gst || 0 });
      closeAddDrawer();
      document.getElementById('pbItemHost')?.remove();
      pbNewItemLine = -1; pbEditItemName = '';
      if (pbDraft) renderPurchaseDrawer();
      showToast(`${item.name} was updated in Item Details.`, { type: 'success' });
    } catch (error) { err(error.message || 'Could not save the item.'); }
    return;
  }
  const item = normalizeItem({
    name: data.get('name'), hsn: data.get('hsn'), rate, cost: data.get('cost') || 0, stock: 0,   // starts at 0; saving the bill adds the line's quantity
    wholesaleRate: data.get('wholesaleRate'), unit: data.get('unit'), gst: data.get('gst'), history: [{ date: todayISO(), rate }]
  });
  if (String(data.get('rate') || '').trim() === '') return err('Enter the retail price: the price you sell it at.', form.elements.rate);
  const problem = itemValidationError(item, String(data.get('rate') || ''));
  if (problem) return err(problem, /HSN/.test(problem) ? form.elements.hsn : form.elements.name);
  if (new Set(itemOptions().map(itemDuplicateKey)).has(itemDuplicateKey(item))) return err('This item is already in the item list. Pick it from the list on the bill line instead.', form.elements.name);
  const similar = duplicateWarningFor(item);
  if (similar) return err(similar, form.elements.name);
  try {
    await persistCatalogItems([item, ...catalogItems], true);
    duplicateAcknowledged = '';
    const line = pbDraft?.lines[pbNewItemLine];
    if (line) Object.assign(line, { name: item.name, hsn: item.hsn, unit: item.unit, gst: +item.gst || 0, rate: line.rate || (item.cost > 0 ? String(item.cost) : ''), linked: true });
    closeAddDrawer();
    document.getElementById('pbItemHost')?.remove();
    pbNewItemLine = -1;
    if (pbDraft) renderPurchaseDrawer();
    showToast(`${item.name} was added to Item Details. Save the bill to put its ${+line?.qty > 0 ? `${qtyText(+line.qty)} ${item.unit}` : 'quantity'} into stock.`, { type: 'success' });
  } catch (error) { err(error.message || 'Could not save the item.'); }
}

document.addEventListener('click', e => {
  const btn = e.target.closest?.('[data-pb-new-item]');
  if (btn) { openNewItemFromLine(Number(btn.dataset.pbNewItem)); return; }
  const ed = e.target.closest?.('[data-pb-edit-item]');
  if (ed && pbDraft) { const line = pbDraft.lines[Number(ed.dataset.pbEditItem)]; const item = line && catalogItemNamed(line.name); if (item) openNewItemFromLine(Number(ed.dataset.pbEditItem), item); return; }
  if (e.target.closest?.('#pbItemHost [data-add-drawer-close]')) setTimeout(() => { if (!$('#pbItemHost .add-drawer.is-open')) { document.getElementById('pbItemHost')?.remove(); pbNewItemLine = -1; pbEditItemName = ''; } }, 300);
});
// The borrowed form saves here (not on the Item Details page), so the bill stays open.
document.addEventListener('submit', e => {
  if (e.target.id !== 'itemAddForm' || !e.target.closest('#pbItemHost')) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  saveNewItemFromLine(e.target);
}, true);

// Typing the quantity in the new-item drawer changes the bill line too (amount and totals follow).
document.addEventListener('input', e => {
  const box = e.target.closest?.('[data-pb-stock-from-bill]');
  if (!box || !pbDraft || pbEditItemName) return;
  const index = Number(box.dataset.pbStockFromBill);
  const clean = box.value.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1');
  if (clean !== box.value) box.value = clean;
  const line = pbDraft.lines[index];
  if (!line) return;
  line.qty = clean;
  const row = $(`[data-pb-row="${index}"]`);
  if (row) {
    row.querySelector('[data-pb-field="qty"]').value = clean;
    row.querySelector('[data-pb-amount]').textContent = rs(money2((+line.qty || 0) * (+line.rate || 0)));
  }
  $('#pbTotals').innerHTML = pbTotalsHTML();
});

document.addEventListener('focusin', e => {
  if (e.target.matches?.('#purchaseDrawer [name="pbBillNo"]') && pbDraft?.autoNo) setTimeout(() => e.target.select(), 0);
});

/* ---------- documents for a supplier (shown in the statement drawer: Download PDF / Share PDF) ---------- */
const sdCell = 'padding:6px 8px;border-bottom:1px solid #e2e8f0;font-size:11.5px;vertical-align:top';
const sdNum = `${sdCell};text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums`;
const sdHead = 'padding:7px 8px;background:#1e293b;color:#fff;font-size:11px;font-weight:700;text-align:left;text-transform:uppercase;letter-spacing:.03em';
const sdHeadR = `${sdHead};text-align:right`;
const sdSub = t => `<div style="font-size:10.5px;color:#64748b">${t}</div>`;
const sdBox = (label, value, color = '#0f172a', bg = '#f8fafc', border = '#e2e8f0') => `<td style="padding:0 4px"><div style="border:1px solid ${border};background:${bg};border-radius:6px;padding:8px 10px"><div style="font-size:10px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:.03em">${label}</div><div style="font-size:15px;font-weight:700;color:${color};white-space:nowrap">₹${stMoney(value)}</div></div></td>`;
const sdFile = (kind, supplier) => `${kind}-${String(supplier.name || 'supplier').replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '')}-${todayISO()}.pdf`;
// The page: your business on the left, the title on the right, then who it is for.
function sdPage(title, sub, supplier, body) {
  const s = S.seller || {};
  const sellerLines = [s.addr ? esc(s.addr).replace(/\n/g, '<br>') : '', sellerGstinShown(s) ? `GSTIN: ${esc(s.gstin)}` : '', [s.mobile ? `Phone: ${esc(s.mobile)}` : '', s.email ? esc(s.email) : ''].filter(Boolean).join(' · ')].filter(Boolean).join('<br>');
  const supLines = [supplier.address ? esc(supplier.address).replace(/\n/g, '<br>') : '', supplier.gstin ? `GSTIN: ${esc(supplier.gstin)}` : '', supplier.phone ? `Phone: ${esc(supplier.phone)}` : ''].filter(Boolean).join('<br>');
  return `<div class="statement-doc" style="font-family:Inter,Arial,Helvetica,sans-serif;color:#0f172a;background:#fff;width:100%;box-sizing:border-box;padding:4px 6px">
    <table style="width:100%;border-collapse:collapse"><tr>
      <td style="vertical-align:top">${s.logo ? `<img src="${esc(s.logo)}" alt="" style="max-height:48px;max-width:140px;margin-bottom:6px;display:block">` : ''}<div style="font-size:17px;font-weight:800">${esc(s.name || 'Your business')}</div><div style="font-size:11px;color:#475569;line-height:1.5">${sellerLines}</div></td>
      <td style="vertical-align:top;text-align:right;padding-right:4px;width:45%"><div style="font-size:18px;font-weight:800;color:#1e293b;white-space:nowrap">${title}</div><div style="font-size:11.5px;color:#475569;margin-top:2px">${esc(sub)}</div><div style="font-size:11px;color:#64748b">Created on ${esc(dt(todayISO()))}</div></td>
    </tr></table>
    <div style="margin:12px 0;padding:9px 12px;border:1px solid #e2e8f0;border-radius:6px"><div style="font-size:10px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:.03em">To (supplier)</div><div style="font-size:14px;font-weight:700">${esc(supplier.name)}</div><div style="font-size:11px;color:#475569;line-height:1.5">${supLines}</div></div>
    ${body}
    <div style="margin-top:4px;font-size:10px;color:#94a3b8">This is a computer-generated document.</div>
  </div>`;
}

// 1. Challan summary: the ticked challans, each with its items, then the items added up and the total.
function challanSummaryDoc(supplierId, ids) {
  const supplier = supplierById(supplierId);
  const list = ids.map(id => supplies.find(s => s.id === id)).filter(s => s && !supplyIsBilled(s)).sort((a, b) => String(a.date).localeCompare(String(b.date)));
  if (!supplier || !list.length) return null;
  const sum = k => money2(list.reduce((a, s) => a + (+s[k] || 0), 0));
  const taxable = sum('taxable'), cgst = sum('cgst'), sgst = sum('sgst'), igst = sum('igst'), total = sum('total');
  const advance = money2(list.reduce((a, s) => a + sumPaid(s.payments), 0));
  const period = list.length === 1 ? dt(list[0].date) : `${dt(list[0].date)} to ${dt(list.at(-1).date)}`;
  const itemRows = lines => lines.map(l => `<tr><td style="${sdCell}">${esc(l.name)}${l.hsn ? sdSub(`HSN ${esc(l.hsn)}`) : ''}</td><td style="${sdNum}">${qtyText(+l.qty)} ${esc(l.unit || 'Nos')}</td><td style="${sdNum}">${stMoney(l.rate)}</td><td style="${sdNum}">${+l.gst || 0}%</td><td style="${sdNum}">${stMoney(money2((+l.qty || 0) * (+l.rate || 0)))}</td></tr>`).join('');
  const thead = first => `<thead><tr><th style="${sdHead}">${first}</th><th style="${sdHeadR};width:15%">Qty</th><th style="${sdHeadR};width:16%">Rate (₹)</th><th style="${sdHeadR};width:9%">GST</th><th style="${sdHeadR};width:17%">Amount (₹)</th></tr></thead>`;
  const challans = list.map(s => `<div style="margin:0 0 12px;break-inside:avoid;page-break-inside:avoid">
      <div style="display:flex;justify-content:space-between;align-items:baseline;padding:6px 2px;border-bottom:2px solid #1e293b"><b style="font-size:12.5px">Challan ${esc(s.challanNo)}</b><span style="font-size:11.5px;color:#475569">${esc(dt(s.date))} · ${s.lines.length} item${s.lines.length === 1 ? '' : 's'}</span></div>
      <table style="width:100%;border-collapse:collapse">${thead('Item')}<tbody>${itemRows(s.lines)}</tbody>
        <tfoot><tr><td colspan="4" style="${sdNum};background:#f8fafc">Taxable ₹${stMoney(s.taxable)} + GST ₹${stMoney(s.cgst + s.sgst + s.igst)}${sumPaid(s.payments) ? ` · advance paid ₹${stMoney(sumPaid(s.payments))}` : ''}</td><td style="${sdNum};background:#f8fafc;font-weight:700">${stMoney(s.total)}</td></tr></tfoot></table>
    </div>`).join('');
  // the same item at the same rate and GST, added up: what the bill should show
  const merged = new Map();
  list.forEach(s => s.lines.forEach(l => {
    const key = `${supplierKey(l.name)}|${money2(l.rate)}|${+l.gst || 0}|${l.unit || 'Nos'}`;
    const m = merged.get(key) || { ...l, qty: 0 };
    m.qty = money2(m.qty + (+l.qty || 0)); merged.set(key, m);
  }));
  const taxRows = igst ? `<tr><td style="${sdCell}">IGST</td><td style="${sdNum}">${stMoney(igst)}</td></tr>` : `<tr><td style="${sdCell}">CGST</td><td style="${sdNum}">${stMoney(cgst)}</td></tr><tr><td style="${sdCell}">SGST</td><td style="${sdNum}">${stMoney(sgst)}</td></tr>`;
  const body = `
    <div style="font-size:12px;color:#334155;margin:0 0 12px">We received these ${list.length} deliver${list.length === 1 ? 'y' : 'ies'} from you. Please check them and make the bill for these challans.</div>
    ${challans}
    <div style="margin:16px 0 6px;font-size:12.5px;font-weight:700">All challans together</div>
    <table style="width:100%;border-collapse:collapse;break-inside:avoid;page-break-inside:avoid">${thead('Item')}<tbody>${itemRows([...merged.values()])}</tbody></table>
    <table style="width:55%;margin:10px 0 0 auto;border-collapse:collapse;break-inside:avoid;page-break-inside:avoid">
      <tr><td style="${sdCell}">Taxable value</td><td style="${sdNum}">${stMoney(taxable)}</td></tr>${taxRows}
      <tr><td style="${sdCell};font-weight:800;background:#f1f5f9">Total of ${list.length} challan${list.length === 1 ? '' : 's'}</td><td style="${sdNum};font-weight:800;background:#f1f5f9">₹${stMoney(total)}</td></tr>
      ${advance ? `<tr><td style="${sdCell};color:#15803d">Paid in advance</td><td style="${sdNum};color:#15803d">− ${stMoney(advance)}</td></tr><tr><td style="${sdCell};font-weight:700">Still to pay</td><td style="${sdNum};font-weight:700">₹${stMoney(money2(total - advance))}</td></tr>` : ''}
    </table>`;
  return {
    title: `Challan summary: ${supplier.name}`,
    intro: `${list.length} challan${list.length === 1 ? '' : 's'} · ${period} · ${rs(total)}. Send it to the supplier to check before they make the bill.`,
    period: false,
    html: sdPage('CHALLAN SUMMARY', period, supplier, body),
    fileName: sdFile('Challan-summary', supplier),
    shareText: [`*Challan summary: ${S.seller?.name || ''}*`.replace(': *', '*'), period,
      ...list.map(s => `Challan ${s.challanNo} (${dt(s.date)}): Rs. ${stMoney(s.total)}`),
      `*Total: Rs. ${stMoney(total)}*`, advance ? `Paid in advance: Rs. ${stMoney(advance)}` : '', '', 'Please check and send the bill for these challans.'].filter((l, i, a) => l || (i && a[i - 1] !== '')).join('\n'),
    phone: supplier.phone
  };
}

// 2. Statement of account: bills, challans not billed yet and payments, with the balance you owe.
function supplierLedgerEntries(supplierId) {
  const entries = [];
  billsOfSupplier(supplierId).forEach(b => {
    const covered = billSupplies(b);
    entries.push({ kind: 'bill', date: b.billDate, no: b.billNo, billed: money2(b.total), paid: 0, sub: covered.length ? `For challan${covered.length === 1 ? '' : 's'} ${covered.map(s => s.challanNo).join(', ')}` : b.dueDate ? `Due date ${dt(b.dueDate)}` : '' });
    (b.payments || []).forEach(x => entries.push({ kind: 'payment', date: x.date, no: b.billNo, billed: 0, paid: money2(x.amount), mode: x.mode, reference: x.reference, sub: x.debitNote ? `Adjusted from debit note ${x.reference} on bill ${b.billNo}` : `Against bill ${b.billNo}` }));
    (b.returns || []).forEach(r => {
      entries.push({ kind: 'return', date: r.date, no: r.no, billed: 0, paid: money2(r.total), sub: `Goods returned against bill ${b.billNo}${r.reason ? ` · ${r.reason}` : ''}` });
      if (r.refund?.amount) entries.push({ kind: 'refund', date: r.refund.date, no: r.no, billed: money2(r.refund.amount), paid: 0, mode: r.refund.mode, reference: r.refund.reference, sub: `For debit note ${r.no}` });
      laterRefunds(r).forEach(x => entries.push({ kind: 'refund', date: x.date, no: r.no, billed: money2(x.amount), paid: 0, mode: x.mode, reference: x.reference, sub: `For debit note ${r.no}` }));
      if (r.adjust?.amount) entries.push({ kind: 'refund', date: r.date, no: r.no, billed: money2(r.adjust.amount), paid: 0, sub: `Debit note ${r.no}: moved to bill ${purchases.find(x => x.id === r.adjust.billId)?.billNo || ''}`, adjusted: true });
    });
  });
  suppliesOfSupplier(supplierId).forEach(s => {
    const bill = supplyBill(s);
    if (!bill) entries.push({ kind: 'challan', date: s.date, no: s.challanNo, billed: money2(s.total), paid: 0, sub: 'Not billed yet' });
    (s.payments || []).forEach(x => entries.push({ kind: 'payment', date: x.date, no: s.challanNo, billed: 0, paid: money2(x.amount), mode: x.mode, reference: x.reference, sub: `Advance on challan ${s.challanNo}${bill ? ` (now in bill ${bill.billNo})` : ''}` }));
  });
  const order = { bill: 0, challan: 1, payment: 2, return: 3, refund: 4 };
  return entries.sort((a, b) => String(a.date).localeCompare(String(b.date)) || order[a.kind] - order[b.kind]);
}
function supplierStatementDoc(supplierId) {
  const supplier = supplierById(supplierId);
  if (!supplier) return null;
  const [from, to] = statementBounds();
  const all = supplierLedgerEntries(supplierId);
  const before = all.filter(e => from && e.date < from);
  const inPeriod = all.filter(e => (!from || e.date >= from) && (!to || e.date <= to));
  const opening = money2(before.reduce((a, e) => a + e.billed - e.paid, 0));
  let balance = opening;
  const rows = inPeriod.map(e => ({ ...e, balance: (balance = money2(balance + e.billed - e.paid)) }));
  const billed = money2(inPeriod.reduce((a, e) => a + e.billed, 0)), paid = money2(inPeriod.reduce((a, e) => a + e.paid, 0));
  const today = todayISO(), shownTo = !to || to > today ? today : to;
  const period = from ? `${dt(from)} to ${dt(shownTo)}` : all[0] ? `${dt(all[0].date)} to ${dt(shownTo)}` : `Up to ${dt(shownTo)}`;
  const owedNow = money2(all.reduce((a, e) => a + e.billed - e.paid, 0));
  const particulars = e => {
    if (e.kind === 'bill') return `<b>Bill ${esc(e.no)}</b>${e.sub ? sdSub(esc(e.sub)) : ''}`;
    if (e.kind === 'return') return `<b>Debit note ${esc(e.no)}</b>${sdSub(esc(e.sub))}`;
    if (e.kind === 'refund') return `${e.adjusted ? 'Credit moved to another bill' : `Refund received from the supplier${[e.mode ? payModeLabel(e.mode) : '', e.reference ? `Ref. ${esc(e.reference)}` : ''].filter(Boolean).map(x => ` · ${x}`).join('')}`}${sdSub(esc(e.sub))}`;
    if (e.kind === 'challan') return `<b>Challan ${esc(e.no)}</b> <span style="display:inline-block;padding:0 6px;border-radius:9px;background:#fef3c7;color:#92400e;font-size:10px;font-weight:700">Not billed yet</span>`;
    const how = [e.mode ? payModeLabel(e.mode) : '', e.reference ? `Ref. ${esc(e.reference)}` : ''].filter(Boolean).join(' · ');
    return `Payment made${how ? ` · ${how}` : ''}${sdSub(esc(e.sub))}`;
  };
  const body = `
    <table style="width:100%;margin:0 0 12px;border-collapse:collapse;table-layout:fixed"><tr>
      ${sdBox('Opening balance', opening)}${sdBox('Billed', billed)}${sdBox('Paid', paid, '#15803d')}${sdBox('Balance you owe', balance, balance > 0 ? '#b91c1c' : '#15803d', balance > 0 ? '#fef2f2' : '#f0fdf4', balance > 0 ? '#fca5a5' : '#bbf7d0')}
    </tr></table>
    <table style="width:100%;border-collapse:collapse">
      <thead><tr><th style="${sdHead};width:13%">Date</th><th style="${sdHead}">Particulars</th><th style="${sdHeadR};width:15%">Billed (₹)</th><th style="${sdHeadR};width:15%">Paid / returned (₹)</th><th style="${sdHeadR};width:16%">Balance (₹)</th></tr></thead>
      <tbody>
        ${from ? `<tr><td style="${sdCell}">${esc(dt(from))}</td><td style="${sdCell}"><b>Opening balance</b></td><td style="${sdNum}"></td><td style="${sdNum}"></td><td style="${sdNum};font-weight:700">${stMoney(opening)}</td></tr>` : ''}
        ${rows.map(e => `<tr><td style="${sdCell};white-space:nowrap">${esc(dt(e.date))}</td><td style="${sdCell}">${particulars(e)}</td><td style="${sdNum}">${e.billed ? stMoney(e.billed) : ''}</td><td style="${sdNum};color:#15803d">${e.paid ? stMoney(e.paid) : ''}</td><td style="${sdNum};font-weight:600">${stMoney(e.balance)}</td></tr>`).join('')}
        ${rows.length ? '' : `<tr><td colspan="5" style="${sdCell};text-align:center;color:#64748b;padding:16px">No bills, challans or payments in this period.</td></tr>`}
      </tbody>
      <tfoot><tr><td style="${sdCell};background:#f1f5f9"></td><td style="${sdCell};background:#f1f5f9;font-weight:700">Closing balance</td><td style="${sdNum};background:#f1f5f9;font-weight:700">${stMoney(billed)}</td><td style="${sdNum};background:#f1f5f9;font-weight:700;color:#15803d">${stMoney(paid)}</td><td style="${sdNum};background:#f1f5f9;font-weight:800;color:${balance > 0 ? '#b91c1c' : '#15803d'}">${stMoney(balance)}</td></tr></tfoot>
    </table>
    <div style="margin-top:10px;font-size:10.5px;color:#64748b">Billed: your bills, and challans not billed yet. Paid / returned: payments made (including advances) and goods returned on debit notes. A positive balance is the amount still to be paid to ${esc(supplier.name)}.</div>`;
  return {
    title: `Statement: ${supplier.name}`,
    intro: owedNow > 0 ? `You owe ${rs(owedNow)} today.` : all.length ? 'Nothing owed today. Everything is paid.' : 'No bills or challans from this supplier yet.',
    period: true,
    html: sdPage('STATEMENT OF ACCOUNT', period, supplier, body),
    fileName: sdFile('Statement', supplier),
    shareText: [`*Statement of account: ${supplier.name}*`, period, `Billed: Rs. ${stMoney(billed)}`, `Paid: Rs. ${stMoney(paid)}`, `*Balance: Rs. ${stMoney(balance)}*`, '', S.seller?.name ? `From: ${S.seller.name}${S.seller.mobile ? ` (${S.seller.mobile})` : ''}` : ''].filter((l, i, a) => l || (i && a[i - 1] !== '')).join('\n'),
    phone: supplier.phone
  };
}

/* ---------- returns to a supplier: debit notes ----------
   A debit note is the buyer's document: goods sent back against a bill. It lowers the bill and the stock and the GST
   credit. If more was paid than the goods kept, the supplier gives money back, or it is moved to another bill, or it
   stays as the supplier's credit. Numbered DN/26-27/001 (one series for the business). */
let dnBillId = '';
let dnDraft = null;
let dnDeleteId = '';
let dnTrigger = null;
const DN_REASONS = ['Damaged', 'Wrong item', 'More than ordered', 'Quality not good', 'Expired', 'Other'];
const dnLineKey = l => `${supplierKey(l.name)}|${money2(l.rate)}|${+l.gst || 0}`;
function nextDebitNoteNumber(dateStr) {
  const fy = financialYearLabel(dateStr);
  let max = 0;
  purchases.forEach(b => (b.returns || []).forEach(r => { const x = parseFinancialYearNumber(r.no); if (x && x.fy === fy && x.prefix.toUpperCase() === 'DN') max = Math.max(max, x.seq); }));
  archivedInvoices.forEach(r => { const x = parseFinancialYearNumber(r.invoiceNo); if (x && x.fy === fy && x.prefix.toUpperCase() === 'DN') max = Math.max(max, x.seq); });   // debit notes to customers share the series
  return `DN/${fy}/${String(max + 1).padStart(3, '0')}`;
}
const dnBill = () => purchases.find(b => b.id === dnBillId);
// each bill line with what is already returned and what can still go back
function dnRows(bill) {
  const back = new Map();
  (bill.returns || []).forEach(r => r.lines.forEach(l => back.set(dnLineKey(l), (back.get(dnLineKey(l)) || 0) + (+l.qty || 0))));
  return bill.lines.map((l, i) => { const used = Math.min(+l.qty || 0, back.get(dnLineKey(l)) || 0); back.set(dnLineKey(l), (back.get(dnLineKey(l)) || 0) - used); return { i, l, returned: used, left: money2((+l.qty || 0) - used) }; });
}
function dnLines(bill) {
  return dnRows(bill).map(r => ({ r, qty: +(dnDraft.qty[r.i] || 0) })).filter(x => x.qty > 0).map(({ r, qty }) => ({ name: r.l.name, hsn: r.l.hsn || '', qty, unit: r.l.unit || 'Nos', rate: money2(r.l.rate), gst: +r.l.gst || 0 }));
}
const dnTotals = (bill, lines) => purchaseTotals(lines, !(money2(bill.igst) > 0));
function dnHTML() {
  const bill = dnBill();
  if (!bill) return;
  const rows = dnRows(bill), lines = dnLines(bill), totals = dnTotals(bill, lines);
  const ps = billPayState(bill);
  const extra = money2(Math.max(0, totals.total - ps.due));   // already paid for goods now going back
  const others = billsOfSupplier(bill.supplierId).filter(b => b.id !== bill.id && billPayState(b).due >= extra && extra > 0);
  if (dnDraft.settle === 'adjust' && !others.length) dnDraft.settle = 'refund';
  if (dnDraft.settle === 'adjust' && !others.some(b => b.id === dnDraft.adjustBillId)) dnDraft.adjustBillId = others[0]?.id || '';
  $('#dnTitle').textContent = 'Return goods (debit note)';
  $('#dnIntro').textContent = `Bill ${bill.billNo} · ${bill.supplierName} · ${dt(bill.billDate)}`;
  const saved = (bill.returns || []).slice().sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const savedHTML = saved.length ? `<div class="pay-history dn-saved"><div class="pay-history-title">Debit notes on this bill</div>${saved.map(r => `<div class="pay-row">
      <div class="pay-row-main"><b>${esc(r.no)} · − ${rs(r.total)}</b><span>${esc(dt(r.date))} · ${r.lines.map(l => `${esc(l.name)} ${qtyText(+l.qty)} ${esc(l.unit || '')}`).join(', ')}</span><span class="pay-row-note">${esc(r.reason || '')}${dnRefunded(r) ? ` · refund ${rs(dnRefunded(r))} received` : r.adjust?.amount ? ` · ${rs(r.adjust.amount)} moved to bill ${esc(purchases.find(b => b.id === r.adjust.billId)?.billNo || '')}` : ''}</span></div>
      <button type="button" class="btn btn-sm btn-outline-primary" data-dn-pdf="${esc(r.id)}">PDF</button>
      ${dnDeleteId === r.id ? `<div class="pay-row-confirm"><span>Delete?</span><button type="button" class="btn btn-sm btn-danger" data-dn-delete-yes="${esc(r.id)}">Yes</button><button type="button" class="btn btn-sm btn-outline-secondary" data-dn-delete-no>No</button></div>`
        : `<button type="button" class="pay-row-delete" data-dn-delete="${esc(r.id)}" title="Delete this debit note (the goods go back into stock)" aria-label="Delete this debit note">✕</button>`}
    </div>`).join('')}</div>` : '';
  const anyLeft = rows.some(r => r.left > 0);
  $('#dnBody').innerHTML = `${savedHTML}
    ${anyLeft ? `<h3 class="item-detail-heading">${saved.length ? 'Return more goods' : 'What are you sending back?'}</h3>
    <div class="profile-drawer-grid">
      <label class="customer-drawer-field">Debit note no.<input class="form-control" value="${esc(nextDebitNoteNumber(dnDraft.date))}" readonly tabindex="-1"></label>
      <label class="customer-drawer-field">Date<input class="form-control" type="date" name="dnDate" value="${esc(dnDraft.date)}" min="${esc(bill.billDate)}" max="${todayISO()}"></label>
      <label class="customer-drawer-field profile-drawer-wide">Reason<select class="form-select" name="dnReason">${DN_REASONS.map(r => `<option ${r === dnDraft.reason ? 'selected' : ''}>${r}</option>`).join('')}</select></label>
    </div>
    <div class="pb-lines-wrap"><table class="table table-sm dn-lines">
      <thead><tr><th>Item</th><th class="text-end">On bill</th><th class="text-end">Return qty</th><th class="text-end">Rate</th><th class="text-end">GST</th><th class="text-end">Amount</th></tr></thead>
      <tbody>${rows.map(r => `<tr>
        <td data-label="Item"><b>${esc(r.l.name)}</b>${r.returned ? `<div class="cn-sub">${qtyText(r.returned)} already returned</div>` : ''}</td>
        <td class="text-end text-nowrap" data-label="On bill">${qtyText(+r.l.qty)} ${esc(r.l.unit || 'Nos')}</td>
        <td class="text-end" data-label="Return qty">${r.left > 0 ? `<input class="form-control form-control-sm text-end dn-qty" inputmode="decimal" data-dn-qty="${r.i}" value="${esc(dnDraft.qty[r.i] || '')}" placeholder="0" aria-label="Quantity to return"><div class="cn-sub">max ${qtyText(r.left)}</div>` : '<span class="text-muted">all returned</span>'}</td>
        <td class="text-end text-nowrap" data-label="Rate">${rs(+r.l.rate)}</td>
        <td class="text-end" data-label="GST">${+r.l.gst || 0}%</td>
        <td class="text-end text-nowrap" data-label="Amount" data-dn-amount="${r.i}">${rs(money2((+dnDraft.qty[r.i] || 0) * (+r.l.rate || 0)))}</td></tr>`).join('')}</tbody></table></div>
    <div id="dnTotals">${dnTotalsHTML(bill, totals, ps, extra, others)}</div>
    <label class="customer-drawer-field cn-note">Note <small class="text-muted">(optional)</small><input class="form-control" name="dnNote" maxlength="200" value="${esc(dnDraft.note)}"></label>`
    : '<p class="text-muted">Everything on this bill has been returned.</p>'}`;
  $('#dnSubmit').hidden = !anyLeft;
  $('#dnError').hidden = true;
}
function dnTotalsHTML(bill, totals, ps, extra, others) {
  const row = (l, v, cls = '') => `<div class="cn-sum-row ${cls}"><span>${l}</span><b>${v}</b></div>`;
  const stockNote = totals.total ? '<p class="cn-hint">These quantities are taken off stock when you save.</p>' : '';
  const settle = extra > 0 ? `<div class="dn-settle"><div class="pp-label">${rs(extra)} of this was already paid. How does the supplier give it back?</div>
      <label class="cn-check"><input type="radio" class="form-check-input" name="dnSettle" value="refund" ${dnDraft.settle === 'refund' ? 'checked' : ''}> They gave the money back</label>
      ${dnDraft.settle === 'refund' ? `<div class="dn-refund"><input class="form-control form-control-sm" type="date" name="dnRefundDate" value="${esc(dnDraft.refundDate)}" min="${esc(dnDraft.date)}" max="${todayISO()}" aria-label="Refund date"><select class="form-select form-select-sm" name="dnRefundMode" aria-label="How">${PAYMENT_MODES.map(([k, l]) => `<option value="${k}" ${k === dnDraft.refundMode ? 'selected' : ''}>${l}</option>`).join('')}</select><input class="form-control form-control-sm" name="dnRefundRef" maxlength="60" value="${esc(dnDraft.refundRef)}" placeholder="Ref. (optional)"></div>` : ''}
      ${others.length ? `<label class="cn-check"><input type="radio" class="form-check-input" name="dnSettle" value="adjust" ${dnDraft.settle === 'adjust' ? 'checked' : ''}> Take it off another unpaid bill</label>
      ${dnDraft.settle === 'adjust' ? `<select class="form-select form-select-sm dn-adjust" name="dnAdjustBill">${others.map(b => `<option value="${esc(b.id)}" ${b.id === dnDraft.adjustBillId ? 'selected' : ''}>Bill ${esc(b.billNo)} · ${esc(dt(b.billDate))} · ${rs(billPayState(b).due)} due</option>`).join('')}</select>` : ''}` : ''}
      <label class="cn-check"><input type="radio" class="form-check-input" name="dnSettle" value="credit" ${dnDraft.settle === 'credit' ? 'checked' : ''}> Not yet: the supplier owes it to me</label>
    </div>` : '';
  return `<div class="cn-sum-card pb-totals">${row('Taxable value', rs(totals.taxable))}${money2(bill.igst) > 0 ? row('IGST', rs(totals.igst)) : row('CGST', rs(totals.cgst)) + row('SGST', rs(totals.sgst))}${row('Debit note total', rs(totals.total), 'is-total')}</div>
    <p class="cn-hint">${!totals.total ? 'Enter the quantity you are sending back.'
    : ps.due <= 0 ? `Bill ${esc(bill.billNo)} is already paid, so the supplier owes you ${rs(totals.total)}. The GST credit goes down by ${rs(totals.tax)}.`
    : ps.due >= totals.total ? `You owe ${rs(totals.total)} less on bill ${esc(bill.billNo)}. The GST credit goes down by ${rs(totals.tax)}.`
    : `You owe nothing more on bill ${esc(bill.billNo)} (${rs(ps.due)} was left to pay); the supplier owes you the other ${rs(extra)}. The GST credit goes down by ${rs(totals.tax)}.`}</p>${stockNote}${settle}`;
}
function openDebitNote(billId) {
  const bill = purchases.find(b => b.id === billId);
  if (!bill) return;
  dnBillId = billId; dnDeleteId = '';
  const today = todayISO();
  dnDraft = { date: today < bill.billDate ? bill.billDate : today, reason: DN_REASONS[0], qty: {}, note: '', settle: 'refund', refundDate: today, refundMode: defaultPayMode(), refundRef: '', adjustBillId: '' };
  dnTrigger = document.activeElement;
  dnHTML();
  $('#dnBody').scrollTop = 0;
  const drawer = $('#debitNoteDrawer');
  drawer.inert = false; drawer.setAttribute('aria-hidden', 'false'); drawer.classList.add('is-open');
  const backdrop = $('#debitNoteBackdrop'); backdrop.hidden = false; requestAnimationFrame(() => backdrop.classList.add('is-open'));
}
function closeDebitNote() {
  const drawer = $('#debitNoteDrawer');
  if (!drawer?.classList.contains('is-open')) return;
  drawer.classList.remove('is-open'); drawer.inert = true; drawer.setAttribute('aria-hidden', 'true');
  const backdrop = $('#debitNoteBackdrop'); backdrop.classList.remove('is-open'); backdrop.hidden = true;
  if (dnTrigger?.isConnected) dnTrigger.focus();
  dnTrigger = null; dnBillId = ''; dnDraft = null;
}
function dnRefresh() {
  openEditor(edSec === 'suppliers' ? 'suppliers' : 'purchases');
  if ($('#supplierPurchDrawer')?.classList.contains('is-open')) renderSupplierPurchDrawer();
}
function dnError(message, field) {
  const box = $('#dnError'); box.textContent = message; box.hidden = false;
  if (field) { field.classList.add('is-invalid'); field.focus(); }
}
async function saveDebitNote() {
  const bill = dnBill();
  if (!bill || !dnDraft) return;
  $('#dnBody').querySelectorAll('.is-invalid').forEach(el => el.classList.remove('is-invalid'));
  const d = dnDraft;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.date)) return dnError('Choose the date the goods went back.', $('[name="dnDate"]'));
  if (d.date < bill.billDate) return dnError(`The date is before the bill date (${dt(bill.billDate)}).`, $('[name="dnDate"]'));
  if (d.date > todayISO()) return dnError('The date cannot be in the future.', $('[name="dnDate"]'));
  for (const r of dnRows(bill)) {
    const q = d.qty[r.i];
    if (q === undefined || String(q).trim() === '') continue;
    if (!(+q >= 0)) return dnError(`${r.l.name}: enter a quantity.`, $(`[data-dn-qty="${r.i}"]`));
    if (+q > r.left + 0.0001) return dnError(`${r.l.name}: only ${qtyText(r.left)} can be returned.`, $(`[data-dn-qty="${r.i}"]`));
  }
  const lines = dnLines(bill);
  if (!lines.length) return dnError('Enter the quantity you are sending back.', $('[data-dn-qty]'));
  const totals = dnTotals(bill, lines);
  const ps = billPayState(bill);
  const extra = money2(Math.max(0, totals.total - ps.due));
  const no = nextDebitNoteNumber(d.date);
  const dn = { id: newRecordId('D'), no, date: d.date, reason: d.reason, note: String(d.note || '').trim(), lines, taxable: totals.taxable, cgst: totals.cgst, sgst: totals.sgst, igst: totals.igst, total: totals.total, created: new Date().toISOString() };
  let target = null;
  if (extra > 0 && d.settle === 'refund') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d.refundDate) || d.refundDate < d.date || d.refundDate > todayISO()) return dnError('Choose the date the money came back (on or after the debit note, not in the future).', $('[name="dnRefundDate"]'));
    dn.refund = { amount: extra, date: d.refundDate, mode: d.refundMode || 'cash', reference: String(d.refundRef || '').trim() };
  } else if (extra > 0 && d.settle === 'adjust') {
    target = purchases.find(b => b.id === d.adjustBillId);
    if (!target || billPayState(target).due < extra) return dnError('Choose the bill to take it off.', $('[name="dnAdjustBill"]'));
    dn.adjust = { amount: extra, billId: target.id, paymentId: newRecordId('Q') };
  }
  const stock = stockAfterPurchase(lines, [], false, d.date);
  const negative = stock ? stock.find((item, i) => item.stock !== null && item.stock !== undefined && item.stock < 0 && item.stock < (catalogItems[i]?.stock ?? 0)) : null;
  if (negative) return dnError(`${negative.name}: only ${qtyText(catalogItems.find(i => i.name === negative.name)?.stock ?? 0)} are in stock, so ${qtyText(lines.find(l => supplierKey(l.name) === supplierKey(negative.name))?.qty)} cannot go back. Check the quantity, or correct the stock on the Item Details page.`);
  const moved = stock ? stock.map((item, i) => ({ item, before: catalogItems[i]?.stock })).filter(({ item, before }) => item.stock !== before && before !== null && before !== undefined) : [];
  const button = $('#dnSubmit');
  button.disabled = true;
  try {
    await persistPurchases(purchases.map(b => {
      if (b.id === bill.id) return { ...b, returns: [...(b.returns || []), dn] };
      if (target && b.id === target.id) return { ...b, payments: [...(b.payments || []), { id: dn.adjust.paymentId, date: d.date, amount: extra, mode: 'other', reference: no, note: `Adjusted from debit note ${no} (goods returned on bill ${bill.billNo})`, debitNote: dn.id }] };
      return b;
    }));
    if (stock) await persistCatalogItems(stock);
    closeDebitNote();
    dnRefresh();
    const after = billPayState(purchases.find(b => b.id === bill.id));
    const money = dn.refund ? ` ${rs(extra)} refund recorded.` : dn.adjust ? ` ${rs(extra)} taken off bill ${target.billNo}.` : after.excess > 0 ? ` ${bill.supplierName} owes you ${rs(after.excess)}. Use “Record refund” on the bill when they pay it.` : after.due > 0 ? ` You now owe ${rs(after.due)} on this bill.` : '';
    showToast(`Debit note ${no} saved: ${rs(dn.total)} of goods returned to ${bill.supplierName}.${money}${moved.length ? ` Stock: ${moved.slice(0, 3).map(({ item, before }) => `${item.name} ${qtyText(before)} → ${qtyText(item.stock)}`).join(', ')}.` : ''}`, { type: 'success', duration: 9000 });
  } catch (error) {
    console.error('Could not save the debit note.', error);
    dnError(error.message || 'Could not save the debit note.');
  } finally { button.disabled = false; }
}
async function deleteDebitNote(id) {
  const bill = dnBill();
  const dn = bill?.returns?.find(r => r.id === id);
  if (!dn) return;
  if (laterRefunds(dn).length) { dnDeleteId = ''; dnHTML(); return dnError(`Debit note ${dn.no} has a refund recorded on it. Delete the refund first: close this and click the Paid tag of the bill.`); }
  const target = dn.adjust ? purchases.find(b => b.id === dn.adjust.billId) : null;
  const stock = stockAfterPurchase([], dn.lines, false, dn.date);
  try {
    await persistPurchases(purchases.map(b => {
      if (b.id === bill.id) return { ...b, returns: b.returns.filter(r => r.id !== id) };
      if (target && b.id === target.id) return { ...b, payments: (b.payments || []).filter(x => x.id !== dn.adjust.paymentId) };
      return b;
    }));
    if (stock) await persistCatalogItems(stock);
    dnDeleteId = '';
    dnHTML();
    dnRefresh();
    showToast(`Debit note ${dn.no} deleted. The goods are back in stock${dn.refund ? ', and the refund record is removed' : dn.adjust ? `, and the ${rs(dn.adjust.amount)} on bill ${target?.billNo || ''} is removed` : ''}.`, { type: 'info', duration: 8000 });
  } catch (error) { dnError(error.message || 'Could not delete the debit note.'); }
}
// The debit note as a document for the supplier (PDF / share)
function debitNoteDoc(billId, dnId) {
  const bill = purchases.find(b => b.id === billId), dn = bill?.returns?.find(r => r.id === dnId), supplier = bill && supplierById(bill.supplierId);
  if (!dn || !supplier) return null;
  const rows = dn.lines.map(l => `<tr><td style="${sdCell}">${esc(l.name)}${l.hsn ? sdSub(`HSN ${esc(l.hsn)}`) : ''}</td><td style="${sdNum}">${qtyText(+l.qty)} ${esc(l.unit || 'Nos')}</td><td style="${sdNum}">${stMoney(l.rate)}</td><td style="${sdNum}">${+l.gst || 0}%</td><td style="${sdNum}">${stMoney(money2((+l.qty || 0) * (+l.rate || 0)))}</td></tr>`).join('');
  const tax = dn.igst ? `<tr><td style="${sdCell}">IGST</td><td style="${sdNum}">${stMoney(dn.igst)}</td></tr>` : `<tr><td style="${sdCell}">CGST</td><td style="${sdNum}">${stMoney(dn.cgst)}</td></tr><tr><td style="${sdCell}">SGST</td><td style="${sdNum}">${stMoney(dn.sgst)}</td></tr>`;
  const refunds = [...(dn.refund ? [dn.refund] : []), ...laterRefunds(dn)];
  const settle = refunds.length ? refunds.map(x => `Refund of ₹${stMoney(x.amount)} received on ${dt(x.date)}.`).join(' ') : dn.adjust ? `₹${stMoney(dn.adjust.amount)} adjusted against your bill ${esc(purchases.find(b => b.id === dn.adjust.billId)?.billNo || '')}.` : '';
  const body = `
    <table style="width:100%;border-collapse:collapse;margin:0 0 12px"><tr>
      <td style="font-size:12px;color:#334155">Against your bill <b>${esc(bill.billNo)}</b> dated ${esc(dt(bill.billDate))}<br>Reason: <b>${esc(dn.reason || '—')}</b>${dn.note ? `<br>Note: ${esc(dn.note)}` : ''}</td>
    </tr></table>
    <div style="font-size:12px;color:#334155;margin:0 0 8px">We have returned the following goods to you. Please reduce our account by this amount.</div>
    <table style="width:100%;border-collapse:collapse"><thead><tr><th style="${sdHead}">Item returned</th><th style="${sdHeadR};width:15%">Qty</th><th style="${sdHeadR};width:16%">Rate (₹)</th><th style="${sdHeadR};width:9%">GST</th><th style="${sdHeadR};width:17%">Amount (₹)</th></tr></thead><tbody>${rows}</tbody></table>
    <table style="width:55%;margin:10px 0 0 auto;border-collapse:collapse">
      <tr><td style="${sdCell}">Taxable value</td><td style="${sdNum}">${stMoney(dn.taxable)}</td></tr>${tax}
      <tr><td style="${sdCell};font-weight:800;background:#f1f5f9">Debit note total</td><td style="${sdNum};font-weight:800;background:#f1f5f9">₹${stMoney(dn.total)}</td></tr>
    </table>
    ${settle ? `<div style="margin-top:10px;font-size:11.5px;color:#334155">${settle}</div>` : ''}
    <table style="width:100%;margin-top:36px;border-collapse:collapse"><tr><td></td><td style="width:40%;text-align:center;border-top:1px solid #94a3b8;padding-top:6px;font-size:11px;color:#475569">For ${esc(S.seller?.name || 'Your business')}<br>Authorised signatory</td></tr></table>`;
  return {
    title: `Debit note ${dn.no}`,
    intro: `${supplier.name} · against bill ${bill.billNo} · ${rs(dn.total)}`,
    period: false,
    html: sdPage('DEBIT NOTE', `${dn.no} · ${dt(dn.date)}`, supplier, body),
    fileName: `Debit-note-${dn.no.replace(/[^\w-]+/g, '-')}.pdf`,
    shareText: [`*Debit note ${dn.no}*`, `Against your bill ${bill.billNo} (${dt(bill.billDate)})`, `Goods returned: ${dn.lines.map(l => `${l.name} ${qtyText(+l.qty)} ${l.unit || ''}`.trim()).join(', ')}`, `Reason: ${dn.reason || '-'}`, `*Total: Rs. ${stMoney(dn.total)}*`, '', S.seller?.name ? `From: ${S.seller.name}` : ''].filter((l, i, a) => l || (i && a[i - 1] !== '')).join('\n'),
    phone: supplier.phone
  };
}
document.addEventListener('click', e => {
  const t = e.target;
  const open = t.closest?.('[data-dn-open]'); if (open) { openDebitNote(open.dataset.dnOpen); return; }
  if (!t.closest?.('#debitNoteDrawer, #debitNoteBackdrop')) return;
  if (t.closest('[data-dn-close]')) { closeDebitNote(); return; }
  const pdf = t.closest('[data-dn-pdf]'); if (pdf) { const b = dnBillId, id = pdf.dataset.dnPdf; openDocDrawer(() => debitNoteDoc(b, id)); return; }
  const del = t.closest('[data-dn-delete]'); if (del) { dnDeleteId = del.dataset.dnDelete; dnHTML(); return; }
  if (t.closest('[data-dn-delete-no]')) { dnDeleteId = ''; dnHTML(); return; }
  const yes = t.closest('[data-dn-delete-yes]'); if (yes) deleteDebitNote(yes.dataset.dnDeleteYes);
});
document.addEventListener('input', e => {
  const t = e.target;
  if (!dnDraft || !t.closest?.('#debitNoteDrawer')) return;
  if (t.matches('[data-dn-qty]')) {
    const clean = t.value.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1'); if (clean !== t.value) t.value = clean;
    dnDraft.qty[t.dataset.dnQty] = clean;
    const bill = dnBill(), r = dnRows(bill).find(x => String(x.i) === t.dataset.dnQty);
    $(`[data-dn-amount="${t.dataset.dnQty}"]`).textContent = rs(money2((+clean || 0) * (+r.l.rate || 0)));
    const totals = dnTotals(bill, dnLines(bill)), ps = billPayState(bill), extra = money2(Math.max(0, totals.total - ps.due));
    $('#dnTotals').innerHTML = dnTotalsHTML(bill, totals, ps, extra, billsOfSupplier(bill.supplierId).filter(b => b.id !== bill.id && billPayState(b).due >= extra && extra > 0));
    return;
  }
  if (t.name === 'dnNote') dnDraft.note = t.value;
  if (t.name === 'dnRefundRef') dnDraft.refundRef = t.value;
});
document.addEventListener('change', e => {
  const t = e.target;
  if (!dnDraft || !t.closest?.('#debitNoteDrawer')) return;
  if (t.name === 'dnDate') { dnDraft.date = t.value; dnHTML(); }
  if (t.name === 'dnReason') dnDraft.reason = t.value;
  if (t.name === 'dnSettle') { dnDraft.settle = t.value; dnHTML(); }
  if (t.name === 'dnRefundDate') dnDraft.refundDate = t.value;
  if (t.name === 'dnRefundMode') dnDraft.refundMode = t.value;
  if (t.name === 'dnAdjustBill') dnDraft.adjustBillId = t.value;
});
document.addEventListener('submit', e => {
  if (e.target.id !== 'dnForm') return;
  e.preventDefault();
  saveDebitNote();
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && $('#debitNoteDrawer')?.classList.contains('is-open') && !$('#statementDrawer')?.classList.contains('is-open')) { e.stopImmediatePropagation(); closeDebitNote(); }
}, true);
