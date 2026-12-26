@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.settings.rules

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.core.routing.DeepLinkRouter
import app.pantopus.android.data.ai.AITakenCareRepository
import app.pantopus.android.data.api.models.ai.AICareControlDto
import app.pantopus.android.data.api.models.ai.AICareReceiptDto
import app.pantopus.android.data.api.models.ai.AICareRowDto
import app.pantopus.android.data.api.models.ai.AITakenCareResponse
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.chats.ChatItemRepository
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.data.orders.StorefrontOrdersRepository
import app.pantopus.android.data.store.Stored
import app.pantopus.android.data.tables.TableRequestsRepository
import app.pantopus.android.data.takencare.TakenCareFeature
import app.pantopus.android.ui.components.ToastKind
import app.pantopus.android.ui.components.ToastMessage
import app.pantopus.android.ui.screens.deals.work.DealControls
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import javax.inject.Inject

/** What was asked of someone at home (contract 12, section 7.1): its id is the message in their chat. */
private const val TAKE_BACK = "take_back_ask"
private const val TAKEN_BACK = "Yours again"

/** Asking a shop for money back (contract 14, section 10): its id is the order. */
private const val TAKE_BACK_REFUND = "take_back_refund"
private const val NOT_SAVED = "That didn't save. Try again."
internal const val UNSURE = "We couldn't tell if that went through."

/** A thing that was deleted, or ended, meanwhile. */
internal const val NOT_HERE = "That isn't here any more."

/** Opens the sheet that tells a plan's group; nothing is sent before the tap there. */
internal const val TELL_GROUP = "plan_tell_open"

/** Letting a held table go can't be taken back: it asks once. */
internal const val TABLE_LET_GO = "table_let_go"

/** Something that repeats is read again on its form before anything starts. */
internal val REPEATS = setOf("repeat_resume", "repeat_again")

/** A search somebody at home shared, on the list of whoever joined it (docs/product/deal-agent/11-household-search-contract.md). */
internal const val DEAL_HOME = "deal_home"
internal const val HOME_OPEN = "home_open"
internal const val HOME_LEAVE = "home_leave"

/** The buttons this build knows how to press (contract section 4.1); one it doesn't is left out. */
internal val AICareControlDto.isKnown: Boolean
    get() =
        when (kind) {
            "open" -> link?.let(DeepLinkRouter::canRoute) == true
            "pause", "turn_on", "extend", "delete_rule", "cancel_check_back", "delete_alert", TAKE_BACK, TAKE_BACK_REFUND -> id != null
            HOME_LEAVE, HOME_OPEN -> id != null
            TELL_GROUP -> planId != null || id != null
            "table_withdraw", TABLE_LET_GO -> id != null
            // On its row in Off; everything else a deal can do is on its own page.
            DealControls.RESUME, in REPEATS -> id != null
            else -> false
        }

/** Controls that take the thing away: its own page closes with it. */
private val ENDS_IT = setOf("delete_rule", "cancel_check_back", "delete_alert", HOME_LEAVE, TAKE_BACK, TAKE_BACK_REFUND)

/** What is being saved now, on the page or on one thing. */
data class TakenCareWork(
    /** "Pausing…" or "Resuming…". */
    val all: String? = null,
    /** The control at work, by its thing and kind. */
    val control: String? = null,
    /** The last tap's answer was lost, and the page couldn't be read since: nobody can say what became of it. */
    val unsure: Boolean = false,
)

/** What the page says of a tap whose answer was lost. */
private enum class Told { Worked, DidNot, Unknown }

/**
 * Taken care of, and the page about each thing (`taken_care_of`; docs/product/autopilot-v2/10-first-part-contract.md,
 * section 4). Both read one answer, kept in the screens' store, so what is changed on one is changed on the other. It
 * keeps everything the older "What Pantopus does for you" could do: switching a rule off and on, extending and deleting
 * it, why it stopped and its last runs.
 */
@HiltViewModel
class TakenCareViewModel
    @Inject
    constructor(
        private val repo: AITakenCareRepository,
        private val feature: TakenCareFeature,
        private val chatItems: ChatItemRepository,
        private val orders: StorefrontOrdersRepository,
        private val tables: TableRequestsRepository,
        network: NetworkMonitor,
        savedState: SavedStateHandle,
    ) : ViewModel() {
        val online: StateFlow<Boolean> = network.isOnline

        /** The one thing this page is about; null on the list. */
        val thingId: String? = savedState.get<String>(THING_KEY)

        /** Moves when the page is read, so it follows the entry the store holds now, not one it has let go. */
        private val looks = MutableStateFlow(0)

        /** Collected for as long as this page exists: the store trims, in the background, what nobody is looking at. */
        @OptIn(ExperimentalCoroutinesApi::class)
        val page: StateFlow<Stored<AITakenCareResponse>> =
            looks
                .flatMapLatest { repo.pageState() }
                .stateIn(viewModelScope, SharingStarted.Eagerly, repo.pageState().value)

        private val _work = MutableStateFlow(TakenCareWork())
        val work: StateFlow<TakenCareWork> = _work.asStateFlow()

        private val _toast = MutableStateFlow<ToastMessage?>(null)
        val toast: StateFlow<ToastMessage?> = _toast.asStateFlow()

        /** The thing went (deleted, cancelled, or gone meanwhile): its page closes. */
        private val _gone = MutableStateFlow(false)
        val gone: StateFlow<Boolean> = _gone.asStateFlow()

        /** The page appeared, or the person pulled it. */
        fun load() {
            // What was just done on a thing's own page, which has closed.
            if (thingId == null) repo.takeWords()?.let { say(it, if (it == NOT_HERE) ToastKind.Neutral else ToastKind.Success) }
            read(force = true)
        }

        /** Something changed while it is on show. */
        fun recheck() = read(force = false)

        private fun read(force: Boolean) {
            viewModelScope.launch { readNow(force) }
        }

        private suspend fun readNow(force: Boolean): Stored<AITakenCareResponse> {
            looks.update { it + 1 }
            val stored = repo.page(force)
            if (stored.failure == NetworkError.NotFound) feature.serverSaysOff()
            stored.data?.takeIf { stored.failure == null }?.let { data ->
                // It is on the page now, whatever became of the last tap.
                _work.update { it.copy(unsure = false) }
                leaveIfGone(data)
            }
            return stored
        }

        /** Deleted or ended somewhere else while its page is open: no button here does anything any more. */
        private fun leaveIfGone(data: AITakenCareResponse) {
            val id = thingId ?: return
            if (data.thing(id) != null) {
                seen = true
                return
            }
            if (!seen || _gone.value || _work.value.control != null) return
            repo.sayOnTheList(NOT_HERE)
            _gone.value = true
        }

        /** This page has shown its thing. One opened after the thing had gone says so itself. */
        private var seen = false

        private fun AITakenCareResponse.thing(id: String): AICareRowDto? = (comingUp + off).firstOrNull { it.id == id }

        fun pauseAll() = all("Pausing…", done = null, worked = { it.paused != null }) { repo.pause() }

        fun resumeAll() =
            all("Resuming…", done = "Everything is back on. Nothing is sent late.", worked = { it.paused == null }) { repo.resume() }

        /** From the question that names the deals: true only once the server has said that it is paused. */
        suspend fun pauseAllNow(): Boolean =
            withContext(NonCancellable) {
                when (val result = repo.pause()) {
                    is NetworkResult.Success -> result.data.paused != null
                    is NetworkResult.Failure -> {
                        if (result.error == NetworkError.NotFound) feature.serverSaysOff()
                        // It may have gone through: the page, read again, decides.
                        whatThePageSays { it.paused != null } == Told.Worked
                    }
                }
            }

        private fun all(
            working: String,
            done: String?,
            worked: (AITakenCareResponse) -> Boolean,
            send: suspend () -> NetworkResult<AITakenCareResponse>,
        ) {
            if (_work.value.all != null) return
            _work.update { it.copy(all = working, unsure = false) }
            viewModelScope.launch {
                val error = (send() as? NetworkResult.Failure)?.error
                if (error == NetworkError.NotFound) feature.serverSaysOff()
                val told =
                    when {
                        error == null -> Told.Worked
                        (error.code ?: 0) in REFUSALS -> Told.DidNot
                        else -> whatThePageSays(worked)
                    }
                _work.update { it.copy(all = null, unsure = told == Told.Unknown) }
                when (told) {
                    Told.Worked -> done?.let { say(it, ToastKind.Success) }
                    Told.DidNot -> say(NOT_SAVED, ToastKind.Error)
                    Told.Unknown -> Unit
                }
            }
        }

        /** The answer was lost, which says nothing about the tap: the page, read again, decides. */
        private suspend fun whatThePageSays(worked: (AITakenCareResponse) -> Boolean): Told {
            val stored = readNow(force = true)
            val now = stored.data?.takeIf { stored.failure == null } ?: return Told.Unknown
            return if (worked(now)) Told.Worked else Told.DidNot
        }

        @Suppress("CyclomaticComplexMethod") // one branch for each button
        fun run(
            row: AICareRowDto,
            control: AICareControlDto,
        ) {
            val id = control.id ?: return
            if (_work.value.control != null) return
            _work.update { it.copy(control = workKey(row, control), unsure = false) }
            if (TableRequestsRepository.isMove(control.kind)) return moveTable(id, control.kind)
            viewModelScope.launch {
                val result =
                    when (control.kind) {
                        "pause" -> repo.setRuleOn(id, on = false)
                        "turn_on" -> repo.setRuleOn(id, on = true)
                        "extend" -> repo.extendRule(id)
                        "delete_rule" -> repo.deleteRule(id)
                        "cancel_check_back" -> repo.cancelCheckBack(id)
                        "delete_alert" -> repo.deleteAlert(id)
                        HOME_LEAVE -> repo.leaveHomeSearch(id)
                        // Taken back on the card itself, for both of them.
                        TAKE_BACK -> chatItems.act(id, "cancel", emptyMap(), base = null)
                        // Until the shop has answered; the order says what is so after that.
                        TAKE_BACK_REFUND -> takeBackRefund(id)
                        else -> NetworkResult.Success(Unit)
                    }
                val error = (result as? NetworkResult.Failure)?.error
                val gone = error == NetworkError.NotFound
                val refused = (error?.code ?: 0) in REFUSALS && !gone
                val stored = readNow(force = true)
                val now = stored.data?.takeIf { stored.failure == null }
                val told =
                    when {
                        error == null || gone -> Told.Worked
                        refused -> Told.DidNot
                        now == null -> Told.Unknown
                        // The answer was lost: a row that no longer offers this very button has done it.
                        now.thing(row.id)?.controls?.contains(control) == true -> Told.DidNot
                        else -> Told.Worked
                    }
                _work.update { it.copy(control = null, unsure = told == Told.Unknown) }
                // The whole page is off for this person: it closes by itself.
                if (stored.failure == NetworkError.NotFound) return@launch
                when {
                    // Already gone counts as done, for a button that ends it.
                    told == Told.Worked && control.kind in ENDS_IT -> leave(control.kind)
                    gone -> if (thingId != null) leaveWith(NOT_HERE) else say(NOT_HERE, ToastKind.Neutral)
                    // A refusal says why ("You already have a weekly plan…"); anything else, that it didn't save.
                    told == Told.DidNot -> say(error?.message?.takeIf { refused && it.isNotBlank() } ?: NOT_SAVED, ToastKind.Error)
                    // It ended somewhere else while this was on its way.
                    else -> now?.let(::leaveIfGone)
                }
            }
        }

        private fun leave(kind: String) {
            val words = mapOf(TAKE_BACK to TAKEN_BACK, TAKE_BACK_REFUND to "Taken back")[kind]
            if (thingId != null) leaveWith(words) else words?.let { say(it, ToastKind.Success) }
        }

        /** Back to the list, which says it once. */
        private fun leaveWith(words: String?) {
            words?.let(repo::sayOnTheList)
            _gone.value = true
        }

        private fun moveTable(
            id: String,
            kind: String,
        ) {
            viewModelScope.launch {
                val moved = tables.move(id, kind)
                val problem = moved.problem
                if (problem == null) {
                    repo.sayOnTheList(moved.request?.title ?: "Taken back")
                    if (thingId != null) _gone.value = true
                } else {
                    say(problem, ToastKind.Error)
                }
                val stored = readNow(force = true)
                _work.update { it.copy(control = null) }
                stored.data?.takeIf { stored.failure == null }?.let(::leaveIfGone)
            }
        }

        /** Sent once pressed, also when the page is left. A lost answer isn't a no: the order says whether it went through. */
        private suspend fun takeBackRefund(orderId: String): NetworkResult<Unit> =
            withContext(NonCancellable) {
                val answer = orders.takeBackHelp(orderId)
                val error = answer.error ?: return@withContext NetworkResult.Success(Unit)
                if ((error.code ?: 0) in REFUSALS) return@withContext NetworkResult.Failure(error)
                val now = answer.order ?: (orders.order(orderId) as? NetworkResult.Success)?.data
                val state = now?.help?.state
                if (state != null && state != "asked") NetworkResult.Success(Unit) else NetworkResult.Failure(error)
            }

        fun consumeToast() {
            _toast.value = null
        }

        private fun say(
            words: String,
            kind: ToastKind,
        ) {
            _toast.value = ToastMessage(words, kind)
        }

        companion object {
            /** The thing's id, in its page's route. */
            const val THING_KEY = "careThingId"

            /** The server's own refusals of a change, whose words are for the person. */
            private val REFUSALS = 400..499

            fun workKey(
                row: AICareRowDto,
                control: AICareControlDto,
            ): String = "${row.id}|${control.kind}"
        }
    }

/** What was done before today (contract section 4.4), a page at a time. */
data class CareEarlierState(
    val items: List<AICareReceiptDto> = emptyList(),
    val next: String? = null,
    val loading: Boolean = true,
    val failed: Boolean = false,
    /** The first page has answered. */
    val loaded: Boolean = false,
)

@HiltViewModel
class CareEarlierViewModel
    @Inject
    constructor(
        private val repo: AITakenCareRepository,
        private val feature: TakenCareFeature,
    ) : ViewModel() {
        private val _state = MutableStateFlow(CareEarlierState())
        val state: StateFlow<CareEarlierState> = _state.asStateFlow()

        init {
            read(before = null)
        }

        fun retry() = read(_state.value.next)

        fun more() {
            val current = _state.value
            if (!current.loading && !current.failed) current.next?.let { read(it) }
        }

        private fun read(before: String?) {
            _state.update { it.copy(loading = true, failed = false) }
            viewModelScope.launch {
                when (val result = repo.earlier(before)) {
                    is NetworkResult.Success ->
                        _state.update { old ->
                            val kept = if (before == null) emptyList() else old.items
                            CareEarlierState(
                                (kept + result.data.items).distinctBy { it.id },
                                result.data.nextBefore,
                                loading = false,
                                loaded = true,
                            )
                        }
                    is NetworkResult.Failure -> {
                        if (result.error == NetworkError.NotFound) feature.serverSaysOff()
                        // A place in the list the server can't read any more: from the start.
                        if (before != null && result.error.code == HTTP_BAD_REQUEST) {
                            read(before = null)
                        } else {
                            _state.update { it.copy(loading = false, failed = true) }
                        }
                    }
                }
            }
        }

        private companion object {
            const val HTTP_BAD_REQUEST = 400
        }
    }
