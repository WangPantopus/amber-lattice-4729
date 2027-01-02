package app.pantopus.android.ui.screens.crewday.crew

import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.asSharedFlow
import javax.inject.Inject
import javax.inject.Singleton

/** One page with money was refused: the pages with money under it may not be this person's any more either, also without signal. */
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
