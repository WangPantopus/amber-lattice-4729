@file:Suppress("PackageNaming", "MagicNumber", "LongMethod")

package app.pantopus.android.ui.screens.businesses.loyalty

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.rewards.LoyaltyKind
import app.pantopus.android.data.api.models.rewards.LoyaltyReward
import app.pantopus.android.data.api.models.rewards.LoyaltyStatsDto
import app.pantopus.android.ui.components.EmptyState
import app.pantopus.android.ui.components.PantopusFieldState
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.components.ToastHost
import app.pantopus.android.ui.screens.businesses.money.MoneySegmented
import app.pantopus.android.ui.screens.businesses.money.MoneySwitchRow
import app.pantopus.android.ui.screens.orders.CommerceAmountRow
import app.pantopus.android.ui.screens.orders.CommerceBanner
import app.pantopus.android.ui.screens.orders.CommerceButton
import app.pantopus.android.ui.screens.orders.CommerceCard
import app.pantopus.android.ui.screens.orders.CommerceLabel
import app.pantopus.android.ui.screens.orders.CommerceTone
import app.pantopus.android.ui.screens.orders.commercePalette
import app.pantopus.android.ui.screens.shared.content_detail.ContentDetailTopBar
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/** The business's punch card: what fills it, what it gives, and how many people have one. */
@Composable
fun BusinessLoyaltyScreen(
    onBack: () -> Unit,
    /** `catalog.manage`; others see it without changing it. */
    canEdit: Boolean,
    viewModel: BusinessLoyaltyViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val toast = remember { ToastController() }
    LaunchedEffect(Unit) { viewModel.notices.collect { toast.success(it) } }
    LifecycleResumeEffect(Unit) {
        viewModel.readAgain()
        onPauseOrDispose { }
    }
    Box(modifier = Modifier.fillMaxSize().background(commercePalette.background).testTag("punchCardSetup")) {
        Column(modifier = Modifier.fillMaxSize()) {
            ContentDetailTopBar(title = "Punch card", onBack = onBack)
            val failed = ui.failed
            when {
                ui.loading ->
                    Column(modifier = Modifier.padding(Spacing.s4), verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
                        repeat(3) { Shimmer(width = 328.dp, height = 132.dp, cornerRadius = Radii.xl, modifier = Modifier.fillMaxWidth()) }
                    }
                failed != null ->
                    EmptyState(
                        icon = PantopusIcon.AlertCircle,
                        headline = "Couldn't open your punch card",
                        subcopy = failed,
                        ctaTitle = "Try again",
                        onCta = viewModel::load,
                        tint = PantopusColors.businessBg,
                        accent = PantopusColors.business,
                        modifier = Modifier.testTag("punchCardSetup.failed"),
                    )
                else -> Setup(ui, canEdit, viewModel)
            }
        }
        ToastHost(controller = toast)
    }
}

@Composable
private fun Setup(
    ui: BusinessLoyaltyUi,
    canEdit: Boolean,
    viewModel: BusinessLoyaltyViewModel,
) {
    val form = ui.form
    val enabled = canEdit && !ui.saving
    Column(
        modifier =
            Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .imePadding()
                .padding(Spacing.s4)
                .padding(bottom = 72.dp),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        if (!canEdit) CommerceBanner("Only the owner or an admin can change these.", CommerceTone.Plain)
        if (ui.saved != null) Numbers(ui.stats)
        CommerceCard {
            MoneySwitchRow(
                title = "Show the punch card on my page",
                subtitle = "Card orders, and what people pay you at the counter in Pantopus, count on it",
                checked = form.on,
                onCheckedChange = { on -> viewModel.edit { it.copy(on = on) } },
                testTag = "punchCardSetup.on",
                enabled = enabled,
            )
            PantopusTextField(
                label = "Name",
                value = form.title,
                onValueChange = { typed -> viewModel.edit { it.copy(title = typed.take(PunchCardForm.MAX_TITLE)) } },
                placeholder = "Coffee card",
                enabled = enabled,
                state = if (form.titleWrong) PantopusFieldState.Error("Give your card a name.") else PantopusFieldState.Default,
                fieldTestTag = "punchCardSetup.title",
            )
        }
        CommerceCard { Fills(form, enabled, viewModel) }
        CommerceCard { Gives(form, enabled, viewModel) }
        ui.error?.let { CommerceBanner(it, CommerceTone.Bad, modifier = Modifier.testTag("punchCardSetup.error")) }
        if (canEdit) {
            CommerceButton(
                title = if (ui.saved == null) "Save your punch card" else "Save",
                onClick = viewModel::save,
                loading = ui.saving,
                enabled = form.request != null && ui.changed,
                modifier = Modifier.fillMaxWidth().testTag("punchCardSetup.save"),
            )
        }
    }
}

@Composable
private fun Numbers(stats: LoyaltyStatsDto) {
    CommerceCard(modifier = Modifier.testTag("punchCardSetup.stats")) {
        Column {
            CommerceAmountRow("People with your card", stats.enrolledCount.toString())
            CommerceAmountRow("Rewards earned", stats.rewardsIssued.toString())
            CommerceAmountRow("Rewards used", stats.rewardsRedeemed.toString())
        }
    }
}

/** What fills the card: a number of orders, or an amount spent. */
@Composable
private fun ColumnScope.Fills(
    form: PunchCardForm,
    enabled: Boolean,
    viewModel: BusinessLoyaltyViewModel,
) {
    CommerceLabel("What fills it")
    MoneySegmented(
        options = listOf("Number of orders", "Amount spent"),
        selectedIndex = if (form.byOrders) 0 else 1,
        onSelect = { index ->
            if (enabled) viewModel.edit { it.copy(kind = if (index == 0) LoyaltyKind.STAMPS else LoyaltyKind.SPEND) }
        },
        testTagPrefix = "punchCardSetup.kind",
    )
    if (form.byOrders) {
        SetupField(ORDERS, form.stampsText, form.target == null, enabled) { typed -> viewModel.edit { it.copy(stampsText = typed) } }
    } else {
        SetupField(SPEND, form.spendText, form.target == null, enabled) { typed -> viewModel.edit { it.copy(spendText = typed) } }
    }
    SetupField(LEAST, form.leastText, form.least == null, enabled) { typed -> viewModel.edit { it.copy(leastText = typed) } }
}

/** What a full card gives: an amount or a share off one order. */
@Composable
private fun ColumnScope.Gives(
    form: PunchCardForm,
    enabled: Boolean,
    viewModel: BusinessLoyaltyViewModel,
) {
    CommerceLabel("What it gives")
    MoneySegmented(
        options = listOf("Dollars off", "Percent off"),
        selectedIndex = if (form.byPercent) 1 else 0,
        onSelect = { index ->
            if (enabled) viewModel.edit { it.copy(rewardKind = if (index == 1) LoyaltyReward.PERCENT else LoyaltyReward.FIXED) }
        },
        testTagPrefix = "punchCardSetup.reward",
    )
    if (form.byPercent) {
        SetupField(PERCENT, form.percentText, form.reward == null, enabled) { typed -> viewModel.edit { it.copy(percentText = typed) } }
        SetupField(MOST, form.mostText, form.mostWrong, enabled) { typed -> viewModel.edit { it.copy(mostText = typed) } }
    } else {
        SetupField(OFF, form.offText, form.reward == null, enabled) { typed -> viewModel.edit { it.copy(offText = typed) } }
    }
    SetupField(DAYS, form.daysText, form.daysWrong, enabled) { typed -> viewModel.edit { it.copy(daysText = typed) } }
    Text(
        "People use it on a card order in Pantopus. It can't be combined with a mail coupon.",
        color = commercePalette.textSecondary,
        fontSize = 12.5.sp,
        lineHeight = 17.sp,
    )
}

/** One number of the card: what it is, and what to say when it can't be saved. */
private class NumberField(
    val tag: String,
    val label: String,
    val placeholder: String,
    val problem: String,
)

private val ORDERS = NumberField("stamps", "Orders to a reward (2 to 30)", "9", "Enter 2 to 30.")
private val SPEND = NumberField("spend", "Spend to a reward ($)", "100", "Enter $10 to $10,000.")
private val LEAST = NumberField("least", "Smallest order that counts ($)", "5", "Enter $1 to $500.")
private val PERCENT = NumberField("percent", "Percent off one order", "20", "Enter 5 to 100.")
private val MOST = NumberField("most", "Most it takes off ($)", "No limit", "Enter $1 to $500, or leave it empty.")
private val OFF = NumberField("off", "Dollars off one order", "5", "Enter $1 to $500.")
private val DAYS = NumberField("days", "Days to use a reward", "No end", "Enter 7 to 365, or leave it empty.")

@Composable
private fun SetupField(
    field: NumberField,
    value: String,
    wrong: Boolean,
    enabled: Boolean,
    onChange: (String) -> Unit,
) = PantopusTextField(
    label = field.label,
    value = value,
    onValueChange = { onChange(it.take(MAX_NUMBER)) },
    placeholder = field.placeholder,
    keyboardType = KeyboardType.Decimal,
    enabled = enabled,
    state = if (wrong) PantopusFieldState.Error(field.problem) else PantopusFieldState.Default,
    fieldTestTag = "punchCardSetup.${field.tag}",
)

private const val MAX_NUMBER = 10
