@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.businesses.money

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.businesses.ClosedMonthReportDto
import app.pantopus.android.data.api.models.businesses.StatementLocationDto
import app.pantopus.android.data.api.models.businesses.StatementRecordedDto
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

// What stands beside the statement's totals, as on the web (StatementGroups.tsx, ClosedMonthCard.tsx). Every amount is the
// server's cents, formatted; nothing is added up here.

private const val FIRST_RECORDED = 10

/** Two locations side by side where each has the width of a phone's card, and not at the largest text sizes. */
private val TWO_LOCATIONS_FROM = 640.dp
private const val LARGE_TEXT = 1.5f

private fun counted(
    count: Int,
    one: String,
    many: String,
): String = "$count ${if (count == 1) one else many}"

private fun payments(count: Int): String = counted(count, "payment", "payments")

@Composable
private fun Note(
    text: String,
    modifier: Modifier = Modifier,
) {
    Text(text, color = PantopusColors.appTextSecondary, fontSize = 13.sp, modifier = modifier)
}

/** An amount with its name, read aloud as one. */
@Composable
private fun AmountRow(
    label: String,
    value: String,
    modifier: Modifier = Modifier,
    sub: String? = null,
    bold: Boolean = false,
) = MoneyValueRow(label, value, modifier.semantics(mergeDescendants = true) {}, sub = sub, bold = bold)

/** Sales paid to the business directly and recorded by it: a group of its own, in none of the statement's totals. */
@Composable
internal fun RecordedByYou(
    recorded: StatementRecordedDto,
    month: String,
) {
    var showsAll by rememberSaveable(month) { mutableStateOf(false) }
    MoneySectionHeader(title = recorded.label)
    Note(
        "Orders customers paid for at your counter, in cash or another way. You already have this money. Pantopus took no fee on it. " +
            "It is not in the other amounts on this page or in your payouts.",
    )
    MoneyCard(modifier = Modifier.testTag("businessStatement.recorded")) {
        val sales = counted(recorded.sales, "sale", "sales")
        Column(modifier = Modifier.semantics(mergeDescendants = true) {}) {
            Text(MoneyText.money(recorded.paidCents), color = PantopusColors.appText, fontSize = 22.sp, fontWeight = FontWeight.Bold)
            Note(if (recorded.taxCents > 0) "$sales, with ${MoneyText.money(recorded.taxCents)} of sales tax" else sales)
        }
        (if (showsAll) recorded.list else recorded.list.take(FIRST_RECORDED)).forEach { order ->
            HorizontalDivider(color = PantopusColors.appBorderSubtle)
            AmountRow(
                label = "${order.what} · ${order.customer}",
                value = MoneyText.money(order.paidCents),
                sub = listOfNotNull(MoneyText.dayLabel(order.on), order.location).joinToString(" · ").ifEmpty { null },
            )
        }
    }
    if (recorded.list.size > FIRST_RECORDED) {
        GhostButton(
            title = if (showsAll) "Show fewer" else "Show all ${recorded.list.size}",
            onClick = { showsAll = !showsAll },
            modifier = Modifier.fillMaxWidth().testTag("businessStatement.recorded.all"),
        )
    }
    Note(
        "If you gave money back at the counter, Pantopus does not know about it. If a customer paid with your counter QR code and did " +
            "not write the order number, the order can be here too.",
    )
}

/** The month by the location each sale's own record names. Every line adds up to the statement's total. */
@Composable
internal fun SalesByLocation(rows: List<StatementLocationDto>) {
    MoneySectionHeader(title = "By location")
    Note("Together, the locations add up to the amounts on this page.")
    BoxWithConstraints(modifier = Modifier.fillMaxWidth().testTag("businessStatement.locations")) {
        val across = if (maxWidth >= TWO_LOCATIONS_FROM && LocalDensity.current.fontScale < LARGE_TEXT) 2 else 1
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
            rows.chunked(across).forEach { line ->
                Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s3)) {
                    line.forEach { LocationCard(it, Modifier.weight(1f)) }
                    repeat(across - line.size) { Spacer(Modifier.weight(1f)) }
                }
            }
        }
    }
}

@Composable
private fun LocationCard(
    row: StatementLocationDto,
    modifier: Modifier,
) {
    MoneyCard(modifier = modifier.testTag("businessStatement.location.${row.locationId ?: "none"}")) {
        Text(
            row.name + if (row.closed) " (closed)" else "",
            color = PantopusColors.appText,
            fontSize = 17.sp,
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier.semantics { heading() },
        )
        if (row.locationId == null) Note("These sales do not say where they were made.")
        if (row.sales > 0 || row.feeCorrectedCents != 0) {
            AmountRow("Sales", "${row.sales}")
            AmountRow("Paid by customers", MoneyText.money(row.paidCents))
            if (row.refundedCents > 0) AmountRow("Refunded", MoneyText.money(-row.refundedCents))
            AmountRow("Pantopus kept", MoneyText.money(-row.pantopusFeeCents))
            AmountRow("Card fees", MoneyText.money(-row.cardFeeCents))
            if (row.taxHeldCents > 0) AmountRow("Sales tax Pantopus sends in", MoneyText.money(-row.taxHeldCents))
            if (row.feeCorrectedCents != 0) AmountRow("Fees corrected", signedMoney(row.feeCorrectedCents))
            AmountRow("Yours", MoneyText.money(row.yoursCents), bold = true)
            AmountRow("Paid out", MoneyText.money(row.paidOutCents))
            AmountRow("On its way", MoneyText.money(row.waitingCents))
            if (row.disputedHeldCents > 0) AmountRow("Held in disputes", MoneyText.money(row.disputedHeldCents))
        }
        if (row.recordedSales > 0) {
            if (row.sales > 0) HorizontalDivider(color = PantopusColors.appBorderSubtle)
            AmountRow("Recorded by you, not paid through Pantopus", MoneyText.money(row.recordedCents))
        }
    }
}

/**
 * A month that is over, by product and location. Asked for with a button, never on its own: the first answer is the only one
 * the month can have, and the server shows nothing once something in the month has changed.
 */
@Composable
internal fun ClosedMonth(
    state: ClosedMonthUiState,
    onShow: () -> Unit,
) {
    MoneySectionHeader(title = "Compare what you sold")
    Note(
        "This month is over. See it by product and location. If a payment or a booking of this month changes after you look, we can’t " +
            "show it again.",
    )
    when (state) {
        ClosedMonthUiState.NotAsked ->
            GhostButton(
                title = "Show the comparison",
                onClick = onShow,
                modifier = Modifier.fillMaxWidth().testTag("businessStatement.closedMonth.show"),
            )
        ClosedMonthUiState.Loading ->
            Shimmer(
                width = 320.dp,
                height = 180.dp,
                cornerRadius = Radii.lg,
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .semantics {
                            contentDescription = "Loading the comparison…"
                            liveRegion = LiveRegionMode.Polite
                        }.testTag("businessStatement.closedMonth.loading"),
            )
        is ClosedMonthUiState.Error -> {
            Text(
                state.message,
                color = PantopusColors.error,
                fontSize = 14.sp,
                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }.testTag("businessStatement.closedMonth.error"),
            )
            GhostButton(
                title = "Try again",
                onClick = onShow,
                modifier = Modifier.fillMaxWidth().testTag("businessStatement.closedMonth.retry"),
            )
        }
        is ClosedMonthUiState.Loaded -> {
            val report = state.answer.report
            if (report == null) {
                Text(
                    "We can’t show a comparison for this month. To protect your customers, every group needs at least " +
                        "${state.answer.minDistinctCustomers} different customers with an account, and nothing in the month may have " +
                        "changed since the first look.",
                    color = PantopusColors.appText,
                    fontSize = 14.sp,
                    modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }.testTag("businessStatement.closedMonth.none"),
                )
            } else {
                Comparison(report)
            }
        }
    }
}

@Composable
private fun Comparison(report: ClosedMonthReportDto) {
    MoneyCard(modifier = Modifier.testTag("businessStatement.closedMonth.report")) {
        AmountRow(
            label = "All payments through Pantopus",
            value = MoneyText.money(report.afterRefundsAndFeesCents),
            modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
            sub = "${payments(report.payments)} · after refunds and fees",
            bold = true,
        )
        report.byLocation.forEach { place ->
            HorizontalDivider(color = PantopusColors.appBorderSubtle)
            AmountRow(
                label = place.name,
                value = MoneyText.money(place.afterRefundsAndFeesCents),
                modifier = Modifier.semantics { heading() },
                bold = true,
            )
            place.byProduct.forEach {
                AmountRow(it.label, MoneyText.money(it.afterRefundsAndFeesCents), sub = payments(it.payments))
            }
        }
    }
    val visits = counted(report.visits, "booked visit", "booked visits")
    val parts = report.visitsByStatus.joinToString(", ") { "${it.visits} ${it.label.lowercase()}" }
    Note(if (parts.isEmpty()) "$visits." else "$visits: $parts.")
    Note("${counted(report.confirmedRequests, "confirmed job", "confirmed jobs")} from customer requests.")
    Note("One visit can have two payments, such as a deposit and a final bill. Money paid at your counter is not here.")
}
