@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals

import app.pantopus.android.data.api.models.deals.DealPreviewResponse
import app.pantopus.android.data.api.models.deals.ReadPermission
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.dealCode
import app.pantopus.android.data.deals.dealId
import app.pantopus.android.data.deals.standing
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** The server's reading of the terms on the screen. Nothing of it is written as text. */
data class ReadingOf<out P : ReadPermission>(
    /** What was read last; about older terms while it isn't [settled]. */
    val read: P? = null,
    /** It is of exactly what is on the screen. */
    val settled: Boolean = false,
    /** It couldn't be read: why. */
    val failed: String? = null,
    /** The instructions there are already, where that is why. */
    val existing: String? = null,
    /** Five run already: one of them has to be stopped first, and trying again doesn't help. */
    val full: Boolean = false,
    /** The instructions were changed meanwhile, on another device or by forgetting a preference: what is saved has to be read first. */
    val elsewhere: Boolean = false,
    /** What was understood last, also after a reading that failed: what the words mean and what can be chosen, never a permission. */
    val understood: P? = null,
) {
    override fun toString(): String = "Reading"
}

/** Of terms about a task. */
typealias Reading = ReadingOf<DealPreviewResponse>

/**
 * The terms of "Negotiate for me" as the server understands them, a moment after the last change (drawings 23 and 24). What
 * Pantopus may do is always the server's to say, and only the reading that was shown can be turned on.
 */
class ReadBack<T : Any, P : ReadPermission>(
    private val scope: CoroutineScope,
    /** How much Pantopus does by these terms: with another one, what was read before is another permission, and it goes at once. */
    private val level: (T) -> Any? = { null },
    private val read: suspend (T) -> NetworkResult<P>,
) {
    private val _reading = MutableStateFlow(ReadingOf<P>())
    val reading: StateFlow<ReadingOf<P>> = _reading.asStateFlow()

    private var of: T? = null
    private var job: Job? = null

    /** [terms] are on the screen; null: there is nothing to read. */
    fun follow(
        terms: T?,
        atOnce: Boolean = false,
    ) {
        if (terms == of && _reading.value.failed == null && !atOnce) return
        val first = of == null
        val before = of
        of = terms
        job?.cancel()
        if (terms == null) {
            _reading.update { ReadingOf(understood = it.understood) }
            return
        }
        val anew = before != null && level(before) != level(terms)
        // What was read before is about other terms: it goes when these can't be read.
        _reading.update { it.copy(read = it.read.takeUnless { anew }, settled = false, failed = null) }
        job =
            scope.launch {
                if (!first && !atOnce && !anew) delay(PAUSE)
                _reading.value =
                    when (val result = read(terms)) {
                        is NetworkResult.Success -> ReadingOf(result.data, settled = true, understood = result.data)
                        is NetworkResult.Failure ->
                            ReadingOf(
                                failed = result.error.standing ?: DealWords.COULDNT_LOAD,
                                existing = result.error.dealId,
                                full = result.error.isFull,
                                elsewhere = result.error.dealCode == DealSaver.ELSEWHERE,
                                understood = _reading.value.understood,
                            )
                    }
            }
    }

    fun again() = follow(of, atOnce = true)

    /**
     * [terms] stand on a page that was read anew. They are read back even when they are the same as before: the card they had may
     * have run out, or belong to an older version, and the button would be refused with it for ever.
     */
    fun anew(terms: T?) = follow(terms, atOnce = true)

    /** The phone is online again: what couldn't be read is read now. */
    fun afterOffline() {
        if (_reading.value.failed != null) again()
    }

    private companion object {
        /** The pause in typing before the terms are read back. */
        const val PAUSE = 700L
    }
}

/** "Pantopus can handle 5 at a time. Stop one first." */
internal val NetworkError.isFull: Boolean get() = dealCode == "DEAL_LIMIT"

/** What helps when terms can't be read back: where one can be stopped, or another try. Null: nothing here does. */
internal fun ReadingOf<*>.way(
    onAgain: () -> Unit,
    /** Null where leaving the page would lose what is being written. */
    onTakenCareOf: (() -> Unit)?,
    /** Reads what is saved now; what was typed over the older one goes. */
    onReload: (() -> Unit)? = null,
): DealAction? =
    when {
        elsewhere && onReload != null -> DealAction("Show what’s saved", onReload, tag = "deal.reload")
        !full -> DealAction(DealWords.TRY_AGAIN, onAgain, tag = "deal.again")
        onTakenCareOf != null -> DealAction("See what runs now", onTakenCareOf, tag = "deal.full")
        else -> null
    }
