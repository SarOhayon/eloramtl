/**
 * Adobe renewal follow-up — runs inside the leasing@eloramtl.com Google account.
 *
 * What it does, every 5 minutes:
 *  1. Finds the "Agreement sent" emails Adobe Acrobat Sign sends you each time
 *     you send a PDF for signature.
 *  2. Logs each one (tenant, document, time sent) in the "Sent" tab of your Google Sheet, labels the
 *     Adobe email "Adobe Sent" and moves it out of the inbox.
 *     It also finds the tenant's row in "Team View" (by email, then unit, then
 *     name) and writes the send date/time in the Renewal_Sent_Date column.
 *  3. One hour after each send, asks the Elora website to email the tenant a short
 *     reminder to look for the Adobe email (and check spam/junk).
 *
 * The reminder itself (wording, design, Test mode, On/Off) lives in the website admin:
 * Automatic emails → step 7 "Adobe e-signature reminder". Every reminder shows there
 * under "Recent reminders". If the website can't be reached, nothing is sent and the
 * row stays "Pending" until the next run.
 *
 * SETUP: paste this file into script.google.com (signed in as leasing@), fill in
 * BACKEND_URL and BACKEND_KEY below, run testBackend() once to check the connection,
 * then run setup() once.
 */

// ===================== SETTINGS =====================
const CONFIG = {
  // The website (admin → Automatic emails → step 7 → "Connect the Google script")
  BACKEND_URL: 'https://claude-loving-hypatia-sxqjss.d23cpyudj3nodl.amplifyapp.com/api/adobe-reminder',
  BACKEND_KEY: 'PASTE-THE-KEY-HERE',       // "Copy the key" in the admin. Keep it private.

  DELAY_MINUTES: 60,                       // wait time after the Adobe send
  MAX_LATE_HOURS: 3,                       // never send a reminder more than 3h after it was due
  // Your own addresses: never treated as a tenant
  OWN_ADDRESSES: ['leasing@eloramtl.com', 'sarah@eloramtl.com', 'saraheloramtl@gmail.com'],
  LABEL_LOGGED: 'Adobe Sent',
  // Your existing Google Sheet: paste its full link between the quotes.
  // (The sheet must be shared with leasing@eloramtl.com as an editor.)
  SHEET_URL: 'https://docs.google.com/spreadsheets/d/1uaO7_JkjSTKitVUPiM_K6_ohGFK0ipUcfcjQUwGsUPo/edit',
  TAB_NAME: 'Sent',                        // log tab, created automatically if it doesn't exist
  // Your main tenant tab: the script fills Renewal_Sent_Date on the tenant's row
  TEAM_TAB: 'Team View',
  TEAM_HEADER_ROW: 2,                      // row that holds the column names
  DATE_COLUMN_HEADER: 'Renewal_Sent_Date',
  SEARCH_DAYS: 3,                          // how far back to look for Adobe emails
};

// ===================== SETUP (run once) =====================
function setup() {
  // Make sure the "Sent" tab exists in your sheet, with headers
  const sh = getSheet_();

  // Gmail label
  if (!GmailApp.getUserLabelByName(CONFIG.LABEL_LOGGED)) {
    GmailApp.createLabel(CONFIG.LABEL_LOGGED);
  }

  // Run every 5 minutes (remove old triggers first so there's only one)
  ScriptApp.getProjectTriggers().forEach(t => {
    if (t.getHandlerFunction() === 'run') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('run').timeBased().everyMinutes(5).create();

  Logger.log('Setup done. Writing to tab "' + sh.getName() + '" in ' + CONFIG.SHEET_URL);
}

// Run this once after pasting the address and key: it checks the website answers (sends nothing).
function testBackend() {
  const res = UrlFetchApp.fetch(CONFIG.BACKEND_URL, {
    method: 'get', headers: { Authorization: 'Bearer ' + CONFIG.BACKEND_KEY }, muteHttpExceptions: true,
  });
  if (res.getResponseCode() !== 200) {
    Logger.log('❌ The website answered ' + res.getResponseCode() + ': ' + res.getContentText() +
      '\nCheck BACKEND_URL and BACKEND_KEY (copy them again from the admin).');
    return;
  }
  const out = JSON.parse(res.getContentText());
  Logger.log('✅ Connected. Automatic reminders: ' + (out.enabled ? 'ON' : 'OFF (turned off in the admin)') +
    '. Test mode: ' + (out.testMode ? 'ON (reminders go to the leasing inbox, not tenants)' : 'OFF (tenants get the reminder)') + '.');
}

// ===================== MAIN (runs every 5 min) =====================
function run() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return;
  try {
    const sh = getSheet_();
    logNewAdobeSends_(sh);
    sendDueReminders_(sh);
  } finally {
    lock.releaseLock();
  }
}

// Step 1+2: find Adobe "Agreement sent" emails and log them
function logNewAdobeSends_(sh) {
  const label = GmailApp.getUserLabelByName(CONFIG.LABEL_LOGGED);
  const query =
    `from:(adobesign.com OR echosign.com OR adobe.com) newer_than:${CONFIG.SEARCH_DAYS}d -label:"${CONFIG.LABEL_LOGGED}"`;
  const threads = GmailApp.search(query, 0, 50);
  if (!threads.length) return;

  const knownIds = new Set(
    sh.getLastRow() > 1 ? sh.getRange(2, 9, sh.getLastRow() - 1, 1).getValues().flat() : []
  );

  threads.forEach(thread => {
    let isSendThread = false;
    thread.getMessages().forEach(msg => {
      const id = msg.getId();
      if (knownIds.has(id)) return;
      const subject = msg.getSubject() || '';
      const body = msg.getPlainBody() || '';
      if (!isAgreementSent_(subject, body)) return;
      isSendThread = true;

      const sentAt = msg.getDate();
      const tenants = extractTenantEmails_(subject + '\n' + body);
      const docName = extractDocName_(subject, body);
      const due = new Date(sentAt.getTime() + CONFIG.DELAY_MINUTES * 60000);
      const status = tenants.length ? 'Pending' : 'Needs review (no tenant email found)';

      let match;
      try {
        match = markTeamView_(tenants, docName, subject + '\n' + body, sentAt);
      } catch (e) {
        match = { text: 'Error: ' + e.message, name: '', unit: '' };
      }

      sh.appendRow([new Date(), sentAt, tenants.join(', '), docName, subject, due, status, '', id,
                    match.text, match.name, match.unit]);
      knownIds.add(id);
    });
    if (isSendThread) {
      thread.addLabel(label);
      thread.moveToArchive();   // keeps your inbox clean; find them under the "Adobe Sent" label
    }
  });
}

// Only "sent for signature" notices, not signed/viewed/declined etc.
function isAgreementSent_(subject, body) {
  const s = subject.toLowerCase();
  const exclude = /(signed|signé|completed|complété|viewed|consulté|declined|refusé|cancel|annul|bounce|expired|expiré|reminder|rappel|delegated|délégu)/;
  if (exclude.test(s)) return false;
  const include = /(sent|envoy|out for signature|for signature|pour signature)/;
  return include.test(s) || include.test(body.slice(0, 600).toLowerCase());
}

function extractTenantEmails_(text) {
  const found = text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) || [];
  const own = CONFIG.OWN_ADDRESSES.map(a => a.toLowerCase());
  const out = [];
  found.forEach(e => {
    const x = e.toLowerCase().replace(/\.$/, '');
    if (own.includes(x)) return;
    if (/(adobe|echosign|adobesign|acrobat)\./.test(x.split('@')[1])) return;
    if (!out.includes(x)) out.push(x);
  });
  return out;
}

function extractDocName_(subject, body) {
  const m = (subject + ' ' + body).match(/["“«]\s*([^"”»]{3,120})\s*["”»]/);
  if (m) return m[1].trim();
  const r = (subject + ' ' + body).match(/RENEW_[A-Za-z0-9_\-]+/);
  return r ? r[0] : '';
}

// Step 3: send reminders that are due, through the website
function sendDueReminders_(sh) {
  const last = sh.getLastRow();
  if (last < 2) return;
  const now = new Date();
  const due = sh.getRange(2, 1, last - 1, 12).getValues()
    .map((r, i) => ({ r: r, rowNum: i + 2 }))
    .filter(x => x.r[6] === 'Pending' && x.r[5] instanceof Date && x.r[5] <= now);
  if (!due.length) return;   // nothing due: don't even call the website

  // Is the automatic reminder On in the admin? No clear answer → send nothing (rows stay Pending).
  let enabled;
  try {
    const res = UrlFetchApp.fetch(CONFIG.BACKEND_URL, {
      method: 'get', headers: { Authorization: 'Bearer ' + CONFIG.BACKEND_KEY }, muteHttpExceptions: true,
    });
    if (res.getResponseCode() !== 200) {
      console.warn('Website answered ' + res.getResponseCode() + ', nothing sent: ' + res.getContentText());
      return;
    }
    enabled = JSON.parse(res.getContentText()).enabled === true;
  } catch (e) {
    console.warn('Website unreachable, nothing sent: ' + e);
    return;
  }

  due.forEach(({ r, rowNum }) => {
    const status = text => sh.getRange(rowNum, 7).setValue(text);

    // Found too late (e.g. an old Adobe email): log it, but don't send a "we just sent it" reminder
    if (now - r[5] > CONFIG.MAX_LATE_HOURS * 3600000) return status('Skipped (found too late for a reminder)');
    if (!enabled) return status('Skipped (turned off in admin)');

    const tenants = String(r[2]).split(',').map(s => s.trim()).filter(Boolean);
    if (!tenants.length) return;
    const results = tenants.map(to => postReminder_(to, String(r[10] || '').trim(), String(r[11] || '').trim(), String(r[3] || '').trim()));

    const sent = results.filter(x => x.state === 'sent');
    const retry = results.filter(x => x.state === 'retry');
    if (!sent.length && retry.length && results.every(x => x.state !== 'skipped' && x.state !== 'bad')) {
      console.warn('Row ' + rowNum + ' not sent yet, will retry: ' + retry.map(x => x.note).join('; '));
      return;   // stays Pending, tried again in 5 minutes
    }
    if (results.every(x => x.state === 'skipped')) return status('Skipped (turned off in admin)');
    if (sent.length === results.length) {
      const test = sent.filter(x => x.redirected);
      status(test.length ? 'Sent (Test mode: went to ' + test[0].sentTo + ')' : 'Sent');
    } else {
      status('Partly sent: ' + results.map(x => x.to + ' → ' + (x.state === 'sent' ? 'sent' : x.note)).join('; '));
    }
    if (sent.length) sh.getRange(rowNum, 8).setValue(new Date());
  });
}

// Asks the website to email one tenant. state: sent | skipped (turned off) | bad (address) | retry
function postReminder_(to, name, unit, documentName) {
  try {
    const res = UrlFetchApp.fetch(CONFIG.BACKEND_URL, {
      method: 'post',
      contentType: 'application/json',
      headers: { Authorization: 'Bearer ' + CONFIG.BACKEND_KEY },
      payload: JSON.stringify({ to: to, name: name, unit: unit, document: documentName }),
      muteHttpExceptions: true,
    });
    const code = res.getResponseCode();
    let out = {};
    try { out = JSON.parse(res.getContentText()); } catch (e) {}
    if (code === 200 && out.ok) return { to: to, state: 'sent', sentTo: out.sentTo, redirected: !!out.redirected };
    if (out.skipped) return { to: to, state: 'skipped', note: 'turned off in admin' };
    if (code === 400) return { to: to, state: 'bad', note: 'email address not valid' };
    return { to: to, state: 'retry', note: 'website answered ' + code + ' ' + (out.error || '') };
  } catch (e) {
    return { to: to, state: 'retry', note: 'website unreachable (' + e + ')' };
  }
}

// Finds the tenant's row in Team View and writes the send date/time in Renewal_Sent_Date.
// Match order: email -> unit number in the PDF name -> tenant name.
function markTeamView_(tenants, docName, text, sentAt) {
  const ss = SpreadsheetApp.openByUrl(CONFIG.SHEET_URL);
  const tv = ss.getSheetByName(CONFIG.TEAM_TAB);
  if (!tv) return { text: 'Not updated: tab "' + CONFIG.TEAM_TAB + '" not found', name: '', unit: '' };

  const hr = CONFIG.TEAM_HEADER_ROW;
  const lastCol = tv.getLastColumn();
  const lastRow = tv.getLastRow();
  if (lastRow <= hr) return { text: 'Not updated: no tenant rows', name: '', unit: '' };
  const headers = tv.getRange(hr, 1, 1, lastCol).getValues()[0].map(h => String(h).trim());

  const col = name => headers.findIndex(h => h.toLowerCase() === name.toLowerCase());
  const cUnit = col('Unit'), cName = col('Name'), cEmail = col('Email');
  const cDate = col(CONFIG.DATE_COLUMN_HEADER);
  if (cDate < 0) return { text: 'Not updated: column "' + CONFIG.DATE_COLUMN_HEADER + '" not found', name: '', unit: '' };

  const data = tv.getRange(hr + 1, 1, lastRow - hr, lastCol).getDisplayValues();
  const norm = s => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
  let rowIdx = -1, how = '';

  // 1) Email
  if (cEmail >= 0 && tenants.length) {
    rowIdx = data.findIndex(r => {
      const cell = norm(r[cEmail]);
      return cell && tenants.some(t => cell.indexOf(t) !== -1);
    });
    if (rowIdx >= 0) how = 'email';
  }

  // 2) Unit number from the PDF name, e.g. RENEW_2026_12_10_607_Lee
  if (rowIdx < 0 && cUnit >= 0) {
    const m = (docName + ' ' + text).match(/RENEW_\d{4}_\d{2}_\d{2}_([0-9]{3,4})/i);
    if (m) {
      const matches = data.map((r, i) => String(r[cUnit]).trim() === m[1] ? i : -1).filter(i => i >= 0);
      if (matches.length === 1) { rowIdx = matches[0]; how = 'unit ' + m[1]; }
    }
  }

  // 3) Tenant name appears in the Adobe email or PDF name
  if (rowIdx < 0 && cName >= 0) {
    const hay = norm(docName + ' ' + text);
    const matches = data.map((r, i) => {
      const n = norm(r[cName]);
      return n.length > 3 && hay.indexOf(n) !== -1 ? i : -1;
    }).filter(i => i >= 0);
    if (matches.length === 1) { rowIdx = matches[0]; how = 'name'; }
  }

  if (rowIdx < 0) return { text: 'Not found in ' + CONFIG.TEAM_TAB + ' (fill the date by hand)', name: '', unit: '' };

  const cell = tv.getRange(hr + 1 + rowIdx, cDate + 1);
  cell.setValue(sentAt).setNumberFormat('yyyy-mm-dd h:mm am/pm');
  const unit = cUnit >= 0 ? data[rowIdx][cUnit] : '';
  const name = cName >= 0 ? data[rowIdx][cName] : '';
  return { text: 'Unit ' + unit + ' (' + name + ') - matched by ' + how, name: name, unit: unit };
}

const HEADERS = ['Logged at', 'Adobe sent at', 'Tenant email', 'Document',
                 'Adobe subject', 'Reminder due', 'Status', 'Reminder sent at', 'Gmail message ID',
                 'Team View updated', 'Tenant name', 'Unit'];

function getSheet_() {
  if (!CONFIG.SHEET_URL || CONFIG.SHEET_URL.indexOf('docs.google.com') === -1) {
    throw new Error('Paste your Google Sheet link into SHEET_URL at the top of the script.');
  }
  const ss = SpreadsheetApp.openByUrl(CONFIG.SHEET_URL);
  let sh = ss.getSheetByName(CONFIG.TAB_NAME);
  if (!sh) sh = ss.insertSheet(CONFIG.TAB_NAME);
  if (sh.getLastRow() === 0) {
    sh.appendRow(HEADERS);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, HEADERS.length).setFontWeight('bold');
  } else if (sh.getRange(1, 9).getValue() !== 'Gmail message ID') {
    throw new Error('The "' + CONFIG.TAB_NAME + '" tab already has other columns. ' +
      'Rename that tab or set TAB_NAME to a new name (e.g. "Adobe Sent").');
  } else if (sh.getRange(1, HEADERS.length).getValue() !== HEADERS[HEADERS.length - 1]) {
    sh.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]).setFontWeight('bold');  // add new columns
  }
  return sh;
}

// Optional: turn everything off
function stopAutomation() {
  ScriptApp.getProjectTriggers().forEach(t => ScriptApp.deleteTrigger(t));
  Logger.log('Automation stopped.');
}
