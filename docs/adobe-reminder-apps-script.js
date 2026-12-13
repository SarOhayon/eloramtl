// ─────────────────────────────────────────────────────────────────────────────
// Elora MTL · "Adobe Reminder Email" Apps Script (leasing@eloramtl.com)
// Connects the script to the website: reminders are sent by the website (same email,
// logged in the admin) and only while Automatic emails → Adobe e-signature reminder is On.
//
// 1. In CONFIG, add these two lines (values: admin → Automatic emails → step 7 →
//    "Connect the Google script"):
//
//      BACKEND_URL: 'https://YOUR-SITE/api/adobe-reminder',
//      BACKEND_KEY: 'PASTE-THE-KEY-HERE',
//
// 2. Replace the whole sendDueReminders_ function with the two functions below.
//    Nothing else changes: run(), setup(), the Gmail search, the "Sent" tab and
//    Team View all stay as they are. buildText_/buildHtml_/TEST_MODE are no longer
//    used for reminders (you can leave them).
//
// Test mode now lives in the admin (Automatic emails, top of the page): while it's on,
// reminders go to the website's leasing inbox, except to the test addresses listed there.
// Tenants get the real reminder only when it's off.
// ─────────────────────────────────────────────────────────────────────────────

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
