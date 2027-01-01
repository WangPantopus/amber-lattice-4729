package app.pantopus.android.ui.screens.dispatch

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.dispatch.DispatchCandidateDto
import app.pantopus.android.data.api.models.dispatch.DraftDispatchResponse
import app.pantopus.android.data.api.models.dispatch.StorefrontHandoffDto
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.components.StatusChip
import app.pantopus.android.ui.components.StatusChipVariant
import app.pantopus.android.ui.screens.place.components.PlaceIconTile
import app.pantopus.android.ui.screens.place.components.PlaceTileTone
import app.pantopus.android.ui.screens.place.components.placeSurface
import app.pantopus.android.ui.screens.place.detail.TodayHairline
import app.pantopus.android.ui.screens.settings.payments.StripePaymentSheets
import app.pantopus.android.ui.screens.shared.content_detail.ContentDetailTopBar
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import com.stripe.android.paymentsheet.rememberPaymentSheet

/** The widest the ask reads on a tablet or an unfolded phone. */
private val READABLE_WIDTH = 640.dp

/**
 * "What do you need?" (Track A 2A). [onSent] opens the request's own page in this screen's place; [onOpenLink] opens a
 * server link (the shop's storefront); [onPostAsk] opens the Pulse composer with the server's calm ask (D2-INV-4);
 * [onPostTask] opens the task composer with the request's summary, while Open Gigs is on (paid help from people nearby
 * is Gigs', the founder, 2026-12-23); [onVerifyHome] opens Place to verify a home when asking needs one.
 */
@Suppress("LongParameterList") // Each door of the ask opens its own screen (the request, a shop, Pulse, selling, a want, Place).
@Composable
fun DispatchAskScreen(
    onBack: () -> Unit,
    onSent: (dispatchId: String) -> Unit,
    onOpenLink: (String) -> Unit,
    onPostAsk: ((String) -> Unit)?,
    onPostTask: ((String) -> Unit)? = null,
    /** 2C: "Sell, rent out or give away" and "Looking for something?", for the same Home. */
    onSell: ((homeId: String?) -> Unit)? = null,
    onLookFor: ((homeId: String?) -> Unit)? = null,
    onVerifyHome: (() -> Unit)?,
    viewModel: DispatchAskViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val photos by viewModel.photos.photos.collectAsStateWithLifecycle()
    val pickPhotos = rememberDispatchPhotoPicker(viewModel.photos::add)
    LaunchedEffect(Unit) { viewModel.sent.collect(onSent) }
    // 2B paid help: the hold goes on the card with the existing payment sheet before anyone is asked.
    val context = LocalContext.current
    val paymentSheet = rememberPaymentSheet { result -> viewModel.onCheckoutOutcome(StripePaymentSheets.checkoutOutcome(result)) }
    LaunchedEffect(Unit) {
        viewModel.checkout.collect { sheet ->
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
    // Off for this person (an older server, or switched off since): nothing of it shows; back to where they were.
    LaunchedEffect(ui.off) { if (ui.off) onBack() }
    Column(modifier = Modifier.fillMaxSize().background(PantopusColors.appBg).testTag("dispatchAsk")) {
        ContentDetailTopBar(title = "What do you need?", onBack = onBack)
        Box(modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).imePadding(), contentAlignment = Alignment.TopCenter) {
            Column(
                modifier = Modifier.widthIn(max = READABLE_WIDTH).fillMaxWidth().padding(Spacing.s4),
                verticalArrangement = Arrangement.spacedBy(Spacing.s4),
            ) {
                val draft = ui.draft
                if (draft == null) {
                    AskWords(ui, photos, pickPhotos, viewModel)
                    GoodsDoors(onSell?.let { { it(viewModel.homeId) } }, onLookFor?.let { { it(viewModel.homeId) } })
                } else {
                    AskedLine(ui.prompt, onEdit = viewModel::edit)
                    AskAnswer(ui, viewModel, onOpenLink, onPostAsk, onPostTask)
                }
                ui.error?.let { message ->
                    Text(
                        message,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = PantopusColors.error,
                        modifier = Modifier.testTag("dispatchAsk.error"),
                    )
                }
                if (ui.needsHome && onVerifyHome != null) {
                    GhostButton(
                        title = "Verify your home",
                        onClick = onVerifyHome,
                        modifier = Modifier.fillMaxWidth().testTag("dispatchAsk.verifyHome"),
                    )
                }
                Spacer(Modifier.height(Spacing.s10))
            }
        }
    }
}

@Composable
private fun AskWords(
    ui: DispatchAskUi,
    photos: List<DispatchUpload>,
    pickPhotos: () -> Unit,
    viewModel: DispatchAskViewModel,
) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
        PantopusTextField(
            label = "Tell us in your own words",
            value = ui.prompt,
            onValueChange = viewModel::setPrompt,
            placeholder = "My gutters are overflowing, I need someone this week",
            minLines = 4,
            fieldTestTag = "dispatchAsk.prompt",
            modifier = Modifier.fillMaxWidth(),
        )
        Text("Photos help a business quote (optional)", fontSize = 13.sp, color = PantopusColors.appTextSecondary)
        DispatchPhotoRow(photos, onAdd = pickPhotos, onRemove = viewModel.photos::remove, onRetry = viewModel.photos::retry)
        PrimaryButton(
            title = "Find local pros",
            onClick = viewModel::draft,
            isLoading = ui.drafting,
            isEnabled = ui.prompt.trim().length >= DispatchAskUi.MIN_PROMPT,
            modifier = Modifier.fillMaxWidth().testTag("dispatchAsk.find"),
        )
        PrivacyLine("Nothing is sent to anyone until you choose who. Businesses see your area and your words, never your address.")
    }
}

/** What they asked, with Edit to go back to the words. */
@Composable
private fun AskedLine(
    prompt: String,
    onEdit: () -> Unit,
) {
    Row(
        modifier = Modifier.fillMaxWidth().placeSurface().padding(horizontal = 14.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Text(prompt.trim(), fontSize = 14.sp, lineHeight = 19.sp, color = PantopusColors.appText, modifier = Modifier.weight(1f))
        Text(
            "Edit",
            fontSize = 14.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.primary600,
            modifier = Modifier.clickable(role = Role.Button, onClick = onEdit).padding(Spacing.s2).testTag("dispatchAsk.edit"),
        )
    }
}

/** The server's answer: a shop, a rebook, businesses to pick, or the calm fallback; never an empty list (D2-INV-4). */
@Composable
private fun AskAnswer(
    ui: DispatchAskUi,
    viewModel: DispatchAskViewModel,
    onOpenLink: (String) -> Unit,
    onPostAsk: ((String) -> Unit)?,
    onPostTask: ((String) -> Unit)?,
) {
    val draft = ui.draft ?: return
    val storefront = draft.storefrontHandoff?.takeIf { draft.suggestedRoute == DispatchAskUi.ROUTE_STOREFRONT }
    storefront?.let { StorefrontCard(it, onOpenLink) }
    // 2B: a crew already coming near the person, and people who could help (a count only).
    draft.crewDay?.let { crew -> CrewDayJoinCard(crew, busy = ui.sending, onJoin = viewModel::joinCrewDay) }
    val asksPeople = ui.peopleRoute != null && !ui.showsOthers
    if (asksPeople) PeopleCard(ui, viewModel)
    val rebook = ui.rebook.takeIf { !ui.showsOthers }
    when {
        rebook != null -> RebookCard(rebook, ui, viewModel)
        ui.businesses.isNotEmpty() -> PickerCard(ui, viewModel, asOthers = storefront != null || asksPeople || draft.crewDay != null)
    }
    val fallback = draft.fallback?.text?.takeIf { it.isNotBlank() }
    // The scrubbed summary, not the words as typed: a task is public.
    val postTask = onPostTask?.takeIf { mayBeTask(draft) }?.let { open -> { open(draft.dispatch?.scope?.summary.orEmpty()) } }
    TaskOrFallback(fallback.takeIf { ui.businesses.isEmpty() }, onPostAsk, postTask, asksPeople)
    val offersNothing = listOf(storefront, fallback, draft.crewDay).all { it == null } && ui.businesses.isEmpty()
    if (offersNothing && !asksPeople) {
        // An answer with nothing to offer (a server older than this app's reading): a calm line, never "0 results".
        PrivacyLine("We couldn't find a business for this yet. Try saying it another way.")
    }
}

/**
 * Not for something to buy, nor for work a licence covers: a task like that takes bids only from licensed businesses. Words that name no
 * kind of work ("carry it upstairs") are asked of licensed businesses to be safe, and may well be a task.
 */
private fun mayBeTask(draft: DraftDispatchResponse): Boolean {
    val licensed = draft.licenseRequired == true && draft.dispatch?.scope?.category != "home_other"
    return !licensed && draft.suggestedRoute != DispatchAskUi.ROUTE_STOREFRONT
}

/** The calm ask for Pulse when no business can take it, with the way to a task; under a list of businesses the way to a task alone. */
@Composable
private fun TaskOrFallback(
    fallback: String?,
    onPostAsk: ((String) -> Unit)?,
    onPostTask: (() -> Unit)?,
    asksPeople: Boolean,
) {
    if (fallback != null) {
        FallbackCard(fallback, onPostAsk, onPostTask)
    } else if (onPostTask != null && !asksPeople) {
        Column(modifier = Modifier.fillMaxWidth().placeSurface().padding(14.dp), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            PostTaskRow(onPostTask)
        }
    }
}

@Composable
private fun StorefrontCard(
    shop: StorefrontHandoffDto,
    onOpenLink: (String) -> Unit,
) {
    val name = shop.business?.name?.takeIf { it.isNotBlank() } ?: return
    Column(modifier = Modifier.fillMaxWidth().placeSurface().padding(14.dp).testTag("dispatchAsk.storefront")) {
        SectionTitle("Buy it nearby")
        Text("$name has it in their shop.", fontSize = 14.sp, color = PantopusColors.appTextSecondary)
        shop.items.orEmpty().filter { !it.name.isNullOrBlank() }.forEach { item ->
            TodayHairline()
            Row(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .heightIn(min = 48.dp)
                        .then(item.deepLink?.let { link -> Modifier.clickable(role = Role.Button) { onOpenLink(link) } } ?: Modifier)
                        .padding(vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(item.name.orEmpty(), fontSize = 15.sp, color = PantopusColors.appText, modifier = Modifier.weight(1f))
                item.priceText?.let { Text(it, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText) }
            }
        }
        shop.deepLink?.let { link ->
            PrimaryButton(
                title = "Open $name",
                onClick = { onOpenLink(link) },
                modifier = Modifier.padding(top = Spacing.s3).fillMaxWidth().testTag("dispatchAsk.storefront.open"),
            )
        }
    }
}

/** The 1-tap Direct Rebook: the business paid before, one button, and "Get other quotes instead". */
@Composable
private fun RebookCard(
    business: DispatchCandidateDto,
    ui: DispatchAskUi,
    viewModel: DispatchAskViewModel,
) {
    val name = business.business?.name.orEmpty()
    Column(
        modifier = Modifier.fillMaxWidth().placeSurface().padding(14.dp).testTag("dispatchAsk.rebook"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            PlaceIconTile(icon = PantopusIcon.RefreshCw, tone = PlaceTileTone.SKY)
            Column(modifier = Modifier.weight(1f)) {
                Text("Rebook $name", fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
                paidBeforeLine(business)?.let { Text(it, fontSize = 13.sp, color = PantopusColors.appTextSecondary) }
            }
        }
        CandidateFacts(business)
        PrimaryButton(
            title = "Ask $name for a quote",
            onClick = viewModel::rebook,
            isLoading = ui.sending,
            modifier = Modifier.fillMaxWidth().testTag("dispatchAsk.rebook.send"),
        )
        if (ui.businesses.size > 1) {
            GhostButton(
                title = "Get other quotes instead",
                onClick = viewModel::showOthers,
                modifier = Modifier.fillMaxWidth().testTag("dispatchAsk.rebook.others"),
            )
        }
    }
}

/** The 2–3 businesses the server suggests, ticked, to approve before anything is sent; at most three. */
@Composable
private fun PickerCard(
    ui: DispatchAskUi,
    viewModel: DispatchAskViewModel,
    asOthers: Boolean,
) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s3), modifier = Modifier.testTag("dispatchAsk.picker")) {
        SectionTitle(if (asOthers) "Or ask for quotes" else "Choose who to ask")
        if (ui.draft?.licenseRequired == true) StatusChip("Licensed pros only", StatusChipVariant.Info, icon = PantopusIcon.ShieldCheck)
        PantopusTextField(
            label = "What they'll read",
            value = ui.summary,
            onValueChange = viewModel::setSummary,
            minLines = 3,
            fieldTestTag = "dispatchAsk.summary",
            modifier = Modifier.fillMaxWidth(),
        )
        Column(modifier = Modifier.fillMaxWidth().placeSurface().padding(horizontal = 14.dp)) {
            ui.businesses.forEachIndexed { index, business ->
                if (index > 0) TodayHairline()
                val id = business.businessId ?: return@forEachIndexed
                CandidateRow(business, picked = id in ui.picked, onToggle = { viewModel.toggle(id) })
            }
        }
        Text(
            "Pick up to ${DispatchAskUi.MAX_PICKED}. Each sends you a quote privately.",
            fontSize = 12.5.sp,
            color = PantopusColors.appTextSecondary,
        )
        CrewDayOption(ui, viewModel)
        val count = ui.picked.size
        PrimaryButton(
            title = if (count == 1) "Send to 1 business" else "Send to $count businesses",
            onClick = viewModel::sendPicked,
            isLoading = ui.sending,
            isEnabled = count > 0,
            modifier = Modifier.fillMaxWidth().testTag("dispatchAsk.send"),
        )
        PrivacyLine("They see your area, these words and your photos. Your name and address stay private until you pick a quote.")
    }
}

@Composable
private fun CandidateRow(
    business: DispatchCandidateDto,
    picked: Boolean,
    onToggle: () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .heightIn(min = 64.dp)
                .toggleable(value = picked, role = Role.Checkbox, onValueChange = { onToggle() })
                .semantics(mergeDescendants = true) { stateDescription = if (picked) "Chosen" else "Not chosen" }
                .padding(vertical = 12.dp)
                .testTag("dispatchAsk.candidate"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(business.business?.name.orEmpty(), fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
            CandidateFacts(business)
            paidBeforeLine(business)?.let { Text(it, fontSize = 12.5.sp, color = PantopusColors.primary600) }
        }
        CheckMark(picked)
    }
}

/** The row's tick: drawn only; the whole row is the toggle. */
@Composable
internal fun CheckMark(checked: Boolean) {
    Box(
        modifier =
            Modifier
                .size(22.dp)
                .clip(RoundedCornerShape(Radii.sm))
                .background(if (checked) PantopusColors.primary600 else PantopusColors.appSurface)
                .border(1.5.dp, if (checked) PantopusColors.primary600 else PantopusColors.appBorderStrong, RoundedCornerShape(Radii.sm)),
        contentAlignment = Alignment.Center,
    ) {
        if (checked) PantopusIconImage(PantopusIcon.Check, null, size = 14.dp, tint = PantopusColors.appTextInverse)
    }
}

/** "★ 4.8 (12) · Licensed · about 2.5 mi": only what the server sent. */
@Composable
private fun CandidateFacts(business: DispatchCandidateDto) {
    val facts =
        listOfNotNull(
            businessFacts(business.rating, business.reviewCount, business.licenseVerified),
            business.distanceText?.takeIf { it.isNotBlank() },
        )
    if (facts.isEmpty()) return
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        if (business.licenseVerified == true) PantopusIconImage(PantopusIcon.BadgeCheck, null, size = 13.dp, tint = PantopusColors.success)
        Text(facts.joinToString(" · "), fontSize = 12.5.sp, color = PantopusColors.appTextSecondary)
    }
}

/** "You paid them $180.00 · Gutter cleaning". */
private fun paidBeforeLine(business: DispatchCandidateDto): String? {
    val paid = business.paidBefore ?: return null
    val amount = paid.lastPaidText?.takeIf { it.isNotBlank() } ?: return null
    return listOfNotNull("You paid them $amount", paid.jobTitle?.takeIf { it.isNotBlank() }).joinToString(" · ")
}

/** Nobody to suggest: the server's calm ask, ready for Pulse (D2-INV-4); never an empty list. */
@Composable
private fun FallbackCard(
    text: String,
    onPostAsk: ((String) -> Unit)?,
    onPostTask: (() -> Unit)?,
) {
    Column(
        modifier = Modifier.fillMaxWidth().placeSurface().padding(14.dp).testTag("dispatchAsk.fallback"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        SectionTitle("Ask people near you")
        Text(
            "No business here can take this one yet. You can post it as an ask instead:",
            fontSize = 14.sp,
            color = PantopusColors.appTextSecondary,
        )
        Text(text, fontSize = 15.sp, lineHeight = 21.sp, color = PantopusColors.appText)
        onPostAsk?.let { post ->
            PrimaryButton(
                title = "Post this ask",
                onClick = { post(text) },
                modifier = Modifier.fillMaxWidth().testTag("dispatchAsk.fallback.post"),
            )
        }
        onPostTask?.let { PostTaskRow(it) }
    }
}

@Composable
private fun PostTaskRow(onPostTask: () -> Unit) {
    Text(
        "Want to pay someone for it? Post a task and people nearby send offers.",
        fontSize = 14.sp,
        color = PantopusColors.appTextSecondary,
        modifier = Modifier.padding(top = Spacing.s1),
    )
    GhostButton(
        title = "Post a task",
        onClick = onPostTask,
        modifier = Modifier.fillMaxWidth().testTag("dispatchAsk.fallback.postTask"),
    )
}

@Composable
private fun SectionTitle(text: String) {
    Text(
        text,
        fontSize = 17.sp,
        fontWeight = FontWeight.SemiBold,
        color = PantopusColors.appText,
        modifier = Modifier.semantics { heading() },
    )
}

@Composable
internal fun PrivacyLine(text: String) {
    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.Top) {
        PantopusIconImage(
            PantopusIcon.Lock,
            null,
            size = 13.dp,
            tint = PantopusColors.appTextMuted,
            modifier = Modifier.padding(top = 2.dp),
        )
        Text(text, fontSize = 12.5.sp, lineHeight = 17.sp, color = PantopusColors.appTextSecondary)
    }
}
