package app.pantopus.android.ui.screens.dispatch

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.dispatch.DispatchCandidateDto
import app.pantopus.android.data.api.models.dispatch.DispatchWindowDto
import app.pantopus.android.data.api.models.dispatch.DraftDispatchRequest
import app.pantopus.android.data.api.models.dispatch.DraftDispatchResponse
import app.pantopus.android.data.api.models.dispatch.PaymentSheetDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.dispatch.DispatchRepository
import app.pantopus.android.data.dispatch.dispatchCode
import app.pantopus.android.data.dispatch.dispatchMessage
import app.pantopus.android.data.dispatch.isOff
import app.pantopus.android.data.files.FilesRepository
import app.pantopus.android.ui.screens.settings.payments.CheckoutOutcome
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.LocalDateTime
import java.time.ZoneId
import java.util.UUID
import javax.inject.Inject

/** The ask as it draws: the words and photos, then what the server suggests, then sending to the businesses picked. */
data class DispatchAskUi(
    val prompt: String = "",
    val drafting: Boolean = false,
    val draft: DraftDispatchResponse? = null,
    /** The words businesses will read (the server's tidied summary), as the person leaves them. */
    val summary: String = "",
    /** The businesses ticked to ask; at most [MAX_PICKED]. */
    val picked: Set<String> = emptySet(),
    /** With a rebook offered: the person asked for other quotes instead, so the whole list shows. */
    val showsOthers: Boolean = false,
    val sending: Boolean = false,
    val error: String? = null,
    /** 403 `VERIFIED_HOME_REQUIRED`: asking needs a verified home first. */
    val needsHome: Boolean = false,
    /** The server has dispatch off for this person (404): the screen says so and goes. */
    val off: Boolean = false,
    // 2B: asking people (a free favor or paid help) and Crew Days.
    /** When the help is wanted: the start on this phone's clock, and how long. */
    val start: LocalDateTime? = null,
    val hours: Int = DEFAULT_HOURS,
    /** Paid help: the fixed amount offered, in dollars as typed. */
    val offer: String = "",
    /** One business picked: also let others near you join its day (a Crew Day). */
    val crewDay: Boolean = false,
) {
    /** The count of people who could help (never who), when the server offers people. */
    val people: DispatchCandidateDto?
        get() =
            draft?.candidatesPreview.orEmpty().firstOrNull {
                it.kind == DispatchCandidateDto.KIND_PEOPLE && (it.eligibleCount ?: 0) > 0
            }

    /** `favor` or `individual_paid` when the server suggests asking people. */
    val peopleRoute: String?
        get() = draft?.suggestedRoute?.takeIf { (it == ROUTE_FAVOR || it == ROUTE_PAID) && people != null }

    /** The window as the server takes it, from [start] and [hours]. */
    val window: DispatchWindowDto?
        get() =
            start?.let { from ->
                val zone = ZoneId.systemDefault()
                DispatchWindowDto(
                    startAt = from.atZone(zone).toInstant().toString(),
                    endAt = from.plusHours(hours.toLong()).atZone(zone).toInstant().toString(),
                )
            }

    /** The businesses offered, best first; a count of people (2B) never lists here. */
    val businesses: List<DispatchCandidateDto>
        get() = draft?.candidatesPreview.orEmpty().filter { it.businessId != null }

    /** The business this person paid before for this kind of work, when the server offers a rebook. */
    val rebook: DispatchCandidateDto?
        get() = businesses.firstOrNull()?.takeIf { draft?.suggestedRoute == ROUTE_REBOOK && it.paidBefore != null }

    companion object {
        const val MAX_PICKED = 3
        const val ROUTE_REBOOK = "direct_rebook"
        const val ROUTE_STOREFRONT = "wave_d_storefront"
        const val ROUTE_FAVOR = "favor"
        const val ROUTE_PAID = "individual_paid"
        const val DEFAULT_HOURS = 2
        const val MIN_PROMPT = 3
        const val MAX_PROMPT = 1000
        const val MAX_SUMMARY = 500

        /** A Crew Day is one day within five days (addendum 2B.11): a card hold lasts seven. */
        const val CREW_DAY_MAX_DAYS = 5L
    }
}

/**
 * "What do you need?" (Track A 2A, spec §4 steps 1–3, §5.1): the person says what they need (and adds photos); the
 * server drafts it privately and answers what fits: a business they paid before to rebook in one tap, the 2–3 businesses
 * it suggests to ask, a shop to buy from (Wave D), or, with nobody to suggest, a calm ask for Pulse. Nothing is sent to
 * any business until the person picks them and taps Send. One `client_request_id` per wording, kept across retries, so
 * a lost reply never makes a second draft.
 */
@Suppress("TooManyFunctions") // One ask: businesses, people, a Crew Day and the card hold share its state.
@HiltViewModel
class DispatchAskViewModel
    @Inject
    constructor(
        private val dispatch: DispatchRepository,
        files: FilesRepository,
        savedState: SavedStateHandle,
    ) : ViewModel() {
        val homeId: String? = savedState.get<String>(HOME_ID_KEY)?.takeIf { it.isNotBlank() }
        private val _ui = MutableStateFlow(DispatchAskUi())
        val ui: StateFlow<DispatchAskUi> = _ui.asStateFlow()

        val photos = DispatchPhotoUploads(files, viewModelScope)

        private val _sent = MutableSharedFlow<String>(extraBufferCapacity = 1)

        /** The request was sent: its page, by id, opens in this screen's place. */
        val sent: SharedFlow<String> = _sent.asSharedFlow()

        private val _checkout = MutableSharedFlow<PaymentSheetDto>(extraBufferCapacity = 1)

        /** 2B paid help: the card sheet for the hold, before anyone is asked. */
        val checkout: SharedFlow<PaymentSheetDto> = _checkout.asSharedFlow()

        /** The wording and photos the current request id was made for. */
        private var requestFor: Pair<String, List<String>>? = null
        private var requestId: String = UUID.randomUUID().toString()

        init {
            // 2C: a borrow want with nothing up opens here with the server's words, drafted at once (ask_people).
            savedState.get<String>(PROMPT_KEY)?.takeIf { it.isNotBlank() }?.let { words ->
                setPrompt(words)
                draft()
            }
        }

        fun setPrompt(value: String) =
            _ui.update {
                it.copy(prompt = value.take(DispatchAskUi.MAX_PROMPT), error = null, needsHome = false)
            }

        fun setSummary(value: String) = _ui.update { it.copy(summary = value.take(DispatchAskUi.MAX_SUMMARY), error = null) }

        /** Back to the words: the suggestions go; asking again makes a new draft if the words changed. */
        fun edit() = _ui.update { it.copy(draft = null, picked = emptySet(), showsOthers = false, error = null) }

        fun draft() {
            val ui = _ui.value
            val prompt = ui.prompt.trim()
            if (ui.drafting || prompt.length < DispatchAskUi.MIN_PROMPT) return
            if (photos.busy) return _ui.update { it.copy(error = "Wait a moment while your photos upload.") }
            val ids = photos.fileIds
            if (requestFor != prompt to ids) {
                requestFor = prompt to ids
                requestId = UUID.randomUUID().toString()
            }
            _ui.update { it.copy(drafting = true, error = null, needsHome = false) }
            viewModelScope.launch {
                val request =
                    DraftDispatchRequest(
                        prompt = prompt,
                        dispatchKind = null,
                        homeId = homeId,
                        photoFileIds = ids.ifEmpty { null },
                        clientRequestId = requestId,
                    )
                when (val result = dispatch.draft(request)) {
                    is NetworkResult.Success -> shown(result.data)
                    is NetworkResult.Failure ->
                        _ui.update {
                            it.copy(
                                drafting = false,
                                off = result.error.isOff,
                                needsHome = result.error.dispatchCode() == "VERIFIED_HOME_REQUIRED",
                                error = result.error.dispatchMessage("Couldn't look this up. Try again."),
                            )
                        }
                }
            }
        }

        private fun shown(draft: DraftDispatchResponse) {
            val offered = draft.candidatesPreview.orEmpty().filter { it.businessId != null }
            val picked =
                offered
                    .filter { it.preselected == true }
                    .mapNotNull { it.businessId }
                    .take(DispatchAskUi.MAX_PICKED)
                    .toSet()
            _ui.update {
                it.copy(
                    drafting = false,
                    draft = draft,
                    summary = draft.dispatch?.scope?.summary.orEmpty(),
                    picked = picked,
                    showsOthers = false,
                )
            }
        }

        fun toggle(businessId: String) =
            _ui.update { ui ->
                val picked =
                    when {
                        businessId in ui.picked -> ui.picked - businessId
                        ui.picked.size >= DispatchAskUi.MAX_PICKED -> ui.picked
                        else -> ui.picked + businessId
                    }
                ui.copy(picked = picked, error = null)
            }

        /** "Get other quotes instead": the rebook gives way to the list, with the business paid before not ticked. */
        fun showOthers() =
            _ui.update { ui ->
                val others = ui.businesses.drop(1).mapNotNull { it.businessId }.take(DispatchAskUi.MAX_PICKED).toSet()
                ui.copy(showsOthers = true, picked = others)
            }

        /** One tap: ask only the business paid before. */
        fun rebook() {
            val business = _ui.value.rebook?.businessId ?: return
            send(listOf(business))
        }

        /** Sends to the businesses ticked. */
        @Suppress("ReturnCount") // Each refusal before sending ends the tap with its own words.
        fun sendPicked() {
            val ui = _ui.value
            val ordered = ui.businesses.mapNotNull { it.businessId }.filter { it in ui.picked }
            if (ordered.isEmpty()) return _ui.update { it.copy(error = "Choose at least one business.") }
            if (ui.crewDay && ordered.size == 1) {
                val start = ui.start ?: return _ui.update { it.copy(error = "Choose the day for the Crew Day.") }
                if (start.isAfter(LocalDateTime.now().plusDays(DispatchAskUi.CREW_DAY_MAX_DAYS))) {
                    return _ui.update { it.copy(error = "A Crew Day is one day within the next 5 days.") }
                }
                val window = ui.window ?: return
                val dispatchId = ui.draft?.dispatch?.id?.takeIf { it.isNotBlank() } ?: return
                return crewRoute(dispatchId, businessId = ordered.first(), groupId = null, window = window)
            }
            send(ordered)
        }

        private fun send(businessIds: List<String>) {
            val ui = _ui.value
            val drafted = ui.draft?.dispatch ?: return
            val dispatchId = drafted.id.takeIf { it.isNotBlank() } ?: return
            if (ui.sending) return
            val original = drafted.scope?.summary.orEmpty()
            val summary = ui.summary.trim().takeIf { it.isNotEmpty() && it != original.trim() }
            _ui.update { it.copy(sending = true, error = null) }
            viewModelScope.launch {
                when (val result = dispatch.route(dispatchId, businessIds, summary)) {
                    is NetworkResult.Success -> {
                        _ui.update { it.copy(sending = false) }
                        _sent.emit(result.data?.id?.takeIf { it.isNotBlank() } ?: dispatchId)
                    }
                    is NetworkResult.Failure ->
                        _ui.update {
                            it.copy(
                                sending = false,
                                off = result.error.isOff,
                                error = result.error.dispatchMessage("Couldn't send your request. Try again."),
                            )
                        }
                }
            }
        }

        // ─── 2B: people and Crew Days ───────────────────────────────

        fun setStart(value: LocalDateTime) = _ui.update { it.copy(start = value, error = null) }

        fun setHours(value: Int) = _ui.update { it.copy(hours = value) }

        fun setOffer(value: String) =
            _ui.update { it.copy(offer = value.filter { c -> c.isDigit() || c == '.' }.take(MAX_OFFER_CHARS), error = null) }

        fun setCrewDay(on: Boolean) = _ui.update { it.copy(crewDay = on, error = null) }

        /**
         * Asks people privately (the server picks who; the person never sees them). Paid help holds the amount on the card
         * first ([checkout]); after the sheet the same call again starts the asking.
         */
        @Suppress("ReturnCount") // Each refusal before asking ends the tap with its own words.
        fun askPeople() {
            val ui = _ui.value
            val route = ui.peopleRoute ?: return
            val dispatchId = ui.draft?.dispatch?.id?.takeIf { it.isNotBlank() } ?: return
            val window = ui.window ?: return _ui.update { it.copy(error = "Choose when you need it.") }
            val offerCents = if (route == DispatchAskUi.ROUTE_PAID) centsOf(ui.offer) ?: return offerProblem() else null
            if (ui.sending) return
            _ui.update { it.copy(sending = true, error = null) }
            viewModelScope.launch {
                val result = dispatch.routeToPeople(dispatchId, route, window, offerCents, editedSummary())
                _ui.update { it.copy(sending = false) }
                when (result) {
                    is NetworkResult.Success -> {
                        val sheet = result.data.pay?.takeIf { !it.clientSecret.isNullOrBlank() }
                        val routed = result.data.dispatch
                        when {
                            sheet != null -> _checkout.emit(sheet)
                            routed != null && routed.status != STATUS_DRAFTING -> _sent.emit(routed.id.ifBlank { dispatchId })
                            else -> _sent.emit(dispatchId)
                        }
                    }
                    is NetworkResult.Failure -> peopleRefused(result.error)
                }
            }
        }

        private fun peopleRefused(error: app.pantopus.android.data.api.net.NetworkError) {
            val sheet = dispatchRepoSheet(error)
            if (sheet != null) {
                viewModelScope.launch { _checkout.emit(sheet) }
                return
            }
            val nobody = error.dispatchCode() == "NOBODY_AVAILABLE"
            _ui.update {
                it.copy(
                    off = error.isOff,
                    showsOthers = it.showsOthers || nobody,
                    error =
                        if (nobody) {
                            "Nobody near you can take this right now. You can ask a business instead."
                        } else {
                            error.dispatchMessage("Couldn't ask. Try again.")
                        },
                )
            }
        }

        /** A `409 PAYMENT_NOT_AUTHORIZED` (or `HOLD_EXPIRED`) carries the sheet again. */
        private fun dispatchRepoSheet(error: app.pantopus.android.data.api.net.NetworkError): PaymentSheetDto? =
            dispatch.refusedSheet(error)

        /** How the card sheet ended: paid, so the same ask goes again and starts the asking. */
        fun onCheckoutOutcome(outcome: CheckoutOutcome) {
            when (outcome) {
                CheckoutOutcome.Paid -> askPeople()
                CheckoutOutcome.Canceled -> Unit
                is CheckoutOutcome.Declined -> _ui.update { it.copy(error = outcome.message ?: "Your card was declined.") }
            }
        }

        /** Joins the Crew Day already coming near the person: same business, same day. */
        fun joinCrewDay() {
            val ui = _ui.value
            val draft = ui.draft ?: return
            val groupId = draft.crewDay?.groupId ?: return
            val dispatchId = draft.dispatch?.id?.takeIf { it.isNotBlank() } ?: return
            crewRoute(dispatchId, businessId = null, groupId = groupId, window = null)
        }

        private fun crewRoute(
            dispatchId: String,
            businessId: String?,
            groupId: String?,
            window: DispatchWindowDto?,
        ) {
            if (_ui.value.sending) return
            _ui.update { it.copy(sending = true, error = null) }
            viewModelScope.launch {
                val result = dispatch.routeCrewDay(dispatchId, businessId, groupId, window)
                _ui.update { it.copy(sending = false) }
                when (result) {
                    is NetworkResult.Success -> _sent.emit(result.data.dispatch?.id?.takeIf { it.isNotBlank() } ?: dispatchId)
                    is NetworkResult.Failure ->
                        _ui.update {
                            it.copy(
                                off = result.error.isOff,
                                error = result.error.dispatchMessage("Couldn't send your request. Try again."),
                            )
                        }
                }
            }
        }

        private fun editedSummary(): String? {
            val ui = _ui.value
            val original = ui.draft?.dispatch?.scope?.summary.orEmpty()
            return ui.summary.trim().takeIf { it.isNotEmpty() && it != original.trim() }
        }

        private fun centsOf(dollars: String): Int? =
            dollars.trim().toDoubleOrNull()?.let { Math.round(it * CENTS).toInt() }?.takeIf { it in MIN_OFFER..MAX_OFFER }

        private fun offerProblem() = _ui.update { it.copy(error = "Offer from $5.00 to $500.00.") }

        companion object {
            const val HOME_ID_KEY = "homeId"
            const val PROMPT_KEY = "prompt"
            private const val STATUS_DRAFTING = "drafting"
            private const val CENTS = 100
            private const val MIN_OFFER = 500
            private const val MAX_OFFER = 50_000
            private const val MAX_OFFER_CHARS = 7
        }
    }
