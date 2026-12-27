//
//  PulseComposeViewModel.swift
//  Pantopus
//
//  Backs `PulseComposeView`. Holds the intent picker state, per-intent
//  field map, identity + visibility selectors, picked-photo data, and
//  drives the `POST /api/posts` submit. Field shape mirrors
//  `createPostSchema` at `backend/routes/posts.js:196-300`.
//
// swiftlint:disable file_length function_body_length type_body_length

import Foundation
import Observation

/// Compose-form variants. Mirrors the user-facing intents (every
/// `PulseIntent` case except `.all`, which is a feed-row filter
/// sentinel).
public enum PulseComposeIntent: String, CaseIterable, Sendable, Hashable {
    case ask
    case recommend
    case event
    case lost
    case announce

    /// Human-readable label for the intent chip + form title.
    public var label: String {
        switch self {
        case .ask: "Ask"
        case .recommend: "Recommend"
        case .event: "Event"
        case .lost: "Lost & Found"
        case .announce: "Announce"
        }
    }

    /// Backend `post_type` value sent on `POST /api/posts`.
    public var postType: String {
        switch self {
        case .ask: "ask_local"
        case .recommend: "recommendation"
        case .event: "event"
        case .lost: "lost_found"
        case .announce: "local_update"
        }
    }

    /// Backend `purpose` tag (mirrors postType for v1.2 sortability).
    public var purpose: String {
        switch self {
        case .ask: "ask"
        case .recommend: "recommend"
        case .event: "event"
        case .lost: "lost_found"
        case .announce: "local_update"
        }
    }

    /// Right-action label for the Form top-bar.
    public var ctaLabel: String {
        "Post"
    }

    /// Bridges `PulseIntent` (the feed enum) into the compose subset.
    /// `.all` falls back to `.ask`. The four read-only lanes added for
    /// the RN chip-row parity pass (`alert` / `deal` / `neighborhoodWin`
    /// / `visitorGuide`) have no dedicated compose form yet, so they
    /// pre-fill the generic Announce composer, as does a post type this
    /// build doesn't know (`generic`, when its author edits it).
    public static func from(feedIntent: PulseIntent) -> PulseComposeIntent {
        switch feedIntent {
        case .all, .ask: .ask
        case .recommend, .visitorGuide: .recommend
        case .event: .event
        case .lost: .lost
        case .announce, .alert, .deal, .neighborhoodWin, .generic: .announce
        }
    }

    /// Parse the string carried by the `HubRoute.composePost` case.
    public static func from(rawValue: String) -> PulseComposeIntent {
        PulseComposeIntent(rawValue: rawValue) ?? .ask
    }

    /// Pantopus icon used inside the intent picker chip.
    public var icon: PantopusIcon {
        switch self {
        case .ask: .helpCircle
        case .recommend: .thumbsUp
        case .event: .calendar
        case .lost: .search
        case .announce: .megaphone
        }
    }
}

/// Stable identifiers for every text field surfaced by the compose form.
/// Selector state (category chip / rating stars / lost-vs-found toggle
/// / announce audience) lives on the view-model directly so the field
/// map only carries values the user can type into.
public enum PulseComposeField: String, CaseIterable, Sendable {
    case title
    case body
    case recommendBusiness
    case eventDate
    case eventEndDate
    case eventLocation
    case eventCapacity
    case lostLastSeenLocation
    case lostLastSeenDate
    case contactPhone
    case dealBusinessName
}

/// Identity the post will be authored under.
public enum PulseComposeIdentity: String, CaseIterable, Sendable, Hashable {
    case personal
    case home
    case business

    public var label: String {
        switch self {
        case .personal: "Personal"
        case .home: "Home"
        case .business: "Business"
        }
    }

    /// Maps to backend `postAs` enum on `createPostSchema`.
    public var postAs: String {
        rawValue
    }
}

/// Visibility scope. Mirrors the three options surfaced in the form
/// — backend accepts the wider `public / neighborhood / followers /
/// connections / radius / city / private` set; we expose the three
/// the design calls for.
public enum PulseComposeVisibility: String, CaseIterable, Sendable, Hashable {
    case neighbors = "neighborhood"
    case connections
    case publicFeed = "public"

    public var label: String {
        switch self {
        case .neighbors: "Nearby"
        case .connections: "Connections"
        case .publicFeed: "Public"
        }
    }
}

/// Lost / Found segmented control state.
public enum PulseLostFoundKind: String, CaseIterable, Sendable, Hashable {
    case lost
    case found
}

/// Lost & Found contact-preference chip. Mirrors mobile `CONTACT_PREF`;
/// backend stores `phone` combined with the number as `phone|<number>`.
public enum PulseLostFoundContactPref: String, CaseIterable, Sendable, Hashable {
    case dm
    case comment
    case phone

    public var label: String {
        switch self {
        case .dm: "Direct message"
        case .comment: "Comments"
        case .phone: "Phone"
        }
    }
}

/// Announce-audience chip option.
public enum PulseAnnounceAudience: String, CaseIterable, Sendable, Hashable {
    case neighbors
    case followers
    case publicFeed = "public"

    public var label: String {
        switch self {
        case .neighbors: "Nearby"
        case .followers: "Followers"
        case .publicFeed: "Public"
        }
    }
}

/// Ask-category chip option. Backend stores this in `service_category`.
public enum PulseAskCategory: String, CaseIterable, Sendable, Hashable {
    case handyman
    case cleaning
    case advice
    case other

    public var label: String {
        switch self {
        case .handyman: "Handyman"
        case .cleaning: "Cleaning"
        case .advice: "Advice"
        case .other: "Other"
        }
    }
}

/// One picked photo. Carries the loaded image bytes plus a stable id
/// so SwiftUI can ForEach a removable thumbnail grid.
public struct PulseComposePhoto: Identifiable, Sendable, Hashable {
    public let id: UUID
    public let data: Data
    /// Where (and when) the photo or video was captured, from its own
    /// metadata, or the device fix when the in-app camera took it. Anchors
    /// the place picker and rides a Place post as `mediaLocations`.
    public let capturedLatitude: Double?
    public let capturedLongitude: Double?
    public let capturedAt: Date?
    public let mimeType: String?
    public let filename: String?
    public let liveVideo: Data?

    public init(
        id: UUID = UUID(),
        data: Data,
        capturedLatitude: Double? = nil,
        capturedLongitude: Double? = nil,
        capturedAt: Date? = nil,
        mimeType: String? = nil,
        filename: String? = nil,
        liveVideo: Data? = nil
    ) {
        self.id = id
        self.data = data
        self.capturedLatitude = capturedLatitude
        self.capturedLongitude = capturedLongitude
        self.capturedAt = capturedAt
        self.mimeType = mimeType
        self.filename = filename
        self.liveVideo = liveVideo
    }
}

/// Render state for `PulseComposeView`.
public enum PulseComposeState: Sendable, Equatable {
    case idle
    case submitting
    case success(postId: String?)
    case error(String)
}

/// Edit-mode prefill state. Surfaces a shimmer in the view while the
/// post is being fetched and a retry CTA when the fetch fails.
public enum PulseComposePrefillState: Sendable, Equatable {
    /// Create mode (no prefill needed) or prefill already resolved.
    case ready
    /// Fetch in flight — view shows shimmer.
    case loading
    /// Fetch failed — view shows error with retry.
    case error(String)
}

/// Max characters per field — mirrors `createPostSchema` bounds.
private enum FieldLimits {
    static let title: Int = 255
    static let bodyMin: Int = 1
    static let bodyMax: Int = 5000
    static let location: Int = 255
    static let businessName: Int = 255
}

/// Maximum number of photos the picker accepts.
public let pulseComposeMaxPhotos: Int = 9

/// Backs `PulseComposeView`. Holds intent + identity + visibility,
/// per-field state, picked photos, and a submit pipeline that maps
/// to `POST /api/posts` in create mode or `PATCH /api/posts/:id` in
/// edit mode.
@Observable
@MainActor
public final class PulseComposeViewModel {
    public private(set) var state: PulseComposeState = .idle

    /// Active intent — drives which sub-form renders below the picker.
    public var activeIntent: PulseComposeIntent

    /// Author identity. Defaults to `.personal`.
    public var identity: PulseComposeIdentity = .personal

    /// "Post as": the person's own name or their made-up name (contract "What each app builds", 1 and 3). Every new
    /// post starts on the person's own name.
    public internal(set) var voice: PenNameVoice = .own
    /// `GET /api/pen-names/check` for the draft's place while the made-up name is chosen.
    public internal(set) var penNameCheck: PenNameCheckResponse?
    /// The made-up name screen is open: the made-up name was chosen before there was one, or the server said
    /// `PEN_NAME_NEEDED`.
    public var showsPenNameSetup = false
    /// The post goes out once the name is taken (`PEN_NAME_NEEDED`).
    @ObservationIgnored var sendsAfterPenName = false
    /// Editing a post written under a made-up name: its words change, nothing else (the name it carries is shown).
    public internal(set) var editedPenName: PenNameDTO?

    /// Visibility scope. Defaults to `.neighbors`.
    public var visibility: PulseComposeVisibility = .neighbors

    /// Lost & Found type — drives the segmented control.
    public var lostFoundKind: PulseLostFoundKind = .lost

    /// Lost & Found contact preference. `.phone` requires `contactPhone`.
    public var lostFoundContactPref: PulseLostFoundContactPref = .dm

    /// New Deals default to one week; existing network posts can omit expiry.
    public var dealExpiresAt: Date? = Date().addingTimeInterval(7 * 86400)

    /// Place-eligibility warning surfaced as a banner on the draft step
    /// (in the Location section when a place is tagged).
    public private(set) var eligibilityWarning: String?
    /// Which way in the check counted (`resident`, `business`, `gps` or
    /// `photo`), when the draft may post to its place.
    public private(set) var eligibilityBasis: String?
    /// Photos dropped on the composer are still arriving from the other app.
    var isReceivingDrop = false
    /// Dropped photos that arrived are being read and made ready to upload.
    var isReadingDrop = false
    /// Dropped photos are on their way into the attachments: Post waits for the last one.
    var isAddingDropped: Bool {
        isReceivingDrop || isReadingDrop
    }

    /// The Sky (phase A): the town the post would float over, while the place check answers `sky: true`.
    public private(set) var skyArea: String?
    /// The place was checked to its end; a screen rebuilt by a fold or a turn doesn't check it again.
    @ObservationIgnored private var eligibilityChecked = false

    /// The field that has the keyboard. A new screen for this draft after a fold or a turn gives it back. Not
    /// observed.
    @ObservationIgnored var keyboardField: PulseComposeField? {
        didSet { if let oldValue, keyboardField == nil { lastKeyboardField = (oldValue, Date()) } }
    }

    /// The field that last lost the keyboard, and when: closing the iPhone Duo, or half folding it upright, takes the
    /// keyboard away a moment before the screen is rebuilt.
    @ObservationIgnored private var lastKeyboardField: (field: PulseComposeField, endedAt: Date)?
    /// The field a screen made now gives the keyboard to: the one that has it, or had it until a moment ago.
    var returnsToField: PulseComposeField? {
        if let keyboardField { return keyboardField }
        guard let last = lastKeyboardField, Date().timeIntervalSince(last.endedAt) < PulseScreenRebuilds.window else {
            return nil
        }
        return last.field
    }

    /// The draft's screens: one rebuilt by a fold or a turn reads nothing again (`checkPlaceEligibility()`).
    let screens = PulseScreenRebuilds()

    // MARK: - Pre-post safety precheck (`POST /api/posts/precheck`)

    /// Soft nudge from the precheck's first suggestion / flag. Rendered
    /// as a dismissible amber banner (RN `PostComposerModal.tsx:645`).
    public var precheckNudge: String?

    /// Cooldown copy when the viewer is rate-limited or restricted.
    /// Non-nil blocks submit (RN gates on `canPost`).
    public private(set) var precheckCooldown: String?

    /// True when the backend classified this as a visitor post — the
    /// composer shows the visitor-badge banner (RN
    /// `PostComposerModal.tsx:631`).
    public private(set) var isVisitorPost = false

    /// Guards the per-draft single run. Reset whenever the body changes,
    /// mirroring RN's `precheckDone` flag.
    var precheckDone = false

    // MARK: - Before you ask, and the check before posting (AI phase 2 §6.5, §6.6)

    /// Earlier questions and recommendations nearby that match the
    /// question being written, each with its best reply. Empty hides them.
    public private(set) var earlierAnswers: [BeforeYouAskResponse.EarlierPost] = []
    private var earlierAnswersQuery = ""
    private var earlierAnswersTask: Task<Void, Never>?

    /// What the kindness and safety check found after Post was tapped.
    /// Non-nil shows "Before you post" with Edit and Post anyway.
    public var postCheckFindings: [PostPrecheckResponse.Finding]?
    /// True while that check runs; the Post button shows it is working.
    public private(set) var isCheckingPost = false
    /// The draft "Post anyway" was tapped for: that exact draft posts without another check.
    private var postAnywayDraft: String?

    // MARK: - AI assist (`POST /api/ai/draft/post-suggestion`, PulseComposeViewModel+Assist.swift)

    /// The composer's AI assist: idle, writing, a suggestion in the form, or why it couldn't write one.
    public internal(set) var assist: PulseComposeAssistState = .idle
    /// The form as it was before the suggestion went in, for Undo. Dropped once the person edits a field.
    var assistUndo: PulseComposeAssistSnapshot?
    /// True while a suggestion is being put into the form, so those edits keep Undo.
    var isApplyingSuggestion = false
    /// True when the post has words the AI suggested: Post asks the person to check it first.
    public internal(set) var hasAISuggestion = false
    /// Non-nil asks "Post this?" before a post with AI-suggested words goes out.
    public var aiPostConfirmation: String?
    /// The draft the person confirmed: that exact draft posts without asking again.
    private var aiConfirmedDraft: String?

    /// Announce audience chip selection.
    public var announceAudience: PulseAnnounceAudience = .neighbors

    /// Heads Up alert sub-type — required when `postType == alert`.
    public var safetyAlertKind: PulseSafetyAlertKind? = .hazard

    /// Ask category chip selection. New Asks start on Handyman; an edited Ask posted without a
    /// category has none selected.
    public var askCategory: PulseAskCategory? = .handyman

    /// Star rating (1-5), or zero when editing a recommendation saved without a rating.
    public var recommendRating: Int = 5

    /// Field states keyed by `PulseComposeField`.
    public var fields: [PulseComposeField: FormFieldState] = [:]

    /// Currently selected photos — capped at `pulseComposeMaxPhotos`.
    public private(set) var photos: [PulseComposePhoto] = []

    /// Instagram-style place tag picked in `PlacePickerSheet`. Applied
    /// as the LAST step of the request build so it wins over the flow
    /// target's location fields.
    public private(set) var selectedPlaceTag: PostPlaceTag?
    /// "Pulse, reinvented": what the Stamp, Play and Illuminate bar placed on the first photo (`ReinventedPostLayers`).
    /// Set only on the composer the new Pulse's + opened; nil everywhere else, and then this composer is today's.
    var postLayers: ReinventedPostLayers?
    /// The post went out without them because the switch had gone off: the toast says so.
    @ObservationIgnored private var postLayersLeftOff = false
    /// Opened from the new Pulse's +: the post leads its list there, which says that it went out.
    @ObservationIgnored var fromPulse = false
    /// What is counted about it; nil unless the new Pulse's + started it.
    @ObservationIgnored var making: ReinventedMaking?
    /// Why the last press on Post was refused; nil when it wasn't (a question first, or the post was saved).
    @ObservationIgnored private var refusal: ReinventedMaking.Refusal?
    /// The new post this composer made whose attachments still have to go up (their upload failed, and Post is tapped
    /// again as an edit of it): the try that finishes it is announced as the new post it is.
    @ObservationIgnored private var createdAwaitingMedia: PulsePostCreated?

    /// Toast surfaced by the view for errors + validation hints.
    public var toast: ToastMessage?

    /// Shake trigger fired when validation rejects a submit.
    public private(set) var shakeTrigger: Int = 0

    /// Increments + then resets so the view knows when to dismiss.
    public private(set) var shouldDismiss: Bool = false

    /// Post id when editing an existing post; `nil` in create mode.
    public private(set) var editingPostId: String?

    /// Edit-mode prefill state. `.ready` for create mode and after a
    /// successful fetch.
    public private(set) var prefillState: PulseComposePrefillState

    /// What a post already saved has that an edit doesn't send, for the preview beside the fields; nil for a new post.
    private(set) var savedPost: PulseComposePostFacts?
    /// The name and photo other people see on the person's posts, for the preview; nil until read.
    private(set) var publicProfile: OwnLocalProfileResponse.Profile?

    /// Selector + identity baselines. Updated to the prefilled values
    /// after a successful edit-mode fetch so `isDirty` compares against
    /// the post's saved pose, not the create-mode defaults.
    private var baselineIdentity: PulseComposeIdentity = .personal
    private var baselineVisibility: PulseComposeVisibility = .neighbors
    /// Editing a post saved without a title: the title stays optional instead of blocking the save.
    private var titleOptional = false
    private var baselineLostFoundKind: PulseLostFoundKind = .lost
    private var baselineLostFoundContactPref: PulseLostFoundContactPref = .dm
    private var baselineAnnounceAudience: PulseAnnounceAudience = .neighbors
    private var baselineAskCategory: PulseAskCategory? = .handyman
    private var baselineRecommendRating: Int = 5
    private var baselineDealExpiresAt: Date?
    private var baselineSafetyAlertKind: PulseSafetyAlertKind?

    private let createCommandId = UUID().uuidString
    private let api: APIClient
    let multipartUploader: MultipartUploader
    private let locationProvider: any LocationProviding

    /// Fresh device fix captured at submit time so the backend's 5-minute
    /// GPS-freshness gate passes even when drafting takes a while.
    private var freshGPSFix: UserCoordinate?

    /// Step 1 target — set when entering via the three-step flow. The short Post opens without one and gets it as the
    /// place is found or picked (`retarget`).
    public private(set) var postingTarget: PulsePostingTarget?

    /// Step 2 purpose — nil for connections-only posts.
    public private(set) var composePurpose: PulseComposePurpose?

    /// "Pulse, made simple", step 2 (`PulseComposeViewModel+Short`): the new Pulse's + opened the composer on the words.
    /// True for the draft's life, the whole form included.
    let opensOnWords: Bool
    /// The words, a photo, who sees it, its kind and the place; "More options" ends it for good.
    var isShort: Bool
    /// The kind picked for people nearby, kept while the post goes to connections, which has none.
    var nearbyPurpose: PulseComposePurpose = .localUpdate
    /// A kind with fields of its own opened the whole form, not "More options": another kind puts it away again.
    @ObservationIgnored var openedByKind = false
    /// Post was pressed with no place yet: "Where is this?" stands over the words.
    var asksWhere = false
    /// How often it was asked: each time the form shows its top, and VoiceOver says the question.
    private(set) var timesAskedWhere = 0
    /// Why the device's place couldn't be used, under "Where is this?".
    var placeError: String?
    /// What is typed stays on this phone until the post goes out (`PulseUnsentPost`): a new post opened on its words.
    @ObservationIgnored var keepsUnsent = false
    /// The device's place and the person's homes, for who sees a short Post.
    let places: PulsePostTargetPickerViewModel
    /// The place was looked for as the composer opened: a screen rebuilt by a fold or a turn doesn't look again.
    @ObservationIgnored var lookedForPlace = false

    /// C2 — when non-nil the create submit goes to
    /// `POST /api/businesses/:businessId/posts` instead of `POST /api/posts`,
    /// so the row lands with `business_author_id` set. Set by the Business
    /// owner dashboard's "Post as this business" FAB; the backend gates it
    /// on `profile.edit` (owner / admin / editor).
    public let businessAuthorId: String?

    /// Set when composing from a gig detail's "Share to feed": prefills
    /// title + body and rides `refTaskId` on `POST /api/posts`.
    public let taskShare: PulseTaskShare?

    /// "Repost with your words" (PULSEREPOST contract §8): the post shown
    /// under the text box, sent as `quotedPostId` with the new post. Never
    /// sent on an edit.
    public let quote: PulseComposeQuote?

    init(
        intent: PulseComposeIntent = .ask,
        identity: PulseComposeIdentity = .personal,
        postingTarget: PulsePostingTarget? = nil,
        composePurpose: PulseComposePurpose? = nil,
        postId: String? = nil,
        businessAuthorId: String? = nil,
        taskShare: PulseTaskShare? = nil,
        prefillTitle: String? = nil,
        prefillBody: String? = nil,
        prefillDraft: PulseComposeDraft? = nil,
        quote: PulseComposeQuote? = nil,
        opensOnWords: Bool = false,
        api: APIClient = .shared,
        multipartUploader: MultipartUploader = .shared,
        locationProvider: any LocationProviding = DeviceLocationProvider.shared
    ) {
        self.taskShare = taskShare
        self.quote = postId == nil ? quote : nil
        // "Repost with your words" opens with the keyboard in the text box, ready for the words.
        if postId == nil, quote != nil || opensOnWords { keyboardField = .body }
        self.opensOnWords = opensOnWords
        isShort = opensOnWords
        places = PulsePostTargetPickerViewModel(api: api, locationProvider: locationProvider)
        self.businessAuthorId = businessAuthorId
        self.locationProvider = locationProvider
        // A Connections post is stored as "general" (effectivePostType), so a new one starts on the
        // general form, not the Ask form, whose category would go nowhere.
        activeIntent = composePurpose?.legacyIntent
            ?? (postId == nil && postingTarget?.isNetworkTarget == true ? .announce : intent)
        self.postingTarget = postingTarget
        self.composePurpose = composePurpose
        if let postingTarget {
            self.identity = PulseComposeIdentity(rawValue: postingTarget.postAs) ?? identity
            visibility = postingTarget.isNetworkTarget ? .connections : .neighbors
        } else {
            self.identity = identity
        }
        editingPostId = postId
        prefillState = postId == nil ? .ready : .loading
        self.api = api
        self.multipartUploader = multipartUploader
        for field in PulseComposeField.allCases {
            fields[field] = FormFieldState(id: field.rawValue, originalValue: "")
        }
        // Task share — seed title + body as *current* values (not
        // originals) so the form reads dirty and the CTA is live at once,
        // matching RN's prefilled composer.
        if let taskShare {
            for (field, value) in [
                (PulseComposeField.title, taskShare.title),
                (PulseComposeField.body, taskShare.body)
            ] where !value.isEmpty {
                var snapshot = fields[field] ?? FormFieldState(id: field.rawValue, originalValue: "")
                snapshot.value = value
                fields[field] = snapshot
            }
        }
        // Sports-lane starter prompts open the composer with the body
        // pre-filled — RN `FeedScreen.tsx:296` (`setComposeText`); a
        // Pantopus AI post draft brings its headline too.
        if taskShare == nil {
            for (field, value) in [
                (PulseComposeField.title, prefillTitle ?? prefillDraft?.title),
                (PulseComposeField.body, prefillBody ?? prefillDraft?.body)
            ] {
                guard let value, !value.isEmpty else { continue }
                var snapshot = fields[field] ?? FormFieldState(id: field.rawValue, originalValue: "")
                snapshot.value = value
                fields[field] = snapshot
            }
            if let prefillDraft { seedDraft(prefillDraft) }
        }
        baselineIdentity = self.identity
        baselineVisibility = visibility
        baselineDealExpiresAt = dealExpiresAt
        baselineSafetyAlertKind = safetyAlertKind
        // The short Post never showed a question's category: none goes with it unless it is picked in the whole form.
        if opensOnWords {
            askCategory = nil
            baselineAskCategory = nil
        }
    }

    /// A Pantopus AI post card's other fields, as current values like its
    /// text: the event's times and place, when a deal ends, lost or found,
    /// and the Heads Up kind. A value the form can't take keeps its default.
    private func seedDraft(_ draft: PulseComposeDraft) {
        let pickerFormat = DateFormatter()
        pickerFormat.calendar = Calendar(identifier: .iso8601)
        pickerFormat.locale = Locale(identifier: "en_US_POSIX")
        // The card's times are moments; the Event fields hold the picker's local
        // wall clock (`PulseComposeContent.formatDate`), which every composer posts
        // as wall-clock time (`PulseEventDetails`).
        pickerFormat.dateFormat = "yyyy-MM-dd HH:mm"
        let venue = draft.eventVenue?.trimmingCharacters(in: .whitespacesAndNewlines)
        for (field, value) in [
            (PulseComposeField.eventDate, PulseComposeDraft.date(from: draft.eventDate).map(pickerFormat.string(from:))),
            (PulseComposeField.eventEndDate, PulseComposeDraft.date(from: draft.eventEndDate).map(pickerFormat.string(from:))),
            (PulseComposeField.eventLocation, venue?.isEmpty == false ? venue : nil)
        ] {
            guard let value else { continue }
            var snapshot = fields[field] ?? FormFieldState(id: field.rawValue, originalValue: "")
            snapshot.value = value
            fields[field] = snapshot
        }
        if let expires = PulseComposeDraft.lastMoment(from: draft.dealExpiresAt) { dealExpiresAt = expires }
        if let kind = draft.lostFoundType.flatMap(PulseLostFoundKind.init(rawValue:)) { lostFoundKind = kind }
        if let kind = draft.safetyAlertKind.flatMap(PulseSafetyAlertKind.init(rawValue:)) { safetyAlertKind = kind }
    }

    /// True when the draft screen was reached via target/purpose pickers.
    public var isFlowMode: Bool {
        postingTarget != nil || opensOnWords
    }

    /// Where a post that opened on its words goes, and its kind. What is written, picked and attached stays.
    func retarget(_ target: PulsePostingTarget?, purpose: PulseComposePurpose?) {
        if target != postingTarget {
            identity = target.flatMap { PulseComposeIdentity(rawValue: $0.postAs) } ?? .personal
            visibility = target?.isNetworkTarget == true ? .connections : .neighbors
            baselineIdentity = identity
            baselineVisibility = visibility
            // What was said about the last place ("You're posting as a visitor") isn't about this one.
            precheckDone = false
            isVisitorPost = false
        }
        postingTarget = target
        composePurpose = purpose
        activeIntent = purpose?.legacyIntent ?? .announce
        scheduleEarlierAnswers()
    }

    /// True iff this view-model is wired to edit an existing post.
    public var isEditing: Bool {
        editingPostId != nil
    }

    /// The server said the quoted post is gone (`404 QUOTED_POST_UNAVAILABLE`): its card under the text box says so.
    public private(set) var quotedPostIsGone = false

    /// "Repost with your words" going out as a plain post (no Nearby kind picked): the text box is "Your words".
    var isPlainQuote: Bool {
        quote != nil && composePurpose == nil
    }

    /// Top-bar title — "Edit post" in edit mode, "Post as business" when
    /// composing from the Business owner dashboard, "Repost with your words"
    /// for a quote, "New post" otherwise.
    public var displayTitle: String {
        if isEditing { return "Edit post" }
        if quote != nil { return "Repost with your words" }
        return businessAuthorId == nil ? "New post" : "Post as business"
    }

    /// Right-action label — "Save" in edit mode, intent-driven otherwise.
    public var ctaLabel: String {
        isEditing ? "Save" : activeIntent.ctaLabel
    }

    /// True iff the intent picker is locked (edit mode cannot change
    /// `post_type` without re-baselining the per-intent form).
    public var isIntentLocked: Bool {
        isEditing
    }

    // MARK: - Field updates

    public func update(_ field: PulseComposeField, to value: String) {
        guard var snapshot = fields[field] else { return }
        let changed = snapshot.value != value
        snapshot.value = value
        snapshot.touched = true
        snapshot.error = validator(for: field).validate(value)
        fields[field] = snapshot
        // The person's own edit keeps the suggestion's words but ends its Undo.
        if changed, !isApplyingSuggestion { assistUndo = nil }
        // RN re-arms the precheck whenever the body text changes
        // (`PostComposerModal.tsx:789`).
        if field == .body, changed { precheckDone = false }
        if field == .title || field == .body, changed { scheduleEarlierAnswers() }
    }

    /// Switch active intent without losing draft text — only refreshes
    /// dirty + valid flags for the new variant's required fields. No-op
    /// in edit mode where `post_type` is fixed.
    public func selectIntent(_ intent: PulseComposeIntent) {
        guard !isIntentLocked, intent != activeIntent else { return }
        activeIntent = intent
        scheduleEarlierAnswers()
    }

    /// Replace the current photo set. Callers must respect
    /// `pulseComposeMaxPhotos`.
    public func setPhotos(_ photos: [PulseComposePhoto]) {
        self.photos = Array(photos.prefix(pulseComposeMaxPhotos))
    }

    /// Append a single photo; drops it silently when at capacity.
    public func append(photo: PulseComposePhoto) {
        guard photos.count < pulseComposeMaxPhotos else { return }
        photos.append(photo)
    }

    public func remove(photo id: UUID) {
        photos.removeAll { $0.id == id }
    }

    /// A photo the in-app camera just took. Re-encoding dropped its
    /// metadata, so it has no place of its own; `stampCameraPhoto` gives
    /// it the device fix, which is where it was taken.
    @discardableResult
    public func appendCameraPhoto(data: Data, filename: String) -> UUID {
        let photo = PulseComposePhoto(data: data, mimeType: "image/jpeg", filename: filename)
        append(photo: photo)
        return photo.id
    }

    /// Stamp a camera photo with the device fix — only when one can be had
    /// without a permission prompt, so taking a photo never asks for location.
    public func stampCameraPhoto(_ id: UUID) async {
        let takenAt = Date()
        // In the background, so it can wait for a fresh fix longer than the submit-time refresh does.
        guard locationProvider.canLocateWithoutAsking,
              let fix = await locationProvider.requestCurrent(timeoutSeconds: 15),
              let index = photos.firstIndex(where: { $0.id == id })
        else { return }
        let photo = photos[index]
        photos[index] = PulseComposePhoto(
            id: photo.id,
            data: photo.data,
            capturedLatitude: fix.latitude,
            capturedLongitude: fix.longitude,
            capturedAt: takenAt,
            mimeType: photo.mimeType,
            filename: photo.filename,
            liveVideo: photo.liveVideo
        )
    }

    /// Capture location of the FIRST geotagged attachment — passed to
    /// `PlacePickerSheet` as its "Photo location" anchor. Derived from
    /// `photos`, so it recomputes on every add / remove and clears when
    /// the last geotagged photo goes. PRIVACY: it never becomes the
    /// post's place by itself (`applyPlaceTag` sends just the explicitly
    /// picked venue); the capture points ride only as Place-check
    /// evidence (`draftMediaLocations`).
    public var mediaCaptureLocation: MediaCaptureLocation? {
        for photo in photos {
            if let latitude = photo.capturedLatitude, let longitude = photo.capturedLongitude {
                return MediaCaptureLocation(latitude: latitude, longitude: longitude, capturedAt: photo.capturedAt)
            }
        }
        return nil
    }

    /// Every geotagged attachment's capture point, as `mediaLocations` sends it.
    var draftMediaLocations: [PostMediaLocation] {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime]
        return photos.compactMap { photo in
            guard let latitude = photo.capturedLatitude, let longitude = photo.capturedLongitude else { return nil }
            return PostMediaLocation(
                latitude: latitude,
                longitude: longitude,
                capturedAt: photo.capturedAt.map { formatter.string(from: $0) }
            )
        }
    }

    /// The attachment taken nearest a point — what the precheck sends.
    private func nearestMediaLocation(latitude: Double, longitude: Double) -> PostMediaLocation? {
        draftMediaLocations.min { lhs, rhs in
            squaredDegrees(lhs, latitude, longitude) < squaredDegrees(rhs, latitude, longitude)
        }
    }

    private func squaredDegrees(_ media: PostMediaLocation, _ latitude: Double, _ longitude: Double) -> Double {
        let dLat = media.latitude - latitude
        let dLng = (media.longitude - longitude) * cos(latitude * .pi / 180)
        return dLat * dLat + dLng * dLng
    }

    /// What the Place check depends on: the place the post would go to,
    /// the attachments' capture points and the audience. The view re-runs
    /// `checkPlaceEligibility()` when it changes.
    public var placeEligibilityKey: String {
        let point = eligibilityPoint().map { "\($0.latitude),\($0.longitude)" } ?? "-"
        let media = draftMediaLocations.map { "\($0.latitude),\($0.longitude),\($0.capturedAt ?? "")" }
        return ([point, effectiveAudience, effectivePostType] + media).joined(separator: "|")
    }

    // MARK: - Place tag

    public func selectPlaceTag(_ tag: PostPlaceTag) {
        selectedPlaceTag = tag
        // A place answers "Where is this?" as well; Post asks again only if this person may not post there.
        asksWhere = false
    }

    public func clearPlaceTag() {
        selectedPlaceTag = nil
    }

    // MARK: - Dirty + validity

    /// True iff any user-editable field has diverged from its baseline
    /// OR any selector has moved off its baseline OR a photo was picked.
    /// In create mode the baseline is the design's defaults; in edit
    /// mode `loadForEdit` rebases the baselines to the post's saved pose.
    public var isDirty: Bool {
        if photos.isNotEmpty { return true }
        // Place tags are create-only: the edit pipeline (buildUpdateRequest)
        // has no location fields, so a tag must not enable a no-op Save.
        if !isEditing, selectedPlaceTag != nil { return true }
        if identity != baselineIdentity { return true }
        if visibility != baselineVisibility { return true }
        if composePurpose == .deal, dealExpiresAt != baselineDealExpiresAt { return true }
        if composePurpose == .headsUp, safetyAlertKind != baselineSafetyAlertKind { return true }
        for field in fieldsActiveForCurrentIntent() where fields[field]?.isDirty ?? false {
            return true
        }
        switch activeIntent {
        case .ask: if askCategory != baselineAskCategory { return true }
        case .recommend: if recommendRating != baselineRecommendRating { return true }
        case .lost:
            if lostFoundKind != baselineLostFoundKind { return true }
            if lostFoundContactPref != baselineLostFoundContactPref { return true }
        case .announce: if announceAudience != baselineAnnounceAudience { return true }
        case .event: break
        }
        return false
    }

    /// True iff every active field passes its validator.
    public var isValid: Bool {
        fieldsActiveForCurrentIntent().allSatisfy { (fields[$0]?.error) == nil } && !penNameBlocksSubmit
    }

    public var isSubmitting: Bool {
        if case .submitting = state { return true }
        return isCheckingPost
    }

    /// It went out: the composer closes once the toast has shown.
    var isSent: Bool {
        if case .success = state { return true }
        return false
    }

    private func validator(for field: PulseComposeField) -> FormValidator {
        let rule = requiredFieldValidator(for: field)
        // Web and older posts can omit these fields. Unrelated edits preserve that valid state.
        guard isEditing,
              [.recommendBusiness, .eventLocation, .lostLastSeenLocation].contains(field),
              (fields[field]?.originalValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        else { return rule }
        return FormValidator { value in
            value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : rule.validate(value)
        }
    }

    // swiftlint:disable cyclomatic_complexity

    /// Validators run once per submit; per-field error messages are
    /// also computed live on `update(_:to:)`. The 8-case switch maps
    /// 1:1 to `PulseComposeField` so the complexity is inherent — any
    /// indirection would hide the field-to-rule mapping that mirrors
    /// the iOS / Android validator parity.
    private func requiredFieldValidator(for field: PulseComposeField) -> FormValidator {
        switch field {
        case .title:
            // A post that opened on its words needs no headline, in the whole form too.
            if titleOptional || (opensOnWords && composePurpose?.hasOwnFields != true) {
                .maxLength(FieldLimits.title)
            } else {
                // The kinds call it a title or a headline.
                .all([.required(message: "Please fill this in."), .maxLength(FieldLimits.title)])
            }
        case .body:
            // A plain quote's box is "Your words": its messages say so, not "Description".
            .all([
                isPlainQuote ? .required(message: "Add your words about this post.") : .required("Description"),
                FormValidator { [isPlainQuote] value in
                    let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
                    if trimmed.count < FieldLimits.bodyMin {
                        return isPlainQuote ? "Add your words about this post." : "Add a description."
                    }
                    if trimmed.count > FieldLimits.bodyMax {
                        let name = isPlainQuote ? "Your words" : "Description"
                        return "\(name) must be \(FieldLimits.bodyMax) characters or fewer."
                    }
                    return nil
                }
            ])
        case .recommendBusiness:
            FormValidator { value in
                let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
                if trimmed.isEmpty { return "Add the business name." }
                if trimmed.count > FieldLimits.businessName {
                    return "Must be \(FieldLimits.businessName) characters or fewer."
                }
                return nil
            }
        case .eventDate:
            FormValidator { value in
                let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
                if trimmed.isEmpty { return "Event date is required." }
                // Accept either `yyyy-MM-dd` (clear-and-typed) or
                // `yyyy-MM-dd HH:mm` (DatePicker-emitted) shapes — both
                // get normalized to ISO-8601 in `isoDateTime(from:)`.
                let formatter = DateFormatter()
                formatter.calendar = Calendar(identifier: .iso8601)
                formatter.locale = Locale(identifier: "en_US_POSIX")
                formatter.timeZone = TimeZone(secondsFromGMT: 0)
                for shape in ["yyyy-MM-dd HH:mm", "yyyy-MM-dd"] {
                    formatter.dateFormat = shape
                    if formatter.date(from: trimmed) != nil { return nil }
                }
                if trimmed.contains("T"), ISO8601DateFormatter().date(from: trimmed) != nil { return nil }
                return "Use YYYY-MM-DD or pick a date."
            }
        case .eventLocation:
            .all([.required("Location"), .maxLength(FieldLimits.location)])
        case .eventCapacity:
            FormValidator { value in
                let trimmed = value.trimmingCharacters(in: .whitespaces)
                guard !trimmed.isEmpty else { return nil }
                guard let n = Int(trimmed), n > 0 else { return "Capacity must be a positive number." }
                return n > 100_000 ? "Capacity is too large." : nil
            }
        case .lostLastSeenLocation:
            .all([.required("Last seen"), .maxLength(FieldLimits.location)])
        case .lostLastSeenDate:
            .isoDateOrEmpty()
        case .eventEndDate:
            FormValidator { value in
                let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !trimmed.isEmpty else { return nil }
                let formatter = DateFormatter()
                formatter.calendar = Calendar(identifier: .iso8601)
                formatter.locale = Locale(identifier: "en_US_POSIX")
                formatter.timeZone = TimeZone(secondsFromGMT: 0)
                for shape in ["yyyy-MM-dd HH:mm", "yyyy-MM-dd"] {
                    formatter.dateFormat = shape
                    if formatter.date(from: trimmed) != nil { return nil }
                }
                if trimmed.contains("T"), ISO8601DateFormatter().date(from: trimmed) != nil { return nil }
                return "Pick a valid end time."
            }
        case .contactPhone:
            FormValidator { value in
                let trimmed = value.trimmingCharacters(in: .whitespaces)
                guard !trimmed.isEmpty else { return nil }
                let digits = trimmed.filter(\.isNumber)
                if digits.count < 7 || digits.count > 15 { return "Enter a valid phone number." }
                return nil
            }
        case .dealBusinessName:
            .maxLength(FieldLimits.businessName)
        }
    }

    // swiftlint:enable cyclomatic_complexity

    /// Which fields the active intent's form actually surfaces. Used
    /// by dirty / valid tracking + submit-time validation so untouched
    /// fields from other intents don't gate the CTA.
    func fieldsActiveForCurrentIntent() -> [PulseComposeField] {
        switch activeIntent {
        case .ask:
            [.title, .body]
        case .recommend:
            [.recommendBusiness, .body]
        case .event:
            [.title, .eventDate, .eventEndDate, .eventLocation, .eventCapacity, .body]
        case .lost:
            // Only the editable Phone choice shows a phone field. Hidden errors must not block posting.
            isEditing || lostFoundContactPref != .phone
                ? [.body, .lostLastSeenLocation, .lostLastSeenDate]
                : [.body, .lostLastSeenLocation, .lostLastSeenDate, .contactPhone]
        case .announce:
            // "Repost with your words" on a plain post is the person's words about the post under them: no headline.
            if quote != nil, composePurpose == nil {
                [.body]
            } else {
                composePurpose == .deal ? [.title, .body, .dealBusinessName] : [.title, .body]
            }
        }
    }

    /// Touch every active field and return the id of the first that
    /// fails — used by the submit path to shake-highlight invalids.
    @discardableResult
    func validateAll() -> PulseComposeField? {
        var firstInvalid: PulseComposeField?
        for field in fieldsActiveForCurrentIntent() {
            guard var snapshot = fields[field] else { continue }
            var message = validator(for: field).validate(snapshot.value)
            // Phone is conditionally required — only when the Lost & Found
            // contact preference is "phone". The base validator can't see
            // the selector (it's @Sendable), so the rule lives here.
            if field == .contactPhone, message == nil,
               activeIntent == .lost, lostFoundContactPref == .phone,
               snapshot.value.trimmingCharacters(in: .whitespaces).isEmpty {
                message = "Add a phone number for contact."
            }
            snapshot.touched = true
            snapshot.error = message
            fields[field] = snapshot
            if firstInvalid == nil, message != nil { firstInvalid = field }
        }
        return firstInvalid
    }

    // MARK: - Submit

    private func retainSavedPost(_ postId: String, visibility savedVisibility: String?) {
        // An edit's request names neither the place nor the quote the post went out with: the preview keeps them.
        if savedPost == nil { savedPost = previewFacts(for: buildRequest()) }
        editingPostId = postId
        if let savedVisibility, let value = PulseComposeVisibility(rawValue: savedVisibility) {
            visibility = value
        }
    }

    /// The new post, with what the Stamp, Play and Illuminate bar placed on its first photo when there is any (`studio`,
    /// beside today's body). Refused (the switch may have gone off while the composer was open, 403
    /// `PULSE_REINVENTED_OFF`): the switch is read again and the post goes once more as today's, without them; every
    /// photo and the words go as they are.
    private func createPost(_ request: PostCreateRequest) async throws -> PostCreateResponse {
        if let layers = postLayersNow, let studio = layers.fields() {
            do {
                return try await api.request(ReinventedPostLayersBody(base: request, studio: studio).endpoint)
            } catch APIError.forbidden {
                await PulseReinventedFlags.shared.recheck()
                // Anything else that refuses the post refuses it again below, with its own words.
                if !PulseReinventedFlags.shared.isOn {
                    layers.drop()
                    postLayersLeftOff = true
                }
            }
        }
        return try await api.request(PostsEndpoints.createPost(body: request))
    }

    /// Send the create or update body. Returns true on success.
    @discardableResult
    public func submit() async -> Bool {
        // A second tap in the moment before the composer closes sends nothing again.
        if isSubmitting || isSent { return false }
        refusal = .server
        let sent = await send()
        if sent { making?.sent(from: .form) } else if let refusal { making?.refused(refusal, in: .form) }
        return sent
    }

    private func send() async -> Bool { // swiftlint:disable:this cyclomatic_complexity
        // Earlier answers still on their way would only arrive behind the post.
        earlierAnswersTask?.cancel()
        earlierAnswersQuery = ""
        if let invalidField = validateAll() {
            refusal = invalidField.refusal
            shakeTrigger &+= 1
            toast = ToastMessage(text: "Fix the highlighted field.", kind: .error)
            Analytics.track(.formPulseComposeValidationError(
                intent: activeIntent.rawValue,
                field: invalidField.rawValue
            ))
            return false
        }
        if needsPlace {
            refusal = .place
            placeError = nil
            asksWhere = true
            timesAskedWhere += 1
            return false
        }
        if !NetworkMonitor.shared.isOnline {
            toast = ToastMessage(
                text: "You're offline. Try again when you're back online.",
                kind: .error
            )
            Analytics.track(.formPulseComposeSubmit(intent: activeIntent.rawValue, result: .error))
            return false
        }
        // A live posting restriction refuses the draft; AI-suggested words wait for "Post this?"; the check before
        // posting may hold it for Edit or Post anyway.
        guard !isBlockedByPrecheck() else { return false }
        guard !needsAIConfirmation() else {
            refusal = nil
            return false
        }
        guard await !needsSecondLook() else { return false }
        state = .submitting
        if editingPostId == nil {
            await refreshGPSFixIfNeeded()
        }
        do {
            let postId: String?
            var createdVisibility: String?
            var createdLatitude: Double?
            var createdLongitude: Double?
            // A Connections post isn't in the Nearby feed (nor, being yours, in Connections): the toast says where it went.
            var postedToConnections = false
            if let editingPostId {
                let request = buildUpdateRequest()
                let response: PostUpdateResponse = try await api.request(
                    PostsEndpoints.updatePost(id: editingPostId, body: request)
                )
                postId = response.postId ?? editingPostId
            } else if let businessAuthorId {
                // C2 — "Post as this business": same body, business route.
                let request = buildRequest()
                let response: PostCreateResponse = try await api.request(
                    BusinessPostsEndpoints.createPost(businessId: businessAuthorId, body: request)
                )
                postId = response.postId
                createdVisibility = request.visibility
                createdLatitude = request.latitude ?? request.gpsLatitude
                createdLongitude = request.longitude ?? request.gpsLongitude
                postedToConnections = request.visibility == "connections"
            } else {
                var request = buildRequest()
                request.clientRequestId = createCommandId
                let response: PostCreateResponse = try await createPost(request)
                postId = response.postId
                createdVisibility = request.visibility
                createdLatitude = request.latitude ?? request.gpsLatitude
                createdLongitude = request.longitude ?? request.gpsLongitude
                postedToConnections = request.visibility == "connections"
            }
            guard let postId, !postId.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
                let message = "Post could not be confirmed. Try again."
                state = .error(message)
                toast = ToastMessage(text: message, kind: .error)
                return false
            }
            if !photos.isEmpty {
                var files: [MultipartFile] = []
                let slots = photos.enumerated().map { index, photo in
                    var slot = ["fileIndex": files.count]
                    files.append(photo.asMultipartFile(index: index))
                    if let clip = photo.liveVideo {
                        slot["liveVideoIndex"] = files.count
                        files.append(MultipartFile(fieldName: "files", filename: "live-\(index).mp4", mimeType: "video/mp4", data: clip))
                    }
                    return slot
                }
                let metadata = try String(bytes: JSONEncoder().encode(slots), encoding: .utf8)
                do {
                    _ = try await multipartUploader.uploadPostMedia(postId: postId, files: files, media: metadata)
                } catch {
                    let wasEditing = isEditing
                    // Creation succeeded: keep the draft and retry as an edit of the confirmed post.
                    // A new create would reject edits to the already-saved draft.
                    retainSavedPost(postId, visibility: createdVisibility)
                    if createdVisibility != nil {
                        createdAwaitingMedia = PulsePostCreated(
                            postId: postId,
                            toConnections: postedToConnections,
                            latitude: createdLatitude,
                            longitude: createdLongitude,
                            fromPulse: fromPulse
                        )
                        making?.sent(from: .form)
                    }
                    toast = ToastMessage(
                        text: wasEditing
                            ? "Saved. Attachments could not be confirmed. Try again."
                            : "Post saved. Attachments could not be confirmed. Try again.",
                        kind: .error
                    )
                    state = .error(toast?.text ?? "Attachments could not be confirmed. Try again.")
                    PulsePostsRefresh.notifyPostsDidChange(postId: postId)
                    Analytics.track(.formPulseComposeSubmit(intent: activeIntent.rawValue, result: .error))
                    return false
                }
            }
            postLayers?.drop()
            state = .success(postId: postId)
            toast = ToastMessage(
                text: isEditing ? "Saved" : (postedToConnections ? "Posted to your connections" : "Posted"),
                kind: .success
            )
            if postLayersLeftOff {
                toast = ToastMessage(
                    text: "Posted. The stamp, poll and dots were left off: the new Pulse isn't on for you right now.",
                    kind: .success
                )
            }
            // Pulse says it once it is in front: one line, not two.
            if fromPulse, !postLayersLeftOff { toast = nil }
            shouldDismiss = true
            // A post whose attachments needed a second try is new all the same: told as an edit, one for connections
            // stayed off the list on screen, as if it hadn't posted.
            let created = createdVisibility != nil
                ? PulsePostCreated(
                    postId: postId,
                    toConnections: postedToConnections,
                    latitude: createdLatitude,
                    longitude: createdLongitude,
                    fromPulse: fromPulse
                ) : createdAwaitingMedia
            if let created {
                // A new post: the new Pulse opens the list it is in and says where it went.
                PulsePostsRefresh.notifyPostCreated(created)
            } else {
                PulsePostsRefresh.notifyPostsDidChange(postId: postId)
            }
            Analytics.track(.formPulseComposeSubmit(intent: activeIntent.rawValue, result: .success))
            return true
        } catch {
            // No made-up name yet: the name screen opens and the post goes out once a name is taken.
            if opensPenNameSetup(for: error) {
                refusal = nil
                state = .idle
                return false
            }
            let message = quoteRefusal(error) ?? PenNameRefusal.from(error)?.message ?? (error as? APIError)?.errorDescription ?? (
                isEditing ? "Couldn't save. Try again." : "Couldn't post. Try again."
            )
            state = .error(message)
            toast = ToastMessage(text: message, kind: .error)
            Analytics.track(.formPulseComposeSubmit(intent: activeIntent.rawValue, result: .error))
            return false
        }
    }

    // MARK: - Edit-mode prefill

    /// Fetch the post being edited and seed every field + selector from
    /// the wire payload. Idempotent — safe to call again from the retry
    /// CTA when the first attempt failed.
    public func loadForEdit() async {
        guard let editingPostId else { return }
        prefillState = .loading
        do {
            let response: PostDetailResponse = try await api.request(
                PostsEndpoints.detail(id: editingPostId)
            )
            apply(prefill: response.post)
            prefillState = .ready
        } catch {
            let message = (error as? APIError)?.errorDescription
                ?? "Couldn't load this post. Try again."
            prefillState = .error(message)
        }
    }

    /// Reads the name and photo other people see on the person's posts (their Local Profile), for the preview. The
    /// account's own name stays private, so the preview says "You" until this answers. A saved post carries its own.
    func loadPublicProfile() async {
        guard publicProfile == nil, !isEditing else { return }
        let own: OwnLocalProfileResponse? = try? await api.request(LocalProfileEndpoints.me)
        if let own { publicProfile = own.profile }
    }

    /// Seed every field + selector from the saved post. Re-baselines so
    /// the form starts in a non-dirty pose.
    private func apply(prefill post: PostDetailDTO) {
        savedPost = PulseComposePostFacts(saved: post)
        if let penNameId = post.penNameId, let author = post.author ?? post.creator {
            editedPenName = PenNameDTO(id: penNameId, name: author.displayName, avatarURL: author.profilePictureURL)
        }
        composePurpose = PulseComposePurpose.allCases.first { $0.postType == post.postType }
        let intent = composePurpose?.legacyIntent ?? PulseComposeIntent.from(feedIntent: PulseIntent.from(postType: post.postType))
        if composePurpose == .headsUp {
            safetyAlertKind = post.safetyAlertKind.flatMap(PulseSafetyAlertKind.init(rawValue:))
            baselineSafetyAlertKind = safetyAlertKind
        }
        if post.postType == "deal" {
            seedField(.dealBusinessName, value: post.dealBusinessName ?? "")
            dealExpiresAt = Self.dealPickerFormatter().date(from: String(formatEventDateForPicker(post.dealExpiresAt).prefix(10)))
            baselineDealExpiresAt = dealExpiresAt
        }
        activeIntent = intent
        // Web's default "general" posts have no title and open on the Announcement form.
        titleOptional = (post.title ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty

        // Visibility — fall back to neighbors when the wire value is one
        // of the wider backend enum values we don't expose in the form.
        if let raw = post.visibility, let mapped = PulseComposeVisibility(rawValue: raw) {
            visibility = mapped
        }
        baselineVisibility = visibility

        // Identity is fixed at create time (see updatePostSchema's
        // missing `postAs`). The current creator is the signed-in user,
        // so we keep the form's `identity` selection as-is.
        baselineIdentity = identity

        // Per-intent fields.
        switch intent {
        case .ask:
            seedField(.title, value: post.title ?? "")
            seedField(.body, value: post.content)
            // The post's own category, or none: an Ask posted without one doesn't show the create default.
            askCategory = post.serviceCategory.flatMap(PulseAskCategory.init(rawValue:))
            baselineAskCategory = askCategory
        case .recommend:
            let (stars, body) = unwrapRecommendBody(post.content)
            recommendRating = stars ?? 0
            seedField(.body, value: body)
            seedField(.recommendBusiness, value: post.dealBusinessName ?? "")
            baselineRecommendRating = recommendRating
        case .event:
            seedField(.title, value: post.title ?? "")
            seedField(.body, value: post.content)
            seedField(.eventDate, value: formatEventDateForPicker(post.eventDate))
            seedField(.eventEndDate, value: formatEventDateForPicker(post.eventEndDate))
            seedField(.eventLocation, value: post.eventVenue ?? "")
        case .lost:
            let (lastSeen, body) = unwrapLostBody(post.content)
            let (location, lastSeenDate) = splitLastSeenLine(lastSeen ?? "")
            seedField(.body, value: body)
            seedField(.lostLastSeenLocation, value: location)
            seedField(.lostLastSeenDate, value: lastSeenDate)
            if let raw = post.lostFoundType, let mapped = PulseLostFoundKind(rawValue: raw) {
                lostFoundKind = mapped
            }
            baselineLostFoundKind = lostFoundKind
            // The saved contact ("dm", "comment", "phone" or "phone|<digits>"), shown read-only: the edit
            // can't store a phone number. A post saved without one reads as Direct message, as on the web.
            let savedContact = (post.lostFoundContactPref ?? "").split(separator: "|", maxSplits: 1).map(String.init)
            lostFoundContactPref = savedContact.first.flatMap(PulseLostFoundContactPref.init(rawValue:)) ?? .dm
            baselineLostFoundContactPref = lostFoundContactPref
            seedField(.contactPhone, value: lostFoundContactPref == .phone ? savedContact.dropFirst().first ?? "" : "")
        case .announce:
            seedField(.title, value: post.title ?? "")
            seedField(.body, value: post.content)
            if let raw = post.visibility, let mapped = PulseAnnounceAudience(rawValue: raw) {
                announceAudience = mapped
            }
            baselineAnnounceAudience = announceAudience
        }
    }

    private func seedField(_ field: PulseComposeField, value: String) {
        fields[field] = FormFieldState(id: field.rawValue, originalValue: value)
    }

    /// Reverse of `composeRecommendBody`: splits "★★★☆☆ · <place>\n\n<body>" back
    /// into a star count + body (the place comes back from `dealBusinessName`). Falls back to (nil, raw) when the row
    /// is missing — preserves the saved text verbatim.
    private func unwrapRecommendBody(_ raw: String) -> (Int?, String) {
        let firstLine = raw.split(separator: "\n", maxSplits: 1, omittingEmptySubsequences: false).first.map(String.init) ?? raw
        let filled = firstLine.filter { $0 == "★" }.count
        let empty = firstLine.filter { $0 == "☆" }.count
        if filled + empty == 5, !firstLine.isEmpty {
            let remainder = raw.dropFirst(firstLine.count)
            let body = remainder.drop { $0 == "\n" }
            return (filled, String(body))
        }
        return (nil, raw)
    }

    /// Reverse of `prefixLastSeen`: splits "Last seen: <loc>\n\n<body>"
    /// back into (location, body). Falls back to (nil, raw) when the
    /// prefix is missing.
    private func unwrapLostBody(_ raw: String) -> (String?, String) {
        let prefix = "Last seen: "
        guard raw.hasPrefix(prefix) else { return (nil, raw) }
        let afterPrefix = raw.dropFirst(prefix.count)
        guard let newlineRange = afterPrefix.range(of: "\n") else {
            return (String(afterPrefix), "")
        }
        let location = String(afterPrefix[..<newlineRange.lowerBound])
        let bodyStart = afterPrefix[newlineRange.upperBound...].drop { $0 == "\n" }
        return (location, String(bodyStart))
    }

    /// Splits the Last seen line `prefixLastSeen` wrote, "<loc> · <date>", into the
    /// location and the picker's `yyyy-MM-dd`. A last part that isn't a date in this
    /// phone's locale (an older post, or another locale's) stays in the location.
    private func splitLastSeenLine(_ line: String) -> (location: String, date: String) {
        let separator = line.range(of: Self.lastSeenSeparator, options: .backwards)
        let lastPart = separator.map { String(line[$0.upperBound...]) } ?? line
        guard let day = Self.lastSeenDayFormatter().date(from: lastPart) else { return (line, "") }
        return (separator.map { String(line[..<$0.lowerBound]) } ?? "", Self.pickerDayFormatter().string(from: day))
    }

    /// Convert an ISO-8601 wire date into the `yyyy-MM-dd HH:mm` shape
    /// the Event date picker emits. Returns "" when the wire value is
    /// missing or unparsable so the picker shows "Tap to pick".
    private func formatEventDateForPicker(_ raw: String?) -> String {
        guard let raw, !raw.isEmpty else { return "" }
        let iso = ISO8601DateFormatter()
        iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let parsed = iso.date(from: raw) ?? ISO8601DateFormatter().date(from: raw)
        guard let parsed else { return raw }
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .iso8601)
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(secondsFromGMT: 0)
        formatter.dateFormat = "yyyy-MM-dd HH:mm"
        return formatter.string(from: parsed)
    }

    /// Called by the view once the dismissal has been honored.
    public func acknowledgeDismiss() {
        shouldDismiss = false
    }

    // MARK: - Request assembly

    /// Build the `POST /api/posts` body from the active intent's
    /// field values + selectors. Skips empty optional fields so the
    /// backend's Joi schema doesn't trip over `null` / `""`.
    func buildRequest() -> PostCreateRequest {
        let bodyValue = trimmedValue(.body)
        let titleValue = trimmedValue(.title)
        let postType = effectivePostType
        let purposeTag = effectivePurpose
        let vis = effectiveVisibility
        let audience = effectiveAudience
        let postAs = postingTarget?.postAs ?? identity.postAs

        let base: PostCreateRequest
        switch activeIntent {
        case .ask:
            base = PostCreateRequest(
                content: bodyValue,
                title: titleValue.isEmpty ? nil : titleValue,
                postType: postType,
                visibility: vis,
                postAs: postAs,
                serviceCategory: askCategory?.rawValue,
                audience: audience,
                purpose: purposeTag
            )
        case .recommend:
            let business = trimmedValue(.recommendBusiness)
            base = PostCreateRequest(
                content: composeRecommendBody(stars: recommendRating, business: business, body: bodyValue),
                postType: postType,
                visibility: vis,
                postAs: postAs,
                businessName: business.isEmpty ? nil : business,
                audience: audience,
                purpose: purposeTag
            )
        case .event:
            let venue = trimmedValue(.eventLocation)
            let dateRaw = trimmedValue(.eventDate)
            let endRaw = trimmedValue(.eventEndDate)
            base = PostCreateRequest(
                content: bodyValue,
                title: titleValue.isEmpty ? nil : titleValue,
                postType: postType,
                visibility: vis,
                postAs: postAs,
                eventDate: dateRaw.isEmpty ? nil : isoDateTime(from: dateRaw),
                eventEndDate: endRaw.isEmpty ? nil : isoDateTime(from: endRaw),
                eventVenue: venue.isEmpty ? nil : venue,
                audience: audience,
                purpose: purposeTag
            )
        case .lost:
            let lastSeen = trimmedValue(.lostLastSeenLocation)
            let phone = trimmedValue(.contactPhone)
            base = PostCreateRequest(
                content: prefixLastSeen(body: bodyValue, location: lastSeen, date: trimmedValue(.lostLastSeenDate)),
                postType: postType,
                visibility: vis,
                postAs: postAs,
                lostFoundType: lostFoundKind.rawValue,
                contactPref: lostFoundContactPref.rawValue,
                contactPhone: lostFoundContactPref == .phone && !phone.isEmpty ? phone : nil,
                audience: audience,
                purpose: purposeTag
            )
        case .announce:
            let dealBusiness = trimmedValue(.dealBusinessName)
            let isDeal = postType == "deal"
            base = PostCreateRequest(
                content: bodyValue,
                title: titleValue.isEmpty ? nil : titleValue,
                postType: postType,
                visibility: vis,
                postAs: postAs,
                safetyAlertKind: postType == "alert" ? safetyAlertKind?.rawValue : nil,
                dealExpiresAt: isDeal ? dealExpiresAt.map(dealExpiryTimestamp(from:)) : nil,
                businessName: isDeal && !dealBusiness.isEmpty ? dealBusiness : nil,
                audience: audience,
                purpose: purposeTag
            )
        }
        // "Share to feed" — carry the referenced task through so the post
        // lands with `ref_task_id` and renders a "View task" ref card.
        var request = mergeTargetContext(into: base)
        request.refTaskId = taskShare?.taskId
        // "Repost with your words": the quoted post rides along; an edit never sends it.
        request.quotedPostId = isEditing ? nil : quote?.id
        // LAST step — an explicitly tagged place overrides the flow
        // target's location so the picked venue wins.
        applyPlaceTag(to: &request)
        // A Place post carries where its attachments were taken: evidence
        // that the author was there, like the GPS fix.
        if businessAuthorId == nil, audience == "nearby", !draftMediaLocations.isEmpty {
            request.mediaLocations = draftMediaLocations
        }
        // Under the made-up name: people nearby, words only, no home or place of its own (it floats over an area).
        applyPenName(to: &request)
        return request
    }

    /// A quote the server refused: `404 QUOTED_POST_UNAVAILABLE` carries no
    /// readable body through the client (`APIError.notFound`), so its words
    /// are the contract's; `400 QUOTED_POST_NOT_ALLOWED` shows the server's
    /// own `error` text through `errorDescription` (contract §8).
    private func quoteRefusal(_ error: any Error) -> String? {
        guard quote != nil, !isEditing, case .notFound = error as? APIError else { return nil }
        quotedPostIsGone = true
        return "This post isn't available anymore."
    }

    /// Stamp the picked venue onto the outgoing request. GPS attestation
    /// fields (`gpsTimestamp` / `gpsLatitude` / `gpsLongitude`) are left
    /// untouched — they attest the device fix, not the tagged venue.
    private func applyPlaceTag(to request: inout PostCreateRequest) {
        guard let tag = selectedPlaceTag else { return }
        request.latitude = tag.latitude
        request.longitude = tag.longitude
        request.locationName = tag.name
        request.locationAddress = tag.address
        request.geocodeProvider = "mapbox"
        request.geocodeAccuracy = tag.kind
        request.geocodePlaceId = tag.placeId
    }

    /// A Deal's last calendar day, like the web date input; the archive job gives that day its grace period.
    private func dealExpiryTimestamp(from date: Date) -> String {
        Self.dealPickerFormatter().string(from: date) + "T00:00:00Z"
    }

    private static func dealPickerFormatter() -> DateFormatter {
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .iso8601)
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = .current
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter
    }

    var effectivePostType: String {
        if let composePurpose { return composePurpose.postType }
        if postingTarget?.isNetworkTarget == true { return "general" }
        return activeIntent.postType
    }

    private var effectivePurpose: String? {
        if let composePurpose { return composePurpose.apiPurpose }
        if postingTarget?.isNetworkTarget == true { return nil }
        return activeIntent.purpose
    }

    /// Who the author lets see the post. An announcement written without a place chosen first shows two choices, its own
    /// "Audience" and "Who can see this": "Connections" in the second one wins, being the narrower.
    private var effectiveVisibility: String {
        if postingTarget?.isNetworkTarget == true { return PulseComposeVisibility.connections.rawValue }
        if !isFlowMode, activeIntent == .announce, visibility != .connections { return announceAudience.backendVisibility }
        return visibility.rawValue
    }

    var effectiveAudience: String {
        if postingTarget?.isNetworkTarget == true { return "connections" }
        if penNameChosen != nil { return "nearby" }
        // "Connections" (and an announcement's "Followers") reaches the network, not the people nearby, with or without a
        // place chosen first.
        return ["connections", "followers"].contains(effectiveVisibility) ? "connections" : "nearby"
    }

    private func mergeTargetContext(into base: PostCreateRequest) -> PostCreateRequest {
        guard let target = postingTarget else { return base }
        let gps = gpsFields(for: target)
        return PostCreateRequest(
            content: base.content,
            title: base.title,
            postType: base.postType,
            visibility: base.visibility,
            postAs: base.postAs,
            mediaUrls: base.mediaUrls,
            latitude: target.latitude,
            longitude: target.longitude,
            locationName: target.isPlaceTarget ? target.displayLabel : nil,
            locationAddress: base.locationAddress,
            geocodeProvider: base.geocodeProvider,
            geocodeAccuracy: base.geocodeAccuracy,
            geocodePlaceId: base.geocodePlaceId,
            homeId: target.homeId,
            businessId: target.businessId,
            tags: base.tags,
            gpsTimestamp: gps.timestamp,
            gpsLatitude: gps.latitude,
            gpsLongitude: gps.longitude,
            crossPostToConnections: base.crossPostToConnections,
            showOnProfile: base.showOnProfile,
            profileVisibilityScope: base.profileVisibilityScope,
            eventDate: base.eventDate,
            eventEndDate: base.eventEndDate,
            eventVenue: base.eventVenue,
            safetyAlertKind: base.safetyAlertKind,
            behaviorDescription: base.behaviorDescription,
            dealExpiresAt: base.dealExpiresAt,
            lostFoundType: base.lostFoundType,
            contactPref: base.contactPref,
            contactPhone: base.contactPhone,
            businessName: base.businessName,
            serviceCategory: base.serviceCategory,
            audience: base.audience,
            purpose: base.purpose
        )
    }

    private struct GPSFields {
        let timestamp: String?
        let latitude: Double?
        let longitude: Double?
    }

    private func gpsFields(for target: PulsePostingTarget) -> GPSFields {
        guard case let .currentLocation(lat, lon, _) = target else {
            return GPSFields(timestamp: nil, latitude: nil, longitude: nil)
        }
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime]
        // Prefer the device fix captured at submit time; fall back to the
        // coordinates resolved when the target was picked.
        let fix = freshGPSFix
        return GPSFields(
            timestamp: formatter.string(from: Date()),
            latitude: fix?.latitude ?? lat,
            longitude: fix?.longitude ?? lon
        )
    }

    /// Re-request a device fix right before submit so the GPS payload is
    /// fresh. Best-effort with a short timeout — pick-time coordinates
    /// remain the fallback.
    private func refreshGPSFixIfNeeded() async {
        guard case .currentLocation = postingTarget else { return }
        freshGPSFix = await locationProvider.requestCurrent(timeoutSeconds: 3)
    }

    // MARK: - Place eligibility

    // MARK: - Pre-post safety precheck

    /// The details box lost the keyboard: the precheck runs (`runPrecheck()`), unless a fold or a turn took the
    /// keyboard away with the screen (closing the iPhone Duo, or half folding it upright, drops it a moment before the
    /// rebuilt screen gives it back).
    public func bodyEditingEnded() async {
        try? await Task.sleep(nanoseconds: 500_000_000)
        guard !Task.isCancelled, keyboardField != .body, !screens.isRebuilding else { return }
        await runPrecheck()
    }

    /// Run `POST /api/posts/precheck` against the current draft and
    /// project the response onto the three banners RN renders: the
    /// cooldown block, the visitor badge, and the soft nudge.
    ///
    /// Mirrors RN `usePostComposer.ts:176-190` — Place surface only,
    /// skipped while the body is empty, and run at most once per draft
    /// revision. Transport failures are swallowed: the backend itself
    /// fails open, so a precheck must never be the reason a post can't
    /// be sent.
    public func runPrecheck() async {
        guard !isEditing else { return }
        guard postingTarget?.isPlaceTarget ?? true else { return }
        let body = trimmedValue(.body)
        guard !body.isEmpty, !precheckDone else { return }
        let coords = precheckCoordinates()
        do {
            let response: PostPrecheckResponse = try await api.request(
                PostPrecheckEndpoints.precheck(
                    body: PostPrecheckRequest(
                        content: body,
                        postType: activeIntent.postType,
                        purpose: activeIntent.purpose,
                        surface: "place",
                        latitude: coords.latitude,
                        longitude: coords.longitude
                    )
                )
            )
            precheckDone = true
            if response.isVisitor == true { isVisitorPost = true }
            precheckNudge = response.primaryNudge
            precheckCooldown = (response.canPost == false)
                ? (response.cooldown?.reason.map { "You have a posting restriction: \($0)" }
                    ?? "You have a posting restriction right now.")
                : nil
        } catch {
            // Fail open — never block the composer on a precheck error.
            precheckDone = true
        }
    }

    // MARK: - Before you ask (`GET /api/posts/before-you-ask`)

    /// A new question going to a place nearby: the only draft that looks for earlier answers.
    private var isWritingQuestion: Bool {
        !isEditing && effectivePostType == "ask_local" && (postingTarget?.isPlaceTarget ?? true)
    }

    /// Looks for earlier answers once the question has 3 words, 600 ms
    /// after it stops changing; a shorter question or another kind of
    /// post clears them.
    func scheduleEarlierAnswers() {
        let query = isWritingQuestion
            ? "\(trimmedValue(.title)) \(trimmedValue(.body))".trimmingCharacters(in: .whitespacesAndNewlines)
            : ""
        guard query.split(whereSeparator: \.isWhitespace).count >= 3 else {
            earlierAnswersTask?.cancel()
            earlierAnswersQuery = ""
            earlierAnswers = []
            return
        }
        guard query != earlierAnswersQuery else { return }
        earlierAnswersQuery = query
        earlierAnswersTask?.cancel()
        earlierAnswersTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 600_000_000)
            guard !Task.isCancelled else { return }
            await self?.loadEarlierAnswers(for: query)
        }
    }

    private func loadEarlierAnswers(for query: String) async {
        let coords = precheckCoordinates()
        do {
            let response: BeforeYouAskResponse = try await api.request(
                PostPrecheckEndpoints.beforeYouAsk(query: query, latitude: coords.latitude, longitude: coords.longitude)
            )
            guard !Task.isCancelled, query == earlierAnswersQuery else { return }
            earlierAnswers = response.posts
        } catch {
            // Nothing is shown when the look fails; the question posts as usual.
        }
    }

    // MARK: - The check before posting (`POST /api/posts/precheck`, `stage: "post"`)

    /// The draft as the check reads it; "Post anyway" approves exactly this.
    private func postCheckDraft(_ request: PostCreateRequest) -> String {
        [request.postType, request.safetyAlertKind ?? "", request.title ?? "", request.content].joined(separator: "\u{1F}")
    }

    /// Runs the kindness and safety check when Post is tapped on a new
    /// post to a place nearby. True when it found something: the post
    /// waits for Edit or Post anyway. A failed or slow check posts as usual.
    private func needsSecondLook() async -> Bool {
        guard !isEditing, businessAuthorId == nil, postingTarget?.isPlaceTarget ?? true else { return false }
        let request = buildRequest()
        let draft = postCheckDraft(request)
        guard draft != postAnywayDraft else { return false }
        isCheckingPost = true
        defer { isCheckingPost = false }
        let coords = precheckCoordinates()
        do {
            let response: PostPrecheckResponse = try await api.request(
                PostPrecheckEndpoints.postCheck(body: PostPrecheckRequest(
                    content: request.content,
                    postType: request.postType,
                    purpose: request.purpose,
                    surface: "place",
                    latitude: coords.latitude,
                    longitude: coords.longitude,
                    stage: "post",
                    title: request.title,
                    safetyAlertKind: request.safetyAlertKind
                ))
            )
            guard let findings = response.findings, !findings.isEmpty else { return false }
            postCheckFindings = findings
            return true
        } catch {
            return false
        }
    }

    /// "Post anyway": posts this draft as it is.
    public func postAnyway() async {
        postAnywayDraft = postCheckDraft(buildRequest())
        postCheckFindings = nil
        await submit()
    }

    /// "Edit": back to the composer, the words kept.
    public func editAfterPostCheck() {
        postCheckFindings = nil
    }

    /// A new post with words the AI suggested asks "Post this?" once per draft, so the
    /// person checks what goes out under their name. True when it is asking.
    private func needsAIConfirmation() -> Bool {
        guard hasAISuggestion, !isEditing else { return false }
        let draft = postCheckDraft(buildRequest())
        guard draft != aiConfirmedDraft else { return false }
        aiPostConfirmation = effectiveAudience == "connections"
            ? "Pantopus AI wrote parts of this post. Check that it's right before your connections see it."
            : "Pantopus AI wrote parts of this post. Check that it's right before others see it."
        return true
    }

    /// "Post" on "Post this?": posts this draft as it is.
    public func confirmAIPost() async {
        aiConfirmedDraft = postCheckDraft(buildRequest())
        aiPostConfirmation = nil
        await submit()
    }

    /// "Keep editing" on "Post this?": back to the composer.
    public func keepEditingAIPost() {
        aiPostConfirmation = nil
    }

    /// The precheck runs on body blur (RN `PostComposerModal.tsx:801`).
    /// When it came back with a live posting restriction the draft is
    /// refused here instead of round-tripping into a server rejection.
    private func isBlockedByPrecheck() -> Bool {
        guard let cooldown = precheckCooldown else { return false }
        toast = ToastMessage(text: cooldown, kind: .error)
        Analytics.track(.formPulseComposeSubmit(intent: activeIntent.rawValue, result: .error))
        return true
    }

    /// Coordinates handed to the precheck's visitor heuristic. Prefers
    /// the posting target, then the last GPS fix.
    private func precheckCoordinates() -> (latitude: Double?, longitude: Double?) {
        if let target = postingTarget, let lat = target.latitude, let lon = target.longitude {
            return (lat, lon)
        }
        if let fix = freshGPSFix {
            return (fix.latitude, fix.longitude)
        }
        return (nil, nil)
    }

    /// Where a Place post would go: the tagged place when there is one
    /// (it wins in `buildRequest`), else a place target's own point. Nil
    /// when the draft isn't going to a place.
    func eligibilityPoint() -> (latitude: Double, longitude: Double)? {
        guard !isEditing, businessAuthorId == nil, effectiveAudience == "nearby" else { return nil }
        if postingTarget.map({ !$0.isPlaceTarget }) == true { return nil }
        if let tag = selectedPlaceTag { return (tag.latitude, tag.longitude) }
        guard let target = postingTarget, let lat = target.latitude, let lon = target.longitude else { return nil }
        return (lat, lon)
    }

    /// Check whether the signed-in user can post to the selected place —
    /// the tagged place when there is one — counting where the draft's
    /// attachments were taken, or for a Home target whether the place is
    /// near that Home. Surfaces a warning instead of letting the submit 403.
    public func checkPlaceEligibility() async {
        guard let point = eligibilityPoint() else {
            eligibilityWarning = nil
            eligibilityBasis = nil
            skyArea = nil
            return
        }
        if eligibilityChecked, screens.isRebuilding { return }
        eligibilityChecked = false
        defer { eligibilityChecked = !Task.isCancelled }
        let gps = postingTarget.map(gpsFields(for:)) ?? GPSFields(timestamp: nil, latitude: nil, longitude: nil)
        do {
            let response: PlaceEligibilityResponse = try await api.request(
                PostsEndpoints.placeEligibility(
                    latitude: point.latitude,
                    longitude: point.longitude,
                    gpsTimestamp: gps.timestamp,
                    gpsLatitude: gps.latitude,
                    gpsLongitude: gps.longitude,
                    media: nearestMediaLocation(latitude: point.latitude, longitude: point.longitude),
                    postType: effectivePostType,
                    homeId: postingTarget?.homeId
                )
            )
            guard !Task.isCancelled else { return }
            eligibilityWarning = response.eligible ? nil : response.reason
            eligibilityBasis = response.eligible ? response.basis : nil
            skyArea = response.sky == true ? response.area?.label : nil
        } catch {
            // Non-blocking — the submit path still reports real errors.
            guard !Task.isCancelled else { return }
            eligibilityWarning = nil
            eligibilityBasis = nil
            skyArea = nil
        }
    }

    /// The refused draft's way forward: share it with connections, which
    /// isn't a Place post.
    public func shareWithConnectionsInstead() {
        visibility = .connections
        eligibilityWarning = nil
        eligibilityBasis = nil
    }

    /// Build the `PATCH /api/posts/:id` body from the active intent's
    /// field values + selectors. Sends only the keys `updatePostSchema`
    /// accepts (no `postAs` / `audience` / `purpose` / `businessName`).
    /// The audience is fixed after posting, like identity, so an edit never
    /// sends visibility (`updatePostSchema` refuses "connections").
    func buildUpdateRequest() -> PostUpdateRequest {
        let bodyValue = trimmedValue(.body)
        let titleValue = trimmedValue(.title)
        switch activeIntent {
        case .ask:
            return PostUpdateRequest(
                content: bodyValue,
                title: titleValue.isEmpty ? nil : titleValue,
                // Only a category the author picked: a post without one isn't given the default.
                serviceCategory: askCategory == baselineAskCategory ? nil : askCategory?.rawValue
            )
        case .recommend:
            let business = trimmedValue(.recommendBusiness)
            return PostUpdateRequest(
                content: composeRecommendBody(stars: recommendRating, business: business, body: bodyValue),
                dealBusinessName: business.isEmpty ? nil : business
            )
        case .event:
            let venue = trimmedValue(.eventLocation)
            let dateRaw = trimmedValue(.eventDate)
            let endRaw = trimmedValue(.eventEndDate)
            return PostUpdateRequest(
                content: bodyValue,
                title: titleValue.isEmpty ? nil : titleValue,
                eventDate: dateRaw.isEmpty ? nil : isoDateTime(from: dateRaw),
                eventEndDate: endRaw.isEmpty ? nil : isoDateTime(from: endRaw),
                eventVenue: venue.isEmpty ? nil : venue,
                // A cleared End field removes the saved end.
                clearEventEndDate: endRaw.isEmpty && fields[.eventEndDate]?.isDirty == true
            )
        case .lost:
            let lastSeen = trimmedValue(.lostLastSeenLocation)
            return PostUpdateRequest(
                content: prefixLastSeen(body: bodyValue, location: lastSeen, date: trimmedValue(.lostLastSeenDate)),
                lostFoundType: lostFoundKind.rawValue
            )
        case .announce:
            return PostUpdateRequest(
                content: bodyValue,
                title: titleValue.isEmpty ? nil : titleValue,
                dealBusinessName: composePurpose == .deal ? trimmedValue(.dealBusinessName) : nil,
                dealExpiresAt: composePurpose == .deal && dealExpiresAt != baselineDealExpiresAt
                    ? dealExpiresAt.map(dealExpiryTimestamp(from:)) : nil,
                safetyAlertKind: composePurpose == .headsUp && safetyAlertKind != baselineSafetyAlertKind
                    ? safetyAlertKind?.rawValue : nil
            )
        }
    }

    func trimmedValue(_ field: PulseComposeField) -> String {
        (fields[field]?.value ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private func composeRecommendBody(stars: Int, business: String, body: String) -> String {
        // An unrated saved recommendation stays unrated until the author chooses stars.
        guard stars != 0 else { return body }
        let clamped = max(1, min(5, stars))
        var row = String(repeating: "★", count: clamped) + String(repeating: "☆", count: 5 - clamped)
        // The place is what a recommendation is about, and no card shows the separate
        // business field, so its name rides on the rating line.
        if !business.isEmpty { row += " · \(business)" }
        return body.isEmpty ? row : "\(row)\n\n\(body)"
    }

    /// "Last seen: <loc> · <date>\n\n<body>", the date in the poster's own
    /// locale. `date` is the picker's `yyyy-MM-dd`; an empty one leaves just the place.
    private func prefixLastSeen(body: String, location: String, date: String) -> String {
        let day = Self.pickerDayFormatter().date(from: date).map { Self.lastSeenDayFormatter().string(from: $0) }
        let line = [location, day ?? ""].filter { !$0.isEmpty }.joined(separator: Self.lastSeenSeparator)
        guard !line.isEmpty else { return body }
        return "Last seen: \(line)\n\n\(body)"
    }

    private static let lastSeenSeparator = " · "

    /// The Last seen date field's `yyyy-MM-dd`: a calendar day where the poster is.
    private static func pickerDayFormatter() -> DateFormatter {
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .iso8601)
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = .current
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter
    }

    /// The day as the post shows it, in the poster's own locale ("Oct 20, 2026").
    private static func lastSeenDayFormatter() -> DateFormatter {
        let formatter = DateFormatter()
        formatter.locale = .current
        formatter.timeZone = .current
        formatter.dateStyle = .medium
        formatter.timeStyle = .none
        return formatter
    }

    /// Normalize an event date string to ISO-8601 (yyyy-MM-dd'T'HH:mm:ssZ).
    /// Accepts `yyyy-MM-dd HH:mm` (DatePicker-emitted) and plain
    /// `yyyy-MM-dd` (treated as 09:00 UTC) so the picker + clear-and-type
    /// paths both round-trip cleanly.
    private func isoDateTime(from raw: String) -> String {
        if raw.contains("T") { return raw }
        let parser = DateFormatter()
        parser.calendar = Calendar(identifier: .iso8601)
        parser.locale = Locale(identifier: "en_US_POSIX")
        parser.timeZone = TimeZone(secondsFromGMT: 0)
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime]
        for shape in ["yyyy-MM-dd HH:mm", "yyyy-MM-dd"] {
            parser.dateFormat = shape
            if let parsed = parser.date(from: raw) {
                let bumped = shape == "yyyy-MM-dd" ? parsed.addingTimeInterval(9 * 3600) : parsed
                return formatter.string(from: bumped)
            }
        }
        return raw
    }
}

private extension PulseComposePhoto {
    func asMultipartFile(index: Int) -> MultipartFile {
        let inferred = Self.mimeInfo(for: data, index: index)
        return MultipartFile(
            fieldName: "files",
            filename: filename ?? inferred.filename,
            mimeType: mimeType ?? inferred.mimeType,
            data: data
        )
    }

    static func mimeInfo(for data: Data, index: Int) -> (filename: String, mimeType: String) {
        if data.count >= 3, data[0] == 0xFF, data[1] == 0xD8, data[2] == 0xFF {
            return ("photo-\(index).jpg", "image/jpeg")
        }
        if data.count >= 8,
           data[0] == 0x89, data[1] == 0x50, data[2] == 0x4E, data[3] == 0x47 {
            return ("photo-\(index).png", "image/png")
        }
        if data.count >= 12, data[4] == 0x66, data[5] == 0x74, data[6] == 0x79, data[7] == 0x70 {
            return ("photo-\(index).heic", "image/heic")
        }
        return ("photo-\(index).jpg", "image/jpeg")
    }
}

private extension Array {
    var isNotEmpty: Bool {
        !isEmpty
    }
}

private extension PulseAnnounceAudience {
    /// Map the announce-audience chip to a backend visibility value.
    var backendVisibility: String {
        switch self {
        case .neighbors: "neighborhood"
        case .followers: "followers"
        case .publicFeed: "public"
        }
    }
}

// MARK: - The Sky

public extension PulseComposeViewModel {
    /// The Sky: the venue's name while the post would pin exactly there: a venue is tagged and one of the draft's
    /// photos or videos was taken within 5 km of it (the server's rule). Nil while it floats.
    var skyPinnedAt: String? {
        guard skyArea != nil, let tag = selectedPlaceTag, SkyPlaceKind.of(placeId: tag.placeId, kind: tag.kind) == .venue
        else { return nil }
        let takenThere = draftMediaLocations.contains {
            SkyPlaceKind.meters($0.latitude, $0.longitude, tag.latitude, tag.longitude) <= SkyPlaceKind.takenThereMeters
        }
        return takenThere ? tag.name : nil
    }
}
