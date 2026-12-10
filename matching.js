/* Purchase register for the government's GSTR-2B Matching Offline Tool.

   Credit on a purchase bill is allowed only if the supplier reported it and it shows in your GSTR-2B (Rule 36(4)). The GST portal's free
   Matching Offline Tool compares your GSTR-2B (downloaded from the portal with a login) with a purchase register. The tool only reads the
   register in its own Excel template (PurchaseRegister_Template_v2.4.xlsx, from the tool's zip: lib/PurchaseRegister_Template_v2.4.xlsx).
   This file fills that template with your purchase bills (and GST expense bills with a bill number) for one month or quarter, so the user
   can import it in the tool and see which bills are matched, partly matched or missing. InvoiceGen never sees the GSTR-2B file itself.

   The template's columns (sheet "Purchase Register", header on row 5, data from row 6):
     A GSTIN of Supplier/ECO   B Trade/Legal name   C Type of inward supplies (B2B)   D Document type (Invoice / Debit Note / Credit Note)
     E Document number (max 16, letters, numbers, / and -)   F Document date as text DD/MM/YYYY   G Taxable value   H Integrated tax
     I Central tax   J State/UT tax   K Cess.   C1 = your GSTIN, E1 = financial year (2026-27), E2 = month name or quarter (April-June).
   Loaded after expenses.js and before app.js: it only declares things; app.js globals are used when it runs. */

const MATCH_TEMPLATE = 'lib/PurchaseRegister_Template_v2.4.xlsx';
const MATCH_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MATCH_QUARTERS = [['April-June', 4, 6], ['July-September', 7, 9], ['October-December', 10, 12], ['January-March', 1, 3]];   // [name, first month, last month]
const MATCH_MAX_ROWS = 3000;   // the template's own limit
let matchPeriod = '';
let matchOpen = false;

const matchFyOf = (year, month) => (month >= 4 ? `${year}-${String(year + 1).slice(2)}` : `${year - 1}-${String(year).slice(2)}`);
// The last 14 months and the last 4 quarters, newest first. id: 'M:2026-11' or 'Q:2026-3' (financial year start year and quarter number).
function matchPeriodList() {
  const now = new Date(), out = [];
  for (let i = 0; i < 14; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1), y = d.getFullYear(), m = d.getMonth() + 1;
    out.push({ id: `M:${y}-${String(m).padStart(2, '0')}`, label: `${MATCH_MONTHS[m - 1]} ${y}`, fy: matchFyOf(y, m), name: MATCH_MONTHS[m - 1], from: `${y}-${String(m).padStart(2, '0')}-01`, to: `${y}-${String(m).padStart(2, '0')}-31` });
  }
  const fyStart = now.getMonth() + 1 >= 4 ? now.getFullYear() : now.getFullYear() - 1;
  for (let k = 0; k < 4; k++) {
    let y = fyStart, q = Math.floor(((now.getMonth() + 1 + 8) % 12) / 3) + 1 - k;   // the current quarter of the financial year, then the ones before it
    while (q < 1) { q += 4; y -= 1; }
    const [name, m1, m2] = MATCH_QUARTERS[q - 1], calYear = q === 4 ? y + 1 : y;
    out.push({ id: `Q:${y}-${q}`, label: `Quarter ${name} ${calYear} (for quarterly filers)`, fy: `${y}-${String(y + 1).slice(2)}`, name, from: `${calYear}-${String(m1).padStart(2, '0')}-01`, to: `${calYear}-${String(m2).padStart(2, '0')}-31` });
  }
  return out;
}
const matchPeriodById = id => matchPeriodList().find(p => p.id === id);

const matchDate = iso => { const [y, m, d] = String(iso || '').slice(0, 10).split('-'); return y && m && d ? `${d}/${m}/${y}` : ''; };
const matchNumberOk = no => /^[A-Za-z0-9/-]{1,16}$/.test(no);

// The rows for a period: { rows: [[gstin, name, 'B2B', 'Invoice', no, date, taxable, igst, cgst, sgst, cess]], left: [{ no, why }] }
function matchRowsFor(period) {
  const rows = [], left = [];
  const inPeriod = date => String(date || '') >= period.from && String(date || '').slice(0, 10) <= period.to;
  const add = (gstin, name, no, date, taxable, igst, cgst, sgst, label) => {
    const number = String(no || '').trim(), g = String(gstin || '').trim().toUpperCase();
    if (!g) return left.push({ no: label || number || '(no number)', why: 'the supplier has no GSTIN' });
    if (!number) return left.push({ no: label || '(no number)', why: 'it has no bill number' });
    if (!matchNumberOk(number)) return left.push({ no: number, why: 'the number is longer than 16 characters or has characters other than letters, numbers, / and -' });
    rows.push([g, name || '', 'B2B', 'Invoice', number, matchDate(date), money2(taxable), money2(igst), money2(cgst), money2(sgst), '']);
  };
  (typeof purchases !== 'undefined' ? purchases : []).filter(b => inPeriod(b.billDate)).forEach(b => {
    const s = typeof supplierById === 'function' ? supplierById(b.supplierId) : null;
    add(s?.gstin, s?.name || b.supplierName, b.billNo, b.billDate, b.taxable, b.igst, b.cgst, b.sgst);
  });
  (typeof expenses !== 'undefined' ? expenses : []).filter(x => inPeriod(x.date) && x.gstin && expenseGst(x) > 0).forEach(x => {
    add(x.gstin, x.paidTo || x.category, x.billNo, x.date, x.taxable, x.igst, x.cgst, x.sgst, `${x.category} ${dt(x.date)}`);
  });
  return { rows, left };
}

const matchXml = text => String(text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// Puts a value into a cell that the template already has (an empty styled cell, such as <c r="A6" s="4"/>).
function matchPut(xml, ref, value, isNumber) {
  const cell = new RegExp(`<c r="${ref}"( s="\\d+")?\\s*/>`);
  if (!cell.test(xml)) return xml;
  return xml.replace(cell, (all, style) => (isNumber ? `<c r="${ref}"${style || ''}><v>${Number(value).toFixed(2)}</v></c>` : `<c r="${ref}"${style || ''} t="inlineStr"><is><t xml:space="preserve">${matchXml(value)}</t></is></c>`));
}

async function matchBuildFile(period) {
  const gstin = String(S?.seller?.gstin || '').trim().toUpperCase();
  if (!gstin) throw new Error('Add your GSTIN in Seller Info first: the tool needs it.');
  const { rows } = matchRowsFor(period);
  if (!rows.length) throw new Error('There are no purchase bills with a supplier GSTIN in this period.');
  if (rows.length > MATCH_MAX_ROWS) throw new Error(`The tool's template holds ${MATCH_MAX_ROWS} documents at most. Choose a shorter period.`);
  const reply = await fetch(MATCH_TEMPLATE);
  if (!reply.ok) throw new Error('The GST purchase register template is missing from the app files.');
  const zip = await JSZip.loadAsync(await reply.arrayBuffer());
  const sheetName = 'xl/worksheets/sheet2.xml';
  let xml = await zip.file(sheetName).async('string');
  xml = matchPut(xml, 'C1', gstin);
  xml = matchPut(xml, 'C2', String(S?.seller?.name || ''));
  xml = matchPut(xml, 'E1', period.fy);
  xml = matchPut(xml, 'E2', period.name);
  rows.forEach((r, i) => {
    const n = i + 6;
    ['A', 'B', 'C', 'D', 'E', 'F'].forEach((col, k) => { xml = matchPut(xml, `${col}${n}`, r[k]); });
    ['G', 'H', 'I', 'J'].forEach((col, k) => { xml = matchPut(xml, `${col}${n}`, r[6 + k], true); });
  });
  zip.file(sheetName, xml);
  const blob = await zip.generateAsync({ type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  return { blob, count: rows.length, name: `PurchaseRegister_${period.fy}_${period.name.replace(/[^A-Za-z]+/g, '-')}.xlsx` };
}

/* ---------- the box on the Purchases page ---------- */
function matchBoxHTML() {
  if (typeof GSTR2B_VISIBLE !== 'undefined' && !GSTR2B_VISIBLE) return '';   // hidden for now (see gstr-more.js)
  try {
    const periods = matchPeriodList();
    if (!periods.some(p => p.id === matchPeriod)) matchPeriod = periods[1]?.id || periods[0].id;   // the month just ended
    const period = matchPeriodById(matchPeriod), info = matchRowsFor(period);
    return `<details class="rp-card purchase-match" data-match-box ${matchOpen ? 'open' : ''}><summary><b>Check your bills against GSTR-2B</b> <span class="text-muted">· with the government's free Matching Offline Tool</span></summary>
      <p class="form-text mt-2">GST credit is allowed only if the supplier has reported your bill and it shows in your <b>GSTR-2B</b>. To check, download your GSTR-2B for the month from the GST portal (Returns Dashboard, GSTR-2B, Download, JSON), and open it in the <b>Matching Offline Tool</b> (gst.gov.in, Downloads, Offline Tools). In the tool, click <b>Import Excel/CSV</b> and choose the file made here. The tool then shows which bills are matched, partly matched or missing. InvoiceGen never sees your GSTR-2B file.</p>
      <div class="d-flex flex-wrap gap-2 align-items-center">
        <select class="form-select form-select-sm" style="max-width:340px" data-match-period aria-label="Month or quarter">${periods.map(p => `<option value="${p.id}" ${p.id === matchPeriod ? 'selected' : ''}>${esc(p.label)}</option>`).join('')}</select>
        <button type="button" class="btn btn-sm btn-primary" data-match-download ${info.rows.length ? '' : 'disabled'}>Download purchase register (Excel)</button>
        <span class="form-text m-0"><b>${info.rows.length}</b> bill${info.rows.length === 1 ? '' : 's'} ready${info.left.length ? ` · <b>${info.left.length}</b> left out` : ''}</span>
      </div>
      ${info.left.length ? `<ul class="form-text mt-2 mb-0">${info.left.slice(0, 8).map(l => `<li>${esc(l.no)}: ${esc(l.why)}.</li>`).join('')}${info.left.length > 8 ? `<li>and ${info.left.length - 8} more.</li>` : ''}</ul>` : ''}
      <p class="form-text mt-2 mb-0">Included: purchase bills and expense bills that have the supplier's GSTIN and a bill number. Not included: credit notes from suppliers (add them in the tool's template if you have them), and bills without a supplier GSTIN, which give no credit.</p>
    </details>`;
  } catch (error) { return ''; }
}
document.addEventListener('toggle', e => { if (e.target?.matches?.('[data-match-box]')) matchOpen = e.target.open; }, true);
document.addEventListener('change', e => {
  if (!e.target?.matches?.('[data-match-period]')) return;
  matchPeriod = e.target.value; matchOpen = true;
  openEditor(edSec === 'gstr' ? 'gstr' : 'purchases');
});
document.addEventListener('click', async e => {
  const button = e.target?.closest?.('[data-match-download]');
  if (!button) return;
  button.disabled = true;
  try {
    const period = matchPeriodById(matchPeriod);
    const file = await matchBuildFile(period);
    downloadBlob(file.blob, file.name);
    showToast(`Purchase register for ${period.label} saved (${file.count} bill${file.count === 1 ? '' : 's'}). Import it in the Matching Offline Tool.`, { type: 'success', duration: 8000 });
  } catch (error) { showToast(error.message || 'Could not make the purchase register.', { type: 'error', duration: 8000 }); }
  finally { button.disabled = false; }
});
