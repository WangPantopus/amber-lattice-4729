package app.pantopus.android.ui.screens.crewday.crew

import app.pantopus.android.data.api.models.crewday.CrewDayDetailDto
import app.pantopus.android.data.api.models.crewday.CrewDayHomeDto
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.asSharedFlow
import javax.inject.Inject
import javax.inject.Singleton

/**
 * One page with money was refused: the others that stand open under it may not be this person's any more either, also without
 * signal. A statement and the results can lie on each other in any order, so each tells it and each hears it, but only while it
 * shows something: one that is empty already has nothing to lose, and the two would ask each other forever. The day's own page
 * only hears it and stays, [withoutMoney]. The season plan empties itself whenever another page covers it.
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

/** The day for somebody who may not see its money: every sum is gone, and the rest stays. Prices the offer itself names are no secret. */
internal fun CrewDayDetailDto.withoutMoney(): CrewDayDetailDto =
    copy(
        money = null,
        credits = emptyList(),
        worth = null,
        worthText = null,
        groups = groups.map { group -> group.copy(homes = group.homes.map { it.withoutMoney() }) },
        routes =
            routes.map { route ->
                route.copy(stops = route.stops.map { it.withoutMoney() }, offRoute = route.offRoute.map { it.withoutMoney() })
            },
    )

private fun CrewDayHomeDto.withoutMoney(): CrewDayHomeDto =
    copy(
        // Its words can name a sum too ("We charge $217.60 ..."); the next answer brings them without one.
        state = state.copy(line = state.line?.takeUnless { SUM in it }),
        priceCents = null,
        refundedCents = null,
        paysNowCents = null,
        netCents = null,
        fee = null,
        seesMoney = false,
        extra = null,
        extraLast = null,
        extras = null,
    )

private const val SUM = '$'
