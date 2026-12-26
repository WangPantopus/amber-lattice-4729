@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.deals.learning

import app.pantopus.android.data.api.models.deals.DealFields
import app.pantopus.android.ui.screens.deals.bid.dollarsToCents
import app.pantopus.android.ui.screens.deals.bid.typedDollars
import org.json.JSONObject
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId

/** Whose it is: what is counted each time, and what a cap is for. */
enum class RepeatRole(
    val wire: String,
    val line: String,
    val one: String,
    val many: String,
    /** The cap's name, where there is one: a search for work spends nothing. */
    val cap: String?,
    val capNote: String?,
) {
    Buyer(
        "buyer",
        "I start it again each time, with these terms. You still say yes to each one.",
        "item",
        "items",
        "Spend, each time",
        "With delivery. Only you see it.",
    ),
    Helper("helper", "I start it again each time, with these terms. You still say yes to each job.", "job", "jobs", null, null),
    Poster(
        "poster",
        "I use these for each new task you post. You still pick and pay each time.",
        "task",
        "tasks",
        "Total for tasks, each time",
        "With fees. Only you see it.",
    ),
    ;

    companion object {
        fun of(wire: String): RepeatRole? = entries.firstOrNull { it.wire == wire }
    }
}

/**
 * "Repeat this" while it is written (docs/product/deal-agent/10-learning-contract.md, section 8): the clock and the caps of
 * something that starts again by itself. A cap is private, so nothing of this is written as text.
 */
data class RepeatDraft(
    val on: Boolean = false,
    /** [WEEK], [TWO_WEEKS] or [MONTH]. */
    val every: String = WEEK,
    /** Null: today, and twelve weeks on. */
    val starts: LocalDate? = null,
    val until: LocalDate? = null,
    val mostEach: String = "1",
    val most: String = "",
    val cap: String = "",
    val quiet: Boolean = true,
    val from: String = "21:00",
    val to: String = "08:00",
) {
    /**
     * [was]: as the server gave it. A day that wasn't changed goes back to the second, and what this form has no row for stays:
     * only then do its counts go on. [more]: a poster's kinds of work and hours.
     */
    fun toFields(
        was: DealFields?,
        more: Map<String, Any?> = emptyMap(),
    ): DealFields {
        val zone = zoneOf(was)
        val day: (LocalDate?, String?) -> String? = { typed, saved ->
            if (saved != null && dayOf(saved, zone) == typed) {
                saved
            } else {
                typed?.atTime(
                    LocalTime.NOON,
                )?.atZone(zone)?.toInstant()?.toString()
            }
        }
        return DealFields(
            was?.toMap().orEmpty() + more +
                mapOf(
                    "every" to every,
                    "starts" to day(starts, was?.text("starts")),
                    "until" to day(until, was?.text("until")),
                    "most_each" to (mostEach.toIntOrNull() ?: 1),
                    "most" to most.toIntOrNull(),
                    "cap_cents" to dollarsToCents(cap)?.takeIf { it > 0 },
                    "quiet" to if (quiet) mapOf("from" to from, "to" to to) else null,
                ),
        )
    }

    /** For a closed row: "Repeats every week"; null while it doesn't. */
    fun words(): String? =
        when {
            !on -> null
            every == TWO_WEEKS -> "Repeats every two weeks"
            every == MONTH -> "Repeats every month"
            else -> "Repeats every week"
        }

    /** What can't be read as it is typed, by its field; the server says the rest. */
    fun wrong(): Map<String, String> {
        if (!on) return emptyMap()
        val each = mostEach.toIntOrNull()
        val all = most.toIntOrNull()
        return listOfNotNull(
            ("most_each" to "From 1 to 10.").takeIf { each == null || each !in 1..10 },
            ("most" to "From 1 to 100.").takeIf { most.isNotBlank() && (all == null || all !in 1..100) },
            ("cap_cents" to "Check this amount.").takeIf { cap.isNotBlank() && (dollarsToCents(cap) ?: 0) < 100 },
            ("quiet" to "Quiet hours need a beginning and an end.").takeIf { quiet && from == to },
        ).toMap()
    }

    /** Read again to go on: an end that has passed isn't kept, but twelve weeks on until they say another day. One still ahead is. */
    fun renewed(): RepeatDraft = if (until?.isBefore(LocalDate.now()) == true) copy(until = null) else this

    override fun toString(): String = "RepeatDraft($on)"

    /** For a form's own saved state: what is typed survives the app being put away. */
    fun toJson(): JSONObject =
        JSONObject()
            .put("on", on)
            .put("every", every)
            .put("starts", starts?.toString() ?: JSONObject.NULL)
            .put("until", until?.toString() ?: JSONObject.NULL)
            .put("mostEach", mostEach)
            .put("most", most)
            .put("cap", cap)
            .put("quiet", quiet)
            .put("from", from)
            .put("to", to)

    companion object {
        const val WEEK = "week"
        const val TWO_WEEKS = "two_weeks"
        const val MONTH = "month"

        fun fromJson(json: JSONObject?): RepeatDraft {
            if (json == null) return RepeatDraft()
            val day: (String) -> LocalDate? = { key -> if (json.isNull(key)) null else LocalDate.parse(json.getString(key)) }
            return RepeatDraft(
                on = json.getBoolean("on"),
                every = json.getString("every"),
                starts = day("starts"),
                until = day("until"),
                mostEach = json.getString("mostEach"),
                most = json.getString("most"),
                cap = json.getString("cap"),
                quiet = json.getBoolean("quiet"),
                from = json.getString("from"),
                to = json.getString("to"),
            )
        }

        /**
         * [saved]: the clock of one that repeats already, which always says whether there are quiet hours. The pages' reader drops a
         * `null`, so there a missing one means none; anywhere else it only wasn't said.
         */
        fun from(
            fields: DealFields?,
            saved: Boolean = false,
        ): RepeatDraft {
            if (fields == null) return RepeatDraft()
            val zone = zoneOf(fields)
            val quiet = fields.fields("quiet")
            return RepeatDraft(
                on = true,
                every = fields.text("every") ?: WEEK,
                starts = fields.text("starts")?.let { dayOf(it, zone) },
                until = fields.text("until")?.let { dayOf(it, zone) },
                mostEach = (fields.int("most_each") ?: 1).toString(),
                most = fields.int("most")?.toString().orEmpty(),
                cap = fields.number("cap_cents")?.let { typedDollars(it / 100.0) }.orEmpty(),
                quiet = if (saved) quiet != null else !fields.isNull("quiet"),
                from = quiet?.text("from") ?: "21:00",
                to = quiet?.text("to") ?: "08:00",
            )
        }

        /** The clock it runs on: the home's, as the server has it. */
        private fun zoneOf(fields: DealFields?): ZoneId =
            fields?.text("zone")?.let { runCatching { ZoneId.of(it) }.getOrNull() } ?: ZoneId.systemDefault()

        private fun dayOf(
            at: String,
            zone: ZoneId,
        ): LocalDate? =
            runCatching { Instant.parse(at).atZone(zone).toLocalDate() }.getOrNull()
                ?: runCatching { LocalDate.parse(at.take(10)) }.getOrNull()
    }
}
