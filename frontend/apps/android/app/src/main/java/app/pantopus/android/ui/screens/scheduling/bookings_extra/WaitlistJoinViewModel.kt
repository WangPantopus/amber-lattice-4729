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
import app.pantopus.android.data.api.models.scheduling.PublicWaitlistJoinRequest
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.scheduling.SchedulingRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.net.HttpURLConnection.HTTP_BAD_REQUEST
import java.net.HttpURLConnection.HTTP_FORBIDDEN
import java.net.HttpURLConnection.HTTP_NOT_FOUND
import java.net.HttpURLConnection.HTTP_UNAUTHORIZED
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import javax.inject.Inject

/** Only a public service can collect a waitlist request. There is no worker filter on this API. */
data class WaitlistJoinArgs(
    val slug: String,
    val eventTypeSlug: String,
    val serviceName: String,
    val hostName: String,
    val listedPrice: String?,
    val day: LocalDate,
    val timezone: String,
    val minimumMinutes: Int,
) {
    // atZone silently shifts missing times and chooses one offset for repeated times.
    fun instant(time: LocalTime): Instant? {
        val zone = runCatching { ZoneId.of(timezone) }.getOrNull() ?: return null
        val local = day.atTime(time)
        return zone.rules.getValidOffsets(local).singleOrNull()?.let { local.toInstant(it) }
    }
}

private val emailPattern = Regex("""[^\s@]+@[^\s@]+\.[^\s@]+""")
private const val EMAIL_LIMIT = 320
private const val NAME_LIMIT = 200
private const val HTTP_UNPROCESSABLE_ENTITY = 422
private const val HTTP_TOO_MANY_REQUESTS = 429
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
    val unconfirmed: Boolean = false,
    val error: String? = null,
) {
    val editable: Boolean get() = !joining && !didJoin && !unconfirmed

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
        )
    }
}

@HiltViewModel
class WaitlistJoinViewModel
    @Inject
    constructor(
        private val repo: SchedulingRepository,
    ) : ViewModel() {
        private val _state = MutableStateFlow(WaitlistJoinUiState())
        val state: StateFlow<WaitlistJoinUiState> = _state.asStateFlow()

        fun start(args: WaitlistJoinArgs) {
            if (_state.value.args != args) _state.value = WaitlistJoinUiState(args = args)
        }

        private fun edit(change: (WaitlistJoinUiState) -> WaitlistJoinUiState) {
            _state.update { if (it.editable) change(it.copy(error = null, consent = false)) else it }
        }

        fun setName(value: String) = edit { it.copy(name = value) }

        fun setEmail(value: String) = edit { it.copy(email = value) }

        fun setStart(value: LocalTime) = edit { it.copy(start = value) }

        fun setFinish(value: LocalTime) = edit { it.copy(finish = value) }

        fun setConsent(value: Boolean) = edit { it.copy(consent = value) }

        fun join(args: WaitlistJoinArgs) {
            val current = _state.value
            if (current.args != args || !current.editable) return
            val body = current.request()
            if (body == null) {
                _state.compareAndSet(current, current.copy(consent = false))
                return
            }
            val sending = current.copy(joining = true, error = null)
            if (!_state.compareAndSet(current, sending)) return
            viewModelScope.launch {
                val uncertain = current.copy(unconfirmed = true, error = UNCONFIRMED)
                val result =
                    when (val r = repo.publicJoinWaitlist(args.slug, args.eventTypeSlug, body)) {
                        is NetworkResult.Success ->
                            if (r.data.waitlist.id.isNotBlank() && r.data.waitlist.status == "waiting") {
                                current.copy(didJoin = true)
                            } else {
                                uncertain
                            }
                        is NetworkResult.Failure ->
                            when (r.error.code) {
                                HTTP_BAD_REQUEST -> current.copy(error = "Check your email and times before trying again.")
                                HTTP_UNAUTHORIZED, HTTP_FORBIDDEN, HTTP_NOT_FOUND -> current.copy(error = "This waitlist is unavailable.")
                                HTTP_UNPROCESSABLE_ENTITY -> current.copy(error = "Check your times. The waitlist may be paused.")
                                HTTP_TOO_MANY_REQUESTS -> current.copy(error = "Too many requests. Please try later.")
                                else -> uncertain
                            }
                    }
                _state.compareAndSet(sending, result)
            }
        }
    }
