@file:Suppress("PackageNaming", "MagicNumber", "LongMethod", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.mailbox.local_offers

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.mailoffers.EarnSummaryDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.mailoffers.MailOffersRepository
import app.pantopus.android.ui.components.switchName
import app.pantopus.android.ui.screens.businesses.money.MoneyText
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * Wave E, tier E3: the rewards summary for the Wallet (`GET /api/mailbox/v2/earn/summary`). The server answers only
 * where paid reads are open for the person's verified area; any other answer leaves [earn] null and nothing is drawn.
 */
@HiltViewModel
class MailRewardsViewModel
    @Inject
    constructor(
        private val offers: MailOffersRepository,
    ) : ViewModel() {
        private val _earn = MutableStateFlow<EarnSummaryDto?>(null)
        val earn: StateFlow<EarnSummaryDto?> = _earn.asStateFlow()

        fun load() {
            viewModelScope.launch { _earn.value = offers.earnSummary() }
        }

        /** "Earn from verified local mailers": off stops rewards, never the offers themselves. */
        fun setOptedIn(optedIn: Boolean) {
            val shown = _earn.value ?: return
            _earn.value = shown.copy(optedIn = optedIn)
            viewModelScope.launch {
                when (val result = offers.setEarnOptedIn(optedIn)) {
                    is NetworkResult.Success -> _earn.value = _earn.value?.copy(optedIn = result.data.optedIn)
                    is NetworkResult.Failure -> _earn.value = _earn.value?.copy(optedIn = shown.optedIn)
                }
            }
        }
    }

/** The small card under the Local Offers shelf: what can be cashed out and what is still clearing. Opens the Wallet. */
@Composable
fun MailRewardsMiniCard(
    earn: EarnSummaryDto,
    onOpenWallet: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier =
            modifier
                .padding(start = Spacing.s4, end = Spacing.s4, top = Spacing.s3)
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.xl))
                .background(Brush.linearGradient(listOf(PantopusColors.primary800, PantopusColors.primary600)))
                .clickable(role = Role.Button, onClickLabel = "Open Wallet", onClick = onOpenWallet)
                .padding(Spacing.s4)
                .testTag("mailRewards.mini"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Text(
            "Mail rewards · cash out to your bank",
            color = PantopusColors.appTextInverse.copy(alpha = 0.9f),
            fontSize = 12.sp,
            fontWeight = FontWeight.SemiBold,
        )
        Row(verticalAlignment = Alignment.Bottom) {
            Column(modifier = Modifier.weight(1f)) {
                Text(earn.wallet.availableText, color = PantopusColors.appTextInverse, fontSize = 26.sp, fontWeight = FontWeight.ExtraBold)
                Text(
                    "Available to cash out" + minimumText(earn)?.let { " ($it minimum)" }.orEmpty(),
                    color = PantopusColors.appTextInverse.copy(alpha = 0.8f),
                    fontSize = 12.sp,
                )
            }
            Column(horizontalAlignment = Alignment.End) {
                Text(earn.clearing.totalText, color = PantopusColors.appTextInverse, fontSize = 15.sp, fontWeight = FontWeight.Bold)
                Text("Clearing (${earn.clearing.hours}h)", color = PantopusColors.appTextInverse.copy(alpha = 0.8f), fontSize = 12.sp)
            }
        }
    }
}

private fun minimumText(earn: EarnSummaryDto): String? = earn.wallet.cashOutMinCents.takeIf { it > 0 }?.let { MoneyText.money(it) }

/**
 * The Wallet's "Mail rewards" section (design A10.11, over the real Wallet): what is clearing and for how long, this
 * month and lifetime, each reward still in review, and the year's total against the tax-form line. Cash-out is the
 * Wallet's own Withdraw. Drawn only when the summary answers.
 */
@Composable
fun MailRewardsWalletSection(
    modifier: Modifier = Modifier,
    viewModel: MailRewardsViewModel = hiltViewModel(),
) {
    val earn by viewModel.earn.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { viewModel.load() }
    val shown = earn ?: return
    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.xl))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.xl))
                .padding(Spacing.s4)
                .testTag("mailRewards.wallet"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            PantopusIconImage(PantopusIcon.MailCheck, contentDescription = null, size = 18.dp, tint = PantopusColors.success)
            Text(
                "Mail rewards",
                color = PantopusColors.appText,
                fontSize = 15.sp,
                fontWeight = FontWeight.Bold,
                modifier = Modifier.weight(1f).semantics { heading() },
            )
            if (shown.rewardCents > 0) {
                Text(
                    "${LocalOfferViewModel.centsText(shown.rewardCents)} a verified read",
                    color = PantopusColors.appTextSecondary,
                    fontSize = 12.sp,
                )
            }
        }
        Text(
            "Local businesses pay your home when you read their mail. Cleared rewards are in your balance above and cash out to your bank.",
            color = PantopusColors.appTextSecondary,
            fontSize = 13.sp,
        )
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(modifier = Modifier.weight(1f)) {
                Text("Earn from verified local mailers", color = PantopusColors.appText, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                Text(
                    if (shown.optedIn) {
                        "On. Turn it off any time; offers and coupons still come."
                    } else {
                        "Off. Offers and coupons still come, with no reward."
                    },
                    color = PantopusColors.appTextSecondary,
                    fontSize = 12.sp,
                )
            }
            Switch(
                checked = shown.optedIn,
                onCheckedChange = viewModel::setOptedIn,
                colors =
                    SwitchDefaults.colors(
                        checkedThumbColor = PantopusColors.appTextInverse,
                        checkedTrackColor = PantopusColors.success,
                    ),
                modifier = Modifier.switchName("Earn from verified local mailers").testTag("mailRewards.optIn"),
            )
        }
        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), modifier = Modifier.fillMaxWidth()) {
            RewardStat("Clearing (${shown.clearing.hours}h review)", shown.clearing.totalText, Modifier.weight(1f))
            RewardStat("This month", shown.thisMonthText, Modifier.weight(1f))
            RewardStat("Lifetime", shown.lifetimeText, Modifier.weight(1f))
        }
        shown.clearing.items.take(MAX_ROWS).forEach { item ->
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(item.businessName, color = PantopusColors.appText, fontSize = 14.sp, fontWeight = FontWeight.Medium)
                    Text(
                        MoneyText.dayLabel(item.clearsAt)?.let { "Clears $it" } ?: "Clearing",
                        color = PantopusColors.appTextSecondary,
                        fontSize = 12.sp,
                    )
                }
                Text(item.amountText, color = PantopusColors.appText, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
            }
        }
        if (shown.wallet.cashOutMinCents > 0 && !shown.wallet.canCashOut) {
            Text(
                "Cash out to your bank from ${MoneyText.money(shown.wallet.cashOutMinCents)}.",
                color = PantopusColors.appTextSecondary,
                fontSize = 12.sp,
                modifier = Modifier.testTag("mailRewards.minimum"),
            )
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(PantopusColors.appBorderSubtle))
        // The year so far against the amount at which a tax form is filed.
        val tax = shown.tax
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1), modifier = Modifier.testTag("mailRewards.tax")) {
            Row {
                Text("${tax.year} so far", color = PantopusColors.appTextSecondary, fontSize = 12.sp, modifier = Modifier.weight(1f))
                Text(
                    "${tax.ytdText} of ${MoneyText.money(tax.thresholdCents)}",
                    color = PantopusColors.appText,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.SemiBold,
                    textAlign = TextAlign.End,
                )
            }
            val share = if (tax.thresholdCents > 0) (tax.ytdCents.toFloat() / tax.thresholdCents).coerceIn(0f, 1f) else 0f
            Box(Modifier.fillMaxWidth().height(6.dp).clip(RoundedCornerShape(Radii.pill)).background(PantopusColors.appSurfaceSunken)) {
                Box(
                    Modifier
                        .fillMaxWidth(share)
                        .height(6.dp)
                        .clip(RoundedCornerShape(Radii.pill))
                        .background(if (tax.thresholdReached) PantopusColors.warning else PantopusColors.success),
                )
            }
            Text(
                when {
                    tax.taxInfoRequired -> "Add your tax ID to your payout account to cash out your mail rewards."
                    tax.thresholdReached -> "You've passed ${MoneyText.money(tax.thresholdCents)} this year. It can count for your taxes."
                    else -> "Past ${MoneyText.money(tax.thresholdCents)} in a year, cashing out needs your tax ID."
                },
                color = if (tax.taxInfoRequired) PantopusColors.warningStrong else PantopusColors.appTextMuted,
                fontSize = 12.sp,
            )
        }
    }
}

@Composable
private fun RewardStat(
    label: String,
    value: String,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier.clip(RoundedCornerShape(Radii.lg)).background(PantopusColors.appSurfaceSunken).padding(Spacing.s3),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Text(value, color = PantopusColors.appText, fontSize = 16.sp, fontWeight = FontWeight.ExtraBold)
        Text(label, color = PantopusColors.appTextSecondary, fontSize = 11.sp, lineHeight = 14.sp)
    }
}

private const val MAX_ROWS = 5
