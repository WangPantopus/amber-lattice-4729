package app.pantopus.android.ui.screens.away

import app.pantopus.android.data.api.models.homes.MyHome
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.homes.HomesRepository
import app.pantopus.android.ui.screens.place.today.NeedsNow
import javax.inject.Inject

/** A home travel dates can be for, by the names both pages about them use. */
data class TripHome(
    val id: String,
    /** "14 Alder Lane". */
    val street: String,
    /** "14 Alder Lane, Camas". */
    val address: String,
)

/** The homes this person lives in, for their travel dates: somebody with two is told which one the dates are for. */
class TripHomes
    @Inject
    constructor(
        private val homes: HomesRepository,
        private val needs: NeedsNow,
    ) {
        /** The one Today shows first, then the person's default; null when they couldn't be read. */
        suspend fun mine(): List<TripHome>? {
            val read = (homes.myHomes() as? NetworkResult.Success)?.data?.homes ?: return null
            val shown = needs.shownHome
            // A guest pass or a service visit isn't living there.
            return read
                .filter { it.roleBase !in NOT_LIVING_THERE }
                .sortedWith(compareBy({ it.id != shown }, { it.isDefault != true }))
                .map { it.forATrip() }
        }

        private fun MyHome.forATrip(): TripHome {
            val street = address?.substringBefore(',')?.trim()?.ifEmpty { null } ?: name?.trim()?.ifEmpty { null } ?: "Your home"
            return TripHome(id, street, listOfNotNull(street, city?.trim()?.ifEmpty { null }).joinToString(", "))
        }

        private companion object {
            val NOT_LIVING_THERE = setOf("guest", "service_provider")
        }
    }
