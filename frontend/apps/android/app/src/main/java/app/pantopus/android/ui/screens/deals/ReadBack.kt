@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals

import app.pantopus.android.data.api.models.deals.DealPreviewResponse
import app.pantopus.android.data.api.models.deals.ReadPermission
import app.pantopus.android.data.api.net.NetworkResult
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
        of = terms
        job?.cancel()
        if (terms == null) {
            _reading.value = ReadingOf()
            return
        }
        // What was read before is about other terms: it goes when these can't be read.
        _reading.update { it.copy(settled = false, failed = null) }
        job =
            scope.launch {
                if (!first && !atOnce) delay(PAUSE)
                _reading.value =
                    when (val result = read(terms)) {
                        is NetworkResult.Success -> ReadingOf(result.data, settled = true)
                        is NetworkResult.Failure -> ReadingOf(failed = result.error.standing ?: DealWords.COULDNT_LOAD)
                    }
            }
    }

    fun again() = follow(of, atOnce = true)

    private companion object {
        /** The pause in typing before the terms are read back. */
        const val PAUSE = 700L
    }
}
