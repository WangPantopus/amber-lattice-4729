@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.learning

import app.pantopus.android.data.api.models.deals.FieldsPreviewResponse
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.DealsRepository
import app.pantopus.android.data.deals.FieldsAsk
import app.pantopus.android.data.deals.RepeatsRepository
import app.pantopus.android.data.deals.dealCode
import app.pantopus.android.data.deals.dealId
import app.pantopus.android.data.deals.standing
import app.pantopus.android.data.gigs.GigAdultAsk
import app.pantopus.android.ui.screens.deals.DealSaved
import app.pantopus.android.ui.screens.deals.DealSaver
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.deals.handle.TermsProblem
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.Instant

/** The server's reading of the terms on the screen. */
data class FieldsReading(
    /** What was read last; about older terms while it isn't [settled]. */
    val read: FieldsPreviewResponse? = null,
    val settled: Boolean = false,
    /** It couldn't be read: why. */
    val failed: String? = null,
    /** The same one runs already: the way to it. */
    val existing: String? = null,
    /** It was changed on another device: what is saved now has to be read first. */
    val elsewhere: Boolean = false,
) {
    override fun toString(): String = "FieldsReading"
}

/** Reads the terms back a moment after the last change. Only what was read, and is on the screen, can be turned on. */
class FieldsReadBack(
    private val scope: CoroutineScope,
    private val repeats: RepeatsRepository,
) {
    private val _reading = MutableStateFlow(FieldsReading())
    val reading: StateFlow<FieldsReading> = _reading.asStateFlow()

    private var of: FieldsAsk? = null
    private var job: Job? = null

    /** [ask] is on the screen; null: something in it can't be read as it is typed. */
    fun follow(
        ask: FieldsAsk?,
        atOnce: Boolean = false,
    ) {
        if (ask == of && _reading.value.failed == null && !atOnce) return
        val first = of == null
        of = ask
        job?.cancel()
        if (ask == null) {
            _reading.value = FieldsReading()
            return
        }
        _reading.update { it.copy(settled = false, failed = null, existing = null, elsewhere = false) }
        job =
            scope.launch {
                if (!first && !atOnce) delay(PAUSE)
                _reading.value =
                    when (val result = repeats.preview(ask)) {
                        is NetworkResult.Success -> FieldsReading(result.data, settled = true)
                        is NetworkResult.Failure -> result.error.asReading()
                    }
            }
    }

    fun again() = follow(of, atOnce = true)

    private fun NetworkError.asReading() =
        FieldsReading(
            failed = standing ?: DealWords.COULDNT_LOAD,
            existing = dealId.takeIf { dealCode == "DEAL_EXISTS" },
            elsewhere = dealCode == "DEAL_CHANGED",
        )

    private companion object {
        const val PAUSE = 700L
    }
}

/** Turns on exactly what was read. A reading that is about to run out is read once more, and has to say the same. */
class FieldsSaver(
    private val repeats: RepeatsRepository,
    deals: DealsRepository,
) {
    private val saver = DealSaver(deals)

    suspend fun start(
        ask: FieldsAsk,
        shown: FieldsPreviewResponse,
    ): DealSaved {
        val missing = shown.problems.filter { it.code != GigAdultAsk.ADULT_CONFIRM_NEEDED }
        if (missing.isNotEmpty()) return DealSaved.Problems(missing.map { TermsProblem(it.field, it.line) })
        val card =
            shown.cardId?.takeIf { shown.isFresh }
                ?: when (val again = repeats.preview(ask, asksAge = true)) {
                    is NetworkResult.Failure -> return refused(again.error)
                    is NetworkResult.Success -> again.data.takeIf { it.permission == shown.permission }?.cardId
                }
        return if (card == null) DealSaved.Refused(CHANGED, changed = true) else saver.turnOn(card)
    }

    private fun refused(error: NetworkError): DealSaved =
        error.dealId?.takeIf { error.dealCode == "DEAL_EXISTS" }?.let { DealSaved.Exists(it, error.message) }
            ?: DealSaved.Refused(error.said(DealWords.UNHEARD), elsewhere = error.dealCode == "DEAL_CHANGED")

    private val FieldsPreviewResponse.isFresh: Boolean
        get() = expiresAt?.let { runCatching { Instant.parse(it) }.getOrNull() }?.isAfter(Instant.now().plusSeconds(MARGIN)) == true

    private val FieldsPreviewResponse.permission: List<String> get() = allowed + never + listOfNotNull(othersSee)

    private companion object {
        const val MARGIN = 60L
        const val CHANGED = "What I may do has changed. Read it once more."
    }
}
