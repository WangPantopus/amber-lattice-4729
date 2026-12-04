@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.businesses.money

import java.math.BigDecimal
import java.text.NumberFormat
import java.time.Instant
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.YearMonth
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/**
 * How the Money screens write the server's cents and dates. Formatting only: every figure is the server's own, and
 * the one thing parsed here is what the business types, to whole cents and never through a float.
 */
object MoneyText {
    /** Commas between groups of three digits are thousands separators: "1,234", "12,500.50". */
    private val THOUSANDS = Regex("""^\d{1,3}(,\d{3})+(\.\d{1,2})?$""")

    /** A comma followed by one or two digits is the decimal point: "12,50", "12,5". */
    private val DECIMAL_COMMA = Regex("""^\d+,\d{1,2}$""")

    /** What is left must be plain digits with at most two decimals, parsed exactly. */
    private val PLAIN = Regex("""^\d{1,9}(\.\d{0,2})?$""")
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
     * What the business typed → whole cents, or null when it isn't an amount, by the rule the web and iOS use:
     * a leading "$" is dropped; commas between groups of three digits are thousands ("1,234.50" is 123450); a comma
     * before one or two digits is the decimal point ("12,50" and "12,5" are 1250); any other comma is refused; what
     * is left must be digits with at most two decimals. Exact: parsed as a decimal, never a float.
     */
    fun centsFromDollars(text: String): Int? {
        val typed = text.trim().removePrefix("$").trim()
        val plain =
            when {
                THOUSANDS.matches(typed) -> typed.replace(",", "")
                DECIMAL_COMMA.matches(typed) -> typed.replace(',', '.')
                ',' in typed -> return null
                else -> typed
            }
        if (!PLAIN.matches(plain)) return null
        val cents = runCatching { BigDecimal(plain).movePointRight(2).intValueExact() }.getOrNull() ?: return null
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

    /**
     * An ISO instant (`"2026-12-03T07:06:27Z"`) → its day on this phone, `"Dec 2"` in Seattle; a bare day
     * (`"2026-11-06"`) is that day, `"Nov 6"`.
     */
    fun dayLabel(day: String?): String? {
        if (day.isNullOrBlank()) return null
        val instant =
            runCatching { Instant.parse(day) }.getOrNull()
                ?: runCatching { OffsetDateTime.parse(day).toInstant() }.getOrNull()
        val date =
            instant?.atZone(ZoneId.systemDefault())?.toLocalDate()
                ?: runCatching { LocalDate.parse(day.take(ISO_DAY_LENGTH)) }.getOrNull()
        return date?.format(shortDay)
    }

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
