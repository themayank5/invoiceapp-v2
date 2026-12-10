/* Edit log (Rule 56 of the CGST Rules): when records are kept electronically, "a log of every entry edited or deleted shall be maintained".
   Every time a list is saved (invoices, customers, items, suppliers, purchases, stock-ins, expenses, payments, seller / bank / terms profiles)
   the old and the new list are compared and one row per added, edited or deleted record is added to audit-log.csv in the data folder.
   The file is only ever added to: nothing in the app edits or deletes its rows, and a backup restore adds a row instead of replacing it.
   A failure here never stops a save: it is only noted in the console.
   Loaded after expenses.js and before app.js — it only declares things; app.js globals are used when it runs. */

const AUDIT_FILE = 'audit-log.csv';
const AUDIT_HEADERS = ['time', 'record_type', 'action', 'record', 'what_changed', 'old_value', 'new_value'];
let auditHandle = null;
let auditQueue = Promise.resolve();   // rows are written one batch at a time, in order

const auditCell = v => { const text = String(v ?? '').replace(/\r?\n/g, ' '); const safe = /^[=+\-@]/.test(text) ? `'${text}` : text; return /[",]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe; };
const auditLine = row => row.map(auditCell).join(',');
const auditShort = v => { if (v === null || v === undefined) return ''; const text = typeof v === 'object' ? JSON.stringify(v) : String(v); return text.length > 120 ? `${text.slice(0, 117)}...` : text; };

async function connectAuditFile(directory) {
  auditHandle = null;
  if (!directory) return;
  try {
    const handle = await directory.getFileHandle(AUDIT_FILE, { create: true });
    const text = await (await handle.getFile()).text();
    if (!text.trim()) await writeFileBytes(handle, `﻿${AUDIT_HEADERS.join(',')}\r\n`);
    auditHandle = handle;
  } catch (error) { console.warn('Could not open audit-log.csv.', error); }
}
function disconnectAuditFile() { auditHandle = null; }

// Adds rows to the end of the file. [type, action, record, what, old, new]
function auditWrite(rows) {
  if (!auditHandle || !rows.length) return auditQueue;
  const handle = auditHandle, time = new Date().toISOString();
  auditQueue = auditQueue.then(async () => {
    const old = await (await handle.getFile()).text();
    const body = rows.map(r => auditLine([time, ...r.map(auditShort)])).join('\r\n');
    await writeFileBytes(handle, `${old}${old && !old.endsWith('\n') ? '\r\n' : ''}${body}\r\n`);
  }).catch(error => console.warn('Could not write the edit log.', error));
  return auditQueue;
}

// Compares an old and a new list and logs what changed.
//   type: what the records are ("Customer"); keyOf: a record's identity; labelOf: how a person recognises it; fields: [[title, getter]] that are compared
function auditChanges(type, oldList, newList, keyOf, labelOf, fields) {
  try {
    if (!auditHandle) return;
    const before = new Map((oldList || []).map(r => [keyOf(r), r])), after = new Map((newList || []).map(r => [keyOf(r), r]));
    const rows = [];
    before.forEach((r, key) => {
      const now = after.get(key);
      if (!now) { rows.push([type, 'Deleted', labelOf(r), '', '', '']); return; }
      if (now === r) return;
      fields.forEach(([title, get]) => { const a = auditShort(get(r)), b = auditShort(get(now)); if (a !== b) rows.push([type, 'Edited', labelOf(now), title, a, b]); });
    });
    after.forEach((r, key) => { if (!before.has(key)) rows.push([type, 'Added', labelOf(r), '', '', '']); });
    auditWrite(rows);
  } catch (error) { console.warn('Could not compare records for the edit log.', error); }
}

const auditObjectFields = (sample, skip = []) => Object.keys(sample || {}).filter(k => !skip.includes(k)).map(k => [k, r => r?.[k]]);
const AUDIT_SKIP = ['logo', 'sig', 'snapshot', 'created'];
// every plain field of a record, taken from both lists so that a new field is noticed too
function auditAutoFields(oldList, newList, skip = AUDIT_SKIP) {
  const keys = new Set();
  [...(oldList || []).slice(0, 50), ...(newList || []).slice(0, 50)].forEach(r => Object.keys(r || {}).forEach(k => { if (!skip.includes(k)) keys.add(k); }));
  return [...keys].map(k => [k, r => r?.[k]]);
}
function auditList(type, oldList, newList, keyOf, labelOf, skip) {
  if (!auditHandle) return;
  auditChanges(type, oldList, newList, keyOf, labelOf, auditAutoFields(oldList, newList, skip));
}

// Invoices and notes: the picture of the whole document is compared as one thing.
function auditInvoices(oldList, newList) {
  if (!auditHandle) return;
  const snap = r => JSON.stringify(r?.snapshot ?? null);
  const fields = [['status', r => r.status], ['invoice no', r => r.invoiceNo], ['date', r => r.invoiceDate], ['customer', r => r.customerName], ['total', r => r.total], ['document contents', r => (snap(r).length + ':' + snap(r).split('').reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 0))]];
  auditChanges('Invoice / note', oldList, newList, r => `${r.invoiceNo}|${r.status === 'creditnote' || r.status === 'debitnote' ? r.status : 'inv'}`, r => `${r.invoiceNo} (${r.customerName || 'no customer'})`, fields);
}

async function addAuditFileToZip(zip) {
  if (auditHandle) zip.file(`csv/${AUDIT_FILE}`, await (await auditHandle.getFile()).text());
}
// A restore never replaces the log: it adds a row that says the data was restored.
async function restoreAuditFileFromZip() {
  auditWrite([['Backup', 'Restored', 'All data files', 'data restored from a backup file', '', '']]);
}
