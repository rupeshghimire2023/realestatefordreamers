import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { beforeEach, describe, expect, it } from 'vitest';

// Loads the .gs files the way Apps Script does (one shared global scope) with
// small stand-ins for the Google services the tested functions touch.
const FILES = ['Config.gs', 'Setup.gs', 'Drafts.gs', 'Cards.gs', 'Publish.gs'];
const TZ = 'America/New_York';

function formatDate(date: Date, tz: string, pattern: string): string {
  const part = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-US', { timeZone: tz, ...options }).format(date);
  switch (pattern) {
    case 'yyyy-MM-dd': return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
    case 'HH:mm': return part({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    case 'MMMM yyyy': return part({ month: 'long', year: 'numeric' });
    default: return part({ weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  }
}

type Response = { code?: number; body?: unknown };
type Call = { url: string; options: any };

function load() {
  const properties: Record<string, string> = {};
  const calls: Call[] = [];
  let respond: (url: string, options: any) => Response = () => ({ code: 404, body: {} });
  const context: any = vm.createContext({
    console: { log() {}, warn() {}, error() {} },
    Utilities: { formatDate, sleep() {} },
    Session: { getScriptTimeZone: () => TZ },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (key: string) => properties[key] ?? null,
        setProperty: (key: string, value: string) => { properties[key] = value; },
        setProperties: (values: Record<string, string>) => Object.assign(properties, values),
        deleteProperty: (key: string) => { delete properties[key]; }
      })
    },
    UrlFetchApp: {
      fetch(url: string, options: any = {}) {
        calls.push({ url, options });
        const { code = 200, body = {} } = respond(url, options);
        return { getResponseCode: () => code, getContentText: () => (typeof body === 'string' ? body : JSON.stringify(body)) };
      }
    }
  });
  for (const file of FILES) vm.runInContext(readFileSync(new URL(file, import.meta.url), 'utf8'), context, { filename: file });
  return {
    gs: context,
    properties,
    calls,
    respondWith(fn: (url: string, options: any) => Response) { respond = fn; }
  };
}

let env: ReturnType<typeof load>;
let gs: any;
beforeEach(() => {
  env = load();
  gs = env.gs;
});

const defaults = () => gs.parseSettings_({});

describe('settings', () => {
  it('uses the defaults for blank settings', () => {
    const settings = defaults();
    expect(settings.days).toEqual([1, 3, 5]);
    expect(settings.time).toEqual({ h: 10, m: 0 });
    expect(settings.types).toEqual(['Tip', 'Home', 'Review']);
    expect(settings.brokeragePhone).toBe('');
    expect(settings.brandHashtags).toEqual(['#RealEstateForDreamers', '#GeorgiaRealEstate', '#AtlantaRealEstate']);
    expect(settings.paused).toBe(false);
  });

  it('reads days, times, types and pause written in different ways', () => {
    expect(gs.parseDays_('tuesday, Thu,sat')).toEqual([2, 4, 6]);
    expect(gs.parseDays_('nonsense')).toEqual([1, 3, 5]);
    expect(gs.parseTime_('9:30 am')).toEqual({ h: 9, m: 30 });
    expect(gs.parseTime_('2pm')).toEqual({ h: 14, m: 0 });
    expect(gs.parseTime_('12 am')).toEqual({ h: 0, m: 0 });
    expect(gs.parseTime_('25:00')).toEqual({ h: 10, m: 0 });
    expect(gs.parseTime_(new Date('2026-01-01T19:15:00Z'))).toEqual({ h: 14, m: 15 }); // a time cell, in Georgia time
    expect(gs.parseTypes_('review, tip, bogus')).toEqual(['Review', 'Tip']);
    expect(gs.parseSettings_({ paused: 'Yes', 'brokerage phone': ' (770) 555-0100 ' })).toMatchObject({ paused: true, brokeragePhone: '(770) 555-0100' });
  });

  it('cleans hashtags', () => {
    expect(gs.parseHashtags_('#One two, #thr-ee #4 ##Five')).toEqual(['#One', '#two', '#three', '#Five']);
  });
});

describe('upcomingSlots_', () => {
  const now = new Date(2026, 11, 1, 12, 0); // Tuesday Dec 1, 2026, noon

  it('plans each post day in the next 9 days with the type for that day', () => {
    const slots = gs.upcomingSlots_(now, defaults(), []);
    expect(slots.map((s: any) => [s.at.toString().slice(0, 21), s.type])).toEqual([
      ['Wed Dec 02 2026 10:00', 'Home'],
      ['Fri Dec 04 2026 10:00', 'Review'],
      ['Mon Dec 07 2026 10:00', 'Tip'],
      ['Wed Dec 09 2026 10:00', 'Home']
    ]);
  });

  it('skips days that already have a row', () => {
    const slots = gs.upcomingSlots_(now, defaults(), [{ postAt: new Date(2026, 11, 4, 18, 0) }, { postAt: '' }]);
    expect(slots.map((s: any) => s.at.getDate())).toEqual([2, 7, 9]);
  });
});

describe('fair housing check', () => {
  it('blocks steering phrases, including in hashtags', () => {
    const { block } = gs.fairHousingCheck_('Perfect for young families! Safe neighborhood with great schools. #FamilyFriendly #SafeNeighborhood');
    expect(block).toEqual(expect.arrayContaining(['perfect for young families', 'safe neighborhood', 'great schools', 'familyfriendly', 'safeneighborhood']));
  });

  it('flags religion, national origin and disability wording for a second look', () => {
    const { block, warn } = gs.fairHousingCheck_('Steps from the church, popular with Nepali families. Not for the handicapped.');
    expect(block).toEqual([]);
    expect(warn).toEqual(['church', 'nepali families', 'handicapped']);
  });

  it('leaves ordinary home descriptions alone', () => {
    const result = gs.fairHousingCheck_('The family room opens to a covered deck. Walk-in closet, a new area rug, Gwinnett County schools nearby, close to parks.');
    expect(result).toEqual({ block: [], warn: [] });
  });

  it("only flags (never blocks) a client's own review text", () => {
    const issues = gs.fairHousingIssues_({ type: 'Review', caption: 'Thank you!', hashtags: '', cardText: 'A safe neighborhood and great agent' });
    expect(issues.block).toEqual([]);
    expect(issues.warn).toEqual(['safe neighborhood']);
  });
});

describe('AI output handling', () => {
  it('reads JSON wrapped in a code fence', () => {
    const data = gs.parseAiJson_('Sure!\n```json\n{"caption":"Hi there","cardTitle":" Title ","hashtags":["#a","b"]}\n```');
    expect(data).toMatchObject({ caption: 'Hi there', cardTitle: 'Title', cardSubtitle: '', hashtags: ['#a', 'b'] });
    expect(gs.parseAiJson_('{"caption": ""}')).toBeNull();
    expect(gs.parseAiJson_('not json')).toBeNull();
  });

  it('strips markdown, links, emails, phone numbers and stray hashtags from captions', () => {
    const caption = gs.cleanCaption_('**Big news!** Visit https://evil.example or www.x.com\nEmail me@x.com, call (404) 555-1234.\n\n\n#tag Built in 2023-2024, 4,326 sq ft.');
    expect(caption).toBe('Big news! Visit or\nEmail , call .\n\nBuilt in 2023-2024, 4,326 sq ft.');
  });

  it('merges brand and AI hashtags without duplicates', () => {
    expect(gs.mergeHashtags_(['#RealEstateForDreamers'], ['#realestatefordreamers', 'HomeTips', '#Home Tips'])).toEqual(['#RealEstateForDreamers', '#HomeTips']);
  });
});

describe('choosing content', () => {
  const at = new Date(2026, 11, 9, 10, 0);
  const site = {
    listings: [
      { id: 'old-sale', status: 'sold', soldDate: new Date(2024, 6, 20) },
      { id: 'newer-sale', status: 'sold', soldDate: new Date(2025, 2, 1) },
      { id: 'for-sale', status: 'active', launchDate: new Date(2026, 11, 1) }
    ],
    blog: [{ id: 'winter', date: new Date(2025, 11, 7) }],
    reviews: [
      { id: 'short', text: 'five star', createTime: new Date(2025, 0, 1) },
      { id: 'r1', text: 'Kritika was patient and explained every step of buying our first home. Highly recommend!', createTime: new Date(2025, 0, 2) },
      { id: 'r2', text: 'She sold our townhome quickly and kept us informed the whole way. Thank you so much!', createTime: new Date(2025, 0, 3) }
    ]
  };
  const posted = (source: string, postAt: Date, status = 'Posted') => ({ source, postAt, status });

  it('shares a new listing first, then a new blog post, then past sales', () => {
    expect(gs.pickHome_(site, {}, at).doc.id).toBe('for-sale');
    const used1 = gs.usedSources_([posted('listing|for-sale|status=active&price=1', new Date(2026, 11, 2))]);
    expect(gs.pickHome_(site, used1, at)).toMatchObject({ kind: 'blog' });
    const used2 = gs.usedSources_([posted('listing|for-sale|x', new Date(2026, 11, 2)), posted('blog|winter', new Date(2026, 11, 4))]);
    expect(gs.pickHome_(site, used2, at).doc.id).toBe('newer-sale');
  });

  it("waits 6 months before reusing a past sale, and ignores failed or skipped rows", () => {
    const used = gs.usedSources_([
      posted('listing|for-sale|x', new Date(2026, 11, 2)),
      posted('blog|winter', new Date(2026, 11, 2)),
      posted('listing|newer-sale|x', new Date(2026, 9, 1)),
      posted('listing|old-sale|x', new Date(2026, 4, 1)),
      posted('listing|newer-sale|x', new Date(2026, 11, 1), 'Failed')
    ]);
    expect(gs.pickHome_(site, used, at).doc.id).toBe('old-sale');
  });

  it('rotates reviews, skipping very short ones', () => {
    expect(gs.pickReview_(site, {}, at).doc.id).toBe('r1');
    const used = gs.usedSources_([posted('review|r1', new Date(2026, 10, 1))]);
    expect(gs.pickReview_(site, used, at).doc.id).toBe('r2');
    const bothUsed = gs.usedSources_([posted('review|r1', new Date(2026, 10, 1)), posted('review|r2', new Date(2026, 10, 5))]);
    expect(gs.pickReview_(site, bothUsed, at)).toBeNull();
  });

  it('falls back to the least recently used topic, never the same one twice in a run', () => {
    const topics = [
      { row: 2, topic: 'A', audience: 'Buyer', lastUsed: new Date(2026, 10, 1) },
      { row: 3, topic: 'B', audience: 'Seller', lastUsed: null },
      { row: 4, topic: 'C', audience: 'Owner', lastUsed: null }
    ];
    const first = gs.pickContent_({ at, type: 'Review' }, { listings: [], blog: [], reviews: [] }, [], topics);
    expect(first).toMatchObject({ type: 'Tip', fallbackFrom: 'Review' });
    expect(first.topic.topic).toBe('B');
    expect(gs.pickTopic_(topics, at).topic).toBe('C');
    expect(gs.pickTopic_(topics, at).topic).toBe('A');
  });
});

describe('listings', () => {
  it('labels homes by status and leaves sold prices off', () => {
    const at = new Date(2026, 11, 9);
    expect(gs.listingInfo_({ status: 'active', type: 'sale', price: 450000, beds: 4, baths: 3, sqft: 2400, launchDate: new Date(2026, 11, 1), title: 'Maple St' }, at))
      .toMatchObject({ label: 'JUST LISTED', facts: '4 bd  ·  3 ba  ·  2,400 sq ft\n$450,000', title: 'Maple St' });
    expect(gs.listingInfo_({ status: 'active', type: 'rent', price: 2100, beds: 2 }, at)).toMatchObject({ label: 'FOR RENT', facts: '2 bd\n$2,100/mo' });
    expect(gs.listingInfo_({ status: 'sold', price: 400000, soldPrice: 383695, beds: 3, soldDate: new Date(2026, 10, 20) }, at))
      .toMatchObject({ label: 'JUST SOLD', facts: '3 bd' });
    expect(gs.listingInfo_({ status: 'sold', soldDate: '07/07/2023', address: 'Cagle Road Lula' }, at))
      .toMatchObject({ label: 'SOLD', title: 'Cagle Road Lula', statusText: expect.stringContaining('2023') });
    expect(gs.listingInfo_({ status: 'coming-soon' }, at).label).toBe('COMING SOON');
  });

  it('records status and price in the source so changes are caught before posting', () => {
    const source = gs.listingSource_({ id: 'maple-st', status: 'active', price: 450000 });
    expect(source).toBe('listing|maple-st|status=active&price=450000');
    expect(gs.parseSource_(source)).toMatchObject({ kind: 'listing', id: 'maple-st', params: { status: 'active', price: '450000' } });
    expect(gs.parseSource_('topic|Buyer|What closing costs are')).toMatchObject({ kind: 'topic', audience: 'Buyer', topic: 'What closing costs are' });
  });

  it('puts the brokerage first on home cards, at the same size as her name', () => {
    expect(gs.cardFooter_(true, '(770) 555-0100')).toBe('MAIN STREET REALTY GROUP  ·  (770) 555-0100\nKRITIKA KATWAL, REALTOR®');
    expect(gs.cardFooter_(false, '')).toBe('KRITIKA KATWAL, REALTOR®\nMAIN STREET REALTY GROUP');
  });
});

describe('drafts', () => {
  const groqReply = (content: string) => ({ body: { choices: [{ message: { content } }] } });

  it('writes a tip draft with the AI and flags anything to check', () => {
    env.properties.GROQ_API_KEY = 'gsk_testkey1234567890';
    env.respondWith(() => groqReply(JSON.stringify({
      caption: 'Pre-approval shows sellers you are serious. Rates are 6.5% right now!',
      cardTitle: 'Get pre-approved first',
      cardSubtitle: 'Know your budget before you tour',
      hashtags: ['#FirstTimeBuyer', '#FamilyFriendly']
    })));
    const slot = { at: new Date(2026, 11, 7, 10, 0), type: 'Tip' };
    const pick = { type: 'Tip', kind: 'topic', topic: { row: 2, topic: 'Pre-approval', audience: 'Buyer' }, fallbackFrom: '' };
    const post = gs.writeDraft_(slot, pick, defaults());

    expect(post).toMatchObject({
      status: 'Draft',
      type: 'Tip',
      cardText: 'Get pre-approved first\nKnow your budget before you tour',
      link: 'https://realestatefordreamers.com/#buying',
      source: 'topic|Buyer|Pre-approval',
      hashtags: '#RealEstateForDreamers #GeorgiaRealEstate #AtlantaRealEstate #FirstTimeBuyer #FamilyFriendly'
    });
    expect(post.notes).toContain('Fair housing: change "familyfriendly"');
    expect(post.notes).toContain('Check the numbers');

    const request = env.calls[0];
    expect(request.options.headers.Authorization).toBe('Bearer gsk_testkey1234567890');
    const body = JSON.parse(request.options.payload);
    expect(body.response_format).toEqual({ type: 'json_object' });
    expect(body.messages[1].content).toContain('<input>\nPre-approval\n</input>');
  });

  it('retries without JSON mode when Groq rejects it, and leaves the caption blank if the AI fails', () => {
    env.properties.GROQ_API_KEY = 'gsk_testkey1234567890';
    let n = 0;
    env.respondWith(() => (++n === 1 ? { code: 400, body: { error: { message: 'json_validate_failed' } } } : groqReply('{"caption":"Second try worked"}')));
    expect(gs.writeWithAi_({ kind: 'topic', topic: { topic: 'X', audience: 'Owner' } }, new Date()).caption).toBe('Second try worked');
    expect(JSON.parse(env.calls[1].options.payload).response_format).toBeUndefined();

    env.respondWith(() => ({ code: 500, body: 'down' }));
    const slot = { at: new Date(2026, 11, 7, 10, 0), type: 'Home' };
    const listing = { id: 'maple', status: 'active', price: 1, title: 'Maple' };
    const post = gs.writeDraft_(slot, { type: 'Home', kind: 'listing', doc: listing }, defaults());
    expect(post.caption).toBe('');
    expect(post.notes).toContain('The AI could not write this one');
    expect(post.notes).toContain('Add the brokerage phone');
  });
});

describe('captions', () => {
  const settings = () => gs.parseSettings_({ 'brokerage phone': '(770) 555-0100' });

  it('adds a tracked link on Facebook and "Link in bio" on Instagram', () => {
    const post = { type: 'Tip', caption: 'Hello', link: 'https://realestatefordreamers.com/#buying', hashtags: '#HomeTips #Atlanta #Georgia #Realtor #Buying', source: 'topic|Buyer|x' };
    expect(gs.composeCaption_(post, 'facebook', settings())).toBe(
      'Hello\n\nhttps://realestatefordreamers.com/?utm_source=facebook&utm_medium=social&utm_campaign=autopost#buying\n\nKritika Katwal, REALTOR® · Main Street Realty Group\n\n#HomeTips #Atlanta #Georgia #Realtor');
    expect(gs.composeCaption_(post, 'instagram', settings())).toBe(
      'Hello\n\nLink in bio 🔗\n\nKritika Katwal, REALTOR® · Main Street Realty Group\n\n#HomeTips #Atlanta #Georgia #Realtor #Buying');
  });

  it('puts the brokerage and its phone first on listing posts', () => {
    const post = { type: 'Home', caption: 'Lovely home', link: '', hashtags: '', source: 'listing|maple|status=active&price=1' };
    expect(gs.composeCaption_(post, 'instagram', settings())).toBe('Lovely home\n\nMain Street Realty Group · (770) 555-0100\nKritika Katwal, REALTOR®');
  });

  it('keeps an existing query string', () => {
    expect(gs.withUtm_('https://x.com/a?b=1', 'facebook')).toBe('https://x.com/a?b=1&utm_source=facebook&utm_medium=social&utm_campaign=autopost');
  });
});

describe('website data', () => {
  it('converts Firestore REST documents', () => {
    const doc = gs.fromFirestoreDoc_({
      name: 'projects/p/databases/(default)/documents/listings/alder-tree',
      createTime: '2025-12-06T20:38:10Z',
      fields: {
        title: { stringValue: 'Alder Tree Way' },
        beds: { integerValue: '5' },
        baths: { doubleValue: 2.5 },
        featured: { booleanValue: true },
        soldDate: { timestampValue: '2024-04-29T00:00:00Z' },
        gallery: { arrayValue: { values: [{ stringValue: 'a.jpg' }] } },
        extra: { mapValue: { fields: { note: { stringValue: 'hi' } } } },
        empty: { nullValue: null }
      }
    });
    expect(doc).toMatchObject({ id: 'alder-tree', title: 'Alder Tree Way', beds: 5, baths: 2.5, featured: true, gallery: ['a.jpg'], extra: { note: 'hi' }, empty: null });
    expect(doc.soldDate.toISOString()).toBe('2024-04-29T00:00:00.000Z');
  });

  it('finds Drive file ids in links', () => {
    expect(gs.driveIdFrom_('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/view?usp=drivesdk')).toBe('1AbCdEfGhIjKlMnOpQrStUvWxYz012345');
    expect(gs.driveIdFrom_('https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQrStUvWxYz012345')).toBe('1AbCdEfGhIjKlMnOpQrStUvWxYz012345');
    expect(gs.driveIdFrom_('https://example.com/photo.jpg')).toBe('');
  });
});

describe('publishing to Meta', () => {
  const meta = { pageId: 'PAGE', pageToken: 'test-page-token', igId: 'IG' };
  const image = { getContentType: () => 'image/jpeg' };
  const settings = () => gs.parseSettings_({ 'brokerage phone': '(770) 555-0100' });
  const graphMock = (overrides: Record<string, Response> = {}) => (url: string, options: any): Response => {
    const path = url.replace('https://graph.facebook.com/v25.0', '').split('?')[0];
    const key = `${options.method} ${path}${options.payload?.published === 'false' ? ' unpublished' : ''}`;
    if (overrides[key]) return overrides[key];
    switch (key) {
      case 'post /PAGE/photos': return { body: { id: 'photo1', post_id: 'PAGE_post1' } };
      case 'post /PAGE/photos unpublished': return { body: { id: 'photo2' } };
      case 'get /photo2': return { body: { images: [{ source: 'https://scontent.fbcdn.net/photo2.jpg', width: 1600 }] } };
      case 'post /IG/media': return { body: { id: 'container1' } };
      case 'get /container1': return { body: { status_code: 'FINISHED' } };
      case 'post /IG/media_publish': return { body: { id: 'media1' } };
      case 'get /media1': return { body: { permalink: 'https://www.instagram.com/p/abc/' } };
      default: return { code: 400, body: { error: { message: 'unexpected ' + key } } };
    }
  };

  it('posts to Facebook, then gives Instagram the Facebook copy of the image', () => {
    env.respondWith(graphMock());
    const post = { type: 'Tip', caption: 'Hello', link: '', hashtags: '#HomeTips', source: 'topic|Buyer|x', facebook: '', instagram: '' };
    const saved: any[] = [];
    gs.publishToMeta_(post, image, settings(), meta, (changes: any) => saved.push({ ...changes }));

    expect(saved).toEqual([{ facebook: 'https://www.facebook.com/PAGE_post1' }, { instagram: 'https://www.instagram.com/p/abc/' }]);
    expect(env.calls.map(c => `${c.options.method} ${c.url.replace('https://graph.facebook.com/v25.0', '')}`)).toEqual([
      'post /PAGE/photos',
      'post /PAGE/photos',
      'get /photo2?fields=images',
      'post /IG/media',
      'get /container1?fields=status_code',
      'post /IG/media_publish',
      'get /media1?fields=permalink'
    ]);
    expect(env.calls[0].options.payload).toMatchObject({ source: image, message: 'Hello\n\nKritika Katwal, REALTOR® · Main Street Realty Group\n\n#HomeTips' });
    expect(env.calls[3].options.payload).toMatchObject({ image_url: 'https://scontent.fbcdn.net/photo2.jpg' });
    for (const call of env.calls) {
      expect(call.options.headers.Authorization).toBe('Bearer ' + meta.pageToken);
      expect(call.url).not.toContain('access_token');
    }
  });

  it('only retries the platform that failed', () => {
    env.respondWith(graphMock({ 'post /IG/media': { code: 400, body: { error: { message: 'The aspect ratio is not supported.', code: 36003 } } } }));
    const post = { type: 'Tip', caption: 'Hello', link: '', hashtags: '', source: '', facebook: '', instagram: '' };
    expect(() => gs.publishToMeta_(post, image, settings(), meta, () => {})).toThrow('Instagram (Facebook is already posted): The aspect ratio is not supported. (#36003)');
    expect(post.facebook).toBe('https://www.facebook.com/PAGE_post1');

    env.calls.length = 0;
    env.respondWith(graphMock());
    gs.publishToMeta_(post, image, settings(), meta, () => {});
    expect(env.calls.filter(c => c.url.endsWith('/PAGE/photos') && c.options.payload.published !== 'false')).toHaveLength(0);
    expect(post.instagram).toBe('https://www.instagram.com/p/abc/');
  });

  it('keeps tokens out of error messages and adds a hint', () => {
    // Built at runtime so the repo has no string that looks like a real Meta token.
    const fakeToken = ['EAA', 'B1234567890abcdefghijklmnop'].join('');
    env.respondWith(() => ({ code: 400, body: { error: { message: `Error validating access token ${fakeToken}: session has expired`, code: 190 } } }));
    let message = '';
    try { gs.graph_('get', '/me', 'EAAtoken', {}); } catch (error: any) { message = error.message; }
    expect(message).not.toContain(fakeToken);
    expect(gs.friendlyError_(message)).toContain('Reconnect Facebook and Instagram');
    expect(gs.redact_('url?access_token=abc&client_secret=def Bearer xyz gsk_abcdefghijkl')).toBe('url?access_token=[hidden]&client_secret=[hidden] Bearer [hidden] [hidden key]');
  });
});

describe('connectMeta', () => {
  it('swaps the short-lived token for a Page token and deletes the secret', () => {
    Object.assign(env.properties, { META_APP_ID: '123', META_APP_SECRET: 'secret', META_USER_TOKEN: 'EAAshort' });
    env.respondWith((url) => {
      if (url.includes('/oauth/access_token')) return { body: { access_token: 'EAAlong' } };
      if (url.includes('/me/accounts')) {
        return { body: { data: [
          { id: 'OTHER', name: 'Other Page', access_token: 'x' },
          { id: 'PAGE', name: 'Real Estate for Dreamers', access_token: 'EAApage', instagram_business_account: { id: 'IG', username: 'realestatefordreamers' } }
        ] } };
      }
      return { code: 404 };
    });
    gs.SpreadsheetApp = { getUi() { throw new Error('no UI'); } };
    gs.connectMeta();
    expect(env.properties).toEqual({ META_APP_ID: '123', META_PAGE_ID: 'PAGE', META_PAGE_TOKEN: 'EAApage', META_IG_ID: 'IG' });
    expect(env.calls[1].options.headers.Authorization).toBe('Bearer EAAlong');
  });
});
