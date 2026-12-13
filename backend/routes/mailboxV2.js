const express = require('express');
const router = express.Router();
const supabaseAdmin = require('../config/supabaseAdmin');
const directDb = require('../config/directDb');
// canAccessMail / readableMail: the mailbox's per-item rule (own mail, or mail
// for a Home whose mail the caller may read). Every per-item route checks it
// before reading or changing anything and otherwise answers its not-found.
const {
  getAccessibleHomeIds, trustedHomeIdsOrThrow, canAccessMail, readableMail, homesMailFilter, visibleMailFilter, visibleMailIds,
  removedMailInfo, sendHomeMailRemovedNotice, mailReaderIdsOrThrow, mailHomesOrThrow, mailboxHomesDirect, sendMailUnavailable,
  onlyDelivered, restoreWindowOver,
} = require('../utils/homeMailAccess');
const { isLaunchFeatureEnabled } = require('../utils/featureFlags');
// Mail comes in the morning (SRV-1): the delivery rule every writer follows, and the mailbox's delivery line.
const mailDelivery = require('../services/mailDelivery');
// What the apps read about a piece (SRV-2): kind, from_pantopus, postmark, on_counter, summary; the kept summaries;
// the Vault's folders (Home folders belong to the Home).
const mailPiece = require('../services/mailPiece');
// The travelling card (launch key card_travel): a travelling card's view for its reader.
const cardTravel = require('../services/cardTravel');
const holidayCards = require('../services/holidayCards');
const cardMedia = require('../services/holidayCardMedia');
const mailSummaries = require('../services/mailSummaries');
const mailVault = require('../services/mailVault');
const mailEnclosures = require('../services/mailEnclosures');
const mailVacation = require('../services/mailVacation');
const pantopusLetters = require('../services/pantopusLetters');
// A bill's invoice, read live (SRV-7).
const { attachInvoices } = require('../services/invoiceBills');
const { MAIL_HOME_NEEDS_PROOF, MAIL_NOT_FOUND } = require('../utils/homeMailAccess');
const verifyToken = require('../middleware/verifyToken');
const validate = require('../middleware/validate');
const Joi = require('joi');
const logger = require('../utils/logger');
const mailObjects = require('../services/mailObjectStorage');
const mailPrivateMedia = require('../services/mailPrivateMedia');
const { chosenUsernameOrNull } = require('../utils/personalUsername');
// Other people are named the way neighbors see them: by their Local Profile (a business by the business).
const { loadChatPeople } = require('../services/chatPeople');
const { localDisplayNames } = require('../utils/identityProfiles');
// A letter sent as a business names the business to everyone it reaches, never the person who sent it.
const { presentMailSender, nameMailSender, nameMailSenders } = require('../utils/mailSenderView');
// The Home drawer's "Local Offers" shelf (Wave E; behind the FeatureFlag row business_mail_campaigns).
const localOffers = require('../services/mailCampaigns/shelf');

// ============ VALIDATION SCHEMAS ============

const resolveRoutingSchema = Joi.object({
  mailId: Joi.string().uuid().required(),
  drawer: Joi.string().valid('personal', 'home', 'business').required(),
  addAlias: Joi.boolean().optional(),
  aliasString: Joi.string().max(255).optional(),
});

const updatePackageStatusSchema = Joi.object({
  status: Joi.string().valid('pre_receipt', 'in_transit', 'out_for_delivery', 'delivered', 'exception').required(),
  location: Joi.string().max(500).optional(),
  photoUrl: Joi.string().uri().optional(),
  deliveryLocationNote: Joi.string().max(500).optional(),
});

const openOfferSchema = Joi.object({
  offerId: Joi.string().uuid().required(),
});

const closeOfferSchema = Joi.object({
  dwellMs: Joi.number().integer().min(0).required(),
});

const logEventSchema = Joi.object({
  eventType: Joi.string().max(100).required(),
  mailId: Joi.string().uuid().optional().allow(null),
  metadata: Joi.object().unknown(true).optional(),
});

// ============ HELPERS ============


async function getHomeResidents(homeId) {
  const { data } = await supabaseAdmin
    .from('HomeOccupancy')
    .select('user_id, User!inner(id, name, username)')
    .eq('home_id', homeId)
    .eq('is_active', true);
  return data || [];
}

async function getHomeAliases(homeId) {
  const { data } = await supabaseAdmin
    .from('MailAlias')
    .select('*')
    .eq('home_id', homeId);
  return data || [];
}

function normalizeNameForMatch(name) {
  return (name || '').trim().toLowerCase().replace(/[^a-z\s]/g, '');
}

function fuzzyNameScore(input, target) {
  const a = normalizeNameForMatch(input);
  const b = normalizeNameForMatch(target);
  if (a === b) return 1.0;
  if (b.includes(a) || a.includes(b)) return 0.9;
  // Simple word overlap
  const aWords = a.split(/\s+/).filter(Boolean);
  const bWords = b.split(/\s+/).filter(Boolean);
  const overlap = aWords.filter(w => bWords.includes(w)).length;
  const maxLen = Math.max(aWords.length, bWords.length);
  return maxLen > 0 ? overlap / maxLen : 0;
}

const HOUSEHOLD_PATTERNS = [
  'resident', 'household', 'occupant', 'current resident',
  'the family', 'or current resident',
];

function isHouseholdAddressed(recipientName) {
  const n = normalizeNameForMatch(recipientName);
  return HOUSEHOLD_PATTERNS.some(p => n.includes(p)) || /the\s+\w+\s+family/.test(n);
}

// ============ ROUTING ENGINE ============

async function routeMail(recipientName, recipientAddressId, homeId) {
  // Step 1: Get home profile
  if (!homeId && recipientAddressId) {
    const { data: home } = await supabaseAdmin
      .from('Home')
      .select('id')
      .eq('id', recipientAddressId)
      .single();
    if (!home) return { drawer: null, method: 'unknown_address', confidence: 0 };
    homeId = home.id;
  }
  if (!homeId) return { drawer: null, method: 'unknown_address', confidence: 0 };

  // Step 2: Check if addressed to household
  if (isHouseholdAddressed(recipientName)) {
    return { drawer: 'home', privacy: 'shared_household', method: 'household_pattern', confidence: 1.0, homeId };
  }

  // Step 3: Check business match
  const { data: businesses } = await supabaseAdmin
    .from('Business')
    .select('id, name, username')
    .eq('home_id', homeId);

  if (businesses && businesses.length > 0) {
    for (const biz of businesses) {
      const score = fuzzyNameScore(recipientName, biz.name);
      if (score >= 0.85) {
        return { drawer: 'business', privacy: 'business_team', method: 'business_match', confidence: score, homeId, businessId: biz.id };
      }
    }
  }

  // Step 4: Check resident match
  const residents = await getHomeResidents(homeId);
  const aliases = await getHomeAliases(homeId);
  let bestMatch = null;
  let bestScore = 0;

  for (const r of residents) {
    const user = r.User;
    if (!user) continue;
    const score = fuzzyNameScore(recipientName, user.name);
    if (score > bestScore) {
      bestScore = score;
      bestMatch = { userId: user.id };
    }
  }

  // Check aliases
  for (const alias of aliases) {
    const score = fuzzyNameScore(recipientName, alias.alias);
    if (score > bestScore) {
      bestScore = score;
      bestMatch = { userId: alias.user_id, alias: alias.alias };
    }
  }

  if (bestScore >= 0.85) {
    return {
      drawer: 'personal', privacy: 'private_to_person', method: 'resident_match',
      confidence: bestScore, homeId, userId: bestMatch.userId,
    };
  }

  if (bestScore >= 0.6) {
    // The envelope's name is matched against the account name, but the resident is shown by the name they show their
    // household (their Local Profile's); an alias is shown as the household wrote it.
    const names = bestMatch.alias ? null : await localDisplayNames([bestMatch.userId]).catch(() => new Map());
    return {
      drawer: null, method: 'disambiguation_needed', confidence: bestScore,
      homeId, bestMatchUserId: bestMatch.userId, bestMatchName: bestMatch.alias || names.get(String(bestMatch.userId)) || null,
    };
  }

  return { drawer: null, method: 'no_match', confidence: bestScore, homeId };
}

async function logMailEvent(eventType, mailId, userId, metadata = {}) {
  try {
    await supabaseAdmin
      .from('MailEvent')
      .insert({ event_type: eventType, mail_id: mailId, user_id: userId, metadata });
  } catch (err) {
    logger.error('Failed to log mail event', { eventType, mailId, err: err.message });
  }
}

function resolveSenderDisplay(mail) {
  const senderDisplay = typeof mail?.sender_display === 'string' ? mail.sender_display.trim() : '';
  if (senderDisplay) return senderDisplay;

  const senderName = typeof mail?.sender?.name === 'string' ? mail.sender.name.trim() : '';
  if (senderName) return senderName;

  const senderUsername = chosenUsernameOrNull(typeof mail?.sender?.username === 'string' ? mail.sender.username : '') || '';
  if (senderUsername) return senderUsername;

  const senderBusiness = typeof mail?.sender_business_name === 'string' ? mail.sender_business_name.trim() : '';
  if (senderBusiness) return senderBusiness;

  return 'Someone';
}

function resolveSenderTrust(mail) {
  const trust = typeof mail?.sender_trust === 'string' ? mail.sender_trust.trim() : '';
  if (['verified_gov', 'verified_utility', 'verified_business', 'pantopus_user', 'unknown'].includes(trust)) {
    return trust;
  }

  // A business name alone is not verification: senders could type any name. Only a stored sender_trust says
  // 'verified_business' (POST /api/mailbox/send sets it for a verified business the sender may send for).
  if (mail?.sender_user_id || mail?.sender?.name || mail?.sender?.username) return 'pantopus_user';
  return 'unknown';
}

// ============ ROUTES ============

// The Homes whose mail they may read, read once: the counts use them (failing closed to none, as
// getAccessibleHomeIds does), and `homes` (the Homes this person lives at, and whether each one's mail is open to them
// yet, D1: only after the address is proven) marks which are open. A failed read lists none rather than failing the
// mailbox. Both reads go out together.
function apiDrawerHomes(userId) {
  const openRead = trustedHomeIdsOrThrow(userId);
  const homesRead = mailHomesOrThrow(userId, { openHomeIds: openRead }).catch((error) => {
    logger.error('GET /drawers: homes unavailable', { error: error.message });
    return [];
  });
  const idsRead = openRead.catch((error) => {
    logger.error('getAccessibleHomeIds: failing closed', { userId, error: error.message });
    return [];
  });
  return Promise.all([idsRead, homesRead]).then(([homeIds, homes]) => ({ homeIds, homes }));
}

// DIRECT_DB_READS (config/directDb.js) picks the path for those two reads, as for the Home access check
// (utils/homePermissions.js): "on" reads both in one direct query (mailboxHomesDirect) and falls back to the Data API
// on any failure; "shadow" answers from the Data API and compares.
async function drawerHomes(userId) {
  const mode = directDb.mode();
  if (mode === 'on') {
    try {
      return await mailboxHomesDirect(userId);
    } catch (error) {
      directDb.fellBack('mailbox_homes', error);
      return apiDrawerHomes(userId);
    }
  }
  if (mode !== 'shadow') return apiDrawerHomes(userId);
  const started = performance.now();
  const direct = mailboxHomesDirect(userId)
    .then((value) => ({ value, ms: performance.now() - started }), (error) => ({ error }));
  const answer = await apiDrawerHomes(userId);
  const apiMs = performance.now() - started;
  direct.then(({ value, ms, error }) => directDb.compared('mailbox_homes', error ? { error } : {
    differs: ['homeIds', 'homes'].filter((part) => JSON.stringify(value[part]) !== JSON.stringify(answer[part])),
    directMs: ms, apiMs }));
  return answer;
}

// GET /api/mailbox/v2/drawers — Get drawer metadata (unread counts, icons)
router.get('/drawers', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const { homeIds, homes } = await drawerHomes(userId);
    const now = new Date();

    // Count unread + urgent per drawer in parallel. Only incoming mail counts
    // (the Incoming tab's filter): dismissed, filed and archived letters left it,
    // and a piece waiting for its morning round isn't there yet. A bundle counts
    // once, as Incoming shows it, while any of its pieces is unopened (SRV-5).
    const countForDrawer = async (drawer) => {
      if (drawer === 'home' && homeIds.length === 0) return { unread_count: 0, urgent_count: 0, last_item_at: null };
      const unopened = (select, options) => {
        let query = onlyDelivered(supabaseAdmin
          .from('Mail')
          .select(select, options)
          .eq('drawer', drawer)
          .eq('viewed', false)
          .in('lifecycle', ['delivered', 'opened'])
          .eq('archived', false)
          .is('deleted_at', null)
          // A bundle is a wrapper: it counts through its pieces.
          .or('mail_object_type.is.null,mail_object_type.neq.bundle'), now);
        if (drawer === 'personal' || drawer === 'earn') {
          query = query.eq('recipient_user_id', userId);
        } else if (drawer === 'home') {
          // Only Home letters the Home mail rule shows this member (M01).
          query = query.or(homesMailFilter(homeIds, userId));
        } else if (drawer === 'business') {
          // The Business list's rule (the caller's own letters, or Home letters filed there that they may read).
          query = query.or(visibleMailFilter(userId, homeIds));
        }
        return query;
      };

      try {
        // The newest unopened pieces. When that is all of them (fewer than asked for came back), they give the
        // count too; a fuller drawer is counted.
        const { data, error } = await unopened('priority, delivered_at, bundle_id')
          .order('delivered_at', { ascending: false }).limit(mailDelivery.LISTED_PIECES_MAX);
        if (error) throw new Error(error.message);
        const unreadCount = (data || []).length < mailDelivery.LISTED_PIECES_MAX
          ? mailDelivery.countListedPieces(data || []) : await mailDelivery.countPieces(unopened);
        const urgent = (data || []).filter(m => m.priority === 'urgent' || m.priority === 'high');
        const urgentCount = urgent.filter(m => !m.bundle_id).length
          + new Set(urgent.filter(m => m.bundle_id).map(m => m.bundle_id)).size;
        return { unread_count: unreadCount, urgent_count: urgentCount, last_item_at: data?.[0]?.delivered_at || null };
      } catch (error) {
        logger.error(`Failed to count drawer ${drawer}`, { error: error.message });
        return { unread_count: 0, urgent_count: 0, last_item_at: null };
      }
    };

    // Letters from Pantopus (SRV-6): the welcome letter on the first open, in the box at once, and a welcome to each
    // Home whose mail they can now open (with the morning's mail). Once each.
    await pantopusLetters.ensureWelcomeLetter(userId, { homes });
    await pantopusLetters.ensureHomeLetters(userId, homes);
    // When the mail came and when it comes next. A failed read leaves it out rather than failing the mailbox.
    const deliveryRead = mailDelivery.deliverySummary({ userId, homeIds, now }).catch((error) => {
      logger.error('GET /drawers: delivery line unavailable', { error: error.message });
      return null;
    });
    // The vacation hold in effect or the next one, with how many pieces it holds (SRV-5).
    const vacationRead = mailVacation.vacationLine(userId, now).catch((error) => {
      logger.error('GET /drawers: vacation line unavailable', { error: error.message });
      return null;
    });
    // Sent, with the mailbox on: whether they've sent a card, and how many wait for the 7 a.m. pickup (the mailbox's
    // flag). A failed read leaves it null rather than failing the mailbox.
    const sentOn = isLaunchFeatureEnabled('mailbox');
    const sentRead = sentOn ? holidayCards.sentLine(userId, now).catch((error) => {
      logger.error('GET /drawers: sent line unavailable', { error: error.message });
      return null;
    }) : null;
    const [personal, home, business, earn, delivery, vacation, sent] = await Promise.all([
      countForDrawer('personal'),
      countForDrawer('home'),
      countForDrawer('business'),
      countForDrawer('earn'),
      deliveryRead,
      vacationRead,
      sentRead,
    ]);

    res.json({
      drawers: [
        { drawer: 'personal', display_name: 'Personal', icon: '📬', ...personal },
        { drawer: 'home', display_name: 'Home', icon: '🏠', ...home },
        { drawer: 'business', display_name: 'Business', icon: '💼', ...business },
        { drawer: 'earn', display_name: 'Earn', icon: '💰', ...earn },
      ],
      // The Mail tab's badge: unopened, delivered pieces in Me, Home and Biz that this person can read (Earn stays
      // hidden with mail_extras).
      unread_total: personal.unread_count + home.unread_count + business.unread_count,
      homes,
      delivery,
      vacation_hold: vacation ? { status: vacation.status, start_date: vacation.start_date, end_date: vacation.end_date,
        held_count: vacation.held_count, release_at: vacation.release_at } : null,
      ...(sentOn ? { sent } : {}),
    });
  } catch (err) {
    logger.error('GET /drawers failed', { error: err.message, stack: err.stack });
    res.status(500).json({ error: "Couldn't load your mailbox. Try again in a moment.", code: 'MAIL_UNAVAILABLE' });
  }
});

// GET /api/mailbox/v2/drawer/:drawer — Get mail for a specific drawer
router.get('/drawer/:drawer', verifyToken, async (req, res) => {
  try {
    const { drawer } = req.params;
    const { tab, filter } = req.query;
    const userId = req.user.id;
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 100);
    const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);

    if (!['personal', 'home', 'business', 'earn'].includes(drawer)) {
      return res.status(400).json({ error: "That drawer doesn't exist. Choose Me, Home or Biz.", code: 'MAIL_DRAWER_INVALID' });
    }
    if (tab !== undefined && !['incoming', 'counter', 'vault', 'archived'].includes(tab)) {
      return res.status(400).json({ error: "That tab doesn't exist. Choose Incoming, Counter, Vault or Archived.", code: 'MAIL_TAB_INVALID' });
    }

    let homeIds = await getAccessibleHomeIds(userId);
    // The welcome letter waits in Me the first time Mail is opened, whichever list asks first (SRV-6).
    if (drawer === 'personal') await pantopusLetters.ensureWelcomeLetter(userId, { loadHomes: () => mailHomesOrThrow(userId) });
    // home_id narrows the Home drawer to one Home the caller may read (SRV-2). One they live at but haven't proven
    // says so (D1); any other isn't theirs.
    if (drawer === 'home' && req.query.home_id) {
      const homeId = String(req.query.home_id).toLowerCase();
      if (!homeIds.includes(homeId)) {
        const homes = await mailHomesOrThrow(userId).catch(() => []);
        if (homes.some((h) => h.home_id === homeId && h.mail_access === 'needs_proof')) {
          return res.status(403).json(MAIL_HOME_NEEDS_PROOF);
        }
        return res.status(403).json({ error: "You can't open this home's mail.", code: 'MAIL_HOME_NOT_YOURS' });
      }
      homeIds = [homeId];
    }

    // Local offers ride along with the Home drawer's first Incoming page, on their own shelf: never in `mail`,
    // never in `total`, never in the Mail badge. The key is absent unless the switch is on for this person and
    // there is a shelf to show (services/mailCampaigns/shelf); its read runs alongside the mail list's.
    const shelfRead = drawer === 'home' && (tab === 'incoming' || tab === undefined) && offset === 0 && !filter
      ? localOffers.shelfFor(req.user, homeIds) : Promise.resolve(null);
    const withShelf = async (body) => {
      const shelf = await shelfRead;
      return shelf ? { ...body, local_offers_shelf: shelf } : body;
    };

    // The Vault tab can narrow to one folder: the caller's own, or one of a readable Home's (shared by its readers).
    let folderIds = null;
    if (tab === 'vault' && req.query.folder_id) {
      const resolved = await mailVault.resolveFolder(req.query.folder_id, userId, homeIds);
      if (!resolved) return res.status(404).json({ error: "This folder isn't in your Vault.", code: 'MAIL_FOLDER_NOT_FOUND' });
      folderIds = resolved.ids;
    }

    // Only delivered pieces, newest delivery first (a piece waiting for its morning round isn't there yet).
    let query = onlyDelivered(supabaseAdmin
      .from('Mail')
      .select('*, sender:sender_user_id(name, username)', { count: 'exact' })
      .eq('drawer', drawer)
      .is('deleted_at', null))
      // The Counter: soonest due first, undated last; every tab then newest delivery first.
      .order(tab === 'counter' ? 'due_date' : 'delivered_at', tab === 'counter' ? { ascending: true, nullsFirst: false } : { ascending: false })
      .order('delivered_at', { ascending: false })
      // Mail delivered together shares delivered_at; the id keeps the order the same on every page.
      .order('id', { ascending: false })
      .range(offset, offset + limit - 1);

    // Scope by user or home
    if (drawer === 'personal') {
      query = query.eq('recipient_user_id', userId);
    } else if (drawer === 'home') {
      if (homeIds.length > 0) {
        // Only Home letters the Home mail rule shows this member (M01).
        query = query.or(homesMailFilter(homeIds, userId));
      } else {
        return res.json(await withShelf({ mail: [], total: 0, drawer }));
      }
    } else if (drawer === 'business') {
      // The caller's own letters, or Home letters the Home mail rule shows them
      // (M01): a letter filed into Business keeps its recipient and attention.
      query = query.or(visibleMailFilter(userId, homeIds));
    } else {
      // Earn: only the caller's own offers (the drawer count above scopes it the same way).
      query = query.eq('recipient_user_id', userId);
    }

    // Tabs: Incoming (in the box), Counter (due or put there, not done), Vault (filed), Archived (so nothing just
    // vanishes).
    if (tab === 'incoming' || tab === undefined) {
      // A bundle is one piece in the box; its pieces open from it (GET /api/mailbox/v2/p2/bundle/:id/items).
      query = query.is('bundle_id', null);
    }
    if (tab === 'incoming') {
      query = query.in('lifecycle', ['delivered', 'opened']).eq('archived', false);
    } else if (tab === 'counter') {
      query = query.in('lifecycle', ['delivered', 'opened']).eq('archived', false)
        .or('action_required.eq.true,due_date.not.is.null');
    } else if (tab === 'vault') {
      query = query.eq('lifecycle', 'filed');
      if (folderIds) query = query.in('vault_folder_id', folderIds);
    } else if (tab === 'archived') {
      query = query.eq('archived', true).or('lifecycle.is.null,lifecycle.neq.shredded');
    }

    // Web drawer filter: the same fields the web row shows as unread, urgent and starred.
    if (filter === 'unread') {
      // Unread: opened in neither the drawer view (opened_at) nor the Mail page or the apps (viewed).
      query = query.is('opened_at', null).eq('viewed', false);
    } else if (filter === 'urgent') {
      query = query.in('urgency', ['time_sensitive', 'overdue', 'due_soon']);
    } else if (filter === 'starred') {
      query = query.eq('starred', true);
    }

    const { data: mail, error, count } = await query;
    // A page past the end (letters left the tab since the last page) is an
    // empty page, not a server error; at most `offset` letters remain.
    if (error?.code === 'PGRST103') {
      return res.json({ mail: [], total: parseInt(offset), drawer });
    }
    if (error) {
      logger.error('Failed to fetch drawer mail', { error: error.message, drawer });
      return res.status(500).json({ error: "Couldn't load your mail. Try again in a moment.", code: 'MAIL_UNAVAILABLE' });
    }

    // A photo card's own photo in its frame, for the row and the mantel (the card round; holidayCardMedia.frontThumbs):
    // started now, so its reads go out alongside the packages, the time zone and the senders' names. It never throws.
    const frontThumbsRead = cardMedia.frontThumbs(mail || [], { readerId: userId });

    // For packages, join MailPackage data
    const packageMailIds = (mail || []).filter(m => m.mail_object_type === 'package').map(m => m.id);
    let packageData = {};
    if (packageMailIds.length > 0) {
      const { data: pkgs } = await supabaseAdmin
        .from('MailPackage')
        .select('*')
        .in('mail_id', packageMailIds);
      await mailPrivateMedia.signPackagePhotos(pkgs); // private condition photos as signed links, one call for the list
      if (pkgs) {
        for (const pkg of pkgs) {
          packageData[pkg.mail_id] = pkg;
        }
      }
    }

    // The database's order is the order: newest delivery first, the Counter soonest due first.
    const timeZone = (await mailDelivery.personTimeZone(userId)) || mailDelivery.FALLBACK_TIME_ZONE;
    const named = await nameMailSenders(mail || [], userId);
    const frontThumbs = await frontThumbsRead;
    const enrichedMail = named.map(m => mailPiece.present(presentMailSender({
      ...m,
      sender_display: resolveSenderDisplay(m),
      sender_trust: resolveSenderTrust(m),
      package: packageData[m.id] || null,
      ...(frontThumbs.has(m.id) ? { card_front_thumb: frontThumbs.get(m.id) } : {}),
    }, userId), { timeZone }));

    // A bundle's pieces (on the Counter, in the Vault, Archived) say which bundle they came in.
    return res.json(await withShelf({ mail: await attachInvoices(await mailPiece.withBundleLabels(enrichedMail)), total: count || 0, drawer }));
  } catch (err) {
    logger.error('Drawer fetch error', { error: err.message });
    return res.status(500).json({ error: "Couldn't load your mail. Try again in a moment.", code: 'MAIL_UNAVAILABLE' });
  }
});

// GET /api/mailbox/v2/search?q=&limit=&offset= — Search everything this person can read (Mail tab, SRV-3): their
// own mail, their proven Homes' mail and Biz, including filed and archived pieces; never a piece still waiting for
// its round, deleted or shredded. Every word must match the sender, subject, letter text (full text, English stems),
// its title, preview or "Pantopus read this for you". Rows are pieces like the drawer lists'. The words searched are
// never logged or stored.
const SEARCH_FIELDS = ['subject', 'display_title', 'sender_display', 'sender_business_name', 'preview_text', 'content',
  'mail_extracted->>summary'];
// Pages one search reads while every match on them is left out (a search for someone's old name would otherwise read
// the whole mailbox in one request); the answer's nextOffset lets the app go on from there.
const SEARCH_MAX_PAGES = 10;
router.get('/search', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const text = typeof req.query.q === 'string' ? req.query.q.normalize('NFKC').replace(/[\u0000-\u001f]/g, ' ').trim() : '';
    if (!text) return res.status(400).json({ error: 'Type a word to search your mail.', code: 'MAIL_SEARCH_INVALID' });
    if (text.length > 100) return res.status(400).json({ error: 'Search for 100 characters or fewer.', code: 'MAIL_SEARCH_INVALID' });
    if (req.query.scope !== undefined && req.query.scope !== 'vault') {
      return res.status(400).json({ error: 'Choose a valid mail search scope.', code: 'MAIL_SEARCH_INVALID' });
    }
    // Words of letters, digits and a few signs ($84.00, a@b): nothing PostgREST would read as syntax.
    const terms = [...new Set(text.toLowerCase().split(/\s+/)
      .map((t) => t.replace(/[^\p{L}\p{N}$.@'&-]/gu, '').replace(/^[.'&-]+|[.'&-]+$/g, ''))
      .filter((t) => t.length > 0))].slice(0, 6);
    if (!terms.length) return res.status(400).json({ error: 'Search with letters or numbers.', code: 'MAIL_SEARCH_INVALID' });
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 50);
    const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);

    const homeIds = await getAccessibleHomeIds(userId);
    let query = onlyDelivered(supabaseAdmin
      .from('Mail')
      .select('*, sender:sender_user_id(name, username)', { count: 'exact' })
      .or(visibleMailFilter(userId, homeIds))
      // Earn stays hidden with mail_extras.
      .or('drawer.is.null,drawer.neq.earn')
      .or('lifecycle.is.null,lifecycle.neq.shredded')
      // Search finds pieces, a bundle's pieces on their own (with the bundle's label); the bundle itself isn't one.
      .or('mail_object_type.is.null,mail_object_type.neq.bundle')
      .is('deleted_at', null));
    // Filter before paging: newer Incoming matches must not hide older saved letters.
    if (req.query.scope === 'vault') query = query.or('lifecycle.eq.filed,archived.eq.true');
    for (const term of terms) {
      query = query.or([...SEARCH_FIELDS.map((field) => `${field}.ilike.*${term}*`), `content.wfts(english).${term}`].join(','));
    }
    // Each sender as neighbors see them now (their Local Profile): a letter only the name stored when it came
    // matched is left out, so no one finds a sender by a name they no longer show.
    const matches = (item, term) => [item.sender_display, item.sender_business_name && !item.sender_user_id ? item.sender_business_name : null,
      item.subject, item.display_title, item.preview_text, item.content, item.mail_extracted?.summary]
      .some((value) => typeof value === 'string' && value.toLowerCase().includes(term));
    let kept = [], nextOffset = offset, count = 0, excluded = 0, pages = 0;
    query = query.order('delivered_at', { ascending: false }).order('id', { ascending: false });
    do {
      const result = await query.range(nextOffset, nextOffset + limit - 1);
      if (result.error?.code === 'PGRST103') break;
      if (result.error) {
        logger.error('Mail search failed', { errorCode: result.error.code });
        return res.status(500).json({ error: "Couldn't search your mail. Try again in a moment.", code: 'MAIL_UNAVAILABLE' });
      }
      const found = result.data || [];
      count = result.count || 0;
      nextOffset += found.length;
      const named = await nameMailSenders(found, userId);
      kept = named.filter((item) => item.sender_user_id
        ? terms.every((term) => matches(item, term) || matchesStem(item, term)) : true);
      excluded += named.length - kept.length;
      if (!found.length) break;
      pages += 1;
      // A page matched only retired sender names. Keep looking without showing those names or claiming no matches.
    } while (!kept.length && nextOffset < count && pages < SEARCH_MAX_PAGES);
    const timeZone = (await mailDelivery.personTimeZone(userId)) || mailDelivery.FALLBACK_TIME_ZONE;
    const rows = kept.map((m) => mailPiece.present(presentMailSender({
      ...m,
      sender_display: resolveSenderDisplay(m),
      sender_trust: resolveSenderTrust(m),
    }, userId), { timeZone }));
    return res.json({ mail: await attachInvoices(await mailPiece.withBundleLabels(rows)), total: Math.max(0, count - excluded),
      nextOffset, hasMore: nextOffset < count });
  } catch (err) {
    logger.error('Mail search error', { error: err.message });
    return res.status(500).json({ error: "Couldn't search your mail. Try again in a moment.", code: 'MAIL_UNAVAILABLE' });
  }
});

// A full-text match the plain check above can't see (an English stem: "holds" for "hold"): the letter text has a word
// starting with the term's first five letters.
function matchesStem(item, term) {
  const stem = term.slice(0, Math.max(4, Math.min(5, term.length)));
  return typeof item.content === 'string' && new RegExp(`\\b${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i').test(item.content);
}

// A bundle's pieces this person may read (SRV-5): delivered, newest first, as the lists show them.
async function bundlePieces(bundleId, userId, timeZone) {
  const homeIds = await getAccessibleHomeIds(userId);
  const data = [];
  for (let offset = 0; ; offset += 500) {
    const page = await onlyDelivered(supabaseAdmin.from('Mail')
      .select('*, sender:sender_user_id(name, username)').eq('bundle_id', bundleId)
      .or(visibleMailFilter(userId, homeIds)).or('lifecycle.is.null,lifecycle.neq.shredded')
      .is('deleted_at', null), new Date())
      .order('delivered_at', { ascending: false }).order('id', { ascending: false })
      .range(offset, offset + 499);
    if (page.error) throw new Error(page.error.message);
    data.push(...(page.data || []));
    if ((page.data || []).length < 500) break;
  }
  const named = await nameMailSenders(data || [], userId);
  return attachInvoices(await mailPiece.withBundleLabels(named.map((m) => mailPiece.present(presentMailSender({
    ...m,
    sender_display: resolveSenderDisplay(m),
    sender_trust: resolveSenderTrust(m),
  }, userId), { timeZone }))));
}

// GET /api/mailbox/v2/item/:id — Get mail item detail
router.get('/item/:id', verifyToken, async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;

    const { data: mail, error } = await supabaseAdmin
      .from('Mail')
      .select('*, sender:sender_user_id(name, username)')
      .eq('id', id)
      .single();

    // A deleted letter still opens for the members who could see it, so its
    // notice can offer Restore; a dismissed one says so too. Neither is marked
    // opened by viewing it. Past its 30 days to restore it, it's gone for them.
    // A Home letter for someone who hasn't proven the address answers 403
    // MAIL_HOME_NEEDS_PROOF; anything else is not found.
    const gone = !error && restoreWindowOver(mail);
    if (error || !mail || gone || !(await canAccessMail(mail, userId, { includeDeleted: true }))) {
      return sendMailUnavailable(res, error || gone ? null : mail, userId);
    }
    mail.removed = await removedMailInfo(mail);

    // Enrich with package data if needed
    let packageInfo = null;
    let packageTimeline = [];
    if (mail.mail_object_type === 'package') {
      const { data: pkg } = await supabaseAdmin
        .from('MailPackage')
        .select('*')
        .eq('mail_id', id)
        .single();
      await mailPrivateMedia.signPackagePhotos([pkg]);
      packageInfo = pkg;

      if (pkg) {
        const { data: events } = await supabaseAdmin
          .from('PackageEvent')
          .select('*')
          .eq('package_id', pkg.id)
          .order('occurred_at', { ascending: true });
        packageTimeline = events || [];
      }
    }

    // Read the full letter before marking it opened. A storage failure must leave it unread and retryable. A Christmas
    // card sealed until Christmas morning answers its short note and stays unopened (services/holidayCards).
    Object.assign(mail, await mailObjects.hydrateMail(mail));
    const objectPayload = mail.object_payload || null;
    // A card's own photo stays covered unless the reader is the sender's connection (memories contract section 10).
    if (holidayCards.isCard(mail) && holidayCards.mediaOf(objectPayload)?.photo) {
      mail.card_photo_covered = await cardMedia.photoCovered(userId, mail.sender_user_id);
    }
    // Whether they joined for this card (the card round, Wave 4.1): the apps then hold their other notices.
    if (holidayCards.isCard(mail) && await holidayCards.joinedFor(mail, userId)) mail.card_joined_for = true;
    // "Send a thank-you card" on a Christmas card they received, while one can be sent (Wave 5).
    if (holidayCards.isCard(mail)) mail.card_send_thank_you = await holidayCards.sendThankYou(mail, userId);
    if (!mail.opened_at && !mail.removed && !holidayCards.isSealed(mail)) {
      const now = new Date().toISOString();
      const opened = { opened_at: now, viewed: true, viewed_at: mail.viewed_at || now,
        ...(!mail.lifecycle || mail.lifecycle === 'delivered' ? { lifecycle: 'opened' } : {}) };
      const { data: written, error: openError } = await supabaseAdmin.from('Mail').update(opened)
        .eq('id', id).is('opened_at', null).is('deleted_at', null).select('id');
      if (openError) throw openError;
      if (written?.length) {
        // This visit opened it: the apps open a Christmas card from its envelope the first time.
        Object.assign(mail, opened, { just_opened: true });
        await logMailEvent('mail_opened', id, userId, {
          drawer: mail.drawer,
          time_since_delivered_ms: Date.now() - new Date(mail.delivered_at || mail.created_at).getTime(),
        });
      }
    }

    // "Pantopus read this for you": the kept note, or one made now on this first open (never for a removed piece, nor
    // for a bundle, whose pieces carry their own; a failure leaves no note).
    if (!mail.removed && mail.mail_object_type !== 'bundle' && !mailPiece.summaryOf(mail)) {
      const note = await mailSummaries.ensureSummary(mail, userId);
      if (note) mail.mail_extracted = { ...(mail.mail_extracted || {}), summary: note.text };
      if (note && !mailPiece.keyFacts(mail.key_facts).length) mail.key_facts = note.key_facts;
    }

    // A card that travels (card_travel): its postmarks, miles and pass-ons, for the person it went to.
    await cardTravel.attachReaderView(mail, userId);
    const named = await nameMailSender(mail, userId);
    const timeZone = (await mailDelivery.personTimeZone(userId)) || mailDelivery.FALLBACK_TIME_ZONE;
    // A bundle opens to its pieces (SRV-5).
    const pieces = mail.mail_object_type === 'bundle' && !mail.removed ? await bundlePieces(id, userId, timeZone) : null;
    const piece = await attachInvoices(await mailPiece.withBundleLabels(mailPiece.present(presentMailSender({
        ...named,
        sender_display: resolveSenderDisplay(named),
        sender_trust: resolveSenderTrust(named),
        package: packageInfo,
        timeline: packageTimeline,
        object_payload: objectPayload,
        // What the piece encloses, the letter's own attachments included; each opens through
        // GET /api/mailbox/:id/enclosures/:enclosureId (SRV-4).
        enclosures: mailEnclosures.listFor(named, objectPayload?.envelope?.attachments || objectPayload?.attachments),
      }, userId), { timeZone })));
    return res.json({ mail: pieces ? { ...piece, pieces } : piece });
  } catch (err) {
    logger.error('Item fetch error', { error: err.message });
    return res.status(500).json({ error: "Couldn't open this mail. Try again in a moment.", code: 'MAIL_UNAVAILABLE' });
  }
});

// POST /api/mailbox/v2/item/:id/action — Perform an action on a mail item
//   counter      put on the Counter (on_counter)
//   done         off the Counter and filed in the Vault (optional folder_id)
//   file         filed in the Vault (optional folder_id; a Home letter in its Home's shared folder)
//   unfile       back to Incoming (out of the Vault, and out of Archived)
//   shred        the same as DELETE /api/mailbox/:id: gone for everyone, back from Recently shredded for 30 days
//   acknowledge  a plain acknowledgement; never certified signing (that stays with mail_extras)
// Older builds' actions (pay, sign, forward, remind, split, share_household, create_task, dispute) are recorded as
// before. Answers { mail } (the piece as it is now) plus the older { message, action }.
const NEW_ACTIONS = ['counter', 'done', 'file', 'unfile', 'shred', 'acknowledge'];
const RECORDED_ACTIONS = ['pay', 'sign', 'forward', 'remind', 'split', 'share_household', 'create_task', 'dispute'];
router.post('/item/:id/action', verifyToken, async (req, res) => {
  try {
    const { id } = req.params;
    const { action } = req.body || {};
    const userId = req.user.id;

    if (![...NEW_ACTIONS, ...RECORDED_ACTIONS].includes(action)) {
      return res.status(400).json({ error: "That isn't something you can do with this mail.", code: 'MAIL_ACTION_INVALID' });
    }
    const { data: mail, error: readError } = await supabaseAdmin
      .from('Mail')
      .select('*')
      .eq('id', id)
      .maybeSingle();
    if (readError || !mail || !(await canAccessMail(mail, userId))) {
      return sendMailUnavailable(res, readError ? null : mail, userId);
    }

    const homeIds = await getAccessibleHomeIds(userId);
    let folderId;
    if (['done', 'file'].includes(action) && req.body.folder_id) {
      const resolved = await mailVault.resolveFolder(req.body.folder_id, userId, homeIds);
      if (!resolved || !mailVault.folderFits(resolved, mail)) {
        return res.status(400).json({ error: "This mail can't go in that folder. Choose a folder in its own drawer.", code: 'MAIL_ACTION_INVALID' });
      }
      folderId = resolved.folder.id;
    }

    const now = new Date().toISOString();
    let update = null;
    if (action === 'counter') update = { action_required: true };
    else if (action === 'done') update = { action_required: false, lifecycle: 'filed', ...(folderId ? { vault_folder_id: folderId } : {}) };
    else if (action === 'file') update = { lifecycle: 'filed', ...(folderId ? { vault_folder_id: folderId } : {}) };
    else if (action === 'unfile') update = { lifecycle: mail.opened_at || mail.viewed ? 'opened' : 'delivered', vault_folder_id: null, archived: false };
    else if (action === 'shred') update = { deleted_at: now, deleted_by: userId };
    else if (action === 'acknowledge') {
      // A plain acknowledgement: it never writes certified fields (audit_trail, legal_timestamp) or signs anything.
      update = { acknowledged_at: mail.acknowledged_at || now, acknowledged_by: mail.acknowledged_by || userId, action_required: false };
      if (mail.ack_required && !mail.certified) update.ack_status = 'acknowledged';
    } else if (action === 'forward') update = { lifecycle: 'forwarded' };

    if (update) {
      let write = supabaseAdmin.from('Mail').update(update).eq('id', id);
      if (action === 'shred') write = write.is('deleted_at', null);
      const { data: written, error: updateError } = await write.select('id');
      // supabase-js reports a failed write instead of throwing: without this
      // check the apps said "Filed" for mail that did not move.
      if (updateError) {
        logger.error('Mail action update failed', { mailId: id, action, error: updateError.message });
        return res.status(500).json({ error: "Couldn't do that just now. Your mail is as it was. Try again in a moment.", code: 'MAIL_UNAVAILABLE' });
      }
      if (!written || written.length === 0) return res.status(404).json(MAIL_NOT_FOUND);
    }

    await logMailEvent('mail_action_clicked', id, userId, { action_type: action });
    // Shredding a household letter removes it for everyone: the other members who could see it get the same notice
    // as a delete, and can restore it.
    if (action === 'shred' && mail.recipient_home_id) {
      await sendHomeMailRemovedNotice(mail, userId, 'deleted');
    }

    const { data: after } = await supabaseAdmin
      .from('Mail')
      .select('*, sender:sender_user_id(name, username)')
      .eq('id', id)
      .maybeSingle();
    // The answer carries the whole letter when its stored copy reads. The action is done either way: a storage failure
    // leaves the body out of the answer (the apps keep the letter they have) instead of failing a filed or shredded piece.
    let full = after;
    if (after) {
      try {
        full = await mailObjects.hydrateMail(after);
      } catch (error) {
        logger.warn('Mail action: stored letter not read for the answer', { mailId: id, action, error: error.message });
        full = { ...after };
        delete full.content;
      }
    }
    if (full) await cardTravel.attachReaderView(full, userId);
    const named = full ? await nameMailSender(full, userId) : null;
    const timeZone = (await mailDelivery.personTimeZone(userId)) || mailDelivery.FALLBACK_TIME_ZONE;
    const piece = named ? mailPiece.present(presentMailSender({
      ...named,
      sender_display: resolveSenderDisplay(named),
      sender_trust: resolveSenderTrust(named),
      enclosures: mailEnclosures.listFor(named, named.object_payload?.envelope?.attachments || named.object_payload?.attachments),
    }, userId), { timeZone }) : null;
    if (piece && action === 'shred') piece.removed = await removedMailInfo(after);
    return res.json({ mail: piece ? await attachInvoices(await mailPiece.withBundleLabels(piece)) : piece, message: `Action '${action}' recorded`, action });
  } catch (err) {
    logger.error('Action error', { error: err.message });
    return res.status(500).json({ error: "Couldn't do that just now. Your mail is as it was. Try again in a moment.", code: 'MAIL_UNAVAILABLE' });
  }
});

// POST /api/mailbox/v2/route — Route a new mail item
router.post('/route', verifyToken, async (req, res) => {
  try {
    const { mailId } = req.body;

    const { data: mail } = await supabaseAdmin
      .from('Mail')
      .select('*')
      .eq('id', mailId)
      .single();

    if (!mail || !(await canAccessMail(mail, req.user.id))) return res.status(404).json({ error: 'Mail not found' });

    const result = await routeMail(
      mail.recipient_name,
      mail.recipient_address_id,
      mail.address_home_id || mail.recipient_home_id
    );

    if (result.drawer) {
      // Auto-route
      const { error: routeError } = await supabaseAdmin
        .from('Mail')
        .update({
          drawer: result.drawer,
          privacy: result.privacy,
          routing_confidence: result.confidence,
          routing_method: result.method,
        })
        .eq('id', mailId);
      // supabase-js reports a failed write instead of throwing.
      if (routeError) {
        logger.error('Route update failed', { mailId, error: routeError.message });
        return res.status(500).json({ error: "Couldn't route this mail. Please try again." });
      }

      await logMailEvent('mail_delivered', mailId, req.user.id, {
        drawer: result.drawer,
        type: mail.mail_object_type,
        sender_trust: mail.sender_trust,
        category: mail.category,
      });

      return res.json({ routed: true, drawer: result.drawer, confidence: result.confidence, method: result.method });
    }

    // Needs disambiguation
    if (result.method === 'disambiguation_needed') {
      await supabaseAdmin
        .from('MailRoutingQueue')
        .upsert({
          mail_id: mailId,
          home_id: result.homeId,
          recipient_name_raw: mail.recipient_name,
          best_match_user_id: result.bestMatchUserId,
          best_match_confidence: result.confidence,
        }, { onConflict: 'mail_id' });
    }

    return res.json({
      routed: false,
      method: result.method,
      confidence: result.confidence,
      bestMatchUserId: result.bestMatchUserId,
      bestMatchName: result.bestMatchName,
    });
  } catch (err) {
    logger.error('Route error', { error: err.message });
    return res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/mailbox/v2/resolve — Resolve routing disambiguation
router.post('/resolve', verifyToken, validate(resolveRoutingSchema), async (req, res) => {
  try {
    const { mailId, drawer, addAlias, aliasString } = req.body;
    const userId = req.user.id;

    const { data: mail } = await supabaseAdmin
      .from('Mail')
      .select('*')
      .eq('id', mailId)
      .single();

    if (!mail || !(await canAccessMail(mail, userId))) return res.status(404).json({ error: 'Mail not found' });

    const privacyMap = { personal: 'private_to_person', home: 'shared_household', business: 'business_team' };
    const { error: resolveError } = await supabaseAdmin
      .from('Mail')
      .update({
        drawer,
        privacy: privacyMap[drawer] || 'private_to_person',
        routing_confidence: 1.0,
        routing_method: 'user_resolved',
        recipient_user_id: drawer === 'personal' ? userId : mail.recipient_user_id,
      })
      .eq('id', mailId);
    // supabase-js reports a failed write instead of throwing: without this
    // check the queue entry was marked resolved for mail that never moved.
    if (resolveError) {
      logger.error('Resolve update failed', { mailId, drawer, error: resolveError.message });
      return res.status(500).json({ error: "Couldn't move this mail. Please try again." });
    }

    // Mark routing queue as resolved
    await supabaseAdmin
      .from('MailRoutingQueue')
      .update({ resolved: true, resolved_drawer: drawer, resolved_by: userId, resolved_at: new Date().toISOString() })
      .eq('mail_id', mailId);

    await logMailEvent('disambiguation_resolved', mailId, userId, { resolved_to_drawer: drawer });

    // Add alias if requested
    if (addAlias && aliasString) {
      const homeIds = await getAccessibleHomeIds(userId);
      if (homeIds.length > 0) {
        await supabaseAdmin
          .from('MailAlias')
          .upsert({
            user_id: userId,
            home_id: homeIds[0],
            alias: aliasString,
            alias_normalized: normalizeNameForMatch(aliasString),
          }, { onConflict: 'home_id,alias_normalized' });
        await logMailEvent('alias_added', null, userId, { alias_string: aliasString });
      }
    }

    return res.json({ message: 'Routing resolved', drawer });
  } catch (err) {
    logger.error('Resolve error', { error: err.message });
    return res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/mailbox/v2/pending — Get pending disambiguation items
router.get('/pending', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const homeIds = await getAccessibleHomeIds(userId);

    if (homeIds.length === 0) return res.json({ pending: [] });

    const { data } = await supabaseAdmin
      .from('MailRoutingQueue')
      .select('*, Mail!inner(*)')
      .in('home_id', homeIds)
      .eq('resolved', false)
      .order('created_at', { ascending: false });

    // Each item embeds its Mail: keep only mail this member may see (their own,
    // or Home letters the Home mail rule shows them; M01).
    const visible = await visibleMailIds((data || []).map((row) => row.mail_id), userId, homeIds);
    const pending = (data || []).filter((row) => visible.has(row.mail_id));
    // A letter sent as a business shows the business, never the person behind the seat (presentMailSender).
    const letters = await nameMailSenders(pending.map((row) => row.Mail), userId);
    return res.json({ pending: pending.map((row, i) => ({ ...row, Mail: presentMailSender(letters[i], userId) })) });
  } catch (err) {
    logger.error('Pending fetch error', { error: err.message });
    return res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/mailbox/v2/package/:mailId — Get package dashboard data
router.get('/package/:mailId', verifyToken, async (req, res) => {
  try {
    const { mailId } = req.params;
    if (!(await readableMail(mailId, req.user.id))) return res.status(404).json({ error: 'Package not found' });

    const { data: pkg } = await supabaseAdmin
      .from('MailPackage')
      .select('*')
      .eq('mail_id', mailId)
      .single();

    if (!pkg) return res.status(404).json({ error: 'Package not found' });
    await mailPrivateMedia.signPackagePhotos([pkg]);

    const { data: events } = await supabaseAdmin
      .from('PackageEvent')
      .select('*')
      .eq('package_id', pkg.id)
      .order('occurred_at', { ascending: true });

    const { data: stored } = await supabaseAdmin
      .from('Mail')
      .select('sender_display, sender_trust, sender_user_id, sender_entity_id, sender_business_name, created_at')
      .eq('id', mailId)
      .single();
    const mail = await nameMailSender(stored, req.user.id);

    return res.json({
      package: pkg,
      timeline: events || [],
      sender: mail ? { display: mail.sender_display, trust: mail.sender_trust } : null,
    });
  } catch (err) {
    logger.error('Package fetch error', { error: err.message });
    return res.status(500).json({ error: 'Server error' });
  }
});

// PATCH /api/mailbox/v2/package/:mailId/status — Update package status
router.patch('/package/:mailId/status', verifyToken, validate(updatePackageStatusSchema), async (req, res) => {
  try {
    const { mailId } = req.params;
    const { status, location, photoUrl, deliveryLocationNote } = req.body;
    if (!(await readableMail(mailId, req.user.id))) return res.status(404).json({ error: 'Package not found' });

    const { data: pkg } = await supabaseAdmin
      .from('MailPackage')
      .select('*')
      .eq('mail_id', mailId)
      .single();

    if (!pkg) return res.status(404).json({ error: 'Package not found' });

    const previousStatus = pkg.status;
    const updates = { status, updated_at: new Date().toISOString() };
    if (status === 'delivered') {
      if (photoUrl) updates.delivery_photo_url = photoUrl;
      if (deliveryLocationNote) updates.delivery_location_note = deliveryLocationNote;
    }

    const { error: statusError } = await supabaseAdmin
      .from('MailPackage')
      .update(updates)
      .eq('id', pkg.id);
    // supabase-js reports a failed write instead of throwing: without this
    // check the apps showed the new status for a package that kept the old one.
    if (statusError) {
      logger.error('Package status update failed', { mailId, status, error: statusError.message });
      return res.status(500).json({ error: "Couldn't update this package. Please try again." });
    }

    // Add timeline event
    await supabaseAdmin
      .from('PackageEvent')
      .insert({
        package_id: pkg.id,
        status,
        location,
        occurred_at: new Date().toISOString(),
        photo_url: photoUrl || null,
      });

    // Update mail urgency based on status
    if (status === 'out_for_delivery') {
      await supabaseAdmin
        .from('Mail')
        .update({ urgency: 'due_soon' })
        .eq('id', mailId);
    }

    await logMailEvent('package_status_updated', mailId, req.user.id, {
      status,
      previous_status: previousStatus,
    });

    return res.json({ message: 'Package status updated', status, previousStatus });
  } catch (err) {
    logger.error('Package status error', { error: err.message });
    return res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/mailbox/v2/package/:mailId/share-eta — Share ETA with household
router.post('/package/:mailId/share-eta', verifyToken, async (req, res) => {
  try {
    const { mailId } = req.params;
    const userId = req.user.id;

    const { data: stored } = await supabaseAdmin
      .from('Mail')
      .select('id, recipient_user_id, recipient_home_id, address_home_id, sender_display, sender_user_id, sender_entity_id, sender_business_name')
      .eq('id', mailId)
      .single();

    if (!stored || !(await canAccessMail(stored, userId))) return res.status(404).json({ error: 'Mail not found' });
    // The package's sender as the household sees it (a person by their Local Profile).
    const mail = await nameMailSender(stored, userId);

    const homeId = mail.recipient_home_id || mail.address_home_id;
    if (!homeId) return res.status(400).json({ error: 'No home associated' });

    // Household members to notify: the people who may read this Home's mail. A pending claim, a guest or someone
    // on probation never gets a household notice about its packages.
    const otherResidents = (await mailReaderIdsOrThrow(homeId))
      .filter((residentId) => residentId !== userId)
      .map((residentId) => ({ user_id: residentId }));

    // Create notification mail items for all household members (batch insert)
    if (otherResidents.length > 0) {
      // The notice comes from the member who shared it, as an ordinary
      // Pantopus user named as neighbors see them (their Local Profile); it is
      // not a verified business message. The mailbox names them again from
      // sender_user_id whenever the notice is read.
      const sharer = (await loadChatPeople([userId])).get(String(userId));
      const sharerName = (sharer?.displayName || 'A household member').trim();
      // A package arriving soon can't wait for tomorrow's round: the notice is time-sensitive, a special delivery.
      const mailRows = await mailDelivery.withDelivery(otherResidents.map((resident) => ({
        recipient_user_id: resident.user_id,
        recipient_home_id: homeId,
        drawer: 'home',
        mail_object_type: 'envelope',
        sender_display: sharerName,
        sender_trust: 'pantopus_user',
        type: 'notice',
        category: 'notice',
        subject: `Package from ${mail.sender_display} arriving soon`,
        content: `${sharerName} shared an ETA update for a package from ${mail.sender_display}.`,
        urgency: 'time_sensitive',
        privacy: 'shared_household',
        lifecycle: 'delivered',
        sender_user_id: userId,
      })));
      const { data: notices, error: noticeError } = await supabaseAdmin.from('Mail').insert(mailRows).select('id, recipient_user_id');
      if (noticeError) throw new Error(noticeError.message);
      await mailDelivery.announceSpecialDeliveries((notices || []).map((notice) => ({
        ...notice, senderName: sharerName, mailType: 'notice' })));
    }

    await logMailEvent('package_eta_shared', mailId, userId, { household_members_notified: otherResidents.length });
    return res.json({ message: 'ETA shared with household', notified: otherResidents.length });
  } catch (err) {
    logger.error('Share ETA error', { error: err.message });
    return res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/mailbox/v2/package/:mailId/neighbor-gig — ask a neighbor for package help (not available yet).
// This placeholder answered "Neighbor gig request created" with no task behind it. Until package tasks are real,
// refuse and write nothing, as the package gig routes in mailboxV2Phase2.js do.
router.post('/package/:mailId/neighbor-gig', verifyToken, (req, res) => {
  res.status(501).json({ error: "Posting a task for a package isn't available yet." });
});

// ============ EARN ENDPOINTS ============

// GET /api/mailbox/v2/earn/offers — Get available offers for user
router.get('/earn/offers', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;

    const { data: offers } = await supabaseAdmin
      .from('EarnOffer')
      .select('*')
      .eq('status', 'active')
      .or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`)
      .order('created_at', { ascending: false })
      .limit(20);

    // Get user's existing transactions to check opened status
    const { data: transactions } = await supabaseAdmin
      .from('EarnTransaction')
      .select('offer_id, status, dwell_ms, amount')
      .eq('user_id', userId);

    const txMap = {};
    for (const tx of (transactions || [])) {
      txMap[tx.offer_id] = tx;
    }

    const enrichedOffers = (offers || []).map(o => ({
      ...o,
      opened: !!txMap[o.id],
      transaction: txMap[o.id] || null,
    }));

    return res.json({ offers: enrichedOffers });
  } catch (err) {
    logger.error('Earn offers error', { error: err.message });
    return res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/mailbox/v2/earn/balance — Get earn balance
router.get('/earn/balance', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;

    const { data } = await supabaseAdmin
      .from('EarnTransaction')
      .select('amount, status')
      .eq('user_id', userId);

    const available = (data || [])
      .filter(t => t.status === 'available' || t.status === 'paid')
      .reduce((sum, t) => sum + parseFloat(t.amount), 0);

    const pending = (data || [])
      .filter(t => t.status === 'pending' || t.status === 'verified')
      .reduce((sum, t) => sum + parseFloat(t.amount), 0);

    const total = available + pending;

    return res.json({ balance: { total, available, pending } });
  } catch (err) {
    logger.error('Earn balance error', { error: err.message });
    return res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/mailbox/v2/earn/open — Open an offer envelope
router.post('/earn/open', verifyToken, validate(openOfferSchema), async (req, res) => {
  try {
    const { offerId } = req.body;
    const userId = req.user.id;

    // Check daily cap
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const { count: todayCount } = await supabaseAdmin
      .from('EarnTransaction')
      .select('*', { count: 'exact', head: true })
      .eq('user_id', userId)
      .gte('created_at', today.toISOString());

    if (todayCount >= 10) {
      await logMailEvent('offer_caps_reached', null, userId, {});
      return res.status(429).json({ error: 'Daily offer cap reached (10/day)', capped: true });
    }

    // Check rapid-open pattern (5+ in 2 minutes)
    const twoMinAgo = new Date(Date.now() - 120000).toISOString();
    const { count: recentCount } = await supabaseAdmin
      .from('EarnTransaction')
      .select('*', { count: 'exact', head: true })
      .eq('user_id', userId)
      .gte('created_at', twoMinAgo);

    if (recentCount >= 5) {
      await logMailEvent('offer_fraud_flagged', null, userId, { pattern: 'rapid_open' });
      // Flag but still allow — hold all pending
      await supabaseAdmin
        .from('EarnTransaction')
        .update({ status: 'flagged' })
        .eq('user_id', userId)
        .eq('status', 'pending');
    }

    // Check if already opened
    const { data: existing } = await supabaseAdmin
      .from('EarnTransaction')
      .select('id')
      .eq('user_id', userId)
      .eq('offer_id', offerId)
      .single();

    if (existing) return res.json({ message: 'Already opened', alreadyOpened: true });

    // Get offer
    const { data: offer } = await supabaseAdmin
      .from('EarnOffer')
      .select('*')
      .eq('id', offerId)
      .single();

    if (!offer) return res.status(404).json({ error: 'Offer not found' });

    // Create transaction
    await supabaseAdmin
      .from('EarnTransaction')
      .insert({
        user_id: userId,
        offer_id: offerId,
        amount: offer.payout_amount,
        status: 'pending',
        dwell_ms: 0,
      });

    // Increment redemption count
    await supabaseAdmin
      .from('EarnOffer')
      .update({ current_redemptions: (offer.current_redemptions || 0) + 1 })
      .eq('id', offerId);

    await logMailEvent('offer_opened', null, userId, { offer_id: offerId, dwell_ms: 0 });
    return res.json({ message: 'Offer opened', amount: offer.payout_amount, status: 'pending' });
  } catch (err) {
    logger.error('Earn open error', { error: err.message });
    return res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/mailbox/v2/earn/close/:offerId — Close offer engagement (dwell complete)
router.post('/earn/close/:offerId', verifyToken, validate(closeOfferSchema), async (req, res) => {
  try {
    const { offerId } = req.params;
    const { dwellMs } = req.body;
    const userId = req.user.id;

    const { data: tx } = await supabaseAdmin
      .from('EarnTransaction')
      .select('*')
      .eq('user_id', userId)
      .eq('offer_id', offerId)
      .single();

    if (!tx) return res.status(404).json({ error: 'No transaction found' });

    const MIN_DWELL_MS = 15000; // 15 seconds
    const consumed = dwellMs >= MIN_DWELL_MS;

    await supabaseAdmin
      .from('EarnTransaction')
      .update({
        dwell_ms: dwellMs,
        status: consumed && tx.status !== 'flagged' ? 'verified' : tx.status,
        verified_at: consumed ? new Date().toISOString() : null,
      })
      .eq('id', tx.id);

    if (consumed) {
      await logMailEvent('offer_consumed', null, userId, { offer_id: offerId, dwell_ms: dwellMs });
    }

    return res.json({ consumed, dwellMs, status: consumed ? 'verified' : tx.status });
  } catch (err) {
    logger.error('Earn close error', { error: err.message });
    return res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/mailbox/v2/earn/save/:offerId — Save an offer
router.post('/earn/save/:offerId', verifyToken, async (req, res) => {
  try {
    await logMailEvent('offer_saved', null, req.user.id, { offer_id: req.params.offerId });
    return res.json({ message: 'Offer saved' });
  } catch (err) {
    return res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/mailbox/v2/earn/reveal/:offerId — Reveal offer code
router.post('/earn/reveal/:offerId', verifyToken, async (req, res) => {
  try {
    const { data: offer } = await supabaseAdmin
      .from('EarnOffer')
      .select('offer_code')
      .eq('id', req.params.offerId)
      .single();

    await logMailEvent('offer_code_revealed', null, req.user.id, { offer_id: req.params.offerId });
    return res.json({ code: offer?.offer_code || null });
  } catch (err) {
    return res.status(500).json({ error: 'Server error' });
  }
});

// ============ EVENT LOGGING ============

// POST /api/mailbox/v2/event — Log a client-side event
router.post('/event', verifyToken, validate(logEventSchema), async (req, res) => {
  try {
    const { eventType, mailId, metadata } = req.body;
    await logMailEvent(eventType, mailId || null, req.user.id, metadata || {});
    return res.json({ logged: true });
  } catch (err) {
    return res.status(500).json({ error: 'Server error' });
  }
});

// ============ MAIL DAY SUMMARY ============

// GET /api/mailbox/v2/summary — Get daily mail summary for notifications
router.get('/summary', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const homeIds = await getAccessibleHomeIds(userId);

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    // Count by drawer
    const drawers = ['personal', 'home', 'business'];
    const summary = {};

    for (const drawer of drawers) {
      let query = onlyDelivered(supabaseAdmin
        .from('Mail')
        .select('category, urgency, mail_object_type', { count: 'exact' })
        .eq('drawer', drawer)
        .in('lifecycle', ['delivered', 'opened'])
        .eq('archived', false)
        .is('deleted_at', null));

      // Only what this person can read: their own, the Home letters the Home mail rule shows them, and for Business
      // either (a Home letter filed there keeps its recipient). Nobody's Home drawer counts anything without a Home.
      if (drawer === 'personal') {
        query = query.eq('recipient_user_id', userId);
      } else if (drawer === 'home') {
        if (homeIds.length === 0) {
          summary[drawer] = { total: 0, bills: 0, packages: 0, urgent: 0 };
          continue;
        }
        query = query.or(homesMailFilter(homeIds, userId));
      } else {
        query = query.or(visibleMailFilter(userId, homeIds));
      }

      const { data, count } = await query;
      summary[drawer] = {
        total: count || 0,
        bills: (data || []).filter(m => m.category === 'bill').length,
        packages: (data || []).filter(m => m.mail_object_type === 'package').length,
        urgent: (data || []).filter(m => m.urgency !== 'none').length,
      };
    }

    // Earn offers count
    const { count: offerCount } = await supabaseAdmin
      .from('EarnOffer')
      .select('*', { count: 'exact', head: true })
      .eq('status', 'active');

    summary.earn = { offers: offerCount || 0 };

    // Most urgent drawer
    let mostUrgent = 'personal';
    let maxUrgent = 0;
    for (const d of drawers) {
      if (summary[d].urgent > maxUrgent) {
        maxUrgent = summary[d].urgent;
        mostUrgent = d;
      }
    }

    return res.json({ summary, mostUrgentDrawer: mostUrgent });
  } catch (err) {
    logger.error('Summary error', { error: err.message });
    return res.status(500).json({ error: 'Server error' });
  }
});

// ============ SEED TEST DATA (dev only) ============

router.post('/seed', verifyToken, async (req, res) => {
  try {
    if (process.env.NODE_ENV === 'production') {
      return res.status(404).json({ error: 'Route not found' });
    }
    const userId = req.user.id;
    const homeIds = await getAccessibleHomeIds(userId);
    const homeId = homeIds[0] || null;

    const now = new Date();
    const daysAgo = (d) => new Date(now - d * 86400000).toISOString();
    const hoursAgo = (h) => new Date(now - h * 3600000).toISOString();

    // Sample mail items
    const items = [
      // Personal drawer
      {
        recipient_user_id: userId, recipient_home_id: homeId, drawer: 'personal',
        mail_object_type: 'envelope', type: 'bill', category: 'bill',
        sender_display: 'Pacific Gas & Electric', sender_trust: 'verified_utility',
        subject: 'Monthly Electricity Statement', urgency: 'due_soon',
        content: 'Your monthly electricity statement is ready. Account ending ****4521.',
        preview_text: 'Your monthly electricity statement is ready. Account ending ****4521.',
        key_facts: JSON.stringify([
          { field: 'Amount due', value: '$87.00', confidence: 0.97 },
          { field: 'Due date', value: 'Feb 28, 2026', confidence: 0.95 },
          { field: 'Account', value: '****4521', confidence: 0.99 },
        ]),
        due_date: '2026-02-28', privacy: 'private_to_person', lifecycle: 'delivered',
        created_at: hoursAgo(2), sender_user_id: userId,
      },
      {
        recipient_user_id: userId, recipient_home_id: homeId, drawer: 'personal',
        mail_object_type: 'postcard', type: 'letter', category: 'community',
        sender_display: 'Grandma Ruth', sender_trust: 'pantopus_user',
        subject: 'Postcard from Hawaii', urgency: 'none',
        content: 'Thinking of you all! Hawaii is so beautiful. Miss the little ones. Love you!',
        preview_text: 'Thinking of you all! Hawaii is so beautiful...',
        key_facts: '[]',
        privacy: 'private_to_person', lifecycle: 'delivered',
        created_at: daysAgo(1), sender_user_id: userId,
      },
      {
        recipient_user_id: userId, recipient_home_id: homeId, drawer: 'personal',
        mail_object_type: 'package', type: 'package', category: 'other',
        sender_display: 'Amazon', sender_trust: 'verified_business',
        subject: 'Package from Amazon', urgency: 'none',
        content: 'Your package is on the way.',
        preview_text: 'Your package is on the way.',
        key_facts: '[]',
        privacy: 'private_to_person', lifecycle: 'delivered',
        created_at: hoursAgo(0.5), sender_user_id: userId,
      },
      {
        recipient_user_id: userId, recipient_home_id: homeId, drawer: 'personal',
        mail_object_type: 'envelope', type: 'notice', category: 'receipt',
        sender_display: 'Regence BlueCross', sender_trust: 'verified_business',
        subject: 'Explanation of Benefits', urgency: 'none',
        content: 'Explanation of Benefits — service date Jan 15, 2026. Your cost: $0.00.',
        preview_text: 'Explanation of Benefits — service date Jan 15, 2026. Your cost: $0.00.',
        key_facts: JSON.stringify([
          { field: 'Service date', value: 'Jan 15, 2026', confidence: 0.95 },
          { field: 'Billed amount', value: '$340.00', confidence: 0.91 },
          { field: 'Your cost', value: '$0.00', confidence: 0.98 },
        ]),
        privacy: 'private_to_person', lifecycle: 'delivered',
        created_at: daysAgo(5), sender_user_id: userId,
      },
      // Home drawer
      {
        recipient_user_id: userId, recipient_home_id: homeId, drawer: 'home',
        mail_object_type: 'envelope', type: 'notice', category: 'notice',
        sender_display: 'Camas HOA', sender_trust: 'verified_business',
        subject: 'Annual Meeting Notice', urgency: 'none',
        content: 'Annual meeting scheduled for March 15. Agenda includes landscaping and new parking policy.',
        preview_text: 'Annual meeting scheduled for March 15. Agenda includes landscaping and new parking policy.',
        key_facts: JSON.stringify([
          { field: 'Meeting date', value: 'March 15, 2026', confidence: 0.96 },
          { field: 'RSVP by', value: 'March 1', confidence: 0.94 },
        ]),
        privacy: 'shared_household', lifecycle: 'delivered',
        created_at: hoursAgo(4), sender_user_id: userId,
      },
      {
        recipient_user_id: userId, recipient_home_id: homeId, drawer: 'home',
        mail_object_type: 'envelope', type: 'bill', category: 'legal',
        sender_display: 'Clark County Assessor', sender_trust: 'verified_gov',
        subject: 'Property Tax Assessment 2026', urgency: 'due_soon',
        content: 'Property tax assessment 2026. First installment due April 30, 2026.',
        preview_text: 'Property tax assessment 2026. First installment due April 30, 2026.',
        key_facts: JSON.stringify([
          { field: 'Amount due', value: '$2,340.00', confidence: 0.98 },
          { field: 'Due date', value: 'April 30, 2026', confidence: 0.97 },
          { field: 'Parcel', value: '****8821', confidence: 0.99 },
        ]),
        due_date: '2026-04-30', privacy: 'shared_household', lifecycle: 'delivered',
        created_at: daysAgo(1), sender_user_id: userId,
      },
      {
        recipient_user_id: userId, recipient_home_id: homeId, drawer: 'home',
        mail_object_type: 'package', type: 'package', category: 'other',
        sender_display: 'Home Depot', sender_trust: 'verified_business',
        subject: 'Package from Home Depot', urgency: 'none',
        content: 'Your Home Depot order is on the way.',
        preview_text: 'Your Home Depot order is on the way.',
        key_facts: '[]',
        privacy: 'shared_household', lifecycle: 'delivered',
        created_at: hoursAgo(2), sender_user_id: userId,
      },
      // Business drawer
      {
        recipient_user_id: userId, recipient_home_id: homeId, drawer: 'business',
        mail_object_type: 'envelope', type: 'bill', category: 'bill',
        sender_display: 'Amazon Web Services', sender_trust: 'verified_business',
        subject: 'Invoice #INV-2026-0219', urgency: 'due_soon',
        content: 'Invoice #INV-2026-0219 for January cloud services. Entity: Pantopus LLC.',
        preview_text: 'Invoice #INV-2026-0219 for January cloud services. Entity: Pantopus LLC.',
        key_facts: JSON.stringify([
          { field: 'Amount due', value: '$342.18', confidence: 0.99 },
          { field: 'Due date', value: 'Mar 5, 2026', confidence: 0.97 },
          { field: 'Invoice #', value: 'INV-2026-0219', confidence: 0.99 },
        ]),
        due_date: '2026-03-05', privacy: 'business_team', lifecycle: 'delivered',
        created_at: hoursAgo(1), sender_user_id: userId,
      },
      {
        recipient_user_id: userId, recipient_home_id: homeId, drawer: 'business',
        mail_object_type: 'envelope', type: 'notice', category: 'legal',
        sender_display: 'WA Secretary of State', sender_trust: 'verified_gov',
        subject: 'Annual Report Filing Required', urgency: 'time_sensitive',
        content: 'Annual report filing required — Pantopus LLC. Failure to file by March 1 may result in dissolution.',
        preview_text: 'Annual report filing required — Pantopus LLC. Failure to file by March 1 may result in dissolution.',
        key_facts: JSON.stringify([
          { field: 'Filing deadline', value: 'March 1, 2026', confidence: 0.99 },
          { field: 'Filing fee', value: '$60.00', confidence: 0.97 },
          { field: 'Entity', value: 'Pantopus LLC', confidence: 0.99 },
        ]),
        due_date: '2026-03-01', privacy: 'business_team', lifecycle: 'delivered',
        created_at: daysAgo(2), sender_user_id: userId,
      },
    ];

    // Insert mail items
    const { data: inserted, error: insertError } = await supabaseAdmin
      .from('Mail')
      .insert(items)
      .select('id, mail_object_type, sender_display, drawer');

    if (insertError) {
      logger.error('Seed insert error', { error: insertError.message });
      return res.status(500).json({ error: 'Failed to seed mail', details: insertError.message });
    }

    // Create package records for package items
    const packageItems = (inserted || []).filter(m => m.mail_object_type === 'package');
    for (const pkg of packageItems) {
      const isAmazon = pkg.sender_display === 'Amazon';
      const pkgData = {
        mail_id: pkg.id,
        carrier: isAmazon ? 'UPS' : 'FedEx',
        tracking_id_masked: isAmazon ? '****7823' : '****3341',
        status: isAmazon ? 'out_for_delivery' : 'in_transit',
        eta_confidence: isAmazon ? 'high' : 'medium',
        eta_earliest: isAmazon ? hoursAgo(-2) : daysAgo(-2),
        eta_latest: isAmazon ? hoursAgo(-6) : daysAgo(-3),
      };

      const { data: pkgInserted } = await supabaseAdmin
        .from('MailPackage')
        .insert(pkgData)
        .select('id')
        .single();

      if (pkgInserted) {
        const events = isAmazon
          ? [
              { package_id: pkgInserted.id, status: 'Order placed', occurred_at: daysAgo(3) },
              { package_id: pkgInserted.id, status: 'Departed facility', occurred_at: daysAgo(1) },
              { package_id: pkgInserted.id, status: 'Out for delivery', occurred_at: hoursAgo(5) },
            ]
          : [
              { package_id: pkgInserted.id, status: 'Order placed', occurred_at: daysAgo(1) },
              { package_id: pkgInserted.id, status: 'In transit', occurred_at: hoursAgo(12) },
            ];

        await supabaseAdmin.from('PackageEvent').insert(events);
      }
    }

    // Seed earn offers
    const offers = [
      {
        advertiser_id: userId, business_name: 'Camas Brewing Co.', business_init: 'CB',
        business_color: '#78350F', offer_title: '15% off your next visit',
        offer_subtitle: 'Valid dine-in & pickup', offer_code: 'BREW15',
        payout_amount: 0.12, expires_at: '2026-03-15T23:59:59Z', status: 'active',
      },
      {
        advertiser_id: userId, business_name: 'Fred Meyer', business_init: 'FM',
        business_color: '#991B1B', offer_title: '$5 off $50+ grocery order',
        offer_subtitle: 'Apply at checkout', offer_code: 'FRED5OFF',
        payout_amount: 0.20, expires_at: '2026-02-28T23:59:59Z', status: 'active',
      },
      {
        advertiser_id: userId, business_name: 'Gresham Auto Care', business_init: 'GA',
        business_color: '#0C4A6E', offer_title: 'Free tire rotation w/ oil change',
        offer_subtitle: 'Appointment required', offer_code: 'ROTATE2026',
        payout_amount: 0.08, expires_at: '2026-03-31T23:59:59Z', status: 'active',
      },
    ];

    await supabaseAdmin.from('EarnOffer').insert(offers);

    return res.json({
      message: 'Mailbox Phase 1 test data seeded',
      mail: inserted?.length || 0,
      packages: packageItems.length,
      offers: offers.length,
    });
  } catch (err) {
    logger.error('Seed error', { error: err.message });
    return res.status(500).json({ error: 'Server error', details: err.message });
  }
});

module.exports = router;
