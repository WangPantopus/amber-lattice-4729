@file:Suppress("PackageNaming", "MagicNumber", "LongMethod", "TooManyFunctions", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.business_profile.storefront

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.SheetValue
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.orders.OrderPaymentMode
import app.pantopus.android.data.api.models.orders.OrderPreviewDto
import app.pantopus.android.data.api.models.orders.SavedCouponDto
import app.pantopus.android.data.api.models.rewards.OrderGiftCardDto
import app.pantopus.android.data.orders.BagLine
import app.pantopus.android.data.orders.SoldOutLine
import app.pantopus.android.data.orders.StorefrontBag
import app.pantopus.android.data.orders.capWords
import app.pantopus.android.ui.components.PantopusFieldState
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.screens.businesses.money.MoneySegmented
import app.pantopus.android.ui.screens.businesses.money.MoneyText
import app.pantopus.android.ui.screens.orders.CommerceAmountRow
import app.pantopus.android.ui.screens.orders.CommerceBanner
import app.pantopus.android.ui.screens.orders.CommerceButton
import app.pantopus.android.ui.screens.orders.CommerceButtonStyle
import app.pantopus.android.ui.screens.orders.CommerceCard
import app.pantopus.android.ui.screens.orders.CommerceChip
import app.pantopus.android.ui.screens.orders.CommerceLabel
import app.pantopus.android.ui.screens.orders.CommercePill
import app.pantopus.android.ui.screens.orders.CommerceStepper
import app.pantopus.android.ui.screens.orders.CommerceTone
import app.pantopus.android.ui.screens.orders.commercePalette
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/** The bag and its checkout in one sheet: what, where, a coupon, how it is paid, the server's total, and one button. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun StorefrontCheckoutSheet(
    ui: StorefrontCheckoutUi,
    viewModel: StorefrontCheckoutViewModel,
    onDismiss: () -> Unit,
    /** Opens where the person verifies their home, for pay at pickup. */
    onVerify: () -> Unit,
    /** Opens the two-step phone check over the bag. */
    onVerifyPhone: () -> Unit = {},
    /** Opens a line's item over the bag, for its options to be chosen again. */
    onChooseAgain: (BagLine) -> Unit = {},
    /** What a link asked for that couldn't go in. */
    missing: String? = null,
) {
    val palette = commercePalette
    // While the order is on its way the sheet stays: swiped out of sight, it would still be over the page.
    val placing by rememberUpdatedState(ui.placing)
    val stays = remember { { value: SheetValue -> value != SheetValue.Hidden || !placing } }
    ModalBottomSheet(
        modifier = Modifier.sheetKeyboardRules(),
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true, confirmValueChange = stays),
        containerColor = palette.background,
    ) {
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .imePadding()
                    .navigationBarsPadding()
                    .padding(start = Spacing.s4, end = Spacing.s4, bottom = Spacing.s6)
                    .testTag("checkout.sheet"),
            verticalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            Text(
                "Your bag · Pickup",
                color = palette.text,
                fontSize = 20.sp,
                fontWeight = FontWeight.Bold,
                modifier = Modifier.semantics { heading() },
            )
            missing?.let { CommerceBanner(it, CommerceTone.Wait, modifier = Modifier.testTag("checkout.missing")) }
            PickupCard(ui, onPlace = viewModel::pickUpAt)
            if (ui.unheard) {
                Unheard(viewModel)
                return@Column
            }
            if (ui.bag.isEmpty) {
                EmptyBag(ui, onDismiss)
                return@Column
            }
            PickupTimeCard(ui.pickup, enabled = !ui.placing, viewModel = viewModel)
            BagLines(ui, viewModel, onChooseAgain)
            // A coupon comes off a card order only, so a store that takes no cards has no box for one.
            if (ui.modes?.prepaid != false || ui.bag.offerDeliveryId != null || ui.bag.couponCode != null) CouponCard(ui, viewModel)
            RewardRow(ui, viewModel)
            PaymentChoice(ui, viewModel, onVerify, onVerifyPhone)
            if (ui.isPrepaid && ui.takesCards) TipRow(ui, viewModel)
            PantopusTextField(
                label = "Note for ${ui.businessName} (optional)",
                value = ui.bag.note,
                onValueChange = viewModel::setNote,
                placeholder = "e.g. I will be there in 15 min",
                enabled = !ui.placing,
                fieldTestTag = "checkout.note",
            )
            GiftCardRow(ui, viewModel)
            Totals(ui)
            // "Your ginger bowl is $13.90 now": the price moved since Pantopus suggested it.
            ui.preview?.changed?.takeIf { ui.bag.seenCents != null }?.let {
                CommerceBanner(it.line.orEmpty(), CommerceTone.Wait, title = it.title, modifier = Modifier.testTag("checkout.priceMoved"))
            }
            // "Saturday harvest box is $42.00 now": since it was ordered before.
            ui.bag.priceMove?.let {
                CommerceBanner(it.line.orEmpty(), CommerceTone.Wait, title = it.title, modifier = Modifier.testTag("checkout.priceMove"))
            }
            ui.warning?.let { CommerceBanner(it, CommerceTone.Wait, modifier = Modifier.testTag("checkout.warning")) }
            ui.noticeToShow?.let { CommerceBanner(it, CommerceTone.Wait, modifier = Modifier.testTag("checkout.notice")) }
            ui.failed?.let {
                CommerceBanner(it, CommerceTone.Bad, modifier = Modifier.testTag("checkout.failed"))
                if (ui.chooseAgain == null) {
                    CommerceButton(
                        "Try again",
                        viewModel::priceAgain,
                        style = CommerceButtonStyle.Outline,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            }
            PlaceButton(ui, viewModel)
        }
    }
}

@Composable
private fun PickupCard(
    ui: StorefrontCheckoutUi,
    onPlace: (StorefrontPlace) -> Unit,
) {
    val palette = commercePalette
    val preview = ui.preview
    CommerceCard {
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(ui.businessName, color = palette.text, fontSize = 15.sp, fontWeight = FontWeight.Bold)
            val place = ui.place
            val several = ui.places.places.size > 1
            if (several && place != null) {
                Text(
                    place.name,
                    color = palette.text,
                    fontSize = 14.sp,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.testTag("checkout.place.name"),
                )
            }
            (place?.address ?: ui.places.address)?.let { Text(it, color = palette.textSecondary, fontSize = 13.sp) }
            preview?.estimatedPrepMinutes?.takeIf { preview.storeOpenNow != false && !ui.pickup.later }?.let {
                Text("Open now · ready in about $it min", color = palette.up, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
            }
            preview?.pickupInstructions?.takeIf { it.isNotBlank() }?.let {
                Text(
                    it,
                    color = palette.textStrong,
                    fontSize = 13.sp,
                    lineHeight = 18.sp,
                    modifier = Modifier.testTag("checkout.instructions"),
                )
            }
            if (several && ui.bag.lines.isNotEmpty()) ChangePlace(ui, onPlace)
        }
    }
}

/** "Change where": the business's other locations, the one it is picked up at marked. */
@Composable
private fun ChangePlace(
    ui: StorefrontCheckoutUi,
    onPlace: (StorefrontPlace) -> Unit,
) {
    val palette = commercePalette
    var open by remember { mutableStateOf(false) }
    Box {
        TextButton(
            onClick = { open = true },
            enabled = !ui.placing,
            contentPadding = PaddingValues(0.dp),
            modifier = Modifier.testTag("checkout.place.change"),
        ) {
            Text("Change where", color = palette.accent, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold)
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            ui.places.places.forEach { place ->
                val chosen = place.id == ui.place?.id
                DropdownMenuItem(
                    text = {
                        Column {
                            Text(place.name, color = palette.text, fontWeight = if (chosen) FontWeight.Bold else FontWeight.Normal)
                            place.address?.let { Text(it, color = palette.textSecondary, fontSize = 12.sp) }
                        }
                    },
                    onClick = {
                        open = false
                        onPlace(place)
                    },
                    modifier = Modifier.semantics { selected = chosen }.testTag("checkout.place.${place.id}"),
                )
            }
        }
    }
}

@Composable
private fun EmptyBag(
    ui: StorefrontCheckoutUi,
    onDismiss: () -> Unit,
) {
    val palette = commercePalette
    Column(
        modifier = Modifier.fillMaxWidth().padding(vertical = Spacing.s5).testTag("checkout.empty"),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Text("Your bag is empty", color = palette.text, fontSize = 17.sp, fontWeight = FontWeight.Bold)
        Text(
            if (ui.bag.offerDeliveryId != null) {
                "Your coupon is ready. Add something and it comes off."
            } else {
                "Add anything you like from the menu."
            },
            color = palette.textSecondary,
            fontSize = 14.sp,
            textAlign = TextAlign.Center,
        )
        CommerceButton("Back to the menu", onDismiss, modifier = Modifier.fillMaxWidth())
    }
}

@Composable
private fun BagLines(
    ui: StorefrontCheckoutUi,
    viewModel: StorefrontCheckoutViewModel,
    onChooseAgain: (BagLine) -> Unit,
) {
    CommerceCard {
        ui.bag.lines.forEachIndexed { index, line ->
            if (index > 0) HorizontalDivider(color = commercePalette.borderSubtle)
            val here = ui.places.isSold(line.itemId, ui.place)
            val elsewhere = onlyAtWords(ui.places.soldAt[line.itemId], ui.places.places) ?: "Another location has it"
            val changed = ui.chooseAgain?.takeIf { here && it.isFor(line) }
            BagLineRow(
                line = line,
                gone = ui.soldOut.firstOrNull { it.itemId == line.itemId },
                notHere = "Not sold here. $elsewhere.".takeUnless { here },
                changed = changed?.let { it.soldOut?.let { name -> "$name is sold out" } ?: "Its options changed" },
                batchPickup =
                    ui.preview
                        ?.pickupWindow
                        ?.items
                        ?.firstOrNull { it.itemId == line.itemId }
                        ?.pickupText,
                parted = ui.pickup.apart,
                onChooseAgain = { onChooseAgain(line) },
                enabled = !ui.placing,
            ) {
                viewModel.step(line.key, it)
            }
        }
    }
}

@Composable
private fun BagLineRow(
    line: BagLine,
    gone: SoldOutLine?,
    /** Why it can't be picked up where the bag is; null when it can. */
    notHere: String?,
    /** Its options aren't what they were: which is gone, or that they changed. */
    changed: String?,
    /** "Sat, Jan 2, 9:00 AM – 12:00 PM": the window it is picked up in, for a batch. */
    batchPickup: String?,
    /** The things in the bag share no time: a batch can be taken out. */
    parted: Boolean,
    onChooseAgain: () -> Unit,
    enabled: Boolean,
    onStep: (Int) -> Unit,
) {
    val palette = commercePalette
    val tone = CommerceTone.Bad
    val takesOut = parted && batchPickup != null
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .then(
                    if (gone != null || notHere != null || changed != null || takesOut) {
                        Modifier.border(1.dp, palette.down, RoundedCornerShape(Radii.md)).padding(Spacing.s2)
                    } else {
                        Modifier
                    },
                ).testTag("checkout.line.${line.itemId}"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Text(line.name, color = palette.text, fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold)
            listOfNotNull(line.modifiersSummary, line.note).joinToString(" · ").takeIf { it.isNotEmpty() }?.let {
                Text(it, color = palette.textSecondary, fontSize = 12.5.sp)
            }
            batchPickup?.takeIf { gone == null }?.let {
                Text("Pickup $it", color = palette.textSecondary, fontSize = 12.5.sp, modifier = Modifier.testTag("checkout.line.batch"))
            }
            Text(MoneyText.money(line.totalCents), color = palette.textSecondary, fontSize = 13.sp)
            notHere?.let {
                Text(
                    it,
                    color = palette.down,
                    fontSize = 12.5.sp,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.testTag("checkout.line.notHere"),
                )
            }
            if (changed != null) {
                Text(changed, color = palette.down, fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold)
                CommerceButton(
                    title = "Choose again",
                    onClick = onChooseAgain,
                    enabled = enabled,
                    minHeight = 44.dp,
                    modifier =
                        Modifier
                            .padding(top = Spacing.s1)
                            .semantics { contentDescription = "Choose the options for ${line.name} again" }
                            .testTag("checkout.line.chooseAgain"),
                )
            }
            gone?.takeIf { notHere == null }?.let {
                val left = it.available ?: 0
                val over = if (it.closed != null) "Not offered any more" else "Sold out"
                CommercePill(if (left > 0) "Only $left left" else over, tone)
            }
        }
        val soldOut = gone != null && (gone.available ?: 0) <= 0
        if (notHere != null || changed != null || soldOut || takesOut) {
            CommerceButton(
                title = "Take out",
                onClick = { onStep(-line.quantity) },
                style = CommerceButtonStyle.Outline,
                enabled = enabled,
                minHeight = 44.dp,
                modifier = Modifier.semantics { contentDescription = "Take ${line.name} out of your bag" }.testTag("checkout.line.takeOut"),
            )
        } else {
            CommerceStepper(
                quantity = line.quantity,
                name = line.name,
                onStep = { if (enabled) onStep(it) },
                tag = "checkout.line.quantity",
            )
        }
    }
}

@Composable
private fun CouponCard(
    ui: StorefrontCheckoutUi,
    viewModel: StorefrontCheckoutViewModel,
) {
    val palette = commercePalette
    var typing by rememberSaveable { mutableStateOf(false) }
    val bag = ui.bag
    val inBag = bag.offerDeliveryId != null || bag.couponCode != null
    val coupon = ui.preview?.coupon
    val offered = ui.coupons.firstOrNull { it.deliveryId != null && it.deliveryId != bag.offerDeliveryId }
    val shape = RoundedCornerShape(Radii.lg)
    // Coloured only while there is a coupon to speak of; a box for a code is quiet.
    val hasCoupon = inBag || offered != null
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(shape)
                .background(if (hasCoupon) palette.accentBg else palette.surface)
                .border(1.dp, if (hasCoupon) palette.accent.copy(alpha = 0.3f) else palette.border, shape)
                .padding(if (hasCoupon || typing) Spacing.s3 else Spacing.s1)
                .testTag("checkout.coupon"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        when {
            inBag -> {
                val held = ui.coupons.firstOrNull { it.deliveryId == bag.offerDeliveryId }
                CouponLine(
                    title = coupon?.label ?: held?.label ?: "Your coupon",
                    text =
                        when {
                            coupon?.applied == true -> "Takes ${MoneyText.money(coupon.discountCents ?: 0)} off this order"
                            coupon?.error != null -> coupon.error
                            else -> ui.unanswered
                        },
                    action = "Remove",
                    tag = "checkout.coupon.remove",
                    enabled = !ui.placing,
                ) { viewModel.useCoupon(null) }
            }
            offered != null ->
                CouponLine(
                    title = "Coupon ready",
                    text = couponWords(offered),
                    action = "Apply",
                    tag = "checkout.coupon.apply",
                    enabled = !ui.placing,
                ) { viewModel.useCoupon(offered.deliveryId) }
        }
        if (!inBag) {
            CouponCode(typing, enabled = !ui.placing, onType = { typing = true }) {
                viewModel.useCode(it)
                typing = false
            }
        }
    }
}

/** A printed code, typed in: a quiet button until somebody has one. */
@Composable
private fun CouponCode(
    typing: Boolean,
    enabled: Boolean,
    onType: () -> Unit,
    onUse: (String) -> Unit,
) {
    var code by rememberSaveable { mutableStateOf("") }
    if (!typing) {
        return TextButton(onClick = onType, modifier = Modifier.testTag("checkout.coupon.type")) {
            Text("Have a coupon code?", color = commercePalette.accent, fontWeight = FontWeight.SemiBold)
        }
    }
    PantopusTextField(
        label = "Coupon code",
        value = code,
        onValueChange = { code = it.take(MAX_CODE) },
        placeholder = "SPRING20",
        fieldTestTag = "checkout.coupon.code",
        enabled = enabled,
    )
    CommerceButton(
        title = "Use this code",
        onClick = {
            onUse(code)
            code = ""
        },
        enabled = enabled && code.isNotBlank(),
        minHeight = 44.dp,
        modifier = Modifier.fillMaxWidth().testTag("checkout.coupon.useCode"),
    )
}

private fun couponWords(coupon: SavedCouponDto): String =
    listOfNotNull(coupon.label, coupon.minPurchaseText).joinToString(" · ").ifEmpty { "From your mail" }

@Composable
private fun CouponLine(
    title: String,
    text: String,
    action: String,
    tag: String,
    enabled: Boolean,
    onAction: () -> Unit,
) {
    val palette = commercePalette
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        Column(modifier = Modifier.weight(1f)) {
            Text(title, color = palette.accent, fontSize = 14.sp, fontWeight = FontWeight.Bold)
            Text(text, color = palette.textSecondary, fontSize = 13.sp, modifier = Modifier.testTag("checkout.coupon.text"))
        }
        CommerceButton(
            title = action,
            onClick = onAction,
            style = if (action == "Apply") CommerceButtonStyle.Filled else CommerceButtonStyle.Outline,
            enabled = enabled,
            minHeight = 44.dp,
            modifier = Modifier.testTag(tag),
        )
    }
}

@Composable
private fun PaymentChoice(
    ui: StorefrontCheckoutUi,
    viewModel: StorefrontCheckoutViewModel,
    onVerify: () -> Unit,
    onVerifyPhone: () -> Unit,
) {
    val modes = ui.modes ?: return
    val cap = capWords(modes.payAtPickupCapText)
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2), modifier = Modifier.testTag("checkout.payment")) {
        CommerceLabel("How you pay")
        if (ui.takesCards && ui.takesPickupPay) {
            MoneySegmented(
                options = listOf("Card or Google Pay", if (cap != null) "Pay at pickup (up to $cap)" else "Pay at pickup"),
                selectedIndex = if (ui.isPrepaid) 0 else 1,
                onSelect = { viewModel.payWith(if (it == 0) OrderPaymentMode.PREPAID else OrderPaymentMode.PAY_AT_PICKUP) },
                testTagPrefix = "checkout.payment.mode",
            )
        }
        val refusal = ui.pickupRefusal
        when {
            ui.isPrepaid -> {
                if (!ui.takesCards) CommerceBanner("This store isn't taking cards online yet.", CommerceTone.Plain)
            }
            refusal != null ->
                CommerceBanner(
                    text = refusal,
                    tone = CommerceTone.Bad,
                    modifier = Modifier.testTag("checkout.pickupRefused"),
                    action =
                        when {
                            ui.needsVerifying && VERIFY_PHONE in ui.verifyWith -> {
                                { WaysToVerify(ui.verifyWith, onVerifyPhone = onVerifyPhone, onVerifyHome = onVerify) }
                            }
                            ui.needsVerifying -> {
                                {
                                    CommerceButton("Verify my home", onVerify, style = CommerceButtonStyle.Outline, minHeight = 44.dp)
                                }
                            }
                            ui.takesCards -> {
                                {
                                    CommerceButton(
                                        "Pay by card instead",
                                        { viewModel.payWith(OrderPaymentMode.PREPAID) },
                                        style = CommerceButtonStyle.Outline,
                                        minHeight = 44.dp,
                                        modifier = Modifier.testTag("checkout.payByCard"),
                                    )
                                }
                            }
                            else -> null
                        },
                )
            ui.takesPickupPay ->
                CommerceBanner(
                    title = "Pay at pickup",
                    text = "No card needed now. You pay ${ui.preview?.totalText ?: "the total"} at the counter.",
                    tone = CommerceTone.Wait,
                    modifier = Modifier.testTag("checkout.payAtPickup"),
                )
        }
    }
}

/** The ways into paying at pickup, in the server's order; the first is filled. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun WaysToVerify(
    ways: List<String>,
    onVerifyPhone: () -> Unit,
    onVerifyHome: () -> Unit,
) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        ways.forEachIndexed { index, way ->
            val phone = way == VERIFY_PHONE
            CommerceButton(
                title = if (phone) "Verify your phone (30 sec)" else "Verify your home",
                onClick = if (phone) onVerifyPhone else onVerifyHome,
                style = if (index == 0) CommerceButtonStyle.Filled else CommerceButtonStyle.Outline,
                minHeight = 44.dp,
                modifier = Modifier.testTag(if (phone) "checkout.verifyPhone" else "checkout.verifyHome"),
            )
        }
    }
}

private val TIP_SHARES = listOf(10, 15, 20)

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun TipRow(
    ui: StorefrontCheckoutUi,
    viewModel: StorefrontCheckoutViewModel,
) {
    Column(modifier = Modifier.testTag("checkout.tips")) {
        CommerceLabel("Add a tip for the team")
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            CommerceChip(
                "No tip",
                selected = ui.tip == TipChoice.None,
                onClick = { viewModel.tip(TipChoice.None) },
                filled = false,
                modifier = Modifier.testTag("checkout.tip.none"),
            )
            TIP_SHARES.forEach { share ->
                CommerceChip(
                    "$share%",
                    selected = ui.tip == TipChoice.Share(share),
                    onClick = { viewModel.tip(TipChoice.Share(share)) },
                    filled = false,
                    modifier = Modifier.testTag("checkout.tip.$share"),
                )
            }
            CommerceChip(
                "Custom",
                selected = ui.tip is TipChoice.Custom,
                onClick = { if (ui.tip !is TipChoice.Custom) viewModel.tip(TipChoice.Custom("")) },
                filled = false,
                modifier = Modifier.testTag("checkout.tip.custom"),
            )
        }
        (ui.tip as? TipChoice.Custom)?.let { custom ->
            PantopusTextField(
                label = "Tip ($)",
                value = custom.text,
                onValueChange = { viewModel.tip(TipChoice.Custom(it)) },
                placeholder = "3.00",
                keyboardType = KeyboardType.Decimal,
                state = if (ui.tipWrong) PantopusFieldState.Error("Enter a tip in dollars, like 3.50.") else PantopusFieldState.Default,
                fieldTestTag = "checkout.tip.amount",
            )
        }
    }
}

@Composable
private fun Totals(ui: StorefrontCheckoutUi) {
    val preview = ui.preview
    if (preview == null) {
        if (ui.pricing) Shimmer(width = 328.dp, height = 120.dp, cornerRadius = Radii.xl, modifier = Modifier.fillMaxWidth())
        return
    }
    CommerceCard(modifier = Modifier.testTag("checkout.totals")) { TotalsRows(preview) }
}

/** The server's lines; a line that is nothing isn't drawn, but that Pantopus adds no fee always is. */
@Composable
private fun TotalsRows(preview: OrderPreviewDto) {
    Column {
        CommerceAmountRow("Subtotal", preview.subtotalText ?: MoneyText.money(preview.subtotalCents))
        if (preview.discountCents > 0) {
            CommerceAmountRow(
                if (preview.loyalty?.applied == true) "Loyalty reward" else "Coupon" + (preview.coupon?.label?.let { " ($it)" } ?: ""),
                preview.discountText ?: MoneyText.money(-preview.discountCents),
                good = true,
            )
        }
        if (preview.taxCents > 0) CommerceAmountRow("Tax", preview.taxText ?: MoneyText.money(preview.taxCents))
        if (preview.tipCents > 0) CommerceAmountRow("Tip", preview.tipText ?: MoneyText.money(preview.tipCents))
        CommerceAmountRow("Pantopus fee", "$0.00", good = true)
        HorizontalDivider(color = commercePalette.border, modifier = Modifier.padding(vertical = Spacing.s1))
        CommerceAmountRow(
            "Total",
            preview.totalText ?: MoneyText.money(preview.totalCents),
            total = true,
            modifier = Modifier.testTag("checkout.total"),
        )
        preview.giftCard?.takeIf { it.applied }?.let { GiftCardTender(it, preview) }
    }
}

/** What a gift card pays of the total, and what is left for the buyer's card. */
@Composable
private fun GiftCardTender(
    card: OrderGiftCardDto,
    preview: OrderPreviewDto,
) {
    CommerceAmountRow(
        "Gift card" + (card.last4?.let { " ending $it" } ?: ""),
        "-" + MoneyText.money(card.appliedCents ?: 0),
        good = true,
    )
    CommerceAmountRow(
        "To pay by card",
        preview.amountDueText ?: MoneyText.money(preview.amountDueCents ?: preview.totalCents),
        total = true,
        modifier = Modifier.testTag("checkout.due"),
    )
}

@Composable
private fun PlaceButton(
    ui: StorefrontCheckoutUi,
    viewModel: StorefrontCheckoutViewModel,
) {
    val total = ui.dueText
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        // Before the button it is about: until when they can cancel.
        val words = ui.preview?.beforeYouPay?.bag
        ui.preview?.cancelLine?.takeIf { words == null && ui.bag.wayIn == StorefrontBag.SUGGESTED }?.let {
            Text(
                it,
                color = commercePalette.text,
                fontSize = 14.sp,
                lineHeight = 20.sp,
                fontWeight = FontWeight.SemiBold,
                textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth().testTag("checkout.cancelLine"),
            )
        }
        if (ui.couponOut) CouponOut(ui, total, viewModel::agreeToTotal)
        CommerceButton(
            title =
                when {
                    ui.couponOut -> "Review the new total to go on"
                    ui.notHere.isNotEmpty() -> "Fix what's marked above to go on"
                    ui.pickup.apart -> "Take one out to go on"
                    ui.pickup.dropped -> "Look at your pickup time to go on"
                    ui.pickup.owesTime -> "Choose a pickup time"
                    total == null -> "Place order"
                    ui.nothingDue -> "Place order · $total due"
                    // With a card to pay by, the order is placed on the next sheet.
                    ui.isPrepaid -> "Continue to payment · $total"
                    else -> "Place order · Pay $total at pickup"
                },
            onClick = viewModel::place,
            enabled = ui.canPlace || ui.placing,
            loading = ui.placing || (ui.pricing && ui.preview != null && ui.failed == null),
            minHeight = 54.dp,
            modifier = Modifier.fillMaxWidth().testTag("checkout.place"),
        )
        payNote(ui, words)?.let {
            Text(
                it,
                color = commercePalette.textSecondary,
                fontSize = 12.5.sp,
                lineHeight = 17.sp,
                textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth(),
            )
        }
    }
}

/**
 * Beside the button: the server's [words], or what an older server leaves to the app to say. Nothing until a pickup time is chosen: it isn't
 * known until when the shop would answer.
 */
private fun payNote(
    ui: StorefrontCheckoutUi,
    words: String?,
): String? =
    when {
        ui.pickup.owesTime -> null
        words != null -> words
        ui.nothingDue -> "Nothing is charged to a card. ${ui.businessName} confirms your order before making it."
        ui.isPrepaid -> "Your card is authorized now and charged only when ${ui.businessName} accepts. If they can't, the hold is let go."
        else -> "Nothing is paid online. ${ui.businessName} confirms your order before making it."
    }

/** The card went through and the server hasn't said so: nothing is paid twice while it finds out. */
@Composable
private fun Unheard(viewModel: StorefrontCheckoutViewModel) {
    CommerceBanner(
        title = "We're checking your order",
        text =
            "We haven't heard back yet. Please don't order again: if it went through, it opens here and in " +
                "Orders, bookings & rewards.",
        tone = CommerceTone.Wait,
        modifier = Modifier.testTag("checkout.unheard"),
        action = { CommerceButton("Check again", viewModel::checkAgain, minHeight = 44.dp) },
    )
}

private const val MAX_CODE = 40

/** The coupon they counted on doesn't come off: the total without it, and the yes to it. */
@Composable
private fun CouponOut(
    ui: StorefrontCheckoutUi,
    total: String?,
    onAgree: () -> Unit,
) {
    val lost = ui.bag.offerDeliveryId == null && ui.bag.couponCode == null
    CommerceBanner(
        title =
            when {
                lost -> "Your coupon can't be used on this order."
                ui.preview?.coupon?.reason == "not_for_later" -> "Your coupon can't be used for this pickup time."
                else -> "Your coupon doesn't come off this order."
            },
        text = if (lost) "You'd pay $total." else "You'd pay $total. Your coupon stays saved.",
        tone = CommerceTone.Wait,
        modifier = Modifier.testTag("checkout.couponOut"),
    )
    CommerceButton(
        title = "Agree to $total",
        onClick = onAgree,
        style = CommerceButtonStyle.Outline,
        modifier = Modifier.fillMaxWidth().testTag("checkout.couponOut.agree"),
    )
}
