@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.businesses.money

import java.math.BigDecimal
import java.text.NumberFormat
import java.time.LocalDate
import java.time.YearMonth
import java.time.format.DateTimeFormatter
import java.util.Locale

/**
 * How the Money screens write the server's cents and dates. Formatting only: every figure is the server's own, and
 * the one thing parsed here is what the business types, to whole cents and never through a float.
 */
object MoneyText {
    private const val MONEY_PATTERN = """^\d{1,9}(\.\d{0,2})?$"""
    private const val MINUS = "−"

    private val dollars: NumberFormat =
        NumberFormat.getNumberInstance(Locale.US).apply {
            minimumFractionDigits = 2
            maximumFractionDigits = 2
            isGroupingUsed = true
        }

    /** `123456` → `"$1,234.56"`; a negative amount reads `"−$1.00"`. */
    fun money(cents: Int): String {
        val text = "$" + dollars.format(BigDecimal.valueOf(kotlin.math.abs(cents.toLong()), 2))
        return if (cents < 0) MINUS + text else text
    }

    /**
     * What the business typed ("12.50", "$1,200") → whole cents, or null when it isn't an amount with at most two
     * decimals. Exact: parsed as a decimal, never a float.
     */
    fun centsFromDollars(text: String): Int? {
        val cleaned = text.replace("$", "").replace(",", "").trim()
        if (!Regex(MONEY_PATTERN).matches(cleaned)) return null
        val cents = runCatching { BigDecimal(cleaned).movePointRight(2).intValueExact() }.getOrNull() ?: return null
        return cents.takeIf { it >= 0 }
    }

    /** Cents back to the text a field shows ("12.50"), for a field the app fills in. */
    fun dollarsField(cents: Int): String = BigDecimal.valueOf(cents.toLong(), 2).toPlainString()

    /** A whole-number rate ("15") or one with decimals ("1.5"), as the server sent it. */
    fun rate(pct: Double?): String? {
        if (pct == null) return null
        val decimal = BigDecimal.valueOf(pct).stripTrailingZeros()
        return decimal.toPlainString() + "%"
    }

    private val monthYear = DateTimeFormatter.ofPattern("MMMM yyyy", Locale.US)
    private val shortMonthYear = DateTimeFormatter.ofPattern("MMM yyyy", Locale.US)
    private val shortDay = DateTimeFormatter.ofPattern("MMM d", Locale.US)

    /** `"2026-11"` → `"November 2026"`. */
    fun monthLabel(month: String?): String? = yearMonth(month)?.format(monthYear)

    /** `"2026-11"` → `"Nov 2026"`. */
    fun sinceLabel(month: String?): String? = yearMonth(month)?.format(shortMonthYear)

    /** `"2026-11-06"` (or an ISO instant) → `"Nov 6"`. */
    fun dayLabel(day: String?): String? =
        day?.take(ISO_DAY_LENGTH)?.let { runCatching { LocalDate.parse(it) }.getOrNull() }?.format(shortDay)

    fun yearMonth(month: String?): YearMonth? = month?.take(ISO_MONTH_LENGTH)?.let { runCatching { YearMonth.parse(it) }.getOrNull() }

    /**
     * How a person first found the business, in the words of board M3: "the task board", "the map", "your invoice".
     * A way in the server names wins; otherwise the first thing they bought says how.
     */
    fun wayLabel(
        wayIn: String?,
        feature: String?,
    ): String =
        WAY_LABELS[wayIn]
            ?: FEATURE_LABELS[feature]
            ?: wayIn?.replace('_', ' ')
            ?: feature?.replace('_', ' ')
            ?: "a visit"

    private val WAY_LABELS =
        mapOf(
            "map_list" to "the map",
            "plans_you_like" to "plans you like",
            "today" to "Today",
            "new_here" to "new here",
            "friend" to "a friend",
            "assistant" to "the assistant",
            "own_invite" to "your invite",
            "own_link" to "your link",
            "follower" to "a follower",
            "come_back" to "came back",
            "business_page" to "your page",
            "pay_link" to "your link",
            "counter_qr" to "your counter",
            "invoice" to "your invoice",
            "task_board" to "the task board",
        )

    private val FEATURE_LABELS =
        mapOf(
            "task" to "the task board",
            "gig" to "the task board",
            "invoice" to "your invoice",
            "pay_link" to "your link",
            "counter_qr" to "your counter",
            "booking" to "a booking",
            "package" to "a package",
            "plan" to "a plan",
            "plan_spot" to "a plan",
        )

    private const val ISO_DAY_LENGTH = 10
    private const val ISO_MONTH_LENGTH = 7
}
