@file:Suppress(
    "PackageNaming",
    "LongMethod",
    "LongParameterList",
    "TooManyFunctions",
    "CyclomaticComplexMethod",
    "LargeClass",
    "MatchingDeclarationName",
)

package app.pantopus.android.ui.screens.scheduling.bookings_extra

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.scheduling.ProviderWaitlistRequest
import app.pantopus.android.data.api.models.scheduling.PublicWaitlistJoinRequest
import app.pantopus.android.data.api.models.scheduling.WaitlistOfferQuery
import app.pantopus.android.data.api.models.scheduling.WaitlistOfferReceipt
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.auth.AuthenticatedDispatchGuard
import app.pantopus.android.data.auth.TokenStorage
import app.pantopus.android.data.scheduling.SchedulingError
import app.pantopus.android.data.scheduling.SchedulingErrorDecoder
import app.pantopus.android.data.scheduling.SchedulingRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.net.HttpURLConnection.HTTP_BAD_REQUEST
import java.net.HttpURLConnection.HTTP_CONFLICT
import java.net.HttpURLConnection.HTTP_FORBIDDEN
import java.net.HttpURLConnection.HTTP_NOT_FOUND
import java.net.HttpURLConnection.HTTP_UNAUTHORIZED
import java.net.HttpURLConnection.HTTP_UNAVAILABLE
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import java.util.UUID
import javax.inject.Inject

data class WaitlistProvider(
    val actorId: String,
    val hostId: String,
    val name: String,
    val minutes: Int,
)

/** A choice of provider applies only to this service, account and duration. */
data class WaitlistJoinArgs(
    val slug: String,
    val eventTypeSlug: String,
    val serviceName: String,
    val hostName: String,
    val listedPrice: String?,
    val day: LocalDate,
    val timezone: String,
    val minimumMinutes: Int,
    val expectedEventTypeId: String? = null,
    val termsRevision: String? = null,
    val provider: WaitlistProvider? = null,
) {
    val consent: String
        get() =
            if (provider == null) {
                "Notify me if a full-price time opens with anyone available. I'll decide whether to book."
            } else {
                "Notify me in Pantopus only for a full-price ${provider.minutes}-minute visit with ${provider.name}. " +
                    "I'll decide whether to book."
            }

    val serviceLabel: String
        get() = if (provider == null) serviceName else "$serviceName · Only ${provider.name} · ${provider.minutes} min"

    // atZone silently shifts missing times and chooses one offset for repeated times.
    fun instant(time: LocalTime): Instant? {
        val zone = runCatching { ZoneId.of(timezone) }.getOrNull() ?: return null
        val local = day.atTime(time)
        return zone.rules.getValidOffsets(local).singleOrNull()?.let { local.toInstant(it) }
    }
}

private fun WaitlistProvider.request(body: PublicWaitlistJoinRequest): ProviderWaitlistRequest? {
    val event = body.expectedEventTypeId ?: return null
    val revision = body.termsRevision ?: return null
    if (body.desiredFrom == null || body.desiredTo == null || body.clientRequestId == null) return null
    return ProviderWaitlistRequest(
        actorId = actorId,
        eventId = event,
        hostId = hostId,
        durationMin = minutes,
        termsRevision = revision,
        from = body.desiredFrom.orEmpty(),
        to = body.desiredTo.orEmpty(),
        clientRequestId = body.clientRequestId.orEmpty(),
    )
}

private val emailPattern = Regex("""[^\s@]+@[^\s@]+\.[^\s@]+""")
private const val EMAIL_LIMIT = 320
private const val NAME_LIMIT = 200
private const val HTTP_UNPROCESSABLE_ENTITY = 422
private const val HTTP_TOO_MANY_REQUESTS = 429

/** Other times wouldn't help: the person has every booking the service allows, or can't book there. The server says it. */
private val TOLD_BY_SERVER = setOf("PER_BOOKER_CAP_REACHED", "UNABLE_TO_BOOK")
private const val ACCOUNT_CHANGED = "Check your sign-in and use the email on your account."
private const val UNCONFIRMED = "We couldn't confirm your request. It may have gone through. Please don't send it again."

data class WaitlistJoinUiState(
    val args: WaitlistJoinArgs? = null,
    val name: String = "",
    val email: String = "",
    val start: LocalTime = LocalTime.MIDNIGHT,
    val finish: LocalTime? = null,
    val consent: Boolean = false,
    val joining: Boolean = false,
    val didJoin: Boolean = false,
    val signedIn: Boolean = false,
    val stopped: Boolean = false,
    val unconfirmed: Boolean = false,
    val error: String? = null,
    val clientRequestId: String? = null,
) {
    val editable: Boolean get() = !joining && !didJoin && !unconfirmed && !stopped

    val windowError: String?
        get() {
            val service = args ?: return null
            val from = service.instant(start) ?: return "Choose a start time that occurs once on this date."
            val to = service.instant(finish ?: return null) ?: return "Choose a finish time that occurs once on this date."
            val remaining = Duration.between(maxOf(from, Instant.now()), to)
            return if (remaining < Duration.ofMinutes(service.minimumMinutes.toLong())) {
                "Allow at least ${service.minimumMinutes} minutes for the whole visit, starting no earlier than now."
            } else {
                null
            }
        }

    val contactError: String?
        get() =
            when {
                name.trim().length > NAME_LIMIT -> "Use a shorter name or leave it blank."
                email.isNotBlank() && (email.trim().length > EMAIL_LIMIT || !emailPattern.matches(email.trim())) -> "Enter a valid email."
                else -> null
            }

    val canJoin: Boolean
        get() = editable && consent && args != null && finish != null && windowError == null && email.isNotBlank() && contactError == null

    fun request(): PublicWaitlistJoinRequest? {
        val service = args?.takeIf { canJoin } ?: return null
        val from = service.instant(start) ?: return null
        val to = finish?.let(service::instant) ?: return null
        return PublicWaitlistJoinRequest(
            email = email.trim(),
            name = name.trim().ifBlank { null },
            desiredFrom = from.toString(),
            desiredTo = to.toString(),
            clientRequestId = clientRequestId ?: UUID.randomUUID().toString(),
            expectedEventTypeId = service.expectedEventTypeId,
            termsRevision = service.termsRevision,
        )
    }
}

// Null means the session cannot be established. Only a known sign-out is a guest.
private data class JoinAccount(
    val userId: String?,
    val email: String,
    val marker: String?,
)

@HiltViewModel
class WaitlistJoinViewModel
    @Inject
    constructor(
        private val repo: SchedulingRepository,
        private val auth: AuthRepository,
        private val tokens: TokenStorage,
        private val errors: SchedulingErrorDecoder,
    ) : ViewModel() {
        private val _state = MutableStateFlow(WaitlistJoinUiState())
        val state: StateFlow<WaitlistJoinUiState> = _state.asStateFlow()
        private val opening = account()
        private val receipts = mutableMapOf<WaitlistJoinArgs, WaitlistJoinUiState>()

        init {
            viewModelScope.launch {
                combine(auth.state, auth.sessionEndReason, tokens.accessTokenFlow) { _, _, _ -> account() }
                    .collect { if (it != opening) stop() }
            }
        }

        private fun account(): JoinAccount? {
            val marker = tokens.sessionMarker()
            return when (val session = auth.state.value) {
                AuthRepository.State.SignedOut ->
                    if (marker == null && auth.sessionEndReason.value == null) JoinAccount(null, "", null) else null
                is AuthRepository.State.SignedIn -> {
                    val user = session.user
                    if (marker == null || user.id.isBlank() || user.email.isBlank()) {
                        null
                    } else {
                        JoinAccount(user.id, user.email.trim(), marker)
                    }
                }
                else -> null
            }
        }

        /** Never transfer contact details, consent or a pending response to another session. */
        private fun stop(
            args: WaitlistJoinArgs? = _state.value.args,
            pending: Boolean = _state.value.joining || _state.value.unconfirmed,
        ) {
            receipts.clear()
            _state.value =
                WaitlistJoinUiState(
                    args = args,
                    stopped = true,
                    unconfirmed = pending,
                    error = if (pending) UNCONFIRMED else ACCOUNT_CHANGED,
                )
        }

        fun start(args: WaitlistJoinArgs) {
            if (opening == null || opening != account() || _state.value.stopped) return stop(args)
            if (args.provider != null && args.provider.actorId != opening.userId) return stop(args)
            if (_state.value.args == args) return
            if (_state.value.joining) return stop(args)
            _state.value =
                receipts[args] ?: WaitlistJoinUiState(args = args, signedIn = opening.userId != null, email = opening.email)
        }

        private fun edit(change: (WaitlistJoinUiState) -> WaitlistJoinUiState) {
            if (opening == null || opening != account()) return stop()
            _state.update { current ->
                if (!current.editable) return@update current
                val edited = change(current.copy(error = null, consent = false))
                // Rechecking consent for the same request keeps its key. Changed terms need a fresh one.
                val unchanged =
                    edited.start == current.start && edited.finish == current.finish &&
                        edited.email.trim() == current.email.trim() && edited.name.trim() == current.name.trim()
                if (unchanged) edited else edited.copy(clientRequestId = null)
            }
        }

        fun setName(value: String) = edit { it.copy(name = value) }

        fun setEmail(value: String) = edit { if (it.signedIn) it else it.copy(email = value) }

        fun setStart(value: LocalTime) = edit { it.copy(start = value) }

        fun setFinish(value: LocalTime) = edit { it.copy(finish = value) }

        fun setConsent(value: Boolean) = edit { it.copy(consent = value) }

        fun join(args: WaitlistJoinArgs) {
            val current = _state.value
            if (current.args != args || !current.editable) return
            val actor = opening?.takeIf { it.userId == null || it.email == current.email }
            val provider = args.provider
            val switched = provider != null && provider.actorId != actor?.userId
            if (actor == null || actor != account() || switched) return stop()
            val body = current.request()
            if (body == null) {
                _state.compareAndSet(current, current.copy(consent = false))
                return
            }
            val attempt = current.copy(clientRequestId = body.clientRequestId, error = null)
            val sending = attempt.copy(joining = true)
            if (!_state.compareAndSet(current, sending)) return
            viewModelScope.launch {
                // A dispatch guard checks every authenticated attempt, including a preflight refresh.
                val live = { isActive && _state.value === sending && account() == actor }
                val identity =
                    runCatching { tokens.sessionIdentity() }.getOrElse {
                        ensureActive()
                        return@launch stop(pending = false)
                    }
                if (!live() || identity?.first != actor.userId) return@launch stop(pending = false)
                val result =
                    if (actor.userId == null) {
                        repo.publicJoinWaitlist(args.slug, args.eventTypeSlug, body, live)
                    } else {
                        val guard =
                            AuthenticatedDispatchGuard { selected ->
                                check(live() && selected != null && selected.userId == actor.userId)
                                check(selected.sessionId == identity?.second)
                            }
                        if (provider == null) {
                            repo.joinWaitlistSignedIn(args.slug, args.eventTypeSlug, body, guard, live)
                        } else {
                            val named = provider.request(body) ?: return@launch stop(pending = false)
                            repo.joinProviderWaitlist(args.slug, args.eventTypeSlug, named, guard, live)
                        }
                    }
                ensureActive()
                if (!live()) return@launch stop()
                val next =
                    when (result) {
                        is NetworkResult.Success ->
                            if (result.data.waitlist.id.isNotBlank() && result.data.waitlist.status == "waiting") {
                                attempt.copy(didJoin = true, consent = false, name = "", email = "")
                            } else {
                                attempt.uncertain()
                            }
                        is NetworkResult.Failure -> attempt.failure(result.error)
                    }
                if (next.didJoin || next.unconfirmed) receipts[args] = next
                _state.value = next
            }
        }

        private fun WaitlistJoinUiState.uncertain(message: String = UNCONFIRMED) =
            copy(unconfirmed = true, consent = false, name = "", email = "", error = message)

        private fun WaitlistJoinUiState.failure(reason: NetworkError): WaitlistJoinUiState {
            val refusal = errors.decode(reason) as? SchedulingError.Generic
            val code = refusal?.code
            return when {
                reason.code == HTTP_UNAVAILABLE && code == "AUTH_UNAVAILABLE" ->
                    copy(error = "We couldn't check your sign-in. Your request wasn't saved. Please try again in a moment.")
                reason.code == HTTP_UNAUTHORIZED || (reason.code == HTTP_CONFLICT && code == "WAITLIST_ACCOUNT_CHANGED") ->
                    WaitlistJoinUiState(args = args, stopped = true, error = ACCOUNT_CHANGED)
                reason.code == HTTP_CONFLICT && code == "WAITLIST_SERVICE_CHANGED" ->
                    WaitlistJoinUiState(
                        args = args,
                        stopped = true,
                        error = "The service changed. Reopen the booking page and check the service before joining.",
                    )
                reason.code == HTTP_CONFLICT && code == "WAITLIST_REQUEST_CHANGED" ->
                    uncertain(
                        if (signedIn) {
                            "This waitlist request changed. Check My bookings before sending another request."
                        } else {
                            "This waitlist request changed. Check with the business before sending another request."
                        },
                    )
                reason.code == HTTP_BAD_REQUEST -> copy(error = "Check your email and times before trying again.")
                reason.code == HTTP_FORBIDDEN || reason.code == HTTP_NOT_FOUND -> copy(error = "This waitlist is unavailable.")
                reason.code == HTTP_UNPROCESSABLE_ENTITY && refusal != null && code in TOLD_BY_SERVER -> copy(error = refusal.message)
                reason.code == HTTP_UNPROCESSABLE_ENTITY -> copy(error = "Check your times. The waitlist may be paused.")
                reason.code == HTTP_TOO_MANY_REQUESTS -> copy(error = "Too many requests. Please try later.")
                else -> uncertain()
            }
        }
    }

internal data class OfferState(
    val request: WaitlistOfferQuery,
    val receipt: WaitlistOfferReceipt? = null,
    val saving: Boolean = false,
    val uncertain: Boolean = false,
)

/** One receipt per visible notification. Back and account switches discard the old window. */
@HiltViewModel
internal class WaitlistOfferViewModel
    @Inject
    constructor(
        private val repo: SchedulingRepository,
        private val auth: AuthRepository,
        private val tokens: TokenStorage,
    ) : ViewModel() {
        private val active = MutableStateFlow<OfferState?>(null)
        val state = active.asStateFlow()
        private var job: Job? = null
        private val marker = tokens.sessionMarker()

        init {
            viewModelScope.launch {
                combine(auth.state, auth.sessionEndReason, tokens.accessTokenFlow) { _, _, _ -> active.value }
                    .collect { current -> if (current != null && !matches(current.request)) close(current.request) }
            }
        }

        private fun matches(query: WaitlistOfferQuery): Boolean {
            val user = (auth.state.value as? AuthRepository.State.SignedIn)?.user
            return user?.id == query.actorId && marker != null && marker == tokens.sessionMarker()
        }

        fun open(query: WaitlistOfferQuery) {
            if (!matches(query)) return
            job?.cancel()
            val initial = OfferState(query)
            active.value = initial
            send(initial)
        }

        fun close(query: WaitlistOfferQuery) {
            if (active.value?.request != query) return
            active.value = null
            job?.cancel()
        }

        fun stay(previous: OfferState) {
            if (previous.saving || previous.uncertain || previous.receipt?.waiting != false) return
            val sending = previous.copy(saving = true)
            if (active.compareAndSet(previous, sending)) send(sending)
        }

        private fun send(current: OfferState) {
            job =
                viewModelScope.launch {
                    val query = current.request
                    val identity = runCatching { tokens.sessionIdentity() }.getOrNull()
                    val live = { isActive && active.value === current && matches(query) }
                    if (!live() || identity == null || identity.first != query.actorId) {
                        active.compareAndSet(current, null)
                        return@launch
                    }
                    val guard =
                        AuthenticatedDispatchGuard { selected ->
                            check(live() && selected != null && selected.userId == query.actorId)
                            check(selected.sessionId == identity.second)
                        }
                    val result = repo.waitlistOffer(query, current.saving, guard, live)
                    ensureActive()
                    if (!live()) return@launch
                    val answer = (result as? NetworkResult.Success)?.data?.takeIf { current.accepts(it) }
                    active.value = OfferState(query, receipt = answer, uncertain = current.saving && answer == null)
                }
        }

        private fun OfferState.accepts(answer: WaitlistOfferReceipt): Boolean {
            val fits =
                runCatching {
                    val start = Instant.parse(request.start)
                    val end = start.plus(Duration.ofMinutes(request.minutes.toLong()))
                    !Instant.parse(answer.from).isAfter(start) && !Instant.parse(answer.to).isBefore(end)
                }.getOrDefault(false)
            if (!fits || !saving) return fits
            val previous = receipt ?: return false
            return answer.waiting && answer.from == previous.from && answer.to == previous.to
        }
    }
