@file:Suppress("PackageNaming", "TooManyFunctions", "LongParameterList")

package app.pantopus.android.ui.screens.business_profile

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.businesses.BusinessCatalogBookingDto
import app.pantopus.android.data.api.models.businesses.BusinessDetailResponse
import app.pantopus.android.data.api.models.businesses.BusinessHoursDto
import app.pantopus.android.data.api.models.businesses.BusinessPublicResponse
import app.pantopus.android.data.api.models.plans.PlanDto
import app.pantopus.android.data.api.models.profile.GigReviewsResponse
import app.pantopus.android.data.api.models.profile.PublicProfileDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.businesses.BusinessBeaconEvent
import app.pantopus.android.data.businesses.BusinessBeaconSource
import app.pantopus.android.data.businesses.BusinessBeacons
import app.pantopus.android.data.businesses.BusinessPagesRepository
import app.pantopus.android.data.businesses.BusinessQuotesRepository
import app.pantopus.android.data.businesses.BusinessesRepository
import app.pantopus.android.data.paylinks.PayLinksRepository
import app.pantopus.android.data.plans.PlansRepository
import app.pantopus.android.data.profile.ProfileRepository
import app.pantopus.android.data.reviews.ReviewsRepository
import app.pantopus.android.data.scheduling.SchedulingFeatureFlags
import app.pantopus.android.ui.screens.businesses.page_blocks.BusinessPageBlock
import app.pantopus.android.ui.screens.contentdetail.GigOpenChatEvent
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.LocalDateTime
import java.util.UUID
import javax.inject.Inject

/** Nav-arg key for the business UUID. */
const val BUSINESS_PROFILE_BUSINESS_ID_KEY = "businessId"

/** RN's copy when the named page can't be resolved at all. */
private const val PAGE_MISSING_MESSAGE = "This business page does not exist or is not published."

/** RN's copy when the page resolves but has no published blocks. */
private const val PAGE_EMPTY_MESSAGE = "This business page has no published content yet."

/**
 * C4 — optional nav-arg carrying the slug from `pantopus://b/:username/:slug`
 * (RN's `?pageSlug=`). Present only on the named-page route.
 */
const val BUSINESS_PROFILE_PAGE_SLUG_KEY = "pageSlug"

/** "How was your visit?" opened the page (Wave C). */
const val BUSINESS_PROFILE_REVIEW_KEY = "review"

/** Wave F §4.1: where the page was opened from (`business_map`, `business_moment`, `pulse_reply`, `search`). */
const val BUSINESS_PROFILE_SOURCE_KEY = "source"

/** Wave D: what the page opens on to order from: one item, the bag, and a mail coupon's delivery to put on it. */
const val BUSINESS_PROFILE_ITEM_KEY = "item"
const val BUSINESS_PROFILE_BAG_KEY = "bag"

/** Saved opened the page at that item: it is marked in its place. */
const val BUSINESS_PROFILE_MARK_KEY = "mark"
const val BUSINESS_PROFILE_OFFER_KEY = "offer"

/** Wave 1: an assistant's bag and the pickup window it asked for, from its link. */
const val BUSINESS_PROFILE_PREFILL_KEY = "prefill"
const val BUSINESS_PROFILE_PICKUP_KEY = "pickupAt"

/** Contract 14: the shop's place Pantopus suggested an order for, and the price it said. */
const val BUSINESS_PROFILE_PLACE_KEY = "place"
const val BUSINESS_PROFILE_SEEN_KEY = "seen"

/** A page opened from anywhere else (a link, a notification, a list) counts as a direct open (§4.1 allowlist). */
private const val DIRECT_LINK_SOURCE = "direct_link"

/** A public page carries this many of its things; the rest are read by id. */
private const val CATALOG_PAGE = 300

/**
 * C4 — state of the named custom page the deep link asked for. [None] when
 * the profile was opened without a slug.
 */
sealed interface BusinessProfileNamedPageState {
    data object None : BusinessProfileNamedPageState

    data class Loading(
        val title: String,
    ) : BusinessProfileNamedPageState

    data class Loaded(
        val title: String,
        val description: String?,
        val blocks: List<BusinessPageBlock>,
    ) : BusinessProfileNamedPageState

    data class Failed(
        val title: String,
        val message: String,
    ) : BusinessProfileNamedPageState
}

/** The reads the page itself waits for. Reviews arrive apart from them (see [BusinessReviewsRead]). */
private class BusinessProfilePage(
    val detail: BusinessDetailResponse,
    val publicResponse: BusinessPublicResponse?,
)

/** View-model for the single-scroll Business Profile screen (A10.6). The
 *  projection lives in [BusinessProfileMapper] so the owner dashboard can
 *  reuse it verbatim. */
@HiltViewModel
class BusinessProfileViewModel
    @Inject
    constructor(
        private val businesses: BusinessesRepository,
        private val profiles: ProfileRepository,
        private val businessPages: BusinessPagesRepository,
        savedStateHandle: SavedStateHandle,
        private val plans: PlansRepository,
        private val quotes: BusinessQuotesRepository? = null,
        private val reviewNumbers: ReviewsRepository? = null,
        private val bookingFlags: SchedulingFeatureFlags = SchedulingFeatureFlags(),
        /** Who is looking, so their own reviews have nothing to report. */
        private val viewer: AuthRepository? = null,
        /** Wave F: the page's button taps, counted for the business without saying who tapped. */
        private val beacons: BusinessBeacons? = null,
        /** Whether its counter takes payments now ("Pay"). */
        private val payLinks: PayLinksRepository? = null,
    ) : ViewModel() {
        /** Wave F: where this page was opened from; its first read counts one view from there. */
        private val openedFrom: String? = BusinessBeaconSource.pageSource(savedStateHandle.get<String>(BUSINESS_PROFILE_SOURCE_KEY))?.key

        /** The page view's source: where it was opened from, else a direct open. */
        private val source: String = openedFrom ?: DIRECT_LINK_SOURCE

        /** A chat's or quote's way in (Wave F): where the page was opened from, else the business's page itself. */
        private val inquirySource: String = openedFrom ?: BusinessBeaconSource.BusinessPage.key

        /** Opened from beside something sold out at another shop: the server counts that only with its own mark. */
        private val foundElsewhere: Boolean = savedStateHandle.get<String>(BUSINESS_PROFILE_SOURCE_KEY) == "elsewhere"

        /** An order's way in (Wave D, `way_in`): where the page was opened from, else the page itself. */
        val wayIn: String
            get() =
                // A visit from mail never makes a buyer one Pantopus brought: its order is the page's own.
                if (foundElsewhere) {
                    "elsewhere"
                } else {
                    when (inquirySource) {
                        BusinessBeaconSource.MailOffer.key, BusinessBeaconSource.MailNote.key -> BusinessBeaconSource.BusinessPage.key
                        else -> inquirySource
                    }
                }

        /** The page view is counted once, on the first read; reads after it (Back, a refresh) aren't visits. */
        private var viewCounted = false

        /**
         * The business id. A `/b/:username` link opens with the username, which
         * [loadDetail] resolves to the id.
         */
        private var businessId: String =
            requireNotNull(savedStateHandle[BUSINESS_PROFILE_BUSINESS_ID_KEY]) {
                "BusinessProfileViewModel requires a '$BUSINESS_PROFILE_BUSINESS_ID_KEY' nav arg."
            }

        /** C4 — slug from `pantopus://b/:username/:slug`, when present. */
        private val pageSlug: String? =
            savedStateHandle.get<String>(BUSINESS_PROFILE_PAGE_SLUG_KEY)?.takeIf { it.isNotBlank() }

        private val _namedPage =
            MutableStateFlow<BusinessProfileNamedPageState>(
                pageSlug?.let { BusinessProfileNamedPageState.Loading(it) }
                    ?: BusinessProfileNamedPageState.None,
            )
        val namedPage: StateFlow<BusinessProfileNamedPageState> = _namedPage.asStateFlow()

        private val _state = MutableStateFlow<BusinessProfileUiState>(BusinessProfileUiState.Loading)
        val state: StateFlow<BusinessProfileUiState> = _state.asStateFlow()

        private val _actions = MutableStateFlow(BusinessProfileActions())

        /** Follow and Pay, for a customer: each appears once its own read says so. */
        val actions: StateFlow<BusinessProfileActions> = _actions.asStateFlow()

        private var actionsJob: Job? = null
        private var followJob: Job? = null

        /** Taps on Follow so far: a read begun before the last one is too old to show. */
        private var followTaps = 0

        /** How many follow it, as its follow read counts them; the stat keeps the profile's number until then. */
        private var followers: Int? = null

        private val _toastMessage = MutableStateFlow<String?>(null)
        val toastMessage: StateFlow<String?> = _toastMessage.asStateFlow()

        private val _upcomingPlans = MutableStateFlow<List<PlanDto>>(emptyList())

        /**
         * The business's upcoming plans (Plans with businesses, B6), from their own read. Empty while it loads, when
         * there are none, on a failure and for anyone without the switch: the section then isn't drawn at all.
         */
        val upcomingPlans: StateFlow<List<PlanDto>> = _upcomingPlans.asStateFlow()

        private var plansJob: Job? = null

        private val _showOverflow = MutableStateFlow(false)
        val showOverflow: StateFlow<Boolean> = _showOverflow.asStateFlow()

        private val _openChatEvents = MutableSharedFlow<GigOpenChatEvent>(extraBufferCapacity = 1)
        val openChatEvents: SharedFlow<GigOpenChatEvent> = _openChatEvents.asSharedFlow()

        private var isStartingInquiry = false

        private var loadJob: Job? = null
        private var quietJob: Job? = null
        private var page: BusinessProfilePage? = null

        private var reviewsJob: Job? = null
        private var reviews: PublicProfileDto? = null
        private var reviewsFetchedAt = 0L
        private var reviewsRead: BusinessReviewsRead = BusinessReviewsRead.Loading
        private var numbers: GigReviewsResponse? = null
        private var numbersJob: Job? = null

        /**
         * Entry and every return. Back on a loaded page, it stays as it is while its reads check for what changed
         * meanwhile: an edit saved in the page editor, a reply saved by the owner.
         */
        fun load() {
            if (_state.value is BusinessProfileUiState.Loaded) {
                refreshQuietly()
                return
            }
            refresh()
        }

        fun refresh() {
            loadJob?.cancel()
            quietJob?.cancel()
            page = null
            _state.value = BusinessProfileUiState.Loading
            loadJob = viewModelScope.launch { fetch() }
        }

        /** A review was posted from here: the page's rating and its reviews are read again, behind what it shows. */
        fun reviewPosted() {
            refreshQuietly()
            readReviews(force = true)
        }

        /** The Reviews section's retry; the rest of the page stays as it is. */
        fun retryReviews() = readReviews(force = true)

        fun dismissToast() {
            _toastMessage.value = null
        }

        fun showToast(message: String) {
            _toastMessage.value = message
        }

        fun setShowOverflow(show: Boolean) {
            _showOverflow.value = show
        }

        /** Follow, or stop following when the button says Following. One at a time. */
        fun toggleFollow() {
            if (followJob?.isActive == true) return
            val stop = _actions.value.following ?: return
            followTaps += 1
            followJob =
                viewModelScope.launch {
                    when (val result = if (stop) businesses.unfollowBusiness(businessId) else businesses.followBusiness(businessId)) {
                        is NetworkResult.Success -> {
                            val now = result.data.following
                            _actions.update { it.copy(following = now) }
                            if (now == stop) return@launch
                            followers = followers?.plus(if (now) 1 else -1)?.coerceAtLeast(0)
                            publish()
                            val name = (_state.value as? BusinessProfileUiState.Loaded)?.content?.header?.displayName ?: "this business"
                            _toastMessage.value = if (now) "Following $name" else "Stopped following $name"
                        }
                        is NetworkResult.Failure ->
                            _toastMessage.value =
                                if (stop) "Couldn't stop following. Try again." else "Couldn't follow just now. Try again."
                    }
                }
        }

        /** Whether the viewer follows it and whether its counter is open, behind the page; neither for its own team. */
        private fun readActions(payload: BusinessDetailResponse) {
            actionsJob?.cancel()
            // The business's own team sees how many follow it, without the buttons.
            val onTeam = payload.access?.hasAccess == true
            if (onTeam) _actions.value = BusinessProfileActions()
            actionsJob =
                viewModelScope.launch {
                    launch {
                        // While one is being sent, this would count from before it.
                        if (followJob?.isActive == true) return@launch
                        val taps = followTaps
                        val status = businesses.followStatus(businessId) ?: return@launch
                        // A tap meanwhile has the last word.
                        if (taps != followTaps) return@launch
                        if (!onTeam) _actions.update { it.copy(following = status.following) }
                        followers = status.followerCount
                        publish()
                    }
                    if (onTeam) return@launch
                    // The page's own answer says it; the counter is asked only where it doesn't.
                    payload.takesPayments?.let { open ->
                        _actions.update { it.copy(canPay = open && !payload.business.username.isNullOrBlank()) }
                        return@launch
                    }
                    launch {
                        val username = payload.business.username?.takeIf { it.isNotBlank() } ?: return@launch
                        val counter = payLinks?.counter(username) ?: return@launch
                        // An unread counter leaves the button as it was; one that isn't there (404) has none.
                        val known = counter is NetworkResult.Success || (counter as? NetworkResult.Failure)?.error == NetworkError.NotFound
                        if (known) _actions.update { it.copy(canPay = (counter as? NetworkResult.Success)?.data?.takesPayment == true) }
                    }
                }
        }

        /**
         * Wave F §4.1: a button on this page was tapped (Call, Directions, Message, Quote, Book), with where the page was
         * opened from. Fire-and-forget; never
         * for the business's own team, whom the server would drop anyway.
         */
        fun tapped(event: BusinessBeaconEvent) {
            val loaded = _state.value as? BusinessProfileUiState.Loaded ?: return
            if (loaded.content.viewerOnTeam) return
            beacons?.send(businessId, event, BusinessBeaconSource.pageSource(openedFrom) ?: BusinessBeaconSource.BusinessPage)
        }

        /**
         * Contact dock — `POST /api/businesses/:id/inbox/start`, then emit a
         * one-shot chat open event. Mirrors RN/web `startBusinessInquiry`.
         */
        fun startInquiry() {
            val loaded = _state.value as? BusinessProfileUiState.Loaded ?: return
            if (isStartingInquiry) return
            isStartingInquiry = true
            val name = loaded.content.header.displayName
            val handle = loaded.content.header.handle
            val subject =
                if (!handle.isNullOrEmpty()) {
                    "Inquiry for @${handle.trimStart('@')}"
                } else {
                    "Inquiry for $name"
                }
            viewModelScope.launch {
                // Where the person found the page is their way in, should they become a customer (Wave F).
                when (val result = businesses.startInquiry(businessId, subject, source = inquirySource)) {
                    is NetworkResult.Success -> {
                        _openChatEvents.emit(
                            GigOpenChatEvent(
                                roomId = result.data.roomId,
                                displayName = name,
                                initials = initialsFromName(name),
                                verified = loaded.content.header.isVerified,
                            ),
                        )
                    }
                    is NetworkResult.Failure -> {
                        _toastMessage.value = refusalMessage(result.error)
                    }
                }
                isStartingInquiry = false
            }
        }

        /**
         * "Ask for a quote" (Wave C), about one service when its button was tapped: the chat with the business, with the
         * server's words in its message box, unsent.
         */
        fun askForQuote(serviceId: String?) {
            val loaded = _state.value as? BusinessProfileUiState.Loaded ?: return
            val repo = quotes ?: return
            if (isStartingInquiry) return
            isStartingInquiry = true
            val name = loaded.content.header.displayName
            viewModelScope.launch {
                when (val result = repo.ask(businessId, subject = "Quote from $name", catalogItemId = serviceId, source = inquirySource)) {
                    is NetworkResult.Success ->
                        _openChatEvents.emit(
                            GigOpenChatEvent(
                                roomId = result.data.roomId,
                                displayName = name,
                                initials = initialsFromName(name),
                                verified = loaded.content.header.isVerified,
                                draftText = result.data.draftText?.takeIf { it.isNotBlank() },
                            ),
                        )
                    is NetworkResult.Failure -> _toastMessage.value = refusalMessage(result.error)
                }
                isStartingInquiry = false
            }
        }

        /**
         * `/b/:username` links (a business's shared public page) carry the
         * username, but the detail read takes the id. When the id isn't found
         * and isn't a UUID, the read-only public page resolves the username; an
         * unknown or unpublished username stays not found.
         */
        private suspend fun loadDetail(): NetworkResult<BusinessDetailResponse> {
            val detail = businesses.business(businessId)
            val notFound = detail is NetworkResult.Failure && detail.error == NetworkError.NotFound
            if (!notFound || runCatching { UUID.fromString(businessId) }.isSuccess) return detail
            val resolvedId =
                (businesses.publicBusiness(businessId, source = null, countsView = false) as? NetworkResult.Success)
                    ?.data
                    ?.business
                    ?.id
                    ?.takeIf { it.isNotBlank() }
                    ?: return detail
            businessId = resolvedId
            return businesses.business(resolvedId)
        }

        private suspend fun fetch() {
            when (val detail = loadDetail()) {
                is NetworkResult.Success -> {
                    val payload = detail.data
                    readReviews()
                    readPlans()
                    readActions(payload)
                    val publicResponse =
                        payload.business.username
                            ?.takeIf { it.isNotEmpty() }
                            ?.let { username ->
                                val counts = !viewCounted
                                (businesses.publicBusiness(username, source, countsView = counts) as? NetworkResult.Success)
                                    ?.data
                                    ?.also { if (counts) viewCounted = true }
                            }
                    page = BusinessProfilePage(payload, publicResponse)
                    publish()
                    loadNamedPage(payload.business.username)
                }
                is NetworkResult.Failure -> {
                    when (detail.error) {
                        NetworkError.NotFound -> _state.value = BusinessProfileUiState.NotFound
                        else -> _state.value = BusinessProfileUiState.Error(friendlyMessage(detail.error))
                    }
                }
            }
        }

        /**
         * The page's reads again, behind what it shows. A failed read leaves the page as it was; a business that's
         * gone shows as not found, as a first read would. The named page isn't read again: its read counts a view.
         */
        private fun refreshQuietly() {
            readReviews()
            readPlans()
            quietJob?.cancel()
            quietJob =
                viewModelScope.launch {
                    when (val detail = businesses.business(businessId)) {
                        is NetworkResult.Success -> {
                            val payload = detail.data
                            readActions(payload)
                            val previous = page?.publicResponse
                            val publicResponse =
                                payload.business.username
                                    ?.takeIf { it.isNotEmpty() }
                                    ?.let { username ->
                                        when (val result = businesses.publicBusiness(username, source = null, countsView = false)) {
                                            is NetworkResult.Success -> result.data
                                            // No public page any more (unpublished) shows as a first read would.
                                            is NetworkResult.Failure -> previous.takeUnless { result.error == NetworkError.NotFound }
                                        }
                                    }
                            page = BusinessProfilePage(payload, publicResponse)
                            publish()
                        }
                        is NetworkResult.Failure ->
                            if (detail.error == NetworkError.NotFound) {
                                page = null
                                _state.value = BusinessProfileUiState.NotFound
                            }
                    }
                }
        }

        /**
         * `GET /api/users/id/:id` through the store, on its own so a slow or failed read touches only the Reviews
         * section. A copy still fresh and unmarked answers without a request; a reply saved here marks it, so the next
         * read asks the server.
         */
        private fun readReviews(force: Boolean = false) {
            readNumbers()
            reviewsJob?.cancel()
            // What the section already shows stays during the read; only a section with no answer yet waits.
            val unanswered = reviews == null && reviewsRead != BusinessReviewsRead.Loaded
            reviewsRead = if (unanswered) BusinessReviewsRead.Loading else BusinessReviewsRead.Loaded
            publish()
            reviewsJob =
                viewModelScope.launch {
                    reviewsRead =
                        when (val result = profiles.publicProfile(businessId, force)) {
                            is NetworkResult.Success -> {
                                reviews = result.data
                                val copy = profiles.publicProfileCopy(businessId)
                                reviewsFetchedAt = copy.fetchedAt
                                if (copy.failure != null) BusinessReviewsRead.RefreshFailed(copy.fetchedAt) else BusinessReviewsRead.Loaded
                            }
                            is NetworkResult.Failure -> reviewsAfterFailure(result.error)
                        }
                    publish()
                }
        }

        /** Each star's share and the paid customers (Wave C); without them the summary reads as it did. */
        private fun readNumbers() {
            val repo = reviewNumbers ?: return
            numbersJob?.cancel()
            numbersJob =
                viewModelScope.launch {
                    val result = repo.numbers(businessId)
                    if (result is NetworkResult.Success) {
                        numbers = result.data
                        publish()
                    }
                }
        }

        /** B6: the business's upcoming plans; none (or a failed read) hides the section. */
        private fun readPlans() {
            plansJob?.cancel()
            val id = businessId
            plansJob =
                viewModelScope.launch {
                    val items = plans.businessPlans(id)
                    _upcomingPlans.value = items
                }
        }

        private fun reviewsAfterFailure(error: NetworkError): BusinessReviewsRead =
            when {
                // A retry can't change a refusal (a draft's own page, a private or blocked profile): nothing public to show.
                error == NetworkError.NotFound || error == NetworkError.Forbidden -> {
                    reviews = null
                    BusinessReviewsRead.Loaded
                }
                reviews != null -> BusinessReviewsRead.RefreshFailed(reviewsFetchedAt)
                else -> BusinessReviewsRead.Failed(friendlyMessage(error))
            }

        /** While paying to book is off, a service that takes money then isn't booked here: nobody holds a time they can't pay for. */
        private fun booksHere(booking: BusinessCatalogBookingDto): Boolean =
            BusinessProfileMapper.booksHere(booking, bookingFlags.paidSchedulingEnabled)

        /**
         * Things a link asks for from further down a catalog too long for its page: they join it, so none is called gone.
         * True once it is known which of them the shop has: what isn't on the page then isn't sold now. False when that
         * couldn't be read or asked, or the page was read anew meanwhile (the answer is dropped): nothing is known then.
         */
        suspend fun findFurther(ids: List<String>): Boolean {
            val now = page
            val shown = now?.publicResponse ?: return false
            val missing = ids.filter { id -> shown.catalog.none { it.id.equals(id, ignoreCase = true) } }
            val hasWholeMenu = shown.catalog.size < CATALOG_PAGE && shown.commerce?.catalogUnread != true
            if (missing.isEmpty() || hasWholeMenu) return true
            val username = now.detail.business.username?.takeIf { it.isNotEmpty() }
            val answer = username?.let { businessPages.publicCatalogItems(it, missing) }
            if (answer !is NetworkResult.Success || page !== now) return false
            val more = answer.data.items
            if (more.isNotEmpty()) {
                page = BusinessProfilePage(now.detail, shown.copy(catalog = (shown.catalog + more).distinctBy { it.id }))
                publish()
            }
            return true
        }

        /** Shows the page with the reviews as they stand. Until the page's own reads answer, there is no page to show. */
        private fun publish() {
            val current = page ?: return
            val content = BusinessProfileMapper.build(current.detail, current.publicResponse, reviews, booksHere = ::booksHere)
            _state.value =
                BusinessProfileUiState.Loaded(
                    content.copy(
                        stats = BusinessProfileMapper.withFollowers(content.stats, followers),
                        reviewsRead = reviewsRead,
                        reviewSummary = BusinessProfileMapper.withNumbers(content.reviewSummary, numbers),
                        reviews = withoutReportOnOwn(content.reviews),
                    ),
                )
        }

        /** The viewer's own reviews, every one of them, have no Report: the server would refuse it. */
        private fun withoutReportOnOwn(cards: List<BusinessReviewCard>): List<BusinessReviewCard> {
            val viewerId = (viewer?.state?.value as? AuthRepository.State.SignedIn)?.user?.id ?: return cards
            val own = reviews?.reviews.orEmpty().filter { it.reviewerId == viewerId }.mapNotNull { it.id }.toSet()
            return if (own.isEmpty()) cards else cards.map { if (it.reportId in own) it.copy(reportId = null) else it }
        }

        /**
         * C4 — resolves `GET /api/b/:username/:slug` so the named custom page
         * opens with its published blocks. Mirrors RN
         * `src/app/business/[username].tsx`'s `fetchPublicPage`, including the
         * two failure copies.
         */
        private suspend fun loadNamedPage(username: String?) {
            val slug =
                pageSlug ?: run {
                    _namedPage.value = BusinessProfileNamedPageState.None
                    return
                }
            // `pantopus://b/:username/:slug` routes the *username* through as
            // the id, so it is the right fallback when the detail read has no
            // handle of its own.
            val handle = username?.takeIf { it.isNotBlank() } ?: businessId
            if (handle.isBlank()) {
                _namedPage.value =
                    BusinessProfileNamedPageState.Failed(slug, PAGE_MISSING_MESSAGE)
                return
            }
            _namedPage.value = BusinessProfileNamedPageState.Loading(slug)
            when (val result = businessPages.publicPage(handle, slug)) {
                is NetworkResult.Success -> {
                    val page = result.data.currentPage
                    _namedPage.value =
                        if (page == null) {
                            BusinessProfileNamedPageState.Failed(slug, PAGE_EMPTY_MESSAGE)
                        } else {
                            BusinessProfileNamedPageState.Loaded(
                                title = page.title ?: slug,
                                description = page.description,
                                blocks =
                                    page.blocks.orEmpty().mapIndexed { index, dto ->
                                        BusinessPageBlock.from(dto, index)
                                    },
                            )
                        }
                }
                is NetworkResult.Failure ->
                    _namedPage.value = BusinessProfileNamedPageState.Failed(slug, PAGE_MISSING_MESSAGE)
            }
        }

        /** Thin wrapper over [BusinessProfileMapper.computeOpenState] retained
         *  for the unit-test surface. */
        fun computeOpenState(
            rows: List<BusinessHoursDto>,
            now: LocalDateTime,
        ): BusinessOpenState? = BusinessProfileMapper.computeOpenState(rows, now)

        private fun friendlyMessage(error: NetworkError): String =
            when (error) {
                NetworkError.NotFound -> "We couldn't find this business."
                NetworkError.Forbidden -> "This business profile is private."
                is NetworkError.Transport -> "Check your connection and try again."
                else -> "Something went wrong. Try again."
            }

        /** Contact or Ask refused: the server's own words, as when either has blocked the other. */
        private fun refusalMessage(error: NetworkError): String =
            when (error) {
                is NetworkError.Forbidden, is NetworkError.ClientError -> error.message
                else -> friendlyMessage(error)
            }

        private fun initialsFromName(name: String): String {
            val joined =
                name
                    .split(" ")
                    .take(2)
                    .mapNotNull { it.firstOrNull()?.toString() }
                    .joinToString("")
                    .uppercase()
            return joined.ifEmpty { "··" }
        }
    }
