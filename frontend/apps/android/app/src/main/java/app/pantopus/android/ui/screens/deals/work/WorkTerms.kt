@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.deals.work

import app.pantopus.android.data.api.models.deals.DealLevelDto
import app.pantopus.android.data.api.models.deals.DealTermsDto
import app.pantopus.android.data.api.models.deals.DealWindowDto
import app.pantopus.android.ui.screens.deals.FirstOffer
import app.pantopus.android.ui.screens.deals.Reading
import app.pantopus.android.ui.screens.deals.bid.dollarsToCents
import app.pantopus.android.ui.screens.deals.bid.rangeWords
import app.pantopus.android.ui.screens.deals.bid.typedDollars
import org.json.JSONArray
import org.json.JSONObject
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneOffset
import java.time.format.TextStyle
import java.util.Locale

/**
 * A helper's search as it is typed (09A). The minimum rate and the travel numbers are theirs alone: this class writes
 * nothing of them as text, so they can't end up in a log or a report.
 */
data class WorkTerms(
    val categories: List<String> = emptyList(),
    val radius: String = "8",
    val windows: List<DealWindowDto> = listOf(DealWindowDto(listOf(6, 7), "09:00", "17:00")),
    val minimum: String = "",
    /** "Use my estimates": without them travel isn't counted, and the numbers wait here. */
    val estimates: Boolean = true,
    val tripMinutes: String = TRIP,
    val perMile: String = "",
    val buffer: String = "30",
    val until: String? = null,
    /** "Negotiate for me", never chosen at first; what follows counts only with it. */
    val negotiates: Boolean = false,
    /** By the hour, after the fee, travel and costs: the first offer and the last one. */
    val aim: FirstOffer = FirstOffer(),
    val last: String = "",
    /** What they do and bring: nothing else is ever promised. */
    val covers: Set<String> = emptySet(),
    /** Setup and disposal, in minutes. */
    val setup: String = "0",
    val startsTalks: Boolean = true,
    val perDay: Int = 3,
) {
    /** Laid over the terms as they were read ([over]): what this page has no row for goes back as it came. */
    fun toDto(
        over: DealTermsDto = DealTermsDto(),
        /** The page shows both ways to be helped; without them, the way that was chosen elsewhere stays. */
        withLevel: Boolean = true,
    ): DealTermsDto {
        val search = searchOver(over)
        return when {
            !withLevel -> search
            negotiates -> search.negotiating()
            else -> search.copy(level = DealLevelDto.ASSIST)
        }
    }

    private fun DealTermsDto.negotiating(): DealTermsDto =
        copy(
            level = DealLevelDto.NEGOTIATE,
            targetCentsPerHour = dollarsToCents(aim.typed)?.takeIf { it > 0 },
            lastCentsPerHour = dollarsToCents(last)?.takeIf { it > 0 },
            covers = this@WorkTerms.covers.toList(),
            otherMinutes = setup.toIntOrNull() ?: 0,
            startTalks = startsTalks,
            perDay = this@WorkTerms.perDay,
        )

    private fun searchOver(over: DealTermsDto): DealTermsDto =
        over.copy(
            categories = categories,
            radiusMiles = radius.toIntOrNull(),
            windows = windows,
            minNetCentsPerHour = dollarsToCents(minimum)?.takeIf { it > 0 },
            tripMinutes = tripMinutes.toIntOrNull()?.takeIf { estimates } ?: 0,
            centsPerMile = dollarsToCents(perMile)?.takeIf { estimates } ?: 0,
            bufferMinutes = buffer.toIntOrNull() ?: 0,
            until = until,
        )

    /** With the first offer the server suggests, while they haven't typed their own. */
    fun withFirst(now: Reading): WorkTerms =
        if (negotiates && now.settled && now.read != null) copy(aim = aim.following(now.read.suggested[AIM])) else this

    override fun toString(): String = "WorkTerms"

    fun toJson(): String =
        JSONObject()
            .put("categories", JSONArray(categories))
            .put("radius", radius)
            .put(
                "windows",
                JSONArray(windows.map { JSONObject().put("days", JSONArray(it.days)).put("from", it.from).put("to", it.to) }),
            ).put("minimum", minimum)
            .put("estimates", estimates)
            .put("trip", tripMinutes)
            .put("perMile", perMile)
            .put("buffer", buffer)
            .put("until", until ?: JSONObject.NULL)
            .put("negotiates", negotiates)
            .put("aim", aim.toJson())
            .put("last", last)
            .put("covers", JSONArray(covers.toList()))
            .put("setup", setup)
            .put("starts", startsTalks)
            .put("perDay", perDay)
            .toString()

    companion object {
        const val AIM = "target_cents_per_hour"
        private const val TRIP = "30"

        fun from(terms: DealTermsDto): WorkTerms =
            WorkTerms(
                categories = terms.categories.orEmpty(),
                radius = "${terms.radiusMiles ?: 8}",
                windows = terms.windows.orEmpty(),
                minimum = terms.minNetCentsPerHour?.let { typedDollars(it / 100.0) }.orEmpty(),
                estimates = (terms.tripMinutes ?: 0) > 0 || (terms.centsPerMile ?: 0) > 0,
                tripMinutes = terms.tripMinutes?.takeIf { it > 0 }?.toString() ?: if ((terms.centsPerMile ?: 0) > 0) "0" else TRIP,
                perMile = terms.centsPerMile?.takeIf { it > 0 }?.let { typedDollars(it / 100.0) }.orEmpty(),
                buffer = "${terms.bufferMinutes ?: 0}",
                until = terms.until,
                negotiates = terms.level == DealLevelDto.NEGOTIATE,
                aim = FirstOffer.saved(terms.targetCentsPerHour?.takeIf { it > 0 }),
                last = terms.lastCentsPerHour?.takeIf { it > 0 }?.let { typedDollars(it / 100.0) }.orEmpty(),
                covers = terms.covers.orEmpty().toSet(),
                setup = "${terms.otherMinutes ?: 0}",
                startsTalks = terms.startTalks ?: true,
                perDay = terms.perDay ?: 3,
            )

        fun fromJson(text: String?): WorkTerms? =
            text?.let {
                runCatching {
                    val json = JSONObject(it)
                    val windows = json.getJSONArray("windows")
                    WorkTerms(
                        categories = json.getJSONArray("categories").strings(),
                        radius = json.getString("radius"),
                        windows =
                            (0 until windows.length()).map { index ->
                                windows.getJSONObject(index).let { one ->
                                    val days = one.getJSONArray("days")
                                    DealWindowDto((0 until days.length()).map(days::getInt), one.getString("from"), one.getString("to"))
                                }
                            },
                        minimum = json.getString("minimum"),
                        estimates = json.optBoolean("estimates", true),
                        tripMinutes = json.getString("trip"),
                        perMile = json.getString("perMile"),
                        buffer = json.getString("buffer"),
                        until = json.optString("until").takeUnless { json.isNull("until") },
                        negotiates = json.optBoolean("negotiates"),
                        aim = json.optJSONObject("aim")?.let(FirstOffer::fromJson) ?: FirstOffer(),
                        last = json.optString("last"),
                        covers = json.optJSONArray("covers")?.strings().orEmpty().toSet(),
                        setup = json.optString("setup", "0"),
                        startsTalks = json.optBoolean("starts", true),
                        perDay = json.optInt("perDay", 3),
                    )
                }.getOrNull()
            }

        private fun JSONArray.strings() = (0 until length()).map { getString(it) }
    }
}

internal fun dayShort(day: Int): String = DayOfWeek.of(day).getDisplayName(TextStyle.SHORT, Locale.US)

internal fun dayLong(day: Int): String = DayOfWeek.of(day).getDisplayName(TextStyle.FULL, Locale.US)

/** "Sat–Sun · 9–5", as the server says it (`services/deals/terms.js`, windowText); shown before it has seen a change. */
internal fun windowWords(window: DealWindowDto): String {
    val days = window.days.sorted()
    val run = days.size > 1 && days.zipWithNext().all { (a, b) -> b == a + 1 }
    val said =
        when {
            days.size == 7 -> "Every day"
            run -> "${dayShort(days.first())}–${dayShort(days.last())}"
            else -> days.joinToString(", ", transform = ::dayShort)
        }
    val from = window.from.time()
    val to = window.to.time()
    val isWorkday = from.minute == 0 && to.minute == 0 && from.hour in 6..11 && to.hour in 13..18
    val hours = if (isWorkday) "${from.hour}–${to.hour - 12}" else rangeWords(from.onADay(), to.onADay())
    return "$said · $hours"
}

internal fun String.time(): LocalTime = runCatching { LocalTime.parse(this) }.getOrDefault(LocalTime.of(9, 0))

private fun LocalTime.onADay() = LocalDate.of(2026, 1, 5).atTime(this).atZone(ZoneOffset.UTC)
