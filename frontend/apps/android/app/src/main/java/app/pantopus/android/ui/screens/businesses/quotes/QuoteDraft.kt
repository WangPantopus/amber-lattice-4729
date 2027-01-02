package app.pantopus.android.ui.screens.businesses.quotes

import app.pantopus.android.data.api.models.businessquotes.BusinessQuoteChangeDto
import app.pantopus.android.data.api.models.businessquotes.BusinessQuoteDetailDto
import app.pantopus.android.data.api.models.businessquotes.BusinessQuoteLineItem
import app.pantopus.android.ui.screens.businesses.money.MoneyText
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.OffsetDateTime
import java.time.ZoneId

/** One line of a quote or bill being written: text until it is sent. */
data class QuoteLineDraft(
    val key: Long,
    val description: String = "",
    /** Dollars as typed, e.g. "125.50". */
    val amount: String = "",
    /** Kept when changing a quote whose line counts more than one; the sheet doesn't ask for it. */
    val quantity: Int = 1,
    /**
     * The business's service this line came with. Every line of a quote being changed remembers the quote's (they don't
     * say which of them it was). Words typed over the line keep it; a line emptied or removed takes it away.
     */
    val serviceId: String? = null,
) {
    val isBlank: Boolean get() = description.isBlank() && amount.isBlank()

    /** A line emptied out is a new line: what is typed into it next isn't the service it held. */
    fun withoutServiceWhenBlank(): QuoteLineDraft = if (serviceId != null && isBlank) copy(serviceId = null) else this
}

/** What the quote sheet shows only once asked for. */
enum class QuoteExtra { Deposit, When, Note, GoodUntil, Tax }

/** A repeat is an offer in the private note, never another line item, charge or booking. */
data class QuoteVisitTerms(
    val included: String = "",
    val excluded: String = "",
    val setup: String = "",
    val cadence: Cadence = Cadence.Once,
    val repeatTotal: String = "",
    val team: String = "",
    val changes: String = "",
) {
    enum class Cadence(val label: String) {
        Once("One visit only"),
        Weekly("Weekly"),
        Fortnightly("Every two weeks"),
        FourWeeks("Every four weeks"),
        Monthly("Monthly"),
    }

    private val repeatCents: Int?
        get() = MoneyText.centsFromDollars(repeatTotal)?.takeIf { it > 0 }

    private fun repeats(): String {
        if (cadence == Cadence.Once) return "No repeats offered."
        val price =
            repeatCents?.let { MoneyText.money(it) + " total per visit" }
                ?: if (repeatTotal.isBlank()) "price pending a separate quote" else "check the repeat price"
        return "$REPEATS${cadence.label}, $price. Each visit needs separate approval and an available time."
    }

    fun summary(scheduled: Boolean): String =
        buildString {
            appendLine(FIRST_VISIT)
            appendLine(INCLUDED + included.trim())
            appendLine(EXCLUDED + excluded.trim())
            appendLine(SETUP + setup.trim())
            if (!scheduled) appendLine("Time to be agreed.")
            appendLine(repeats())
            appendLine(TEAM + team.trim().ifEmpty { NO_TEAM })
            append(CHANGES + changes.trim())
        }

    fun problem(): String? =
        when {
            included.isBlank() -> "Describe the work covered by this quote."
            excluded.isBlank() -> "Say what is excluded or enter “None”."
            setup.isBlank() -> "Describe the first visit setup or enter “None”."
            cadence != Cadence.Once && repeatTotal.isNotBlank() && repeatCents == null ->
                "Enter a positive total or leave it blank for a separate quote."
            changes.isBlank() -> "Explain how to move, skip or cancel a visit."
            else -> null
        }

    companion object {
        const val FIRST_VISIT = "The quoted total covers the first visit only."
        internal const val INCLUDED = "Work per visit — "
        internal const val EXCLUDED = "Excluded — "
        internal const val SETUP = "First visit only — "
        internal const val REPEATS = "Optional repeats — "
        internal const val TEAM = "Team — "
        private const val NO_TEAM = "To be confirmed"
        internal const val CHANGES = "Changes and cancellations — "
        private val REPEAT_TOTAL = Regex("""^\$([\d,.]+) total per visit""")

        /**
         * The visit terms a sent note starts with, back in their fields, and the business's own words after them. Null
         * for a note without them, or with words changed by hand: that one stays plain text, exactly as the customer
         * read it. The same rule as the web's.
         */
        fun read(note: String): Pair<QuoteVisitTerms, String>? {
            val head = note.substringBefore("\n\n")
            val lines = head.split("\n")

            fun after(start: String) = lines.firstOrNull { it.startsWith(start) }?.removePrefix(start).orEmpty()
            val repeats = after(REPEATS)
            val cadence = Cadence.entries.firstOrNull { it != Cadence.Once && repeats.startsWith("${it.label}, ") } ?: Cadence.Once
            val terms =
                QuoteVisitTerms(
                    included = after(INCLUDED),
                    excluded = after(EXCLUDED),
                    setup = after(SETUP),
                    cadence = cadence,
                    repeatTotal = REPEAT_TOTAL.find(repeats.removePrefix("${cadence.label}, "))?.groupValues?.get(1).orEmpty(),
                    team = after(TEAM).takeIf { it != NO_TEAM }.orEmpty(),
                    changes = after(CHANGES),
                )
            val same = terms.summary(scheduled = true) == head || terms.summary(scheduled = false) == head
            return if (same) terms to note.substringAfter("\n\n", "") else null
        }
    }
}

/** A quote being written. */
data class QuoteDraft(
    val lines: List<QuoteLineDraft> = listOf(QuoteLineDraft(key = 0)),
    val deposit: String = "",
    val tax: String = "",
    val note: String = "",
    val startAt: LocalDateTime? = null,
    val durationMin: Int? = null,
    val goodUntil: LocalDate? = null,
    /** Kept when changing a quote that has a name of its own. */
    val title: String? = null,
    val shown: Set<QuoteExtra> = emptySet(),
    val visits: QuoteVisitTerms? = null,
) {
    val customerNote: String
        get() = listOfNotNull(visits?.summary(startAt != null), note.trim().ifEmpty { null }).joinToString("\n\n")

    fun noteProblem(limit: Int): String? {
        visits?.problem()?.let { return it }
        if (visits != null && note.contains(QuoteVisitTerms.FIRST_VISIT)) return "Keep just one set of visit terms."
        val excess = customerNote.length - limit
        return if (excess > 0) "Shorten the quote note by $excess characters." else null
    }

    /**
     * The service the quote is for: the first line's that still has one (the same rule on the web and iPhone). So a
     * changed quote keeps its service while one of the lines it came with is still there and not empty, and loses it
     * once they have all been removed or emptied.
     */
    val catalogItemId: String? get() = lines.firstOrNull { !it.isBlank && it.serviceId != null }?.serviceId

    /** The same quote for no service: the server said the one it had isn't the business's any more. */
    fun withoutService(): QuoteDraft = copy(lines = lines.map { it.copy(serviceId = null) })

    companion object {
        /** The quote being changed, as it was sent, less a time that has passed. */
        fun from(detail: BusinessQuoteDetailDto): QuoteDraft {
            val card = detail.card
            val change = detail.change ?: BusinessQuoteChangeDto(startAt = card.startAt, durationMin = card.durationMin)
            val deposit = card.depositCents?.takeIf { it > 0 }
            val tax = detail.taxCents?.takeIf { it > 0 }
            val start =
                change.startAt?.let { at ->
                    runCatching { OffsetDateTime.parse(at).atZoneSameInstant(zoneOf(card.timeZone)).toLocalDateTime() }.getOrNull()
                }
            val goodUntil = change.expiresAt?.let { day -> runCatching { LocalDate.parse(day) }.getOrNull() }
            val sent = detail.note?.trim().orEmpty()
            // Visit terms go back into their fields, so a new price, time or repeat can't leave the old words standing.
            val visits = QuoteVisitTerms.read(sent)
            val note = visits?.second ?: sent
            val lines =
                detail.lines.mapIndexed { index, line ->
                    QuoteLineDraft(
                        key = index.toLong(),
                        description = line.description.orEmpty(),
                        amount = line.amountCents?.let(MoneyText::dollarsField).orEmpty(),
                        quantity = line.quantity?.coerceAtLeast(1) ?: 1,
                        serviceId = change.catalogItemId,
                    )
                }
            return QuoteDraft(
                lines = lines.ifEmpty { listOf(QuoteLineDraft(key = 0)) },
                deposit = deposit?.let(MoneyText::dollarsField).orEmpty(),
                tax = tax?.let(MoneyText::dollarsField).orEmpty(),
                note = note,
                startAt = start,
                durationMin = change.durationMin.takeIf { start != null },
                goodUntil = goodUntil,
                // Named after its first line: the new one takes its own first line's words.
                title = change.title?.takeIf { it.isNotBlank() && it != lines.firstOrNull()?.description },
                shown =
                    setOfNotNull(
                        QuoteExtra.Deposit.takeIf { deposit != null },
                        QuoteExtra.Tax.takeIf { tax != null },
                        QuoteExtra.When.takeIf { start != null },
                        QuoteExtra.Note.takeIf { note.isNotEmpty() },
                        QuoteExtra.GoodUntil.takeIf { goodUntil != null },
                    ),
                visits = visits?.first,
            )
        }
    }
}

/** The business's time zone, where the server has said it; the phone's until then. */
internal fun zoneOf(id: String?): ZoneId = id?.let { runCatching { ZoneId.of(it) }.getOrNull() } ?: ZoneId.systemDefault()

/** The lines that are complete, or the sentence that says what one still needs. Blank lines are left out. */
internal sealed interface CheckedLines {
    data class Ready(val items: List<BusinessQuoteLineItem>) : CheckedLines

    data class Fix(val message: String) : CheckedLines
}

internal fun List<QuoteLineDraft>.checked(): CheckedLines {
    val items =
        filterNot { it.isBlank }.map { line ->
            if (line.description.isBlank()) return CheckedLines.Fix("Say what each price is for.")
            val cents = MoneyText.centsFromDollars(line.amount.trim())
            if (cents == null || cents <= 0) return CheckedLines.Fix("Enter a price for ${line.description.trim()}, like 125.50.")
            BusinessQuoteLineItem(description = line.description.trim(), amountCents = cents, quantity = line.quantity)
        }
    return CheckedLines.Ready(items)
}

/** The lines a price can be asked for while the rest is still being typed. */
internal fun List<QuoteLineDraft>.priceable(): List<BusinessQuoteLineItem> =
    mapNotNull { line ->
        val cents = MoneyText.centsFromDollars(line.amount.trim())?.takeIf { it > 0 } ?: return@mapNotNull null
        BusinessQuoteLineItem(description = line.description.trim().ifEmpty { "Item" }, amountCents = cents, quantity = line.quantity)
    }
