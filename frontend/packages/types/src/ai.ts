// ============================================================
// AI AGENT TYPES
// Types for the Pantopus AI assistant layer
// ============================================================

// ─── Draft types ─────────────────────────────────────────────

export interface GigDraft {
  title: string;
  description: string;
  price?: number;
  category?: string;
  is_urgent?: boolean;
  tags?: string[];
  schedule_type?: 'asap' | 'today' | 'scheduled' | 'flexible';
  pay_type?: 'fixed' | 'hourly' | 'offers';
  estimated_duration?: number;
  cancellation_policy?: 'flexible' | 'standard' | 'strict';
  special_instructions?: string;
  access_notes?: string;
  required_tools?: string;
  location_preferences?: {
    visibility_scope?: 'neighborhood' | 'city' | 'radius' | 'global';
    location_precision?: 'exact_place' | 'approx_area' | 'neighborhood_only' | 'none';
    reveal_policy?: 'public' | 'after_interest' | 'after_assignment' | 'never_public';
  };
  clarifying_questions?: ClarifyingQuestionAI[];
}

export interface ListingDraft {
  title: string;
  description?: string;
  price?: number | null;
  isFree?: boolean;
  category?: string;
  condition?: 'new' | 'like_new' | 'good' | 'fair' | 'for_parts' | null;
  tags?: string[];
  listingType: string;
  deliveryAvailable?: boolean;
  meetupPreference?: 'porch_pickup' | 'public_meetup' | 'flexible' | null;
  budgetMax?: number | null;
  visibilityScope?: string;
  locationPrecision?: string;
  clarifying_questions?: ClarifyingQuestionAI[];
}

export interface PostDraft {
  content: string;
  title?: string | null;
  postType?: string;
  purpose?: string;
  visibility?: string;
  tags?: string[];
  eventDate?: string | null;
  eventEndDate?: string | null;
  eventVenue?: string | null;
  safetyAlertKind?: string | null;
  lostFoundType?: 'lost' | 'found' | null;
  dealExpiresAt?: string | null;
  clarifying_questions?: ClarifyingQuestionAI[];
}

export interface ClarifyingQuestionAI {
  id: string;
  question: string;
}

// ─── Mail Summary ────────────────────────────────────────────

export interface MailKeyFact {
  field: string;
  value: string;
}

export interface MailRecommendedAction {
  type: 'pay' | 'remind' | 'file' | 'create_task' | 'acknowledge' | 'dispute' | 'share_household' | 'forward';
  title: string;
  reason?: string;
  metadata?: {
    amount?: number;
    due_date?: string;
    folder?: string;
  };
}

export interface MailSummary {
  summary: string;
  key_facts: MailKeyFact[];
  recommended_actions: MailRecommendedAction[];
  urgency: 'none' | 'due_soon' | 'overdue' | 'time_sensitive';
}

// ─── Place Brief ─────────────────────────────────────────────

export interface PlaceBriefHeadline {
  type: 'weather' | 'traffic' | 'civic' | 'utility';
  title: string;
  severity: 'low' | 'moderate' | 'high' | 'critical';
  detail?: string | null;
  action?: string | null;
}

export interface PlaceBriefSource {
  provider: string;
  updated_at: string;
}

export interface PlaceBrief {
  place: {
    label: string;
    city: string;
    state: string;
  };
  summary: string;
  headlines: PlaceBriefHeadline[];
  overall_status: 'all_clear' | 'advisory' | 'warning' | 'critical';
  sources: PlaceBriefSource[];
}

// ─── Neighborhood Pulse ─────────────────────────────────

export interface PulseSignalAction {
  type: 'create_gig' | 'view' | 'invite';
  label: string;
  route: string;
}

export interface PulseSignal {
  signal_type: 'air_quality' | 'weather' | 'seasonal_suggestion' | 'community' | 'local_services';
  priority: number;
  title: string;
  detail: string;
  icon: string;
  color: string;
  actions?: PulseSignalAction[];
}

export interface PulseProperty {
  year_built: number | null;
  sqft: number | null;
  estimated_value: number | null;
  zip_median_value: number | null;
  property_type: string | null;
}

export interface PulseNeighborhood {
  median_home_value: number | null;
  median_household_income: number | null;
  median_year_built: number | null;
  walk_score: number | null;
  walk_description: string | null;
  transit_score: number | null;
  bike_score: number | null;
  flood_zone: string | null;
  flood_zone_description: string | null;
}

export interface SeasonalContext {
  season: string;
  tip: string | null;
  first_action_nudge: {
    prompt: string;
    route: string;
    gig_category?: string | null;
    gig_title?: string | null;
  } | null;
}

export interface CommunityDensity {
  neighbor_count: number;
  density_message: string;
  invite_cta: boolean;
}

export interface PulseSource {
  provider: string;
  updated_at: string;
}

export interface PulseMeta {
  community_signals_count: number;
  external_signals_count: number;
  partial_failures: string[];
  computed_at: string;
}

export interface NeighborhoodPulse {
  pulse: {
    greeting: string;
    summary: string;
    overall_status: 'active' | 'quiet' | 'advisory' | 'alert';
    property: PulseProperty | null;
    neighborhood: PulseNeighborhood | null;
    signals: PulseSignal[];
    seasonal_context: SeasonalContext;
    community_density: CommunityDensity;
    sources: PulseSource[];
    meta: PulseMeta;
  };
}

// ─── AI Chat ─────────────────────────────────────────────────

export type AIDraftType =
  | 'gig' | 'listing' | 'post' | 'mail_summary' | 'support_train' | 'pickup_schedule'
  | 'moment' | 'letter' | 'christmas_card' | 'action'
  // Both use IdeaAnswer. An app advertises each supported card separately.
  | 'idea' | 'order';

/** A Support Train the assistant has the story for; the start flow drafts the rest. */
export interface SupportTrainChatDraft {
  story: string;
  support_modes_requested?: string[];
}

/**
 * A household's pickup days as the assistant read them. Save writes them through
 * PUT /api/homes/:id/calendar/pickup-day, as the Today editor does.
 */
export interface PickupScheduleChatDraft {
  home_id: string;
  title: string;
  /** "Garbage every Tuesday. Recycling every other Tuesday, next on Tuesday, October 20." */
  summary: string;
  garbage_weekday: 'MO' | 'TU' | 'WE' | 'TH' | 'FR' | 'SA' | 'SU';
  recycling_frequency: 'not_set' | 'weekly' | 'biweekly';
  recycling_next_date: string | null;
}

/**
 * A Moment the assistant wrote; the Moments composer opens with it filled in and the person posts it there
 * (AI everywhere contract, section 4.1).
 */
export interface MomentChatDraft {
  /** A text card, or a photo or video the person takes or picks in the composer. */
  kind: 'text' | 'photo';
  /** kind text: the card's words. */
  text?: string;
  /** kind text: the card's colour. */
  background?: 'teal' | 'sky' | 'green' | 'amber' | 'rose' | 'slate';
  /** kind photo: the caption, when there is one. */
  caption?: string | null;
  hours: 1 | 6 | 24 | 48;
  audience: 'nearby' | 'connections';
}

/**
 * A letter the assistant wrote; Mail's letter compose opens with it filled in and the person sends it there
 * (section 4.2). `recipient` is one row of GET /api/mailbox/compose/recipients.
 */
export interface LetterChatDraft {
  recipient: {
    userId: string;
    name: string;
    username?: string | null;
    homeId: string | null;
    homeAddress?: string | null;
    isVerified?: boolean;
    homeMediaUrl?: string | null;
    isOnPantopus?: boolean;
  };
  intent: 'say_hello' | 'congratulations' | 'condolences' | 'business_note' | 'just_because';
  body: string;
}

/**
 * A Christmas card the assistant put together; the card screen opens with it filled in and the person seals and
 * sends it there (section 4.3).
 */
export interface ChristmasCardChatDraft {
  design: { id: string; caption?: string | null; collection?: string | null };
  to: { user_id: string; name: string } | { email: string };
  message: string;
  arrival: 'next_morning' | 'sealed_christmas' | 'christmas_morning' | 'now';
  arrival_label?: string;
  /** The arrival asked for has closed and the card is set to the next morning: a sentence saying so. */
  arrival_changed?: string;
}

/** The request an action card's button sends (phase 1 contract, section 4.2): an endpoint the app already uses. */
export interface AIActionCardRequest {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  body?: Record<string, unknown> | null;
  /** Only `x-pantopus-session-scope` is ever sent. */
  headers?: Record<string, string> | null;
}

/** One button on an action card. `{{response.a.b}}` in `then` and `done.link` reads the first request's reply. */
export interface AIActionCardAction {
  id: string;
  label: string;
  style?: 'primary' | 'secondary' | 'destructive';
  request: AIActionCardRequest;
  then?: { request: AIActionCardRequest } | null;
  done?: { label?: string | null; link?: string | null } | null;
}

export interface AIActionCardLine {
  label: string;
  value: string;
}

/** One row with its own buttons (a person asking to join a plan). */
export interface AIActionCardItem {
  id: string;
  title?: string | null;
  lines?: AIActionCardLine[];
  actions: AIActionCardAction[];
}

/**
 * Something the assistant can do with one tap: host or change a plan, add a home task, change notification settings
 * (phase 1 contract, section 4). Nothing happens until the person taps a button.
 */
export interface AIActionCardDraft {
  /** Also the card's key for its done state on the server (phase 3 contract, section 4). */
  id: string;
  card: string;
  title: string;
  lines?: AIActionCardLine[];
  warnings?: string[];
  note?: string | null;
  expires_at?: string | null;
  actions?: AIActionCardAction[];
  items?: AIActionCardItem[];
}

/** What was done on an action card, on any of the person's devices (phase 3 contract, section 4.3). */
export interface AIActionCardState {
  status: 'open' | 'done' | 'dismissed' | 'expired';
  done?: { item_id?: string | null; action_id: string; at?: string; link?: string | null }[];
}

// ─── Finding things (docs/product/autopilot-v2/11-finding-things-contract.md) ───

export type IdeaWant = 'eat' | 'do' | 'done' | 'friends' | 'around' | 'order';

/** Where to look, for this one answer. Never kept, and never put in an address. */
export type IdeaPlace =
  /** Rounded to three decimals on the device. */
  | { kind: 'point'; latitude: number; longitude: number }
  | { kind: 'typed'; text: string }
  | { kind: 'picked'; id: string };

/** A button. A client leaves out one whose `kind` it doesn't know. */
export interface IdeaAction {
  kind: string;
  label: string;
  style: string;
  link?: string | null;
  url?: string | null;
  text?: string | null;
  name?: string | null;
  address?: string | null;
  latitude?: number | null;
  longitude?: number | null;
}

/** What an order was asked for with (docs/product/autopilot-v2/14-ordering-contract.md, 4.1). Sent back as it came with "Show me something else". */
export interface OrderAsk {
  words?: string | null;
  by?: string | null;
  most_cents?: number | null;
  /** What to leave out: "shellfish". */
  avoid?: string[] | null;
}

/** One order to look at (contract 14, 4.2). Every price and sentence is the server's; only the shop's checkout can place it. */
export interface IdeaOrder {
  business: { id: string; name: string; username: string };
  /** `address` is null where the shop hides it (somebody's home). */
  location: { id: string; name: string; address: string | null } | null;
  items: { name: string; quantity: number }[];
  total_cents: number;
  /** "$12.40", or "From $6.25" for something that needs a choice first. */
  total_text: string;
  total_note: string | null;
  ready_line: string | null;
  /** "We can't tell how long the way takes.", with a time they said they want it by. */
  by_line?: string | null;
  pay_line: string | null;
  answer_line: string | null;
  cancel_line: string | null;
  /** "We can't check ingredients…": always there for food. */
  care_line: string | null;
  nothing_line: string | null;
}

export interface Idea {
  id: string;
  kind: string;
  look: string;
  title: string;
  line: string;
  facts: string[];
  /** Always shown: where it comes from, and the credit its licence asks for. */
  source: { line: string; credit: string | null; url: string | null } | null;
  starts_at: string | null;
  /** From then on it isn't true any more. */
  hide_after: string | null;
  link: string | null;
  actions: IdeaAction[];
  /** With `kind` "order". */
  order?: IdeaOrder | null;
}

export interface IdeaAnswer {
  as_of: string;
  time_zone: string;
  want: string;
  /** "idea", "where", "which", "nothing", "ask", "sign_in" or "unavailable". */
  state: string;
  heading: string;
  near: { label: string; basis: string } | null;
  idea: Idea | null;
  another: boolean;
  message: { title: string; line: string | null; note: string | null } | null;
  /** With "nothing": the nearest fit. */
  nearest: Idea | null;
  /** With "which". */
  places: { id: string; label: string }[];
  /** With "which", under the list: what to do when the right one isn't there. */
  places_line?: string | null;
  actions: IdeaAction[];
  /** With "ask": there is nothing to choose from, so Ask Pantopus opens at once, with `message` above its empty box. */
  at_once?: boolean;
  /** With `want` "order": what it was asked for with. */
  asked?: OrderAsk | null;
}

export interface AIChatDraft {
  type: AIDraftType;
  draft:
    | GigDraft | ListingDraft | PostDraft | MailSummary | SupportTrainChatDraft | PickupScheduleChatDraft
    | MomentChatDraft | LetterChatDraft | ChristmasCardChatDraft | AIActionCardDraft | IdeaAnswer;
  valid: boolean;
  /** An action card restored from history: what was done on it (only when the history request lists "state"). */
  state?: AIActionCardState | null;
}

/**
 * A button under a reply that opens a screen in the app (phase 1 contract, section 5). `url` is a `pantopus://…`
 * address from the server's fixed catalog; each app opens it with its own router.
 */
export interface AIChatLink {
  label: string;
  url: string;
}

export interface AIChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  imageUrls?: string[];
  drafts?: AIChatDraft[];
  /** Buttons under this reply, for apps that list "link" in `cards`. */
  links?: AIChatLink[];
  timestamp: string;
}

/**
 * One item of a conversation's history (GET /api/ai/conversations/:id/messages): the person's words, a reply's words
 * with its buttons, or one draft or card. A reply that streamed as one message can be several items.
 */
export interface AIHistoryItem {
  role: 'user' | 'assistant';
  text?: string;
  photos?: number;
  documents?: number;
  draft?: { type: AIDraftType; draft: AIChatDraft['draft'] };
  links?: AIChatLink[];
  state?: AIActionCardState | null;
  /** A brief or nudge Pantopus sent: its first item. */
  nudge?: { id: string; kind?: string } | null;
  /** When it was said (ISO 8601). */
  at?: string;
}

export interface AIConversationMessages {
  conversationId: string;
  title?: string | null;
  messages: AIHistoryItem[];
  /** The business it was started in, on a conversation inside one. */
  business?: AIAskBusiness;
}

/** The one business a question is asked for (Business Mode), and the person's role there as the server has it now. */
export interface AIAskBusiness {
  id: string;
  name: string;
  role: string;
  role_text: string;
}

export interface AIConversation {
  id: string;
  title: string;
  message_count: number;
  last_message_at: string | null;
  created_at: string;
  updated_at: string;
}

// ─── SSE Stream Events ──────────────────────────────────────

export type AIStreamEvent =
  | { type: 'conversation'; conversationId: string; isNew: boolean }
  | { type: 'text_delta'; delta: string }
  | { type: 'draft'; draftType: AIDraftType; draft: unknown; valid: boolean }
  | { type: 'link'; label: string; url: string }
  | { type: 'error'; error: string; message: string }
  | { type: 'done'; conversationId: string; usage: { inputTokens: number; outputTokens: number }; toolCalls: number }
  | { type: 'close' };

// ─── API Request/Response types ─────────────────────────────

export interface AIChatRequest {
  message: string;
  conversationId?: string;
  coarseLocation?: { city?: string; state?: string };
  images?: string[];
  /**
   * What this app can show beyond the original draft cards: 'pickup_schedule', 'action' (one-tap cards), 'state'
   * (their done states in history), 'link' (buttons under a reply), 'moment', 'letter', 'christmas_card' (drafts its
   * own composers open), 'identity'.
   */
  cards?: string[];
  /** The screen the person tapped Ask on; the server reads it with that screen's own access checks. */
  context?: AIChatContext | null;
  /** Asked inside this business, never for the person. Only to a server that says it can (supportsBusinessAsk). */
  business_id?: string;
}

/** Ask from a screen. Crew Day takes only the current day or request ID. */
export type AIChatContext =
  | { surface: 'place' | 'today'; home_id?: string | null; saved_place_id?: string | null; section?: string | null }
  | { surface: 'crew_day' | 'crew_day_request'; id: string };

export interface AIDraftGigRequest {
  text: string;
  coarseLocation?: { city?: string; state?: string };
  context?: {
    budgetHint?: string;
    timeHint?: string;
    category?: string;
  };
}

export interface AIDraftGigResponse {
  draft: GigDraft;
  clarifying_questions: ClarifyingQuestionAI[];
}

export interface AIDraftListingRequest {
  text: string;
  coarseLocation?: { city?: string; state?: string };
  context?: {
    listingType?: string;
    category?: string;
    existingTitle?: string;
  };
}

export interface AIDraftListingResponse {
  draft: ListingDraft;
  clarifying_questions: ClarifyingQuestionAI[];
}

export interface AIDraftPostRequest {
  text: string;
  surface?: 'place' | 'connections';
  coarseLocation?: { city?: string; state?: string };
  context?: {
    postType?: string;
    existingContent?: string;
  };
}

export interface AIDraftPostResponse {
  draft: PostDraft;
  clarifying_questions: ClarifyingQuestionAI[];
}

/**
 * The composer's fields for `POST /api/ai/draft/post-suggestion` (multipart form fields beside up to 4 `photos`):
 * the kind of post, who it goes to, what the person has written so far and the place.
 */
export interface AIPostSuggestionRequest {
  postType: string;
  audience?: 'nearby' | 'connections';
  title?: string;
  body?: string;
  businessName?: string;
  eventVenue?: string;
  lastSeenLocation?: string;
  /** A tagged place's name, or the area the post goes to ("Camas, WA"). Never a home's street address. */
  place?: string;
  placeAddress?: string;
}

/** Every field the composer's forms take. A field the kind of post doesn't use is null. */
export interface AIPostSuggestion {
  title: string | null;
  body: string;
  /** Local wall-clock time, `YYYY-MM-DDTHH:MM`. */
  eventDate: string | null;
  eventEndDate: string | null;
  eventVenue: string | null;
  /** `YYYY-MM-DD`: the deal's last day. */
  dealExpiresAt: string | null;
  /** The business recommended, or the one offering a deal. */
  businessName: string | null;
  lostFoundType: 'lost' | 'found' | null;
  lastSeenLocation: string | null;
  /** `YYYY-MM-DD`. */
  lastSeenDate: string | null;
  safetyAlertKind: string | null;
  askCategory: string | null;
  tags: string[];
}

export interface AIPostSuggestionResponse {
  suggestion: AIPostSuggestion;
  /** One sentence for the person: what to add, or a kind of post that fits the photo better. */
  note: string | null;
}

export interface AISummarizeMailRequest {
  mailItemId: string;
}

// ─── Hub Today Card ─────────────────────────────────────────

export interface HubTodayLocation {
  label: string;
  source: 'custom' | 'viewing_pinned' | 'primary_home' | 'home' | 'saved_place' | 'viewing_recent' | 'none';
  latitude: number | null;
  longitude: number | null;
  timezone: string;
  confidence: number;
  /** The home's town ("Camas, WA") when Today is a home's: what a shared alert names and links to. Null otherwise. */
  town?: string | null;
}

export interface HubTodayWeather {
  current_temp_f: number | null;
  condition_code: string;
  condition_label: string;
  high_f: number | null;
  low_f: number | null;
  /** Today's sunrise and sunset (UTC ISO); null when the provider gave none. Absent from older servers. */
  sunrise_utc?: string | null;
  sunset_utc?: string | null;
  precipitation_next_6h: boolean;
  precipitation_start_at: string | null;
}

export interface HubTodayAQI {
  index: number;
  category: string;
  is_noteworthy: boolean;
}

export interface HubTodayAlert {
  id: string;
  severity: string;
  title: string;
  starts_at: string;
  ends_at: string;
}

export interface HubTodaySignal {
  kind: 'alert' | 'weather' | 'aqi' | 'precipitation' | 'temperature' | 'bill_due' | 'task_due' | 'calendar' | 'mail' | 'gig' | 'seasonal' | 'local_update';
  score: number;
  label: string;
  detail: string;
  urgency: 'critical' | 'high' | 'medium' | 'low';
  action: { label: string; route: string } | null;
  data: Record<string, any>;
}

export interface HubTodayAction {
  label: string;
  route: string;
}

export interface HubTodayMeta {
  providers_used: string[];
  partial_failures: string[];
  cache_hits: number;
  total_latency_ms: number;
}

export interface HubToday {
  location: HubTodayLocation;
  summary: string;
  display_mode: 'full' | 'reduced' | 'minimal' | 'hidden';
  weather: HubTodayWeather | null;
  aqi: HubTodayAQI | null;
  alerts: HubTodayAlert[];
  signals: HubTodaySignal[];
  seasonal: { season: string; tip: string | null } | null;
  actions: HubTodayAction[];
  fetched_at: string;
  expires_at: string;
  meta: HubTodayMeta;
  /**
   * The top one or two local Pantopus Briefs for the place (Around you Magazine, 2026-12-02), the person's muted
   * topics left out; drawn in the At home card as "Top local briefs around you". Absent from servers before them.
   */
  local_briefs?: HubTodayLocalBrief[];
  /**
   * Today's long brief (founder, 2026-12-04), drawn in At home's top card in place of `summary`: groups of lines, each
   * one fetched fact with its source. Null or absent (older servers, a slow read): show `summary` as before.
   */
  morning_brief?: HubDayBrief | null;
}

/** One line of the long brief: one fetched fact, with where it came from. */
export interface HubDayBriefLine {
  id: string;
  text: string;
  /** feed: a provider we read (weather, alerts); around_you: an Around you item (url is its page); home: the household's own. */
  source: { kind: 'feed' | 'around_you' | 'home'; label: string; url: string | null };
}

export interface HubDayBrief {
  title: string;
  /** The place's local date, YYYY-MM-DD. */
  date: string;
  as_of: string;
  groups: { id: string; title: string; lines: HubDayBriefLine[] }[];
  /**
   * What the brief watches for. `ask`: show the question now (asked once per account, in context); `choices` can be
   * opened again from the card. Choice ids: "kids:under_5" | "kids:school_age" | "kids:teens" | "roads:<road>" |
   * "outdoors" | "pets" | "government".
   */
  question: { ask: boolean; choices: { id: string; label: string; selected: boolean }[] } | null;
}

/** The answer PUT /api/hub/preferences takes; `{}` is "Not now". */
export interface BriefInterests {
  kids?: ('under_5' | 'school_age' | 'teens')[];
  roads?: string[];
  outdoors?: boolean;
  pets?: boolean;
  government?: boolean;
  /** Stamped by the server. */
  asked_at?: string;
}

/**
 * A story's picture (Around you Magazine, CONTRACT §7b, 2026-12-03): an outlet's or official site's own photo, shown
 * from its own https address, never copied, resized or re-hosted, always credited. Servers before it leave it out.
 */
export interface StoryThumbnail {
  /** The outlet's own https address. */
  url: string;
  /** "Photo: <Outlet>" */
  credit: string;
}

/** One "Top local briefs around you" row: opens the story in Today → Around you's Story Reader. */
export interface HubTodayLocalBrief {
  story_id: string;
  post_id: string;
  headline: string;
  topic_label: string;
  source_count: number;
  /** "/app/today/around/<story_id>" */
  link: string;
  /** The story's picture, for the row's tile (CONTRACT §7b); absent from servers before it. */
  thumbnail?: StoryThumbnail | null;
}

// ─── Notification Preferences ───────────────────────────────

export interface UserNotificationPreferences {
  id?: string;
  user_id: string;
  daily_briefing_enabled: boolean;
  daily_briefing_time_local: string;
  daily_briefing_timezone: string;
  /** When the ask-once morning-briefing prompt was answered (either way). */
  daily_briefing_prompted_at?: string | null;
  /** What Today's brief watches for; null until the once-only question is answered. */
  brief_interests?: BriefInterests | null;
  evening_briefing_enabled: boolean;
  evening_briefing_time_local: string;
  weather_alerts_enabled: boolean;
  aqi_alerts_enabled: boolean;
  mail_summary_enabled: boolean;
  gig_updates_enabled: boolean;
  /** Beacon device alerts only; disabling keeps in-app notifications. */
  beacon_push_enabled: boolean;
  moments_enabled?: boolean;
  /** "How was your visit?" a day after paying a business (absent from older servers). */
  review_reminders_enabled?: boolean;
  /** Suggestions from Pantopus; null until the person has chosen. */
  suggestions_enabled?: boolean | null;
  home_reminders_enabled: boolean;
  quiet_hours_start_local: string | null;
  quiet_hours_end_local: string | null;
  location_mode: 'viewing_location' | 'primary_home' | 'device_location' | 'custom';
  custom_latitude: number | null;
  custom_longitude: number | null;
  custom_label: string | null;
  created_at?: string;
  updated_at?: string;
}
