/* E-way bill help.
   An e-way bill is made on the government's e-way bill portal. InvoiceGen cannot sign in there or send anything to it.
   What this file does, all on the user's own computer:
   1. a notice on an invoice that may need an e-way bill;
   2. a window with the details the portal asks for, a summary to copy, and a place to keep the e-way bill number;
   3. a JSON file in the portal's own bulk-upload format (EWB attributes version 1.1.1026), for one invoice or several;
   4. the number printed on the invoice.
   The details live in the invoice's snapshot (snapshot.eway). Loaded after gstr1.js and before app.js; the app's own
   globals (S, calc, archivedInvoices ...) are used only when something runs. */
const EWAY_KEY = 'gst_invoice_eway_v1';
const EWAY_PORTAL_URL = 'https://ewaybillgst.gov.in/';
const EWAY_DEFAULT_LIMIT = 50000;
const EWAY_FILE_VERSION = '1.0.1118';   // the value used in the portal's own sample file
const EWAY_MODES = [[1, 'Road'], [2, 'Rail'], [3, 'Air'], [4, 'Ship / Road cum Ship'], [6, 'Metro Rail']];
// The app's units as the portal's unit codes (the portal has no code for a crate).
const EWAY_UNITS = { 'nos': 'NOS', 'kg': 'KGS', 'gm': 'GMS', 'litre': 'LTR', 'metre': 'MTR', 'sq. metre': 'SQM', 'box': 'BOX', 'packet': 'PAC', 'set': 'SET', 'pair': 'PRS', 'dozen': 'DOZ', 'quintal': 'QTL', 'tonne': 'TON', 'bag': 'BAG', 'crate': 'OTH', 'bunch': 'BUN' };
// The GST rates the portal's own table accepts (the IGST column; CGST and SGST are half of it).
const EWAY_IGST_RATES = [0, 0.1, 0.25, 3, 5, 12, 18, 28];

/* ---------- the limit (a setting kept with the other settings) ---------- */
function cleanEwaySettings(raw) {
  const limit = Number(raw?.limit);
  return { limit: Number.isFinite(limit) && limit > 0 ? Math.round(limit) : EWAY_DEFAULT_LIMIT };
}
function loadEwaySettings() {
  try { return cleanEwaySettings(JSON.parse(localStorage.getItem(EWAY_KEY) || 'null')); } catch { return cleanEwaySettings(null); }
}
let ewaySettings = loadEwaySettings();
function saveEwaySettings() {
  try { localStorage.setItem(EWAY_KEY, JSON.stringify(ewaySettings)); } catch (error) { console.warn('Could not save the e-way bill limit.', error); }
  if (typeof touchSettings === 'function') touchSettings();   // also kept in the data folder
}
// The data folder's own choice (called when a folder is connected).
function useEwaySettings(raw) {
  ewaySettings = cleanEwaySettings(raw);
  try { localStorage.setItem(EWAY_KEY, JSON.stringify(ewaySettings)); } catch { /* storage blocked */ }
}

/* ---------- small helpers ---------- */
const ewayIsService = hsn => /^99/.test(String(hsn || '').trim());
const ewayDate = iso => { const p = String(iso || '').slice(0, 10).split('-'); return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : ''; };
const ewayPlain = (value, max) => String(value ?? '').replace(/&/g, ' AND ').replace(/[^A-Za-z0-9 \-/.]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);   // names: letters, numbers, - / . only
const ewayAddress = (value, max) => String(value ?? '').replace(/[\r\n]+/g, ', ').replace(/[^A-Za-z0-9 @#\-/,&.]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const ewayPincode = addr => { const found = String(addr || '').match(/\b(\d{6})\b(?!.*\b\d{6}\b)/); return found ? found[1] : ''; };
function ewayPlaceOf(addr, stateCode) {   // the town: the last part of the address, ahead of a state name and the pincode
  const parts = String(addr || '').replace(/\b\d{6}\b/g, '').split(',').map(p => p.replace(/\d+/g, '').trim()).filter(Boolean);
  const states = (typeof STATES !== 'undefined' ? STATES : []).map(s => String(s[1]).toLowerCase());
  // a trailing state name is dropped (the town is before it); Delhi and Chandigarh are towns as well as states
  while (parts.length > 1 && states.includes(parts[parts.length - 1].toLowerCase()) && !['delhi', 'chandigarh'].includes(parts[parts.length - 1].toLowerCase())) parts.pop();
  const place = parts[parts.length - 1] || '';
  return ewayAddress(place || (typeof STATES !== 'undefined' ? (STATES.find(s => s[0] === stateCode) || [])[1] : '') || '', 50);
}
// The goods lines of an invoice (a line with a service code is left out: e-way bills are for goods).
const ewayGoodsLines = snap => (snap?.items || []).filter(i => String(i.name || '').trim() && !ewayIsService(i.hsn));
function ewayHasGoods(snap) { return ewayGoodsLines(snap).length > 0; }

// The invoice's money worked out by the app's own calc() on a copy of the saved invoice.
function ewayFigures(snap) {
  const kept = S;
  try { S = { ...kept, ...structuredClone(snap) }; return calc(); } finally { S = kept; }
}
// Each goods line with the invoice discount taken off it (shared over the lines of its rate, as the invoice does).
function ewayLines(snap, figures) {
  const C = figures || ewayFigures(snap);
  const rows = C.rows.map((r, i) => ({ r, i })).filter(({ r }) => r.filled && String(r.name || '').trim() && !ewayIsService(r.hsn));
  const slab = {};
  C.rows.forEach(r => { if (r.filled) slab[r.g] = round2((slab[r.g] || 0) + r.tx); });
  const share = {};   // rate -> discount still to give
  Object.keys(C.groups).forEach(g => { share[g] = round2(C.groups[g].discount || 0); });
  const lastOfRate = {};
  rows.forEach(({ r }, k) => { lastOfRate[r.g] = k; });
  return rows.map(({ r, i }, k) => {
    let cut = 0;
    if (share[r.g] > 0 && slab[r.g] > 0) {
      cut = k === lastOfRate[r.g] ? share[r.g] : round2(C.groups[r.g].discount * r.tx / slab[r.g]);
      share[r.g] = round2(share[r.g] - cut);
    }
    // calc() uses the name "unit" for the price per unit, so the unit of measure is read from the invoice line itself
    return { name: r.name, hsn: String(r.hsn || '').trim(), unit: snap.items[i]?.unit || 'Nos', qty: r.q, g: r.g, taxable: round2(r.tx - cut) };
  });
}

/* ---------- what the portal file needs, and what is not right yet ---------- */
// The details the user can change in the window, with sensible starting values taken from the invoice.
function ewayDefaults(snap) {
  const cust = snap.customer || {};
  const toAddr = cust.shipSame === false && String(cust.shipping || '').trim() ? cust.shipping : cust.billing;
  return {
    fromPincode: ewayPincode(snap.seller?.addr), fromPlace: ewayPlaceOf(snap.seller?.addr, snap.seller?.state),
    toPincode: ewayPincode(toAddr), toPlace: ewayPlaceOf(toAddr, snap.meta?.pos),
    mode: 1, distance: '', vehicleNo: '', vehicleType: 'R', transporterId: '', transporterName: '', transDocNo: '', transDocDate: '',
    send4: false, no: '', date: ''
  };
}
const ewayDetails = snap => ({ ...ewayDefaults(snap), ...(snap.eway || {}) });
const ewayVehicleOk = v => /^[A-Z]{2}[0-9]{1,3}[A-Z]{0,3}[0-9]{4}$/.test(v) || /^(DF|TR|BP|NP)[A-Z0-9]{6}$/.test(v) || /^[A-Z]{3}[0-9]{4}$/.test(v);

// Builds one bill of the portal file. Returns { bill, problems, warnings }: problems stop the file, warnings only tell.
function ewayBuild(record) {
  const snap = record.snapshot, problems = [], warnings = [];
  const d = ewayDetails(snap);
  const seller = snap.seller || {}, cust = snap.customer || {}, meta = snap.meta || {};
  const figures = ewayFigures(snap);
  const lines = ewayLines(snap, figures);
  const intra = Boolean(figures.intra);
  const docNo = String(record.invoiceNo || meta.no || '').trim();
  const sellerGstin = String(seller.gstin || '').trim().toUpperCase();
  if (!sellerGstin || validateGstin(sellerGstin).status === 'error') problems.push('Your GSTIN is missing or not valid (Seller Info).');
  if (!docNo) problems.push('The invoice has no number yet.');
  else if (docNo.length > 16) problems.push(`The invoice number ${docNo} is longer than the portal's 16 characters.`);
  if (!/^[A-Za-z0-9/\-.]+$/.test(docNo)) problems.push('The invoice number has a character the portal does not accept.');
  if (!lines.length) problems.push('The invoice has no goods (a line with a service code is left out).');
  if (!/^\d{6}$/.test(String(d.fromPincode))) problems.push('Enter the pincode of the place the goods go from.');
  if (!/^\d{6}$/.test(String(d.toPincode))) problems.push('Enter the pincode of the place the goods go to.');
  const distance = Number(d.distance);
  if (String(d.distance).trim() === '' || !Number.isFinite(distance) || distance < 0) problems.push('Enter the distance in km.');
  else if (distance > 4000) problems.push('The distance cannot be more than 4000 km.');
  const mode = Number(d.mode) || 1;
  const vehicle = String(d.vehicleNo || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (mode === 1) {
    if (!vehicle && !String(d.transporterId || '').trim()) problems.push('For road transport enter the vehicle number, or the transporter\'s ID.');
    if (vehicle && !ewayVehicleOk(vehicle)) problems.push(`The vehicle number ${vehicle} does not look right (for example KA12AB1234).`);
  } else if (!String(d.transDocNo || '').trim() || !String(d.transDocDate || '').trim()) problems.push('For rail, air or ship enter the transport document number and its date.');
  if (String(d.transporterId || '').trim() && validateGstin(String(d.transporterId).trim().toUpperCase()).status === 'error') problems.push('The transporter ID is not a valid GSTIN.');
  if (String(snap.meta?.date || meta.date || '') > (typeof todayISO === 'function' ? todayISO() : '9999')) problems.push('The invoice date is in the future.');
  lines.forEach((l, i) => {
    const n = i + 1;
    if (!l.hsn) problems.push(`Item ${n} (${l.name}) has no HSN code.`);
    else if (!/^\d+$/.test(l.hsn)) problems.push(`The HSN of item ${n} (${l.name}) must be numbers only.`);
    else if (l.hsn.length !== 4 && l.hsn.length !== 8) {
      if (d.send4 && l.hsn.length >= 4) warnings.push(`Item ${n} (${l.name}): only the first 4 digits of its HSN (${l.hsn}) are sent.`);
      else warnings.push(`Item ${n} (${l.name}): the portal's format lists 4 or 8 digits for an HSN, and this one has ${l.hsn.length}. Check it before you upload.`);
    }
    if (!(l.qty > 0)) problems.push(`Item ${n} (${l.name}) has no quantity.`);
    if (!EWAY_IGST_RATES.includes(l.g)) warnings.push(`Item ${n} (${l.name}): the portal's rate table does not list ${l.g}% GST. It may refuse this item.`);
  });
  if ((snap.items || []).some(i => String(i.name || '').trim() && ewayIsService(i.hsn))) warnings.push('Lines with a service code are left out of the file.');
  const names = [seller.name, cust.name].filter(Boolean);
  if (names.some(n => ewayPlain(n, 100) !== String(n).trim())) warnings.push('A name has characters the portal does not accept (for example &). They are changed in the file.');

  const toGstin = String(cust.gstin || '').trim().toUpperCase() || 'URP';
  const posCode = Number(meta.pos) || Number(toGstin.slice(0, 2)) || Number(seller.state);
  const taxable = round2(lines.reduce((a, l) => a + l.taxable, 0));
  const byRate = {};   // the tax on the goods only, rate by rate (a service line on the same invoice is not in the file)
  lines.forEach(l => { byRate[l.g] = round2((byRate[l.g] || 0) + l.taxable); });
  const goodsTax = figures.mode === 'none' ? 0 : round2(Object.entries(byRate).reduce((a, [g, base]) => a + round2(base * Number(g) / 100), 0));
  const cg = intra ? round2(goodsTax / 2) : 0, sg = intra ? round2(goodsTax - cg) : 0, ig = intra ? 0 : goodsTax;
  // the round-off of the invoice goes in "other charges" (it may be negative), so the parts add up to the invoice value;
  // not when a service line is left out of the file (the invoice value is then more than the goods)
  const leftOut = (snap.items || []).some(i => String(i.name || '').trim() && ewayIsService(i.hsn));
  const gap = round2(round2(Number(figures.total) || 0) - round2(taxable + cg + sg + ig));
  const others = !leftOut && Math.abs(gap) <= 2 ? gap : 0;
  const heaviest = lines.slice().sort((a, b) => b.taxable - a.taxable)[0];
  const hsnOf = l => (d.send4 && l && /^\d{6,7}$/.test(l.hsn) ? l.hsn.slice(0, 4) : l ? l.hsn : '');
  const docType = (typeof taxModeOf === 'function' ? taxModeOf(seller) : 'gst') === 'gst' ? 'INV' : 'BIL';
  const bill = {
    userGstin: sellerGstin, supplyType: 'O', subSupplyType: 1, subSupplyDesc: '', docType, docNo, docDate: ewayDate(meta.date || record.invoiceDate), transType: 1,
    fromGstin: sellerGstin, fromTrdName: ewayPlain(seller.name, 100), fromAddr1: ewayAddress(String(seller.addr || '').replace(/\b\d{6}\b/g, ''), 120), fromAddr2: '',
    fromPlace: ewayAddress(d.fromPlace, 50), fromPincode: Number(d.fromPincode) || 0, fromStateCode: Number(seller.state) || 0, actualFromStateCode: Number(seller.state) || 0,
    toGstin, toTrdName: ewayPlain(cust.name, 100), toAddr1: ewayAddress(String(cust.billing || '').replace(/\b\d{6}\b/g, ''), 120), toAddr2: '',
    toPlace: ewayAddress(d.toPlace, 50), toPincode: Number(d.toPincode) || 0, toStateCode: posCode || 0, actualToStateCode: posCode || 0,
    totalValue: taxable, cgstValue: cg, sgstValue: sg, igstValue: ig, cessValue: 0, TotNonAdvolVal: 0, OthValue: others, totInvValue: round2(Number(figures.total) || 0),
    transMode: mode, transDistance: Number.isFinite(distance) ? distance : 0, transporterName: ewayPlain(d.transporterName, 25), transporterId: String(d.transporterId || '').trim().toUpperCase(),
    transDocNo: String(d.transDocNo || '').trim(), transDocDate: d.transDocDate ? ewayDate(d.transDocDate) : '', vehicleNo: vehicle, vehicleType: d.vehicleType === 'O' ? 'O' : 'R',
    mainHsnCode: hsnOf(heaviest),
    itemList: lines.map((l, i) => ({
      itemNo: i + 1, productName: ewayPlain(l.name, 100), productDesc: ewayPlain(l.name, 100), hsnCode: hsnOf(l), quantity: l.qty,
      qtyUnit: EWAY_UNITS[String(l.unit || 'Nos').trim().toLowerCase()] || 'OTH', taxableAmount: l.taxable,
      sgstRate: intra ? l.g / 2 : 0, cgstRate: intra ? l.g / 2 : 0, igstRate: intra ? 0 : l.g, cessRate: 0, cessNonAdvol: 0
    }))
  };
  return { bill, problems, warnings, lines, figures, details: d };
}

// The file for the portal: one JSON with the bills given.
function ewayJsonText(bills) { return JSON.stringify({ version: EWAY_FILE_VERSION, billLists: bills }, null, 2); }
function ewayFileName() {
  const now = new Date(), pad = n => String(n).padStart(2, '0');
  return `eway-bills-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}.json`;
}

/* ---------- when the notice shows ---------- */
function ewayMayBeNeeded(snap, total) {
  if (!snap || (snap.docType && snap.docType !== 'invoice')) return false;
  if (!String(snap.seller?.gstin || '').trim()) return false;
  return ewayHasGoods(snap) && Number(total) >= ewaySettings.limit;
}
// The yellow notice (or the green line once a number is saved), inside the invoice sheet on screen only.
function ewayNoticeHTML() {
  try {
    if (typeof S === 'undefined' || (archivePreviewInvoice && ['cancelled', 'draft', 'quotation', 'creditnote', 'debitnote'].includes(archivePreviewInvoice.status))) return '';
    if (typeof templatePreviewing !== 'undefined' && templatePreviewing) return '';
    const number = S.eway?.no;
    if (number && ewayHasGoods(S)) return `<div class="no-print eway-notice is-done" role="note">E-way bill no. <strong>${esc(number)}</strong>${S.eway.date ? ` dated ${esc(dt(S.eway.date))}` : ''}. <button type="button" class="btn btn-sm btn-link" data-eway-open>Details</button></div>`;
    const total = calc().total;
    if (!ewayMayBeNeeded(S, total)) return '';
    return `<div class="no-print eway-notice" role="note"><span>This invoice may need an e-way bill: it is ${esc(rs(ewaySettings.limit))} or more and carries goods. Make it on the government e-way bill portal before the goods leave. Check your state's limit.</span> <button type="button" class="btn btn-sm btn-warning" data-eway-open>E-way bill details</button></div>`;
  } catch (error) { return ''; }
}
// The line printed on the invoice once the number is known.
function ewayPrintHTML(L = text => text) {
  const e = (typeof S !== 'undefined' && S.eway) || {};
  if (!e.no || !ewayHasGoods(S)) return '';
  const vehicle = String(e.vehicleNo || '').toUpperCase();
  const parts = [`<b>${esc(L('E-way bill no'))}</b> : ${esc(e.no)}`];
  if (e.date) parts.push(`<b>${esc(L('Dated'))}</b> : ${esc(dt(e.date))}`);
  if (vehicle) parts.push(`<b>${esc(L('Vehicle No'))}</b> : ${esc(vehicle)}`);
  return `<div class="eway-print-line">${parts.join(', ')}</div>`;
}

/* ---------- the details window ---------- */
let ewayContext = null;   // { index } for a saved invoice, or { current: true } for the invoice being made

function ewayRecordFor(ctx) {
  if (ctx.current) return { snapshot: structuredClone(S), invoiceNo: S.meta?.no || '', invoiceDate: S.meta?.date || '', status: 'current' };
  return archivedInvoices[ctx.index];
}
function ewaySummaryText(built, record) {
  const b = built.bill, d = built.details;
  const money = n => Number(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const lines = built.lines.map((l, i) => `${i + 1}. ${l.name} | HSN ${l.hsn || '-'} | ${l.qty} ${l.unit} (${EWAY_UNITS[String(l.unit || 'Nos').toLowerCase()] || 'OTH'}) | taxable ${money(l.taxable)} | GST ${l.g}%`);
  return [
    `E-way bill details for ${record.invoiceNo || 'this invoice'} dated ${b.docDate}`,
    `Supply: Outward, Supply | Document: ${b.docType === 'INV' ? 'Tax Invoice' : 'Bill of Supply'} ${b.docNo} | Transaction: Regular`,
    `From: ${b.fromTrdName}, GSTIN ${b.fromGstin}, ${b.fromAddr1}, ${b.fromPlace} ${b.fromPincode} (state ${b.fromStateCode})`,
    `To: ${b.toTrdName}, GSTIN ${b.toGstin}, ${b.toAddr1}, ${b.toPlace} ${b.toPincode} (state ${b.toStateCode})`,
    `Taxable value ${money(b.totalValue)} | CGST ${money(b.cgstValue)} | SGST ${money(b.sgstValue)} | IGST ${money(b.igstValue)} | Invoice value ${money(b.totInvValue)}`,
    'Goods:', ...lines,
    `Transport: ${(EWAY_MODES.find(m => m[0] === b.transMode) || [0, 'Road'])[1]}, ${b.transDistance} km${b.vehicleNo ? `, vehicle ${b.vehicleNo}${b.vehicleType === 'O' ? ' (over dimensional cargo)' : ''}` : ''}${b.transporterId ? `, transporter ${b.transporterId}${b.transporterName ? ' ' + b.transporterName : ''}` : ''}${b.transDocNo ? `, document ${b.transDocNo} ${b.transDocDate}` : ''}`
  ].join('\n');
}

function ewayCollect(form) {
  const v = name => (form.elements.namedItem(name)?.value ?? '').trim();
  return {
    fromPincode: v('fromPincode'), fromPlace: v('fromPlace'), toPincode: v('toPincode'), toPlace: v('toPlace'),
    mode: Number(v('mode')) || 1, distance: v('distance'), vehicleNo: v('vehicleNo').toUpperCase().replace(/[^A-Z0-9]/g, ''), vehicleType: v('vehicleType') === 'O' ? 'O' : 'R',
    transporterId: v('transporterId').toUpperCase(), transporterName: v('transporterName'), transDocNo: v('transDocNo'), transDocDate: v('transDocDate'),
    send4: Boolean(form.elements.namedItem('send4')?.checked), no: v('no'), date: v('date')
  };
}

// Writes the details on a saved invoice. Only the e-way block changes: the invoice itself is not touched.
async function ewaySaveDetails(index, details) {
  const record = archivedInvoices[index];
  if (!record || record.status !== 'saved') throw new Error('Only a saved invoice can keep e-way bill details.');
  const before = record.snapshot?.eway?.no || '';
  const updated = { ...record, snapshot: { ...record.snapshot, eway: details } };
  const note = details.no && details.no !== before ? `Number ${details.no}` : 'Details saved';
  updated.snapshot.audit = [...(record.snapshot?.audit || []), { action: 'E-way bill', date: todayISO(), reason: note }];
  await persistInvoiceArchive(archivedInvoices.map((r, i) => (i === index ? updated : r)));
  return true;
}

function openEwayDialog(ctx) {
  ewayContext = ctx;
  const record = ewayRecordFor(ctx);
  if (!record) return;
  document.querySelectorAll('dialog.eway-dialog').forEach(d => d.remove());
  const dialog = document.createElement('dialog');
  dialog.className = 'eway-dialog';
  const snap = record.snapshot;
  const d = ewayDetails(snap);
  const saved = !ctx.current;
  const total = round2(ewayFigures(snap).total);
  const field = (label, name, value, extra = '') => `<label class="eway-field">${label}<input class="form-control form-control-sm" name="${name}" value="${esc(value ?? '')}" ${extra}></label>`;
  dialog.innerHTML = `<form class="eway-form" novalidate>
    <div class="eway-head"><div><h3>E-way bill details</h3><p class="eway-sub"></p></div><button type="button" class="btn-close" data-eway-close aria-label="Close"></button></div>
    <p class="eway-help">The e-way bill is made on the government portal. Fill in what the portal asks for, copy it across (or download the file for the portal's bulk upload), then keep the number it gives you here.</p>
    <div class="eway-issues" role="status"></div>
    <h4>Places</h4>
    <div class="eway-grid">
      ${field('Pincode, goods go from', 'fromPincode', d.fromPincode, 'inputmode="numeric" maxlength="6"')}${field('Place, goods go from', 'fromPlace', d.fromPlace, 'maxlength="50"')}
      ${field('Pincode, goods go to', 'toPincode', d.toPincode, 'inputmode="numeric" maxlength="6"')}${field('Place, goods go to', 'toPlace', d.toPlace, 'maxlength="50"')}
    </div>
    <h4>Transport</h4>
    <div class="eway-grid">
      <label class="eway-field">Mode<select class="form-select form-select-sm" name="mode">${EWAY_MODES.map(([value, label]) => `<option value="${value}" ${Number(d.mode) === value ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
      ${field('Distance (km)', 'distance', d.distance, 'inputmode="numeric" maxlength="4"')}
      ${field('Vehicle number', 'vehicleNo', d.vehicleNo, 'maxlength="15" placeholder="for example KA12AB1234"')}
      <label class="eway-field">Vehicle type<select class="form-select form-select-sm" name="vehicleType"><option value="R" ${d.vehicleType !== 'O' ? 'selected' : ''}>Regular</option><option value="O" ${d.vehicleType === 'O' ? 'selected' : ''}>Over dimensional cargo</option></select></label>
      ${field('Transporter ID (GSTIN)', 'transporterId', d.transporterId, 'maxlength="15"')}${field('Transporter name', 'transporterName', d.transporterName, 'maxlength="25"')}
      ${field('Transport document no. (rail, air, ship)', 'transDocNo', d.transDocNo, 'maxlength="16"')}<label class="eway-field">Transport document date<input class="form-control form-control-sm" type="date" name="transDocDate" value="${esc(d.transDocDate || '')}"></label>
    </div>
    <label class="eway-check"><input type="checkbox" class="form-check-input" name="send4" ${d.send4 ? 'checked' : ''}> <span>Send only the first 4 digits for an HSN code that has 6 digits <small>Use this only if the portal refuses 6-digit codes. Check one bill first.</small></span></label>
    <h4>What is being moved</h4>
    <div class="eway-table-wrap"><table class="eway-table"><thead><tr><th>#</th><th>Item</th><th>HSN</th><th>Quantity</th><th>Taxable</th><th>GST</th></tr></thead><tbody class="eway-lines"></tbody></table></div>
    <div class="eway-actions-row"><button type="button" class="btn btn-sm btn-outline-secondary" data-eway-copy>Copy the details</button><a class="btn btn-sm btn-outline-primary" href="${EWAY_PORTAL_URL}" target="_blank" rel="noopener noreferrer">Open the e-way bill portal ↗</a>${saved ? '<button type="button" class="btn btn-sm btn-primary" data-eway-download>Download file for the portal</button>' : '<span class="eway-note">Save the invoice first to download the file.</span>'}</div>
    <h4>The e-way bill you made</h4>
    <div class="eway-grid">
      ${field('E-way bill number (12 digits)', 'no', d.no, 'inputmode="numeric" maxlength="12"')}<label class="eway-field">Made on<input class="form-control form-control-sm" type="date" name="date" value="${esc(d.date || '')}"></label>
    </div>
    <p class="eway-note eway-keep">Type the number the portal gave you: the app cannot check that it is real. Keep the portal's printout (or its PDF) with the invoice. The driver needs both.</p>
    <label class="eway-field eway-limit">Show the notice from this invoice value (₹) <input class="form-control form-control-sm" name="limit" value="${ewaySettings.limit}" inputmode="numeric"><small>The limit is different in some states: check yours.</small></label>
    <div class="eway-error" role="alert" hidden></div>
    <div class="eway-footer"><button type="button" class="btn btn-outline-secondary" data-eway-close>Close</button><button type="submit" class="btn btn-primary">Save details</button></div>
  </form>`;
  document.body.appendChild(dialog);
  const form = dialog.querySelector('form');
  const refresh = () => {
    const live = ewayCollect(form);
    const trial = { ...record, snapshot: { ...structuredClone(snap), eway: live } };
    const built = ewayBuild(trial);
    dialog.querySelector('.eway-sub').textContent = `${record.invoiceNo || 'This invoice'} · ${rs(total)}`;
    const box = dialog.querySelector('.eway-issues');
    box.innerHTML = (built.problems.length ? `<div class="eway-problems"><strong>Still needed for the portal file:</strong><ul>${built.problems.map(p => `<li>${esc(p)}</li>`).join('')}</ul></div>` : '<div class="eway-ready">Everything the portal file needs is filled in.</div>')
      + (built.warnings.length ? `<div class="eway-warnings"><strong>Check:</strong><ul>${built.warnings.map(w => `<li>${esc(w)}</li>`).join('')}</ul></div>` : '');
    dialog.querySelector('.eway-lines').innerHTML = built.lines.map((l, i) => `<tr><td>${i + 1}</td><td>${esc(l.name)}</td><td>${esc(l.hsn || '—')}</td><td>${esc(l.qty)} ${esc(l.unit || '')}</td><td>${esc(rs(l.taxable))}</td><td>${esc(l.g)}%</td></tr>`).join('') || '<tr><td colspan="6">No goods on this invoice.</td></tr>';
    dialog._built = built;
    const download = dialog.querySelector('[data-eway-download]');
    if (download) download.disabled = built.problems.length > 0;
  };
  form.addEventListener('input', refresh);
  form.addEventListener('change', refresh);
  const close = () => { dialog.close(); dialog.remove(); };
  dialog.querySelectorAll('[data-eway-close]').forEach(b => b.addEventListener('click', close));
  dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
  dialog.querySelector('[data-eway-copy]').addEventListener('click', async () => {
    const text = ewaySummaryText(dialog._built, record);
    try { await navigator.clipboard.writeText(text); showToast('The details are copied. Paste them into the portal.', { type: 'success' }); }
    catch { const box = document.createElement('textarea'); box.value = text; document.body.appendChild(box); box.select(); try { document.execCommand('copy'); showToast('The details are copied. Paste them into the portal.', { type: 'success' }); } catch { showToast('Could not copy. Select the details and copy them by hand.', { type: 'error' }); } box.remove(); }
  });
  const download = dialog.querySelector('[data-eway-download]');
  if (download) download.addEventListener('click', () => {
    if (dialog._built.problems.length) return;
    downloadBlob(new Blob([ewayJsonText([dialog._built.bill])], { type: 'application/json' }), ewayFileName());
    showToast('The file is downloaded. On the portal: E-way Bill > Generate Bulk, then upload it.', { type: 'success', duration: 9000 });
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const details = ewayCollect(form);
    const error = dialog.querySelector('.eway-error');
    const showError = message => { error.textContent = message; error.hidden = !message; };
    if (details.no && !/^\d{12}$/.test(details.no)) { showError('An e-way bill number has 12 digits.'); return; }
    if (details.no && !details.date) details.date = todayISO();
    const limit = Number(String(form.elements.namedItem('limit').value).replace(/[^0-9.]/g, ''));
    if (Number.isFinite(limit) && limit > 0 && Math.round(limit) !== ewaySettings.limit) { ewaySettings.limit = Math.round(limit); saveEwaySettings(); }
    try {
      if (ctx.current) { S.eway = details; save(); render(); }
      else { await ewaySaveDetails(ctx.index, details); viewArchivedInvoice(ctx.index); }
    } catch (failure) { showError(failure.message || 'Could not save the details.'); return; }
    close();
    showToast(details.no ? 'E-way bill number saved on the invoice.' : 'E-way bill details saved.', { type: 'success' });
  });
  dialog.showModal();
  refresh();
}

/* ---------- several invoices at once ---------- */
function ewayCandidates(includeBelow) {
  return archivedInvoices.map((record, index) => ({ record, index })).filter(({ record }) => record.status === 'saved' && ewayHasGoods(record.snapshot)
    && String(record.snapshot?.seller?.gstin || '').trim() && !record.snapshot?.eway?.no
    && (includeBelow || Number(record.total) >= ewaySettings.limit)).sort((a, b) => String(b.record.invoiceDate).localeCompare(String(a.record.invoiceDate)) || String(b.record.invoiceNo).localeCompare(String(a.record.invoiceNo))).slice(0, 80);
}
function openEwayBulk() {
  document.querySelectorAll('dialog.eway-dialog').forEach(d => d.remove());
  const dialog = document.createElement('dialog');
  dialog.className = 'eway-dialog';
  dialog.innerHTML = `<div class="eway-form">
    <div class="eway-head"><div><h3>E-way bill file for the portal</h3><p class="eway-sub">Saved invoices with goods that have no e-way bill number yet.</p></div><button type="button" class="btn-close" data-eway-close aria-label="Close"></button></div>
    <p class="eway-help">Tick the invoices, then download one file and upload it on the portal (E-way Bill > Generate Bulk). An invoice needs its places, distance and vehicle first: press Details to fill them in.</p>
    <label class="eway-check"><input type="checkbox" class="form-check-input" data-eway-below> <span>Also show invoices below the limit</span></label>
    <div class="eway-table-wrap"><table class="eway-table"><thead><tr><th></th><th>Invoice</th><th>Date</th><th>Customer</th><th>Value</th><th>Status</th><th></th></tr></thead><tbody class="eway-bulk-rows"></tbody></table></div>
    <div class="eway-footer"><button type="button" class="btn btn-outline-secondary" data-eway-close>Close</button><button type="button" class="btn btn-primary" data-eway-bulk-download>Download file for the portal</button></div></div>`;
  document.body.appendChild(dialog);
  const draw = () => {
    const rows = ewayCandidates(dialog.querySelector('[data-eway-below]').checked).map(({ record, index }) => {
      const built = ewayBuild(record);
      return { record, index, built, ready: built.problems.length === 0 };
    });
    dialog._rows = rows;
    dialog.querySelector('.eway-bulk-rows').innerHTML = rows.length ? rows.map((r, i) => `<tr><td><input type="checkbox" class="form-check-input" data-eway-pick="${i}" ${r.ready ? '' : 'disabled'}></td><td>${esc(r.record.invoiceNo)}</td><td>${esc(dt(r.record.invoiceDate))}</td><td>${esc(r.record.customerName)}</td><td>${esc(rs(r.record.total))}</td><td>${r.ready ? '<span class="eway-ok">Ready</span>' : `<span class="eway-bad" title="${esc(r.built.problems[0])}">${esc(r.built.problems[0])}</span>`}</td><td><button type="button" class="btn btn-sm btn-outline-secondary" data-eway-details="${r.index}">Details</button></td></tr>`).join('')
      : '<tr><td colspan="7">No saved invoice needs an e-way bill number right now.</td></tr>';
  };
  dialog.querySelector('[data-eway-below]').addEventListener('change', draw);
  const close = () => { dialog.close(); dialog.remove(); };
  dialog.querySelectorAll('[data-eway-close]').forEach(b => b.addEventListener('click', close));
  dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
  dialog.addEventListener('click', event => {
    const more = event.target.closest('[data-eway-details]');
    if (more) { close(); openEwayDialog({ index: Number(more.dataset.ewayDetails) }); return; }
    if (event.target.closest('[data-eway-bulk-download]')) {
      const picked = [...dialog.querySelectorAll('[data-eway-pick]:checked')].map(c => dialog._rows[Number(c.dataset.ewayPick)]).filter(r => r?.ready);
      if (!picked.length) { showToast('Tick at least one invoice that is ready.', { type: 'error' }); return; }
      downloadBlob(new Blob([ewayJsonText(picked.map(r => r.built.bill))], { type: 'application/json' }), ewayFileName());
      showToast(`${picked.length} bill${picked.length === 1 ? '' : 's'} in the file. On the portal: E-way Bill > Generate Bulk, then upload it.`, { type: 'success', duration: 9000 });
    }
  });
  dialog.showModal();
  draw();
}

/* ---------- buttons ---------- */
document.addEventListener('click', event => {
  if (event.target.closest('#btnEwayBill')) {
    const index = archivedInvoices.indexOf(archivePreviewInvoice);
    if (index >= 0) openEwayDialog({ index });
    return;
  }
  if (event.target.closest('[data-eway-open]')) {
    const index = archivePreviewInvoice ? archivedInvoices.indexOf(archivePreviewInvoice) : -1;
    openEwayDialog(index >= 0 ? { index } : { current: true });
    return;
  }
  if (event.target.closest('[data-eway-bulk]')) openEwayBulk();
});
