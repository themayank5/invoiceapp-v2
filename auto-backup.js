/* Automatic backup copy to a second folder.
   The user picks a folder once (a pen drive, an external disk, or a OneDrive / Google Drive folder on the computer).
   While the app is open it saves a backup file into that folder by itself, every day, 3, 7, 15 or 30 days, and keeps only the
   newest copies. Nothing leaves the computer except into the folder the user chose.
   Limits: it only runs while the app is open; the browser asks for permission again after it was closed (one click);
   locked copies (a choice made on the card, apart from the manual backup tick) need the password once each time the app is
   opened, because the password is never stored. The app never opens a window by itself for it: a notice at the top says it is
   waiting, with "Enter password" and "Skip this time". */
const AUTO_BACKUP_KEY = 'automatic-backup-directory';                          // where the folder is remembered (same store as the data folder)
const AUTO_BACKUP_FILE = /^invoice-backup-auto-\d{4}-\d{2}-\d{2}-\d{4}\.(zip|igbackup)$/;   // only files with this name are ever deleted
const AUTO_BACKUP_DAYS = [[1, 'Every day'], [3, 'Every 3 days'], [7, 'Every 7 days'], [15, 'Every 15 days'], [30, 'Every 30 days']];
const AUTO_BACKUP_KEEP = [5, 10, 20];
let autoBackupRunning = false;
let autoBackupSessionPassword = '';       // kept in memory only, for this session
let autoBackupProblem = '';               // the last problem, shown on the page
let autoBackupNeedsPermission = false;    // the browser wants a click before the folder can be used again
let autoBackupNotice = '';                // 'permission' | 'password' | 'problem' | ''
let autoBackupNoticeHidden = false;       // "Not now" / "Skip this time": no notice again until the app is opened again

/* ---------- the remembered folder (same browser store as the data folder, another key) ---------- */
async function autoBackupStore(mode, work) {
  const database = await openCsvHandleDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(CSV_HANDLE_STORE, mode);
    const request = work(transaction.objectStore(CSV_HANDLE_STORE));
    transaction.oncomplete = () => { database.close(); resolve(request ? request.result : undefined); };
    transaction.onerror = transaction.onabort = () => { database.close(); reject(transaction.error || new Error('Could not use the saved backup folder.')); };
  });
}
const autoBackupGetHandle = () => autoBackupStore('readonly', store => store.get(AUTO_BACKUP_KEY)).then(handle => handle || null).catch(() => null);
const autoBackupSetHandle = handle => autoBackupStore('readwrite', store => store.put(handle, AUTO_BACKUP_KEY));
const autoBackupForgetHandle = () => autoBackupStore('readwrite', store => store.delete(AUTO_BACKUP_KEY)).catch(() => {});

/* ---------- when a copy is due ---------- */
function autoBackupDue() {
  if (!backupMeta.autoOn || !backupMeta.autoFolderName) return false;   // switched off, or no folder chosen yet
  if (!backupMeta.lastAuto) return true;
  return Date.now() - new Date(backupMeta.lastAuto).getTime() >= backupMeta.autoDays * 86400000 - 3600000;   // an hour of slack, so "every day" is not missed by minutes
}
const autoBackupAvailable = () => typeof window.showDirectoryPicker === 'function' && backupDatabaseConnected() && !sampleModeOn();
const autoBackupLastText = () => {
  if (!backupMeta.lastAuto) return 'No copy has been saved yet.';
  const when = new Date(backupMeta.lastAuto).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const days = backupDaysSince(backupMeta.lastAuto);
  return `Last copy: ${when} (${days <= 0 ? 'today' : days === 1 ? '1 day ago' : `${days} days ago`}).`;
};

/* ---------- saving a copy ---------- */
async function autoBackupPrune(directory) {
  const names = [];
  for await (const [name, entry] of directory.entries()) if (entry.kind === 'file' && AUTO_BACKUP_FILE.test(name)) names.push(name);
  names.sort();   // the names hold the date and time, so the oldest come first
  for (const name of names.slice(0, Math.max(0, names.length - backupMeta.autoKeep))) {
    try { await directory.removeEntry(name); } catch { /* in use or already gone: leave it */ }
  }
}

// manual: pressed by the user (so the browser may ask for permission and the password window may open).
async function autoBackupRun({ manual = false } = {}) {
  if (autoBackupRunning) return false;
  if (!autoBackupAvailable()) return false;
  if (!manual && backupMeta.autoLock && !autoBackupSessionPassword) {   // locked copies need the password: say so quietly, never open a window by itself
    if (autoBackupNotice !== 'password') { autoBackupNotice = 'password'; renderAutoBackupBox(); updateAutoBackupNotice(); }
    return false;
  }
  autoBackupRunning = true;
  autoBackupProblem = '';
  renderAutoBackupBox();
  try {
    const directory = await autoBackupGetHandle();
    if (!directory) { backupMeta.autoFolderName = ''; saveBackupMeta(); autoBackupProblem = 'The backup folder is not set. Choose a folder.'; return false; }
    let permission = await directory.queryPermission({ mode: 'readwrite' });
    if (permission !== 'granted' && manual) permission = await directory.requestPermission({ mode: 'readwrite' });   // allowed: it follows a click
    if (permission !== 'granted') { autoBackupNeedsPermission = true; autoBackupNotice = 'permission'; return false; }
    autoBackupNeedsPermission = false;

    let password = '';
    if (backupMeta.autoLock) {   // here only when the user pressed a button (manual), so a window may open
      password = autoBackupSessionPassword;
      if (!password) {
        const asked = await askBackupPassword({ title: 'Lock the automatic backups with a password', text: 'This password is used for the automatic copies until you close the app. It is not saved, so you will be asked again next time.', button: 'OK', confirm: true });
        if (asked === null) { autoBackupNotice = 'password'; return false; }
        password = autoBackupSessionPassword = asked;
      }
    }

    const { blob, ext } = await makeBackupFile(password);
    const name = backupFileName('invoice-backup-auto', ext);
    const handle = await directory.getFileHandle(name, { create: true });
    const writable = await handle.createWritable();
    try { await writable.write(blob); await writable.close(); } catch (error) { try { await writable.abort(); } catch { /* closed */ } throw error; }
    if ((await handle.getFile()).size !== blob.size) throw new Error('The copy was written, but it is not the right size.');   // read it back: never trust a copy that was not checked
    await autoBackupPrune(directory);

    backupMeta.lastAuto = new Date().toISOString();
    backupMeta.lastBackup = backupMeta.lastAuto;   // a copy in the folder is a backup: the reminder can rest
    backupMeta.snoozeUntil = null;
    backupMeta.autoFolderName = directory.name;
    saveBackupMeta();
    autoBackupNotice = '';
    updateBackupReminder();
    if (typeof updateBackupHero === 'function') updateBackupHero();
    if (manual) showToast(`Backup copy saved in the folder “${directory.name}”.`, { type: 'success' });
    return true;
  } catch (error) {
    console.error('Automatic backup failed.', error);
    autoBackupProblem = error?.name === 'NotFoundError' || error?.name === 'NotAllowedError' || error?.name === 'InvalidStateError'
      ? 'The backup folder could not be reached. If it is on a pen drive or disk, plug it in. No copy was saved.'
      : `No copy was saved: ${error?.message || 'something went wrong'}`;
    autoBackupNotice = 'problem';
    return false;
  } finally {
    autoBackupRunning = false;
    renderAutoBackupBox();
    updateAutoBackupNotice();
  }
}

/* ---------- choosing and stopping ---------- */
async function autoBackupChooseFolder() {
  if (typeof window.showDirectoryPicker !== 'function') { showToast('This browser cannot save to a folder. Use Chrome or Edge.', { type: 'error' }); return; }
  let directory;
  try { directory = await window.showDirectoryPicker({ id: 'invoicegen-backup-copy', mode: 'readwrite', startIn: 'documents' }); }
  catch (error) { if (error?.name !== 'AbortError') showToast(error?.message || 'Could not open that folder.', { type: 'error' }); return; }
  try {   // not the data folder, and not a folder inside it: a backup next to the data it protects is no protection
    if (csvDirectoryHandle && (await directory.isSameEntry(csvDirectoryHandle) || await csvDirectoryHandle.resolve(directory))) {
      showToast('Choose a different folder: the backups cannot go in your data folder.', { type: 'error', duration: 8000 });
      return;
    }
  } catch { /* cannot compare: carry on */ }
  await autoBackupSetHandle(directory);
  backupMeta.autoOn = true;
  backupMeta.autoFolderName = directory.name;
  backupMeta.lastAuto = null;
  saveBackupMeta();
  autoBackupNoticeHidden = false;
  autoBackupSessionPassword = '';
  await autoBackupRun({ manual: true });
}

// "Remove folder": forgets the folder and switches automatic backup off.
async function autoBackupStop() {
  await autoBackupForgetHandle();
  backupMeta.autoOn = false;
  backupMeta.autoFolderName = '';
  backupMeta.lastAuto = null;
  saveBackupMeta();
  autoBackupProblem = '';
  autoBackupNotice = '';
  autoBackupSessionPassword = '';
  updateAutoBackupNotice();
  renderAutoBackupBox();
}

/* ---------- the card on the Backup & Restore page ---------- */
const AUTO_ICON = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M12 11v5"/><path d="M9.5 13.5L12 16l2.5-2.5"/></svg>';
// "Normal" or "Locked": asked when the folder is chosen, changeable here. Apart from the manual backup tick on purpose:
// a pen drive that is carried around needs a different level of protection than a file downloaded to the computer.
function autoBackupLockChoiceHTML() {
  const tile = (value, title, text) => `<label class="backup-auto-choice"><input type="radio" class="form-check-input" name="autoLock" value="${value}" data-auto-lock ${(value === 'locked') === backupMeta.autoLock ? 'checked' : ''}><strong>${title}</strong><small>${text}</small></label>`;
  return `<div class="backup-auto-tiles">
    ${tile('normal', 'Normal copies', 'No password. Fully automatic.')}
    ${tile('locked', 'Locked copies', 'Safer on a pen drive that is carried around. The password is asked once each time you open the app.')}</div>`;
}
const AUTO_FOLDER_ICON = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>';
async function renderAutoBackupBox() {
  const box = document.getElementById('autoBackupBox');
  if (!box) return;
  // the top row: the icon, the title with its status label, and the switch (with its words) on the right
  const top = (pillClass, pillText, switchOn = null) => `<div class="backup-auto-top"><div class="backup-auto-icon" aria-hidden="true">${AUTO_ICON}</div>
    <div class="backup-auto-title"><h2>Automatic copy to another folder</h2>${pillText ? `<span class="backup-pill is-${pillClass}">${pillText}</span>` : ''}</div>
    ${switchOn === null ? '' : `<label class="backup-auto-switch"><span>${switchOn ? 'Automatic backup is on' : 'Automatic backup is off'}</span><input class="form-check-input" type="checkbox" role="switch" data-auto-switch ${switchOn ? 'checked' : ''}></label>`}</div>`;
  const intro = '<p class="backup-auto-intro">Never forget a backup: choose a folder once and the app saves a backup copy into it by itself while it is open. Pick a folder on another drive, such as a pen drive, an external disk, or a OneDrive or Google Drive folder on this computer. The copies cannot go in your data folder.</p>';
  let html;
  if (typeof window.showDirectoryPicker !== 'function') {
    html = `${top()}<p class="backup-auto-intro">This needs Chrome or Edge on a computer.</p>`;
  } else if (sampleModeOn()) {
    html = `${top()}<p class="backup-auto-intro">Not available while the sample data is connected.</p>`;
  } else if (!backupDatabaseConnected()) {
    html = `${top()}<p class="backup-auto-intro">Connect the database first.</p>`;
  } else {
    const directory = await autoBackupGetHandle();
    if (!backupMeta.autoOn) {   // switched off: nothing runs; a chosen folder is kept for when it is switched on again
      html = `${top('off', 'Off', false)}${intro}
        ${directory ? `<div class="backup-auto-folder-row"><span class="backup-auto-folder-icon">${AUTO_FOLDER_ICON}</span><span>Folder:</span> <strong>${esc(directory.name)}</strong></div><p class="backup-note">The chosen folder is kept for when you turn automatic backup on again.</p>` : ''}`;
    } else if (!directory) {   // switched on, but no folder yet
      html = `${top('due', 'Needs a folder', true)}
        <div class="backup-auto-grid">
          <div class="backup-auto-panel"><h3>Backup folder</h3>${intro}
            ${autoBackupProblem ? `<p class="backup-auto-problem">${esc(autoBackupProblem)}</p>` : ''}
            <div class="backup-auto-actions"><button type="button" class="btn btn-primary" data-auto-choose>Choose backup folder</button></div></div>
          <div class="backup-auto-panel"><h3>Kind of copies</h3>${autoBackupLockChoiceHTML()}</div>
        </div>`;
    } else {
      let permission = 'granted';
      try { permission = await directory.queryPermission({ mode: 'readwrite' }); } catch { /* ignore */ }
      autoBackupNeedsPermission = permission !== 'granted';
      const waitingForPassword = backupMeta.autoLock && !autoBackupSessionPassword && autoBackupNotice === 'password';
      html = `${top(autoBackupProblem ? 'none' : autoBackupNeedsPermission || waitingForPassword ? 'due' : 'ok', autoBackupProblem ? 'Problem' : autoBackupNeedsPermission ? 'Needs permission' : waitingForPassword ? 'Waiting for password' : 'On', true)}
        <div class="backup-auto-grid">
          <div class="backup-auto-panel"><h3>Backup folder</h3>
            <div class="backup-auto-folder-row"><span class="backup-auto-folder-icon">${AUTO_FOLDER_ICON}</span><strong>${esc(directory.name)}</strong></div>
            <p class="backup-auto-last">${esc(autoBackupLastText())}</p>
            ${autoBackupProblem ? `<p class="backup-auto-problem">${esc(autoBackupProblem)}</p>` : ''}
            ${autoBackupNeedsPermission ? '<p class="backup-auto-problem is-soft">The browser needs your OK before the app can use this folder again. Press Allow access.</p>' : ''}
            ${!autoBackupNeedsPermission && waitingForPassword ? '<p class="backup-auto-problem is-soft">Automatic backup is waiting for your password. Press Enter password.</p>' : ''}
            <div class="backup-auto-actions">
              ${autoBackupNeedsPermission ? '<button type="button" class="btn btn-primary" data-auto-now>Allow access</button>' : waitingForPassword ? '<button type="button" class="btn btn-primary" data-auto-now>Enter password</button>' : '<button type="button" class="btn btn-primary" data-auto-now>Copy now</button>'}
              <button type="button" class="btn btn-outline-secondary" data-auto-choose>Change folder</button>
              <button type="button" class="btn btn-outline-danger" data-auto-stop>Remove folder</button>
            </div></div>
          <div class="backup-auto-panel"><h3>Kind of copies</h3>${autoBackupLockChoiceHTML()}
            <div class="backup-auto-settings">
              <label><span>Save a copy</span><select class="form-select form-select-sm" data-auto-days aria-label="How often">${AUTO_BACKUP_DAYS.map(([value, label]) => `<option value="${value}" ${value === backupMeta.autoDays ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
              <label><span>Keep the newest</span><select class="form-select form-select-sm" data-auto-keep aria-label="How many copies to keep">${AUTO_BACKUP_KEEP.map(value => `<option value="${value}" ${value === backupMeta.autoKeep ? 'selected' : ''}>${value} copies</option>`).join('')}</select></label>
            </div></div>
        </div>
        <p class="backup-note"><span>Only the copies this app made are ever removed from this folder.</span> <span>Copies are saved only while the app is open.</span> <span>If a copy cannot be saved, you will see a reminder at the top.</span></p>`;
    }
  }
  box.innerHTML = html;
  if (typeof syncBackupReminderCard === 'function') syncBackupReminderCard();   // the reminder setting follows the switch
}

/* ---------- the notice at the top of the app ---------- */
function updateAutoBackupNotice() {
  const bar = document.getElementById('autoBackupNotice');
  if (!bar) return;
  const show = autoBackupNotice && !autoBackupNoticeHidden && backupMeta.autoOn && autoBackupAvailable() && edSec !== 'backup';
  bar.hidden = !show;
  if (!show) return;
  document.getElementById('autoBackupNoticeText').textContent = autoBackupNotice === 'permission'
    ? `Automatic backup: allow access to the folder “${backupMeta.autoFolderName || 'you chose'}” so copies can be saved.`
    : autoBackupNotice === 'password' ? 'Automatic backup is waiting for your password.'
    : `Automatic backup: ${autoBackupProblem}`;
  bar.querySelector('[data-auto-now]').textContent = autoBackupNotice === 'permission' ? 'Allow access' : autoBackupNotice === 'password' ? 'Enter password' : 'Try again';
  bar.querySelector('[data-auto-later]').textContent = autoBackupNotice === 'password' ? 'Skip this time' : 'Not now';
}

document.addEventListener('click', event => {
  if (event.target.closest('[data-auto-choose]')) { autoBackupChooseFolder(); return; }
  if (event.target.closest('[data-auto-now]')) { autoBackupRun({ manual: true }); return; }
  if (event.target.closest('[data-auto-stop]')) { autoBackupStop(); return; }
  if (event.target.closest('[data-auto-later]')) { autoBackupNoticeHidden = true; updateAutoBackupNotice(); }
});
document.addEventListener('change', async event => {
  if (!event.target.matches?.('[data-auto-switch]')) return;
  backupMeta.autoOn = event.target.checked;
  autoBackupNoticeHidden = false;
  if (!backupMeta.autoOn) { autoBackupNotice = ''; autoBackupProblem = ''; autoBackupSessionPassword = ''; }
  saveBackupMeta();
  await renderAutoBackupBox();
  updateAutoBackupNotice();
  if (backupMeta.autoOn && backupMeta.autoFolderName && autoBackupDue()) autoBackupRun({ manual: true });   // switched on again with a folder already chosen: catch up now (this click lets the browser ask for permission)
});
document.addEventListener('change', event => {
  if (!event.target.matches?.('[data-auto-lock]')) return;
  backupMeta.autoLock = event.target.value === 'locked';
  if (!backupMeta.autoLock) { autoBackupSessionPassword = ''; if (autoBackupNotice === 'password') autoBackupNotice = ''; }
  saveBackupMeta();
  renderAutoBackupBox();
  updateAutoBackupNotice();
});
document.addEventListener('change', event => {
  if (event.target.matches?.('[data-auto-days]')) { backupMeta.autoDays = Number(event.target.value); saveBackupMeta(); }
  else if (event.target.matches?.('[data-auto-keep]')) { backupMeta.autoKeep = Number(event.target.value); saveBackupMeta(); }
});

/* ---------- the clock: while the app is open, check now and then ---------- */
async function autoBackupTick() {
  if (autoBackupRunning || backupBusy > 0 || !autoBackupDue() || !autoBackupAvailable()) return;
  if (document.querySelector('dialog[open]')) return;   // a window is open: do not interrupt
  await autoBackupRun({ manual: false });
}
setInterval(autoBackupTick, 60 * 1000);
setTimeout(autoBackupTick, 6000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) setTimeout(autoBackupTick, 1500); });
