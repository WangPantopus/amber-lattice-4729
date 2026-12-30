package app.pantopus.android.ui.screens.crewday.visit

import app.pantopus.android.data.api.models.crewday.CrewDayVisitDto

/** The taps that take money, by the name a note of them is kept under. */
internal enum class CrewDayPayTap {
    Pay,
    LooksGood,

    /** A yes to a lower price, or to the work put right. */
    Settle,
    Extra,

    /** Another card for a payment that failed. */
    Card,
}

/** Its hold or payment failed. The quiet "Use another card" beside extra work isn't that. */
internal val CrewDayVisitDto.waitsForCard: Boolean get() = actions.any { it.key == "fix_card" && it.style == "primary" }

/** It was paid, also where the money went back since: no tap from before can take any more. */
internal val CrewDayVisitDto.isPaid: Boolean get() = status == "paid" || status == "refunded"
