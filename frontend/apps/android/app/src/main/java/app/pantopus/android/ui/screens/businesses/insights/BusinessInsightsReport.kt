@file:Suppress("PackageNaming", "TooManyFunctions")

package app.pantopus.android.ui.screens.businesses.insights

import app.pantopus.android.data.api.models.businesses.BusinessInsightsDayDto
import app.pantopus.android.data.api.models.businesses.BusinessInsightsResponse
import java.math.BigDecimal
import java.text.NumberFormat
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.log10
import kotlin.math.pow

/**
 * Wave F §5.2 — the Insights screen's words, from the server's numbers. Pure, so web, iOS and Android say the same
 * thing about the same answer. The rules the founder set for these numbers:
 *  1. The funnel's steps are independent counts: never a step-to-step conversion percentage.
 *  2. The came-back rate is a share of paying customers, never of all customers.
 *  3. All-time numbers say "all-time"; period numbers name their window.
 *  4. A trend compares with the previous window of equal length; null draws no pill, and nothing is invented.
 *  5. Daily bars are the server's calendar days, drawn as given.
 *  6. Money is integer cents, formatted exactly; no revenue without `finance.view`.
 *  7. Local Potential shows only the server's banded words.
 */
enum class InsightsPeriod(
    val key: String,
    val days: Int,
) {
    Week("7d", 7),
    Month("30d", 30),
    Quarter("90d", 90),
    ;

    /** "Last 30 days" — how a period number names its window. */
    val window: String get() = "Last $days days"

    /** "30 days" for mid-sentence. */
    val span: String get() = "$days days"

    companion object {
        fun from(key: String?): InsightsPeriod = entries.firstOrNull { it.key == key } ?: Month
    }
}

/** Which way a trend points; [Flat] is a real 0%, which is not the same as no trend. */
enum class TrendDirection { Up, Down, Flat }

/** A trend pill: the server's percentage against the previous window of equal length. */
data class InsightsTrend(val percent: Int) {
    val direction: TrendDirection
        get() =
            when {
                percent > 0 -> TrendDirection.Up
                percent < 0 -> TrendDirection.Down
                else -> TrendDirection.Flat
            }

    /** "24%" — the arrow is drawn beside it. */
    val text: String get() = "${kotlin.math.abs(percent)}%"

    /** "up 24% on the previous 30 days" for TalkBack. */
    fun spoken(period: InsightsPeriod): String =
        when (direction) {
            TrendDirection.Up -> "up $text on the previous ${period.span}"
            TrendDirection.Down -> "down $text on the previous ${period.span}"
            TrendDirection.Flat -> "level with the previous ${period.span}"
        }

    companion object {
        /** No pill for null: the previous window had nothing to compare with (rule 4). */
        fun of(percent: Int?): InsightsTrend? = percent?.let(::InsightsTrend)
    }
}

/** One bar of the daily chart: the server's day, its count, and how it reads. */
data class InsightsDay(
    val date: String,
    val count: Int,
    /** "Nov 13" — the server's date, formatted without any timezone math. */
    val shortLabel: String,
    /** "Thu, Nov 13" for the readout and TalkBack. */
    val longLabel: String,
)

/** The pure projection of one period's answer. */
class InsightsReport(
    val period: InsightsPeriod,
    val response: BusinessInsightsResponse,
) {
    val days: List<InsightsDay> = response.views?.byDay.orEmpty().map(::day)

    /**
     * "Updated 4 min ago" when the server's answer was computed more than a minute before [nowMillis] (it may serve a
     * complete answer up to a few minutes old while it recomputes); nothing while it is fresh.
     */
    fun updatedLine(nowMillis: Long): String? {
        val generated = response.generatedAt?.let { runCatching { java.time.Instant.parse(it).toEpochMilli() }.getOrNull() } ?: return null
        val age = nowMillis - generated
        if (age <= FRESH_MS) return null
        val minutes = (age / MS_PER_MINUTE).coerceAtLeast(1)
        return if (minutes < MINUTES_PER_HOUR) "Updated $minutes min ago" else "Updated ${minutes / MINUTES_PER_HOUR} h ago"
    }

    /**
     * "Days in Eastern Time" (rule 5): named only when the business's zone isn't the reader's (the server counts days
     * in the business's zone), as the web does. Null when they match or the server names none.
     */
    fun dayCaption(
        device: java.time.ZoneId = java.time.ZoneId.systemDefault(),
        now: java.time.Instant = java.time.Instant.now(),
    ): String? {
        val name = response.timezone?.takeIf { it.isNotBlank() } ?: return null
        val zone = runCatching { java.time.ZoneId.of(name) }.getOrNull() ?: return "Days in $name"
        if (zone == device || zone.rules.getOffset(now) == device.rules.getOffset(now)) return null
        val words = runCatching { zone.getDisplayName(java.time.format.TextStyle.FULL, Locale.US) }.getOrNull()
        return "Days in ${words?.takeIf { it.isNotBlank() } ?: name}"
    }

    companion object {
        private val ROUND_STEPS = listOf(1.0, 1.5, 2.0, 3.0, 4.0, 5.0, 6.0, 8.0, 10.0)
        private val SHORT_DAY = DateTimeFormatter.ofPattern("MMM d", Locale.US)
        private val LONG_DAY = DateTimeFormatter.ofPattern("EEE, MMM d", Locale.US)
        private val counts: NumberFormat = NumberFormat.getIntegerInstance(Locale.US)
        private val dollars: NumberFormat =
            NumberFormat.getNumberInstance(Locale.US).apply {
                minimumFractionDigits = 2
                maximumFractionDigits = 2
                isGroupingUsed = true
            }

        /** `"2026-11-13"` → its day, or the text as given when it isn't a date (rule 5: never re-bucketed). */
        fun day(dto: BusinessInsightsDayDto): InsightsDay {
            val parsed = runCatching { LocalDate.parse(dto.date.take(ISO_DAY_LENGTH)) }.getOrNull()
            return InsightsDay(
                date = dto.date,
                count = dto.count,
                shortLabel = parsed?.format(SHORT_DAY) ?: dto.date,
                longLabel = parsed?.format(LONG_DAY) ?: dto.date,
            )
        }

        /** `1234` → `"1,234"`: the exact count, never rounded. */
        fun count(value: Int): String = counts.format(value)

        fun spokenCount(
            value: Int,
            one: String,
            many: String,
        ): String = "${count(value)} ${if (value == 1) one else many}"

        /**
         * Exact cents (rule 6), as the statement writes them: `482000` → `"$4,820.00"`; negative reads `"−$1.00"`.
         * Decimal arithmetic only, so nothing drifts.
         */
        fun money(cents: Long): String {
            val text = "$" + dollars.format(BigDecimal.valueOf(kotlin.math.abs(cents), 2))
            return if (cents < 0) "−$text" else text
        }

        /** A round number just above the busiest day, for the end of the chart's axis. */
        fun roundTop(peak: Int): Int {
            if (peak <= 0) return 1
            val step = ROUND_STEPS.last().pow(floor(log10(peak.toDouble())))
            return ceil(ROUND_STEPS.map { it * step }.first { it >= peak }).toInt()
        }

        private const val ISO_DAY_LENGTH = 10
        private const val FRESH_MS = 60_000L
        private const val MS_PER_MINUTE = 60_000L
        private const val MINUTES_PER_HOUR = 60
    }
}
