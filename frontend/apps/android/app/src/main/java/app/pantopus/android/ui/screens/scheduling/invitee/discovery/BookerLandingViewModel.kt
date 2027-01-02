@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.scheduling.invitee.discovery

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.scheduling.PackageDto
import app.pantopus.android.data.api.models.scheduling.PublicBookingPageResponse
import app.pantopus.android.data.api.models.scheduling.PublicEventTypeView
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.scheduling.SchedulingError
import app.pantopus.android.data.scheduling.SchedulingErrorDecoder
import app.pantopus.android.data.scheduling.SchedulingFeatureFlags
import app.pantopus.android.data.scheduling.SchedulingRepository
import app.pantopus.android.ui.screens.businesses.ways.OtherWays
import app.pantopus.android.ui.screens.scheduling._shared.MoneyAndFlag
import app.pantopus.android.ui.screens.scheduling._shared.SchedulingPillar
import app.pantopus.android.ui.screens.scheduling._shared.SchedulingRoutes
import app.pantopus.android.ui.screens.scheduling._shared.SchedulingTerminalState
import app.pantopus.android.ui.screens.scheduling._shared.toTerminalState
import app.pantopus.android.ui.screens.scheduling.invitee.confirm.InviteeConfirmArgs
import app.pantopus.android.ui.screens.scheduling.invitee.confirm.InviteePrefill
import app.pantopus.android.ui.screens.scheduling.invitee.confirm.chargedNowCents
import app.pantopus.android.ui.screens.scheduling.invitee.confirm.ownerTypeShown
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import javax.inject.Inject

private const val STATUS_PAUSED = "paused"

/**
 * C5 Booking landing / booker profile — the public page an invitee lands on at
 * `/book/:slug` (and the one-off `/book/o/:token` entry, which skips straight
 * to the picker). Loads `GET /api/public/book/:slug` (or the one-off view) with
 * **no auth header**, surfaces `status:'active'|'paused'` and the bookable
 * event types, and routes 404 (`unavailable`/`expired`) + 403 (`secret`) to the
 * shared terminal state. [confirmArgsFor] hands a picked time to A6's
 * confirm/checkout flow. Opened for one service, it goes straight to its times.
 *
 * While [SchedulingFeatureFlags.paidSchedulingEnabled] is off, a service that is paid for when booking isn't offered here, so
 * nobody holds a time they can't pay for; one with nothing to pay then books as usual.
 */
@HiltViewModel
class BookerLandingViewModel
    @Inject
    constructor(
        private val repo: SchedulingRepository,
        private val errors: SchedulingErrorDecoder,
        private val savedStateHandle: SavedStateHandle,
        private val auth: AuthRepository? = null,
        private val flags: SchedulingFeatureFlags = SchedulingFeatureFlags(),
    ) : ViewModel() {
        private val slug: String? = savedStateHandle.get<String>(SchedulingRoutes.ARG_SLUG)?.takeIf { it.isNotBlank() }
        private val oneOffToken: String? =
            savedStateHandle.get<String>(SchedulingRoutes.ARG_ONEOFF_TOKEN)?.takeIf { it.isNotBlank() }

        private val termsRefresh: Int get() = savedStateHandle.get<Int>(TERMS_REFRESH) ?: 0

        /** A service link opens straight to times until the customer needs to review changed terms. */
        val service: String?
            get() = savedStateHandle.get<String>(SchedulingRoutes.ARG_SERVICE)?.takeIf { it.isNotBlank() && termsRefresh == 0 }

        /** The start of the time a link asked for, for [service]. */
        private val wantedStart: String?
            get() = savedStateHandle.get<String>(SchedulingRoutes.ARG_SLOT)?.takeIf { it.isNotBlank() && !openingGone }

        /** The person or service of a notice is no longer offered. The page is an ordinary one from then on, also when restored. */
        private val openingGone: Boolean get() = savedStateHandle.get<Boolean>(OPENING_GONE) == true

        private val linkedMinutes: String?
            get() = savedStateHandle.get<String>(SchedulingRoutes.ARG_MINUTES)?.takeIf { service != null && !openingGone }

        private val openingHost: String?
            get() = savedStateHandle.get<String>(SchedulingRoutes.ARG_OPENING_HOST).takeUnless { openingGone }
        private val publicHost = savedStateHandle.get<String>(SchedulingRoutes.ARG_PUBLIC_HOST)
        private val publicEvent = savedStateHandle.get<String>(SchedulingRoutes.ARG_PUBLIC_EVENT)
        private val returningToProvider = publicHost != null || publicEvent != null

        private val namedChoice: Boolean get() = openingHost != null || returningToProvider
        private var publicPage: PublicBookingPageResponse? = null
        private var opening: LinkedOpening? = null
        private var oneOffEventType: PublicEventTypeView? = null

        /** The invitee's own device zone — the default the picker renders times in. */
        val detectedTimezone: String = runCatching { ZoneId.systemDefault().id }.getOrDefault("UTC")

        val isOneOff: Boolean get() = oneOffToken != null

        private val _state = MutableStateFlow<BookerLandingUiState>(BookerLandingUiState.Loading)
        val state: StateFlow<BookerLandingUiState> = _state.asStateFlow()

        private val _picking = MutableStateFlow<SlotPickerArgs?>(null)

        /** The service whose times are up; null is the page itself. Kept here so that turning the phone keeps it. */
        val picking: StateFlow<SlotPickerArgs?> = _picking.asStateFlow()

        private val _confirming = MutableStateFlow<InviteeConfirmArgs?>(null)

        /** The time being booked, kept as [picking] is: a card sheet may be up, and how it ends has to reach someone. */
        val confirming: StateFlow<InviteeConfirmArgs?> = _confirming.asStateFlow()

        private val _interrupted = MutableStateFlow<String?>(null)

        /** A booking whose payment was cut short by Android closing the app, to open on its own page. */
        val interrupted: StateFlow<String?> = _interrupted.asStateFlow()

        private var started = false
        private var fetchJob: Job? = null

        fun start() {
            if (started) return
            started = true
            val token = savedStateHandle.get<String>(PAYING)
            if (token == null) load() else resume(token)
        }

        /** Its page says what became of it; asking first has the payment counted if it went through. */
        private fun resume(manageToken: String) {
            viewModelScope.launch {
                auth?.state?.first { it != AuthRepository.State.Unknown }
                if (!canResume(manageToken)) return@launch
                repo.confirmBookingPayment(manageToken)
                if (canResume(manageToken)) _interrupted.value = manageToken
            }
        }

        /** The booking opened; were this page ever seen again, it starts over. */
        fun interruptedOpened(token: String): Boolean {
            if (_interrupted.value != token || !canResume(token)) return false
            _interrupted.value = null
            paying(null)
            load()
            return true
        }

        private fun canResume(token: String): Boolean {
            val session = auth?.state?.value
            val reviewer = (session as? AuthRepository.State.SignedIn)?.user?.id.orEmpty()
            if (savedStateHandle.get<String>(PAYING) != token) return false
            if (session != AuthRepository.State.Unknown && savedStateHandle.get<String>(PAYING_REVIEWER) == reviewer) return true
            _interrupted.value = null
            paying(null)
            _state.value = BookerLandingUiState.Error("Check My bookings or the confirmation email for your original booking.")
            return false
        }

        fun pick(args: SlotPickerArgs?) {
            _picking.value = args
        }

        fun confirm(selection: SlotSelection) {
            _confirming.value = confirmArgsFor(selection)
        }

        fun leaveConfirming() {
            _confirming.value = null
            paying(null)
        }

        /** The booking being paid for, remembered even if Android closes the app meanwhile; null once nobody is paying. */
        fun paying(manageToken: String?) {
            savedStateHandle[PAYING_REVIEWER] = manageToken?.let { _confirming.value?.reviewerId.orEmpty() }
            savedStateHandle[PAYING] = manageToken
        }

        /** [withoutOpening]: the calendar found that a notice's person or service is no longer offered. */
        fun load(withoutOpening: Boolean = false) {
            if (withoutOpening && openingHost == null) return
            fetchJob?.cancel()
            val mixedOpening = returningToProvider || isOneOff
            if (openingHost != null && mixedOpening) {
                opening = null
                _state.value = BookerLandingUiState.Error(LinkedOpening.OPENING_CHANGED)
                return
            }
            if (openingHost != null && (withoutOpening || termsRefresh > 0)) {
                savedStateHandle[OPENING_GONE] = true
                opening = null
                _picking.value = null
            }
            // A rebooking gets its provider and terms from My bookings. A generic refresh
            // would lose that choice, including when Android restores the route.
            if (returningToProvider && termsRefresh > 0) {
                opening = null
                _state.value = BookerLandingUiState.ProviderChanged
                return
            }
            fetchJob =
                viewModelScope.launch {
                    _state.value = BookerLandingUiState.Loading
                    if (isOneOff) fetchOneOff() else fetchPage()
                }
        }

        /** Require a fresh service and slot choice. A link's original service and time no longer apply. */
        fun reviewChangedTerms() {
            if (_confirming.value == null) return
            savedStateHandle[TERMS_REFRESH] = termsRefresh + 1
            publicPage = null
            oneOffEventType = null
            _state.value = BookerLandingUiState.Loading
            _picking.value = null
            leaveConfirming()
            load()
        }

        private suspend fun fetchPage() {
            val s = slug
            if (s == null) {
                _state.value = BookerLandingUiState.Terminal(SchedulingTerminalState.NotFound)
                return
            }
            val result = repo.publicGetPage(s)
            val landing =
                when (result) {
                    is NetworkResult.Success -> {
                        publicPage = result.data
                        result.data.toLanding(s)
                    }
                    is NetworkResult.Failure -> result.error.toLandingError()
                }
            val other = service?.takeIf { cantBeBooked(it, result, landing) }?.let { OtherWays.from(repo.publicOtherWays(s, it)) }
            _state.value = other?.let(BookerLandingUiState::CannotBook) ?: landing
        }

        /** Its times were up when the service, or the page, was switched off or paused. */
        fun cannotBook(other: OtherWays) {
            _state.value = BookerLandingUiState.CannotBook(other)
            _picking.value = null
        }

        private suspend fun fetchOneOff() {
            val token = oneOffToken ?: return
            when (val result = repo.publicGetOneOff(token, detectedTimezone)) {
                is NetworkResult.Success -> {
                    val eventType = result.data.eventType
                    if (eventType == null) {
                        _state.value = BookerLandingUiState.Terminal(SchedulingTerminalState.Expired)
                    } else if (!eventType.canBeBooked()) {
                        _state.value = BookerLandingUiState.Terminal(SchedulingTerminalState.Unavailable)
                    } else {
                        oneOffEventType = eventType
                        _state.value = BookerLandingUiState.DirectPicker(eventType)
                    }
                }
                // A bare 404 on the one-off entry means the link expired or was already used.
                is NetworkResult.Failure ->
                    _state.value = result.error.toLandingError(notFoundAs = SchedulingError.Expired)
            }
        }

        private fun PublicEventTypeView.canBeBooked(): Boolean = flags.paidSchedulingEnabled || chargedNowCents == 0

        private fun PublicBookingPageResponse.toLanding(pageSlug: String): BookerLandingUiState {
            val raw = linkedMinutes
            val person = openingHost
            opening =
                if (person != null) {
                    val event = eventTypes.singleOrNull { it.slug == service && it.canBeBooked() }
                    val choice = namedNotice(pageSlug, event, person, savedStateHandle)
                    if (choice == null) savedStateHandle[OPENING_GONE] = true
                    choice
                } else if (returningToProvider) {
                    val length =
                        raw.takeIf {
                            savedStateHandle.get<String>(SchedulingRoutes.ARG_SLOT) == null &&
                                savedStateHandle.get<String>(SchedulingRoutes.ARG_PREFERRED_DAY) == null
                        }
                    val choice = LinkedOpening.forProvider(this, pageSlug, service, publicEvent, publicHost, length)
                    val terms = choice?.providerTerms?.saved
                    val original = savedStateHandle.get<ArrayList<String>>(PROVIDER_TERMS)
                    if (terms == null || (original != null && terms != original)) {
                        savedStateHandle[TERMS_REFRESH] = termsRefresh + 1
                        opening = null
                        return BookerLandingUiState.ProviderChanged
                    }
                    savedStateHandle[PROVIDER_TERMS] = terms
                    choice
                } else {
                    raw?.let {
                        val event = eventTypes.singleOrNull { it.slug == service && it.canBeBooked() }
                        LinkedOpening.from(event, wantedStart, it)
                            ?: return BookerLandingUiState.Error(LinkedOpening.OPENING_CHANGED)
                    }
                }
            val page = page
            val pillar = pillarForOwnerType(page?.ownerType)
            val title = page?.title.orEmpty().ifBlank { "Book a time" }
            return BookerLandingUiState.Landing(
                pillar = pillar,
                hostName = title,
                initials = initialsOf(title),
                headline = page?.tagline?.takeIf { it.isNotBlank() },
                blurb = page?.intro?.takeIf { it.isNotBlank() },
                isPaused = status == STATUS_PAUSED,
                eventTypes = eventTypes.filter { it.canBeBooked() && (!namedChoice || it.slug == service) }.map { it.toRowUi() },
                packages = if (flags.paidSchedulingEnabled && !namedChoice) packages.map { it.toRowUi() } else emptyList(),
                shareUrl = "https://pantopus.com/book/$pageSlug",
                pageTimezone = page?.timezone,
                openingGone = openingGone,
            )
        }

        private fun NetworkError.toLandingError(notFoundAs: SchedulingError = SchedulingError.Unavailable): BookerLandingUiState {
            val decoded = errors.decode(this, notFoundAs = notFoundAs)
            return decoded.toTerminalState()?.let { BookerLandingUiState.Terminal(it) }
                ?: BookerLandingUiState.Error(decoded.landingMessage())
        }

        fun buyRoute(row: PackageRowUi): String = SchedulingRoutes.buyPackage(row.id, slug)

        /** Build the picker args once the invitee picks an event type (slug flow). */
        fun pickerArgsFor(
            row: EventTypeRowUi,
            landing: BookerLandingUiState.Landing,
        ): SlotPickerArgs {
            val hint = savedStateHandle.get<String>(SchedulingRoutes.ARG_PREFERRED_DAY)
            val day =
                if (row.slug == service && wantedStart == null && opening == null) {
                    publicPage?.preferredBusinessDay(hint)
                } else {
                    null
                }
            return SlotPickerArgs(
                slug = slug,
                oneOffToken = null,
                eventTypeSlug = row.slug,
                waitlistService = publicPage?.eventTypes?.singleOrNull { !landing.isPaused && it.slug == row.slug && it.canBeBooked() },
                eventTypeName = row.name,
                hostName = landing.hostName,
                durationMin = opening?.takeIf { row.slug == service }?.minutes ?: row.durationMin,
                opening = opening?.takeIf { row.slug == service },
                locationIcon = row.locationIcon,
                placeTimezone = landing.pageTimezone.takeIf { row.isVisit || day != null },
                detectedTimezone = detectedTimezone,
                pillar = landing.pillar,
                wantedStart = wantedStart.takeIf { row.slug == service },
                termsRefresh = termsRefresh,
                preferredDay = day,
                openingGone = openingGone && row.slug == service,
                waitlistActor = (auth?.state?.value as? AuthRepository.State.SignedIn)?.user?.id,
            )
        }

        /** Build the picker args for a one-off link (single event type, no landing list). */
        fun oneOffPickerArgs(eventType: PublicEventTypeView): SlotPickerArgs =
            SlotPickerArgs(
                slug = null,
                oneOffToken = oneOffToken,
                eventTypeSlug = eventType.slug,
                eventTypeName = eventType.name.orEmpty().ifBlank { "Book a time" },
                hostName = null,
                durationMin = null,
                oneOffService = eventType,
                locationIcon = locationIconFor(eventType.locationMode),
                placeTimezone = null,
                detectedTimezone = detectedTimezone,
                pillar = pillarForOwnerType(eventType.ownerTypeShown),
                termsRefresh = termsRefresh,
            )

        /** A picked time, ready to confirm as the signed-in person; null when its service is no longer on the page. */
        fun confirmArgsFor(selection: SlotSelection): InviteeConfirmArgs? {
            val page = publicPage?.page
            val eventType = selection.serviceFor(publicPage, oneOffToken, oneOffEventType) ?: return null
            val start = runCatching { Instant.parse(selection.startAtUtc) }.getOrNull() ?: return null
            val linked = opening?.takeIf { selection.eventTypeSlug == service }
            val changed =
                linked?.let { !it.matches(eventType) || selection.durationMin != it.minutes || selection.slug != slug } ?: namedChoice
            if (changed) return null
            val user = (auth?.state?.value as? AuthRepository.State.SignedIn)?.user
            return InviteeConfirmArgs(
                slug = selection.slug,
                eventTypeSlug = selection.eventTypeSlug,
                oneOffToken = selection.oneOffToken,
                opening = linked,
                eventType = if (isOneOff || linked != null) eventType.copy(defaultDuration = selection.durationMin) else eventType,
                page = page,
                // A one-off link doesn't name whose it is.
                hostName = page?.title.orEmpty().ifBlank { "your host" },
                ownerType = page?.ownerType ?: eventType.ownerTypeShown,
                startAtUtc = selection.startAtUtc,
                endAtUtc = selection.durationMin?.let { minutes -> start.plusSeconds(minutes * SECONDS_PER_MINUTE).toString() },
                tz = selection.timezone,
                host = selection.host,
                termsRefresh = termsRefresh,
                reviewerId = user?.id,
                prefill = user?.displayName?.takeIf { it.isNotBlank() }?.let { InviteePrefill(name = it, email = user.email) },
            )
        }

        private companion object {
            const val SECONDS_PER_MINUTE = 60L
            const val PAYING = "payingForBooking"
            const val PAYING_REVIEWER = "bookingPaymentReviewer"
            const val TERMS_REFRESH = "bookingTermsRefresh"
            const val OPENING_GONE = "namedOpeningGone"
            const val PROVIDER_TERMS = "returningProviderTerms"
        }
    }

private const val NOTICE_TERMS = "namedNoticeTerms"

private fun PublicBookingPageResponse.namedNotice(
    pageSlug: String,
    event: PublicEventTypeView?,
    host: String,
    state: SavedStateHandle,
): LinkedOpening? {
    val active = status == "active" && page?.ownerType == "business" && page?.slug == pageSlug
    val minutes = state.get<String>(SchedulingRoutes.ARG_MINUTES)
    val mixed = state.get<String>(SchedulingRoutes.ARG_PREFERRED_DAY) != null || event?.slug.isNullOrBlank()
    if (!active || mixed || event == null) return null
    val start = state.get<String>(SchedulingRoutes.ARG_SLOT)
    val link = LinkedOpening.forNotice(event, start, minutes.orEmpty(), host) ?: return null
    val terms = arrayListOf(link.serviceId, link.openingRevision.orEmpty())
    val first = state.get<ArrayList<String>>(NOTICE_TERMS)
    if (first != null && terms != first) return null
    state[NOTICE_TERMS] = terms
    return link
}

private val DAY = Regex("[0-9]{4}-[0-9]{2}-[0-9]{2}")
private const val MAX_SERVICE_DAYS = 730L

/** The page is off, paused or without the service the link names: its business may offer something else for it. */
private fun cantBeBooked(
    wanted: String,
    answer: NetworkResult<PublicBookingPageResponse>,
    landing: BookerLandingUiState,
): Boolean =
    when (answer) {
        is NetworkResult.Success -> answer.data.status == STATUS_PAUSED || answer.data.eventTypes.none { it.slug == wanted }
        is NetworkResult.Failure -> landing is BookerLandingUiState.Terminal
    }

/** "3 sessions · $150 · Haircut". */
private fun PackageDto.toRowUi(): PackageRowUi =
    PackageRowUi(
        id = id,
        name = name,
        detail =
            listOfNotNull(
                "$sessionsCount session${if (sessionsCount == 1) "" else "s"}",
                MoneyAndFlag.formatPrice(priceCents, currency),
                service?.name,
            ).joinToString(" · "),
    )

/** A day is in the business calendar, even for work at the customer's home. No fallback to the phone's zone. */
private fun PublicBookingPageResponse.preferredBusinessDay(raw: String?): LocalDate? {
    val timezone = page?.timezone ?: return null
    if (page?.ownerType != "business" || raw == null || !DAY.matches(raw)) return null
    return runCatching {
        val zone = ZoneId.of(timezone)
        val today = LocalDate.now(zone)
        LocalDate.parse(raw).takeIf {
            it in today..today.plusDays(MAX_SERVICE_DAYS) && it.atStartOfDay(zone).toLocalDate() == it
        }
    }.getOrNull()
}

/** The first two characters of the host's name, for the avatar disc. */
internal fun initialsOf(name: String): String = name.trim().take(2).uppercase()

/** A friendly, retryable message for a non-terminal landing failure. */
private fun SchedulingError.landingMessage(): String =
    when (this) {
        is SchedulingError.Generic -> message
        else -> "We couldn't load this booking page. Check your connection and try again."
    }

/**
 * C5 render states. [Landing] mirrors the design's header + event-type list
 * (with in-context paused/empty cards); [DirectPicker] is the one-off
 * fast-path; [Terminal] hands off to the shared paused/expired/unavailable/
 * secret surface; [Error] is the retryable fallback.
 */
sealed interface BookerLandingUiState {
    data object Loading : BookerLandingUiState

    data object ProviderChanged : BookerLandingUiState

    data class Landing(
        val pillar: SchedulingPillar,
        val hostName: String,
        val initials: String,
        val headline: String?,
        val blurb: String?,
        val isPaused: Boolean,
        val eventTypes: List<EventTypeRowUi>,
        val shareUrl: String,
        val pageTimezone: String?,
        /** Sessions sold in advance; empty hides the section. */
        val packages: List<PackageRowUi> = emptyList(),
        val openingGone: Boolean = false,
    ) : BookerLandingUiState

    data class DirectPicker(
        val eventType: PublicEventTypeView,
    ) : BookerLandingUiState

    data class Terminal(
        val state: SchedulingTerminalState,
    ) : BookerLandingUiState

    /** The service can't be booked now, and its business offers something else for it. */
    data class CannotBook(
        val other: OtherWays,
    ) : BookerLandingUiState

    data class Error(
        val message: String,
    ) : BookerLandingUiState
}

/** "3 sessions · $150 · Haircut". */
private fun PackageDto.toRowUi(): PackageRowUi =
    PackageRowUi(
        id = id,
        name = name,
        detail =
            listOfNotNull(
                "$sessionsCount session${if (sessionsCount == 1) "" else "s"}",
                MoneyAndFlag.formatPrice(priceCents, currency),
                service?.name,
            ).joinToString(" · "),
    )

private fun SlotSelection.serviceFor(
    page: PublicBookingPageResponse?,
    token: String?,
    offer: PublicEventTypeView?,
): PublicEventTypeView? {
    if (oneOffToken != token) return null
    if (token == null) return page?.eventTypes?.firstOrNull { it.slug == eventTypeSlug }
    return offer?.takeIf { slug == null && eventTypeSlug == it.slug && it.allowsLength(durationMin) }
}
