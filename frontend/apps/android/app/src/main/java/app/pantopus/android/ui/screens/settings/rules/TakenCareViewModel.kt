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
import app.pantopus.android.ui.screens.deals.work.DealControls
import app.pantopus.android.ui.components.ToastKind
import app.pantopus.android.ui.components.ToastMessage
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
private const val UNSURE = "We couldn't tell if that went through."

/** Opens the sheet that tells a plan's group; nothing is sent before the tap there. */
internal const val TELL_GROUP = "plan_tell_open"

/** Letting a held table go can't be taken back: it asks once. */
internal const val TABLE_LET_GO = "table_let_go"

/** The buttons this build knows how to press (contract section 4.1); one it doesn't is left out. */
internal val AICareControlDto.isKnown: Boolean
    get() =
        when (kind) {
            "open" -> link?.let(DeepLinkRouter::canRoute) == true
            "pause", "turn_on", "extend", "delete_rule", "cancel_check_back", "delete_alert", TAKE_BACK, TAKE_BACK_REFUND -> id != null
            TELL_GROUP -> planId != null || id != null
            "table_withdraw", TABLE_LET_GO -> id != null
            // On its row in Off; everything else a deal can do is on its own page.
            DealControls.RESUME -> id != null
            else -> false
        }

/** Controls that take the thing away: its own page closes with it. */
private val ENDS_IT = setOf("delete_rule", "cancel_check_back", "delete_alert", TAKE_BACK, TAKE_BACK_REFUND)

/** What is being saved now, on the page or on one thing. */
data class TakenCareWork(
    /** "Pausing…" or "Resuming…". */
    val all: String? = null,
    /** The control at work, by its thing and kind. */
    val control: String? = null,
)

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
            if (thingId == null) repo.takeWords()?.let { say(it, ToastKind.Success) }
            read(force = true)
        }

        /** Something changed while it is on show. */
        fun recheck() = read(force = false)

        private fun read(force: Boolean) {
            viewModelScope.launch { readNow(force) }
        }

        private suspend fun readNow(force: Boolean) {
            looks.update { it + 1 }
            val stored = repo.page(force)
            if (stored.failure == NetworkError.NotFound) feature.serverSaysOff()
        }

        fun pauseAll() = all("Pausing…", done = null) { repo.pause() }

        /** From the question that names the deals: true only once the server has said that it is paused. */
        suspend fun pauseAllNow(): Boolean =
            withContext(NonCancellable) {
                when (val result = repo.pause()) {
                    is NetworkResult.Success -> result.data.paused != null
                    is NetworkResult.Failure -> {
                        if (result.error == NetworkError.NotFound) feature.serverSaysOff()
                        // It may have gone through: the page says how it is now.
                        readNow(force = true)
                        page.value.data?.paused != null
                    }
                }
            }

        fun resumeAll() = all("Resuming…", done = "Everything is back on. Nothing is sent late.") { repo.resume() }

        private fun all(
            working: String,
            done: String?,
            send: suspend () -> NetworkResult<AITakenCareResponse>,
        ) {
            if (_work.value.all != null) return
            _work.update { it.copy(all = working) }
            viewModelScope.launch {
                when (val result = send()) {
                    is NetworkResult.Success -> done?.let { say(it, ToastKind.Success) }
                    is NetworkResult.Failure -> {
                        if (result.error == NetworkError.NotFound) feature.serverSaysOff()
                        say(NOT_SAVED, ToastKind.Error)
                    }
                }
                _work.update { it.copy(all = null) }
            }
        }

        @Suppress("CyclomaticComplexMethod") // one branch for each button
        fun run(
            row: AICareRowDto,
            control: AICareControlDto,
        ) {
            val id = control.id ?: return
            if (_work.value.control != null) return
            _work.update { it.copy(control = workKey(row, control)) }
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
                        // Taken back on the card itself, for both of them.
                        TAKE_BACK -> chatItems.act(id, "cancel", emptyMap(), base = null)
                        // Until the shop has answered; the order says what is so after that.
                        TAKE_BACK_REFUND -> takeBackRefund(id)
                        else -> NetworkResult.Success(Unit)
                    }
                val error = (result as? NetworkResult.Failure)?.error
                // Already gone counts as done: the page is read again either way.
                val ends = control.kind in ENDS_IT && (error == null || error == NetworkError.NotFound)
                if (ends && control.kind == TAKE_BACK) repo.sayOnTheList(TAKEN_BACK)
                if (ends && control.kind == TAKE_BACK_REFUND) repo.sayOnTheList("Taken back")
                if (ends && thingId != null) _gone.value = true
                // A refusal says why ("You already have a weekly plan…"); anything else, that it didn't save.
                if (error != null && error != NetworkError.NotFound) {
                    val otherwise = if (control.kind == TAKE_BACK_REFUND) UNSURE else NOT_SAVED
                    say(error.message.takeIf { (error.code ?: 0) in REFUSALS && it.isNotBlank() } ?: otherwise, ToastKind.Error)
                }
                readNow(force = true)
                _work.update { it.copy(control = null) }
            }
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
                readNow(force = true)
                _work.update { it.copy(control = null) }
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
