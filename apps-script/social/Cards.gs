/**
 * Post images, made from a Google Slides file with one designed slide per card
 * type. Kritika can restyle those slides in Slides: keep the {{PLACEHOLDERS}}
 * and the "card:..." line in each slide's speaker notes.
 */

const CARD_DESIGNS = ['tip', 'review', 'listing', 'blog'];

// Font size by text length, at the base page width of 540 points: [[up to N characters, size], ...].
const CARD_FIT = {
  tip: { TITLE: [[28, 44], [45, 38], [65, 32], [90, 27], [Infinity, 23]], SUBTITLE: [[60, 19], [100, 16], [Infinity, 14]] },
  review: { QUOTE: [[110, 25], [180, 22], [240, 19], [Infinity, 16]] },
  listing: { TITLE: [[24, 28], [40, 24], [Infinity, 20]] },
  blog: { TITLE: [[40, 32], [70, 27], [Infinity, 22]] }
};

/**
 * Makes the image for a post row, saves it to Drive and puts its link in the
 * Image column. Returns the link, or '' (with the reason in Notes) if it failed.
 */
function makeImageForPost_(post, preloadedDoc, settings) {
  try {
    const card = cardForPost_(post, preloadedDoc, settings || readSettings_());
    if (!card) return '';
    const blob = renderCard_(card.design, card.fields, card.photoUrl);
    const name = (isDate_(post.postAt) ? Utilities.formatDate(post.postAt, Session.getScriptTimeZone(), 'yyyy-MM-dd') + ' ' : '') + post.type + '.png';
    post.image = imagesFolder_().createFile(blob.setName(name)).getUrl();
    const changes = { image: post.image, notes: replaceNote_(post.notes, "Couldn't make the image", '') };
    if (card.source && card.source !== post.source) {
      post.source = card.source;
      changes.source = card.source;
    }
    post.notes = changes.notes;
    updatePost_(post.row, changes);
    return post.image;
  } catch (error) {
    post.notes = replaceNote_(post.notes, "Couldn't make the image", "Couldn't make the image: " + redact_(error.message || String(error)));
    updatePost_(post.row, { notes: post.notes });
    return '';
  }
}

/** Which design to use and what goes in it. Null for Custom posts (they use her own image). */
function cardForPost_(post, preloadedDoc, settings) {
  const source = parseSource_(post.source);
  const lines = String(post.cardText || '').split('\n').map(line => line.trim()).filter(Boolean);
  if (post.type === 'Tip') {
    return {
      design: 'tip',
      fields: { LABEL: tipLabel_(source.audience), TITLE: lines[0] || 'Real estate tip', SUBTITLE: lines.slice(1).join(' '), WEBSITE: REALTOR.website, FOOTER: cardFooter_(false, '') }
    };
  }
  if (post.type === 'Review') {
    const review = preloadedDoc || (source.kind === 'review' && source.id ? firestoreGet_('testimonials', source.id) : null);
    return {
      design: 'review',
      fields: {
        LABEL: 'CLIENT REVIEW',
        QUOTE: lines.join(' '),
        AUTHOR: review ? String(review.author || '').replace(/\s+/g, ' ').trim() : '',
        DETAIL: review ? String(review.location || '').trim() : '',
        FOOTER: cardFooter_(false, '')
      }
    };
  }
  if (post.type === 'Home' && source.kind === 'blog') {
    const blog = preloadedDoc || firestoreGet_('blog_posts', source.id);
    if (!blog) throw new Error('This blog post is no longer on the website.');
    return {
      design: 'blog',
      fields: { LABEL: 'NEW ON THE BLOG', TITLE: lines[0] || blog.title, WEBSITE: 'Read it on ' + REALTOR.website, FOOTER: cardFooter_(false, '') },
      photoUrl: blog.imageUrl
    };
  }
  if (post.type === 'Home' && source.kind === 'listing') {
    const listing = preloadedDoc || firestoreGet_('listings', source.id);
    if (!listing) throw new Error('This home is no longer on the website.');
    const info = listingInfo_(listing, isDate_(post.postAt) ? post.postAt : new Date());
    return {
      design: 'listing',
      fields: { LABEL: info.label, TITLE: lines[0] || info.title, ADDRESS: info.address, FACTS: info.facts, FOOTER: cardFooter_(true, settings.brokeragePhone) },
      photoUrl: listing.imageUrl,
      source: listingSource_(listing) // refreshed, so a re-made image also accepts today's price and status
    };
  }
  if (post.type === 'Home') throw new Error('Home posts need "listing|..." or "blog|..." in the Source column.');
  return null;
}

function tipLabel_(audience) {
  return { Buyer: 'BUYER TIP', Seller: 'SELLER TIP', Owner: 'HOMEOWNER TIP' }[audience] || 'REAL ESTATE TIP';
}

/**
 * Georgia rule 520-1-.09: on posts about a specific home, the firm's name and
 * phone must be at least as prominent as the agent's. Same size, firm first.
 */
function cardFooter_(isHome, brokeragePhone) {
  if (isHome) {
    return REALTOR.brokerage.toUpperCase() + '  ·  ' + (brokeragePhone || '(add brokerage phone)') + '\n' + REALTOR.name.toUpperCase() + ', REALTOR®';
  }
  return REALTOR.name.toUpperCase() + ', REALTOR®\n' + REALTOR.brokerage.toUpperCase();
}

/** Label, title and facts for a listing. Sold prices are left off. */
function listingInfo_(listing, at) {
  const status = String(listing.status || '').toLowerCase();
  const rent = listing.type === 'rent';
  const launched = toDate_(listing.launchDate);
  const sold = toDate_(listing.soldDate);
  const within = (date, days) => !!date && time_(at) - date.getTime() >= 0 && time_(at) - date.getTime() <= days * 24 * 60 * 60 * 1000;

  let label = rent ? 'FOR RENT' : 'FOR SALE';
  let statusText = rent ? 'for rent' : 'for sale';
  if (status === 'coming-soon') {
    label = 'COMING SOON';
    statusText = 'coming soon to the market';
  } else if (status === 'sold') {
    label = within(sold, 60) ? 'JUST SOLD' : 'SOLD';
    statusText = within(sold, 60) ? 'recently sold' : 'sold' + (sold ? ' in ' + sold.getFullYear() : '') + ' (not recently, so do not say "just sold")';
  } else if (within(launched, 14)) {
    label = rent ? 'NEW FOR RENT' : 'JUST LISTED';
    statusText = rent ? 'newly for rent' : 'newly listed for sale';
  }

  const facts = [];
  if (Number(listing.beds)) facts.push(listing.beds + ' bd');
  if (Number(listing.baths)) facts.push(listing.baths + ' ba');
  if (Number(listing.sqft)) facts.push(formatNumber_(listing.sqft) + ' sq ft');
  let factsText = facts.join('  ·  ');
  const price = Number(listing.price) || 0;
  if (status !== 'sold' && price > 0) factsText += (factsText ? '\n' : '') + '$' + formatNumber_(price) + (rent ? '/mo' : '');

  return {
    status: status,
    label: label,
    statusText: statusText,
    title: String(listing.title || '').trim() || String(listing.address || '').trim() || 'Home',
    address: String(listing.address || '').trim(),
    facts: factsText
  };
}

function formatNumber_(value) {
  return String(Math.round(Number(value) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function fitFontSize_(design, key, text) {
  const steps = CARD_FIT[design] && CARD_FIT[design][key];
  if (!steps) return null;
  const length = String(text || '').length;
  for (let i = 0; i < steps.length; i++) if (length <= steps[i][0]) return steps[i][1];
  return null;
}

// --- Rendering ---

/** A PNG of one card: copies the design slide, fills it in, exports it, deletes the copy. */
function renderCard_(design, fields, photoUrl) {
  const id = PropertiesService.getScriptProperties().getProperty('DESIGNS_ID');
  if (!id) throw new Error('The card designs file is missing. Run setup.');
  const photo = photoUrl ? fetchPhoto_(photoUrl) : null;
  const pres = SlidesApp.openById(id);
  const template = findCardSlide_(pres, design);
  if (!template) throw new Error('The designs file has no "' + design + '" slide. Run setup to add it back.');
  const scale = pres.getPageWidth() / 540;
  const copy = template.duplicate();
  const copyId = copy.getObjectId();
  try {
    fillCard_(copy, design, fields, photo, scale);
    pres.saveAndClose();
    const thumbnail = Slides.Presentations.Pages.getThumbnail(id, copyId, {
      'thumbnailProperties.mimeType': 'PNG',
      'thumbnailProperties.thumbnailSize': 'LARGE'
    });
    return UrlFetchApp.fetch(thumbnail.contentUrl).getBlob();
  } finally {
    const reopened = SlidesApp.openById(id);
    const leftover = reopened.getSlideById(copyId);
    if (leftover) leftover.remove();
    reopened.saveAndClose();
  }
}

function fillCard_(slide, design, fields, photo, scale) {
  slide.getShapes().forEach(shape => {
    const text = shape.getText().asString();
    if (text.indexOf('{{PHOTO}}') !== -1) {
      if (photo) shape.replaceWithImage(photo, true);
      else shape.getText().setText(' ');
      return;
    }
    Object.keys(fields).forEach(key => {
      const token = '{{' + key + '}}';
      if (text.indexOf(token) === -1) return;
      const value = String(fields[key] || '');
      shape.getText().replaceAllText(token, value);
      const size = fitFontSize_(design, key, value);
      if (size && value) shape.getText().getTextStyle().setFontSize(size * scale);
    });
  });
}

function fetchPhoto_(url) {
  const response = UrlFetchApp.fetch(url, { muteHttpExceptions: true, followRedirects: true });
  if (response.getResponseCode() !== 200) throw new Error("Couldn't download the photo (HTTP " + response.getResponseCode() + ').');
  const blob = response.getBlob();
  if (!/^image\/(jpeg|png|gif)$/i.test(blob.getContentType())) {
    throw new Error('The photo is ' + blob.getContentType() + '; the image maker needs JPG, PNG or GIF.');
  }
  return blob;
}

function findCardSlide_(pres, design) {
  return pres.getSlides().filter(slide => cardTagOf_(slide) === design)[0] || null;
}

function cardTagOf_(slide) {
  try {
    const match = slide.getNotesPage().getSpeakerNotesShape().getText().asString().match(/card:(\w+)/);
    return match ? match[1].toLowerCase() : '';
  } catch (e) {
    return '';
  }
}

// --- The designs file ---

/** Opens the designs file, creating it (and any missing card slides) when needed. */
function ensureCardDesigns_() {
  const props = PropertiesService.getScriptProperties();
  let pres = null;
  const id = props.getProperty('DESIGNS_ID');
  if (id) {
    try { pres = SlidesApp.openById(id); } catch (e) { pres = null; }
  }
  if (!pres) {
    // 4:5 portrait, the tallest shape Instagram's feed allows.
    const created = Slides.Presentations.create({
      title: 'Social post designs',
      pageSize: { width: { magnitude: 540, unit: 'PT' }, height: { magnitude: 675, unit: 'PT' } }
    });
    props.setProperty('DESIGNS_ID', created.presentationId);
    try { DriveApp.getFileById(created.presentationId).moveTo(socialFolder_()); } catch (e) { /* stays in My Drive */ }
    pres = SlidesApp.openById(created.presentationId);
  }

  const missing = CARD_DESIGNS.filter(design => !findCardSlide_(pres, design));
  if (!missing.length) return pres;

  const width = pres.getPageWidth();
  const height = pres.getPageHeight();
  if (Math.abs(width / height - 0.8) > 0.02) {
    throw new Error('The designs file needs a 4:5 page. Open ' + pres.getUrl() +
      ', choose File > Page setup > Custom, enter 1080 x 1350 pixels, click Apply, then run setup again.');
  }
  const leftovers = missing.length === CARD_DESIGNS.length ? pres.getSlides() : [];
  const draw = { tip: drawTipCard_, review: drawReviewCard_, listing: drawListingCard_, blog: drawBlogCard_ };
  missing.forEach(design => {
    const slide = pres.appendSlide(SlidesApp.PredefinedLayout.BLANK);
    draw[design](slide, width / 540);
    slide.getNotesPage().getSpeakerNotesShape().getText()
      .setText('card:' + design + '\nThe script fills in the {{PLACEHOLDERS}}. Restyle freely, but keep them and this first line.');
  });
  leftovers.forEach(slide => slide.remove()); // the blank slide a new file starts with
  pres.saveAndClose();
  return SlidesApp.openById(props.getProperty('DESIGNS_ID'));
}

// Layouts use a 540 x 675 grid; drawer_ scales them to the real page size.

function drawTipCard_(slide, scale) {
  const d = drawer_(slide, scale);
  slide.getBackground().setSolidFill(BRAND.dark);
  d.rect(0, 0, 540, 8, BRAND.orange);
  d.pill('{{LABEL}}', 40, 56, 190, 34, 13);
  d.text('{{TITLE}}', 40, 116, 460, 290, { font: BRAND.serif, size: 40, bold: true, color: BRAND.white, valign: 'bottom' });
  d.rect(40, 420, 64, 5, BRAND.orange);
  d.text('{{SUBTITLE}}', 40, 436, 460, 100, { size: 19, color: BRAND.muted });
  d.text('{{WEBSITE}}', 40, 546, 460, 26, { size: 14, bold: true, color: BRAND.orange });
  drawFooter_(d);
}

function drawReviewCard_(slide, scale) {
  const d = drawer_(slide, scale);
  slide.getBackground().setSolidFill(BRAND.orangeLight);
  d.rect(0, 0, 540, 8, BRAND.orange);
  d.text('“', 28, 4, 140, 150, { font: BRAND.serif, size: 150, bold: true, color: BRAND.orange });
  d.text('{{LABEL}}', 300, 52, 200, 30, { size: 13, bold: true, color: BRAND.orangeDark, align: 'end' });
  d.text('★★★★★', 44, 150, 300, 34, { size: 22, color: BRAND.orange });
  d.text('{{QUOTE}}', 44, 192, 452, 290, { font: BRAND.serif, size: 22, italic: true, color: BRAND.dark });
  d.text('{{AUTHOR}}', 44, 490, 452, 30, { size: 18, bold: true, color: BRAND.dark });
  d.text('{{DETAIL}}', 44, 520, 452, 26, { size: 14, color: BRAND.grey });
  drawFooter_(d);
}

function drawListingCard_(slide, scale) {
  const d = drawer_(slide, scale);
  slide.getBackground().setSolidFill(BRAND.white);
  d.rect(0, 0, 540, 380, BRAND.muted, '{{PHOTO}}');
  d.pill('{{LABEL}}', 30, 326, 200, 38, 14);
  d.text('{{TITLE}}', 30, 392, 480, 44, { font: BRAND.serif, size: 28, bold: true, color: BRAND.dark });
  d.text('{{ADDRESS}}', 30, 436, 480, 26, { size: 14, color: BRAND.grey });
  d.text('{{FACTS}}', 30, 468, 480, 110, { size: 19, bold: true, color: BRAND.dark });
  drawFooter_(d);
}

function drawBlogCard_(slide, scale) {
  const d = drawer_(slide, scale);
  slide.getBackground().setSolidFill(BRAND.white);
  d.rect(0, 0, 540, 330, BRAND.muted, '{{PHOTO}}');
  d.pill('{{LABEL}}', 30, 276, 220, 38, 14);
  d.text('{{TITLE}}', 30, 346, 480, 170, { font: BRAND.serif, size: 32, bold: true, color: BRAND.dark });
  d.text('{{WEBSITE}}', 30, 526, 480, 30, { size: 15, bold: true, color: BRAND.orange });
  drawFooter_(d);
}

/** White band with the logo, her name and the brokerage at the same size. */
function drawFooter_(d) {
  d.rect(0, 585, 540, 90, BRAND.white);
  d.rect(0, 585, 540, 4, BRAND.orange);
  d.image(BRAND.logoUrl, 30, 599, 62, 62);
  d.text('{{FOOTER}}', 104, 596, 412, 70, { size: 13, bold: true, color: BRAND.dark, valign: 'middle' });
}

function drawer_(slide, scale) {
  const s = value => value * scale;
  const style = (shape, options) => {
    const text = shape.getText();
    text.getTextStyle()
      .setFontFamily(options.font || BRAND.sans)
      .setFontSize(s(options.size || 14))
      .setForegroundColor(options.color || BRAND.dark)
      .setBold(!!options.bold)
      .setItalic(!!options.italic);
    text.getParagraphStyle().setParagraphAlignment(
      options.align === 'center' ? SlidesApp.ParagraphAlignment.CENTER
        : options.align === 'end' ? SlidesApp.ParagraphAlignment.END
          : SlidesApp.ParagraphAlignment.START);
    shape.setContentAlignment(
      options.valign === 'middle' ? SlidesApp.ContentAlignment.MIDDLE
        : options.valign === 'bottom' ? SlidesApp.ContentAlignment.BOTTOM
          : SlidesApp.ContentAlignment.TOP);
    try { shape.getAutofit().disableAutofit(); } catch (e) { /* older Slides service */ }
    return shape;
  };
  const filled = (type, x, y, w, h, fill) => {
    const shape = slide.insertShape(type, s(x), s(y), s(w), s(h));
    shape.getFill().setSolidFill(fill);
    shape.getBorder().setTransparent();
    return shape;
  };
  return {
    rect: (x, y, w, h, fill, placeholder) => {
      const shape = filled(SlidesApp.ShapeType.RECTANGLE, x, y, w, h, fill);
      if (placeholder) {
        shape.getText().setText(placeholder);
        style(shape, { size: 14, color: BRAND.grey, align: 'center', valign: 'middle' });
      }
      return shape;
    },
    pill: (text, x, y, w, h, size) => {
      const shape = filled(SlidesApp.ShapeType.ROUND_RECTANGLE, x, y, w, h, BRAND.orange);
      shape.getText().setText(text);
      return style(shape, { size: size, bold: true, color: BRAND.white, align: 'center', valign: 'middle' });
    },
    text: (text, x, y, w, h, options) => style(slide.insertTextBox(text, s(x), s(y), s(w), s(h)), options),
    image: (url, x, y, w, h) => slide.insertImage(url, s(x), s(y), s(w), s(h))
  };
}

// --- Menu actions ---

function remakeSelectedImage() {
  const ui = SpreadsheetApp.getUi();
  const post = selectedPost_();
  if (!post) {
    ui.alert('Click any cell in the row you want (in the Posts tab), then try again.');
    return;
  }
  if (post.status === STATUS.posted || post.status === STATUS.posting) {
    ui.alert('This row has already been posted.');
    return;
  }
  if (post.type === 'Custom') {
    ui.alert('Custom posts use your own picture: paste a Google Drive link to it in the Image column.');
    return;
  }
  const link = makeImageForPost_(post, null, readSettings_());
  ui.alert(link ? 'New image made:\n' + link : 'The image could not be made. The reason is in the Notes column.');
}

/** Renders one of each card from real website content, to check the look. */
function makeSampleCards() {
  const settings = readSettings_();
  const site = loadSite_();
  const samples = [{
    type: 'Tip',
    cardText: 'Get pre-approved before you start touring homes\nIt shows sellers you are ready and keeps your search on budget.',
    source: 'topic|Buyer|sample'
  }];
  const review = site.reviews.filter(r => plainText_(r.text).length >= 60)[0];
  if (review) samples.push({ type: 'Review', cardText: shorten_(plainText_(review.text), 260), source: 'review|' + review.id, doc: review });
  const listing = site.listings[0];
  if (listing) samples.push({ type: 'Home', cardText: '', source: listingSource_(listing), doc: listing });
  const blog = site.blog[0];
  if (blog) samples.push({ type: 'Home', cardText: '', source: 'blog|' + blog.id, doc: blog });

  const links = samples.map(sample => {
    const card = cardForPost_(sample, sample.doc, settings);
    const blob = renderCard_(card.design, card.fields, card.photoUrl);
    return card.design + ': ' + imagesFolder_().createFile(blob.setName('Sample ' + card.design + '.png')).getUrl();
  });
  say_('Sample cards saved to Drive (Social posts > Images):\n' + links.join('\n'));
}
