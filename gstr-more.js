/* The other tabs of the GST Return page. GSTR-1 is in gstr1.js and GSTR-3B in gstr3b.js. Here: GSTR-2B check, IFF, CMP-08, GSTR-4, GSTR-9 and
   GST registers. Each one that is not built yet shows a "coming soon" page: what the return is, who files it, what InvoiceGen will do and when.
   Order of work: regular and quarterly filers first (GSTR-2B check, IFF, registers), then composition sellers (CMP-08, GSTR-4), then GSTR-9.
   To build one, replace its entry in GSTR_MORE (status 'soon' -> a page function) and push it to GSTR_TABS as gstr3b.js does.
   Loaded after gstr3b.js and before app.js; app.js globals are used when it runs. */

// GSTR-3B and the GSTR-2B check are built, but hidden for now: the tab says "soon" and shows only the card. Set these to true to show them again.
const GSTR3B_VISIBLE = false;
const GSTR2B_VISIBLE = false;

const GSTR_MORE = [
  { key: 'gstr2b', name: 'GSTR-2B check', status: 'soon',
    what: 'GSTR-2B is the list of your purchases that the government makes for you from your suppliers\' returns. Your GST credit depends on a bill being in it.',
    who: 'Every regular and quarterly filer who claims GST credit.',
    will: 'Make your purchase bills into the government\'s Matching Offline Tool format, so the tool can show which bills are matched, partly matched or missing.' },
  { key: 'iff', name: 'IFF', status: 'soon',
    what: 'The Invoice Furnishing Facility: an optional file of your B2B invoices and notes for the first and second month of a quarter, so your buyers can claim credit early.',
    who: 'Quarterly (QRMP) filers who want their buyers to get credit before the quarter ends. Due on the 13th, and it cannot be filed late.',
    will: 'Make the same B2B and credit note sections as GSTR-1 for one month of the quarter, ready to upload, with a check for problems. The limit is ₹50 lakh of invoices a month.' },
  { key: 'cmp08', name: 'CMP-08', status: 'soon', who_tag: 'composition',
    what: 'The quarterly payment form of a composition seller. It pays the small percentage of turnover (1% for most traders).',
    who: 'Composition scheme sellers. Due on the 18th of the month after each quarter.',
    will: 'Add up the quarter\'s turnover from your bills of supply, work out the tax at the composition rate, and show the figures to type into the form.' },
  { key: 'gstr4', name: 'GSTR-4', status: 'soon', who_tag: 'composition',
    what: 'The yearly return of a composition seller: the year\'s sales, purchases under reverse charge and tax paid.',
    who: 'Composition scheme sellers. Usually due by 30 June after the financial year.',
    will: 'Make the year\'s summary from your bills of supply and CMP-08 payments.' },
  { key: 'gstr9', name: 'GSTR-9', status: 'later',
    what: 'The yearly return of a regular seller: the whole year\'s sales and credit in one place, matched with the monthly returns.',
    who: 'Regular sellers above ₹2 crore turnover (optional below). GSTR-9C, the reconciliation, is for above ₹5 crore.',
    will: 'Make a year summary from your invoices and purchases. This needs the credit side of GSTR-3B first, so it comes later.' },
  { key: 'registers', name: 'GST registers', status: 'soon',
    what: 'The books a GST officer can ask to see: a sales register, a purchase register, a stock register, and credit and tax paid (Section 35 and Rule 56).',
    who: 'Every registered seller.',
    will: 'Print or save as PDF a register for any period, so you can show it on request.' }
];

const GSTR_STATUS = { built: ['Built', '#dcfce7', '#166534'], partial: ['Partly built', '#dbeafe', '#1e40af'], soon: ['Coming soon', '#fef9c3', '#854d0e'], later: ['Later', '#e2e8f0', '#475569'] };

function gstrComingHTML(t) {
  const [label, bg, fg] = GSTR_STATUS[t.status] || GSTR_STATUS.soon;
  const row = (title, text) => `<div class="gstr-more-row"><div class="gstr-more-label">${title}</div><div>${esc(text)}</div></div>`;
  return `<div class="rp-card gstr-more-card"><div class="rp-card-head"><strong>${esc(t.name)}</strong><span class="dash-chip" style="background:${bg};color:${fg}">${label}</span></div>
    ${row('What it is', t.what)}${row('Who files it', t.who)}${row('What InvoiceGen will do', t.will)}
    ${t.note ? `<div class="form-text mt-2">${esc(t.note)}</div>` : t.status === 'built' ? '' : '<div class="form-text mt-2">This tab is not built yet. Nothing here to fill in.</div>'}</div>`;
}

// GSTR-2B check: the purchase register export already exists (matching.js); it is shown here as well as on the Purchase Bills page.
function gstr2bTabHTML() {
  const t = GSTR_MORE.find(x => x.key === 'gstr2b');
  matchOpen = true;
  return `${gstrComingHTML(t)}${GSTR2B_VISIBLE && typeof matchBoxHTML === 'function' ? matchBoxHTML() : ''}`;
}

// The same card for the two returns that already have pages (gstr1.js, gstr3b.js): shown at the top of their tabs.
const GSTR_OWN = {
  gstr1: { name: 'GSTR-1', status: 'built',
    what: 'The return of everything you sold in the month (or quarter): sales to businesses, large and small consumer sales, credit and debit notes, nil-rated and exempt sales, the HSN summary and the invoice numbers you used.',
    who: 'Every regular seller. Monthly filers file it by the 11th of the next month; quarterly (QRMP) filers by the 13th after the quarter.',
    will: 'Work out every section from your saved invoices and notes, find problems before you file (a missing HSN, a wrong GSTIN, a number gap), and make the file in the format of the government\'s offline tool. You upload it on the GST portal and file there. A filed month can be locked.' },
  gstr3b: { name: 'GSTR-3B', status: GSTR3B_VISIBLE ? 'partial' : 'soon',
    what: 'The monthly summary return: your sales, your GST credit on purchases, and the tax you pay. On the portal the sales part is filled from the GSTR-1 you filed, and the credit part from GSTR-2B.',
    who: 'Every regular seller. Due on the 20th of the next month for monthly filers; quarterly filers file it for the quarter on the 22nd or 24th, depending on the state.',
    will: 'Give a check sheet of the sales side (tables 3.1 and 3.2) from your invoices, so you can compare it with what the portal filled in and see any difference.',
    ...(GSTR3B_VISIBLE ? { note: 'Built: the sales side as a check sheet. Not built yet: the credit side (table 4), reverse charge, interest and late fee, and the tax payment. The "GST position" figures elsewhere in the app are only an estimate.' } : {}) }
};
Object.entries(GSTR_OWN).forEach(([key, info]) => {
  const tab = GSTR_TABS.find(([k]) => k === key);
  if (!tab) return;
  const original = tab[2];
  if (key === 'gstr3b' && !GSTR3B_VISIBLE) {   // hidden for now: only the card, and "soon" on the tab
    tab[1] = 'GSTR-3B <span class="gstr-soon">soon</span>';
    tab[2] = () => gstrComingHTML(info);
    return;
  }
  tab[2] = () => `${gstrComingHTML(info)}${original()}`;   // the card first, then the page as it was
});

GSTR_MORE.forEach(t => {
  const tag = t.status === 'soon' || t.status === 'later' ? ` <span class="gstr-soon">${t.status === 'later' ? 'later' : 'soon'}</span>` : '';
  GSTR_TABS.push([t.key, `${t.name}${tag}`, t.key === 'gstr2b' ? () => gstr2bTabHTML() : () => gstrComingHTML(t)]);
});

// The tabs are re-drawn on every click, which puts a scrolled row back at the start: bring the chosen tab into view again.
document.addEventListener('click', e => {
  if (!e.target.closest?.('[data-gstr-tab]')) return;
  setTimeout(() => document.querySelector('.gstr-tabs .archive-tab.is-active')?.scrollIntoView({ inline: 'center', block: 'nearest' }), 60);
});
