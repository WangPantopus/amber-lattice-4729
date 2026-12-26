@file:Suppress("PackageNaming", "TooManyFunctions")

package app.pantopus.android.ui.screens.businesses.insights

import app.pantopus.android.data.api.models.businesses.BusinessInsightsDayDto
import app.pantopus.android.data.api.models.businesses.BusinessInsightsResponse
import app.pantopus.android.data.api.models.businesses.BusinessInsightsSourceDto
import java.math.BigDecimal
import java.text.NumberFormat
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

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

/** One KPI tile at the top of the screen. */
data class InsightsKpi(
    val id: String,
    val label: String,
    val value: String,
    /** "Last 30 days" or "All-time" (rule 3). */
    val window: String,
    val trend: InsightsTrend? = null,
    /** Lines under the window ("+3 new · last 30 days", "41% of paying customers came back"). */
    val notes: List<String> = emptyList(),
    val spoken: String,
)

/** One bar of the daily chart: the server's day, its count, and how it reads. */
data class InsightsDay(
    val date: String,
    val count: Int,
    /** "Nov 13" — the server's date, formatted without any timezone math. */
    val shortLabel: String,
    /** "Thu, Nov 13" for the readout and TalkBack. */
    val longLabel: String,
)

data class InsightsSourceRow(
    val key: String,
    val label: String,
    val count: Int,
)

data class InsightsTapCount(
    val key: String,
    val label: String,
    val count: Int,
)

/** The pure projection of one period's answer. */
@Suppress("LongParameterList")
class InsightsReport(
    val period: InsightsPeriod,
    val response: BusinessInsightsResponse,
) {
    private val capabilities = response.capabilities

    val canViewFinance: Boolean get() = capabilities?.canViewFinance == true && response.revenue != null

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

    val sources: List<InsightsSourceRow> =
        response.views?.bySource.orEmpty()
            .filter { it.count > 0 }
            .sortedByDescending { it.count }
            .map { InsightsSourceRow(it.source, sourceLabel(it), it.count) }

    /** Views · Actions · Customers · Revenue (only with finance, rule 6). */
    val kpis: List<InsightsKpi>
        get() =
            buildList {
                // A Wave F server's honest trend is `trend_pct`; `trend` stays a whole number for older apps.
                response.views?.let { v ->
                    val views = v.total
                    val viewsTrend = InsightsTrend.of(v.trendPct)
                    add(
                        InsightsKpi(
                            id = "views",
                            label = "Page views",
                            value = count(views),
                            window = period.window,
                            trend = viewsTrend,
                            spoken =
                                spokenCount(views, "page view", "page views") + ", ${period.window.lowercase()}" +
                                    (viewsTrend?.let { ", ${it.spoken(period)}" } ?: ""),
                        ),
                    )
                }
                response.funnel?.actionTaps?.let { taps ->
                    val trend = InsightsTrend.of(taps.trend)
                    add(
                        InsightsKpi(
                            id = "actions",
                            label = "Action taps",
                            value = count(taps.total),
                            window = period.window,
                            trend = trend,
                            spoken =
                                spokenCount(taps.total, "action tap", "action taps") + ", ${period.window.lowercase()}" +
                                    (trend?.let { ", ${it.spoken(period)}" } ?: ""),
                        ),
                    )
                }
                response.customers?.let { c ->
                    val newLine = "+${count(c.newInPeriod)} new · ${period.window.lowercase()}"
                    val cameBack = cameBackShare(c.repeatRate, c.paidCustomers)
                    add(
                        InsightsKpi(
                            id = "customers",
                            label = "Customers",
                            value = count(c.total),
                            window = "All-time",
                            notes = listOfNotNull(newLine, cameBack),
                            spoken =
                                spokenCount(c.total, "customer", "customers") + " all-time, " +
                                    "${count(c.newInPeriod)} new, ${period.window.lowercase()}" + (cameBack?.let { ", $it" } ?: ""),
                        ),
                    )
                }
                val revenue = response.revenue
                if (canViewFinance && revenue != null) {
                    val trend = InsightsTrend.of(revenue.trend)
                    add(
                        InsightsKpi(
                            id = "revenue",
                            label = "Paid by customers",
                            value = money(revenue.grossCents),
                            window = period.window,
                            trend = trend,
                            spoken =
                                "${money(revenue.grossCents)} paid by customers, ${period.window.lowercase()}" +
                                    (trend?.let { ", ${it.spoken(period)}" } ?: ""),
                        ),
                    )
                }
            }

    /** The funnel's action taps, largest first, only those that happened. */
    val tapBreakdown: List<InsightsTapCount>
        get() {
            val taps = response.funnel?.actionTaps ?: return emptyList()
            return listOf(
                InsightsTapCount("directions", "Directions", taps.directions),
                InsightsTapCount("call", "Call", taps.call),
                InsightsTapCount("message", "Message", taps.message),
                InsightsTapCount("quote", "Ask for a quote", taps.quote),
                InsightsTapCount("website", "Website", taps.website),
                InsightsTapCount("book", "Book", taps.book),
            ).filter { it.count > 0 }.sortedByDescending { it.count }
        }

    /** Map card opens are drawn where the map is on, or once it counted something. */
    val showsMapOpens: Boolean
        get() = capabilities?.businessMapOn == true || (response.funnel?.mapCardOpens ?: 0) > 0

    val showsMoments: Boolean get() = capabilities?.businessMomentsOn == true
    val showsPulseReplies: Boolean get() = capabilities?.businessPulseRepliesOn == true

    /** Bookings show where public scheduling is on, or where there were some (§5.2). */
    val showsBookings: Boolean
        get() = capabilities?.publicSchedulingOn == true || (response.services?.bookingsCompleted ?: 0) > 0

    /**
     * A brand-new business: nothing in this window and nothing ever (customers, followers, reviews). One warm card
     * replaces the empty sections; Local Potential still shows (§5.2).
     */
    val isZeroData: Boolean
        get() {
            val r = response
            val periodZero =
                (r.views?.total ?: 0) == 0 &&
                    (r.funnel?.mapCardOpens ?: 0) == 0 &&
                    (r.funnel?.actionTaps?.total ?: 0) == 0 &&
                    (r.presence?.moments?.postedCount ?: 0) == 0 &&
                    (r.presence?.pulseReplies?.repliesSent ?: 0) == 0 &&
                    (r.services?.quoteRequests ?: 0) == 0 &&
                    (r.services?.bookingsCompleted ?: 0) == 0
            val everZero =
                (r.customers?.total ?: 0) == 0 &&
                    (r.followers?.total ?: 0) == 0 &&
                    (r.reviews?.totalCount ?: r.reviews?.count ?: 0) == 0
            // Only when the sections that would say otherwise answered: a failed section isn't "nothing".
            val answered = r.views != null && r.funnel != null && r.customers != null && r.followers != null && r.reviews != null
            return answered && periodZero && everZero
        }

    companion object {
        private val SHORT_DAY = DateTimeFormatter.ofPattern("MMM d", Locale.US)
        private val LONG_DAY = DateTimeFormatter.ofPattern("EEE, MMM d", Locale.US)
        private val counts: NumberFormat = NumberFormat.getIntegerInstance(Locale.US)
        private val dollars: NumberFormat =
            NumberFormat.getNumberInstance(Locale.US).apply {
                minimumFractionDigits = 2
                maximumFractionDigits = 2
                isGroupingUsed = true
            }

        private val SOURCE_LABELS =
            mapOf(
                "business_map" to "Business Map",
                "business_moment" to "Business Moments",
                "pulse_reply" to "Pulse replies",
                "search" to "Search",
                "plan" to "Plans",
                "mail_coupon" to "Digital Mail",
                "mail_offer" to "Local Offers",
                "mail_note" to "Your notes",
                "direct_link" to "Direct link",
                "public_page" to "Your page link",
            )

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

        fun sourceLabel(dto: BusinessInsightsSourceDto): String =
            dto.label?.takeIf { it.isNotBlank() }
                ?: SOURCE_LABELS[dto.source]
                ?: dto.source.replace('_', ' ').replaceFirstChar { it.uppercase() }

        /** `1234` → `"1,234"`: the exact count, never rounded. */
        fun count(value: Int): String = counts.format(value)

        fun spokenCount(
            value: Int,
            one: String,
            many: String,
        ): String = "${count(value)} ${if (value == 1) one else many}"

        /** "41% of paying customers came back" (rule 2), or nothing when there were no paying customers to divide by. */
        fun cameBackShare(
            rate: Int?,
            paidCustomers: Int,
        ): String? = rate?.takeIf { paidCustomers > 0 }?.let { "$it% of paying customers came back" }

        /**
         * Exact cents (rule 6), as the statement writes them: `482000` → `"$4,820.00"`; negative reads `"−$1.00"`.
         * Decimal arithmetic only, so nothing drifts.
         */
        fun money(cents: Long): String {
            val text = "$" + dollars.format(BigDecimal.valueOf(kotlin.math.abs(cents), 2))
            return if (cents < 0) "−$text" else text
        }

        /** `18` → `"18 min"`, `95` → `"1 h 35 min"`, `1500` → `"1 day 1 h"`. */
        fun minutes(value: Int): String {
            if (value < MINUTES_PER_HOUR) return "$value min"
            val hours = value / MINUTES_PER_HOUR
            val rest = value % MINUTES_PER_HOUR
            if (hours < HOURS_PER_DAY) return if (rest == 0) "$hours h" else "$hours h $rest min"
            val days = hours / HOURS_PER_DAY
            val leftHours = hours % HOURS_PER_DAY
            val dayWord = if (days == 1) "day" else "days"
            return if (leftHours == 0) "$days $dayWord" else "$days $dayWord $leftHours h"
        }

        private const val ISO_DAY_LENGTH = 10
        private const val FRESH_MS = 60_000L
        private const val MS_PER_MINUTE = 60_000L
        private const val MINUTES_PER_HOUR = 60
        private const val HOURS_PER_DAY = 24
    }
}
