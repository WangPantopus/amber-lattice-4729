@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.rewards

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.rewards.GiftCardDto
import app.pantopus.android.data.api.models.rewards.GiftCardReminderDto
import app.pantopus.android.data.api.models.rewards.LoyaltyCardDto
import app.pantopus.android.data.api.models.rewards.LoyaltyViewerCardDto
import app.pantopus.android.data.api.models.rewards.RewardBusinessDto
import app.pantopus.android.ui.components.EmptyState
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.components.ToastHost
import app.pantopus.android.ui.screens.businesses.money.MoneyText
import app.pantopus.android.ui.screens.businesses.orders.OrdersSheetFrame
import app.pantopus.android.ui.screens.orders.CommerceBanner
import app.pantopus.android.ui.screens.orders.CommerceButton
import app.pantopus.android.ui.screens.orders.CommerceButtonStyle
import app.pantopus.android.ui.screens.orders.CommerceCard
import app.pantopus.android.ui.screens.orders.CommerceLabel
import app.pantopus.android.ui.screens.orders.CommerceThumb
import app.pantopus.android.ui.screens.orders.CommerceTone
import app.pantopus.android.ui.screens.orders.commercePalette
import app.pantopus.android.ui.screens.shared.content_detail.ContentDetailTopBar
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/** The side menu's "Rewards": the person's punch cards and, while they are on, the gift cards they hold. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun RewardsScreen(
    onBack: () -> Unit,
    /** Opens the business's page on its menu, where a card is used. */
    onOpenBusiness: (businessId: String) -> Unit,
    /** Inside "Orders, bookings & rewards" (nav simplification): no top bar of its own; the hub draws it. */
    embedded: Boolean = false,
    /** Under a person's first, empty Rewards (the hub's two ways to begin). */
    emptyActions: (@Composable () -> Unit)? = null,
    viewModel: RewardsViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val toast = remember { ToastController() }
    LifecycleResumeEffect(Unit) {
        viewModel.refresh()
        onPauseOrDispose { }
    }
    LaunchedEffect(Unit) { viewModel.notices.collect { toast.success(it) } }
    LaunchedEffect(Unit) { viewModel.problems.collect { toast.error(it) } }
    Box(modifier = Modifier.fillMaxSize().background(commercePalette.background).testTag("rewards")) {
        Column(modifier = Modifier.fillMaxSize()) {
            if (!embedded) ContentDetailTopBar(title = "Rewards", onBack = onBack)
            when {
                ui.loading ->
                    Column(modifier = Modifier.padding(Spacing.s4), verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
                        repeat(3) { Shimmer(width = 328.dp, height = 132.dp, cornerRadius = Radii.xl, modifier = Modifier.fillMaxWidth()) }
                    }
                ui.failed ->
                    EmptyState(
                        icon = PantopusIcon.AlertCircle,
                        headline = "Couldn't load your rewards",
                        subcopy = "Check your connection and try again.",
                        ctaTitle = "Try again",
                        onCta = { viewModel.refresh() },
                        tint = PantopusColors.businessBg,
                        accent = PantopusColors.business,
                        modifier = Modifier.testTag("rewards.failed"),
                    )
                else ->
                    PullToRefreshBox(
                        isRefreshing = ui.refreshing,
                        onRefresh = { viewModel.refresh(pulled = true) },
                        modifier = Modifier.fillMaxSize(),
                    ) { RewardsList(ui, onOpenBusiness, viewModel, emptyActions) }
            }
        }
        ToastHost(controller = toast)
    }
    if (ui.adding) AddGiftCardSheet(ui, viewModel)
}

@Composable
private fun RewardsList(
    ui: RewardsUi,
    onOpenBusiness: (String) -> Unit,
    viewModel: RewardsViewModel,
    emptyActions: (@Composable () -> Unit)?,
) {
    val palette = commercePalette
    LazyColumn(
        modifier = Modifier.fillMaxSize().testTag("rewards.list"),
        contentPadding = PaddingValues(start = Spacing.s4, end = Spacing.s4, top = Spacing.s3, bottom = 96.dp),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        item(key = "punch") { CommerceLabel("Punch cards") }
        if (ui.cards.isEmpty()) {
            item(key = "punch.empty") {
                Text(
                    "Order from a local business that has a punch card, and your progress shows up here.",
                    color = palette.textSecondary,
                    fontSize = 14.sp,
                    lineHeight = 20.sp,
                    modifier = Modifier.testTag("rewards.punch.empty"),
                )
            }
        }
        items(ui.cards, key = { it.id }) { card -> PunchCardRow(card) { card.business?.id?.let(onOpenBusiness) } }
        if (ui.giftCardsUnread) {
            // Gift cards may be off for this person, so a failed read doesn't name them.
            item(key = "gifts.unread") {
                CommerceBanner(
                    text = "Some of your rewards didn't load. Check your connection and try again.",
                    tone = CommerceTone.Wait,
                    modifier = Modifier.testTag("rewards.gifts.unread"),
                    action = { CommerceButton("Try again", { viewModel.refresh() }, minHeight = 44.dp) },
                )
            }
        }
        ui.giftCards?.let { gifts ->
            item(key = "gifts") { CommerceLabel("Gift cards", modifier = Modifier.padding(top = Spacing.s2)) }
            if (gifts.isEmpty()) {
                item(key = "gifts.empty") {
                    Text(
                        "A gift card you were given, or bought for yourself, is added with the code from its email.",
                        color = palette.textSecondary,
                        fontSize = 14.sp,
                        lineHeight = 20.sp,
                    )
                }
            }
            ui.giftCardsAbout?.takeIf { gifts.isNotEmpty() }?.let { about ->
                item(key = "gifts.about") {
                    Text(
                        about,
                        color = palette.textSecondary,
                        fontSize = 13.sp,
                        lineHeight = 18.sp,
                        modifier = Modifier.testTag("rewards.gifts.about"),
                    )
                }
            }
            items(gifts, key = { "gift.${it.id}" }) { card -> GiftCardRow(card) { card.business?.id?.let(onOpenBusiness) } }
            ui.reminder?.takeIf { gifts.isNotEmpty() || it.on }?.let { reminder ->
                item(key = "gifts.reminder") { ReminderSwitch(reminder, ui.reminderAsked, viewModel::setReminder) }
            }
            item(key = "gifts.add") {
                CommerceButton(
                    title = "Add a gift card",
                    icon = PantopusIcon.Gift,
                    onClick = { viewModel.startAdding(true) },
                    style = CommerceButtonStyle.Outline,
                    modifier = Modifier.fillMaxWidth().testTag("rewards.addGiftCard"),
                )
            }
        }
        val nothing = ui.cards.isEmpty() && ui.giftCards.isNullOrEmpty() && !ui.giftCardsUnread
        if (emptyActions != null && nothing) {
            item(key = "empty.actions") { emptyActions() }
        }
    }
}

@Composable
private fun CardFrame(
    tag: String,
    onOpen: () -> Unit,
    content: @Composable () -> Unit,
) = CommerceCard(
    modifier = Modifier.clip(RoundedCornerShape(Radii.xl)).clickable(role = Role.Button, onClick = onOpen).testTag(tag),
) { content() }

@Composable
private fun BusinessLine(
    business: RewardBusinessDto?,
    trailing: @Composable () -> Unit = {},
) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s3)) {
        CommerceThumb(imageUrl = business?.logoUrl, icon = PantopusIcon.Store, size = 40.dp)
        Text(
            business?.name ?: "A local business",
            color = commercePalette.text,
            fontSize = 15.sp,
            fontWeight = FontWeight.Bold,
            modifier = Modifier.weight(1f),
        )
        trailing()
    }
}

@Composable
private fun PunchCardRow(
    card: LoyaltyCardDto,
    onOpen: () -> Unit,
) {
    CardFrame("rewards.punch.${card.id}", onOpen) {
        BusinessLine(card.business)
        card.program?.let { program ->
            PunchCardBody(program, LoyaltyViewerCardDto(card.progressValue, card.rewardsAvailable, card.progressText))
        }
    }
}

@Composable
private fun GiftCardRow(
    card: GiftCardDto,
    onOpen: () -> Unit,
) {
    val palette = commercePalette
    CardFrame("rewards.gift.${card.id}", onOpen) {
        BusinessLine(card.business) {
            Text(
                card.balanceText ?: MoneyText.money(card.balanceCents),
                color = if (card.balanceCents > 0) palette.text else palette.textSecondary,
                fontSize = 18.sp,
                fontWeight = FontWeight.Black,
                modifier = Modifier.testTag("rewards.gift.balance"),
            )
        }
        val line =
            listOfNotNull(
                card.codeMasked ?: card.last4?.let { "Ending $it" },
                card.fromName?.let { "From $it" },
                "Used up".takeIf { card.balanceCents <= 0 && card.heldNote == null },
            ).joinToString(" · ")
        if (line.isNotEmpty()) Text(line, color = palette.textSecondary, fontSize = 13.sp)
        card.personalNote?.takeIf { it.isNotBlank() }?.let {
            Text("“$it”", color = palette.textStrong, fontSize = 13.5.sp, lineHeight = 19.sp)
        }
        card.heldNote?.let { Text(it, color = palette.text, fontSize = 13.5.sp, lineHeight = 19.sp) }
    }
}

/** "Tell me when a gift card gets low", for all of them. The whole row is the switch. */
@Composable
private fun ReminderSwitch(
    reminder: GiftCardReminderDto,
    asked: Boolean?,
    onChange: (Boolean) -> Unit,
) {
    val palette = commercePalette
    val on = asked ?: reminder.on
    CommerceCard {
        Row(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .toggleable(value = on, enabled = asked == null, role = Role.Switch, onValueChange = onChange)
                    .testTag("rewards.gifts.reminder"),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
                Text(reminder.title, color = palette.text, fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold)
                Text(reminder.text, color = palette.textSecondary, fontSize = 13.sp, lineHeight = 18.sp)
            }
            Switch(checked = on, onCheckedChange = null, enabled = asked == null)
        }
    }
}

@Composable
private fun AddGiftCardSheet(
    ui: RewardsUi,
    viewModel: RewardsViewModel,
) {
    // Not saved with the screen: a gift card's code is as good as money.
    var code by remember { mutableStateOf("") }
    OrdersSheetFrame(
        title = "Add a gift card",
        text = "Type the code from its email. It stays with your account, and no one else can use it after that.",
        onDismiss = { if (!ui.claiming) viewModel.startAdding(false) },
        tag = "rewards.addSheet",
        error = ui.claimError,
    ) {
        PantopusTextField(
            label = "Gift card code",
            value = code,
            onValueChange = {
                code = it.take(MAX_CODE)
                viewModel.clearClaimError()
            },
            placeholder = "PNT-XXXX-XXXX-XXXX",
            enabled = !ui.claiming,
            fieldTestTag = "rewards.code",
        )
        CommerceButton(
            title = "Add it",
            onClick = { viewModel.claim(code) },
            enabled = code.isNotBlank(),
            loading = ui.claiming,
            modifier = Modifier.fillMaxWidth().testTag("rewards.claim"),
        )
    }
}

private const val MAX_CODE = 40
