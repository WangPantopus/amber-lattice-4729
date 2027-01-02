package app.pantopus.android.ui.screens.crewday.crew

import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.asSharedFlow
import javax.inject.Inject
import javax.inject.Singleton

/**
 * One page with money was refused: the others that stand open under it may not be this person's any more either, also without signal. A statement
 * and the results can lie on each other in any order, so each tells it and each hears it, but only while it shows something: one that is
 * empty already has nothing to lose, and the two would ask each other forever. The season plan empties itself whenever another page covers it.
 */
@Singleton
class CrewDayMoneyLoss
    @Inject
    constructor() {
        private val _refused = MutableSharedFlow<String>(extraBufferCapacity = 8)

        /** The business whose money was refused. */
        val refused: SharedFlow<String> = _refused.asSharedFlow()

        fun tell(businessId: String) {
            _refused.tryEmit(businessId)
        }
    }
