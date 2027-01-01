@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.deals.learning

import app.pantopus.android.data.api.models.deals.DealFields
import app.pantopus.android.data.api.models.deals.DealWindowDto
import app.pantopus.android.ui.screens.deals.bid.dollarsToCents
import app.pantopus.android.ui.screens.deals.bid.typedDollars
import org.json.JSONArray
import org.json.JSONObject
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

/** One of the two days, and between which hours. */
data class PlanDay(
    val on: Boolean,
    val from: String,
    val to: String,
)

/**
 * "Plan my weekend" as it is typed (10A, drawing 74A; docs/product/deal-agent/10-learning-contract.md, section 9). The target, the
 * minimum and the travel numbers are theirs alone, so nothing of this is written as text.
 */
data class PlanDraft(
    val target: String = "",
    /** Its Saturday, "2027-01-02"; null: the next one, as the server says. */
    val weekend: String? = null,
    val saturday: PlanDay = PlanDay(true, "09:00", "17:00"),
    val sunday: PlanDay = PlanDay(true, "09:00", "15:00"),
    val categories: List<String> = emptyList(),
    val radius: String = "8",
    val rate: String = "",
    val buffer: String = "30",
    val most: String = "4",
    val trip: String = "30",
    val perMile: String = "",
) {
    /** What can't be read as it is typed, by its field; the server says the rest. */
    fun wrong(): Map<String, String> {
        val whole: (String, IntRange) -> Boolean = { typed, range -> typed.toIntOrNull()?.let { it in range } == true }
        val cents: (String) -> Int? = { typed -> if (typed.isBlank()) 0 else dollarsToCents(typed) }
        val goal = cents(target)
        return listOfNotNull(
            (TARGET to "From $10 to $10,000.").takeIf { target.isNotBlank() && goal !in 1_000..1_000_000 },
            ("radius_miles" to "From 1 to 50 miles.").takeIf { !whole(radius, 1..50) },
            ("min_net_cents_per_hour" to "Check this amount.").takeIf { cents(rate) !in 0..100_000 },
            ("buffer_minutes" to "Up to 480 minutes.").takeIf { !whole(buffer, 0..480) },
            ("trip_minutes" to "Up to 480 minutes.").takeIf { !whole(trip, 0..480) },
            (MOST to "From 1 to 6.").takeIf { !whole(most, 1..6) },
            ("cents_per_mile" to "Up to $10 a mile.").takeIf { cents(perMile) !in 0..1_000 },
            ("windows" to "A day has to end after it starts.").takeIf { listOf(saturday, sunday).any { it.on && it.from >= it.to } },
        ).toMap()
    }

    /** [learned]: which fields a preference filled in, as the server gave it; one that was changed here is their own word. */
    fun toFields(learned: List<Any?>): DealFields =
        DealFields(
            mapOf(
                "level" to "assist",
                "categories" to categories,
                "radius_miles" to (radius.toIntOrNull() ?: 0),
                "min_net_cents_per_hour" to dollarsToCents(rate)?.takeIf { it > 0 },
                "buffer_minutes" to (buffer.toIntOrNull() ?: 0),
                "trip_minutes" to (trip.toIntOrNull() ?: 0),
                "cents_per_mile" to (dollarsToCents(perMile) ?: 0),
                "learned" to learned,
                "windows" to
                    listOf(SATURDAY to saturday, SUNDAY to sunday).filter { it.second.on }.map { (day, hours) ->
                        windowFields(DealWindowDto(listOf(day), hours.from, hours.to))
                    },
                "plan" to
                    mapOf(
                        "weekend_of" to weekend,
                        "target_cents" to dollarsToCents(target)?.takeIf { it > 0 },
                        "most_jobs" to (most.toIntOrNull() ?: 1),
                    ),
            ),
        )

    override fun toString(): String = "PlanDraft"

    fun toJson(): String =
        JSONObject()
            .put("target", target)
            .put("weekend", weekend ?: JSONObject.NULL)
            .put("saturday", saturday.toJson())
            .put("sunday", sunday.toJson())
            .put("categories", JSONArray(categories))
            .put("radius", radius)
            .put("rate", rate)
            .put("buffer", buffer)
            .put("most", most)
            .put("trip", trip)
            .put("perMile", perMile)
            .toString()

    companion object {
        const val TARGET = "plan.target_cents"
        const val WEEKEND = "plan.weekend_of"
        const val MOST = "plan.most_jobs"
        private const val SATURDAY = 6
        private const val SUNDAY = 7

        fun from(terms: DealFields): PlanDraft {
            val first = PlanDraft()
            val plan = terms.fields("plan")
            val windows = terms.windows()
            val day: (Int, PlanDay) -> PlanDay = { which, usual ->
                windows.firstOrNull { which in it.days }?.let { PlanDay(true, it.from, it.to) } ?: usual.copy(on = false)
            }
            return PlanDraft(
                target = plan?.number("target_cents").dollars(),
                weekend = plan?.text("weekend_of"),
                saturday = day(SATURDAY, first.saturday),
                sunday = day(SUNDAY, first.sunday),
                categories = terms.texts("categories"),
                radius = (terms.int("radius_miles") ?: 8).toString(),
                rate = terms.number("min_net_cents_per_hour").dollars(),
                buffer = (terms.int("buffer_minutes") ?: 30).toString(),
                most = (plan?.int("most_jobs") ?: 4).toString(),
                trip = (terms.int("trip_minutes") ?: 30).toString(),
                perMile = terms.number("cents_per_mile").dollars(),
            )
        }

        fun fromJson(text: String?): PlanDraft? =
            text?.let {
                runCatching {
                    val json = JSONObject(it)
                    val kinds = json.getJSONArray("categories")
                    PlanDraft(
                        target = json.getString("target"),
                        weekend = if (json.isNull("weekend")) null else json.getString("weekend"),
                        saturday = json.getJSONObject("saturday").toDay(),
                        sunday = json.getJSONObject("sunday").toDay(),
                        categories = (0 until kinds.length()).map(kinds::getString),
                        radius = json.getString("radius"),
                        rate = json.getString("rate"),
                        buffer = json.getString("buffer"),
                        most = json.getString("most"),
                        trip = json.getString("trip"),
                        perMile = json.getString("perMile"),
                    )
                }.getOrNull()
            }

        private fun Double?.dollars(): String = this?.takeIf { it > 0 }?.let { typedDollars(it / 100.0) }.orEmpty()

        private fun PlanDay.toJson() = JSONObject().put("on", on).put("from", from).put("to", to)

        private fun JSONObject.toDay() = PlanDay(getBoolean("on"), getString("from"), getString("to"))
    }
}

private val DAY = DateTimeFormatter.ofPattern("MMM d", Locale.US)

/** "Jan 2–3", from its Saturday. */
internal fun weekendWords(saturday: String): String {
    val first = runCatching { LocalDate.parse(saturday) }.getOrNull() ?: return saturday
    val next = first.plusDays(1)
    return if (first.month == next.month) "${first.format(DAY)}–${next.dayOfMonth}" else "${first.format(DAY)} – ${next.format(DAY)}"
}

/** The weekends that can be chosen: the first one that has hours left, and three more. */
internal fun weekendsFrom(saturday: String): List<Pair<String, String>> {
    val first = runCatching { LocalDate.parse(saturday) }.getOrNull() ?: return listOf(saturday to saturday)
    return (0L..3L).map { first.plusWeeks(it).toString() }.map { it to weekendWords(it) }
}
