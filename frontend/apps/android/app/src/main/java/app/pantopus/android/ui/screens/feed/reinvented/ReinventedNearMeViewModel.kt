package app.pantopus.android.ui.screens.feed.reinvented

import androidx.lifecycle.ViewModel
import app.pantopus.android.data.homes.RootTabOrder
import app.pantopus.android.data.location.LocationProvider
import app.pantopus.android.data.location.UserCoordinate
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject

/** What "See what's near me" ([ReinventedNearMeChip]) asks: whether the person has a Home, and where the phone is. */
@HiltViewModel
class ReinventedNearMeViewModel
    @Inject
    constructor(
        private val order: RootTabOrder,
        private val location: LocationProvider,
    ) : ViewModel() {
        /** The person has no Home, as this phone last read it. */
        fun noHome(): Boolean = order.knownNoHome()

        /** Where the phone is now, once location is allowed; null when it can't tell in time. */
        suspend fun locate(): UserCoordinate? = location.requestCurrent(LOCATE_MILLIS)

        private companion object {
            const val LOCATE_MILLIS = 6_000L
        }
    }
