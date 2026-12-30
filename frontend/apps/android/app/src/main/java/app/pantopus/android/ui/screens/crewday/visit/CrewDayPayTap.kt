package app.pantopus.android.ui.screens.crewday.visit

import app.pantopus.android.data.api.models.crewday.CrewDayVisitDto

/** The taps that take money, by the name a note of them is kept under, and whether the visit still waits for one. */
internal enum class CrewDayPayTap(
    val waits: (CrewDayVisitDto) -> Boolean,
) {
    Pay({ it.payBeside(CrewDayVisitViewModel.PAY) != null }),
    LooksGood({ it.offers("looks_good") }),

    /** A yes to a lower price, or to the work put right. */
    Settle({ it.problem?.can?.answer == true }),
    Extra({ it.offers("approve_extra") }),

    /** Another card for a payment that failed. */
    Card({ it.waitsForCard }),
}

private fun CrewDayVisitDto.offers(step: String): Boolean = actions.any { it.key == step }

/** Its hold or payment failed. The quiet "Use another card" beside extra work isn't that. */
internal val CrewDayVisitDto.waitsForCard: Boolean get() = actions.any { it.key == "fix_card" && it.style == "primary" }
