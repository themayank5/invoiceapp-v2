/* Dashboard: the first page of the left menu (section id "home"). One screen that says how the business is doing and what needs doing next.
   Sections: 1 Today, 2 This month, 3 Needs attention, 4 Money to collect and to pay, 5 Due dates, 6 Sales and purchases (charts),
   7 Recent invoices and payments, 8 Data and backup (the Quick actions section was removed at the owner's request).
   The sales, GST, purchase, expense and profit figures come from the Reports code itself (window.dashboardBridge, in app.js), so this page and
   Reports always show the same numbers. Loaded after matching.js and before app.js; app.js globals are used when it runs. */

const DASH_AGEING = [['nodue', 'No due date', '#94a3b8'], ['current', 'Not yet due', '#22c55e'], ['d30', '1–30 days late', '#eab308'], ['d60', '31–60 days late', '#f97316'], ['d90', '61–90 days late', '#ef4444'], ['d90p', 'Over 90 days late', '#991b1b']];
const DASH_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const dashGo = (target, text, cls = 'btn-outline-primary') => `<button type="button" class="btn btn-sm ${cls}" data-dash-go="${esc(target)}">${text}</button>`;
const dashDays = (iso, add) => { const d = new Date(`${iso}T00:00:00`); d.setDate(d.getDate() + add); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
// A change chip: "▲ 24%" in green when the change is good and red when it is bad (for costs, up is bad). Says nothing when there is nothing to compare with.
function dashChip(now, before, higherIsBetter = true) {
  if (!(Math.abs(before) > 0.005)) return '<span class="dash-chip is-flat">—</span>';
  const pct = (now - before) / Math.abs(before) * 100;
  if (Math.abs(pct) < 0.5) return '<span class="dash-chip is-flat">no change</span>';
  const good = (pct > 0) === higherIsBetter;
  return `<span class="dash-chip ${good ? 'is-up' : 'is-down'}">${pct > 0 ? '▲' : '▼'} ${Math.abs(Math.round(pct)).toLocaleString('en-IN')}%</span>`;
}
// One figure: a small label, a big value, and a line under it. Click it to open the report behind it.
const dashMetric = (label, value, sub, go, valueCls = '') => `<div class="dash-metric ${go ? 'dash-click' : ''}" ${go ? `data-dash-go="${esc(go)}" role="button" tabindex="0"` : ''}><span class="dash-metric-label">${label}</span><span class="dash-metric-value ${valueCls}">${value}</span><span class="dash-metric-sub">${sub}</span></div>`;

/* ---------- the period dropdowns of sections 1 and 2 ---------- */
// Each period is compared with the one before it over the SAME number of days (this month so far against the same days of last month),
// so a month that is only half over is not shown as a fall.
const DASH_RANGES = [['today', 'Today'], ['week', 'This week'], ['month', 'This month'], ['m3', 'Last 3 months'], ['m6', 'Last 6 months'], ['y1', 'Last 12 months']];
let dashRanges = { a: 'today', b: 'month', c: 'month', d: 'month', e: 'm6', f: 'fy' };   // the first section starts on Today and the second on This month each time the app is opened; a choice lasts only while the app stays open
try { localStorage.removeItem('invoicegen_dashboard_ranges'); } catch { /* storage blocked */ }
const dashIso = (y, m, d) => `${y}-${dashPad(m)}-${dashPad(d)}`;
function dashShiftMonths(iso, n) {   // the same day n months later (earlier if n < 0), the last day of the month if it has no such day
  const [y, m, d] = iso.split('-').map(Number), first = new Date(y, m - 1 + n, 1), last = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  return dashIso(first.getFullYear(), first.getMonth() + 1, Math.min(d, last));
}
function dashRange(key) {
  const t = todayISO(), firstOfMonth = `${t.slice(0, 8)}01`, label = (DASH_RANGES.find(r => r[0] === key) || DASH_RANGES[0])[1];
  if (key === 'all') return { key, label: 'All time', from: '', to: '', prevFrom: '', prevTo: '', than: '' };
  if (key === 'week') { const dow = (new Date(`${t}T00:00:00`).getDay() + 6) % 7, from = dashDays(t, -dow); return { key, label, from, to: t, prevFrom: dashDays(from, -7), prevTo: dashDays(t, -7), than: 'the same days last week' }; }
  if (key === 'month') return { key, label, from: firstOfMonth, to: t, prevFrom: dashShiftMonths(firstOfMonth, -1), prevTo: dashShiftMonths(t, -1), than: 'the same days last month' };
  const n = { m3: 3, m6: 6, y1: 12 }[key];
  if (n) { const from = dashShiftMonths(firstOfMonth, -(n - 1)); return { key, label, from, to: t, prevFrom: dashShiftMonths(from, -n), prevTo: dashShiftMonths(t, -n), than: `the previous ${n} months` }; }
  return { key: 'today', label: 'Today', from: t, to: t, prevFrom: dashDays(t, -1), prevTo: dashDays(t, -1), than: 'yesterday' };
}
const dashRangeText = r => (r.key === 'all' ? 'every invoice' : r.from === r.to ? dt(r.from) : `${dt(r.from)} to ${dt(r.to)}`);
const DASH_CHART_RANGES = [['week', 'This week'], ['month', 'This month'], ['m3', 'Last 3 months'], ['m6', 'Last 6 months'], ['y1', 'Last 12 months']];
const DASH_TOP_RANGES = [['month', 'This month'], ['m3', 'Last 3 months'], ['m6', 'Last 6 months'], ['y1', 'Last 12 months'], ['fy', 'This financial year'], ['all', 'All time']];
function dashRangeSelect(slot, opts = false) {   // opts: true = the usual periods plus All time; or a list of [key, label]
  const list = Array.isArray(opts) ? opts : opts ? [...DASH_RANGES, ['all', 'All time']] : DASH_RANGES;
  return `<label class="dash-range-pick"><span class="archive-filter-label">Period</span> <select class="form-select form-select-sm archive-range-select" data-dash-range="${slot}" aria-label="Period">${list.map(([k, l]) => `<option value="${k}" ${dashRanges[slot] === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>`;
}
function dashRerender() {
  const top = document.scrollingElement?.scrollTop || 0;
  openEditor('home');
  requestAnimationFrame(() => { if (document.scrollingElement) document.scrollingElement.scrollTop = top; });
}
document.addEventListener('click', e => {   // "show all time" under Money to collect / Money to pay
  const set = e.target?.closest?.('[data-dash-set]');
  if (!set) return;
  const [slot, key] = set.dataset.dashSet.split(':');
  dashRanges[slot] = key;
  dashRerender();
});
document.addEventListener('change', e => {
  const sel = e.target?.closest?.('[data-dash-range]');
  if (!sel) return;
  dashRanges[sel.dataset.dashRange] = sel.value;
  const top = document.scrollingElement?.scrollTop || 0;
  openEditor('home');
  requestAnimationFrame(() => { if (document.scrollingElement) document.scrollingElement.scrollTop = top; });
});

/* ---------- 1. Today (or this week ... last 12 months) ---------- */
function dashPeriodMoney(from, to) {   // money received and paid out between two dates
  const inR = d => String(d || '').slice(0, 10) >= from && String(d || '').slice(0, 10) <= to;
  const got = (typeof payments !== 'undefined' ? payments : []).filter(p => inR(p.date) && p.mode !== CREDIT_PAY_MODE[0] && +p.amount > 0);
  const byMode = new Map();
  got.forEach(p => byMode.set(p.mode, money2((byMode.get(p.mode) || 0) + money2(p.amount))));
  const spentExp = money2((typeof expenses !== 'undefined' ? expenses : []).filter(x => inR(x.date)).reduce((a, x) => a + x.total, 0));
  const paidSup = money2((typeof purchases !== 'undefined' ? purchases : []).flatMap(b => b.payments || []).filter(p => inR(p.date)).reduce((a, p) => a + money2(p.amount), 0));
  return { collected: money2(got.reduce((a, p) => a + money2(p.amount), 0)), byMode, spentExp, paidSup, out: money2(spentExp + paidSup) };
}
function dashToday() {
  const r = dashRange(dashRanges.a), b = window.dashboardBridge, today = r.key === 'today';
  const now = b.figures(r.from, r.to), before = b.figures(r.prevFrom, r.prevTo), m = dashPeriodMoney(r.from, r.to);
  const modes = [...m.byMode.entries()].sort((x, y) => y[1] - x[1]).map(([k, v]) => `${esc((PAYMENT_MODES.find(x => x[0] === k) || [0, k])[1])} ${rs(v)}`);
  const modeText = modes.length > 2 ? `<span title="${modes.join(' · ')}">${modes.slice(0, 2).join(' · ')} · +${modes.length - 2} more</span>` : modes.join(' · ');   // two modes are enough to read at a glance
  const outText = m.out ? `${m.spentExp ? `Expenses ${rs(m.spentExp)}` : ''}${m.spentExp && m.paidSup ? ' · ' : ''}${m.paidSup ? `Suppliers ${rs(m.paidSup)}` : ''}` : 'nothing paid out';
  return `<section class="dash-card"><div class="dash-card-head"><div><h3 class="dash-card-title">${esc(r.label)}</h3><span class="dash-card-date">${esc(dashRangeText(r))}</span></div>${dashRangeSelect('a')}</div>
    <div class="dash-metrics dash-metrics-4">
      ${dashMetric('Sales', rs(now.sales), `${dashChip(now.sales, before.sales)} <span>with GST</span>`, 'report:sales', 'is-hero')}
      ${dashMetric('Invoices', String(now.invoices), now.invoices ? dashChip(now.invoices, before.invoices) : `<span>none ${today ? 'yet' : 'in this period'}</span>`, 'archive:saved')}
      ${dashMetric('Money received', rs(m.collected), modeText || '<span>nothing received</span>', 'report:daybook')}
      ${dashMetric('Money paid out', rs(m.out), outText, 'expenses')}
    </div>
    <div class="dash-card-foot">Arrows compare with ${esc(r.than)}. Sales are after credit notes.</div></section>`;
}

/* ---------- 2. This month (or any other period) ---------- */
function dashMonth() {
  const r = dashRange(dashRanges.b), b = window.dashboardBridge;
  const now = b.figures(r.from, r.to), before = b.figures(r.prevFrom, r.prevTo), gst = businessTaxMode() === 'gst';
  const profit = now.profit === null ? '' : dashMetric('Profit (estimate)', rs(now.profit), `${dashChip(now.profit, before.profit ?? 0)} <span>${now.profit < 0 ? 'a loss so far' : 'after cost of goods and expenses'}</span>`, 'report:pl', now.profit < 0 ? 'is-bad' : 'is-good');
  return `<section class="dash-card"><div class="dash-card-head"><div><h3 class="dash-card-title">${esc(r.label)}</h3><span class="dash-card-date">${esc(dashRangeText(r))}</span></div>${dashRangeSelect('b')}</div>
    <div class="dash-metrics dash-metrics-3">
      ${dashMetric('Sales', rs(now.sales), `${dashChip(now.sales, before.sales)} <span>${now.invoices} invoice${now.invoices === 1 ? '' : 's'}</span>`, 'report:sales')}
      ${gst ? dashMetric('GST collected', rs(now.gst), `${dashChip(now.gst, before.gst)} <span>on your sales</span>`, 'report:gst') : ''}
      ${dashMetric('Purchases', rs(now.purchases), `${dashChip(now.purchases, before.purchases, false)} <span>bills from suppliers</span>`, 'purchases')}
      ${dashMetric('Expenses', rs(now.expenses), `${dashChip(now.expenses, before.expenses, false)} <span>rent, salaries, bills</span>`, 'expenses')}
      ${profit}
      ${gst ? dashMetric('GST position (estimate)', rs(now.gstPosition), `<span>${now.gstPosition < 0 ? 'credit to carry forward' : 'to pay, before checking GSTR-2B'}</span>`, 'report:gstpay') : ''}
    </div>
    <div class="dash-card-foot">Arrows compare with ${esc(r.than)}. For costs, a fall is shown in green.</div></section>`;
}

/* ---------- 3. Needs your attention ---------- */
function dashAttention() {
  const b = window.dashboardBridge, items = [], t = todayISO();
  // n: the number shown in the badge; title: what it is; detail: one line of what to do or how much
  const add = (level, n, title, detail, go, label = 'Open') => items.push({ level, n, title, detail, go, label });
  const plural = (n, one, many) => (n === 1 ? one : many);
  const rd = b.receivables();
  if (rd.totals.overdueCount) add('bad', rd.totals.overdueCount, plural(rd.totals.overdueCount, 'Invoice overdue', 'Invoices overdue'), `Customers owe you ${rs(rd.totals.overdue)} past the due date`, 'report:receivables');
  if (rd.totals.soonCount) add('warn', rd.totals.soonCount, plural(rd.totals.soonCount, 'Invoice due soon', 'Invoices due soon'), `${rs(rd.totals.soon)} comes due in the next few days`, 'report:receivables');
  const bills = (typeof purchases !== 'undefined' ? purchases : []).map(bill => ({ bill, st: billPayState(bill) })).filter(x => x.st.due > 0);
  const lateBills = bills.filter(x => x.st.overdue), weekEnd = dashDays(t, 7);
  const soonBills = bills.filter(x => !x.st.overdue && x.bill.dueDate && x.bill.dueDate <= weekEnd);
  if (lateBills.length) add('bad', lateBills.length, plural(lateBills.length, 'Supplier bill overdue', 'Supplier bills overdue'), `You owe ${rs(money2(lateBills.reduce((a, x) => a + x.st.due, 0)))}`, 'purchases');
  if (soonBills.length) add('warn', soonBills.length, plural(soonBills.length, 'Supplier bill due this week', 'Supplier bills due this week'), `${rs(money2(soonBills.reduce((a, x) => a + x.st.due, 0)))} to pay`, 'purchases');
  if (b.ewayOn() && typeof ewayTabEntries === 'function') {
    const recent = ewayTabEntries('needed', r => String(r.invoiceDate || '').slice(0, 10) >= dashDays(t, -15)).length;
    if (recent) add('warn', recent, plural(recent, 'E-way bill to check', 'E-way bills to check'), 'Invoices over ₹50,000 with goods, from the last 15 days, with no e-way bill number saved', 'archive:eway');
  }
  if (businessTaxMode() === 'gst' && typeof gstr1PeriodList === 'function') {
    try {
      const periods = gstr1PeriodList(), period = periods[1] || periods[0];
      if (period && !gstr1Settings.filed.includes(period.id)) {
        const data = gstr1Data(period, '');
        const errors = data.empty ? 0 : data.problems.filter(p => p.level === 'error').length;
        if (errors) add('bad', errors, `GSTR-1 for ${period.label}`, `${plural(errors, 'Problem', 'Problems')} to fix before you file it`, 'gstr', 'Fix');
        else if (!data.empty) add('info', '✓', `GSTR-1 for ${period.label}`, 'Ready to check, and not marked as filed yet', 'gstr');
      }
    } catch (error) { /* the GST return page shows its own problems */ }
  }
  const drafts = archivedInvoices.filter(r => r.status === 'draft' && r.snapshot?.docType !== 'quotation').length;
  const quotes = archivedInvoices.filter(r => r.status === 'quotation').length;
  if (drafts) add('info', drafts, plural(drafts, 'Draft invoice', 'Draft invoices'), 'Started but not finished', 'archive:draft');
  if (quotes) add('info', quotes, plural(quotes, 'Open quotation', 'Open quotations'), 'Not turned into an invoice yet', 'archive:quotation');
  const low = b.lowStock();
  if (low) add('warn', low, plural(low, 'Item low on stock', 'Items low on stock'), 'Low or out of stock: check before you sell', 'items');
  const scroll = items.length > 5;
  const rows = items.map(i => `<li class="is-${i.level}"><span class="dash-attn-badge">${esc(String(i.n))}</span><div class="dash-attn-main"><span class="dash-attn-title">${esc(i.title)}</span><span class="dash-attn-detail">${esc(i.detail)}</span></div>${dashGo(i.go, `${i.label} →`, 'dash-link')}</li>`).join('');
  return `<section class="dash-card"><div class="dash-card-head"><div><h3 class="dash-card-title">Needs your attention</h3><span class="dash-card-date">${items.length ? `${items.length} thing${items.length === 1 ? '' : 's'} to look at${scroll ? ' · scroll for more' : ''}` : 'all clear'}</span></div></div>
    ${items.length ? `<div class="${scroll ? 'dash-attn-scroll' : ''}" ${scroll ? 'tabindex="0" aria-label="Things that need attention, scroll for more"' : ''}><ul class="dash-attn dash-attn-2">${rows}</ul></div>`
      : '<div class="dash-empty dash-allclear"><span>✓</span> Nothing needs your attention right now.</div>'}</section>`;
}

/* ---------- 4. Money to collect and to pay ---------- */
// Two matching cards: the same shape on both sides (a big total, a three-part bar, then the five that matter most).
// The six-way "how late" split stays in Reports; here three parts are enough to decide what to do.
function dashSplit(parts) {   // parts: [[label, amount, color]]
  const total = parts.reduce((a, p) => a + p[1], 0);
  const bar = total ? parts.filter(p => p[1] > 0).map(([l, v, c]) => `<span style="width:${(v / total * 100).toFixed(2)}%;background:${c}" title="${esc(l)}: ${esc(rs(v))}"></span>`).join('') : '';
  return `<div class="dash-bar-track" role="img" aria-label="${esc(parts.map(p => `${p[0]} ${rs(p[1])}`).join(', '))}">${bar}</div>
    <div class="dash-split">${parts.map(([l, v, c]) => `<div><span class="dash-split-label"><i style="background:${c}"></i>${esc(l)}</span><b>${rs(v)}</b></div>`).join('')}</div>`;
}
const dashRow = (name, sub, amount, subBad, rank, nameHtml) => `<li class="dash-list-row">${rank ? `<span class="dash-rank">${rank}</span>` : ''}<div class="dash-list-main"><span class="dash-list-name">${nameHtml || esc(name)}</span><span class="dash-list-sub ${subBad ? 'is-bad' : ''}">${sub}</span></div><b class="dash-list-amount">${amount}</b></li>`;
function dashMoney() {
  const bridge = window.dashboardBridge;
  const rc = dashRange(dashRanges.c), rp = dashRange(dashRanges.d);
  const earlier = (amount, slot, noun) => (amount > 0.005 ? `<div class="dash-card-foot dash-earlier">${rs(amount)} more is ${noun} from before this period. <button type="button" class="btn btn-link p-0" data-dash-set="${slot}:all">Show all time</button></div>` : '');

  // ---- money to collect: unpaid invoices dated in the chosen period
  const rd = bridge.receivables(rc.from, rc.to), total = rd.totals.owed, bk = rd.buckets, sum = (...k) => money2(k.reduce((a, x) => a + bk[x].amount, 0));
  const olderOwed = rc.key === 'all' ? 0 : money2(bridge.receivables().totals.owed - total);
  const collect = `<section class="dash-card dash-money-card"><div class="dash-card-head"><div><h3 class="dash-card-title">Money to collect</h3><span class="dash-card-date">${rc.key === 'all' ? 'owed on all invoices' : `owed on invoices from ${esc(rc.label.toLowerCase())}`}</span></div><div class="dash-head-tools">${dashRangeSelect('c', true)}${dashGo('report:receivables', 'Details →', 'dash-link')}</div></div>
    ${total ? `<div class="dash-money-total">${rs(total)}</div><div class="dash-money-sub">from ${rd.people.length} customer${rd.people.length === 1 ? '' : 's'}${rd.totals.overdue ? ` · <span class="dash-late">${rs(rd.totals.overdue)} overdue</span>` : ''}</div>
      ${dashSplit([['On time', sum('nodue', 'current'), '#22c55e'], ['Late up to 60 days', sum('d30', 'd60'), '#f59e0b'], ['Late over 60 days', sum('d90', 'd90p'), '#dc2626']])}
      <div class="dash-sub">Who owes the most</div>
      <ul class="dash-list">${rd.people.slice(0, 5).map(p => dashRow(p.name, p.overdue ? `${rs(p.overdue)} overdue` : 'not yet due', rs(p.owed), Boolean(p.overdue))).join('')}</ul>`
      : `<div class="dash-empty">Nobody owes you money on invoices ${rc.key === 'all' ? '' : 'in this period'}.</div>`}${earlier(olderOwed, 'c', 'still owed')}</section>`;

  // ---- money to pay: unpaid supplier bills dated in the chosen period
  const t = todayISO(), weekEnd = dashDays(t, 7);
  const inR = (d, r) => !r.from || (String(d || '').slice(0, 10) >= r.from && String(d || '').slice(0, 10) <= r.to);
  const allBills = (typeof purchases !== 'undefined' ? purchases : []).map(bill => ({ bill, st: billPayState(bill) })).filter(x => x.st.due > 0);
  const allChallans = (typeof supplies !== 'undefined' ? supplies : []).filter(s => !supplyIsBilled(s)).map(s => ({ s, st: supplyPayState(s) })).filter(x => x.st.due > 0);
  const bills = allBills.filter(x => inR(x.bill.billDate, rp)), challans = allChallans.filter(x => inR(x.s.date, rp));
  const challanDue = money2(challans.reduce((a, x) => a + x.st.due, 0));
  const owed = money2(bills.reduce((a, x) => a + x.st.due, 0) + challanDue);
  const olderPay = rp.key === 'all' ? 0 : money2(allBills.reduce((a, x) => a + x.st.due, 0) + allChallans.reduce((a, x) => a + x.st.due, 0) - owed);
  const late = money2(bills.filter(x => x.st.overdue).reduce((a, x) => a + x.st.due, 0));
  const soon = money2(bills.filter(x => !x.st.overdue && x.bill.dueDate && x.bill.dueDate <= weekEnd).reduce((a, x) => a + x.st.due, 0));
  const later = money2(owed - late - soon);
  const supplierName = bill => (typeof supplierById === 'function' && supplierById(bill.supplierId)?.name) || bill.supplierName || 'Supplier';
  const order = x => (x.st.overdue ? 0 : x.bill.dueDate ? 1 : 2) * 1e12 + (x.bill.dueDate ? Date.parse(x.bill.dueDate) : 9e11);
  const suppliers_ = new Set([...bills.map(x => x.bill.supplierId), ...challans.map(x => x.s.supplierId)]).size;
  const pay = `<section class="dash-card dash-money-card"><div class="dash-card-head"><div><h3 class="dash-card-title">Money to pay</h3><span class="dash-card-date">${rp.key === 'all' ? 'owed on all bills' : `owed on bills from ${esc(rp.label.toLowerCase())}`}</span></div><div class="dash-head-tools">${dashRangeSelect('d', true)}${dashGo('purchases', 'Open bills →', 'dash-link')}</div></div>
    ${owed ? `<div class="dash-money-total">${rs(owed)}</div><div class="dash-money-sub">to ${suppliers_} supplier${suppliers_ === 1 ? '' : 's'}${late ? ` · <span class="dash-late">${rs(late)} overdue</span>` : ''}</div>
      ${dashSplit([['Overdue', late, '#dc2626'], ['Due this week', soon, '#f59e0b'], ['Later', later, '#22c55e']])}
      <div class="dash-sub">Next to pay</div>
      ${bills.length ? `<ul class="dash-list">${bills.sort((a, b) => order(a) - order(b)).slice(0, 5).map(x => dashRow(supplierName(x.bill), `${esc(x.bill.billNo || 'Bill')} · ${x.st.overdue ? `${x.st.daysLate} day${x.st.daysLate === 1 ? '' : 's'} overdue` : x.bill.dueDate ? `due ${esc(dt(x.bill.dueDate))}` : 'no due date'}`, rs(x.st.due), x.st.overdue)).join('')}</ul>` : '<div class="dash-empty">No unpaid bills, only challans.</div>'}
      ${challans.length ? `<div class="dash-card-foot">Includes ${rs(challanDue)} on ${challans.length} challan${challans.length === 1 ? '' : 's'} not billed yet.</div>` : ''}`
      : `<div class="dash-empty">You owe nothing on bills ${rp.key === 'all' ? '' : 'in this period'}.</div>`}${earlier(olderPay, 'd', 'still unpaid')}</section>`;
  return `<div class="dash-two">${collect}${pay}</div>`;
}

/* ---------- 5. Due dates ---------- */
// Usual due dates (CGST Rules 59-61, Notifications 83/2020 and 82/2020; they can be changed by notification, so the page says "usually").
// Quarterly GSTR-3B: the 22nd for the first group of states and the 24th for the rest.
const DASH_GROUP_22 = ['22', '23', '24', '26', '27', '29', '30', '31', '32', '33', '34', '35', '36', '37'];
const dashPad = n => String(n).padStart(2, '0');
function dashDueDate(period, form) {
  const [y, m] = period.to.slice(0, 7).split('-').map(Number), ny = m === 12 ? y + 1 : y, nm = m === 12 ? 1 : m + 1;
  const monthly = gstr1Settings.frequency !== 'quarterly';
  const state = String(S?.seller?.state || '');
  const day = form === 'GSTR-1' ? (monthly ? 11 : 13) : (monthly ? 20 : (DASH_GROUP_22.includes(state) ? 22 : 24));
  return `${ny}-${dashPad(nm)}-${dashPad(day)}`;
}
function dashDays_(iso) { const t = todayISO(); return Math.round((Date.parse(iso) - Date.parse(t)) / 86400000); }
function dashDueTag(iso, done) {
  if (done) return '<span class="due-tag is-soon" style="background:#dcfce7;color:#166534">Marked as filed</span>';
  const left = dashDays_(iso);
  if (left < 0) return `<span class="due-tag is-overdue">${-left} day${left === -1 ? '' : 's'} late</span>`;
  if (left === 0) return '<span class="due-tag is-soon">Due today</span>';
  if (left <= 5) return `<span class="due-tag is-soon">In ${left} day${left === 1 ? '' : 's'}</span>`;
  return `<span class="text-muted">In ${left} days</span>`;
}
function dashDueDates() {
  const head = (note) => `<div class="dash-card-head"><div><h3 class="dash-card-title">Due dates</h3><span class="dash-card-date">${note}</span></div></div>`;
  if (businessTaxMode() !== 'gst') return `<section class="dash-card">${head('your tax type')}<div class="dash-empty">${isComposition(S.seller) ? 'A composition seller pays tax with CMP-08 (usually due on the 18th of the month after each quarter) and files GSTR-4 once a year (usually by 30 June).' : 'Your tax type has no GST returns to file.'}</div></section>`;
  const periods = gstr1PeriodList(), ended = periods[1] || periods[0], current = periods[1] ? periods[0] : null;
  const row = (form, period, tab, note = '') => {
    const due = dashDueDate(period, form), filed = form === 'GSTR-1' && gstr1Settings.filed.includes(period.id);
    return `<li class="dash-list-row"><div class="dash-list-main"><span class="dash-list-name">${form} <span class="text-muted fw-normal">for ${esc(period.label)}</span></span><span class="dash-list-sub">due ${esc(dt(due))}${note}</span></div><span class="dash-due-state">${dashDueTag(due, filed)}</span>${dashGo(tab, 'Open →', 'dash-link')}</li>`;
  };
  const rows = [row('GSTR-1', ended, 'gstr1'), row('GSTR-3B', ended, 'gstr3b', ' · filing is not tracked here'), current ? row('GSTR-1', current, 'gstr1') : '', current ? row('GSTR-3B', current, 'gstr3b') : ''].join('');
  const quarterly = gstr1Settings.frequency === 'quarterly';
  return `<section class="dash-card">${head('usually; dates can change, check the GST portal')}<ul class="dash-list">${rows}</ul>
    <div class="dash-card-foot">${quarterly ? 'Quarterly (QRMP): the tax for the first two months is paid by challan PMT-06 by the 25th of the next month. GSTR-3B for the quarter is due on the 22nd or the 24th depending on your state.' : 'Monthly filing. Late filing has a daily fee and interest on the tax. A month with no sales still needs a nil return.'}</div></section>`;
}

/* ---------- 6. Sales and purchases (charts) ---------- */
const dashShort = v => { const n = Math.abs(v), sign = v < 0 ? '-' : ''; if (n >= 1e7) return `${sign}₹${+(n / 1e7).toFixed(2)}Cr`; if (n >= 1e5) return `${sign}₹${+(n / 1e5).toFixed(2)}L`; if (n >= 1e3) return `${sign}₹${+(n / 1e3).toFixed(1)}K`; return `${sign}₹${Math.round(n)}`; };
// The bars of the chart: one per day for "this week" and "this month", one per calendar month for the longer periods.
function dashBuckets(key) {
  const b = window.dashboardBridge, t = todayISO(), out = [];
  const dayName = d => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(`${d}T00:00:00`).getDay()];
  if (key === 'week' || key === 'month') {
    const from = key === 'week' ? dashRange('week').from : `${t.slice(0, 8)}01`;
    for (let d = from; d <= t; d = dashDays(d, 1)) out.push({ from: d, to: d, label: key === 'week' ? dayName(d) : String(+d.slice(8)), name: `${dayName(d)} ${dt(d)}` });
    return out;
  }
  const n = { m3: 3, m6: 6, y1: 12 }[key] || 6;
  for (let i = n - 1; i >= 0; i--) { const [from, to] = b.month(-i); out.push({ from, to, label: DASH_MONTHS[+from.slice(5, 7) - 1].slice(0, 3), name: `${DASH_MONTHS[+from.slice(5, 7) - 1]} ${from.slice(0, 4)}` }); }
  return out;
}
function dashTopRange() {
  const b = window.dashboardBridge, key = dashRanges.f;
  if (key === 'fy') return { label: 'this financial year', bounds: b.bounds('this-fy') };
  if (key === 'all') return { label: 'all time', bounds: ['', ''] };
  const r = dashRange(key);
  return { label: r.label.toLowerCase(), bounds: [r.from, r.to] };
}
function dashCharts() {
  const b = window.dashboardBridge, key = dashRanges.e, buckets = dashBuckets(key);
  const months = buckets.map(x => { const f = b.figures(x.from, x.to); return { ...x, sales: f.sales, purchases: f.purchases }; });
  const max = Math.max(1, ...months.flatMap(m => [m.sales, m.purchases])), dense = months.length > 12;
  const bars = months.map(m => `<div class="dash-bar-group" title="${esc(`${m.name}: sales ${rs(m.sales)}, purchases ${rs(m.purchases)}`)}">
      <div class="dash-bar-pair"><span class="dash-bar is-sales" style="height:${Math.max(m.sales > 0 ? 2 : 0, m.sales / max * 100).toFixed(1)}%"><i>${m.sales > 0 && !dense ? dashShort(m.sales) : ''}</i></span><span class="dash-bar is-buy" style="height:${Math.max(m.purchases > 0 ? 2 : 0, m.purchases / max * 100).toFixed(1)}%"><i>${m.purchases > 0 && !dense ? dashShort(m.purchases) : ''}</i></span></div>
      <div class="dash-bar-label">${m.label}</div></div>`).join('');
  const total = (k) => money2(months.reduce((a, m) => a + m[k], 0));
  const periodName = (DASH_CHART_RANGES.find(r => r[0] === key) || [0, ''])[1].toLowerCase();
  const top = b.top(...dashTopRange().bounds), topName = dashTopRange().label;
  const list = (rows, subText) => rows.length ? `<ul class="dash-list">${rows.map((r, i) => dashRow(r.name, subText(r), rs(r.total), false, i + 1)).join('')}</ul>` : `<div class="dash-empty">No sales in this period.</div>`;
  return `<section class="dash-card"><div class="dash-card-head"><div><h3 class="dash-card-title">Sales and purchases</h3><span class="dash-card-date">${esc(periodName)} · sales ${rs(total('sales'))} · purchases ${rs(total('purchases'))}</span></div><div class="dash-head-tools"><span class="dash-legend"><i class="is-sales"></i>Sales <i class="is-buy"></i>Purchases</span>${dashRangeSelect('e', DASH_CHART_RANGES)}</div></div>
      <div class="dash-chart ${dense ? 'is-dense' : ''}" role="img" aria-label="Sales and purchases, ${esc(periodName)}">${bars}</div></section>
    <div class="dash-two"><section class="dash-card"><div class="dash-card-head"><div><h3 class="dash-card-title">Top customers</h3><span class="dash-card-date">${esc(topName)}</span></div><div class="dash-head-tools">${dashRangeSelect('f', DASH_TOP_RANGES)}</div></div>${list(top.customers, r => `${r.count} invoice${r.count === 1 ? '' : 's'}`)}</section>
      <section class="dash-card"><div class="dash-card-head"><div><h3 class="dash-card-title">Top items</h3><span class="dash-card-date">${esc(topName)}</span></div><div class="dash-head-tools">${dashRangeSelect('f', DASH_TOP_RANGES)}</div></div>${list(top.items, r => `${+r.qty.toFixed(2)} sold`)}</section></div>`;
}

/* ---------- 7. Recent invoices and payments ---------- */
function dashRecent() {
  const state = { paid: ['Paid', '#dcfce7', '#166534'], part: ['Part paid', '#fef9c3', '#854d0e'], notpaid: ['Not paid', '#fee2e2', '#991b1b'] };
  const last = archivedInvoices.map((r, index) => ({ r, index })).filter(x => x.r.status === 'saved').sort((a, b) => String(b.r.invoiceDate).localeCompare(String(a.r.invoiceDate)) || b.index - a.index).slice(0, 5);
  const inv = last.length ? `<ul class="dash-list">${last.map(({ r, index }) => { const st = state[invoicePaymentState(r).state] || state.notpaid; return `<li class="dash-list-row"><div class="dash-list-main"><span class="dash-list-name">${esc(r.customerName || '(no customer)')}</span><span class="dash-list-sub"><button type="button" class="btn btn-link p-0 gstr1-link" data-invoice-view="${index}">${esc(r.invoiceNo)}</button> · ${esc(dt(r.invoiceDate))}</span></div><span class="dash-chip" style="background:${st[1]};color:${st[2]}">${st[0]}</span><b class="dash-list-amount">${rs(r.total)}</b></li>`; }).join('')}</ul>` : '<div class="dash-empty">No saved invoices yet.</div>';
  const pays = (typeof payments !== 'undefined' ? payments : []).map((p, i) => ({ p, i })).filter(x => x.p.mode !== CREDIT_PAY_MODE[0] && +x.p.amount > 0).sort((a, b) => String(b.p.date).localeCompare(String(a.p.date)) || b.i - a.i).slice(0, 5);
  const modeName = m => (PAYMENT_MODES.find(x => x[0] === m) || [0, m])[1];
  const pay = pays.length ? `<ul class="dash-list">${pays.map(({ p }) => dashRow(p.customerName || '(no customer)', `${esc(p.invoiceNo)} · ${esc(dt(p.date))} · ${esc(modeName(p.mode))}`, rs(p.amount))).join('')}</ul>` : '<div class="dash-empty">No payments recorded yet.</div>';
  return `<div class="dash-two">
    <section class="dash-card"><div class="dash-card-head"><div><h3 class="dash-card-title">Recent invoices</h3><span class="dash-card-date">the last 5</span></div>${dashGo('archive:saved', 'All invoices →', 'dash-link')}</div>${inv}</section>
    <section class="dash-card"><div class="dash-card-head"><div><h3 class="dash-card-title">Payments received</h3><span class="dash-card-date">the last 5</span></div>${dashGo('report:daybook', 'Day book →', 'dash-link')}</div>${pay}</section></div>`;
}

/* ---------- 8. Quick actions ---------- */
/* ---------- 8. Data and backup ---------- */
function dashData() {
  const connected = typeof invoiceCsvHandle !== 'undefined' && Boolean(invoiceCsvHandle);
  const [state, label] = backupState();
  const days = backupMeta.lastBackup ? backupDaysSince(backupMeta.lastBackup) : null;
  const when = backupMeta.lastBackup ? `${new Date(backupMeta.lastBackup).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })} (${days <= 0 ? 'today' : `${days} day${days === 1 ? '' : 's'} ago`})` : 'never from this browser';
  const count = (list, word) => `${list.length} ${word}`;
  const n = [count(archivedInvoices.filter(r => r.status === 'saved'), 'invoices'), count(importedCustomers, 'customers'), count(catalogItems, 'items'), count(typeof suppliers !== 'undefined' ? suppliers : [], 'suppliers'), count(typeof purchases !== 'undefined' ? purchases : [], 'purchase bills'), count(typeof expenses !== 'undefined' ? expenses : [], 'expenses')];

  // Automatic backup: off, on and working, or on but waiting for something
  const autoOn = backupAutoActive();
  const every = (typeof AUTO_BACKUP_DAYS !== 'undefined' && AUTO_BACKUP_DAYS.find(x => x[0] === backupMeta.autoDays)?.[1]) || `Every ${backupMeta.autoDays || 7} days`;
  let autoHead, autoCls, autoSub;
  if (!autoOn) { autoHead = 'Off'; autoCls = 'dash-warn'; autoSub = `It saves a copy to a second folder by itself. ${dashGo('backup', 'Turn on →', 'dash-link')}`; }
  else if (autoBackupNotice === 'password') { autoHead = 'On · password needed'; autoCls = 'dash-warn'; autoSub = 'Enter the backup password once so the copies can start.'; }
  else if (autoBackupNotice === 'permission' || autoBackupNeedsPermission) { autoHead = 'On · folder needs permission'; autoCls = 'dash-warn'; autoSub = 'Open Backup &amp; Restore and allow the folder again.'; }
  else if (autoBackupProblem) { autoHead = 'On · problem'; autoCls = 'text-danger'; autoSub = esc(autoBackupProblem); }
  else if (autoBackupDue()) { autoHead = `On · ${every.toLowerCase()}`; autoCls = 'dash-warn'; autoSub = `A copy is due. ${esc(autoBackupLastText())}`; }
  else { autoHead = `On · ${every.toLowerCase()}`; autoCls = 'text-success'; autoSub = `${esc(autoBackupLastText())} Folder: ${esc(backupMeta.autoFolderName)}${backupMeta.autoLock ? ', locked with a password' : ''}.`; }

  return `<section class="dash-card"><div class="dash-card-head"><div><h3 class="dash-card-title">Data and backup</h3><span class="dash-card-date">${esc(n.join(' · '))}</span></div>${dashGo('backup', state === 'ok' ? 'Backup &amp; Restore' : 'Back up now', state === 'ok' ? 'btn-outline-primary' : 'btn-primary')}</div>
    <div class="dash-split dash-split-3"><div><span class="dash-split-label">Data folder</span><b class="${connected ? 'text-success' : 'text-danger'}">${connected ? 'Connected' : 'Not connected'}</b><small class="text-muted">${connected ? 'your CSV files are saved here' : 'connect it in Backup &amp; Restore'}</small></div>
      <div><span class="dash-split-label">Last backup</span><b class="${state === 'ok' ? 'text-success' : 'text-danger'}">${esc(label)}</b><small class="text-muted">${esc(when)}</small></div>
      <div><span class="dash-split-label">Automatic backup</span><b class="${autoCls}">${autoHead}</b><small class="text-muted">${autoSub}</small></div></div></section>`;
}

function homePageFor(sec) {
  if (sec !== 'home') return null;
  let body = '';
  for (const part of [dashToday, dashMonth, dashAttention, dashMoney, dashRecent, dashCharts, dashDueDates, dashData]) {
    try { body += part(); } catch (error) { console.error('Dashboard section failed.', part.name, error); body += `<div class="alert alert-warning" role="alert">One section of the dashboard could not be drawn. The other pages still work.</div>`; }
  }
  return { title: 'Dashboard', intro: 'Your business at a glance, and what needs doing next.', html: body };
}

document.addEventListener('click', e => {
  const go = e.target?.closest?.('[data-dash-go]');
  if (go) window.dashboardBridge?.go(go.dataset.dashGo);
});
document.addEventListener('keydown', e => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const go = e.target?.closest?.('.dash-click[data-dash-go]');
  if (go) { e.preventDefault(); window.dashboardBridge?.go(go.dataset.dashGo); }
});
