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
) {
    val isBlank: Boolean get() = description.isBlank() && amount.isBlank()
}

/** What the quote sheet shows only once asked for. */
enum class QuoteExtra { Deposit, When, Note, GoodUntil, Tax }

/** A quote being written. */
data class QuoteDraft(
    val lines: List<QuoteLineDraft> = listOf(QuoteLineDraft(key = 0)),
    val deposit: String = "",
    val tax: String = "",
    val note: String = "",
    val startAt: LocalDateTime? = null,
    val durationMin: Int? = null,
    val goodUntil: LocalDate? = null,
    /** Kept when changing a quote that has a name of its own, or is for one of the business's services. */
    val title: String? = null,
    val catalogItemId: String? = null,
    val shown: Set<QuoteExtra> = emptySet(),
) {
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
            val note = detail.note?.trim().orEmpty()
            val lines =
                detail.lines.mapIndexed { index, line ->
                    QuoteLineDraft(
                        key = index.toLong(),
                        description = line.description.orEmpty(),
                        amount = line.amountCents?.let(MoneyText::dollarsField).orEmpty(),
                        quantity = line.quantity?.coerceAtLeast(1) ?: 1,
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
                catalogItemId = change.catalogItemId,
                shown =
                    setOfNotNull(
                        QuoteExtra.Deposit.takeIf { deposit != null },
                        QuoteExtra.Tax.takeIf { tax != null },
                        QuoteExtra.When.takeIf { start != null },
                        QuoteExtra.Note.takeIf { note.isNotEmpty() },
                        QuoteExtra.GoodUntil.takeIf { goodUntil != null },
                    ),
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
