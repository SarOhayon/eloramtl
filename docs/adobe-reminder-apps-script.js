// ─────────────────────────────────────────────────────────────────────────────
// Elora MTL · "Adobe Reminder Email" Apps Script (leasing@eloramtl.com)
// Drop-in replacement for sendDueReminders_ : reminders now go out through the
// website (one template, logged in the admin) and obey the admin's On/Off switch.
//
// 1. Add these two lines to your existing CONFIG object (values from the admin:
//    Automatic emails → Adobe e-signature reminder → "Connect the Google script"):
//
//      BACKEND_URL: 'https://YOUR-SITE/api/adobe-reminder',
//      BACKEND_KEY: 'PASTE-THE-KEY-HERE',
//
// 2. Replace your whole sendDueReminders_ function with the one below.
//    Everything else (Gmail parsing, logging in "Sent", Team View update) stays.
//
// TEST_MODE in the script no longer matters for reminders: the admin's Test mode
// (Automatic emails) decides. While it's on, reminders go to the website's leasing
// inbox, except to the test addresses listed there.
// ─────────────────────────────────────────────────────────────────────────────

function sendDueReminders_() {
  var sheet = SpreadsheetApp.openById(CONFIG.SHEET_ID || '1uaO7_JkjSTKitVUPiM_K6_ohGFK0ipUcfcjQUwGsUPo').getSheetByName('Sent');
  if (!sheet || sheet.getLastRow() < 2) return;

  // Fail safe: no answer from the website → send nothing, rows stay "Pending" for the next run.
  var enabled;
  try {
    var check = UrlFetchApp.fetch(CONFIG.BACKEND_URL, {
      method: 'get',
      headers: { Authorization: 'Bearer ' + CONFIG.BACKEND_KEY },
      muteHttpExceptions: true,
    });
    if (check.getResponseCode() !== 200) {
      console.warn('Adobe reminder: website answered ' + check.getResponseCode() + ', nothing sent. ' + check.getContentText());
      return;
    }
    enabled = JSON.parse(check.getContentText()).enabled === true;
  } catch (err) {
    console.warn('Adobe reminder: website unreachable, nothing sent. ' + err);
    return;
  }

  var values = sheet.getDataRange().getValues();
  var head = values[0].map(function (h) { return String(h).trim().toLowerCase(); });
  var col = function (name) {
    var i = head.indexOf(name.toLowerCase());
    if (i < 0) throw new Error('Column "' + name + '" not found in the Sent tab.');
    return i;
  };
  var C = {
    email: col('Tenant email'), doc: col('Document'), due: col('Reminder due'), status: col('Status'),
    sentAt: col('Reminder sent at'), name: col('Tenant name'), unit: col('Unit'),
  };
  var now = new Date();
  var TOO_LATE_MS = 3 * 60 * 60 * 1000;

  for (var r = 1; r < values.length; r++) {
    var row = values[r];
    if (String(row[C.status]).trim() !== 'Pending') continue;
    var due = row[C.due] instanceof Date ? row[C.due] : new Date(row[C.due]);
    if (isNaN(due.getTime()) || due > now) continue;
    var setStatus = function (text, sentAt) {
      sheet.getRange(r + 1, C.status + 1).setValue(text);
      if (sentAt) sheet.getRange(r + 1, C.sentAt + 1).setValue(sentAt);
    };

    if (now.getTime() - due.getTime() > TOO_LATE_MS) { setStatus('Skipped (found too late for a reminder)'); continue; }
    if (!enabled) { setStatus('Skipped (turned off in admin)'); continue; }

    try {
      var res = UrlFetchApp.fetch(CONFIG.BACKEND_URL, {
        method: 'post',
        contentType: 'application/json',
        headers: { Authorization: 'Bearer ' + CONFIG.BACKEND_KEY },
        payload: JSON.stringify({
          to: String(row[C.email]).trim(),
          name: String(row[C.name] || '').trim(),
          unit: String(row[C.unit] || '').trim(),
          document: String(row[C.doc] || '').trim(),
        }),
        muteHttpExceptions: true,
      });
      var code = res.getResponseCode();
      var out = {};
      try { out = JSON.parse(res.getContentText()); } catch (e) {}
      if (code === 200 && out.ok) setStatus(out.redirected ? 'Sent (Test mode: went to ' + out.sentTo + ')' : 'Sent', new Date());
      else if (out.skipped) setStatus('Skipped (turned off in admin)');
      else if (code === 400) setStatus('Failed (email address not valid)');
      else console.warn('Adobe reminder for row ' + (r + 1) + ' not sent yet (' + code + '): ' + res.getContentText()); // stays Pending, retried next run
    } catch (err) {
      console.warn('Adobe reminder: website unreachable for row ' + (r + 1) + ', will retry. ' + err); // stays Pending
    }
  }
}
