@file:Suppress("PackageNaming", "MagicNumber", "LongMethod", "TooManyFunctions", "CyclomaticComplexMethod")

package app.pantopus.android.ui.screens.businesses.mail_offers

import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.mailoffers.CampaignOrderTargetDto
import app.pantopus.android.data.api.models.mailoffers.ComposerGoalDto
import app.pantopus.android.data.api.models.mailoffers.ReachEstimateDto
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.MapPreview
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.components.SegmentedProgressBar
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.screens.businesses.money.MoneyText
import app.pantopus.android.ui.screens.mailbox.local_offers.MailOfferTicket
import app.pantopus.android.ui.screens.mailbox.local_offers.MailOfferTicketModel
import app.pantopus.android.ui.screens.settings.payments.StripePaymentSheets
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import com.stripe.android.paymentsheet.rememberPaymentSheet
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.Locale

/**
 * Wave E: the "Send local mail" sheet (spec §2, surface 1; the prototype's first tab on a phone). Format, the offer
 * with its ticket drawn live, the audience as a coverage ring with the server's reach and paper comparison (never a
 * home), then the budget, the morning it goes out, what to expect of it, the lock-and-refund notice and Stripe's checkout.
 * A customer note is free and takes three steps.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MailCampaignComposerSheet(
    businessName: String,
    viewModel: MailCampaignComposerViewModel,
    /** Opens the ordering settings over the sheet; null for someone who can't change them. */
    onOrderingSettings: (() -> Unit)?,
    onDismiss: () -> Unit,
    /** The campaign was funded or the note sent: the list reads again, and its page opens when there is one. */
    onDone: (campaignId: String?) -> Unit,
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val paymentSheet = rememberPaymentSheet { result -> viewModel.onCheckoutOutcome(StripePaymentSheets.checkoutOutcome(result)) }
    val checkout by viewModel.checkout.collectAsStateWithLifecycle()
    LaunchedEffect(checkout) {
        checkout?.let { sheet ->
            viewModel.checkoutShown()
            paymentSheet.presentWithPaymentIntent(
                paymentIntentClientSecret = sheet.clientSecret.orEmpty(),
                configuration =
                    StripePaymentSheets.paymentConfiguration(
                        context = context,
                        customerId = sheet.customerId,
                        ephemeralKey = sheet.ephemeralKey,
                        publishableKey = sheet.publishableKey,
                    ),
            )
        }
    }
    ModalBottomSheet(
        modifier = Modifier.sheetKeyboardRules(),
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = PantopusColors.appBg,
    ) {
        val done = state.done
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .navigationBarsPadding()
                    .padding(horizontal = Spacing.s5)
                    .padding(bottom = Spacing.s5)
                    .testTag("mailComposer"),
            verticalArrangement = Arrangement.spacedBy(Spacing.s4),
        ) {
            if (done != null) {
                ComposerDoneCard(done) { onDone(done.campaignId) }
                return@Column
            }
            val form = state.form
            Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                Text(
                    "Send local mail",
                    color = PantopusColors.appText,
                    fontSize = 18.sp,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier.semantics { heading() },
                )
                Text(
                    "Step ${form.step + 1} of ${form.steps.size} · ${form.steps[form.step]}",
                    color = PantopusColors.appTextSecondary,
                    fontSize = 13.sp,
                    modifier = Modifier.testTag("mailComposer.step"),
                )
                SegmentedProgressBar(currentStep = form.step + 1, totalSteps = form.steps.size, fillColor = PantopusColors.business)
            }
            if (state.locked) {
                Text(
                    "This mailer is waiting for its payment, so it is shown as it was saved. Pay for it on the last step.",
                    color = PantopusColors.warningStrong,
                    fontSize = 13.sp,
                    modifier =
                        Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(Radii.lg))
                            .background(PantopusColors.warmAmberBg)
                            .padding(Spacing.s3)
                            .testTag("mailComposer.locked"),
                )
            }
            state.madeFrom?.takeIf { it.step == form.step }?.let { made ->
                NoteLine("info", made.said, Modifier.testTag("mailComposer.madeFrom"), PantopusColors.businessDark)
            }
            when (form.step) {
                0 -> {
                    GoalPicker(state, viewModel)
                    FormatStep(form, state.recommendedFormat, viewModel)
                    NoticePicker(state, viewModel)
                    if (viewModel.hasDraft) {
                        Text(
                            "Start over",
                            color = PantopusColors.primary600,
                            fontSize = 13.sp,
                            fontWeight = FontWeight.SemiBold,
                            modifier =
                                Modifier
                                    .clip(RoundedCornerShape(Radii.pill))
                                    .clickable(role = Role.Button, onClick = viewModel::startOver)
                                    .padding(horizontal = Spacing.s2, vertical = Spacing.s1)
                                    .testTag("mailComposer.startOver"),
                        )
                    }
                }
                MailCampaignComposerViewModel.OFFER_STEP -> OfferStep(state, businessName, viewModel)
                MailCampaignComposerViewModel.AUDIENCE_STEP ->
                    if (form.isNote) {
                        NoteAudienceStep(
                            state,
                            viewModel,
                        )
                    } else {
                        AudienceStep(state, viewModel)
                    }
                else -> BudgetStep(state, viewModel, onOrderingSettings)
            }
            state.error?.let {
                Text(it, color = PantopusColors.error, fontSize = 13.sp, modifier = Modifier.testTag("mailComposer.error"))
            }
            Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s3)) {
                if (form.step > 0) {
                    GhostButton(
                        title = "Back",
                        onClick = viewModel::back,
                        isEnabled = !state.working,
                        modifier = Modifier.weight(1f).testTag("mailComposer.back"),
                    )
                }
                PrimaryButton(
                    title = primaryTitle(state),
                    onClick = viewModel::next,
                    isLoading = state.working,
                    isEnabled = !state.working && !(form.isLastStep && state.reach?.canLaunch == false),
                    modifier = Modifier.weight(2f).testTag("mailComposer.next"),
                )
            }
        }
    }
}

private fun primaryTitle(state: ComposerUiState): String {
    val form = state.form
    return when {
        !form.isLastStep -> "Continue"
        form.isNote -> "Send free note"
        state.locked -> "Pay ${MoneyText.money(form.budgetCents)} and schedule"
        else -> "Fund ${MoneyText.money(form.budgetCents)} and schedule"
    }
}

@Composable
private fun ComposerDoneCard(
    done: ComposerDone,
    onClose: () -> Unit,
) {
    Column(
        modifier = Modifier.fillMaxWidth().padding(top = Spacing.s2).testTag("mailComposer.done"),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        PantopusIconImage(PantopusIcon.MailCheck, contentDescription = null, size = 40.dp, tint = PantopusColors.success)
        Text(done.headline, color = PantopusColors.appText, fontSize = 18.sp, fontWeight = FontWeight.Bold)
        Text(done.body, color = PantopusColors.appTextSecondary, fontSize = 14.sp, lineHeight = 20.sp)
        PrimaryButton(title = "Done", onClick = onClose, modifier = Modifier.fillMaxWidth().testTag("mailComposer.doneButton"))
    }
}

// ---- step 1: what they want, and the format ----

/** What the business wants from it: it chooses the format, and who gets it on a later step. */
@Composable
private fun GoalPicker(
    state: ComposerUiState,
    viewModel: MailCampaignComposerViewModel,
) {
    val goals = state.help?.goals.orEmpty()
    if (goals.isEmpty()) return
    Overline("What do you want from this?")
    val remaining = state.help?.remaining?.takeIf { it.items.isNotEmpty() }
    val selling = remaining?.let { ComposerGoalDto(MailCampaignComposerViewModel.SELL_REMAINING, it.label) }
    val picked = if (state.form.isSelling) selling else goals.firstOrNull { it.key == state.form.goal }
    ChipRow(goals + listOfNotNull(selling), picked, { it.label }, { "mailComposer.goal.${it.key}" }) { goal ->
        if (goal == selling) viewModel.toggleSelling() else viewModel.chooseGoal(goal)
    }
    val chosen = state.form.sellItemId
    if (chosen != null && remaining?.items.orEmpty().none { it.id == chosen }) ItemGone(remaining != null, viewModel::toggleSelling)
    if (remaining != null && state.form.isSelling) {
        Overline(remaining.question)
        RemainingItems(remaining, state.form.sellItemId, viewModel::sell)
    }
}

/** A postcard or a note can start from a notice's words, shown here as they will read. */
@Composable
private fun NoticePicker(
    state: ComposerUiState,
    viewModel: MailCampaignComposerViewModel,
) {
    val form = state.form
    val notices = state.help?.notices.orEmpty()
    if (form.format == CampaignFormat.Coupon || notices.isEmpty()) return
    val picked = notices.firstOrNull { it.headline == form.headline && it.body == form.body }
    Overline("Start from a notice (optional)")
    ChipRow(notices, picked, { it.label }, { "mailComposer.notice.${it.key}" }) { notice -> viewModel.startFrom(notice) }
    if (picked == null) return
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.xl))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.xl))
                .padding(Spacing.s4)
                .testTag("mailComposer.notice.words"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        Text(form.headline, color = PantopusColors.appText, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
        Text(form.body, color = PantopusColors.appTextSecondary, fontSize = 13.sp, lineHeight = 18.sp)
        if (MailCampaignComposerViewModel.hasBlanks("${form.headline} ${form.body}")) {
            Text("You fill in what is in [brackets] on the next step.", color = PantopusColors.appTextMuted, fontSize = 12.sp)
        }
    }
}

@Composable
private fun FormatStep(
    form: ComposerForm,
    /** What suits the goal they picked; a coupon until they pick one. */
    recommended: CampaignFormat,
    viewModel: MailCampaignComposerViewModel,
) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        CampaignFormat.entries.forEach { format ->
            val picked = form.format == format
            Row(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(Radii.xl))
                        .background(PantopusColors.appSurface)
                        .border(
                            if (picked) 2.dp else 1.dp,
                            if (picked) PantopusColors.business else PantopusColors.appBorder,
                            RoundedCornerShape(Radii.xl),
                        )
                        .clickable(role = Role.RadioButton) { viewModel.edit { it.copy(format = format) } }
                        .padding(Spacing.s4)
                        .testTag("mailComposer.format.${format.key}"),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
            ) {
                PantopusIconImage(
                    icon =
                        when (format) {
                            CampaignFormat.Coupon -> PantopusIcon.Ticket
                            CampaignFormat.Postcard -> PantopusIcon.Image
                            CampaignFormat.Note -> PantopusIcon.Mail
                        },
                    contentDescription = null,
                    size = 22.dp,
                    tint = PantopusColors.business,
                )
                Column(modifier = Modifier.weight(1f)) {
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(format.title, color = PantopusColors.appText, fontSize = 15.sp, fontWeight = FontWeight.Bold)
                        val tag =
                            when (format) {
                                recommended -> "Recommended"
                                CampaignFormat.Note -> "Free"
                                else -> null
                            }
                        if (tag != null) {
                            Text(
                                tag,
                                color = PantopusColors.success,
                                fontSize = 11.sp,
                                fontWeight = FontWeight.Bold,
                                modifier =
                                    Modifier.clip(
                                        RoundedCornerShape(Radii.pill),
                                    ).background(PantopusColors.successBg).padding(horizontal = 7.dp, vertical = 1.dp),
                            )
                        }
                    }
                    Text(format.blurb, color = PantopusColors.appTextSecondary, fontSize = 13.sp)
                }
                if (picked) {
                    PantopusIconImage(
                        PantopusIcon.CheckCircle,
                        contentDescription = "Chosen",
                        size = 20.dp,
                        tint = PantopusColors.business,
                    )
                }
            }
        }
    }
}

// ---- step 2: the offer, with its ticket ----

@Composable
private fun OfferStep(
    state: ComposerUiState,
    businessName: String,
    viewModel: MailCampaignComposerViewModel,
) {
    val form = state.form
    val coupon = form.format == CampaignFormat.Coupon
    Overline("How it will look")
    MailOfferTicket(
        model =
            MailOfferTicketModel(
                businessName = businessName,
                verified = true,
                businessLine = if (form.isNote) "A note to your customers" else "Local offer",
                discountLabel = form.pill,
                headline = form.headline.ifBlank { if (coupon) "Your headline" else "Your headline goes here" },
                subline = form.subline.takeIf { it.isNotBlank() },
                termsLine =
                    if (coupon) {
                        listOfNotNull(
                            MoneyText.centsFromDollars(form.minPurchase)?.takeIf { it > 0 }?.let { "${MoneyText.money(it)} minimum" },
                            "1 per home",
                        ).joinToString(" · ")
                    } else {
                        null
                    },
                daysLeftLabel =
                    form.expiresOn?.let { "Through ${it.format(DateTimeFormatter.ofPattern("MMM d", Locale.US))}" }
                        ?: "${form.expiresInDays} days left",
                code = form.codePrefix.trim().uppercase(Locale.US).takeIf { it.isNotEmpty() }?.let { "$it-····" },
                stub = coupon,
                heroImageUrl = form.heroImageUrl,
            ),
        modifier = Modifier.testTag("mailComposer.preview"),
    )
    PhotoRow(state, viewModel)
    if (coupon) {
        Overline("Discount")
        ChipRow(DiscountType.entries, form.discountType, { it.label }, { "mailComposer.discount.${it.key}" }) { picked ->
            viewModel.edit { it.copy(discountType = picked) }
        }
        when (form.discountType) {
            DiscountType.Percent ->
                PantopusTextField(
                    label = "Percent off",
                    value = form.percent,
                    onValueChange = { text -> viewModel.edit { it.copy(percent = text.filter(Char::isDigit).take(3)) } },
                    keyboardType = KeyboardType.Number,
                    fieldTestTag = "mailComposer.percent",
                )
            DiscountType.Amount ->
                PantopusTextField(
                    label = "Dollars off",
                    value = form.amount,
                    onValueChange = { text -> viewModel.edit { it.copy(amount = text.take(8)) } },
                    keyboardType = KeyboardType.Decimal,
                    fieldTestTag = "mailComposer.amount",
                )
            DiscountType.FreeItem, DiscountType.Bogo ->
                PantopusTextField(
                    label = "Which item",
                    value = form.itemLabel,
                    onValueChange = { text -> viewModel.edit { it.copy(itemLabel = text.take(48)) } },
                    placeholder = "Drip coffee",
                    fieldTestTag = "mailComposer.item",
                )
        }
    }
    PantopusTextField(
        label = "Headline",
        value = form.headline,
        onValueChange = { text -> viewModel.edit { it.copy(headline = text.take(MailCampaignComposerViewModel.HEADLINE_MAX)) } },
        placeholder = if (coupon) "Your next bakery order" else "We're open on Main Street",
        isRequired = true,
        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
        fieldTestTag = "mailComposer.headline",
    )
    PantopusTextField(
        label = "Second line (optional)",
        value = form.subline,
        onValueChange = { text -> viewModel.edit { it.copy(subline = text.take(MailCampaignComposerViewModel.SUBLINE_MAX)) } },
        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
        fieldTestTag = "mailComposer.subline",
    )
    if (!coupon) {
        PantopusTextField(
            label = if (form.isNote) "Your note" else "A few lines",
            value = form.body,
            onValueChange = { text -> viewModel.edit { it.copy(body = text.take(MailCampaignComposerViewModel.BODY_MAX)) } },
            minLines = 4,
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
            fieldTestTag = "mailComposer.body",
        )
    }
    if (coupon) {
        PantopusTextField(
            label = "Minimum purchase (optional)",
            value = form.minPurchase,
            onValueChange = { text -> viewModel.edit { it.copy(minPurchase = text.take(8)) } },
            placeholder = "8",
            keyboardType = KeyboardType.Decimal,
            fieldTestTag = "mailComposer.minPurchase",
        )
    }
    if (!coupon) {
        Overline("Button (optional)")
        PantopusTextField(
            label = "Button words",
            value = form.ctaLabel,
            onValueChange = { text -> viewModel.edit { it.copy(ctaLabel = text.take(32)) } },
            placeholder = "See the menu",
            fieldTestTag = "mailComposer.cta.label",
        )
        PantopusTextField(
            label = "Button link",
            value = form.ctaUrl,
            onValueChange = { text -> viewModel.edit { it.copy(ctaUrl = text.trim().take(1000)) } },
            placeholder = "https://",
            keyboardType = KeyboardType.Uri,
            fieldTestTag = "mailComposer.cta.url",
        )
        val links = state.help?.links.orEmpty()
        if (links.isNotEmpty()) {
            ChipRow(links, links.firstOrNull { it.url == form.ctaUrl }, { it.label }, { "mailComposer.cta.${it.key}" }) { link ->
                viewModel.leadTo(link)
            }
        }
    }
    if (!form.isNote) ExpiryPicker(form, viewModel)
    if (coupon) {
        Overline("How customers use it")
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            form.redemptionChoices.forEach { mode ->
                RadioLine(
                    label = mode.label + if (mode == RedemptionMode.Both) " (recommended)" else "",
                    picked = form.usedIn == mode,
                    testTag = "mailComposer.redemption.${mode.key}",
                ) { viewModel.edit { it.copy(redemption = mode) } }
            }
            if (form.discountType.inStoreOnly) {
                Text(
                    "A free item or a two for one is given at your counter, so it's used in store only.",
                    color = PantopusColors.appTextMuted,
                    fontSize = 12.sp,
                )
            }
        }
        if (form.usedIn != RedemptionMode.InStore && state.orderTargets.isNotEmpty()) OrderTargetPicker(state, viewModel)
        PantopusTextField(
            label = "Code prefix (optional)",
            value = form.codePrefix,
            onValueChange = {
                    text ->
                viewModel.edit { it.copy(codePrefix = text.filter(Char::isLetterOrDigit).uppercase(Locale.US).take(8)) }
            },
            placeholder = "BRASS",
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Characters, keyboardType = KeyboardType.Ascii),
            fieldTestTag = "mailComposer.codePrefix",
        )
        Text(
            "Each home's code starts with it and ends with letters of its own, so no code works twice.",
            color = PantopusColors.appTextMuted,
            fontSize = 12.sp,
        )
    }
    if (!form.isNote) FinePrintBox(form, viewModel)
}

/** The mailer's photo: pick one (the server crops it to 16:9), change it or take it off. */
@Composable
private fun PhotoRow(
    state: ComposerUiState,
    viewModel: MailCampaignComposerViewModel,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val picker =
        rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri: Uri? ->
            if (uri == null) return@rememberLauncherForActivityResult
            val mimeType = context.contentResolver.getType(uri) ?: "image/jpeg"
            scope.launch {
                val bytes =
                    withContext(Dispatchers.IO) {
                        runCatching { context.contentResolver.openInputStream(uri)?.use { it.readBytes() } }.getOrNull()
                    } ?: return@launch
                viewModel.addPhoto(bytes, mimeType)
            }
        }
    val has = state.form.heroImageUrl != null
    Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s3), verticalAlignment = Alignment.CenterVertically) {
        TextAction(
            label =
                when {
                    state.photoUploading -> "Adding photo…"
                    has -> "Change photo"
                    else -> "Add a photo (optional)"
                },
            testTag = "mailComposer.photo.add",
            enabled = !state.photoUploading && !state.locked,
        ) { picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) }
        if (has && !state.locked) {
            TextAction("Remove photo", "mailComposer.photo.remove") { viewModel.edit { it.copy(heroImageUrl = null) } }
        }
    }
    state.photoError?.let {
        Text(it, color = PantopusColors.error, fontSize = 13.sp, modifier = Modifier.testTag("mailComposer.photo.error"))
    }
}

@Composable
private fun TextAction(
    label: String,
    testTag: String,
    enabled: Boolean = true,
    onClick: () -> Unit,
) {
    Text(
        label,
        color = if (enabled) PantopusColors.primary600 else PantopusColors.appTextMuted,
        fontSize = 13.sp,
        fontWeight = FontWeight.SemiBold,
        modifier =
            Modifier
                .clip(RoundedCornerShape(Radii.pill))
                .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
                .padding(horizontal = Spacing.s2, vertical = Spacing.s1)
                .testTag(testTag),
    )
}

/** How long it is good for: 7, 14 or 30 days after delivery, or a last day picked on the calendar. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ExpiryPicker(
    form: ComposerForm,
    viewModel: MailCampaignComposerViewModel,
) {
    var picking by remember { mutableStateOf(false) }
    Overline("Good for")
    ChipRow(
        listOf(7, 14, 30),
        form.expiresInDays.takeIf { form.expiresOn == null },
        { "$it days" },
        { "mailComposer.expires.$it" },
    ) { days ->
        viewModel.edit { it.copy(expiresInDays = days, expiresOn = null) }
    }
    TextAction(
        label =
            form.expiresOn?.let {
                "Through ${it.format(DateTimeFormatter.ofPattern("EEE MMM d, yyyy", Locale.US))} · change"
            } ?: "Pick a last day",
        testTag = "mailComposer.expires.custom",
    ) { picking = true }
    if (picking) {
        val start = (form.expiresOn ?: LocalDate.now().plusDays(15)).atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli()
        val picker = rememberDatePickerState(initialSelectedDateMillis = start)
        DatePickerDialog(
            onDismissRequest = { picking = false },
            confirmButton = {
                TextButton(
                    onClick = {
                        picking = false
                        val day = picker.selectedDateMillis?.let { Instant.ofEpochMilli(it).atZone(ZoneOffset.UTC).toLocalDate() }
                        if (day != null) viewModel.edit { it.copy(expiresOn = day) }
                    },
                    modifier = Modifier.testTag("mailComposer.expires.custom.done"),
                ) { Text("Done") }
            },
            dismissButton = { TextButton(onClick = { picking = false }) { Text("Cancel") } },
        ) { DatePicker(state = picker) }
    }
}

/** What "Order on Pantopus" opens: the counter, or a service booked and paid online, from the server's list. */
@Composable
private fun OrderTargetPicker(
    state: ComposerUiState,
    viewModel: MailCampaignComposerViewModel,
) {
    val picked = state.form.orderTarget
    Overline("Order on Pantopus opens")
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2), modifier = Modifier.testTag("mailComposer.orderTargets")) {
        state.orderTargets.forEachIndexed { index, target ->
            val on = if (picked == null) index == 0 else picked.type == target.type && picked.id == target.id
            RadioLine(
                label =
                    listOfNotNull(
                        target.label ?: "Counter checkout",
                        target.priceCents?.takeIf { it > 0 }?.let { MoneyText.money(it) },
                        target.detail?.takeIf { it.isNotBlank() },
                        "not taking payments yet".takeIf { !target.available },
                    ).joinToString(" · "),
                picked = on,
                testTag = "mailComposer.orderTarget.${target.type}.${target.id ?: "counter"}",
            ) { viewModel.edit { it.copy(orderTarget = CampaignOrderTargetDto(target.type, target.id)) } }
        }
    }
}

/** The fine print, written for the business in plain words unless it writes its own. */
@Composable
private fun FinePrintBox(
    form: ComposerForm,
    viewModel: MailCampaignComposerViewModel,
) {
    val own = form.finePrint
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.xl))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.xl))
                .padding(Spacing.s4)
                .testTag("mailComposer.finePrint"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                "Fine print",
                color = PantopusColors.appText,
                fontSize = 14.sp,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier.weight(1f),
            )
            Text(
                if (own == null) "Write my own" else "Write it for me",
                color = PantopusColors.primary600,
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
                modifier =
                    Modifier
                        .clip(RoundedCornerShape(Radii.pill))
                        .clickable(role = Role.Button) {
                            viewModel.edit {
                                it.copy(
                                    finePrint = if (own == null) MailCampaignComposerViewModel.writtenFinePrint(it) else null,
                                )
                            }
                        }.padding(horizontal = Spacing.s2, vertical = Spacing.s1)
                        .testTag("mailComposer.finePrint.toggle"),
            )
        }
        if (own == null) {
            Text(
                MailCampaignComposerViewModel.writtenFinePrint(form),
                color = PantopusColors.appTextSecondary,
                fontSize = 13.sp,
                lineHeight = 18.sp,
            )
            Text("Written for you from the offer and its dates, in plain words.", color = PantopusColors.appTextMuted, fontSize = 12.sp)
        } else {
            PantopusTextField(
                label = "Your fine print",
                value = own,
                onValueChange = { text -> viewModel.edit { it.copy(finePrint = text.take(MailCampaignComposerViewModel.FINE_PRINT_MAX)) } },
                minLines = 3,
                fieldTestTag = "mailComposer.finePrint.field",
            )
        }
    }
}

// ---- step 3: the audience ----

@Composable
private fun AudienceStep(
    state: ComposerUiState,
    viewModel: MailCampaignComposerViewModel,
) {
    val form = state.form
    ChipRow(
        listOf(false, true),
        form.byZip,
        { if (it) "By ZIP code" else "Around your storefront" },
        { "mailComposer.byZip.$it" },
    ) { byZip ->
        viewModel.edit { it.copy(byZip = byZip) }
    }
    if (state.locations.size > 1) {
        val chosen = form.locationId ?: (state.locations.firstOrNull { it.isPrimary == true } ?: state.locations.first()).id
        Overline("Around which location")
        ChipRow(
            state.locations.map { it.id },
            chosen,
            { id ->
                val place = state.locations.first { it.id == id }
                listOfNotNull(place.label, place.address, place.city).firstOrNull { it.isNotBlank() } ?: "Location"
            },
            { "mailComposer.location.$it" },
        ) { id -> viewModel.edit { it.copy(locationId = id) } }
    }
    if (form.byZip) {
        PantopusTextField(
            label = "ZIP codes (up to five)",
            value = form.zipcodes,
            onValueChange = { text -> viewModel.edit { it.copy(zipcodes = text.take(40)) } },
            placeholder = "98607, 98671",
            keyboardType = KeyboardType.Number,
            fieldTestTag = "mailComposer.zipcodes",
        )
    } else {
        Overline("How far")
        ChipRow(MailCampaignComposerViewModel.RADII, form.radiusMiles, { milesLabel(it) }, { "mailComposer.radius.$it" }) { miles ->
            viewModel.edit { it.copy(radiusMiles = miles) }
        }
    }
    ReachCard(state, viewModel)
    // Offered only once the audience is large enough to stay private; a narrower pick can always be taken back.
    if (state.reach?.canLaunch == true || form.segment != AudienceSegment.All) {
        Overline("Who in that area")
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            AudienceSegment.entries.forEach { segment ->
                RadioLine(segment.label, form.segment == segment, "mailComposer.segment.${segment.key}") {
                    viewModel.edit { it.copy(segment = segment) }
                }
            }
        }
    }
    Text(
        "You choose an area, never an address. Pantopus shows only rounded totals, and never who opened your mail.",
        color = PantopusColors.appTextMuted,
        fontSize = 12.sp,
    )
}

private fun milesLabel(miles: Double): String = if (miles % 1.0 == 0.0) "${miles.toInt()} mi" else "$miles mi"

/** The coverage ring (an area, never a home), the server's reach, and paper against Pantopus. */
@Composable
private fun ReachCard(
    state: ComposerUiState,
    viewModel: MailCampaignComposerViewModel,
) {
    val form = state.form
    val reach = state.reach
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.xl))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.xl))
                .padding(Spacing.s4)
                .testTag("mailComposer.reach"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        // The area on the app's map tile: a ring around the storefront that widens with the distance. An area only,
        // never a home.
        MapPreview(
            height = 148.dp,
            serviceAreaRadius = if (form.byZip) 62.dp else (22 + form.radiusMiles * 9).dp,
            pinGlyph = PantopusIcon.Store,
            modifier = Modifier.semantics { contentDescription = "The area your mail covers" }.testTag("mailComposer.ring"),
        )
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s4)) {
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
                when {
                    state.reachLoading && reach == null -> {
                        Shimmer(width = 150.dp, height = 18.dp)
                        Shimmer(width = 190.dp, height = 12.dp)
                    }
                    state.reachError != null -> {
                        Text(state.reachError, color = PantopusColors.appTextSecondary, fontSize = 13.sp)
                        Text(
                            "Try again",
                            color = PantopusColors.primary600,
                            fontSize = 13.sp,
                            fontWeight = FontWeight.SemiBold,
                            modifier =
                                Modifier.clickable(
                                    role = Role.Button,
                                    onClick = viewModel::retryReach,
                                ).testTag("mailComposer.reach.retry"),
                        )
                    }
                    reach == null ->
                        Text(
                            "Choose an area to see how many verified homes it reaches.",
                            color = PantopusColors.appTextSecondary,
                            fontSize = 13.sp,
                        )
                    reach.belowFloor || !reach.canLaunch ->
                        Text(
                            reach.message ?: BELOW_FLOOR_TEXT,
                            color = PantopusColors.warningStrong,
                            fontSize = 13.sp,
                            modifier = Modifier.testTag("mailComposer.reach.belowFloor"),
                        )
                    else -> {
                        Text(
                            reach.reachText.orEmpty(),
                            color = PantopusColors.appText,
                            fontSize = 17.sp,
                            fontWeight = FontWeight.ExtraBold,
                            modifier = Modifier.testTag("mailComposer.reach.homes"),
                        )
                        reach.estimatedReads?.let {
                            Text("About ${it.low} to ${it.high} verified reads", color = PantopusColors.appTextSecondary, fontSize = 13.sp)
                        }
                        Text(
                            "Above the ${reach.floor ?: 25}-home privacy floor",
                            color = PantopusColors.success,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Medium,
                        )
                    }
                }
            }
        }
        if (reach?.canLaunch == true) PaperComparison(reach)
    }
}

@Composable
private fun PaperComparison(reach: ReachEstimateDto) {
    val paper = reach.usps ?: return
    val ours = reach.pantopus ?: return
    Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), modifier = Modifier.testTag("mailComposer.paper")) {
        Column(
            modifier =
                Modifier
                    .weight(1f)
                    .clip(RoundedCornerShape(Radii.lg))
                    .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
                    .padding(Spacing.s3),
        ) {
            Text("Paper postcards", color = PantopusColors.appTextSecondary, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
            Text(paper.totalText, color = PantopusColors.appText, fontSize = 18.sp, fontWeight = FontWeight.ExtraBold)
            Text(
                "${MoneyText.money(paper.perHomeCents)} a home for print and postage, read or not",
                color = PantopusColors.appTextSecondary,
                fontSize = 12.sp,
            )
        }
        Column(
            modifier =
                Modifier
                    .weight(1f)
                    .clip(RoundedCornerShape(Radii.lg))
                    .border(2.dp, PantopusColors.success, RoundedCornerShape(Radii.lg))
                    .padding(Spacing.s3),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    "Pantopus mail",
                    color = PantopusColors.success,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.weight(1f),
                )
                if (ours.savingsPct > 0) {
                    Text(
                        "Save ${ours.savingsPct}%",
                        color = PantopusColors.appTextInverse,
                        fontSize = 11.sp,
                        fontWeight = FontWeight.Bold,
                        modifier =
                            Modifier.clip(
                                RoundedCornerShape(Radii.pill),
                            ).background(PantopusColors.success).padding(horizontal = 6.dp, vertical = 1.dp),
                    )
                }
            }
            Text(
                "${MoneyText.money(ours.budgetCents)} at most",
                color = PantopusColors.appText,
                fontSize = 18.sp,
                fontWeight = FontWeight.ExtraBold,
            )
            Text(
                "${MoneyText.money(ours.pricePerReadCents)} only when a verified home reads it; the rest is refunded",
                color = PantopusColors.appTextSecondary,
                fontSize = 12.sp,
            )
        }
    }
}

private const val BELOW_FLOOR_TEXT =
    "Your area has fewer than 25 verified homes right now. Try a wider area, or send a free note to your own customers."

@Composable
private fun NoteAudienceStep(
    state: ComposerUiState,
    viewModel: MailCampaignComposerViewModel,
) {
    val reach = state.reach
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.xl))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.xl))
                .padding(Spacing.s4)
                .testTag("mailComposer.noteReach"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Text(
            "Free note to your own customers and followers",
            color = PantopusColors.appText,
            fontSize = 15.sp,
            fontWeight = FontWeight.Bold,
        )
        when {
            state.reachLoading && reach == null -> Shimmer(width = 200.dp, height = 16.dp)
            state.reachError != null -> {
                Text(state.reachError, color = PantopusColors.appTextSecondary, fontSize = 13.sp)
                Text(
                    "Try again",
                    color = PantopusColors.primary600,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.clickable(role = Role.Button, onClick = viewModel::retryReach),
                )
            }
            reach != null -> {
                Text(
                    "Goes to ${reach.recipientsText ?: "${reach.recipients ?: 0} people"} with the next morning round.",
                    color = PantopusColors.appText,
                    fontSize = 14.sp,
                )
                val left = reach.sendsLeft
                val window = reach.windowDays
                if (left != null && window != null) {
                    Text(
                        "$left of ${reach.sendsPerWindow ?: 2} free notes left in $window days. No ad spend. " +
                            "Anyone can stop your notes in one tap.",
                        color = PantopusColors.appTextSecondary,
                        fontSize = 13.sp,
                    )
                }
                reach.message?.let { Text(it, color = PantopusColors.warningStrong, fontSize = 13.sp) }
            }
        }
    }
}

// ---- step 4: budget, morning, what to expect, checkout ----

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun BudgetStep(
    state: ComposerUiState,
    viewModel: MailCampaignComposerViewModel,
    onOrderingSettings: (() -> Unit)?,
) {
    val form = state.form
    val scope = rememberCoroutineScope()
    val dayChoice = remember { BringIntoViewRequester() }
    val ours = state.reach?.pantopus
    Overline("Budget: the most you can be charged")
    ChipRow(
        state.budgetChoices,
        form.budgetCents.takeIf { form.customBudget.isBlank() },
        { MoneyText.money(it).removeSuffix(".00") },
        { "mailComposer.budget.$it" },
    ) { cents -> viewModel.pickBudget(cents) }
    PantopusTextField(
        label = "Or another amount (${MoneyText.money(state.budgetMin).removeSuffix(".00")} to $5,000)",
        value = form.customBudget,
        onValueChange = { viewModel.setCustomBudget(it.take(8)) },
        keyboardType = KeyboardType.Decimal,
        fieldTestTag = "mailComposer.budget.custom",
    )
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.xl))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.xl))
                .padding(Spacing.s4)
                .testTag("mailComposer.budget.summary"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        Text(MoneyText.money(form.budgetCents), color = PantopusColors.appText, fontSize = 24.sp, fontWeight = FontWeight.ExtraBold)
        if (ours != null && ours.budgetCents == form.budgetCents) {
            Text(
                "Up to ${ours.budgetReads} verified reads at ${MoneyText.money(ours.pricePerReadCents)} each",
                color = PantopusColors.appTextSecondary,
                fontSize = 13.sp,
                modifier = Modifier.testTag("mailComposer.budget.reads"),
            )
        } else {
            Shimmer(width = 200.dp, height = 14.dp)
        }
        state.reach?.reachText?.let { Text("Going to $it", color = PantopusColors.appTextSecondary, fontSize = 13.sp) }
        if (ours != null && ours.maxBudgetCents in 1 until form.budgetCents) {
            Text(
                "If every one of those homes reads it, that is ${ours.maxBudgetText}. Whatever isn't spent is refunded.",
                color = PantopusColors.appTextSecondary,
                fontSize = 13.sp,
                modifier = Modifier.testTag("mailComposer.budget.most"),
            )
        }
    }
    // What to expect says what paper costs too; the comparison stands here only without it.
    if (state.locked || state.forecast is ComposerForecast.NotHere || state.forecast is ComposerForecast.Failed) {
        state.reach?.takeIf { it.canLaunch && it.usps != null && it.pantopus != null }?.let { PaperComparison(it) }
    }

    if (form.sellItemId != null) {
        PauseSoldOut(form.pauseSoldOut, enabled = !state.locked) { on -> viewModel.edit { it.copy(pauseSoldOut = on) } }
    }

    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s4), modifier = Modifier.bringIntoViewRequester(dayChoice)) {
        Overline("Delivery morning")
        val tomorrow = LocalDate.now().plusDays(1)
        // The next week, and a later morning that was chosen elsewhere or suggested below.
        val week = (1..6).map { tomorrow.plusDays(it.toLong()) }
        val days = listOf<LocalDate?>(null) + (week + listOfNotNull(form.deliverOn)).distinct().sorted()
        ChipRow(
            days,
            form.deliverOn,
            { day -> day?.format(DateTimeFormatter.ofPattern("EEE MMM d", Locale.US)) ?: "Next 7:00 a.m. round" },
            { day -> "mailComposer.deliver.${day ?: "next"}" },
        ) { day -> viewModel.edit { it.copy(deliverOn = day) } }
    }

    // About this very mailer, as it was last saved. One waiting for its payment can only be paid.
    if (!state.locked) {
        ForecastCards(
            state = state,
            onMargin = viewModel::saveMargin,
            onRetry = viewModel::retryForecast,
            onOrderingSettings = onOrderingSettings,
            onChangeDay = { day ->
                viewModel.deliverOn(day)
                scope.launch { dayChoice.bringIntoView() }
            },
        )
    }

    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.xl))
                .background(PantopusColors.infoBg)
                .padding(Spacing.s4)
                .testTag("mailComposer.lockNotice"),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        PantopusIconImage(PantopusIcon.Lock, contentDescription = null, size = 18.dp, tint = PantopusColors.info)
        Text(
            "Your mailer locks once it's funded, so residents get exactly what was approved. Pause or stop any time: every " +
                "unspent dollar is refunded to your card when the campaign closes.",
            color = PantopusColors.appText,
            fontSize = 13.sp,
            lineHeight = 18.sp,
        )
    }
    Text(
        "You pay only when a verified home opens your mail and reads it for at least 8 seconds. Checkout is by Stripe.",
        color = PantopusColors.appTextMuted,
        fontSize = 12.sp,
    )
}

// ---- small pieces ----

@Composable
private fun Overline(text: String) {
    Text(
        text.uppercase(Locale.US),
        color = PantopusColors.appTextSecondary,
        fontSize = 11.sp,
        fontWeight = FontWeight.Bold,
        letterSpacing = 0.6.sp,
        modifier = Modifier.semantics { heading() },
    )
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun <T> ChipRow(
    options: List<T>,
    picked: T?,
    label: (T) -> String,
    testTag: (T) -> String,
    onPick: (T) -> Unit,
) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        options.forEach { option ->
            val on = option == picked
            Text(
                text = label(option),
                color = if (on) PantopusColors.appTextInverse else PantopusColors.appText,
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
                modifier =
                    Modifier
                        .clip(RoundedCornerShape(Radii.pill))
                        .background(if (on) PantopusColors.business else PantopusColors.appSurface)
                        .border(1.dp, if (on) PantopusColors.business else PantopusColors.appBorder, RoundedCornerShape(Radii.pill))
                        .clickable(role = Role.RadioButton) { onPick(option) }
                        .semantics { selected = on }
                        .padding(horizontal = Spacing.s3, vertical = Spacing.s2)
                        .testTag(testTag(option)),
            )
        }
    }
}

@Composable
private fun RadioLine(
    label: String,
    picked: Boolean,
    testTag: String,
    onPick: () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurface)
                .border(1.dp, if (picked) PantopusColors.business else PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
                .clickable(role = Role.RadioButton, onClick = onPick)
                .padding(horizontal = Spacing.s3, vertical = 10.dp)
                .testTag(testTag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        PantopusIconImage(
            icon = if (picked) PantopusIcon.CheckCircle else PantopusIcon.Circle,
            contentDescription = null,
            size = 18.dp,
            tint = if (picked) PantopusColors.business else PantopusColors.appTextMuted,
        )
        Text(label, color = PantopusColors.appText, fontSize = 14.sp, modifier = Modifier.weight(1f))
    }
}
