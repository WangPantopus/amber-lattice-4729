package app.pantopus.android.data.tables

import app.pantopus.android.data.api.models.tables.AskTableAgainRequest
import app.pantopus.android.data.api.models.tables.AskTableRequest
import app.pantopus.android.data.api.models.tables.CafeAnswerRequest
import app.pantopus.android.data.api.models.tables.CafeTableDto
import app.pantopus.android.data.api.models.tables.TableActionDto
import app.pantopus.android.data.api.models.tables.TableAsk
import app.pantopus.android.data.api.models.tables.TableChangeRequest
import app.pantopus.android.data.api.models.tables.TableConfirmDto
import app.pantopus.android.data.api.models.tables.TablePlaceDto
import app.pantopus.android.data.api.models.tables.TablePreviewDto
import app.pantopus.android.data.api.models.tables.TableQuestionDto
import app.pantopus.android.data.api.models.tables.TableRequestDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.TableRequestsApi
import com.squareup.moshi.JsonAdapter
import com.squareup.moshi.Moshi
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.withContext
import org.json.JSONObject
import javax.inject.Inject
import javax.inject.Singleton

/** What came of an answer: the request as it stands now, if that is known, and what to say when it didn't go as asked. */
data class TableMoved<T>(
    val request: T?,
    val problem: String? = null,
    /** The café's list no longer has it. */
    val isGone: Boolean = false,
    /** Somebody was faster, and the question about it is on show ([TableRequestsRepository.question]). */
    val asks: Boolean = false,
    /** What the card says of an answer that ended it: "Maya was told that you can't". */
    val note: String? = null,
)

/** What was wanted when one café couldn't: filled in at every café looked at next, until one is asked. */
data class WantedTable(
    val at: String,
    val people: Int,
    val planId: String?,
)

@Singleton
@Suppress("TooManyFunctions") // both sides of one request
class TableRequestsRepository
    @Inject
    constructor(
        private val api: TableRequestsApi,
        moshi: Moshi,
    ) {
        private val mine = moshi.adapter(TableRequestDto::class.java)
        private val cafes = moshi.adapter(CafeTableDto::class.java)
        private val confirms = moshi.adapter(TableConfirmDto::class.java)

        private val _changed = MutableSharedFlow<TableRequestDto>(extraBufferCapacity = 2)

        /** A request as an answer given elsewhere left it: its own page may be under the question. */
        val changed: SharedFlow<TableRequestDto> = _changed.asSharedFlow()

        // ---- the person ----

        /** Until then it is off for the person (`404 TABLE_REQUESTS_OFF`): the cafés' pages ask nothing more. */
        @Volatile private var offUntil = 0L

        /** Where this person may ask; none while the switch is off, or when the business can't be asked. */
        suspend fun places(businessId: String): List<TablePlaceDto> {
            if (System.currentTimeMillis() < offUntil) return emptyList()
            return when (val result = safeApiCall { api.places(businessId) }) {
                is NetworkResult.Success -> result.data.places
                is NetworkResult.Failure -> {
                    if (result.error == NetworkError.NotFound) offUntil = System.currentTimeMillis() + OFF_MS
                    emptyList()
                }
            }
        }

        suspend fun preview(ask: TableAsk): NetworkResult<TablePreviewDto> =
            safeApiCall { api.preview(ask.businessId, ask.locationId, ask.at, ask.people, ask.planId) }

        /** The same [requestId] twice asks once. */
        suspend fun ask(
            ask: TableAsk,
            requestId: String,
        ): NetworkResult<TableRequestDto?> =
            safeApiCall {
                api.ask(AskTableRequest(ask.businessId, ask.locationId, ask.at, ask.people, ask.planId, requestId)).request.also {
                    justAsked = it
                }
            }

        /** The request that was just made: its page opens with it, before it is read again. */
        @Volatile private var justAsked: TableRequestDto? = null

        fun justAsked(id: String): TableRequestDto? = justAsked?.takeIf { it.id == id }

        suspend fun one(id: String): NetworkResult<TableRequestDto?> = safeApiCall { api.one(id).request }

        /**
         * "Take it", "Let it go" or "Take it back": sent once pressed, also when the page is left. [change] is the button's
         * own, with "Take it for 10:00 AM": which change of the plan they take it in spite of.
         */
        suspend fun move(
            id: String,
            kind: String,
            change: String? = null,
        ): TableMoved<TableRequestDto> = send(id, kind, change).also { moved -> moved.request?.let(_changed::tryEmit) }

        private suspend fun send(
            id: String,
            kind: String,
            change: String?,
        ): TableMoved<TableRequestDto> =
            withContext(NonCancellable) {
                val move = MOVES[kind] ?: return@withContext TableMoved(null, NOT_SENT)
                val anyway = change?.takeIf { kind == TAKE }
                val result =
                    safeApiCall { (if (anyway != null) api.takeAnyway(id, TableChangeRequest(anyway)) else api.move(id, move)).request }
                when (result) {
                    is NetworkResult.Success -> TableMoved(result.data)
                    is NetworkResult.Failure -> {
                        val error = result.error
                        if (error.isRefusal) {
                            val confirm = error.part("confirm", confirms)
                            confirm?.let { ask(it, id) }
                            val words = confirm?.title ?: error.message.ifBlank { NOT_SENT }
                            return@withContext TableMoved(error.standing(mine), words, asks = confirm != null)
                        }
                        // Only the answer may have been lost: what is so now decides.
                        val now = (one(id) as? NetworkResult.Success)?.data ?: return@withContext TableMoved(null, MAYBE_SENT)
                        TableMoved(now, NOT_SENT.takeIf { now.state != LEADS_TO[kind] })
                    }
                }
            }

        /**
         * The same café for the plan's new time ([at]); the old table goes back only once the new request is made. The
         * same [requestId] twice asks once.
         */
        suspend fun askAgain(
            id: String,
            at: String,
            requestId: String,
        ): TableMoved<TableRequestDto> =
            withContext(NonCancellable) {
                when (val result = safeApiCall { api.askAgain(id, AskTableAgainRequest(at, requestId)).request }) {
                    is NetworkResult.Success -> TableMoved(result.data)
                    is NetworkResult.Failure -> {
                        val error = result.error
                        val refused = error.isRefusal
                        TableMoved(
                            if (refused) error.standing(mine) else null,
                            if (refused) error.message.ifBlank { NOT_SENT } else MAYBE_SENT,
                        )
                    }
                }
            }

        /** "Keep it", once for this change of the plan. A lost answer is looked up: the button goes once it is kept. */
        suspend fun keep(
            id: String,
            change: String,
        ): TableMoved<TableRequestDto> =
            withContext(NonCancellable) {
                val moved =
                    when (val result = safeApiCall { api.keep(id, TableChangeRequest(change)).request }) {
                        is NetworkResult.Success -> TableMoved(result.data)
                        is NetworkResult.Failure -> {
                            val error = result.error
                            val now = if (error.isRefusal) error.standing(mine) else (one(id) as? NetworkResult.Success)?.data
                            val kept = !error.isRefusal && now != null && now.actions.none { it.kind == KEEP && it.change == change }
                            val words =
                                when {
                                    error.isRefusal -> error.message.ifBlank { NOT_SENT }
                                    now == null -> MAYBE_SENT
                                    else -> NOT_SENT
                                }
                            TableMoved(now, words.takeUnless { kept })
                        }
                    }
                moved.also { it.request?.let(_changed::tryEmit) }
            }

        // ---- after another café's no ----

        private var wanted: Pair<WantedTable, Long>? = null

        fun remember(action: TableActionDto) {
            val at = action.at ?: return
            val people = action.people ?: return
            wanted = WantedTable(at, people, action.planId) to System.currentTimeMillis() + WANTED_MS
        }

        fun wanted(): WantedTable? = wanted?.takeIf { it.second > System.currentTimeMillis() }?.first

        fun forgetWanted() {
            wanted = null
        }

        // ---- after a plan moved ----

        private val _question = MutableStateFlow<TableQuestionDto?>(null)

        /** "Let the table go too?": Pantopus never lets it go by itself. */
        val question: StateFlow<TableQuestionDto?> = _question.asStateFlow()

        fun planMoved(question: TableQuestionDto?) {
            if (question != null) _question.value = question
        }

        /** "Alder Cup just said yes. Let it go?": over whatever is on show, before any other question. */
        private fun ask(
            confirm: TableConfirmDto,
            id: String,
        ) = _question.update { now ->
            val rest = if (now?.actions.orEmpty().any { it.requestId == id }) now?.next else now
            val go = TableActionDto(kind = "table_let_go", label = confirm.yes, requestId = id)
            TableQuestionDto(confirm.title, confirm.line, listOf(go, TableActionDto(kind = "keep", label = confirm.no)), rest)
        }

        /** The next café with a table for the same plan is asked about then. */
        fun questionAnswered() {
            _question.value = _question.value?.next
        }

        // ---- the café ----

        suspend fun cafeTables(businessId: String): NetworkResult<List<CafeTableDto>> =
            safeApiCall(surfaceForbiddenBody = true) { api.cafeTables(businessId).requests }

        suspend fun answer(
            businessId: String,
            request: CafeTableDto,
            answer: CafeAnswerRequest,
        ): TableMoved<CafeTableDto> =
            withContext(NonCancellable) {
                when (val result = safeApiCall { api.answer(businessId, request.id, answer) }) {
                    is NetworkResult.Success ->
                        TableMoved(result.data.request, isGone = result.data.request == null, note = result.data.note)
                    is NetworkResult.Failure -> {
                        val error = result.error
                        if (error.isRefusal) return@withContext TableMoved(error.standing(cafes), error.message.ifBlank { NOT_SENT })
                        val list =
                            (cafeTables(businessId) as? NetworkResult.Success)?.data
                                ?: return@withContext TableMoved(null, MAYBE_SENT)
                        val now = list.firstOrNull { it.id == request.id }
                        // An offer nobody has said yes to is taken back as a "no": that one is gone too.
                        val leads = LEADS_TO[answer.answer].takeUnless { answer.answer == "take_back" && request.state == "other_time" }
                        TableMoved(now, NOT_SENT.takeIf { now?.state != leads }, isGone = now == null)
                    }
                }
            }

        /** Signing out: the next person starts from nothing. */
        fun clear() {
            offUntil = 0L
            wanted = null
            justAsked = null
            _question.value = null
        }

        companion object {
            const val NOT_SENT = "That didn't send. Try again."
            const val MAYBE_SENT = "We don't know yet if that went through. You can try again: it counts once."
            const val KEEP = "table_keep"
            private const val TAKE = "table_take"
            private const val WANTED_MS = 30 * 60_000L
            private const val OFF_MS = 10 * 60_000L
            private val MOVES = mapOf(TAKE to "take", "table_let_go" to "let-go", "table_withdraw" to "withdraw")
            private val LEADS_TO =
                mapOf(
                    TAKE to "taken",
                    "table_let_go" to "let_go",
                    "table_withdraw" to "withdrawn",
                    "hold" to "held",
                    "other_time" to "other_time",
                    "take_back" to "fell_through",
                )
            private const val TIMED_OUT = 408
            private val REFUSALS = 400..499

            fun isMove(kind: String): Boolean = kind in MOVES

            /** A clear no. Anything else may have arrived, and only its answer was lost. */
            val NetworkError.isRefusal: Boolean get() = (code ?: 0) in REFUSALS && code != TIMED_OUT

            /** Somebody was faster, or the time is over: the refusal carries the request as it stands. */
            private fun <T> NetworkError.standing(adapter: JsonAdapter<T>): T? = part("request", adapter)

            private fun <T> NetworkError.part(
                name: String,
                adapter: JsonAdapter<T>,
            ): T? {
                val body = (this as? NetworkError.ClientError)?.body ?: return null
                return runCatching { JSONObject(body).optJSONObject(name)?.let { adapter.fromJson(it.toString()) } }.getOrNull()
            }
        }
    }
