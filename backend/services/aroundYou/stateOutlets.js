/**
 * Each state's capitol outlet: the newsroom that covers its state government, from States Newsroom's own list on
 * statesnewsroom.com (39 of its own, 11 partners; read 2026-11-24). Every feed below answered through the fetch guard
 * that day with stories from the last week. All are free to read. The source finder proposes the region's state outlet
 * first, with no Claude call; piece 2's "Across <State>" reads the rows it makes (`rss:state_<xx>`).
 */

// Sites whose own terms forbid what Pantopus does with a feed: automated access, AI use, or commercial use of what is
// read there (each read on the site's own terms page, December 3, 2026). A site covers its subdomains. Nothing reads
// one by rule: robots checks answer "no" for it (sourceFinder.robotsReader), the finder never proposes it, a state's
// outlet or extra on it is written as paused by its terms, and the feeds job pauses any row on it (sourceHealth.termsPass).
// Turn one on only with the site's written permission: Approve the row under "Paused or quarantined" on
// /app/admin/sources (a person's decision stands), or delete the site's line here.
const STATE_OF_HAWAII = "The State of Hawaii's terms of use (every hawaii.gov site) forbid automated access, and commercial "
  + 'use of its data, without a written agreement with the State';
const TERMS_FORBID = Object.freeze({
  'civilbeat.org': "Civil Beat's terms of service forbid scraping and any AI use of its content",
  'calmatters.org': "CalMatters' terms of use forbid automated access to its site",
  'hawaii.gov': STATE_OF_HAWAII,
  'ehawaii.gov': STATE_OF_HAWAII,
});

/** Why a site's own terms keep Pantopus from reading `address`, or null. */
function termsForbid(address) {
  let host;
  try {
    host = new URL(String(address || '')).hostname.toLowerCase().replace(/\.$/, '');
  } catch {
    return null;
  }
  const site = Object.keys(TERMS_FORBID).find((name) => host === name || host.endsWith(`.${name}`));
  return site ? TERMS_FORBID[site] : null;
}

// `paused`: an outlet whose own terms forbid what Pantopus does with a feed (read on its site December 3, 2026). Its
// state keeps its region (recalls, statewide newsrooms, rivers and forecasts through its counties); the outlet is
// written as paused by its terms and never read, never turned on by a rule. Turn one on only with the outlet's written
// permission: delete its `paused` line here (the next daily state check reads it again), or Approve it under
// "Paused or quarantined" on /app/admin/sources (a person's decision stands).
const STATE_OUTLETS = Object.freeze({
  AL: { name: 'Alabama Reflector', feed: 'https://alabamareflector.com/feed/' },
  AK: { name: 'Alaska Beacon', feed: 'https://alaskabeacon.com/feed/' },
  AZ: { name: 'Arizona Mirror', feed: 'https://azmirror.com/feed/' },
  AR: { name: 'Arkansas Advocate', feed: 'https://arkansasadvocate.com/feed/' },
  CA: { name: 'CalMatters', feed: 'https://calmatters.org/feed/', paused: TERMS_FORBID['calmatters.org'] },
  CO: { name: 'Colorado Newsline', feed: 'https://coloradonewsline.com/feed/' },
  CT: { name: 'CT Mirror', feed: 'https://ctmirror.org/feed/' },
  DE: { name: 'Spotlight Delaware', feed: 'https://spotlightdelaware.org/feed/' },
  FL: { name: 'Florida Phoenix', feed: 'https://floridaphoenix.com/feed/' },
  GA: { name: 'Georgia Recorder', feed: 'https://georgiarecorder.com/feed/' },
  HI: { name: 'Honolulu Civil Beat', feed: 'https://www.civilbeat.org/feed/', paused: TERMS_FORBID['civilbeat.org'] },
  ID: { name: 'Idaho Capital Sun', feed: 'https://idahocapitalsun.com/feed/' },
  IL: { name: 'Capitol News Illinois', feed: 'https://capitolnewsillinois.com/feed/' },
  IN: { name: 'Indiana Capital Chronicle', feed: 'https://indianacapitalchronicle.com/feed/' },
  IA: { name: 'Iowa Capital Dispatch', feed: 'https://iowacapitaldispatch.com/feed/' },
  KS: { name: 'Kansas Reflector', feed: 'https://kansasreflector.com/feed/' },
  KY: { name: 'Kentucky Lantern', feed: 'https://kentuckylantern.com/feed/' },
  LA: { name: 'Louisiana Illuminator', feed: 'https://lailluminator.com/feed/' },
  ME: { name: 'Maine Morning Star', feed: 'https://mainemorningstar.com/feed/' },
  MD: { name: 'Maryland Matters', feed: 'https://marylandmatters.org/feed/' },
  MA: { name: 'CommonWealth Beacon', feed: 'https://commonwealthbeacon.org/feed/' },
  MI: { name: 'Michigan Advance', feed: 'https://michiganadvance.com/feed/' },
  MN: { name: 'Minnesota Reformer', feed: 'https://minnesotareformer.com/feed/' },
  MS: { name: 'Mississippi Today', feed: 'https://mississippitoday.org/feed/' },
  MO: { name: 'Missouri Independent', feed: 'https://missouriindependent.com/feed/' },
  MT: { name: 'Daily Montanan', feed: 'https://dailymontanan.com/feed/' },
  NE: { name: 'Nebraska Examiner', feed: 'https://nebraskaexaminer.com/feed/' },
  NV: { name: 'Nevada Current', feed: 'https://nevadacurrent.com/feed/' },
  NH: { name: 'New Hampshire Bulletin', feed: 'https://newhampshirebulletin.com/feed/' },
  NJ: { name: 'New Jersey Monitor', feed: 'https://newjerseymonitor.com/feed/' },
  NM: { name: 'Source New Mexico', feed: 'https://sourcenm.com/feed/' },
  NY: { name: 'New York Focus', feed: 'https://nysfocus.com/feed/' },
  NC: { name: 'NC Newsline', feed: 'https://ncnewsline.com/feed/' },
  ND: { name: 'North Dakota Monitor', feed: 'https://northdakotamonitor.com/feed/' },
  OH: { name: 'Ohio Capital Journal', feed: 'https://ohiocapitaljournal.com/feed/' },
  OK: { name: 'Oklahoma Voice', feed: 'https://oklahomavoice.com/feed/' },
  OR: { name: 'Oregon Capital Chronicle', feed: 'https://oregoncapitalchronicle.com/feed/' },
  PA: { name: 'Pennsylvania Capital-Star', feed: 'https://penncapital-star.com/feed/' },
  RI: { name: 'Rhode Island Current', feed: 'https://rhodeislandcurrent.com/feed/' },
  SC: { name: 'SC Daily Gazette', feed: 'https://scdailygazette.com/feed/' },
  SD: { name: 'South Dakota Searchlight', feed: 'https://southdakotasearchlight.com/feed/' },
  TN: { name: 'Tennessee Lookout', feed: 'https://tennesseelookout.com/feed/' },
  // The site's own /feed/ redirects here, to another host the fetcher would not follow.
  TX: { name: 'The Texas Tribune', feed: 'https://feeds.texastribune.org/feeds/main/' },
  UT: { name: 'Utah News Dispatch', feed: 'https://utahnewsdispatch.com/feed/' },
  VT: { name: 'VTDigger', feed: 'https://vtdigger.org/feed/' },
  VA: { name: 'Virginia Mercury', feed: 'https://virginiamercury.com/feed/' },
  WA: { name: 'Washington State Standard', feed: 'https://washingtonstatestandard.com/feed/' },
  WV: { name: 'West Virginia Watch', feed: 'https://westvirginiawatch.com/feed/' },
  WI: { name: 'Wisconsin Examiner', feed: 'https://wisconsinexaminer.com/feed/' },
  WY: { name: 'WyoFile', feed: 'https://wyofile.com/feed/' },
});

/** The state's capitol outlet ({ name, feed }), or null. `state` is the two-letter code. */
function stateOutlet(state) {
  return STATE_OUTLETS[String(state || '').trim().toUpperCase()] || null;
}

// More statewide sources a state's region reads (Around you Magazine build, spec section 3.5), each checked live
// before it is turned on, as the capitol outlet is. `id` is the source id's tail (rss:<id>). Brief-only unless
// `rights` says otherwise; `kind` is the rule shown on /app/admin/sources; `paused` as for an outlet above.
const STATE_EXTRAS = Object.freeze({
  // Read 2026-12-02: 15 items, the newest the day before (invw.org redirects to this site).
  WA: [{ id: 'investigatewest', name: 'InvestigateWest', feed: 'https://www.investigatewest.org/latest/rss/' }],
  // The governors' own newsrooms (public record), where the capitol outlet is paused by its own terms, so Across
  // <State> carries the state's own news (December 3, 2026). Each read that day through the guard and robots.txt:
  // 10 items, all from the last two weeks. Their items meet the same calm-politics and opinion filters as any outlet's,
  // and their briefs say what was announced, not the office's praise of it. California's site puts its own content in
  // the public domain ("Conditions of Use", Ownership). Hawaii's is paused by the State's terms of use (TERMS_FORBID).
  CA: [{
    id: 'gov_ca_newsroom', name: 'Office of the Governor of California', feed: 'https://www.gov.ca.gov/feed/',
    rights: 'civic_full', kind: 'government',
  }],
  HI: [{
    id: 'gov_hi_newsroom', name: 'Office of the Governor of Hawaii', feed: 'https://governor.hawaii.gov/feed/',
    rights: 'civic_full', kind: 'government', paused: TERMS_FORBID['hawaii.gov'],
  }],
});

/** A state's extra statewide sources: [{ id, name, feed, rights?, kind?, paused? }]. */
function stateExtras(state) {
  return STATE_EXTRAS[String(state || '').trim().toUpperCase()] || [];
}

module.exports = { STATE_OUTLETS, stateOutlet, STATE_EXTRAS, stateExtras, TERMS_FORBID, termsForbid };
