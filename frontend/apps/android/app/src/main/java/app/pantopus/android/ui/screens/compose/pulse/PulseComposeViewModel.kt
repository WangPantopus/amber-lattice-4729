@file:Suppress(
    "MagicNumber",
    "PackageNaming",
    "TooManyFunctions",
    "LargeClass",
    "ComplexCondition",
    "LongParameterList",
)

package app.pantopus.android.ui.screens.compose.pulse

import android.net.Uri
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.ai.readerMessage
import app.pantopus.android.data.analytics.Analytics
import app.pantopus.android.data.analytics.AnalyticsEvent
import app.pantopus.android.data.analytics.AnalyticsResult
import app.pantopus.android.data.api.models.ai.AIPostSuggestionDto
import app.pantopus.android.data.api.models.pennames.PenNameDto
import app.pantopus.android.data.api.models.posts.EarlierPostDto
import app.pantopus.android.data.api.models.posts.PostCreateRequest
import app.pantopus.android.data.api.models.posts.PostDetailDto
import app.pantopus.android.data.api.models.posts.PostMediaLocation
import app.pantopus.android.data.api.models.posts.PostPrecheckFinding
import app.pantopus.android.data.api.models.posts.PostPrecheckRequest
import app.pantopus.android.data.api.models.posts.PostUpdateRequest
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.refusesStoredCopy
import app.pantopus.android.data.businesses.BusinessPostsRepository
import app.pantopus.android.data.location.LocationProvider
import app.pantopus.android.data.location.UserCoordinate
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.data.pennames.PenNameRefusal
import app.pantopus.android.data.plans.PlanFormat
import app.pantopus.android.data.posts.PostPrecheckRepository
import app.pantopus.android.data.posts.PostsRepository
import app.pantopus.android.data.posts.PulsePostsRefreshNotifier
import app.pantopus.android.data.pulse.MADE_FROM_KEY
import app.pantopus.android.data.pulse.MADE_FROM_PULSE
import app.pantopus.android.data.pulse.MADE_ON_WORDS
import app.pantopus.android.data.upload.UploadFile
import app.pantopus.android.data.upload.UploadRepository
import app.pantopus.android.ui.screens.compose.listing.ListingPhotoProcessor
import app.pantopus.android.ui.screens.compose.placepicker.MediaCaptureLocation
import app.pantopus.android.ui.screens.compose.placepicker.PostPlaceTag
import app.pantopus.android.ui.screens.feed.pulse.PulseIntent
import app.pantopus.android.ui.screens.feed.pulse.PulsePostCopy
import app.pantopus.android.ui.screens.feed.pulse.PulseQuotedCard
import app.pantopus.android.ui.screens.feed.pulse.pulseKindName
import app.pantopus.android.ui.screens.feed.pulse.pulseQuotedPreview
import app.pantopus.android.ui.screens.feed.reinvented.PulsePress
import app.pantopus.android.ui.screens.feed.reinvented.PulseRefusal
import app.pantopus.android.ui.screens.shared.form.FormAggregate
import app.pantopus.android.ui.screens.shared.form.FormFieldState
import app.pantopus.android.ui.screens.shared.form.FormValidator
import app.pantopus.android.ui.screens.shared.form.all
import app.pantopus.android.ui.screens.shared.form.isoDateOrEmpty
import app.pantopus.android.ui.screens.shared.form.maxLength
import app.pantopus.android.ui.screens.shared.form.required
import app.pantopus.android.ui.sky.SkyPlaceKind
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.io.File
import java.net.URLConnection
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale
import java.util.UUID
import javax.inject.Inject

/**
 * Compose-form variants. Mirrors the iOS `PulseComposeIntent` 1:1 —
 * every `PulseIntent` value except `All` (a feed-row filter sentinel).
 */
enum class PulseComposeIntent(
    val key: String,
    val label: String,
    /** Backend `post_type` enum sent on `POST /api/posts`. */
    val postType: String,
    /** v1.2 `purpose` tag — mirrors postType for sortability. */
    val purpose: String,
) {
    Ask("ask", "Ask", postType = "ask_local", purpose = "ask"),
    Recommend("recommend", "Recommend", postType = "recommendation", purpose = "recommend"),
    Event("event", "Event", postType = "event", purpose = "event"),
    Lost("lost", "Lost & Found", postType = "lost_found", purpose = "lost_found"),
    Announce("announce", "Announce", postType = "local_update", purpose = "local_update"),
    ;

    /** Right-action label for the Form top-bar. */
    val ctaLabel: String get() = "Post"

    companion object {
        fun fromKey(key: String): PulseComposeIntent = entries.firstOrNull { it.key == key } ?: Ask

        /**
         * Bridge a feed-row intent into the compose subset. `All` → `Ask`.
         * The four read-only lanes added for RN chip-row parity
         * (`Alert` / `Deal` / `NeighborhoodWin` / `VisitorGuide`) have no
         * dedicated compose form yet, so they pre-fill the generic
         * Announce / Recommend composers. `Generic` (a `general` post, or
         * another type with no chip) edits on the Announce form, as on iOS.
         */
        fun fromFeedIntent(feed: PulseIntent): PulseComposeIntent =
            when (feed) {
                PulseIntent.All, PulseIntent.Ask -> Ask
                PulseIntent.Recommend, PulseIntent.VisitorGuide -> Recommend
                PulseIntent.Event -> Event
                PulseIntent.Lost -> Lost
                PulseIntent.Announce,
                PulseIntent.Alert,
                PulseIntent.Deal,
                PulseIntent.NeighborhoodWin,
                PulseIntent.Generic,
                -> Announce
            }
    }
}

/**
 * Stable identifier for every text field in the compose form. Selector
 * state (category chip / rating stars / lost-vs-found toggle / announce
 * audience) lives on the view-model directly so the field map only
 * carries values the user can type into.
 */
enum class PulseComposeField(
    val key: String,
    /** What a press on Post is counted as when this field stops it. */
    val refusal: PulseRefusal = PulseRefusal.Details,
) {
    Title("title", PulseRefusal.Title),
    Body("body", PulseRefusal.Words),
    RecommendBusiness("recommendBusiness"),
    EventDate("eventDate"),
    EventEndDate("eventEndDate"),
    EventLocation("eventLocation"),
    EventCapacity("eventCapacity"),
    LostLastSeenLocation("lostLastSeenLocation"),
    LostLastSeenDate("lostLastSeenDate"),
    ContactPhone("contactPhone"),
    DealBusinessName("dealBusinessName"),
}

/** Author identity the post will be created under. */
enum class PulseComposeIdentity(val key: String, val label: String) {
    Personal("personal", "Personal"),
    Home("home", "Home"),
    Business("business", "Business"),
    ;

    /** Maps to backend `postAs` enum. */
    val postAs: String get() = key
}

/** Visibility scope option. */
enum class PulseComposeVisibility(val key: String, val label: String) {
    Neighbors("neighborhood", "Nearby"),
    Connections("connections", "Connections"),
    PublicFeed("public", "Public"),
}

enum class PulseLostFoundKind(val key: String, val label: String) {
    Lost("lost", "Lost"),
    Found("found", "Found"),
}

/**
 * Lost & Found contact-preference chip. Mirrors mobile `CONTACT_PREF`;
 * backend stores `phone` combined with the number as `phone|<number>`.
 */
enum class PulseLostFoundContactPref(val key: String, val label: String) {
    Dm("dm", "Direct message"),
    Comment("comment", "Comments"),
    Phone("phone", "Phone"),
}

enum class PulseAnnounceAudience(val key: String, val label: String) {
    Neighbors("neighbors", "Nearby"),
    Followers("followers", "Followers"),
    PublicFeed("public", "Public"),
    ;

    /** Map the announce-audience chip to the backend visibility enum. */
    val backendVisibility: String
        get() =
            when (this) {
                Neighbors -> "neighborhood"
                Followers -> "followers"
                PublicFeed -> "public"
            }
}

enum class PulseAskCategory(val key: String, val label: String) {
    Handyman("handyman", "Handyman"),
    Cleaning("cleaning", "Cleaning"),
    Advice("advice", "Advice"),
    Other("other", "Other"),
}

/**
 * One picked photo. Carries the bytes + a stable id for ForEach.
 * [capturedLatitude]/[capturedLongitude]/[capturedAt] are where and when
 * it was taken, from its own metadata or the device fix when the in-app
 * camera took it (mirrors the iOS `PulseComposePhoto` fields). They
 * anchor the place picker and ride a Place post as `mediaLocations`.
 */
data class PulseComposePhoto(
    val id: String,
    val data: ByteArray,
    val capturedLatitude: Double? = null,
    val capturedLongitude: Double? = null,
    val mimeType: String = "image/jpeg",
    val capturedAt: java.time.Instant? = null,
    /**
     * The picked file, kept only while Android may be hiding its location: a
     * photo with zeroed GPS tags, or a video. Allowing the permission reads it
     * again, so the attachment counts without being attached again.
     */
    val locationSource: Uri? = null,
) {
    override fun equals(other: Any?): Boolean = other is PulseComposePhoto && other.id == id

    override fun hashCode(): Int = id.hashCode()
}

/** Maximum number of photos the picker accepts. */
const val PULSE_COMPOSE_MAX_PHOTOS: Int = 9

/** Render state for the compose screen. */
sealed interface PulseComposeUiState {
    data object Idle : PulseComposeUiState

    data object Submitting : PulseComposeUiState

    data class Success(val postId: String?) : PulseComposeUiState

    data class Error(val message: String) : PulseComposeUiState
}

/**
 * Edit-mode prefill state. Surfaces a shimmer in the view while the
 * post is being fetched and a retry CTA when the fetch fails.
 */
sealed interface PulseComposePrefillState {
    /** Create mode (no prefill needed) or prefill already resolved. */
    data object Ready : PulseComposePrefillState

    /** Fetch in flight — view shows shimmer. */
    data object Loading : PulseComposePrefillState

    /** Fetch failed — view shows error with retry. */
    data class Error(val message: String) : PulseComposePrefillState
}

/** Tone-tagged transient message surfaced by the form. */
data class PulseComposeToast(
    val text: String,
    val isError: Boolean,
)

/**
 * Backs `PulseComposeScreen`. Holds intent + identity + visibility,
 * per-field state, picked photos, and a submit pipeline that hits
 * `POST /api/posts` via [PostsRepository]. The wire shape mirrors
 * `createPostSchema` at `backend/routes/posts.js:196-300`.
 */
@HiltViewModel
class PulseComposeViewModel
    @Inject
    constructor(
        private val repo: PostsRepository,
        private val uploadRepo: UploadRepository,
        private val networkMonitor: NetworkMonitor,
        private val postsRefresh: PulsePostsRefreshNotifier,
        private val locationProvider: LocationProvider,
        private val savedStateHandle: SavedStateHandle,
        /** C2 — "post as this business" create route. */
        private val businessPosts: BusinessPostsRepository,
        /** Pre-post safety precheck — `POST /api/posts/precheck`. */
        private val precheckRepo: PostPrecheckRepository,
    ) : ViewModel() {
        private val _state = MutableStateFlow<PulseComposeUiState>(PulseComposeUiState.Idle)
        val state: StateFlow<PulseComposeUiState> = _state.asStateFlow()

        /** Opened from the new Pulse's +: the new post shows first in its list there, and Pulse says where it went. */
        val fromPulse: Boolean = savedStateHandle.get<String>(MADE_FROM_KEY) == MADE_FROM_PULSE

        /**
         * "Pulse, made simple", step 2 ([PulseShortPost]): with the new Pulse, its + and "Post" elsewhere open the composer
         * on the words. True for the draft's life, the whole form included.
         */
        val opensOnWords: Boolean =
            (fromPulse || savedStateHandle.get<String>(MADE_FROM_KEY) == MADE_ON_WORDS) &&
                savedStateHandle.get<String>(POST_ID_KEY) == null &&
                savedStateHandle.get<String>(QUOTED_POST_KEY).isNullOrBlank()

        private val _shortPost = MutableStateFlow(PulseShortPost(isShort = opensOnWords))

        /** Where a post that opened on its words goes, its kind, and whether the rest of the form is still put away. */
        val shortPost: StateFlow<PulseShortPost> = _shortPost.asStateFlow()

        /** The place was looked for as the composer opened: a turned phone doesn't look again. */
        var lookedForPlace = false

        private val _presses = MutableSharedFlow<PulsePress>(extraBufferCapacity = 4)

        /** What became of each press on Post, for the counting ([PulseMakeCountsViewModel]). */
        val presses: SharedFlow<PulsePress> = _presses.asSharedFlow()

        /** The post is made but its attachments weren't confirmed: once they are, it is new to the lists all the same. */
        private var createdAwaitingMedia: PulsePostsRefreshNotifier.CreatedPost? = null

        /** Post id when editing an existing post; `null` in create mode. */
        var editingPostId: String? = savedStateHandle.get<String>(POST_ID_KEY)
            private set

        private val initialIntent: PulseComposeIntent =
            PulseComposeIntent.fromKey(savedStateHandle.get<String>(INTENT_KEY) ?: PulseComposeIntent.Ask.key)

        private val _activeIntent = MutableStateFlow(initialIntent)
        val activeIntent: StateFlow<PulseComposeIntent> = _activeIntent.asStateFlow()

        /**
         * A Pantopus AI post draft's other fields (AI assistant phase 1 contract, section 8): the event's dates and
         * place, the deal's end, lost or found, and the heads-up's kind seed the form.
         */
        private val prefillDraft: PulseComposeDraftFields? =
            PulseComposeDraftFields.decode(savedStateHandle.get<String>(PREFILL_DRAFT_FIELDS_KEY))

        private val _prefillState =
            MutableStateFlow<PulseComposePrefillState>(
                if (editingPostId == null) PulseComposePrefillState.Ready else PulseComposePrefillState.Loading,
            )
        val prefillState: StateFlow<PulseComposePrefillState> = _prefillState.asStateFlow()

        private val _identity = MutableStateFlow(PulseComposeIdentity.Personal)
        val identity: StateFlow<PulseComposeIdentity> = _identity.asStateFlow()

        private val _visibility = MutableStateFlow(PulseComposeVisibility.Neighbors)
        val visibility: StateFlow<PulseComposeVisibility> = _visibility.asStateFlow()

        private val _lostFoundKind =
            MutableStateFlow(
                prefillDraft?.lostFoundType?.let { type -> PulseLostFoundKind.entries.firstOrNull { it.key == type } }
                    ?: PulseLostFoundKind.Lost,
            )
        val lostFoundKind: StateFlow<PulseLostFoundKind> = _lostFoundKind.asStateFlow()

        private val _lostFoundContactPref = MutableStateFlow(PulseLostFoundContactPref.Dm)
        val lostFoundContactPref: StateFlow<PulseLostFoundContactPref> = _lostFoundContactPref.asStateFlow()

        /** New Deals default to one week; existing network posts can omit expiry. */
        private val _dealExpiresAt =
            MutableStateFlow<LocalDateTime?>(
                prefillDraft?.dealExpiresAt?.let { PulseComposeDraftFields.localEnd(it) }
                    ?: LocalDateTime.now().plusDays(DEAL_DEFAULT_EXPIRY_DAYS),
            )
        val dealExpiresAt: StateFlow<LocalDateTime?> = _dealExpiresAt.asStateFlow()

        /** Place-eligibility warning surfaced as a banner on the draft step (in the Location section when a place is tagged). */
        private val _eligibilityWarning = MutableStateFlow<String?>(null)
        val eligibilityWarning: StateFlow<String?> = _eligibilityWarning.asStateFlow()

        /** Which way in the check counted (`resident`, `business`, `gps` or `photo`) when the draft may post to its place. */
        private val _eligibilityBasis = MutableStateFlow<String?>(null)
        val eligibilityBasis: StateFlow<String?> = _eligibilityBasis.asStateFlow()

        /** The Sky (phase A): the town the post would float over, while the place check answers `sky: true`. */
        private val _skyArea = MutableStateFlow<String?>(null)
        val skyArea: StateFlow<String?> = _skyArea.asStateFlow()
        private var eligibilityJob: Job? = null

        // Pre-post safety precheck (`POST /api/posts/precheck`).

        /**
         * Soft nudge from the precheck's first suggestion / flag. Rendered
         * as a dismissible amber banner (RN `PostComposerModal.tsx:645`).
         */
        private val _precheckNudge = MutableStateFlow<String?>(null)
        val precheckNudge: StateFlow<String?> = _precheckNudge.asStateFlow()

        /**
         * Cooldown copy when the viewer is rate-limited or restricted.
         * Non-null blocks submit (RN gates on `canPost`).
         */
        private val _precheckCooldown = MutableStateFlow<String?>(null)
        val precheckCooldown: StateFlow<String?> = _precheckCooldown.asStateFlow()

        /**
         * True when the backend classified this as a visitor post — the
         * composer shows the visitor-badge banner (RN
         * `PostComposerModal.tsx:631`).
         */
        private val _isVisitorPost = MutableStateFlow(false)
        val isVisitorPost: StateFlow<Boolean> = _isVisitorPost.asStateFlow()

        /**
         * Guards the per-draft single run. Reset whenever the body text
         * changes, mirroring RN's `precheckDone` flag.
         */
        private var precheckDone = false
        private var precheckJob: Job? = null
        private var loadForEditJob: Job? = null

        // "Before you ask", and the check before posting (AI phase 2 contract §6.5, §6.6).

        /** Earlier questions and recommendations nearby matching the question being written. Empty hides them. */
        private val _earlierAnswers = MutableStateFlow<List<EarlierPostDto>>(emptyList())
        val earlierAnswers: StateFlow<List<EarlierPostDto>> = _earlierAnswers.asStateFlow()
        private var earlierAnswersQuery = ""
        private var earlierAnswersJob: Job? = null

        /** What the kindness and safety check found after Post was tapped. Non-null shows "Before you post". */
        private val _postCheckFindings = MutableStateFlow<List<PostPrecheckFinding>?>(null)
        val postCheckFindings: StateFlow<List<PostPrecheckFinding>?> = _postCheckFindings.asStateFlow()

        /** The draft "Post anyway" was tapped for: that exact draft posts without another check. */
        private var postAnywayDraft: String? = null

        // AI assist (`POST /api/ai/draft/post-suggestion`, PulseComposeAssist.kt).

        /** The composer's AI assist: idle, writing, a suggestion in the form, or why it couldn't write one. */
        private val _assist = MutableStateFlow<PulseComposeAssistState>(PulseComposeAssistState.Idle)
        val assist: StateFlow<PulseComposeAssistState> = _assist.asStateFlow()

        private val _canUndoSuggestion = MutableStateFlow(false)

        /** Undo on the assist card, until the person edits the suggestion. */
        val canUndoSuggestion: StateFlow<Boolean> = _canUndoSuggestion.asStateFlow()

        /** The form as it was before the suggestion went in, for Undo. Dropped once the person edits a field. */
        private var assistUndo: PulseComposeAssistSnapshot? = null
            set(value) {
                field = value
                _canUndoSuggestion.value = value != null
            }

        /** True while a suggestion is being put into the form, so those edits keep Undo. */
        private var isApplyingSuggestion = false

        /** True when the post has words the AI suggested: Post asks the person to check it first. */
        private var hasAISuggestion = false

        /** Non-null asks "Post this?" before a post with AI-suggested words goes out. */
        private val _aiPostConfirmation = MutableStateFlow<String?>(null)
        val aiPostConfirmation: StateFlow<String?> = _aiPostConfirmation.asStateFlow()

        /** The draft the person confirmed: that exact draft posts without asking again. */
        private var aiConfirmedDraft: String? = null

        private val _announceAudience = MutableStateFlow(PulseAnnounceAudience.Neighbors)
        val announceAudience: StateFlow<PulseAnnounceAudience> = _announceAudience.asStateFlow()

        private val _safetyAlertKind =
            MutableStateFlow<PulseSafetyAlertKind?>(
                prefillDraft?.safetyAlertKind?.let(PulseSafetyAlertKind::fromKey) ?: PulseSafetyAlertKind.Hazard,
            )
        val safetyAlertKind: StateFlow<PulseSafetyAlertKind?> = _safetyAlertKind.asStateFlow()

        // New Asks start on Handyman; an edited Ask posted without a category has none selected.
        // The short Post never showed a question's category: none goes with it unless it is picked in the whole form.
        private val _askCategory = MutableStateFlow(PulseAskCategory.Handyman.takeUnless { opensOnWords })
        val askCategory: StateFlow<PulseAskCategory?> = _askCategory.asStateFlow()

        private val _recommendRating = MutableStateFlow(DEFAULT_RECOMMEND_RATING)
        val recommendRating: StateFlow<Int> = _recommendRating.asStateFlow()

        /**
         * Sports-lane starter prompts open the composer with the body
         * pre-filled — RN `FeedScreen.tsx:296` (`setComposeText`). Seeded
         * as the *current* value (not the original) so the form reads
         * dirty and the CTA is live at once.
         */
        private val prefillBody: String? = savedStateHandle.get<String>(PREFILL_BODY_KEY)

        /** A Pantopus AI post draft's headline, seeded the same way. */
        private val prefillTitle: String? = savedStateHandle.get<String>(PREFILL_TITLE_KEY)

        private val _fields =
            MutableStateFlow(
                PulseComposeField.entries.associateWith { field ->
                    val seed =
                        when (field) {
                            PulseComposeField.Body -> prefillBody
                            PulseComposeField.Title -> prefillTitle
                            PulseComposeField.EventLocation -> prefillDraft?.eventVenue
                            PulseComposeField.EventDate -> prefillDraft?.eventDate?.let(::draftTimeShown)
                            PulseComposeField.EventEndDate -> prefillDraft?.eventEndDate?.let(::draftTimeShown)
                            else -> null
                        }
                    FormFieldState(id = field.key, value = seed.orEmpty())
                },
            )
        val fields: StateFlow<Map<PulseComposeField, FormFieldState>> = _fields.asStateFlow()

        private val _photos = MutableStateFlow<List<PulseComposePhoto>>(emptyList())
        val photos: StateFlow<List<PulseComposePhoto>> = _photos.asStateFlow()

        /** Instagram-style venue tag picked in the PlacePickerSheet. */
        private val _selectedPlaceTag = MutableStateFlow<PostPlaceTag?>(null)
        val selectedPlaceTag: StateFlow<PostPlaceTag?> = _selectedPlaceTag.asStateFlow()

        private val _toast = MutableStateFlow<PulseComposeToast?>(null)
        val toast: StateFlow<PulseComposeToast?> = _toast.asStateFlow()

        private val _shakeTrigger = MutableStateFlow(0)
        val shakeTrigger: StateFlow<Int> = _shakeTrigger.asStateFlow()

        private val _shouldDismiss = MutableStateFlow(false)
        val shouldDismiss: StateFlow<Boolean> = _shouldDismiss.asStateFlow()

        /**
         * "Repost with your words" (contract §8): the post this new post quotes (the `quote` nav arg), sent as
         * `quotedPostId`. Never on an edit, which must not send it.
         */
        val quotedPostId: String? =
            savedStateHandle.get<String>(QUOTED_POST_KEY)?.takeIf { it.isNotBlank() && editingPostId == null }

        /**
         * Whether the AI assist card shows: not on an edit, and not on a quote (a few words about the post under
         * them; the assist writes whole posts from photos).
         */
        val showsAssist: Boolean get() = !isEditing && quotedPostId == null

        private val _quotedPost = MutableStateFlow<PulseQuotedCard?>(null)

        /** The quoted post's compact card under the text box; null while it loads (or for an ordinary post). */
        val quotedPost: StateFlow<PulseQuotedCard?> = _quotedPost.asStateFlow()

        init {
            quotedPostId?.let(::loadQuotedPost)
        }

        // Made-up names (contract docs/product/made-up-names/README.md).

        private val _penName = MutableStateFlow<PenNameDto?>(null)

        /**
         * The made-up name the post goes out under: chosen in "Post as" (a new post), or the one an edited made-up-name
         * post carries. Null: the person's own name.
         */
        val penName: StateFlow<PenNameDto?> = _penName.asStateFlow()

        private val _penNameNeeded = MutableStateFlow(false)

        /** The server answered `PEN_NAME_NEEDED`: the screen opens the name screen. */
        val penNameNeeded: StateFlow<Boolean> = _penNameNeeded.asStateFlow()

        /** "Post as" is offered: a new post of the person's own to a place nearby (not a business's, not a quote). */
        val offersPostAs: Boolean
            get() = !isEditing && !isBusinessAuthored && quotedPostId == null && postingTarget?.isPlaceTarget == true

        /** The post type the draft goes out as, which decides whether a made-up name may carry it. */
        val draftPostType: String get() = effectivePostType()

        /** Where the post would go, for `GET /api/pen-names/check`; null when it isn't going to a place. */
        val penNameCheckPoint: Pair<Double, Double>?
            get() {
                val target = postingTarget?.takeIf { it.isPlaceTarget } ?: return null
                val lat = target.targetLatitude ?: return null
                val lng = target.targetLongitude ?: return null
                return lat to lng
            }

        /** "Post as" chose the made-up name ([pen]) or the person's own (null). A made-up name goes to people nearby. */
        fun setPenName(pen: PenNameDto?) {
            if (isEditing || _penName.value == pen) return
            _penName.value = pen
            if (pen != null) {
                _visibility.value = PulseComposeVisibility.Neighbors
                // A place tag could name a spot; a made-up-name post floats over its area.
                _selectedPlaceTag.value = null
            }
        }

        private val _penNameRefusal = MutableStateFlow<String?>(null)

        /** The server's sentence for the last made-up-name refusal, shown above the button until the next try. */
        val penNameRefusal: StateFlow<String?> = _penNameRefusal.asStateFlow()

        fun consumePenNameNeeded() {
            _penNameNeeded.value = false
        }

        /** A made-up-name post is words only: an attachment must come off first. */
        val penNameBlockedByPhotos: Boolean get() = _penName.value != null && _photos.value.isNotEmpty()

        /**
         * The quoted card from the post's stored copy (the card it was quoted from) at once, then from its page. A post
         * that is gone or no longer yours to read shows "This post isn't available."; posting then says so too.
         */
        private fun loadQuotedPost(postId: String) {
            repo.detailCopy(postId).data?.post?.let { _quotedPost.value = pulseQuotedPreview(it) }
            viewModelScope.launch {
                val stored = repo.detailStored(postId)
                val post = stored.data?.post
                when {
                    stored.failure.refusesStoredCopy -> _quotedPost.value = PulseQuotedCard.Unavailable
                    post != null -> _quotedPost.value = pulseQuotedPreview(post)
                }
            }
        }

        /**
         * Selector + identity baselines. Updated to the prefilled values
         * after a successful edit-mode fetch so `isDirty` compares against
         * the post's saved pose, not the create-mode defaults.
         */
        private var baselineIdentity: PulseComposeIdentity = PulseComposeIdentity.Personal
        private var baselineVisibility: PulseComposeVisibility = PulseComposeVisibility.Neighbors

        /** Editing a post saved without a title: the title stays optional instead of blocking the save. */
        private var titleOptional = false
        private var baselineLostFoundKind: PulseLostFoundKind = PulseLostFoundKind.Lost
        private var baselineLostFoundContactPref: PulseLostFoundContactPref = PulseLostFoundContactPref.Dm
        private var baselineAnnounceAudience: PulseAnnounceAudience = PulseAnnounceAudience.Neighbors
        private var baselineAskCategory: PulseAskCategory? = _askCategory.value
        private var baselineRecommendRating: Int = DEFAULT_RECOMMEND_RATING
        private var baselineDealExpiresAt = _dealExpiresAt.value
        private var baselineSafetyAlertKind = _safetyAlertKind.value

        private var postingTarget: PulsePostingTarget? = null
        private var composePurpose: PulseComposePurpose? = PulseComposePurpose.LocalUpdate.takeIf { opensOnWords }
        private var flowConfigured = false
        private var savedAudienceLabel: String? = null

        /**
         * C2 — when non-null the create submit goes to
         * `POST /api/businesses/:businessId/posts` instead of `POST /api/posts`,
         * so the row lands with `business_author_id` set. Set by the Business
         * owner dashboard's "Post as this business" FAB; the backend gates it
         * on `profile.edit` (owner / admin / editor).
         */
        private val createCommandId = java.util.UUID.randomUUID().toString()
        private var businessAuthorId: String? = null

        /**
         * Fresh device fix captured at submit time so the backend's
         * 5-minute GPS-freshness gate passes even when drafting takes a
         * while. Pick-time coordinates remain the fallback.
         */
        private var freshGpsFix: UserCoordinate? = null

        /** True when the draft screen was reached via target/purpose pickers. */
        val isFlowMode: Boolean get() = postingTarget != null || opensOnWords

        val flowPurpose: PulseComposePurpose? get() = composePurpose

        /** An edited post's kind: it can be one the composer never makes (`general`, `announcement`). */
        private var editedKindName: String? = null

        /** What the new Pulse calls the kind being written or edited. */
        val kindName: String get() = editedKindName ?: pulseKindName(draftPostType)

        val flowTargetLabel: String?
            get() =
                if (isEditing) {
                    if (_visibility.value != baselineVisibility) _visibility.value.label else savedAudienceLabel
                } else {
                    postingTarget?.displayLabel
                }

        /** True when composing a new post to the Connections (network) target, stored as "general". */
        val isNetworkFlowTarget: Boolean get() = !isEditing && postingTarget?.isNetworkTarget == true

        /**
         * C2 — route the create submit through the business-post endpoint.
         * Idempotent; called from a `LaunchedEffect` on the compose screen.
         */
        fun applyBusinessAuthor(businessId: String) {
            if (businessAuthorId == businessId) return
            businessAuthorId = businessId
            _identity.value = PulseComposeIdentity.Business
            baselineIdentity = PulseComposeIdentity.Business
        }

        /** True when composing from the Business owner dashboard. */
        val isBusinessAuthored: Boolean get() = businessAuthorId != null

        fun applyFlowContext(
            target: PulsePostingTarget,
            purpose: PulseComposePurpose?,
        ) {
            // Coming back to the same draft (from an opened post) keeps what the person set, and an edit keeps the post's
            // own purpose (read in `loadForEdit`); a new post's other target or purpose (a quote's "Change", back through
            // the target picker) applies afresh. The words stay either way.
            val sameDraft = target == postingTarget && purpose == composePurpose
            if (flowConfigured && (isEditing || sameDraft)) return
            flowConfigured = true
            postingTarget = target
            composePurpose = purpose
            purpose?.legacyIntent?.let { _activeIntent.value = it }
            // A Connections post is stored as "general" (effectivePostType), so its draft starts on the
            // general form, not the Ask form, whose category would go nowhere.
            if (purpose == null && target.isNetworkTarget && !isEditing) _activeIntent.value = PulseComposeIntent.Announce
            _identity.value =
                PulseComposeIdentity.entries.firstOrNull { it.key == target.postAs }
                    ?: PulseComposeIdentity.Personal
            _visibility.value =
                if (target.isNetworkTarget) PulseComposeVisibility.Connections else PulseComposeVisibility.Neighbors
            baselineIdentity = _identity.value
            baselineVisibility = _visibility.value
            checkPlaceEligibility()
        }

        /**
         * People nearby see posts by place, and this one has none. A place picked for it counts once the server says that
         * this person may post there.
         */
        private val needsPlace: Boolean
            get() =
                opensOnWords && !isEditing && postingTarget == null && effectiveAudience() == "nearby" &&
                    (_selectedPlaceTag.value == null || _eligibilityBasis.value == null)

        /** Post without the place it needs: "Where is this?" stands over the words, and nothing is sent yet. */
        private fun asksWhere(): Boolean {
            if (!needsPlace) return false
            refused(PulseRefusal.Place)
            _shortPost.update { it.copy(asksWhere = true, placeError = null) }
            return true
        }

        /** The device's place, found as the composer opened. One chosen by hand meanwhile stays. */
        fun foundPlace(target: PulsePostingTarget) {
            if (!opensOnWords || postingTarget != null || effectiveAudience() != "nearby") return
            // Post was pressed before the place was known: it goes out now.
            val isPosting = _shortPost.value.asksWhere
            _shortPost.update { it.copy(asksWhere = false, placeError = null) }
            retarget(target, composePurpose)
            if (isPosting) submit()
        }

        /**
         * Who sees a post that opened on its words: people near a place, or the person's connections. With [posts], it
         * answers "Where is this?", and the Post that was pressed goes out with it.
         */
        fun sendTo(
            target: PulsePostingTarget,
            posts: Boolean = false,
        ) {
            _shortPost.update { it.copy(asksWhere = false, placeError = null) }
            retarget(target, if (target.isNetworkTarget) null else _shortPost.value.nearbyPurpose)
            // Picked again after the whole form's "Who can see this" had it go to connections.
            if (target.isPlaceTarget && _visibility.value == PulseComposeVisibility.Connections) {
                _visibility.value = PulseComposeVisibility.Neighbors
            }
            if (posts) submit()
        }

        /** The device's place couldn't be used: "Where is this?" says so, or a toast when the post already goes somewhere. */
        fun placeNotFound() {
            if (needsPlace) {
                _shortPost.update { it.copy(asksWhere = true, placeError = PulseShortPost.PLACE_ERROR) }
            } else {
                _toast.value = PulseComposeToast(PulseShortPost.PLACE_ERROR, isError = true)
            }
        }

        fun selectPurpose(purpose: PulseComposePurpose) {
            val now = _shortPost.value
            val openedByKind = purpose.hasOwnFields && (now.isShort || now.openedByKind)
            // Only a look at another kind had opened the whole form: a kind without fields of its own puts it away again.
            val isShort = !purpose.hasOwnFields && (now.isShort || (now.openedByKind && !hasMoreThanWords))
            _shortPost.update { it.copy(nearbyPurpose = purpose, isShort = isShort, openedByKind = openedByKind) }
            retarget(postingTarget, purpose)
        }

        /** The whole form holds something that the short screen doesn't show. */
        private val hasMoreThanWords: Boolean
            get() =
                trimmedValue(PulseComposeField.Title).isNotEmpty() || _penName.value != null ||
                    _visibility.value == PulseComposeVisibility.PublicFeed

        /** "More options": the whole form in its place, with everything kept. */
        fun showWholeForm() {
            _shortPost.update { it.copy(isShort = false, openedByKind = false) }
        }

        /** Where the post goes and its kind. What is written, picked and attached stays. */
        private fun retarget(
            target: PulsePostingTarget?,
            purpose: PulseComposePurpose?,
        ) {
            if (target != postingTarget) {
                _identity.value =
                    PulseComposeIdentity.entries.firstOrNull { it.key == target?.postAs } ?: PulseComposeIdentity.Personal
                _visibility.value =
                    if (target?.isNetworkTarget == true) PulseComposeVisibility.Connections else PulseComposeVisibility.Neighbors
                baselineIdentity = _identity.value
                baselineVisibility = _visibility.value
                // What was said about the last place ("You're posting as a visitor") isn't about this one.
                precheckDone = false
                _isVisitorPost.value = false
            }
            postingTarget = target
            composePurpose = purpose
            _activeIntent.value = purpose?.legacyIntent ?: PulseComposeIntent.Announce
            _shortPost.update { it.copy(target = target, purpose = purpose) }
            scheduleEarlierAnswers()
            checkPlaceEligibility()
        }

        /**
         * Where a Place post would go: the tagged place when there is one (it
         * wins in [buildRequest]), else a place target's own point. Null when
         * the draft isn't going to a place.
         */
        private fun eligibilityPoint(): Pair<Double, Double>? {
            val target = postingTarget
            val goesToPlace =
                !isEditing && !isBusinessAuthored && effectiveAudience() == "nearby" && (target == null || target.isPlaceTarget)
            val tag = _selectedPlaceTag.value
            val lat = tag?.latitude ?: target?.targetLatitude
            val lon = tag?.longitude ?: target?.targetLongitude
            return if (goesToPlace && lat != null && lon != null) lat to lon else null
        }

        /**
         * Check whether the signed-in user can post to the selected place —
         * the tagged place when there is one — counting where the draft's
         * attachments were taken, or for a Home target whether the place is
         * near that Home. Surfaces a warning instead of letting the submit 403.
         * Errors are non-blocking — the warning is simply cleared. A newer
         * check cancels an older one.
         */
        fun checkPlaceEligibility() {
            eligibilityJob?.cancel()
            val point = eligibilityPoint()
            if (point == null) {
                _eligibilityWarning.value = null
                _eligibilityBasis.value = null
                _skyArea.value = null
                return
            }
            val (lat, lon) = point
            eligibilityJob =
                viewModelScope.launch {
                    val gps = postingTarget?.let(::gpsFields) ?: GpsFields(null, null, null)
                    when (
                        val result =
                            repo.placeEligibility(
                                latitude = lat,
                                longitude = lon,
                                gpsTimestamp = gps.timestamp,
                                gpsLatitude = gps.latitude,
                                gpsLongitude = gps.longitude,
                                media = nearestMediaLocation(lat, lon),
                                postType = effectivePostType(),
                                homeId = postingTarget?.targetHomeId,
                            )
                    ) {
                        is NetworkResult.Success -> {
                            _eligibilityWarning.value = if (result.data.eligible) null else result.data.reason
                            _eligibilityBasis.value = if (result.data.eligible) result.data.basis else null
                            _skyArea.value = if (result.data.sky == true) result.data.area?.label else null
                        }
                        is NetworkResult.Failure -> {
                            _eligibilityWarning.value = null
                            _eligibilityBasis.value = null
                            _skyArea.value = null
                        }
                    }
                }
        }

        /** The refused draft's way forward: share it with connections, which isn't a Place post. */
        fun shareWithConnectionsInstead() {
            eligibilityJob?.cancel()
            _visibility.value = PulseComposeVisibility.Connections
            _eligibilityWarning.value = null
            _eligibilityBasis.value = null
        }

        /**
         * The Sky: the venue's name while the post would pin exactly there: a venue is tagged and one of the draft's
         * photos or videos was taken within 5 km of it (the server's rule). Null while it floats.
         */
        fun skyPinnedAt(): String? {
            val tag = _selectedPlaceTag.value?.takeIf { _skyArea.value != null } ?: return null
            if (SkyPlaceKind.of(tag.placeId, tag.kind) != SkyPlaceKind.VENUE) return null
            val takenThere =
                draftMediaLocations().any {
                    SkyPlaceKind.meters(it.latitude, it.longitude, tag.latitude, tag.longitude) <= SkyPlaceKind.TAKEN_THERE_M
                }
            return tag.name.takeIf { takenThere }
        }

        /** True iff this view-model is wired to edit an existing post. */
        val isEditing: Boolean get() = editingPostId != null

        /**
         * Top-bar title — "Edit post" in edit mode, "Post as business" when
         * composing from the Business owner dashboard, "New post" otherwise.
         */
        val displayTitle: String
            get() =
                when {
                    isEditing -> "Edit post"
                    isBusinessAuthored -> "Post as business"
                    quotedPostId != null -> PulsePostCopy.REPOST_WITH_WORDS
                    else -> "New post"
                }

        /** Right-action label — "Save" in edit mode, intent-driven otherwise. */
        val ctaLabel: String get() = if (isEditing) "Save" else _activeIntent.value.ctaLabel

        /** True iff the intent picker is locked (post_type is fixed on edit). */
        val isIntentLocked: Boolean get() = isEditing

        // MARK: - Selector updates

        fun selectIntent(intent: PulseComposeIntent) {
            if (isIntentLocked) return
            if (_activeIntent.value == intent) return
            _activeIntent.value = intent
            scheduleEarlierAnswers()
        }

        fun selectIdentity(identity: PulseComposeIdentity) {
            _identity.value = identity
        }

        fun selectVisibility(visibility: PulseComposeVisibility) {
            _visibility.value = visibility
        }

        fun selectLostFoundKind(kind: PulseLostFoundKind) {
            _lostFoundKind.value = kind
        }

        fun selectLostFoundContactPref(pref: PulseLostFoundContactPref) {
            _lostFoundContactPref.value = pref
        }

        fun selectDealExpires(value: LocalDateTime) {
            _dealExpiresAt.value = value
        }

        fun selectAnnounceAudience(audience: PulseAnnounceAudience) {
            _announceAudience.value = audience
        }

        fun selectSafetyAlertKind(kind: PulseSafetyAlertKind) {
            _safetyAlertKind.value = kind
        }

        fun selectAskCategory(category: PulseAskCategory) {
            _askCategory.value = category
        }

        fun selectRecommendRating(rating: Int) {
            _recommendRating.value = rating.coerceIn(1, 5)
        }

        fun selectPlaceTag(tag: PostPlaceTag) {
            // A place answers "Where is this?" as well; Post asks again only if this person may not post there.
            _shortPost.update { it.copy(asksWhere = false, placeError = null) }
            _selectedPlaceTag.value = tag
        }

        fun clearPlaceTag() {
            _selectedPlaceTag.value = null
        }

        fun update(
            field: PulseComposeField,
            value: String,
        ) {
            val map = _fields.value.toMutableMap()
            val snapshot = map[field] ?: FormFieldState(id = field.key)
            val changed = snapshot.value != value
            map[field] =
                snapshot.copy(
                    value = value,
                    touched = true,
                    error = validator(field).validate(value),
                )
            _fields.value = map
            // The person's own edit keeps the suggestion's words but ends its Undo.
            if (changed && !isApplyingSuggestion) assistUndo = null
            // RN re-arms the precheck whenever the body text changes
            // (`PostComposerModal.tsx:789`).
            if (field == PulseComposeField.Body && changed) precheckDone = false
            if ((field == PulseComposeField.Title || field == PulseComposeField.Body) && changed) scheduleEarlierAnswers()
        }

        /** X on the precheck nudge banner. */
        fun dismissPrecheckNudge() {
            _precheckNudge.value = null
        }

        /**
         * Run `POST /api/posts/precheck` against the current draft and
         * project the response onto the three banners RN renders: the
         * cooldown block, the visitor badge, and the soft nudge.
         *
         * Mirrors RN `usePostComposer.ts:176-190` — Place surface only,
         * skipped while the body is empty, and run at most once per draft
         * revision. Transport failures are swallowed: the backend itself
         * fails open, so a precheck must never be the reason a post can't
         * be sent.
         */
        fun runPrecheck() {
            precheckJob?.cancel()
            precheckJob = viewModelScope.launch { runPrecheckSuspending() }
        }

        private suspend fun runPrecheckSuspending() {
            val target = postingTarget
            val body = trimmedValue(PulseComposeField.Body)
            val skipTarget = isEditing || (target != null && !target.isPlaceTarget)
            if (skipTarget || body.isEmpty() || precheckDone) return
            val result =
                precheckRepo.precheck(
                    PostPrecheckRequest(
                        content = body,
                        postType = _activeIntent.value.postType,
                        purpose = _activeIntent.value.purpose,
                        surface = "place",
                        latitude = target?.targetLatitude ?: freshGpsFix?.latitude,
                        longitude = target?.targetLongitude ?: freshGpsFix?.longitude,
                    ),
                )
            if (trimmedValue(PulseComposeField.Body) != body) return
            precheckDone = true
            // Fail open — never block the composer on a precheck error.
            val data = (result as? NetworkResult.Success)?.data ?: return
            if (data.isVisitor == true) _isVisitorPost.value = true
            _precheckNudge.value = data.primaryNudge
            _precheckCooldown.value =
                if (data.canPost == false) {
                    data.cooldown?.reason?.let { "You have a posting restriction: $it" }
                        ?: "You have a posting restriction right now."
                } else {
                    null
                }
        }

        /**
         * ADDENDUM 2 — capture location of the first geotagged attachment
         * (in attach order), recomputed on every photo add/remove and nil
         * when nothing is geotagged. Seeds the PlacePickerSheet's "Photo
         * location" anchor. PRIVACY: a local anchor input only — it is
         * NEVER written onto the outgoing request (the post carries only
         * an explicitly picked venue).
         */
        val mediaCaptureLocation: MediaCaptureLocation?
            get() =
                _photos.value.firstNotNullOfOrNull { photo ->
                    val lat = photo.capturedLatitude
                    val lng = photo.capturedLongitude
                    if (lat != null && lng != null) {
                        MediaCaptureLocation(latitude = lat, longitude = lng, capturedAt = photo.capturedAt)
                    } else {
                        null
                    }
                }

        /** Every geotagged attachment's capture point, as `mediaLocations` sends it. */
        internal fun draftMediaLocations(): List<PostMediaLocation> =
            _photos.value.mapNotNull { photo ->
                val lat = photo.capturedLatitude ?: return@mapNotNull null
                val lng = photo.capturedLongitude ?: return@mapNotNull null
                PostMediaLocation(
                    latitude = lat,
                    longitude = lng,
                    capturedAt = photo.capturedAt?.truncatedTo(java.time.temporal.ChronoUnit.SECONDS)?.toString(),
                )
            }

        /** The attachment taken nearest a point — what the precheck sends. */
        private fun nearestMediaLocation(
            latitude: Double,
            longitude: Double,
        ): PostMediaLocation? =
            draftMediaLocations().minByOrNull { media ->
                val dLat = media.latitude - latitude
                val dLng = (media.longitude - longitude) * kotlin.math.cos(Math.toRadians(latitude))
                dLat * dLat + dLng * dLng
            }

        /**
         * A photo the in-app camera just took has no place of its own when the
         * camera app wrote none: stamp it with the device fix, which is where it
         * was taken. Never asks for permission (no fix → nothing changes). The
         * stamped copy gets a new id: photos compare by id, so the draft's
         * state must see a new photo to notice the change.
         */
        fun stampCameraPhoto(id: String) {
            val takenAt = java.time.Instant.now()
            viewModelScope.launch {
                val photo = _photos.value.firstOrNull { it.id == id } ?: return@launch
                if (photo.capturedLatitude != null) return@launch
                // In the background, so it can wait for a fresh fix longer than the submit-time refresh does.
                val fix = locationProvider.requestCurrent(timeoutMillis = CAMERA_FIX_TIMEOUT_MS) ?: return@launch
                placeAttachment(id, MediaCaptureLocation(fix.latitude, fix.longitude, takenAt))
            }
        }

        /** An attachment already in the draft now has a capture point (see [stampCameraPhoto] about the new id). */
        fun placeAttachment(
            id: String,
            location: MediaCaptureLocation,
        ) {
            _photos.value =
                _photos.value.map {
                    if (it.id != id) {
                        it
                    } else {
                        it.copy(
                            id = UUID.randomUUID().toString(),
                            capturedLatitude = location.latitude,
                            capturedLongitude = location.longitude,
                            capturedAt = location.capturedAt,
                            locationSource = null,
                        )
                    }
                }
        }

        /** The camera permission was refused, so "Take photo" did nothing: say where to allow it. */
        fun cameraRefused() {
            _toast.value = PulseComposeToast("Pantopus can't use the camera. You can allow it in Settings.", isError = true)
        }

        fun attachmentReadFailed() {
            _toast.value =
                PulseComposeToast(
                    "Couldn't read an attachment. Photos must be under 10 MB, videos under 100 MB, and PDFs under 25 MB.",
                    isError = true,
                )
        }

        fun setPhotos(photos: List<PulseComposePhoto>) {
            _photos.value = photos.take(PULSE_COMPOSE_MAX_PHOTOS)
        }

        fun appendPhoto(photo: PulseComposePhoto) {
            if (_photos.value.size >= PULSE_COMPOSE_MAX_PHOTOS) return
            _photos.value = _photos.value + photo
        }

        private var sharedAttached = false

        /** Today's sky, shared from under the sun card: the picture, or the clip as a video, attached once. */
        fun attachShared(file: File) {
            if (sharedAttached) return
            sharedAttached = true
            viewModelScope.launch {
                val bytes = withContext(Dispatchers.IO) { runCatching { file.readBytes() }.getOrNull() }
                if (bytes == null) {
                    attachmentReadFailed()
                    return@launch
                }
                val mimeType = URLConnection.guessContentTypeFromName(file.name) ?: "image/png"
                appendPhoto(PulseComposePhoto(id = UUID.randomUUID().toString(), data = bytes, mimeType = mimeType))
            }
        }

        fun removePhoto(id: String) {
            _photos.value = _photos.value.filterNot { it.id == id }
        }

        fun dismissToast() {
            _toast.value = null
        }

        fun acknowledgeDismiss() {
            _shouldDismiss.value = false
        }

        // MARK: - Dirty / valid

        val isDirty: Boolean
            get() {
                if (_photos.value.isNotEmpty()) return true
                // Place tags are create-only (buildUpdateRequest has no
                // location fields) — mirror iOS: dirty in create mode,
                // never a no-op-Save enabler in edit mode.
                if (!isEditing && _selectedPlaceTag.value != null) return true
                if (_identity.value != baselineIdentity) return true
                if (_visibility.value != baselineVisibility) return true
                if (composePurpose == PulseComposePurpose.Deal && _dealExpiresAt.value != baselineDealExpiresAt) return true
                if (composePurpose == PulseComposePurpose.HeadsUp && _safetyAlertKind.value != baselineSafetyAlertKind) return true
                if (activeIntentFields().any { (_fields.value[it]?.isDirty == true) }) return true
                return when (_activeIntent.value) {
                    PulseComposeIntent.Ask -> _askCategory.value != baselineAskCategory
                    PulseComposeIntent.Recommend -> _recommendRating.value != baselineRecommendRating
                    PulseComposeIntent.Lost ->
                        _lostFoundKind.value != baselineLostFoundKind ||
                            _lostFoundContactPref.value != baselineLostFoundContactPref
                    PulseComposeIntent.Announce -> _announceAudience.value != baselineAnnounceAudience
                    PulseComposeIntent.Event -> false
                }
            }

        val isValid: Boolean
            get() = activeIntentFields().all { _fields.value[it]?.error == null } && !penNameBlockedByPhotos

        val isSubmitting: Boolean
            get() = _state.value is PulseComposeUiState.Submitting

        /** The fields the active intent's sub-form surfaces. */
        fun activeIntentFields(): List<PulseComposeField> =
            when (_activeIntent.value) {
                PulseComposeIntent.Ask -> listOf(PulseComposeField.Title, PulseComposeField.Body)
                PulseComposeIntent.Recommend -> listOf(PulseComposeField.RecommendBusiness, PulseComposeField.Body)
                PulseComposeIntent.Event ->
                    listOf(
                        PulseComposeField.Title,
                        PulseComposeField.EventDate,
                        PulseComposeField.EventEndDate,
                        PulseComposeField.EventLocation,
                        PulseComposeField.EventCapacity,
                        PulseComposeField.Body,
                    )
                // Only the editable Phone choice shows a phone field. Hidden errors must not block posting.
                PulseComposeIntent.Lost ->
                    listOfNotNull(
                        PulseComposeField.Body,
                        PulseComposeField.LostLastSeenLocation,
                        PulseComposeField.LostLastSeenDate,
                        PulseComposeField.ContactPhone.takeUnless {
                            isEditing || _lostFoundContactPref.value != PulseLostFoundContactPref.Phone
                        },
                    )
                PulseComposeIntent.Announce ->
                    when {
                        composePurpose == PulseComposePurpose.Deal ->
                            listOf(PulseComposeField.Title, PulseComposeField.Body, PulseComposeField.DealBusinessName)
                        // "Repost with your words" on a plain post is the person's words about the post under them:
                        // no headline (as on iPhone).
                        quotedPostId != null && composePurpose == null -> listOf(PulseComposeField.Body)
                        else -> listOf(PulseComposeField.Title, PulseComposeField.Body)
                    }
            }

        val aggregate: FormAggregate
            get() = FormAggregate.from(activeIntentFields().mapNotNull { _fields.value[it] })

        // MARK: - Validation

        private fun validator(field: PulseComposeField): FormValidator {
            val rule = requiredFieldValidator(field)
            // Web and older posts can omit these fields. An unrelated edit must preserve that valid state.
            val optionalSavedFields =
                listOf(
                    PulseComposeField.RecommendBusiness,
                    PulseComposeField.EventLocation,
                    PulseComposeField.LostLastSeenLocation,
                )
            val canKeepMissing = isEditing && field in optionalSavedFields && _fields.value[field]?.originalValue.isNullOrBlank()
            return if (canKeepMissing) {
                FormValidator { value -> if (value.isBlank()) null else rule.validate(value) }
            } else {
                rule
            }
        }

        @Suppress("CyclomaticComplexMethod", "LongMethod")
        private fun requiredFieldValidator(field: PulseComposeField): FormValidator =
            when (field) {
                PulseComposeField.Title ->
                    // A post that opened on its words needs no headline, in the whole form too.
                    if (titleOptional || (opensOnWords && composePurpose?.hasOwnFields != true)) {
                        FormValidator.maxLength(TITLE_MAX)
                    } else {
                        // The kinds call it a title or a headline.
                        FormValidator.all(
                            listOf(
                                FormValidator { if (it.isBlank()) "Please fill this in." else null },
                                FormValidator.maxLength(TITLE_MAX),
                            ),
                        )
                    }
                PulseComposeField.Body ->
                    FormValidator.all(
                        listOf(
                            FormValidator.required("Description"),
                            FormValidator { value ->
                                val trimmed = value.trim()
                                if (trimmed.length > BODY_MAX) {
                                    "Description must be $BODY_MAX characters or fewer."
                                } else {
                                    null
                                }
                            },
                        ),
                    )
                PulseComposeField.RecommendBusiness ->
                    FormValidator { value ->
                        val trimmed = value.trim()
                        when {
                            trimmed.isEmpty() -> "Add the business name."
                            trimmed.length > BUSINESS_NAME_MAX -> "Must be $BUSINESS_NAME_MAX characters or fewer."
                            else -> null
                        }
                    }
                PulseComposeField.EventDate ->
                    FormValidator.all(listOf(FormValidator.required("Event date"), eventTimeOrEmpty("Pick a valid date and time.")))
                PulseComposeField.EventLocation ->
                    FormValidator.all(listOf(FormValidator.required("Location"), FormValidator.maxLength(LOCATION_MAX)))
                PulseComposeField.EventCapacity ->
                    FormValidator { value ->
                        val trimmed = value.trim()
                        if (trimmed.isEmpty()) return@FormValidator null
                        val n = trimmed.toIntOrNull()
                        when {
                            n == null || n <= 0 -> "Capacity must be a positive number."
                            n > CAPACITY_MAX -> "Capacity is too large."
                            else -> null
                        }
                    }
                PulseComposeField.LostLastSeenLocation ->
                    FormValidator.all(listOf(FormValidator.required("Last seen"), FormValidator.maxLength(LOCATION_MAX)))
                PulseComposeField.LostLastSeenDate -> FormValidator.isoDateOrEmpty()
                PulseComposeField.EventEndDate -> eventTimeOrEmpty("Pick a valid end time.")
                PulseComposeField.ContactPhone ->
                    FormValidator { value ->
                        val trimmed = value.trim()
                        if (trimmed.isEmpty()) return@FormValidator null
                        val digits = trimmed.count { it.isDigit() }
                        if (digits < PHONE_MIN_DIGITS || digits > PHONE_MAX_DIGITS) {
                            "Enter a valid phone number."
                        } else {
                            null
                        }
                    }
                PulseComposeField.DealBusinessName -> FormValidator.maxLength(BUSINESS_NAME_MAX)
            }

        /**
         * An event time: empty, the pickers' `yyyy-MM-dd HH:mm`, a plain day (a draft without a time) or an
         * ISO-8601 instant; anything else shows [message].
         */
        private fun eventTimeOrEmpty(message: String): FormValidator =
            FormValidator { value ->
                val trimmed = value.trim()
                when {
                    trimmed.isEmpty() -> null
                    PICKER_DATE_TIME_PATTERN.matches(trimmed) -> null
                    ISO_DATE_ONLY_PATTERN.matches(trimmed) -> null
                    trimmed.contains('T') &&
                        (
                            runCatching { java.time.OffsetDateTime.parse(trimmed).toInstant() }
                                .recoverCatching { java.time.Instant.parse(trimmed) }
                                .isSuccess
                        ) -> null
                    else -> message
                }
            }

        /** Touch every active field, return the first invalid id if any. */
        fun validateAll(): PulseComposeField? {
            var firstInvalid: PulseComposeField? = null
            val map = _fields.value.toMutableMap()
            for (field in activeIntentFields()) {
                val snapshot = map[field] ?: FormFieldState(id = field.key)
                var message = validator(field).validate(snapshot.value)
                // Phone is conditionally required — only when the Lost & Found
                // contact preference is "phone". The base validator can't see
                // the selector, so the rule lives here (mirrors iOS).
                if (field == PulseComposeField.ContactPhone && message == null &&
                    _activeIntent.value == PulseComposeIntent.Lost &&
                    _lostFoundContactPref.value == PulseLostFoundContactPref.Phone &&
                    snapshot.value.trim().isEmpty()
                ) {
                    message = "Add a phone number for contact."
                }
                map[field] = snapshot.copy(error = message, touched = true)
                if (firstInvalid == null && message != null) firstInvalid = field
            }
            _fields.value = map
            return firstInvalid
        }

        // MARK: - Submit

        private suspend fun uploadPhotosIfNeeded(
            postId: String?,
            isEditing: Boolean,
        ): Pair<String, Boolean> {
            if (postId == null || _photos.value.isEmpty()) {
                return (if (isEditing) "Saved" else "Posted") to false
            }
            return when (uploadRepo.uploadPostMediaFiles(postId, _photos.value.map { UploadFile("attachment", it.mimeType, it.data) })) {
                is NetworkResult.Success -> (if (isEditing) "Saved" else "Posted") to false
                is NetworkResult.Failure ->
                    (
                        if (isEditing) {
                            "Saved. Attachments could not be confirmed. Try again."
                        } else {
                            "Post saved. Attachments could not be confirmed. Try again."
                        }
                    ) to true
            }
        }

        fun submit() {
            if (_state.value is PulseComposeUiState.Submitting || _state.value is PulseComposeUiState.Success) return
            val invalid = validateAll()
            if (invalid != null) {
                refused(invalid.refusal)
                _shakeTrigger.value = _shakeTrigger.value + 1
                _toast.value = PulseComposeToast("Fix the highlighted field.", isError = true)
                Analytics.track(
                    AnalyticsEvent.FormPulseComposeValidationError(
                        intent = _activeIntent.value.key,
                        field = invalid.key,
                    ),
                )
                return
            }
            if (!networkMonitor.isOnline.value) {
                refused(PulseRefusal.Server)
                _toast.value =
                    PulseComposeToast("You're offline. Try again when you're back online.", isError = true)
                Analytics.track(
                    AnalyticsEvent.FormPulseComposeSubmit(
                        intent = _activeIntent.value.key,
                        result = AnalyticsResult.ERROR,
                    ),
                )
                return
            }
            // A short Post without a place asks for one. A live posting restriction refuses the draft; words the AI
            // suggested wait for "Post this?" once per draft.
            if (asksWhere() || isBlockedByPrecheck() || needsAIConfirmation()) return
            _penNameRefusal.value = null
            _state.value = PulseComposeUiState.Submitting
            // Earlier answers still on their way would only arrive behind the post.
            earlierAnswersJob?.cancel()
            earlierAnswersQuery = ""
            viewModelScope.launch {
                try {
                    val editingId = editingPostId
                    if (editingId != null) {
                        handleUpdate(editingId)
                    } else {
                        if (needsSecondLook()) return@launch
                        refreshGpsFixIfNeeded()
                        handleCreate()
                    }
                } catch (cancelled: CancellationException) {
                    if (_state.value is PulseComposeUiState.Submitting) _state.value = PulseComposeUiState.Idle
                    throw cancelled
                } catch (_: Throwable) {
                    val message = "Couldn't post. Try again."
                    _state.value = PulseComposeUiState.Error(message)
                    _toast.value = PulseComposeToast(message, isError = true)
                }
            }
        }

        private fun refused(why: PulseRefusal) {
            _presses.tryEmit(PulsePress.Refused(why))
        }

        // MARK: - Before you ask (`GET /api/posts/before-you-ask`)

        /** A new question going to a place nearby: the only draft that looks for earlier answers. */
        private val isWritingQuestion: Boolean
            get() = !isEditing && effectivePostType() == "ask_local" && postingTarget?.isPlaceTarget != false

        /**
         * Looks for earlier answers once the question has 3 words, 600 ms after it stops changing; a shorter
         * question or another kind of post clears them. Nothing is shown when the look fails.
         */
        private fun scheduleEarlierAnswers() {
            val query =
                if (isWritingQuestion) {
                    "${trimmedValue(PulseComposeField.Title)} ${trimmedValue(PulseComposeField.Body)}".trim()
                } else {
                    ""
                }
            if (query.split(WHITESPACE).count { it.isNotEmpty() } < EARLIER_ANSWERS_MIN_WORDS) {
                earlierAnswersJob?.cancel()
                earlierAnswersQuery = ""
                _earlierAnswers.value = emptyList()
                return
            }
            if (query == earlierAnswersQuery) return
            earlierAnswersQuery = query
            earlierAnswersJob?.cancel()
            earlierAnswersJob =
                viewModelScope.launch {
                    delay(EARLIER_ANSWERS_DEBOUNCE_MS)
                    val target = postingTarget
                    val result =
                        precheckRepo.beforeYouAsk(
                            query,
                            target?.targetLatitude ?: freshGpsFix?.latitude,
                            target?.targetLongitude ?: freshGpsFix?.longitude,
                        )
                    val posts = (result as? NetworkResult.Success)?.data?.posts ?: return@launch
                    if (query == earlierAnswersQuery) _earlierAnswers.value = posts
                }
        }

        // MARK: - The check before posting (`POST /api/posts/precheck`, `stage: "post"`)

        /** The draft as the check reads it; "Post anyway" approves exactly this. */
        private fun postCheckDraft(request: PostCreateRequest): String =
            listOf(request.postType, request.safetyAlertKind.orEmpty(), request.title.orEmpty(), request.content)
                .joinToString("\u001F")

        /**
         * Runs the kindness and safety check when Post is tapped on a new post to a place nearby. True when it
         * found something: the composer is back to editing and shows the findings with Edit and Post anyway. A
         * failed or slow check (10 s) posts as usual.
         */
        private suspend fun needsSecondLook(): Boolean {
            if (businessAuthorId != null || postingTarget?.isPlaceTarget == false) return false
            val request = buildRequest()
            val draft = postCheckDraft(request)
            if (draft == postAnywayDraft) return false
            val target = postingTarget
            val result =
                withTimeoutOrNull(POST_CHECK_TIMEOUT_MS) {
                    precheckRepo.precheck(
                        PostPrecheckRequest(
                            content = request.content,
                            postType = request.postType,
                            purpose = request.purpose,
                            surface = "place",
                            latitude = target?.targetLatitude ?: freshGpsFix?.latitude,
                            longitude = target?.targetLongitude ?: freshGpsFix?.longitude,
                            stage = "post",
                            title = request.title,
                            safetyAlertKind = request.safetyAlertKind,
                        ),
                    )
                }
            val findings = (result as? NetworkResult.Success)?.data?.findings.orEmpty()
            if (findings.isEmpty()) return false
            _state.value = PulseComposeUiState.Idle
            _postCheckFindings.value = findings
            return true
        }

        /** "Post anyway": posts this draft as it is. */
        fun postAnyway() {
            postAnywayDraft = postCheckDraft(buildRequest())
            _postCheckFindings.value = null
            submit()
        }

        /** "Edit": back to the composer, the words kept. */
        fun editAfterPostCheck() {
            _postCheckFindings.value = null
        }

        /**
         * The precheck runs on body blur (RN `PostComposerModal.tsx:801`). When it came back with a live posting
         * restriction the draft is refused here instead of round-tripping into a server rejection.
         */
        private fun isBlockedByPrecheck(): Boolean {
            val cooldown = _precheckCooldown.value ?: return false
            refused(PulseRefusal.Server)
            _toast.value = PulseComposeToast(cooldown, isError = true)
            Analytics.track(
                AnalyticsEvent.FormPulseComposeSubmit(
                    intent = _activeIntent.value.key,
                    result = AnalyticsResult.ERROR,
                ),
            )
            return true
        }

        // MARK: - AI assist (`POST /api/ai/draft/post-suggestion`)

        /** True while a suggestion is on its way. */
        val isSuggesting: Boolean get() = _assist.value is PulseComposeAssistState.Writing

        /** How many of the attachments a suggestion reads: pictures, not videos or PDFs. */
        val assistPhotoCount: Int
            get() = _photos.value.count { it.mimeType.startsWith("image/") }.coerceAtMost(ASSIST_MAX_PHOTOS)

        /** True when there's something to write a post from: a photo, or words in the form. */
        val assistHasMaterial: Boolean
            get() {
                if (assistPhotoCount > 0) return true
                val active = activeIntentFields()
                return ASSIST_WRITTEN_FIELDS.any { (field, _) -> field in active && trimmedValue(field).isNotEmpty() }
            }

        /**
         * Asks for the whole post from the photos, the place and what's in the form, and puts it in the form. The
         * person changes anything they like; Post asks them to check it first ("Post this?"). Mirrors iOS
         * `PulseComposeViewModel.suggestPost`.
         */
        fun suggestPost() {
            if (isEditing || isSuggesting) return
            if (!networkMonitor.isOnline.value) {
                _assist.value = PulseComposeAssistState.Failed("You're offline. Try again when you're back online.")
                return
            }
            val request = suggestionRequest()
            val stills = _photos.value.filter { it.mimeType.startsWith("image/") }.take(ASSIST_MAX_PHOTOS).map { it.data }
            _assist.value = PulseComposeAssistState.Writing
            viewModelScope.launch {
                // Each photo goes as a JPEG of at most 1600px, re-encoded without its EXIF (where and when it was taken).
                val files =
                    withContext(Dispatchers.Default) {
                        stills.mapIndexedNotNull { index, bytes ->
                            ListingPhotoProcessor.uploadData(bytes)?.let { UploadFile("photo-$index.jpg", "image/jpeg", it) }
                        }
                    }
                // Photos this phone couldn't read, and no words: there's nothing to send.
                if (stills.isNotEmpty() && files.isEmpty() && ASSIST_WRITTEN_FIELDS.none { (_, name) -> name in request }) {
                    _assist.value = PulseComposeAssistState.Failed("Couldn't read that photo. Try another one, or write a few words.")
                    return@launch
                }
                when (val result = uploadRepo.suggestPost(files, request)) {
                    is NetworkResult.Success -> {
                        applySuggestion(result.data.suggestion)
                        _assist.value = PulseComposeAssistState.Suggested(result.data.note?.trim()?.ifEmpty { null })
                        runPrecheckSuspending()
                    }
                    is NetworkResult.Failure ->
                        _assist.value = PulseComposeAssistState.Failed(result.error.readerMessage().ifBlank { ASSIST_FALLBACK })
                }
            }
        }

        /** Puts the form back as it was before the suggestion. */
        fun undoSuggestion() {
            val before = assistUndo ?: return
            _fields.value = before.fields
            _lostFoundKind.value = before.lostFoundKind
            _safetyAlertKind.value = before.safetyAlertKind
            _askCategory.value = before.askCategory
            _dealExpiresAt.value = before.dealExpiresAt
            assistUndo = null
            hasAISuggestion = false
            _assist.value = PulseComposeAssistState.Idle
            precheckDone = false
            scheduleEarlierAnswers()
        }

        /** The request's fields: the kind of post, who it goes to, what the person wrote and the place. */
        private fun suggestionRequest(): Map<String, String> {
            // "Try again" right after a suggestion starts over from what the person wrote, not from the suggestion.
            val written = assistUndo?.fields ?: _fields.value
            val active = activeIntentFields()
            val request = mutableMapOf("postType" to effectivePostType(), "audience" to effectiveAudience())
            for ((field, name) in ASSIST_WRITTEN_FIELDS) {
                val value = written[field]?.value?.trim().orEmpty()
                if (field in active && value.isNotEmpty()) request[name] = value
            }
            assistPlace()?.let { (name, address) ->
                request["place"] = name
                address?.let { request["placeAddress"] = it }
            }
            return request
        }

        /**
         * The place the post is about, for the suggestion: a tagged venue with its address, or the area it's posted to
         * ("Camas, WA"). A tagged street address or a home's address never goes: it could be someone's home.
         */
        private fun assistPlace(): Pair<String, String?>? {
            val tag = _selectedPlaceTag.value
            if (tag != null && tag.kind != "address") return tag.name to tag.address?.trim()?.ifEmpty { null }
            val label = postingTarget?.takeIf { it.isPlaceTarget }?.displayLabel?.trim().orEmpty()
            return if (label.isEmpty() || label.any { it.isDigit() }) null else label to null
        }

        /**
         * Fills the form from a suggestion. The title and the text are replaced; a venue, business, place or date the
         * person already filled in stays; the choices (lost or found, the kind of heads-up, the category, when a deal
         * ends) follow the suggestion. Undo puts it all back.
         */
        @Suppress("CyclomaticComplexMethod")
        private fun applySuggestion(suggestion: AIPostSuggestionDto) {
            if (assistUndo == null) {
                assistUndo =
                    PulseComposeAssistSnapshot(
                        fields = _fields.value,
                        lostFoundKind = _lostFoundKind.value,
                        safetyAlertKind = _safetyAlertKind.value,
                        askCategory = _askCategory.value,
                        dealExpiresAt = _dealExpiresAt.value,
                    )
            }
            isApplyingSuggestion = true
            val active = activeIntentFields()

            fun fill(
                field: PulseComposeField,
                value: String?,
                replacing: Boolean = false,
            ) {
                val text = value?.trim().orEmpty()
                if (field !in active || text.isEmpty() || (!replacing && trimmedValue(field).isNotEmpty())) return
                update(field, text)
            }
            fill(PulseComposeField.Title, suggestion.title, replacing = true)
            fill(PulseComposeField.Body, suggestion.body, replacing = true)
            fill(PulseComposeField.RecommendBusiness, suggestion.businessName)
            fill(PulseComposeField.DealBusinessName, suggestion.businessName)
            fill(PulseComposeField.EventLocation, suggestion.eventVenue)
            // The event fields hold the pickers' local wall clock, `yyyy-MM-dd HH:mm`.
            fill(PulseComposeField.EventDate, suggestion.eventDate?.replace('T', ' '))
            fill(PulseComposeField.EventEndDate, suggestion.eventEndDate?.replace('T', ' '))
            fill(PulseComposeField.LostLastSeenLocation, suggestion.lastSeenLocation)
            fill(PulseComposeField.LostLastSeenDate, suggestion.lastSeenDate)
            if (_activeIntent.value == PulseComposeIntent.Lost) {
                PulseLostFoundKind.entries.firstOrNull { it.key == suggestion.lostFoundType }?.let { _lostFoundKind.value = it }
            }
            if (effectivePostType() == "alert") {
                suggestion.safetyAlertKind?.let(PulseSafetyAlertKind::fromKey)?.let { _safetyAlertKind.value = it }
            }
            if (_activeIntent.value == PulseComposeIntent.Ask) {
                PulseAskCategory.entries.firstOrNull { it.key == suggestion.askCategory }?.let { _askCategory.value = it }
            }
            if (effectivePostType() == "deal") {
                suggestion.dealExpiresAt?.let { PulseComposeDraftFields.localEnd(it) }?.let { _dealExpiresAt.value = it }
            }
            isApplyingSuggestion = false
            hasAISuggestion = true
        }

        /**
         * A new post with words the AI suggested asks "Post this?" once per draft, so the person checks what goes out
         * under their name. True when it is asking.
         */
        private fun needsAIConfirmation(): Boolean {
            if (!hasAISuggestion || isEditing) return false
            val draft = postCheckDraft(buildRequest())
            if (draft == aiConfirmedDraft) return false
            _aiPostConfirmation.value =
                if (effectiveAudience() == "connections") {
                    "Pantopus AI wrote parts of this post. Check that it's right before your connections see it."
                } else {
                    "Pantopus AI wrote parts of this post. Check that it's right before others see it."
                }
            return true
        }

        /** "Post" on "Post this?": posts this draft as it is. */
        fun confirmAIPost() {
            aiConfirmedDraft = postCheckDraft(buildRequest())
            _aiPostConfirmation.value = null
            submit()
        }

        /** "Keep editing" on "Post this?": back to the composer. */
        fun keepEditingAIPost() {
            _aiPostConfirmation.value = null
        }

        /**
         * Re-request a device fix right before submit so the GPS payload
         * is fresh. Best-effort with a short timeout — pick-time
         * coordinates remain the fallback.
         */
        private suspend fun refreshGpsFixIfNeeded() {
            if (postingTarget !is PulsePostingTarget.CurrentLocation) return
            freshGpsFix = locationProvider.requestCurrent(timeoutMillis = GPS_REFRESH_TIMEOUT_MS)
        }

        private suspend fun handleCreate() {
            val request = buildRequest()
            val authorId = businessAuthorId
            // C2 — "Post as this business": same body, business route.
            val createResult =
                if (authorId != null) {
                    businessPosts.createBusinessPost(authorId, request)
                } else {
                    repo.createPost(request.copy(clientRequestId = createCommandId))
                }
            when (val result = createResult) {
                is NetworkResult.Success -> {
                    val postId = result.data.post?.id ?: result.data.postId
                    if (postId.isNullOrBlank()) {
                        refused(PulseRefusal.Server)
                        val message = "Post could not be confirmed. Try again."
                        _state.value = PulseComposeUiState.Error(message)
                        _toast.value = PulseComposeToast(message, isError = true)
                        return
                    }
                    _presses.tryEmit(PulsePress.Sent)
                    val created = createdPost(postId, request)
                    val (toastText, toastError) = uploadPhotosIfNeeded(postId, isEditing = false)
                    if (toastError) {
                        createdAwaitingMedia = created
                        // Creation succeeded: retain the draft and retry through the existing edit path.
                        // Repeating create would reject edits to the already-saved draft.
                        editingPostId = postId
                        savedStateHandle[POST_ID_KEY] = postId
                        savedAudienceLabel =
                            PulseComposeVisibility.entries.firstOrNull { it.key == request.visibility }?.label
                                ?: PulseAnnounceAudience.entries.firstOrNull { it.backendVisibility == request.visibility }?.label
                                ?: "original audience"
                        _state.value = PulseComposeUiState.Error(toastText)
                        _toast.value = PulseComposeToast(toastText, isError = true)
                        postsRefresh.notifyPostsDidChange()
                        return
                    }
                    _state.value = PulseComposeUiState.Success(postId = postId)
                    // A Connections post isn't in the Nearby feed (nor, being yours, in Connections): say where it went.
                    val successText = if (request.visibility == "connections") "Posted to your connections" else toastText
                    // Made from Pulse, it says so there, once.
                    if (!created.fromPulse) _toast.value = PulseComposeToast(successText, isError = toastError)
                    _shouldDismiss.value = true
                    postsRefresh.notifyPostCreated(created)
                    Analytics.track(
                        AnalyticsEvent.FormPulseComposeSubmit(
                            intent = _activeIntent.value.key,
                            result = AnalyticsResult.SUCCESS,
                        ),
                    )
                }
                is NetworkResult.Failure -> {
                    refused(if (_eligibilityWarning.value != null) PulseRefusal.Place else PulseRefusal.Server)
                    // A made-up-name refusal's sentence shows as it is; PEN_NAME_NEEDED opens the name screen.
                    val refusal = PenNameRefusal.from(result.error)
                    if (refusal?.code == PenNameRefusal.NEEDED) _penNameNeeded.value = true
                    _penNameRefusal.value = refusal?.message
                    val message =
                        if (refusal != null) {
                            refusal.message
                        } else if (request.quotedPostId != null && result.error == NetworkError.NotFound) {
                            // 404 QUOTED_POST_UNAVAILABLE: the quoted post went away while this was being written.
                            _quotedPost.value = PulseQuotedCard.Unavailable
                            PulsePostCopy.QUOTED_GONE
                        } else {
                            result.error.message.ifBlank { "Couldn't post. Try again." }
                        }
                    _state.value = PulseComposeUiState.Error(message)
                    _toast.value = PulseComposeToast(message, isError = true)
                    Analytics.track(
                        AnalyticsEvent.FormPulseComposeSubmit(
                            intent = _activeIntent.value.key,
                            result = AnalyticsResult.ERROR,
                        ),
                    )
                }
            }
        }

        /** What the rest of the app hears about the post just made. */
        private fun createdPost(
            postId: String,
            request: PostCreateRequest,
        ): PulsePostsRefreshNotifier.CreatedPost =
            PulsePostsRefreshNotifier.CreatedPost(
                postId = postId,
                latitude = request.latitude ?: request.gpsLatitude,
                longitude = request.longitude ?: request.gpsLongitude,
                toConnections = request.visibility == "connections",
                // A repost with the person's own words stays as reposts are.
                fromPulse = fromPulse && request.quotedPostId == null,
            )

        private suspend fun handleUpdate(postId: String) {
            when (val result = repo.updatePost(postId, buildUpdateRequest())) {
                is NetworkResult.Success -> {
                    val resolvedId = result.data.postId ?: postId
                    val (toastText, toastError) = uploadPhotosIfNeeded(resolvedId, isEditing = true)
                    if (toastError) {
                        _state.value = PulseComposeUiState.Error(toastText)
                        _toast.value = PulseComposeToast(toastText, isError = true)
                        postsRefresh.notifyPostsDidChange()
                        return
                    }
                    _state.value = PulseComposeUiState.Success(postId = resolvedId)
                    val created = createdAwaitingMedia
                    createdAwaitingMedia = null
                    if (created?.fromPulse != true) _toast.value = PulseComposeToast(toastText, isError = toastError)
                    _shouldDismiss.value = true
                    if (created != null) postsRefresh.notifyPostCreated(created) else postsRefresh.notifyPostEdited()
                    Analytics.track(
                        AnalyticsEvent.FormPulseComposeSubmit(
                            intent = _activeIntent.value.key,
                            result = AnalyticsResult.SUCCESS,
                        ),
                    )
                }
                is NetworkResult.Failure -> {
                    val message =
                        PenNameRefusal.from(result.error)?.message ?: result.error.message.ifBlank { "Couldn't save. Try again." }
                    _state.value = PulseComposeUiState.Error(message)
                    _toast.value = PulseComposeToast(message, isError = true)
                    Analytics.track(
                        AnalyticsEvent.FormPulseComposeSubmit(
                            intent = _activeIntent.value.key,
                            result = AnalyticsResult.ERROR,
                        ),
                    )
                }
            }
        }

        // MARK: - Edit-mode prefill

        /**
         * Fetch the post being edited and seed every field + selector from
         * the wire payload. Idempotent — safe to call again from the retry
         * CTA when the first attempt failed.
         */
        fun loadForEdit() {
            val editingId = editingPostId ?: return
            loadForEditJob?.cancel()
            _prefillState.value = PulseComposePrefillState.Loading
            loadForEditJob =
                viewModelScope.launch {
                    when (val result = repo.detail(editingId)) {
                        is NetworkResult.Success -> {
                            applyPrefill(result.data.post)
                            _prefillState.value = PulseComposePrefillState.Ready
                        }
                        is NetworkResult.Failure -> {
                            val message = result.error.message.ifBlank { "Couldn't load this post. Try again." }
                            _prefillState.value = PulseComposePrefillState.Error(message)
                        }
                    }
                }
        }

        /** Seed every field + selector from the saved post + rebaseline. */
        @Suppress("CyclomaticComplexMethod", "LongMethod")
        private fun applyPrefill(post: PostDetailDto) {
            // Editing a made-up-name post changes its words only; the composer keeps its name's look.
            _penName.value =
                post.penNameId?.let { id ->
                    val author = post.author ?: post.creator
                    PenNameDto(id = id, name = author?.displayName.orEmpty(), avatarUrl = author?.avatarUrl)
                }
            composePurpose = PulseComposePurpose.entries.firstOrNull { it.postType == post.postType }
            editedKindName = pulseKindName(post.postType, post.isPlanPost)
            val intent = composePurpose?.legacyIntent ?: PulseComposeIntent.fromFeedIntent(PulseIntent.fromPostType(post.postType))
            if (composePurpose == PulseComposePurpose.HeadsUp) {
                _safetyAlertKind.value = post.safetyAlertKind?.let(PulseSafetyAlertKind::fromKey)
                baselineSafetyAlertKind = _safetyAlertKind.value
            }
            if (post.postType == "deal") {
                seedField(PulseComposeField.DealBusinessName, post.dealBusinessName.orEmpty())
                _dealExpiresAt.value = PlanFormat.instant(post.dealExpiresAt)?.atOffset(java.time.ZoneOffset.UTC)?.toLocalDateTime()
                baselineDealExpiresAt = _dealExpiresAt.value
            }
            _activeIntent.value = intent
            // Web's default "general" posts have no title and open on the Announcement form.
            titleOptional = post.title.isNullOrBlank()
            savedAudienceLabel =
                PulseComposeVisibility.entries.firstOrNull { it.key == post.visibility }?.label
                    ?: PulseAnnounceAudience.entries.firstOrNull { it.backendVisibility == post.visibility }?.label
                    ?: "original audience"

            // Visibility — fall back to the current selection when the
            // wire value isn't one of the form's three options.
            post.visibility
                ?.let { raw -> PulseComposeVisibility.entries.firstOrNull { it.key == raw } }
                ?.let { _visibility.value = it }
            baselineVisibility = _visibility.value

            // Identity is fixed at create time (updatePostSchema has no
            // `postAs`). The signed-in user is still the post's creator,
            // so we keep the form's selection as-is.
            baselineIdentity = _identity.value

            when (intent) {
                PulseComposeIntent.Ask -> {
                    seedField(PulseComposeField.Title, post.title.orEmpty())
                    seedField(PulseComposeField.Body, post.content)
                    // The post's own category, or none: an Ask posted without one doesn't show the create default.
                    _askCategory.value =
                        post.serviceCategory?.let { raw -> PulseAskCategory.entries.firstOrNull { it.key == raw } }
                    baselineAskCategory = _askCategory.value
                }
                PulseComposeIntent.Recommend -> {
                    val (stars, body) = unwrapRecommendBody(post.content)
                    _recommendRating.value = stars ?: 0
                    seedField(PulseComposeField.Body, body)
                    seedField(PulseComposeField.RecommendBusiness, post.dealBusinessName.orEmpty())
                    baselineRecommendRating = _recommendRating.value
                }
                PulseComposeIntent.Event -> {
                    seedField(PulseComposeField.Title, post.title.orEmpty())
                    seedField(PulseComposeField.Body, post.content)
                    seedField(PulseComposeField.EventDate, formatEventDateForPicker(post.eventDate))
                    seedField(PulseComposeField.EventEndDate, formatEventDateForPicker(post.eventEndDate))
                    seedField(PulseComposeField.EventLocation, post.eventVenue.orEmpty())
                }
                PulseComposeIntent.Lost -> {
                    val (lastSeen, body) = unwrapLostBody(post.content)
                    val (location, lastSeenDate) = splitLastSeenLine(lastSeen.orEmpty())
                    seedField(PulseComposeField.Body, body)
                    seedField(PulseComposeField.LostLastSeenLocation, location)
                    seedField(PulseComposeField.LostLastSeenDate, lastSeenDate)
                    post.lostFoundType
                        ?.let { raw -> PulseLostFoundKind.entries.firstOrNull { it.key == raw } }
                        ?.let { _lostFoundKind.value = it }
                    baselineLostFoundKind = _lostFoundKind.value
                    // The saved contact ("dm", "comment", "phone" or "phone|<digits>"), shown read-only: the edit
                    // can't store a phone number. A post saved without one reads as Direct message, as on the web.
                    val savedContact = post.lostFoundContactPref.orEmpty()
                    _lostFoundContactPref.value =
                        PulseLostFoundContactPref.entries.firstOrNull { it.key == savedContact.substringBefore('|') }
                            ?: PulseLostFoundContactPref.Dm
                    baselineLostFoundContactPref = _lostFoundContactPref.value
                    val savedNumber = savedContact.substringAfter('|', missingDelimiterValue = "")
                    seedField(
                        PulseComposeField.ContactPhone,
                        savedNumber.takeIf { _lostFoundContactPref.value == PulseLostFoundContactPref.Phone }.orEmpty(),
                    )
                }
                PulseComposeIntent.Announce -> {
                    seedField(PulseComposeField.Title, post.title.orEmpty())
                    seedField(PulseComposeField.Body, post.content)
                    post.visibility
                        ?.let { raw -> PulseAnnounceAudience.entries.firstOrNull { it.key == raw } }
                        ?.let { _announceAudience.value = it }
                    baselineAnnounceAudience = _announceAudience.value
                }
            }
        }

        private fun seedField(
            field: PulseComposeField,
            value: String,
        ) {
            val map = _fields.value.toMutableMap()
            map[field] = FormFieldState(id = field.key, value = value, originalValue = value)
            _fields.value = map
        }

        /**
         * Reverse of `composeRecommendBody`: splits "★★★☆☆ · <place>\n\n<body>"
         * back into a star count + body (the place comes back from `dealBusinessName`). Returns (null, raw) when the
         * row is missing so the saved text is preserved verbatim.
         */
        private fun unwrapRecommendBody(raw: String): Pair<Int?, String> {
            val firstLine = raw.lineSequence().firstOrNull() ?: raw
            val filled = firstLine.count { it == '★' }
            val empty = firstLine.count { it == '☆' }
            if (filled + empty == 5 && firstLine.isNotEmpty()) {
                val remainder = raw.removePrefix(firstLine).trimStart('\n')
                return filled to remainder
            }
            return null to raw
        }

        /**
         * Reverse of `prefixLastSeen`: splits "Last seen: <loc>\n\n<body>"
         * back into (location, body). Returns (null, raw) when the prefix
         * is missing.
         */
        private fun unwrapLostBody(raw: String): Pair<String?, String> {
            val prefix = "Last seen: "
            if (!raw.startsWith(prefix)) return null to raw
            val afterPrefix = raw.removePrefix(prefix)
            val newlineIdx = afterPrefix.indexOf('\n')
            if (newlineIdx < 0) return afterPrefix to ""
            val location = afterPrefix.substring(0, newlineIdx)
            val body = afterPrefix.substring(newlineIdx).trimStart('\n')
            return location to body
        }

        /**
         * Splits the Last seen line `prefixLastSeen` wrote, "<loc> · <date>", into the
         * location and the picker's `yyyy-MM-dd`. A last part that isn't a date in this
         * phone's locale (an older post, or another locale's) stays in the location.
         */
        private fun splitLastSeenLine(line: String): Pair<String, String> {
            val lastPart = line.substringAfterLast(LAST_SEEN_SEPARATOR)
            val day = runCatching { LocalDate.parse(lastPart, lastSeenDayFormatter()) }.getOrNull() ?: return line to ""
            return line.substringBeforeLast(LAST_SEEN_SEPARATOR, missingDelimiterValue = "") to day.toString()
        }

        /**
         * Convert an ISO-8601 wire date into the `yyyy-MM-dd HH:mm` shape
         * the Event date picker emits. Returns "" when the wire value is
         * missing, and an unreadable one unchanged. The API sends
         * `…+00:00`, which `Instant.parse` refuses before Android 14.
         */
        private fun formatEventDateForPicker(raw: String?): String {
            if (raw.isNullOrEmpty()) return ""
            val instant =
                runCatching {
                    java.time.OffsetDateTime
                        .parse(raw)
                        .toInstant()
                }.getOrNull() ?: return raw
            val dt = instant.atZone(java.time.ZoneOffset.UTC).toLocalDateTime()
            return "%04d-%02d-%02d %02d:%02d".format(
                dt.year,
                dt.monthValue,
                dt.dayOfMonth,
                dt.hour,
                dt.minute,
            )
        }

        /**
         * Build the `PATCH /api/posts/:id` body from the active intent's
         * field values + selectors. Only the keys `updatePostSchema`
         * accepts make it onto the wire.
         */
        fun buildUpdateRequest(): PostUpdateRequest {
            val bodyValue = trimmedValue(PulseComposeField.Body)
            val titleValue = trimmedValue(PulseComposeField.Title)
            val intent = _activeIntent.value
            // The audience is fixed after posting, like identity: an edit never sends visibility
            // (updatePostSchema refuses "connections" and can't move a post's audience).
            return when (intent) {
                PulseComposeIntent.Ask ->
                    PostUpdateRequest(
                        content = bodyValue,
                        title = titleValue.ifEmpty { null },
                        // Only a category the author picked: a post without one isn't given the default.
                        serviceCategory = _askCategory.value?.takeIf { it != baselineAskCategory }?.key,
                    )
                PulseComposeIntent.Recommend -> {
                    val business = trimmedValue(PulseComposeField.RecommendBusiness)
                    PostUpdateRequest(
                        content = composeRecommendBody(_recommendRating.value, business, bodyValue),
                        dealBusinessName = business.ifEmpty { null },
                    )
                }
                PulseComposeIntent.Event -> {
                    val venue = trimmedValue(PulseComposeField.EventLocation)
                    val dateRaw = trimmedValue(PulseComposeField.EventDate)
                    val endRaw = trimmedValue(PulseComposeField.EventEndDate)
                    PostUpdateRequest(
                        content = bodyValue,
                        title = titleValue.ifEmpty { null },
                        eventDate = dateRaw.ifEmpty { null }?.let { isoDateTime(it) },
                        eventEndDate = endRaw.ifEmpty { null }?.let { isoDateTime(it) },
                        // A cleared End field removes the saved end.
                        clearEventEndDate = endRaw.isEmpty() && _fields.value[PulseComposeField.EventEndDate]?.isDirty == true,
                        eventVenue = venue.ifEmpty { null },
                    )
                }
                PulseComposeIntent.Lost -> {
                    val lastSeen = trimmedValue(PulseComposeField.LostLastSeenLocation)
                    PostUpdateRequest(
                        content = prefixLastSeen(bodyValue, lastSeen, trimmedValue(PulseComposeField.LostLastSeenDate)),
                        lostFoundType = _lostFoundKind.value.key,
                    )
                }
                PulseComposeIntent.Announce ->
                    PostUpdateRequest(
                        content = bodyValue,
                        title = titleValue.ifEmpty { null },
                        dealBusinessName =
                            if (composePurpose == PulseComposePurpose.Deal) trimmedValue(PulseComposeField.DealBusinessName) else null,
                        dealExpiresAt =
                            if (composePurpose == PulseComposePurpose.Deal && _dealExpiresAt.value != baselineDealExpiresAt) {
                                _dealExpiresAt.value?.let { "${it.toLocalDate()}T00:00:00Z" }
                            } else {
                                null
                            },
                        safetyAlertKind =
                            if (composePurpose == PulseComposePurpose.HeadsUp && _safetyAlertKind.value != baselineSafetyAlertKind) {
                                _safetyAlertKind.value?.key
                            } else {
                                null
                            },
                    )
            }
        }

        // MARK: - Request assembly

        /** Compose the `POST /api/posts` body from active-intent state. */
        @Suppress("LongMethod")
        fun buildRequest(): PostCreateRequest {
            val bodyValue = trimmedValue(PulseComposeField.Body)
            val titleValue = trimmedValue(PulseComposeField.Title)
            val intent = _activeIntent.value
            val postType = effectivePostType()
            val purposeTag = effectivePurpose()
            val vis = effectiveVisibility()
            val audience = effectiveAudience()
            val postAs = postingTarget?.postAs ?: _identity.value.postAs

            val base =
                when (intent) {
                    PulseComposeIntent.Ask ->
                        PostCreateRequest(
                            content = bodyValue,
                            title = titleValue.ifEmpty { null },
                            postType = postType,
                            visibility = vis,
                            postAs = postAs,
                            serviceCategory = _askCategory.value?.key,
                            audience = audience,
                            purpose = purposeTag,
                        )
                    PulseComposeIntent.Recommend -> {
                        val business = trimmedValue(PulseComposeField.RecommendBusiness)
                        PostCreateRequest(
                            content = composeRecommendBody(_recommendRating.value, business, bodyValue),
                            postType = postType,
                            visibility = vis,
                            postAs = postAs,
                            businessName = business.ifEmpty { null },
                            audience = audience,
                            purpose = purposeTag,
                        )
                    }
                    PulseComposeIntent.Event -> {
                        val venue = trimmedValue(PulseComposeField.EventLocation)
                        val dateRaw = trimmedValue(PulseComposeField.EventDate)
                        val endRaw = trimmedValue(PulseComposeField.EventEndDate)
                        PostCreateRequest(
                            content = bodyValue,
                            title = titleValue.ifEmpty { null },
                            postType = postType,
                            visibility = vis,
                            postAs = postAs,
                            eventDate = dateRaw.ifEmpty { null }?.let { isoDateTime(it) },
                            eventEndDate = endRaw.ifEmpty { null }?.let { isoDateTime(it) },
                            eventVenue = venue.ifEmpty { null },
                            audience = audience,
                            purpose = purposeTag,
                        )
                    }
                    PulseComposeIntent.Lost -> {
                        val lastSeen = trimmedValue(PulseComposeField.LostLastSeenLocation)
                        val phone = trimmedValue(PulseComposeField.ContactPhone)
                        PostCreateRequest(
                            content = prefixLastSeen(bodyValue, lastSeen, trimmedValue(PulseComposeField.LostLastSeenDate)),
                            postType = postType,
                            visibility = vis,
                            postAs = postAs,
                            lostFoundType = _lostFoundKind.value.key,
                            contactPref = _lostFoundContactPref.value.key,
                            contactPhone =
                                if (_lostFoundContactPref.value == PulseLostFoundContactPref.Phone && phone.isNotEmpty()) {
                                    phone
                                } else {
                                    null
                                },
                            audience = audience,
                            purpose = purposeTag,
                        )
                    }
                    PulseComposeIntent.Announce -> {
                        // Flow mode: the "Who can see this" radio governs
                        // visibility. Legacy single-screen mode keeps the
                        // announce-audience chips.
                        val announceVis = if (isFlowMode) vis else _announceAudience.value.backendVisibility
                        val dealBusiness = trimmedValue(PulseComposeField.DealBusinessName)
                        val isDeal = postType == "deal"
                        PostCreateRequest(
                            content = bodyValue,
                            title = titleValue.ifEmpty { null },
                            postType = postType,
                            visibility = announceVis,
                            postAs = postAs,
                            audience = audience,
                            purpose = purposeTag,
                            safetyAlertKind =
                                if (postType == "alert") {
                                    _safetyAlertKind.value?.key
                                } else {
                                    null
                                },
                            dealExpiresAt = if (isDeal) _dealExpiresAt.value?.let { "${it.toLocalDate()}T00:00:00Z" } else null,
                            businessName = if (isDeal && dealBusiness.isNotEmpty()) dealBusiness else null,
                        )
                    }
                }
            // "Repost with your words": the post it quotes (a new post only; [quotedPostId] is null on an edit).
            val request = withMediaLocations(applyPlaceTag(mergeTargetContext(base))).copy(quotedPostId = quotedPostId)
            return underPenName(request)
        }

        /**
         * A post under the made-up name (contract "Writing"): `postAs: "pen_name"`, people nearby, a place's point, and
         * nothing that could say who or where the writer is: no home, no business, no place tag, no attachments' places,
         * no quote. The server floats it over its area.
         */
        private fun underPenName(request: PostCreateRequest): PostCreateRequest {
            if (_penName.value == null) return request
            return request.copy(
                postAs = PEN_NAME_POST_AS,
                visibility = PulseComposeVisibility.Neighbors.key,
                audience = "nearby",
                homeId = null,
                businessId = null,
                locationName = null,
                locationAddress = null,
                geocodeProvider = null,
                geocodeAccuracy = null,
                geocodePlaceId = null,
                mediaLocations = null,
                mediaUrls = null,
                quotedPostId = null,
                crossPostToConnections = null,
                showOnProfile = null,
                profileVisibilityScope = null,
            )
        }

        /** A Place post carries where its attachments were taken: evidence that the author was there, like the GPS fix. */
        private fun withMediaLocations(request: PostCreateRequest): PostCreateRequest {
            val media = draftMediaLocations()
            val placePost = !isBusinessAuthored && effectiveAudience() == "nearby"
            return if (placePost && media.isNotEmpty()) request.copy(mediaLocations = media) else request
        }

        private fun effectivePostType(): String {
            composePurpose?.postType?.let { return it }
            if (postingTarget?.isNetworkTarget == true) return "general"
            return _activeIntent.value.postType
        }

        private fun effectivePurpose(): String? {
            composePurpose?.apiPurpose?.let { return it }
            if (postingTarget?.isNetworkTarget == true) return null
            return _activeIntent.value.purpose
        }

        private fun effectiveVisibility(): String {
            if (postingTarget?.isNetworkTarget == true) return PulseComposeVisibility.Connections.key
            return _visibility.value.key
        }

        private fun effectiveAudience(): String {
            if (postingTarget?.isNetworkTarget == true) return "connections"
            // Place target with the "Connections" radio selected — the post
            // should reach the network, not the neighborhood.
            if (isFlowMode && _visibility.value == PulseComposeVisibility.Connections) return "connections"
            return "nearby"
        }

        private data class GpsFields(
            val timestamp: String?,
            val latitude: Double?,
            val longitude: Double?,
        )

        private fun gpsFields(target: PulsePostingTarget): GpsFields {
            if (target !is PulsePostingTarget.CurrentLocation) return GpsFields(null, null, null)
            // Prefer the device fix captured at submit time; fall back to
            // the coordinates resolved when the target was picked.
            val fix = freshGpsFix
            return GpsFields(
                timestamp = java.time.Instant.now().truncatedTo(java.time.temporal.ChronoUnit.SECONDS).toString(),
                latitude = fix?.latitude ?: target.lat,
                longitude = fix?.longitude ?: target.lng,
            )
        }

        private fun mergeTargetContext(base: PostCreateRequest): PostCreateRequest {
            val target = postingTarget ?: return base
            val gps = gpsFields(target)
            return base.copy(
                latitude = target.targetLatitude,
                longitude = target.targetLongitude,
                locationName = if (target.isPlaceTarget) target.displayLabel else null,
                homeId = target.targetHomeId,
                gpsTimestamp = gps.timestamp,
                gpsLatitude = gps.latitude,
                gpsLongitude = gps.longitude,
            )
        }

        /**
         * Instagram-style venue tag — applied as the LAST build step so an
         * explicit pick wins over the flow-target context
         * ([mergeTargetContext] overwrites location fields wholesale). The
         * `gps*` attestation fields are deliberately untouched: they attest
         * the device fix, not the tagged venue.
         */
        private fun applyPlaceTag(request: PostCreateRequest): PostCreateRequest {
            val tag = _selectedPlaceTag.value ?: return request
            return request.copy(
                latitude = tag.latitude,
                longitude = tag.longitude,
                locationName = tag.name,
                locationAddress = tag.address,
                geocodeProvider = "mapbox",
                geocodeAccuracy = tag.kind,
                geocodePlaceId = tag.placeId,
            )
        }

        private fun trimmedValue(field: PulseComposeField): String = (_fields.value[field]?.value ?: "").trim()

        private fun composeRecommendBody(
            stars: Int,
            business: String,
            body: String,
        ): String {
            // An unrated saved recommendation stays unrated until the author chooses stars.
            if (stars == 0) return body
            val clamped = stars.coerceIn(1, 5)
            // The place is what a recommendation is about, and no card shows the separate
            // business field, so its name rides on the rating line.
            val stars = "★".repeat(clamped) + "☆".repeat(5 - clamped)
            val row = if (business.isEmpty()) stars else "$stars · $business"
            return if (body.isEmpty()) row else "$row\n\n$body"
        }

        /**
         * "Last seen: <loc> · <date>\n\n<body>", the date in the poster's own
         * locale. [date] is the picker's `yyyy-MM-dd`; an empty one leaves just the place.
         */
        private fun prefixLastSeen(
            body: String,
            location: String,
            date: String,
        ): String {
            val day = runCatching { LocalDate.parse(date).format(lastSeenDayFormatter()) }.getOrNull()
            val line = listOf(location, day.orEmpty()).filter { it.isNotEmpty() }.joinToString(LAST_SEEN_SEPARATOR)
            return if (line.isEmpty()) body else "Last seen: $line\n\n$body"
        }

        /** The day as the post shows it, in the poster's own locale ("Oct 20, 2026"). */
        private fun lastSeenDayFormatter(): DateTimeFormatter =
            DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM).withLocale(Locale.getDefault())

        /**
         * Normalize an event date to ISO-8601. Accepts the picker-emitted
         * `yyyy-MM-dd HH:mm` shape (treated as UTC, mirroring iOS) and
         * plain `yyyy-MM-dd` (treated as 09:00 UTC). Returns the raw
         * string unchanged when it already carries a `T` separator.
         */
        private fun isoDateTime(raw: String): String {
            if (raw.contains('T')) return raw
            if (PICKER_DATE_TIME_PATTERN.matches(raw)) return raw.replaceFirst(" ", "T") + ":00Z"
            return "${raw}T09:00:00Z"
        }

        /**
         * A drafted event time as its field shows it: the draft's moment on this phone's wall clock, as the pickers
         * write it (`yyyy-MM-dd HH:mm`), or just the day for a date without a time; null when unreadable. It posts
         * like a pick, through [isoDateTime]: "10:00 AM" goes out as `…T10:00:00Z`, which `pulseEventDetails` reads
         * back as 10:00 AM, as every composer posts an event's time. The drafted instant itself would show shifted by
         * the zone's offset.
         */
        private fun draftTimeShown(raw: String): String? =
            PulseComposeDraftFields.localTime(raw)?.let { time ->
                if (time.instant == null) time.local.toLocalDate().toString() else pickerDateTime(time.local)
            }

        /** The `yyyy-MM-dd HH:mm` shape the date-and-time pickers write. */
        private fun pickerDateTime(value: LocalDateTime): String =
            "%04d-%02d-%02d %02d:%02d".format(value.year, value.monthValue, value.dayOfMonth, value.hour, value.minute)

        // A post not sent yet stays on the phone ([PulseUnsentPost]).

        /** A new post opened on its words, with nothing filled in for it: what is typed is kept until it goes out. */
        private var keepsUnsent =
            opensOnWords && prefillTitle.isNullOrBlank() && prefillBody.isNullOrBlank() && prefillDraft == null

        init {
            if (keepsUnsent) {
                PulseUnsentPostStore.read()?.let(::takeUp)
                viewModelScope.launch {
                    combine(_fields, _shortPost, _visibility, _penName, _state) { _, _, _, _, _ -> unsentPost() }
                        .distinctUntilChanged()
                        .collect { PulseUnsentPostStore.save(it) }
                }
            }
        }

        /**
         * What a closed app would lose now; null with nothing typed, and once the post is made. Under the made-up name
         * nothing is kept: it would come back under the person's own.
         */
        private fun unsentPost(): PulseUnsentPost? {
            val isOver = !keepsUnsent || isEditing || _state.value is PulseComposeUiState.Success || _penName.value != null
            val typed = _fields.value.values.filter { it.value.isNotBlank() }.associate { it.id to it.value }
            if (isOver || typed.isEmpty()) return null
            return PulseUnsentPost(typed, _shortPost.value.nearbyPurpose.key, effectiveAudience() == "connections")
        }

        /** The post left unsent on this phone comes back as it was. */
        private fun takeUp(unsent: PulseUnsentPost) {
            PulseComposeField.entries.forEach { field -> unsent.typed[field.key]?.let { update(field, it) } }
            val kind = PulseComposePurpose.entries.firstOrNull { it.key == unsent.kind } ?: PulseComposePurpose.LocalUpdate
            _shortPost.update { it.copy(nearbyPurpose = kind) }
            if (unsent.toConnections) retarget(PulsePostingTarget.Connections, null) else selectPurpose(kind)
            // A headline shows only in the whole form.
            if (PulseComposeField.Title.key in unsent.typed) _shortPost.update { it.copy(isShort = false) }
        }

        /** The composer closes for good, posted or discarded: nothing is left to bring back. */
        fun dropUnsent() {
            if (!keepsUnsent) return
            keepsUnsent = false
            PulseUnsentPostStore.clear()
        }

        companion object {
            /** `postAs` for a post under the person's made-up name. */
            const val PEN_NAME_POST_AS = "pen_name"

            const val INTENT_KEY = "intent"
            const val POST_ID_KEY = "postId"

            /** Nav arg carrying a Sports-lane starter's prompt text. */
            const val PREFILL_BODY_KEY = "prefillBody"

            /** Nav arg carrying a Pantopus AI post draft's headline. */
            const val PREFILL_TITLE_KEY = "prefillTitle"

            /** Nav arg carrying a Pantopus AI post draft's type and other fields ([PulseComposeDraftFields.encode]). */
            const val PREFILL_DRAFT_FIELDS_KEY = "prefillDraft"

            /** Nav arg carrying the id of the post "Repost with your words" quotes. */
            const val QUOTED_POST_KEY = "quote"
            private const val TITLE_MAX = 255
            private const val BODY_MAX = 5000
            private const val LOCATION_MAX = 255
            private const val BUSINESS_NAME_MAX = 255
            private const val CAPACITY_MAX = 100_000
            private const val DEFAULT_RECOMMEND_RATING = 5
            private const val PHONE_MIN_DIGITS = 7
            private const val PHONE_MAX_DIGITS = 15
            private const val DEAL_DEFAULT_EXPIRY_DAYS = 7L
            private const val GPS_REFRESH_TIMEOUT_MS = 3_000L
            private const val CAMERA_FIX_TIMEOUT_MS = 15_000L
            private const val EARLIER_ANSWERS_MIN_WORDS = 3
            private const val EARLIER_ANSWERS_DEBOUNCE_MS = 600L
            private const val POST_CHECK_TIMEOUT_MS = 10_000L

            /** How many photos a suggestion reads (`postSuggestion.MAX_PHOTOS` on the server). */
            private const val ASSIST_MAX_PHOTOS = 4

            /** The typed fields a suggestion reads, with the request's name for each. */
            private val ASSIST_WRITTEN_FIELDS =
                listOf(
                    PulseComposeField.Title to "title",
                    PulseComposeField.Body to "body",
                    PulseComposeField.RecommendBusiness to "businessName",
                    PulseComposeField.DealBusinessName to "businessName",
                    PulseComposeField.EventLocation to "eventVenue",
                    PulseComposeField.LostLastSeenLocation to "lastSeenLocation",
                )
            private const val ASSIST_FALLBACK = "Couldn't write a suggestion. Try again, or write the post yourself."
            private val WHITESPACE = Regex("\\s+")
            private const val LAST_SEEN_SEPARATOR = " · "
            private val PICKER_DATE_TIME_PATTERN = Regex("""^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$""")
            private val ISO_DATE_ONLY_PATTERN = Regex("""^\d{4}-\d{2}-\d{2}$""")
        }
    }
