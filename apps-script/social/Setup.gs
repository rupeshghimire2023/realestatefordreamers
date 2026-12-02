/**
 * Menu, one-time setup and spreadsheet helpers.
 */

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('Social posts')
    .addItem('Make drafts now', 'makeDrafts')
    .addItem('Re-make image for selected row', 'remakeSelectedImage')
    .addItem('Post selected row now', 'postSelectedRowNow')
    .addSeparator()
    .addItem('Make sample cards', 'makeSampleCards')
    .addItem('Check setup', 'checkSetup')
    .addToUi();
}

/**
 * Run once from the editor. Safe to run again: it only adds what's missing
 * (and re-creates the two automatic triggers).
 */
function setup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  ss.setSpreadsheetTimeZone(Session.getScriptTimeZone());
  ensurePostsSheet_(ss);
  ensureTopicsSheet_(ss);
  ensureSettingsSheet_(ss);
  removeEmptyDefaultSheet_(ss);
  imagesFolder_();
  installTriggers_();
  const designs = ensureCardDesigns_();
  say_([
    'Setup is done.',
    'Card designs: ' + designs.getUrl(),
    '',
    'Next: fill in "Brokerage phone" in the Settings tab, run "Make sample cards" from the Social posts menu, then connect Facebook and Instagram (README step 5).'
  ].join('\n'));
}

function installTriggers_() {
  const handlers = ['makeDrafts', 'publishDue'];
  ScriptApp.getProjectTriggers().forEach(trigger => {
    if (handlers.indexOf(trigger.getHandlerFunction()) !== -1) ScriptApp.deleteTrigger(trigger);
  });
  // Thursday morning: drafts for the coming week, so there's time to approve them.
  ScriptApp.newTrigger('makeDrafts').timeBased().onWeekDay(ScriptApp.WeekDay.THURSDAY).atHour(9).create();
  ScriptApp.newTrigger('publishDue').timeBased().everyMinutes(30).create();
}

// --- Sheets ---

function ensurePostsSheet_(ss) {
  let sheet = ss.getSheetByName(SHEET_NAMES.posts);
  if (sheet) return sheet;
  sheet = ss.insertSheet(SHEET_NAMES.posts, 0);
  const headers = POST_COLUMNS.map(column => column[1]);
  sheet.getRange(1, 1, 1, headers.length).setValues([headers])
    .setFontWeight('bold').setBackground(BRAND.dark).setFontColor(BRAND.white);
  sheet.setFrozenRows(1);

  const col = header => headers.indexOf(header) + 1;
  const rows = sheet.getMaxRows() - 1;
  const widths = {
    'Post at': 170, 'Status': 100, 'Type': 80, 'Image': 170, 'Caption': 420, 'Hashtags': 220,
    'Notes': 260, 'Card text': 220, 'Link': 200, 'Facebook': 170, 'Instagram': 170,
    'Posted at': 160, 'Source': 220
  };
  Object.keys(widths).forEach(header => sheet.setColumnWidth(col(header), widths[header]));
  sheet.getRange(2, 1, rows, headers.length).setVerticalAlignment('top');
  ['Caption', 'Hashtags', 'Notes', 'Card text'].forEach(header => sheet.getRange(2, col(header), rows, 1).setWrap(true));
  ['Post at', 'Posted at'].forEach(header => sheet.getRange(2, col(header), rows, 1).setNumberFormat('ddd mmm d, yyyy h:mm am/pm'));

  const statusRange = sheet.getRange(2, col('Status'), rows, 1);
  statusRange.setDataValidation(SpreadsheetApp.newDataValidation()
    .requireValueInList(Object.keys(STATUS).map(key => STATUS[key]), true).setAllowInvalid(false).build());
  sheet.getRange(2, col('Type'), rows, 1).setDataValidation(SpreadsheetApp.newDataValidation()
    .requireValueInList(POST_TYPES, true).setAllowInvalid(false).build());

  const colours = { Draft: '#fef9c3', Approved: '#dcfce7', Posting: '#e0f2fe', Posted: '#e2e8f0', Failed: '#fee2e2', Skipped: '#f1f5f9' };
  sheet.setConditionalFormatRules(Object.keys(colours).map(status => SpreadsheetApp.newConditionalFormatRule()
    .whenTextEqualTo(status).setBackground(colours[status]).setRanges([statusRange]).build()));

  const notes = {
    'Status': 'Draft = waiting for you. Set it to Approved and it is posted at "Post at". Nothing is posted without Approved.',
    'Image': 'The picture that gets posted. Click to preview. To use your own photo, paste a Google Drive link here.',
    'Caption': 'Edit freely. Your name, the brokerage, the website link and hashtags are added automatically when it posts.',
    'Notes': 'Warnings to check before approving, and the reason if a post fails.',
    'Card text': 'The words on the image. After editing, use Social posts > Re-make image for selected row. For tips, the second line is the smaller text.',
    'Type': 'Tip, Home (listing or blog post), Review, or Custom (your own photo and caption).'
  };
  Object.keys(notes).forEach(header => sheet.getRange(1, col(header)).setNote(notes[header]));
  return sheet;
}

function ensureTopicsSheet_(ss) {
  let sheet = ss.getSheetByName(SHEET_NAMES.topics);
  if (sheet) return sheet;
  sheet = ss.insertSheet(SHEET_NAMES.topics);
  sheet.getRange(1, 1, 1, 3).setValues([['Topic', 'For', 'Last used']])
    .setFontWeight('bold').setBackground(BRAND.dark).setFontColor(BRAND.white);
  sheet.setFrozenRows(1);
  sheet.getRange(2, 1, TOPICS.length, 2).setValues(TOPICS);
  sheet.setColumnWidth(1, 460);
  sheet.setColumnWidth(2, 90);
  sheet.setColumnWidth(3, 120);
  sheet.getRange(2, 2, sheet.getMaxRows() - 1, 1).setDataValidation(SpreadsheetApp.newDataValidation()
    .requireValueInList(['Buyer', 'Seller', 'Owner', 'Anyone'], true).build());
  sheet.getRange(2, 3, sheet.getMaxRows() - 1, 1).setNumberFormat('mmm d, yyyy');
  sheet.getRange(1, 1).setNote('Tip posts use the topic used least recently. Add your own ideas at the bottom.');
  return sheet;
}

function ensureSettingsSheet_(ss) {
  let sheet = ss.getSheetByName(SHEET_NAMES.settings);
  if (sheet) return sheet;
  sheet = ss.insertSheet(SHEET_NAMES.settings);
  sheet.getRange(1, 1, 1, 3).setValues([['Setting', 'Value', 'What it does']])
    .setFontWeight('bold').setBackground(BRAND.dark).setFontColor(BRAND.white);
  sheet.setFrozenRows(1);
  // Plain text, so "10:00" stays a time of day and not a date.
  sheet.getRange(2, 2, SETTINGS.length, 1).setNumberFormat('@');
  sheet.getRange(2, 1, SETTINGS.length, 3).setValues(SETTINGS).setWrap(true).setVerticalAlignment('top');
  sheet.getRange(2, 1, SETTINGS.length, 1).setFontWeight('bold');
  sheet.setColumnWidth(1, 150);
  sheet.setColumnWidth(2, 330);
  sheet.setColumnWidth(3, 460);
  return sheet;
}

function removeEmptyDefaultSheet_(ss) {
  const sheet = ss.getSheetByName('Sheet1');
  if (sheet && sheet.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(sheet);
}

function postsSheet_() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAMES.posts);
  if (!sheet) throw new Error('There is no Posts tab. Run setup first.');
  return sheet;
}

// --- Settings ---

function readSettings_() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAMES.settings);
  const values = {};
  if (sheet && sheet.getLastRow() > 1) {
    sheet.getRange(2, 1, sheet.getLastRow() - 1, 2).getValues().forEach(row => {
      if (row[0]) values[String(row[0]).trim().toLowerCase()] = row[1];
    });
  }
  return parseSettings_(values);
}

/** values: {lower-case setting name: cell value}. Blank or missing settings use the defaults. */
function parseSettings_(values) {
  const get = label => {
    const value = values[label.toLowerCase()];
    if (value === undefined || value === null || String(value).trim() === '') {
      const row = SETTINGS.filter(setting => setting[0] === label)[0];
      return row ? row[1] : '';
    }
    return value;
  };
  return {
    days: parseDays_(get('Post days')),
    time: parseTime_(get('Post time')),
    types: parseTypes_(get('Post types')),
    brokeragePhone: String(get('Brokerage phone')).trim(),
    notifyEmail: String(get('Notify email')).trim(),
    brandHashtags: parseHashtags_(get('Brand hashtags')),
    paused: /^(y|yes|true|on)$/i.test(String(get('Paused')).trim())
  };
}

/** "Mon, Wed, Fri" -> [1, 3, 5] (0 = Sunday). */
function parseDays_(value) {
  const names = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  const days = [];
  String(value || '').split(/[\s,;/]+/).forEach(word => {
    const day = names.indexOf(word.trim().toLowerCase().slice(0, 3));
    if (day !== -1 && days.indexOf(day) === -1) days.push(day);
  });
  return days.length ? days : [1, 3, 5];
}

/** "10:00", "9:30 am", "2pm" or a time cell -> {h, m}. Falls back to 10:00. */
function parseTime_(value) {
  if (isDate_(value)) {
    const parts = Utilities.formatDate(value, Session.getScriptTimeZone(), 'HH:mm').split(':');
    return { h: Number(parts[0]), m: Number(parts[1]) };
  }
  const match = String(value || '').trim().match(/^(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?$/i);
  if (!match) return { h: 10, m: 0 };
  let h = Number(match[1]);
  const m = Number(match[2] || 0);
  const half = (match[3] || '').toLowerCase().charAt(0);
  if (half === 'p' && h < 12) h += 12;
  if (half === 'a' && h === 12) h = 0;
  return h <= 23 && m <= 59 ? { h: h, m: m } : { h: 10, m: 0 };
}

/** "Tip, Home, Review" -> ['Tip', 'Home', 'Review']; unknown words are ignored. */
function parseTypes_(value) {
  const types = [];
  String(value || '').split(/[,;]+/).forEach(word => {
    const type = ['Tip', 'Home', 'Review'].filter(t => t.toLowerCase() === word.trim().toLowerCase())[0];
    if (type) types.push(type);
  });
  return types.length ? types : ['Tip', 'Home', 'Review'];
}

function parseHashtags_(value) {
  return String(value || '').split(/[\s,]+/).map(normalizeHashtag_).filter(Boolean);
}

function normalizeHashtag_(tag) {
  const word = String(tag || '').trim().replace(/^#+/, '').replace(/[^A-Za-z0-9_]/g, '');
  return word.length >= 2 && word.length <= 40 && /[A-Za-z]/.test(word) ? '#' + word : '';
}

// --- Posts tab rows ---

function readPosts_() {
  const values = postsSheet_().getDataRange().getValues();
  const index = headerIndex_(values[0]);
  const posts = [];
  for (let r = 1; r < values.length; r++) {
    const post = { row: r + 1 };
    POST_COLUMNS.forEach(column => {
      const i = index[column[1]];
      const value = i === undefined ? '' : values[r][i];
      post[column[0]] = typeof value === 'string' ? value.trim() : value;
    });
    if (!post.postAt && !post.caption && !post.status) continue;
    posts.push(post);
  }
  return posts;
}

/** Appends a post and returns its row number. */
function appendPost_(post) {
  const sheet = postsSheet_();
  const index = headerIndex_(sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0]);
  const row = [];
  POST_COLUMNS.forEach(column => {
    const i = index[column[1]];
    if (i !== undefined) row[i] = cellValue_(post[column[0]]);
  });
  for (let i = 0; i < row.length; i++) if (row[i] === undefined) row[i] = '';
  sheet.appendRow(row);
  return sheet.getLastRow();
}

/** Writes some fields of one row, e.g. updatePost_(5, {status: 'Posted'}). */
function updatePost_(row, changes) {
  const sheet = postsSheet_();
  const index = headerIndex_(sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0]);
  Object.keys(changes).forEach(field => {
    const column = POST_COLUMNS.filter(c => c[0] === field)[0];
    const i = column ? index[column[1]] : undefined;
    if (i !== undefined) sheet.getRange(row, i + 1).setValue(cellValue_(changes[field]));
  });
}

function selectedPost_() {
  const sheet = SpreadsheetApp.getActiveSheet();
  if (sheet.getName() !== SHEET_NAMES.posts) return null;
  const row = sheet.getActiveRange().getRow();
  return row < 2 ? null : readPosts_().filter(post => post.row === row)[0] || null;
}

function headerIndex_(headerRow) {
  const index = {};
  headerRow.forEach((header, i) => { if (header) index[String(header).trim()] = i; });
  return index;
}

// --- Drive folders ---

function socialFolder_() {
  return folderFromProperty_('FOLDER_ID', () => DriveApp.createFolder('Social posts'));
}

function imagesFolder_() {
  return folderFromProperty_('IMAGES_FOLDER_ID', () => socialFolder_().createFolder('Images'));
}

function folderFromProperty_(key, create) {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty(key);
  if (id) {
    try {
      const folder = DriveApp.getFolderById(id);
      if (!folder.isTrashed()) return folder;
    } catch (e) { /* deleted: make a new one */ }
  }
  const folder = create();
  props.setProperty(key, folder.getId());
  return folder;
}

// --- Small helpers ---

/** Shows a message in the sheet when there is one; always logs it. */
function say_(message) {
  console.log(message);
  try {
    SpreadsheetApp.getUi().alert(message);
  } catch (e) { /* run from the editor or a trigger: the log is enough */ }
}

function isDate_(value) {
  return Object.prototype.toString.call(value) === '[object Date]' && !isNaN(value.getTime());
}

function time_(value) {
  return isDate_(value) ? value.getTime() : 0;
}

function toDate_(value) {
  if (isDate_(value)) return value;
  if (!value) return null;
  const date = new Date(value);
  return isDate_(date) ? date : null;
}

/** Stops the sheet from treating text as a formula. */
function cellValue_(value) {
  if (value === undefined || value === null) return '';
  return typeof value === 'string' && /^[=+\-@]/.test(value) ? "'" + value : value;
}

/** Replaces any earlier note line starting with prefix; an empty line just removes it. */
function replaceNote_(notes, prefix, line) {
  const kept = String(notes || '').split('\n').filter(l => l.trim() && l.indexOf(prefix) !== 0);
  if (line) kept.push(line);
  return kept.join('\n');
}

function formatWhen_(date) {
  return isDate_(date) ? Utilities.formatDate(date, Session.getScriptTimeZone(), "EEE, MMM d 'at' h:mm a") : '(no date)';
}

function escapeHtml_(value) {
  return String(value === undefined || value === null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
