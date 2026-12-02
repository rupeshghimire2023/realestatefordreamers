/**
 * Publishing approved posts to the Facebook Page and Instagram through Meta's
 * Graph API, plus connecting the accounts and checking the setup.
 *
 * Instagram only accepts JPEG images from a public URL. Each image is therefore
 * uploaded to the Facebook Page as an unpublished photo first, and Instagram
 * is given that photo's Facebook link.
 */

/** Runs every 30 minutes: publishes Approved rows whose time has come. */
function publishDue() {
  const settings = readSettings_();
  if (settings.paused) return;
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5 * 1000)) return;
  try {
    const now = new Date();
    readPosts_().forEach(post => {
      if (post.status !== STATUS.approved || !isDate_(post.postAt) || post.postAt > now) return;
      if (now - post.postAt > LATE_LIMIT_MS) {
        updatePost_(post.row, {
          status: STATUS.skipped,
          notes: replaceNote_(post.notes, 'Not posted:', 'Not posted: it was approved more than 2 days after its time. Change "Post at" and set Status to Approved to post it.')
        });
        return;
      }
      publishPost_(post, settings);
    });
  } finally {
    lock.releaseLock();
  }
}

function postSelectedRowNow() {
  const ui = SpreadsheetApp.getUi();
  const post = selectedPost_();
  if (!post) {
    ui.alert('Click any cell in the row you want to post (in the Posts tab), then try again.');
    return;
  }
  if (post.status !== STATUS.approved) {
    ui.alert('Only Approved rows can be posted. Set Status to Approved first.');
    return;
  }
  const answer = ui.alert('Post this now?', 'This publishes the ' + post.type + ' post to Facebook and Instagram right away.', ui.ButtonSet.YES_NO);
  if (answer !== ui.Button.YES) return;
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30 * 1000)) {
    ui.alert('Another run is busy. Try again in a minute.');
    return;
  }
  try {
    const result = publishPost_(post, readSettings_());
    ui.alert(result.ok ? 'Posted. The links are in the Facebook and Instagram columns.' : 'Not posted: ' + result.message);
  } finally {
    lock.releaseLock();
  }
}

/** Publishes one row and records the outcome in the sheet. */
function publishPost_(post, settings) {
  updatePost_(post.row, { status: STATUS.posting });
  SpreadsheetApp.flush();
  try {
    checkBeforePosting_(post, settings);
    const meta = metaConfig_();
    const image = loadImage_(post.image);
    publishToMeta_(post, image, settings, meta, changes => updatePost_(post.row, changes));
    post.notes = replaceNote_(post.notes, 'Not posted:', '');
    updatePost_(post.row, { status: STATUS.posted, postedAt: new Date(), notes: post.notes });
    return { ok: true };
  } catch (error) {
    const message = friendlyError_(redact_(error && error.message ? error.message : String(error)));
    post.notes = replaceNote_(post.notes, 'Not posted:', 'Not posted: ' + message);
    updatePost_(post.row, { status: STATUS.failed, notes: post.notes });
    notifyFailure_(post, message, settings);
    return { ok: false, message: message };
  }
}

/** Last checks right before posting, on the text as Kritika approved it. */
function checkBeforePosting_(post, settings) {
  if (!String(post.caption || '').trim()) throw new Error('The caption is empty.');
  const issues = fairHousingIssues_(post);
  if (issues.block.length) {
    throw new Error('Possible fair-housing problem: "' + issues.block.join('", "') + '". Change the wording, then set Status to Approved again.');
  }
  const source = parseSource_(post.source);
  if (post.type === 'Home' && source.kind === 'listing') {
    if (!settings.brokeragePhone) {
      throw new Error('Add the brokerage phone in the Settings tab first. Georgia rules require it on posts about a specific home.');
    }
    const listing = firestoreGet_('listings', source.id);
    if (!listing) throw new Error('This home is no longer on the website.');
    if (listingSource_(listing) !== post.source) {
      throw new Error('The home\'s status or price changed since this draft was made. Use "Re-make image for selected row", check the caption, then set Status to Approved again.');
    }
  }
}

/**
 * Posts to Facebook, then Instagram. A platform that already has a link in the
 * row is skipped, so approving a failed row again only retries what failed.
 */
function publishToMeta_(post, image, settings, meta, save) {
  if (!post.facebook) {
    try {
      post.facebook = postToFacebook_(image, composeCaption_(post, 'facebook', settings), meta);
    } catch (error) {
      throw new Error('Facebook: ' + error.message);
    }
    save({ facebook: post.facebook });
  }
  if (!post.instagram) {
    try {
      post.instagram = postToInstagram_(image, composeCaption_(post, 'instagram', settings), meta);
    } catch (error) {
      throw new Error('Instagram' + (post.facebook ? ' (Facebook is already posted)' : '') + ': ' + error.message);
    }
    save({ instagram: post.instagram });
  }
}

function postToFacebook_(image, message, meta) {
  const result = graph_('post', '/' + meta.pageId + '/photos', meta.pageToken, { source: image, message: message });
  return 'https://www.facebook.com/' + (result.post_id || result.id);
}

function postToInstagram_(image, caption, meta) {
  const photo = graph_('post', '/' + meta.pageId + '/photos', meta.pageToken, { source: image, published: 'false' });
  const sizes = graph_('get', '/' + photo.id, meta.pageToken, { fields: 'images' }).images || [];
  if (!sizes.length || !sizes[0].source) throw new Error('Facebook did not return a copy of the image to give Instagram.');
  const container = graph_('post', '/' + meta.igId + '/media', meta.pageToken, { image_url: sizes[0].source, caption: caption });
  waitForInstagram_(container.id, meta.pageToken);
  const media = graph_('post', '/' + meta.igId + '/media_publish', meta.pageToken, { creation_id: container.id });
  let link = '';
  try {
    link = graph_('get', '/' + media.id, meta.pageToken, { fields: 'permalink' }).permalink || '';
  } catch (e) { /* posted; the link is a nice-to-have */ }
  return link || 'https://www.instagram.com/';
}

function waitForInstagram_(containerId, token) {
  for (let i = 0; i < 20; i++) {
    const status = graph_('get', '/' + containerId, token, { fields: 'status_code' }).status_code;
    if (status === 'FINISHED') return;
    if (status === 'ERROR' || status === 'EXPIRED') throw new Error('Instagram could not process the image (' + status + ').');
    Utilities.sleep(3000);
  }
  throw new Error('Instagram took too long to process the image. Set Status to Approved to try again.');
}

/** The caption as posted: her text, the link, the firm, then hashtags. */
function composeCaption_(post, platform, settings) {
  const parts = [String(post.caption || '').trim()];
  if (post.link) parts.push(platform === 'facebook' ? withUtm_(post.link, 'facebook') : 'Link in bio 🔗');
  const isListing = post.type === 'Home' && parseSource_(post.source).kind === 'listing';
  parts.push(isListing
    ? REALTOR.brokerage + ' · ' + settings.brokeragePhone + '\n' + REALTOR.name + ', REALTOR®'
    : REALTOR.name + ', REALTOR® · ' + REALTOR.brokerage);
  const tags = parseHashtags_(post.hashtags);
  const shown = platform === 'instagram' ? tags.slice(0, 15) : tags.slice(0, 4);
  if (shown.length) parts.push(shown.join(' '));
  return parts.filter(Boolean).join('\n\n').slice(0, 2200);
}

/** Tags website links so visits from Facebook show up in the site's analytics. */
function withUtm_(link, source) {
  const hashAt = link.indexOf('#');
  const base = hashAt === -1 ? link : link.slice(0, hashAt);
  const hash = hashAt === -1 ? '' : link.slice(hashAt);
  return base + (base.indexOf('?') === -1 ? '?' : '&') + 'utm_source=' + source + '&utm_medium=social&utm_campaign=autopost' + hash;
}

// --- Images ---

/** The Image column (a Drive link or an image URL) as a JPEG. */
function loadImage_(value) {
  const text = String(value || '').trim();
  if (!text) throw new Error('There is no image. Add a Google Drive link or an image URL in the Image column.');
  const driveId = driveIdFrom_(text);
  let blob;
  if (driveId) {
    blob = DriveApp.getFileById(driveId).getBlob();
  } else if (/^https?:\/\//i.test(text)) {
    const response = UrlFetchApp.fetch(text, { muteHttpExceptions: true, followRedirects: true });
    if (response.getResponseCode() !== 200) throw new Error("Couldn't download the image (HTTP " + response.getResponseCode() + ').');
    blob = response.getBlob();
  } else {
    throw new Error('The Image column must be a Google Drive link or an image URL.');
  }
  const type = String(blob.getContentType() || '').toLowerCase();
  if (type === 'image/jpeg') return blob;
  if (['image/png', 'image/gif', 'image/bmp'].indexOf(type) !== -1) return blob.getAs('image/jpeg');
  throw new Error('The image is ' + (type || 'an unknown type') + '. Use a JPG or PNG.');
}

function driveIdFrom_(text) {
  const value = String(text || '').trim();
  const match = value.match(/\/d\/([A-Za-z0-9_-]{20,})/) || value.match(/[?&]id=([A-Za-z0-9_-]{20,})/) || value.match(/^([A-Za-z0-9_-]{25,})$/);
  return match ? match[1] : '';
}

// --- Meta Graph API ---

function graph_(method, path, token, params) {
  const options = { method: method, muteHttpExceptions: true, headers: token ? { Authorization: 'Bearer ' + token } : {} };
  let url = GRAPH_URL + path;
  if (method === 'get') {
    const query = Object.keys(params || {}).map(key => encodeURIComponent(key) + '=' + encodeURIComponent(params[key])).join('&');
    if (query) url += '?' + query;
  } else {
    options.payload = params || {};
  }
  let response;
  try {
    response = UrlFetchApp.fetch(url, options);
  } catch (error) {
    throw new Error('Could not reach Meta: ' + redact_(String(error)));
  }
  let body = {};
  try { body = JSON.parse(response.getContentText()); } catch (e) { /* not JSON */ }
  if (response.getResponseCode() >= 400 || body.error) {
    const error = body.error || {};
    throw new Error(redact_((error.message || 'HTTP ' + response.getResponseCode()) + (error.code ? ' (#' + error.code + ')' : '')));
  }
  return body;
}

function metaConfig_() {
  const props = PropertiesService.getScriptProperties();
  const meta = { pageId: props.getProperty('META_PAGE_ID'), pageToken: props.getProperty('META_PAGE_TOKEN'), igId: props.getProperty('META_IG_ID') };
  if (!meta.pageId || !meta.pageToken || !meta.igId) {
    throw new Error('Facebook and Instagram are not connected yet. Run connectMeta (README step 5).');
  }
  return meta;
}

/**
 * Run once from the editor after adding META_APP_ID, META_APP_SECRET and
 * META_USER_TOKEN to Script properties. Swaps the short-lived token for a
 * Page token that doesn't expire, then deletes the token and app secret.
 */
function connectMeta() {
  const props = PropertiesService.getScriptProperties();
  const appId = (props.getProperty('META_APP_ID') || '').trim();
  const appSecret = (props.getProperty('META_APP_SECRET') || '').trim();
  const userToken = (props.getProperty('META_USER_TOKEN') || '').trim();
  if (!appId || !appSecret || !userToken) {
    throw new Error('First add META_APP_ID, META_APP_SECRET and META_USER_TOKEN under Project Settings > Script properties (README step 5).');
  }
  const longLived = graph_('get', '/oauth/access_token', null, {
    grant_type: 'fb_exchange_token', client_id: appId, client_secret: appSecret, fb_exchange_token: userToken
  }).access_token;
  const pages = graph_('get', '/me/accounts', longLived, {
    fields: 'id,name,access_token,instagram_business_account{id,username}', limit: '100'
  }).data || [];

  const wanted = (props.getProperty('META_PAGE_NAME') || '').trim().toLowerCase();
  const withInstagram = pages.filter(page => page.instagram_business_account);
  const page = wanted
    ? pages.filter(p => String(p.name).toLowerCase() === wanted)[0]
    : withInstagram.length === 1 ? withInstagram[0] : pages.length === 1 ? pages[0] : null;
  if (!page) {
    throw new Error(pages.length
      ? 'Found several Pages (' + pages.map(p => p.name).join(', ') + '). Add a script property META_PAGE_NAME with the right one and run connectMeta again.'
      : 'No Facebook Pages came back. When generating the token, make sure you choose the Page and include pages_show_list.');
  }
  if (!page.instagram_business_account) {
    throw new Error('The Page "' + page.name + '" has no Instagram professional account linked. Link them (README step 1) and run connectMeta again.');
  }
  props.setProperties({ META_PAGE_ID: page.id, META_PAGE_TOKEN: page.access_token, META_IG_ID: page.instagram_business_account.id });
  props.deleteProperty('META_USER_TOKEN');
  props.deleteProperty('META_APP_SECRET');
  say_('Connected to the Facebook Page "' + page.name + '" and Instagram @' + page.instagram_business_account.username +
    '.\nThe temporary token and the app secret were removed from Script properties.');
}

/** Menu: a checklist of everything the automation needs. */
function checkSetup() {
  const lines = [];
  const check = (ok, text) => lines.push((ok ? '✅ ' : '⚠️ ') + text);
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const props = PropertiesService.getScriptProperties();

  check(['posts', 'topics', 'settings'].every(key => ss.getSheetByName(SHEET_NAMES[key])), 'Posts, Topics and Settings tabs');
  check(!!props.getProperty('GROQ_API_KEY'), 'GROQ_API_KEY in Script properties (the AI writer)');
  let designsOk = false;
  try { designsOk = CARD_DESIGNS.every(design => findCardSlide_(SlidesApp.openById(props.getProperty('DESIGNS_ID')), design)); } catch (e) { /* missing */ }
  check(designsOk, 'Card designs file');
  const handlers = ScriptApp.getProjectTriggers().map(trigger => trigger.getHandlerFunction());
  check(handlers.indexOf('makeDrafts') !== -1 && handlers.indexOf('publishDue') !== -1, 'Automatic runs (drafts on Thursdays, posting every 30 minutes)');
  const settings = readSettings_();
  check(!!settings.brokeragePhone, 'Brokerage phone in Settings (needed for home posts)');
  check(!settings.paused, settings.paused ? 'Posting is PAUSED in Settings' : 'Posting is on');
  try {
    const meta = metaConfig_();
    check(true, 'Facebook Page: ' + graph_('get', '/' + meta.pageId, meta.pageToken, { fields: 'name' }).name);
    check(true, 'Instagram: @' + graph_('get', '/' + meta.igId, meta.pageToken, { fields: 'username' }).username);
  } catch (error) {
    check(false, 'Facebook/Instagram: ' + friendlyError_(redact_(error.message)));
  }
  say_(lines.join('\n'));
}

// --- Errors and notices ---

/** Keeps tokens and keys out of the sheet, emails and logs. */
function redact_(text) {
  return String(text || '')
    .replace(/(access_token|client_secret|fb_exchange_token)=[^&\s"]+/gi, '$1=[hidden]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/g, 'Bearer [hidden]')
    .replace(/\bEAA[A-Za-z0-9]{20,}/g, '[hidden token]')
    .replace(/\bgsk_[A-Za-z0-9]{10,}/g, '[hidden key]');
}

function friendlyError_(message) {
  if (/aspect ratio/i.test(message)) return message + ' Crop the picture to square or 4:5 (portrait) and try again.';
  if (/#190\b|access token|session has (expired|been invalidated)/i.test(message)) return message + ' Reconnect Facebook and Instagram (README step 5).';
  if (/#(10|200|803)\b|permission/i.test(message)) return message + ' Check the app permissions (README step 5).';
  return message;
}

function notifyFailure_(post, message, settings) {
  if (!settings.notifyEmail) return;
  try {
    MailApp.sendEmail({
      to: settings.notifyEmail,
      subject: 'A social post was not published',
      htmlBody: '<p>The ' + escapeHtml_(post.type) + ' post for ' + escapeHtml_(formatWhen_(post.postAt)) + ' was not published.</p>' +
        '<p><strong>Why:</strong> ' + escapeHtml_(message) + '</p>' +
        '<p>Fix it in the sheet and set Status to Approved again: <a href="' + SpreadsheetApp.getActiveSpreadsheet().getUrl() + '">Open the Social posts sheet</a></p>',
      name: 'Social posts'
    });
  } catch (error) {
    console.error('Could not send the failure email: ' + error);
  }
}
