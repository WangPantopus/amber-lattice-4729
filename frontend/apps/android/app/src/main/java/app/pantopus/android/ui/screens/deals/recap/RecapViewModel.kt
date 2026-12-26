@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.recap

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.deals.DealRecapDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.DealSwitches
import app.pantopus.android.data.deals.DealsRepository
import app.pantopus.android.data.deals.standing
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

data class RecapUi(
    val loading: Boolean = true,
    val failed: Boolean = false,
    /** Refused with a reason that a second try doesn't change. */
    val refused: String? = null,
    /** `week` or `month`. */
    val period: String = RecapViewModel.MONTH,
    /** Any day in the time it is about; null: now. */
    val of: String? = null,
    /** Null once it is read: nothing was completed then. */
    val recap: DealRecapDto? = null,
) {
    override fun toString(): String = "RecapUi"
}

/** What was completed in a week or a month, for this person alone (drawing 86). It is read each time and kept nowhere. */
@HiltViewModel
class RecapViewModel
    @Inject
    constructor(
        private val deals: DealsRepository,
        private val switches: DealSwitches,
        private val saved: SavedStateHandle,
    ) : ViewModel() {
        private val _ui =
            MutableStateFlow(
                RecapUi(
                    period = if (saved.get<String>(PERIOD_KEY) == WEEK) WEEK else MONTH,
                    of = saved.get<String>(OF_KEY)?.takeIf { DATE.matches(it) },
                ),
            )
        val ui: StateFlow<RecapUi> = _ui.asStateFlow()
        private var reading: Job? = null

        /** "This week" or "This month": always about now, also when it was opened for the month before. */
        fun look(period: String) {
            saved[PERIOD_KEY] = period
            saved[OF_KEY] = null
            _ui.update { RecapUi(period = period) }
            load()
        }

        fun load() {
            reading?.cancel()
            val asked = _ui.value
            _ui.update { it.copy(loading = true, failed = false, refused = null) }
            reading =
                viewModelScope.launch {
                    when (val answer = deals.recap(asked.period, asked.of)) {
                        is NetworkResult.Success -> _ui.update { it.copy(loading = false, recap = answer.data.recap) }
                        is NetworkResult.Failure -> {
                            if (answer.error == NetworkError.NotFound) switches.refresh()
                            // What was on the page isn't shown as if it were read now.
                            _ui.update { it.copy(loading = false, failed = true, refused = answer.error.standing, recap = null) }
                        }
                    }
                }
        }

        companion object {
            const val PERIOD_KEY = "period"
            const val OF_KEY = "of"
            const val WEEK = "week"
            const val MONTH = "month"
            private val DATE = Regex("""\d{4}-\d{2}-\d{2}""")
        }
    }
