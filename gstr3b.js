/* GSTR-3B check sheet: a tab on the GST Return page, beside GSTR-1 (Reports & GST > GST Return > GSTR-3B).

   WHAT IT IS. On the GST portal, GSTR-3B is filled in for you from the GSTR-1 you filed (tables 3.1(a), (b), (c), (e), 3.1.1 and 3.2)
   and from GSTR-2B (table 3.1(d) and the credit in table 4). So this tab is a CHECK SHEET: it works out what your own saved invoices,
   credit notes and debit notes say for tables 3.1 and 3.2, and puts a box beside each figure for the number the portal shows, with the
   difference. Nothing is filed or sent; nothing here changes an invoice.

   THE RULE FOR EVERY FIGURE. The numbers come from the same data as GSTR-1 (gstr1Data), added up from the rounded rows that the GSTR-1
   files carry, which is how the portal adds them. Tables the app cannot work out are listed as "not covered", never shown as 0.
   The credit side (table 4), tax payable (6.1) and the set-off (6.2) are not here yet.

   Rules to confirm with a chartered accountant are in docs/CA-RULES-TO-CONFIRM.txt. Loaded after gstr1.js (it uses its data, helpers
   and GSTR_TABS). */
const GSTR3B_RULES_CHECKED = '9 December 2026';
const GSTR3B_TOLERANCE = 1;   // rupees: the most the 3.1 totals may differ from the GSTR-1 totals (paise rounding of the rows)
const gstr3bPortal = {};      // what the user typed from the portal: only kept while the page is open, never saved

/* ---------- the figures ---------- */
function gstr3bFigures(data) {
  const blank = () => ({ taxable: 0, igst: 0, cgst: 0, sgst: 0 });
  const add = (t, o, s = 1) => { t.taxable += s * (o.taxable || 0); t.igst += s * (o.igst || 0); t.cgst += s * (o.cgst || 0); t.sgst += s * (o.sgst || 0); };
  const sign = n => (n.noteType === 'C' ? -1 : 1);   // a credit note takes off, a debit note adds

  // 3.1(a): sales taxed at more than 0%, less credit notes, plus debit notes (the 0% lines are in (c) and (e))
  const a = blank();
  data.b2b.forEach(d => d.rates.forEach(r => add(a, r)));
  data.b2cl.forEach(d => d.rates.forEach(r => add(a, r)));
  [...data.cdnr, ...data.cdnur].forEach(n => n.rates.forEach(r => add(a, r, sign(n))));
  data.b2cs.forEach(r => add(a, r));   // already net of its credit notes

  // 3.1(c) nil-rated and exempt, 3.1(e) non-GST; "not marked" is 0% sales the user has not classified yet
  let nil = 0, exempt = 0, nongst = 0, unmarked = 0;
  data.nil.forEach(r => { nil += r.nil; exempt += r.exempt; nongst += r.nongst; unmarked += r.unknown; });

  // 3.2: inter-state sales to buyers without a GSTIN, by place of supply (taxable value and IGST)
  const byState = new Map();
  const addState = (pos, taxable, igst) => { const e = byState.get(pos) || { pos, taxable: 0, igst: 0 }; e.taxable += taxable; e.igst += igst; byState.set(pos, e); };
  data.b2cl.forEach(d => d.rates.forEach(r => addState(d.pos, r.taxable, r.igst)));
  data.cdnur.forEach(n => { if (n.inter) n.rates.forEach(r => addState(n.pos, sign(n) * r.taxable, sign(n) * r.igst)); });
  data.b2cs.forEach(r => { if (r.inter) addState(r.pos, r.taxable, r.igst); });
  const states = [...byState.values()].map(r => ({ pos: r.pos, taxable: money2(r.taxable), igst: money2(r.igst) }))
    .filter(r => r.taxable || r.igst).sort((x, y) => String(x.pos).localeCompare(String(y.pos)));

  const figures = {
    a: { taxable: money2(a.taxable), igst: money2(a.igst), cgst: money2(a.cgst), sgst: money2(a.sgst) },
    nil: money2(nil), exempt: money2(exempt), nongst: money2(nongst), unmarked: money2(unmarked),
    states, statesTaxable: money2(states.reduce((s, r) => s + r.taxable, 0)), statesIgst: money2(states.reduce((s, r) => s + r.igst, 0))
  };
  figures.c = money2(figures.nil + figures.exempt);

  // The check that guards the whole page: these totals must agree with the GSTR-1 totals of the same data.
  const t = data.totals;
  const diff = {
    taxable: money2(figures.a.taxable + figures.c + figures.nongst + figures.unmarked - t.taxable),
    igst: money2(figures.a.igst - t.igst), cgst: money2(figures.a.cgst - t.cgst), sgst: money2(figures.a.sgst - t.sgst)
  };
  figures.check = { diff, ok: Object.values(diff).every(v => Math.abs(v) <= GSTR3B_TOLERANCE) };
  return figures;
}

/* ---------- comparing with the portal ---------- */
const gstr3bNumber = text => { const s = String(text ?? '').replace(/[₹,\s]/g, ''); if (s === '') return null; const n = Number(s); return Number.isFinite(n) ? n : NaN; };
const gstr3bKey = (period, row, field) => `${period}|${row}|${field}`;
// The words under a row once the portal's figure is typed: "matches" or how far apart they are.
function gstr3bDiffHTML(periodId, row, appTaxable, appTax) {
  const part = (label, field, app) => {
    if (app === null) return '';
    const typed = gstr3bNumber(gstr3bPortal[gstr3bKey(periodId, row, field)]);
    if (typed === null) return '';
    if (Number.isNaN(typed)) return `<span class="gstr3b-diff is-diff">${label}: not a number</span>`;
    const d = money2(typed - app);
    return d === 0 ? `<span class="gstr3b-diff is-ok">${label}: matches</span>`
      : `<span class="gstr3b-diff is-diff">${label}: portal is ${gstr1Money(Math.abs(d))} ${d > 0 ? 'more' : 'less'}</span>`;
  };
  return part('Taxable', 'taxable', appTaxable) + part('Tax', 'tax', appTax);
}
function gstr3bShowDiff(tr) {
  const cell = tr?.querySelector('.gstr3b-diff-cell');
  if (!cell) return;
  const num = v => (v === undefined || v === '' ? null : Number(v));
  cell.innerHTML = gstr3bDiffHTML(tr.dataset.period, tr.dataset.row, num(tr.dataset.appTaxable), num(tr.dataset.appTax));
}

/* ---------- the page ---------- */
const GSTR3B_NOT_COVERED = [
  ['3.1(b)', 'Zero-rated supplies (exports and supplies to a SEZ)', 'InvoiceGen has no export or SEZ invoices yet.'],
  ['3.1(d)', 'Inward supplies on reverse charge', 'There is no reverse charge field yet. The portal fills this row from GSTR-2B.'],
  ['3.1.1', 'Supplies through an online marketplace (section 9(5))', 'Not covered.'],
  ['4', 'Input tax credit', 'Next step. The portal fills this from GSTR-2B; use the GSTR-2B figures and your CA.'],
  ['5', 'Inward supplies that are exempt, nil-rated or non-GST', 'Not covered. Enter the value from your purchase records.'],
  ['6.1 and 6.2', 'Tax to pay and how credit is used', 'Next step. The Estimated GST position report gives a rough idea.']
];
function gstr3bPageHTML() {
  const { periods, data } = gstr1CurrentData();
  const period = data.period, f = gstr1Settings.frequency;
  const filed = gstr1Settings.filed.includes(period.id);
  const controls = `<div class="gstr1-controls">
      <label class="gstr1-field">Filing<select class="form-select form-select-sm" data-gstr1-frequency><option value="monthly" ${f === 'monthly' ? 'selected' : ''}>Monthly</option><option value="quarterly" ${f === 'quarterly' ? 'selected' : ''} ${gstr1Settings.bigTurnover ? 'disabled' : ''}>Quarterly (QRMP)</option></select></label>
      <label class="gstr1-field">${f === 'quarterly' ? 'Quarter' : 'Month'}<select class="form-select form-select-sm" data-gstr1-period>${periods.map(p => `<option value="${p.id}" ${p.id === period.id ? 'selected' : ''}>${p.label}</option>`).join('')}</select></label>
      ${data.gstins.length > 1 ? `<label class="gstr1-field">Business GSTIN<select class="form-select form-select-sm" data-gstr1-gstin>${data.gstins.map(g => `<option value="${esc(g)}" ${g === data.chosen ? 'selected' : ''}>${esc(g)}</option>`).join('')}</select></label>` : ''}
    </div>`;
  const intro = `<div class="alert alert-info gstr3b-intro" role="note"><b>A check sheet, not your return.</b> On the GST portal, GSTR-3B is filled in from the GSTR-1 you filed and from GSTR-2B. This page works out what your own invoices say, so you can compare it with what the portal shows before you file. It is an estimate: confirm it with your chartered accountant. Nothing is filed or sent from here.</div>`;
  if (data.empty) return `${intro}${controls}<div class="gstr1-status is-empty">No saved invoices or credit notes in ${esc(period.label)}. Choose another ${f === 'quarterly' ? 'quarter' : 'month'}.</div>${gstrNilReturnNote(period, 'GSTR-3B')}`;

  const errors = data.problems.filter(p => p.level === 'error');
  const g = gstr3bFigures(data);
  const tax = o => money2(o.igst + o.cgst + o.sgst);

  const notices = [];
  if (errors.length) notices.push(`<div class="gstr1-status is-error"><b>GSTR-1 for ${esc(period.label)} still has ${errors.length} problem${errors.length === 1 ? '' : 's'} to fix.</b> The portal builds GSTR-3B from your filed GSTR-1, so fix them first. <button type="button" class="btn btn-sm btn-outline-primary ms-2" data-gstr-tab="gstr1">Open GSTR-1</button></div>`);
  notices.push(g.check.ok
    ? `<div class="gstr1-status is-ok"><b>These figures agree with GSTR-1</b> for ${esc(period.label)} (to within ₹${GSTR3B_TOLERANCE} of rounding).</div>`
    : `<div class="gstr1-status is-error"><b>These figures do not agree with GSTR-1.</b> Do not rely on this page and tell your accountant. Differences: taxable ${gstr1Money(g.check.diff.taxable)}, IGST ${gstr1Money(g.check.diff.igst)}, CGST ${gstr1Money(g.check.diff.cgst)}, SGST ${gstr1Money(g.check.diff.sgst)}.</div>`);
  if (g.unmarked) notices.push(`<div class="gstr1-status is-error"><b>${gstr1Money(g.unmarked)} of sales at 0% is not marked</b> as nil-rated, exempt or non-GST, so it is left out of 3.1(c) and 3.1(e). Mark the items in GSTR-1. <button type="button" class="btn btn-sm btn-outline-primary ms-2" data-gstr-tab="gstr1">Open GSTR-1</button></div>`);
  if (filed) notices.push(`<div class="gstr1-status is-warning">You marked ${esc(period.label)} as filed in GSTR-1. Invoices dated in it are locked.</div>`);
  if (f === 'quarterly') notices.push(`<div class="gstr1-status is-warning">As a quarterly (QRMP) filer you pay the tax for the first two months of each quarter with challan PMT-06. This page does not work out those payments.</div>`);

  const input = (row, field, disabled) => `<input class="form-control form-control-sm gstr3b-input" inputmode="decimal" autocomplete="off" aria-label="${field === 'tax' ? 'Total tax on the portal' : 'Taxable value on the portal'}" data-gstr3b-portal="${esc(gstr3bKey(period.id, row, field))}" value="${esc(gstr3bPortal[gstr3bKey(period.id, row, field)] ?? '')}" ${disabled ? 'disabled' : ''}>`;
  const row31 = (id, name, taxable, taxFigures, withTax) => {
    const appTax = withTax ? tax(taxFigures) : null;
    return `<tr data-period="${esc(period.id)}" data-row="${id}" data-app-taxable="${taxable}" ${withTax ? `data-app-tax="${appTax}"` : ''}>
      <td><b>${name[0]}</b> ${name[1]}</td>
      <td class="text-end text-nowrap">${gstr1Money(taxable)}</td>
      <td class="text-end text-nowrap">${withTax ? gstr1Money(taxFigures.igst) : '–'}</td><td class="text-end text-nowrap">${withTax ? gstr1Money(taxFigures.cgst) : '–'}</td><td class="text-end text-nowrap">${withTax ? gstr1Money(taxFigures.sgst) : '–'}</td>
      <td>${input(id, 'taxable', false)}</td><td>${input(id, 'tax', !withTax)}</td>
      <td class="gstr3b-diff-cell">${gstr3bDiffHTML(period.id, id, taxable, appTax)}</td></tr>`;
  };
  const table31 = `<div class="gstr1-table-wrap"><table class="table table-sm table-bordered align-middle report-table gstr1-table gstr3b-table">
    <thead><tr><th>Nature of supply</th><th class="text-end">Taxable value</th><th class="text-end">IGST</th><th class="text-end">CGST</th><th class="text-end">SGST / UTGST</th><th>On the portal: taxable value</th><th>On the portal: total tax</th><th>Check</th></tr></thead>
    <tbody>
      ${row31('a', ['3.1(a)', 'Outward taxable supplies (other than zero rated, nil rated and exempted)'], g.a.taxable, g.a, true)}
      ${row31('c', ['3.1(c)', 'Other outward supplies (nil rated, exempted)'], g.c, null, false)}
      ${row31('e', ['3.1(e)', 'Non-GST outward supplies'], g.nongst, null, false)}
    </tbody></table></div>
    <p class="form-text">3.1(c) is ${gstr1Money(g.nil)} nil-rated and ${gstr1Money(g.exempt)} exempt. Sales are less credit notes and plus debit notes. Type the numbers the portal shows to see the difference. They are not saved.</p>`;

  const stateRows = g.states.map(r => [esc(gstr1Pos(r.pos) || String(r.pos)), gstr1Money(r.taxable), gstr1Money(r.igst)]);
  const table32 = `<h3 class="gstr1-heading">Table 3.2 · Inter-state sales to buyers without a GSTIN</h3>
    ${g.states.length ? gstr1Table([['Place of supply'], ['Taxable value', true], ['IGST', true]], [...stateRows, ['<b>Total</b>', `<b>${gstr1Money(g.statesTaxable)}</b>`, `<b>${gstr1Money(g.statesIgst)}</b>`]]) : '<p class="form-text">No inter-state sales to buyers without a GSTIN in this period.</p>'}
    <p class="form-text">Supplies to composition taxpayers and to UIN holders are also reported in 3.2, but InvoiceGen cannot tell them from other registered buyers, so they are not shown. The portal fills this table from GSTR-1 and, from a period in 2025, does not let you edit it (corrections go through GSTR-1A). Ask your accountant from which period. Compare it with the portal.</p>`;

  const notCovered = `<h3 class="gstr1-heading">Not covered yet</h3>
    ${gstr1Table([['Table'], ['What it is'], ['Why it is not here']], GSTR3B_NOT_COVERED.map(r => r.map(esc)))}`;

  const download = `<div class="gstr1-download"><div class="gstr1-download-text"><strong>Download for ${esc(period.label)}</strong><span>One Excel file for your accountant, with these figures and the notes that go with them.</span></div>
      <div class="gstr1-download-buttons"><button type="button" class="btn btn-outline-primary" data-gstr3b-download>Excel for accountant</button></div></div>`;

  return `${intro}${controls}${notices.join('')}
    <h3 class="gstr1-heading">Table 3.1 · Outward supplies · ${esc(period.label)}</h3>
    ${table31}${table32}${notCovered}${download}
    <div class="gstr1-foot">The rules used here were last checked on ${GSTR3B_RULES_CHECKED} from published sources. A chartered accountant has not yet reviewed this page. The app does not file the return: check the figures, then you or your accountant file it on the GST portal.</div>`;
}
GSTR_TABS.push(['gstr3b', 'GSTR-3B', () => gstr3bPageHTML()]);

/* ---------- download ---------- */
function gstr3bSheets(data, g) {
  const period = data.period, tax = o => money2(o.igst + o.cgst + o.sgst);
  const typed = (row, field) => { const n = gstr3bNumber(gstr3bPortal[gstr3bKey(period.id, row, field)]); return n === null || Number.isNaN(n) ? '' : n; };
  const diff = (typed_, app) => (typed_ === '' || app === null ? '' : money2(typed_ - app));
  const line = (id, label, taxable, figs, withTax) => ({ cells: [label, taxable, withTax ? figs.igst : '', withTax ? figs.cgst : '', withTax ? figs.sgst : '', typed(id, 'taxable'), diff(typed(id, 'taxable'), taxable), withTax ? typed(id, 'tax') : '', withTax ? diff(typed(id, 'tax'), tax(figs)) : ''] });
  return [
    { name: 'Read me', rows: [
      { cells: [`GSTR-3B check sheet: ${period.label}`], bold: true },
      { cells: ['Business GSTIN', data.sellerGstin || '(missing)'] }, { cells: ['Created', gstr1Date(todayISO())] }, { cells: [''] },
      { cells: ['This is an estimate worked out from the invoices, credit notes and debit notes saved in InvoiceGen. It is not your return.'] },
      { cells: ['On the GST portal, GSTR-3B is filled in from your filed GSTR-1 and from GSTR-2B. Compare these figures with the portal before filing.'] },
      { cells: ['Tables 3.1(b), 3.1(d), 3.1.1, 4, 5, 6.1 and 6.2 are not covered. Confirm everything with your chartered accountant.'] },
      { cells: [`The rules used were last checked on ${GSTR3B_RULES_CHECKED} from published sources and have not been reviewed by a chartered accountant.`] },
      { cells: ['This file contains business and tax information. Keep it private.'] }
    ] },
    { name: '3.1', rows: [
      { cells: ['Nature of supply', 'Taxable value', 'IGST', 'CGST', 'SGST / UTGST', 'Portal: taxable value', 'Difference', 'Portal: total tax', 'Difference'], bold: true },
      line('a', '3.1(a) Outward taxable supplies (other than zero rated, nil rated and exempted)', g.a.taxable, g.a, true),
      line('c', '3.1(c) Other outward supplies (nil rated, exempted)', g.c, null, false),
      line('e', '3.1(e) Non-GST outward supplies', g.nongst, null, false),
      { cells: [''] },
      { cells: ['Of 3.1(c): nil-rated', g.nil] }, { cells: ['Of 3.1(c): exempted', g.exempt] },
      { cells: ['0% sales not marked as nil, exempt or non-GST (left out above)', g.unmarked] },
      { cells: [''] },
      { cells: [g.check.ok ? 'These totals agree with GSTR-1 (within ₹1 of rounding).' : 'WARNING: these totals do not agree with GSTR-1. Do not rely on them.'], bold: true }
    ] },
    { name: '3.2', rows: [
      { cells: ['Place of supply (buyers without a GSTIN)', 'Taxable value', 'IGST'], bold: true },
      ...g.states.map(r => ({ cells: [gstr1Pos(r.pos) || String(r.pos), r.taxable, r.igst] })),
      { cells: ['Total', g.statesTaxable, g.statesIgst], bold: true },
      { cells: [''] },
      { cells: ['Supplies to composition taxpayers and UIN holders are not shown: InvoiceGen cannot tell them apart.'] }
    ] },
    { name: 'Not covered', rows: [{ cells: ['Table', 'What it is', 'Why it is not here'], bold: true }, ...GSTR3B_NOT_COVERED.map(r => ({ cells: r }))] }
  ];
}
async function gstr3bDownload() {
  const { data } = gstr1CurrentData();
  if (data.empty) return;
  try {
    const g = gstr3bFigures(data);
    const name = `GSTR3B-check_${data.period.label.replace(/[^A-Za-z0-9]+/g, '-')}.xlsx`;   // no GSTIN or amounts in the file name
    downloadBlob(await gstrXlsxBook(gstr3bSheets(data, g)), name);
    showToast(`${name} saved to your Downloads folder. It has business and tax information, so keep it private.`, { type: 'success', duration: 7000 });
  } catch (error) {
    console.warn('GSTR-3B download failed.', error);
    showToast('Could not create the file. Please try again.', { type: 'error' });
  }
}

/* ---------- events ---------- */
document.addEventListener('input', e => {
  const box = e.target.closest?.('[data-gstr3b-portal]');
  if (!box) return;
  gstr3bPortal[box.dataset.gstr3bPortal] = box.value;
  gstr3bShowDiff(box.closest('tr'));
});
document.addEventListener('click', e => { if (e.target.closest?.('[data-gstr3b-download]')) gstr3bDownload(); });
