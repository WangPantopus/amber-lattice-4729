@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.businesses.catalog.batch

import app.pantopus.android.data.api.models.orders.ItemBatchDto
import app.pantopus.android.data.api.models.orders.ItemBatchRequest
import app.pantopus.android.data.orders.commerceInstant
import app.pantopus.android.ui.screens.businesses.catalog.BusinessCatalogItemRow
import app.pantopus.android.ui.screens.businesses.catalog.BusinessCatalogKind
import app.pantopus.android.ui.screens.businesses.catalog.BusinessCatalogStatus
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.time.temporal.TemporalAdjusters
import java.util.Locale

private val CLOCK = DateTimeFormatter.ofPattern("HH:mm", Locale.US)

/**
 * A batch's days and times as its form holds them: the shop's clock, wherever the phone is.
 *
 * iOS twin: `Features/Businesses/Catalog/Batch/BatchTimes.swift`. Web: `business/catalog/batchTimes.ts`.
 */
data class BatchTimes(
    val day: LocalDate,
    val from: LocalTime,
    val until: LocalTime,
    val orderUntil: LocalDateTime,
    val zone: ZoneId,
) {
    /** Another day takes the last moment to order along, never to a day that is over. */
    fun on(
        new: LocalDate,
        now: LocalDateTime = LocalDateTime.now(zone),
    ): BatchTimes {
        val moved = orderUntil.plusDays(ChronoUnit.DAYS.between(day, new))
        val today = now.toLocalDate()
        return copy(day = new, orderUntil = if (moved.toLocalDate() < today) today.atTime(moved.toLocalTime()) else moved)
    }

    fun request(): ItemBatchRequest =
        ItemBatchRequest(
            pickupDay = day.toString(),
            pickupFrom = from.format(CLOCK),
            pickupUntil = until.format(CLOCK),
            orderUntilDay = orderUntil.toLocalDate().toString(),
            orderUntilTime = orderUntil.toLocalTime().format(CLOCK),
        )

    companion object {
        /** How far ahead a pickup day can be (the server's rule). */
        const val MOST_DAYS_AHEAD = 14L

        /** A first batch: the next Saturday that is at least two days off, 9 to 12, to be ordered until noon the day before. */
        fun first(zone: ZoneId = ZoneId.systemDefault()): BatchTimes {
            val day = LocalDate.now(zone).plusDays(2).with(TemporalAdjusters.nextOrSame(DayOfWeek.SATURDAY))
            return BatchTimes(day, LocalTime.of(9, 0), LocalTime.NOON, day.minusDays(1).atTime(LocalTime.NOON), zone)
        }

        /** The times of [batch]; with [again] the same on the next such weekday on which it can still be ordered. */
        fun of(
            batch: ItemBatchDto,
            again: Boolean,
        ): BatchTimes? {
            val zone = batch.timezone?.let { runCatching { ZoneId.of(it) }.getOrNull() } ?: ZoneId.systemDefault()
            val from = commerceInstant(batch.pickupFrom)?.atZone(zone)
            val until = commerceInstant(batch.pickupUntil)?.atZone(zone)
            val orderUntil = commerceInstant(batch.orderUntil)?.atZone(zone)?.toLocalDateTime()
            if (from == null || until == null || orderUntil == null) return null
            val times = BatchTimes(from.toLocalDate(), from.toLocalTime(), until.toLocalTime(), orderUntil, zone)
            val now = LocalDateTime.now(zone)
            if (!again || orderUntil.isAfter(now)) return times
            val weeks = ChronoUnit.DAYS.between(orderUntil, now) / 7 + 1
            return times.copy(day = times.day.plusWeeks(weeks), orderUntil = orderUntil.plusWeeks(weeks))
        }
    }
}

/** Something people order, at one price, whose count isn't a POS's: it can be offered as a batch. */
internal val BusinessCatalogItemRow.canBeBatch: Boolean
    get() =
        status != BusinessCatalogStatus.Archived &&
            (kind == BusinessCatalogKind.Product || kind == BusinessCatalogKind.MenuItem) &&
            syncedBy == null && (priceCents ?: 0) >= 50 && priceMaxCents == null
