@file:Suppress("PackageNaming", "MagicNumber", "LongParameterList", "LongMethod")

package app.pantopus.android.ui.screens.scheduling.invitee.confirm

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.mailoffers.OfferPreviewDto
import app.pantopus.android.data.api.models.scheduling.PublicEventTypeView
import app.pantopus.android.ui.screens.businesses.money.MoneySwitchRow
import app.pantopus.android.ui.screens.scheduling._shared.MoneyAndFlag
import app.pantopus.android.ui.screens.scheduling._shared.PaidGate
import app.pantopus.android.ui.screens.scheduling._shared.SchedulingPillar
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/**
 * D2 — Review & confirm (the scrollable body). A who/what/when/where summary
 * card with a collapsible "Your answers" disclosure, the price (broken down,
 * full vs deposit, behind the paid flag when some is paid now), and a represented payment
 * region (the real Stripe PaymentSheet lives behind A14). What cancelling gives
 * back is said only in the server's words, to someone about to pay.
 */
@Composable
fun ReviewConfirmBody(
    state: ConfirmFlowState,
    args: InviteeConfirmArgs,
    pillar: SchedulingPillar,
    paidEnabled: Boolean,
    questions: List<IntakeQuestion>,
    answersExpanded: Boolean,
    onToggleAnswers: () -> Unit,
    modifier: Modifier = Modifier,
) {
    // With a mail coupon every figure is the price less it, as the server will charge it.
    val et = ConfirmUtils.lessCoupon(args.eventType, state.coupon)
    val answers = answeredPairs(state.values, questions)
    // Spec frame 6: while confirming the whole form dims to 0.85 and is disabled
    // (the shimmer CTA lives in the footer). Mirrors iOS .opacity(0.85)/.disabled.
    val confirmingAlpha = if (state.submitting) 0.85f else 1f
    Column(
        modifier = modifier.fillMaxWidth().alpha(confirmingAlpha),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        ReviewSummaryCard(
            args = args,
            pillar = pillar,
            whenLabel = ConfirmUtils.formatSlotRange(state.slotStartUtc, state.slotEndUtc, state.tz),
            tzLabel = ConfirmUtils.tzChipLabel(state.tz, state.slotStartUtc),
            inviteeName = "${state.values.firstName} ${state.values.lastName}".trim(),
            address = state.values.address.trim().takeIf { args.eventType.addressNeeded == true && it.isNotEmpty() },
            guests = state.values.guests.map { it.trim() }.filter { it.isNotEmpty() },
            answers = answers,
            answersExpanded = answersExpanded,
            onToggleAnswers = onToggleAnswers,
        )

        if (state.usingCredit) {
            Column {
                ConfirmOverline("Price")
                PackagePrice(et = args.eventType, accent = pillar.accent)
            }
        } else if (paidEnabled) {
            Column {
                ConfirmOverline("Price")
                PriceBreakdown(et = et, accent = pillar.accent, listed = args.eventType, coupon = state.coupon)
                et.refundText?.takeIf { it.isNotBlank() }?.let { refund ->
                    Text(
                        text = refund,
                        style = PantopusTextStyle.caption,
                        color = PantopusColors.appTextSecondary,
                        modifier = Modifier.padding(top = Spacing.s2),
                    )
                }
            }
        } else {
            PriceLater(et)
        }

        // The paid refund line covers cancellation. Moving an appointment has its own deadline.
        val showsRefund = paidEnabled && !state.usingCredit && !et.refundText.isNullOrBlank()
        et.changePolicy(showsRefund)?.let {
            Text(text = it, style = PantopusTextStyle.caption, color = PantopusColors.appTextSecondary)
        }

        PaidGate(enabled = paidEnabled) {
            Column(modifier = Modifier.padding(top = Spacing.s1)) {
                ConfirmOverline("Payment")
                PaymentMethodButton(accent = pillar.accent)
                TrustRow()
            }
        }
    }
}

private fun PublicEventTypeView.changePolicy(showsRefund: Boolean): String? {
    val cancel =
        when {
            showsRefund || allowInviteeCancel == null -> null
            allowInviteeCancel == false -> "You can’t cancel this booking yourself."
            else -> "You can cancel before the appointment starts."
        }
    return listOfNotNull(cancel, reschedulePolicy()).joinToString(" ").takeIf { it.isNotEmpty() }
}

private fun PublicEventTypeView.reschedulePolicy(): String? {
    val minutes = rescheduleCutoffMin
    return when {
        allowInviteeReschedule == null -> null
        allowInviteeReschedule == false -> "You can’t reschedule this booking yourself."
        minutes == null || minutes < 0 -> "Check your confirmation for the rescheduling deadline."
        minutes == 0 -> "You can reschedule until the appointment starts."
        else -> "Reschedule at least ${ConfirmUtils.durationLabel(minutes)} before your appointment."
    }
}

/** Above the review: a package the customer holds can pay for this, or why it couldn't. */
@Composable
fun PackageSessionChoice(
    state: ConfirmFlowState,
    onUse: (Boolean) -> Unit,
) {
    state.creditNote?.let { ConfirmBanner(tone = BannerTone.Warning, icon = PantopusIcon.Package, title = it) }
    val credit = state.credit?.takeIf { state.step == ConfirmStep.Review && !state.timeLetGo } ?: return
    val left = credit.remaining ?: return
    ConfirmCard {
        MoneySwitchRow(
            title = "Use 1 session from ${credit.bookingPackage?.name ?: "your package"}",
            subtitle = if (left == 1) "It's your last one." else "You have $left left.",
            checked = state.usingCredit,
            onCheckedChange = onUse,
            testTag = "inviteeConfirm.useCredit",
            enabled = !state.submitting,
        )
    }
}

/** Above the review: the mail coupon is being asked about, or why it isn't off the price. */
@Composable
fun CouponNote(
    state: ConfirmFlowState,
    onRetry: () -> Unit,
) {
    if (state.couponChecking) {
        ConfirmBanner(tone = BannerTone.Info, icon = PantopusIcon.Ticket, title = "Checking your coupon…")
        return
    }
    val note = state.couponNote ?: return
    ConfirmBanner(
        tone = BannerTone.Warning,
        icon = PantopusIcon.Ticket,
        title = note,
        body = state.couponHint,
        actionLabel = "Try again".takeIf { state.couponRetry && !state.submitting && state.step == ConfirmStep.Review },
        onAction = onRetry,
    )
}

@Composable
private fun ReviewSummaryCard(
    args: InviteeConfirmArgs,
    pillar: SchedulingPillar,
    whenLabel: String,
    tzLabel: String,
    inviteeName: String,
    /** Where the customer said it is. */
    address: String?,
    guests: List<String>,
    answers: List<Pair<String, String>>,
    answersExpanded: Boolean,
    onToggleAnswers: () -> Unit,
) {
    val eventType = args.eventType
    val location = ConfirmUtils.placeLabel(args.ownerType, eventType.whereText, eventType.locationMode, eventType.locationDetail)
    ConfirmCard {
        Row(verticalAlignment = Alignment.CenterVertically) {
            HostAvatar(pillar = pillar, initials = ConfirmUtils.initials(args.hostName), diameter = 38.dp)
            Column(modifier = Modifier.weight(1f).padding(start = Spacing.s2)) {
                Text(
                    text = args.eventType.name ?: "Booking",
                    style = PantopusTextStyle.small,
                    fontWeight = FontWeight.Bold,
                    color = PantopusColors.appText,
                )
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                    Text(text = "with ${args.withWhom}", style = PantopusTextStyle.caption, color = PantopusColors.appTextSecondary)
                    PillarTag(pillar = pillar)
                }
            }
        }
        HorizontalDivider(color = PantopusColors.appBorder, modifier = Modifier.padding(vertical = Spacing.s2))

        SummaryDetailRow(icon = PantopusIcon.Calendar) {
            Text(text = whenLabel, style = PantopusTextStyle.caption, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
            TimezoneChip(label = tzLabel, accent = pillar.accent, modifier = Modifier.padding(top = Spacing.s1))
        }
        location?.let { place ->
            val icon = if (eventType.whereText.isNullOrBlank()) locationIcon(eventType.locationMode) else PantopusIcon.MapPin
            SummaryDetailRow(icon = icon) {
                Text(
                    text = place.label,
                    style = PantopusTextStyle.caption,
                    fontWeight = FontWeight.SemiBold,
                    color = PantopusColors.appText,
                )
                (address ?: place.sub)?.let { Text(text = it, style = PantopusTextStyle.caption, color = PantopusColors.appTextSecondary) }
            }
        }
        SummaryDetailRow(icon = PantopusIcon.Users, divider = answers.isNotEmpty()) {
            Row {
                Text(
                    text =
                        inviteeName.ifEmpty {
                            "You"
                        },
                    style = PantopusTextStyle.caption,
                    fontWeight = FontWeight.SemiBold,
                    color = PantopusColors.appText,
                )
                Text(text = " (you)", style = PantopusTextStyle.caption, color = PantopusColors.appTextSecondary)
            }
            if (guests.isNotEmpty()) {
                Text(
                    text = "+ ${guests.size} guest${if (guests.size == 1) "" else "s"}",
                    style = PantopusTextStyle.caption,
                    color = PantopusColors.appTextSecondary,
                )
            }
        }

        if (answers.isNotEmpty()) {
            Row(
                modifier = Modifier.fillMaxWidth().clickable(onClick = onToggleAnswers).padding(top = Spacing.s2),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                PantopusIconImage(
                    icon = PantopusIcon.MessageSquare,
                    contentDescription = null,
                    size = 15.dp,
                    tint = PantopusColors.appTextSecondary,
                    modifier = Modifier.padding(end = Spacing.s2),
                )
                Text(
                    text = "Your answers",
                    style = PantopusTextStyle.caption,
                    fontWeight = FontWeight.SemiBold,
                    color = PantopusColors.appText,
                    modifier = Modifier.weight(1f),
                )
                Text(
                    text = "${answers.size}",
                    style = PantopusTextStyle.caption,
                    color = PantopusColors.appTextMuted,
                    modifier = Modifier.padding(end = Spacing.s1),
                )
                PantopusIconImage(
                    icon = if (answersExpanded) PantopusIcon.ChevronUp else PantopusIcon.ChevronDown,
                    contentDescription = null,
                    size = 15.dp,
                    tint = PantopusColors.appTextMuted,
                )
            }
            if (answersExpanded) {
                Column(
                    modifier = Modifier.padding(top = Spacing.s2, start = Spacing.s5),
                    verticalArrangement = Arrangement.spacedBy(Spacing.s2),
                ) {
                    answers.forEach { (q, a) ->
                        Column {
                            Text(
                                text = q,
                                style = PantopusTextStyle.caption,
                                fontWeight = FontWeight.SemiBold,
                                color = PantopusColors.appTextSecondary,
                            )
                            Text(text = a, style = PantopusTextStyle.caption, color = PantopusColors.appText)
                        }
                    }
                }
            }
        }
    }
}

/** What it costs when nothing is paid now, and when that's paid, in the server's words; a free one says nothing. */
@Composable
private fun PriceLater(et: PublicEventTypeView) {
    val price = et.priceText?.takeIf { it.isNotBlank() }
    val pay = et.payText?.takeIf { it.isNotBlank() }
    if (price == null && pay == null) return
    Column {
        ConfirmOverline("Price")
        PriceCard {
            price?.let { LineRow(label = priceLabel(et), value = it, strong = true) }
            pay?.let { Text(text = it, style = PantopusTextStyle.caption, color = PantopusColors.appTextSecondary) }
        }
    }
}

/** The service's own price, and the package session that takes all of it off. */
@Composable
private fun PackagePrice(
    et: PublicEventTypeView,
    accent: androidx.compose.ui.graphics.Color,
) {
    val price = et.priceText ?: et.priceCents?.let { MoneyAndFlag.formatPrice(it, et.currency) }
    PriceCard {
        price?.let { LineRow(label = priceLabel(et), value = it, strong = true) }
        LineRow(label = "1 session from your package", value = price?.let { "-$it" }.orEmpty())
        HorizontalDivider(color = PantopusColors.appBorder, modifier = Modifier.padding(vertical = Spacing.s1))
        TotalRow(label = "Total", value = ConfirmUtils.formatCents(0, et.currency), accent = accent)
    }
}

private fun priceLabel(et: PublicEventTypeView): String =
    listOfNotNull(et.name, ConfirmUtils.durationLabel(et.defaultDuration).ifEmpty { null }).joinToString(" · ").ifEmpty { "Booking" }

@Composable
private fun PriceCard(content: @Composable ColumnScope.() -> Unit) {
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurfaceRaised)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
                .padding(Spacing.s3),
        verticalArrangement = Arrangement.spacedBy(Spacing.s1),
        content = content,
    )
}

@Composable
private fun PriceBreakdown(
    et: PublicEventTypeView,
    accent: androidx.compose.ui.graphics.Color,
    /** The service at its own price, before a mail [coupon]. */
    listed: PublicEventTypeView,
    coupon: OfferPreviewDto?,
) {
    val payNow = et.chargedNowText.orEmpty()
    val balance = et.balanceText?.takeIf { it.isNotBlank() }
    PriceCard {
        // With a deposit or a coupon, the service's own price; the amounts under it are its parts.
        val price =
            if (balance == null && coupon == null) {
                payNow
            } else {
                listed.priceText ?: listed.priceCents?.let { MoneyAndFlag.formatPrice(it, listed.currency) }
            }
        if (price != null) {
            LineRow(label = priceLabel(et), value = price, strong = true)
            coupon?.let { LineRow(label = it.label.ifBlank { "Coupon" }, value = "-${it.discountText}") }
            HorizontalDivider(color = PantopusColors.appBorder, modifier = Modifier.padding(vertical = Spacing.s1))
        }
        if (balance == null) {
            TotalRow(label = "Total", value = payNow, accent = accent)
        } else {
            TotalRow(label = "Deposit now", value = payNow, accent = accent)
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                Text(text = "Balance after the visit", style = PantopusTextStyle.caption, color = PantopusColors.appTextSecondary)
                Text(
                    text = balance,
                    style = PantopusTextStyle.caption,
                    fontWeight = FontWeight.SemiBold,
                    color = PantopusColors.appTextStrong,
                )
            }
        }
    }
}

@Composable
private fun LineRow(
    label: String,
    value: String,
    strong: Boolean = false,
) {
    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
        Text(
            text = label,
            style = PantopusTextStyle.caption,
            fontWeight = if (strong) FontWeight.SemiBold else FontWeight.Normal,
            color = if (strong) PantopusColors.appText else PantopusColors.appTextStrong,
            // A long name wraps rather than pushing the price out.
            modifier = Modifier.weight(1f, fill = false).padding(end = Spacing.s2),
        )
        Text(text = value, style = PantopusTextStyle.caption, color = PantopusColors.appTextStrong)
    }
}

@Composable
private fun TotalRow(
    label: String,
    value: String,
    accent: androidx.compose.ui.graphics.Color,
) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        Text(text = label, style = PantopusTextStyle.small, fontWeight = FontWeight.Bold, color = PantopusColors.appText)
        // Use pillar accent so Home/Business hosts show correct green/violet instead of sky blue.
        Text(text = value, fontSize = 22.sp, fontWeight = FontWeight.ExtraBold, color = accent)
    }
}

@Composable
private fun PaymentMethodButton(accent: androidx.compose.ui.graphics.Color) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.md))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.primary200, RoundedCornerShape(Radii.md))
                .padding(Spacing.s3),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            modifier = Modifier.size(30.dp).clip(RoundedCornerShape(Radii.md)).background(PantopusColors.primary50),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(icon = PantopusIcon.CreditCard, contentDescription = null, size = 16.dp, tint = accent)
        }
        Column(modifier = Modifier.weight(1f).padding(start = Spacing.s2)) {
            Text(
                text = "Payment method",
                style = PantopusTextStyle.caption,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.appText,
            )
            Text(text = "Choose a card or Google Pay", style = PantopusTextStyle.caption, color = PantopusColors.appTextSecondary)
        }
        PantopusIconImage(icon = PantopusIcon.ChevronRight, contentDescription = null, size = 15.dp, tint = PantopusColors.appTextMuted)
    }
}

@Composable
private fun TrustRow() {
    Row(
        modifier = Modifier.fillMaxWidth().padding(top = Spacing.s2),
        horizontalArrangement = Arrangement.Center,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        PantopusIconImage(
            icon = PantopusIcon.Lock,
            contentDescription = null,
            size = 12.dp,
            tint = PantopusColors.appTextMuted,
            modifier = Modifier.padding(end = Spacing.s1),
        )
        Text(text = "Payments secured by Stripe", style = PantopusTextStyle.caption, color = PantopusColors.appTextMuted)
    }
}

private fun locationIcon(mode: String?): PantopusIcon =
    when (mode) {
        "video" -> PantopusIcon.Video
        "phone" -> PantopusIcon.Phone
        "in_person" -> PantopusIcon.MapPin
        else -> PantopusIcon.Calendar
    }

private fun answeredPairs(
    values: IntakeValues,
    questions: List<IntakeQuestion>,
): List<Pair<String, String>> =
    questions.mapIndexedNotNull { index, question ->
        val key = ConfirmUtils.questionKey(question, index)
        when (val answer = values.answers[key]) {
            is AnswerValue.Text -> answer.value.takeIf { it.isNotBlank() }?.let { question.label to it }
            is AnswerValue.Choices -> answer.value.takeIf { it.isNotEmpty() }?.let { question.label to it.joinToString(", ") }
            is AnswerValue.Flag -> if (answer.value) question.label to "Yes" else null
            null -> null
        }
    }
