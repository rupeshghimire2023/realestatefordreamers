/**
 * Social posts for Real Estate for Dreamers: settings that rarely change.
 *
 * Everyday settings (post days and time, brokerage phone, hashtags, pause) are
 * in the spreadsheet's Settings tab. Keys and tokens live in Project Settings ->
 * Script properties, never in this code. Setup steps: README.md.
 */

const SITE_URL = 'https://realestatefordreamers.com';
const FIRESTORE_URL = 'https://firestore.googleapis.com/v1/projects/real-estate-for-dreamers-dc887/databases/(default)/documents';
const GRAPH_URL = 'https://graph.facebook.com/v25.0'; // Meta retires API versions after about two years
const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
const GROQ_MODEL = 'openai/gpt-oss-20b'; // check console.groq.com/docs/models if Groq retires it

const REALTOR = {
  name: 'Kritika Katwal',
  firstName: 'Kritika',
  brokerage: 'Main Street Realty Group',
  website: 'realestatefordreamers.com'
};

// Colours match the website (Tailwind orange and slate).
const BRAND = {
  orange: '#ea580c',
  orangeDark: '#c2410c',
  orangeLight: '#fff7ed',
  dark: '#0f172a',
  muted: '#cbd5e1',
  grey: '#64748b',
  white: '#ffffff',
  serif: 'Playfair Display',
  sans: 'Lato',
  logoUrl: SITE_URL + '/assets/brand/apple-touch-icon.png'
};

const SHEET_NAMES = { posts: 'Posts', topics: 'Topics', settings: 'Settings' };

// Posts tab columns in order: [field used in code, column header].
const POST_COLUMNS = [
  ['postAt', 'Post at'],
  ['status', 'Status'],
  ['type', 'Type'],
  ['image', 'Image'],
  ['caption', 'Caption'],
  ['hashtags', 'Hashtags'],
  ['notes', 'Notes'],
  ['cardText', 'Card text'],
  ['link', 'Link'],
  ['facebook', 'Facebook'],
  ['instagram', 'Instagram'],
  ['postedAt', 'Posted at'],
  ['source', 'Source']
];

const STATUS = {
  draft: 'Draft',
  approved: 'Approved',
  posting: 'Posting',
  posted: 'Posted',
  failed: 'Failed',
  skipped: 'Skipped'
};

// Home = one of her listings or blog posts. Custom = a post she adds herself.
const POST_TYPES = ['Tip', 'Home', 'Review', 'Custom'];

// An approved post this late is skipped instead of going out stale.
const LATE_LIMIT_MS = 2 * 24 * 60 * 60 * 1000;

// Settings tab: [setting, default value, what it does].
const SETTINGS = [
  ['Post days', 'Mon, Wed, Fri', 'Days of the week to post.'],
  ['Post time', '10:00', 'Time to post on those days (24-hour clock, Georgia time).'],
  ['Post types', 'Tip, Home, Review', 'What to post on each post day, in order. Tip = AI tip card, Home = a listing or blog post, Review = a client review. Falls back to a tip when there is nothing new.'],
  ['Brokerage phone', '', "Main Street Realty Group's office number. Georgia rules require it on posts about a specific home, so home posts wait until it is filled in."],
  ['Notify email', 'realestatefordreamers@gmail.com', 'Where drafts and problems are emailed. Separate several addresses with commas, for example to include the broker.'],
  ['Brand hashtags', '#RealEstateForDreamers #GeorgiaRealEstate #AtlantaRealEstate', 'Added to every post.'],
  ['Paused', 'No', 'Yes = no new drafts and nothing gets posted.']
];

// Evergreen tip topics; the Topics tab starts with these and Kritika can add more.
const TOPICS = [
  ['Pre-qualification vs. pre-approval: what each one means', 'Buyer'],
  ['How to get your home ready for listing photos', 'Seller'],
  ['Costs to plan for besides the down payment', 'Buyer'],
  ['Small repairs that make a big first impression on buyers', 'Seller'],
  ['A seasonal home maintenance checklist', 'Owner'],
  ['What earnest money is and how it works', 'Buyer'],
  ['Why pricing your home right from day one matters', 'Seller'],
  ['What happens during a home inspection', 'Buyer'],
  ['Decluttering tips before you list your home', 'Seller'],
  ['Where to keep your important home documents', 'Owner'],
  ['Needs vs. wants: building your home wish list', 'Buyer'],
  ['Curb appeal ideas you can do in a weekend', 'Seller'],
  ["What a buyer's agent does for you", 'Buyer'],
  ['What a comparative market analysis (CMA) is', 'Seller'],
  ['Simple ways to make your home more energy efficient', 'Owner'],
  ['Questions to ask at an open house', 'Buyer'],
  ['How home showings work and how to prepare for them', 'Seller'],
  ['What closing costs are', 'Buyer'],
  ['Selling and buying at the same time: how the timing can work', 'Seller'],
  ['Why every homeowner should know where the water shut-off valve is', 'Owner'],
  ['Why to avoid big purchases while you are buying a home', 'Buyer'],
  ['What happens after you accept an offer', 'Seller'],
  ['What the appraisal is and why the lender needs it', 'Buyer'],
  ['Moving day tips for a smoother move', 'Anyone'],
  ['New construction vs. resale: things to compare', 'Buyer'],
  ["Questions to ask your homeowner's insurance agent", 'Owner'],
  ['Buying a home from out of state: virtual tours and remote steps', 'Buyer'],
  ['How to decide whether it is the right time for you to sell', 'Seller'],
  ['Why the final walk-through matters', 'Buyer'],
  ['What "under contract" means', 'Anyone'],
  ['What happens on closing day', 'Buyer'],
  ['Getting to know an area before you buy: commute, errands and parks', 'Buyer']
];

// Fair housing (HUD and NAR guidance): describe the home, not who should live there.
// BLOCK phrases stop a post from going out; WARN phrases are flagged for a second look.
const FAIR_HOUSING_BLOCK = [
  /\b(?:perfect|ideal|great|suited|made|built)[\s-]+for[\s-]+(?:a[\s-]+|the[\s-]+)?(?:young[\s-]+|growing[\s-]+|big[\s-]+|large[\s-]+|small[\s-]+|new[\s-]+|older[\s-]+|active[\s-]+)?(?:famil(?:y|ies)|couples?|singles?|retirees?|seniors?|empty[\s-]*nesters?|young[\s-]+professionals?|professionals|bachelors?|students?|kids|children|newlyweds|parents)\b/,
  /\b(?:family|kid|child|senior)[\s-]*friendly\b/,
  /\b(?:safe|safer|safest|secure|dangerous|crime[\s-]*free|low[\s-]*crime|high[\s-]*crime|sketchy|rough|bad|good)[\s-]*(?:neighbou?rhoods?|areas?(?![\s-]*rugs?)|communit(?:y|ies)|part[\s-]+of[\s-]+town|streets?|zip[\s-]*codes?)\b/,
  /\b(?:good|great|better|best|top[\s-]*rated|excellent|highly[\s-]*rated|award[\s-]*winning|strong)[\s-]*schools?\b/,
  /\b(?:exclusive|restricted|integrated|segregated)[\s-]*(?:neighbou?rhoods?|areas?(?![\s-]*rugs?)|communit(?:y|ies))\b/,
  /\b(?:adults?[\s-]*only|no[\s-]+(?:kids|children)|singles[\s-]+only|couples[\s-]+only)\b/,
  /\b(?:mature|older|young)[\s-]+(?:communit(?:y|ies)|neighbou?rhoods?|residents|buyers|people|persons?)\b/
];
const FAIR_HOUSING_WARN = [
  /\b(?:christian|muslim|islamic|jewish|hindu|buddhist|catholic|church(?:es)?|mosques?|synagogues?|temples?)\b/,
  /\b(?:white|black|asian|hispanic|latino|latina|caucasian|ethnic|immigrants?|foreigners?|nepali|indian)[\s-]+(?:neighbou?rhoods?|areas?|communit(?:y|ies)|famil(?:y|ies)|buyers?|people)\b/,
  /\b(?:handicap(?:ped)?|crippled?|able[\s-]*bodied|wheelchair[\s-]*bound|mentally[\s-]+ill)\b/
];
