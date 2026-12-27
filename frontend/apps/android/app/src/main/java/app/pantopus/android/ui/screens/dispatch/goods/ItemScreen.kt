package app.pantopus.android.ui.screens.dispatch.goods

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.dispatch.DispatchWindowDto
import app.pantopus.android.data.api.models.dispatch.ItemCardDto
import app.pantopus.android.data.api.models.dispatch.ItemDispatchDto
import app.pantopus.android.data.api.models.dispatch.OfferDto
import app.pantopus.android.data.dispatch.GoodsRepository
import app.pantopus.android.ui.components.EmptyState
import app.pantopus.android.ui.components.ErrorState
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.StatusChip
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.components.ToastHost
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.deals.items.PrivateThingLabel
import app.pantopus.android.ui.screens.deals.items.PrivateThingNotice
import app.pantopus.android.ui.screens.deals.items.PrivateThingParts
import app.pantopus.android.ui.screens.deals.items.PrivateThingRoutes
import app.pantopus.android.ui.screens.deals.items.privateThingsOn
import app.pantopus.android.ui.screens.dispatch.AccessChip
import app.pantopus.android.ui.screens.dispatch.DetailRow
import app.pantopus.android.ui.screens.dispatch.DispatchPhotoRow
import app.pantopus.android.ui.screens.dispatch.DispatchServerPhotos
import app.pantopus.android.ui.screens.dispatch.IconLine
import app.pantopus.android.ui.screens.dispatch.PaymentLines
import app.pantopus.android.ui.screens.dispatch.PrivacyLine
import app.pantopus.android.ui.screens.dispatch.addressText
import app.pantopus.android.ui.screens.dispatch.rememberDispatchPhotoPicker
import app.pantopus.android.ui.screens.dispatch.statusVariant
import app.pantopus.android.ui.screens.dispatch.windowText
import app.pantopus.android.ui.screens.place.components.placeSurface
import app.pantopus.android.ui.screens.place.detail.TodayHairline
import app.pantopus.android.ui.screens.settings.payments.StripePaymentSheets
import app.pantopus.android.ui.screens.shared.content_detail.ContentDetailTopBar
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import coil.compose.AsyncImage
import com.stripe.android.paymentsheet.rememberPaymentSheet

private const val ROLE_OWNER = "requester"
private const val ROLE_PROSPECT = "invited"
private const val ROLE_RELEASED = "released"
private const val ROLE_TAKER = "fulfiller"
private const val STATUS_SCHEDULED = "scheduled"

/** Problem kinds a person may report, in the order offered. */
private val PROBLEMS =
    listOf(
        "not_as_described" to "Not as described",
        "no_show" to "No show",
        "damaged" to "Damaged",
        "not_returned" to "Not returned",
        "other" to "Something else",
    )

/** One item (or a want) on the dispatch engine (Track A 2C); [onOpenItem] opens a match. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
@Suppress("CyclomaticComplexMethod") // one branch for each side of it
fun ItemScreen(
    onBack: () -> Unit,
    onOpenItem: (String) -> Unit,
    onAskPeople: ((prompt: String) -> Unit)? = null,
    /** What the deal agent adds to a private match; nothing of it is drawn while that is off. */
    privates: PrivateThingRoutes? = null,
    /** A quiet heads-up as the start of a search with terms (45B); null while it is off. */
    onHandle: (() -> Unit)? = null,
    viewModel: ItemViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val toast = remember { ToastController() }
    val context = LocalContext.current
    val item = ui.item
    // Things rented out or lent stay on their own pages as they are.
    val forMatch = privates?.takeIf { item?.canBePrivate == true }
    val inPlace = forMatch != null && privateThingsOn()
    SideEffect { viewModel.saysRefusalsInPlace = inPlace }
    val paymentSheet = rememberPaymentSheet { result -> viewModel.onCheckoutOutcome(StripePaymentSheets.checkoutOutcome(result)) }
    LifecycleResumeEffect(Unit) {
        viewModel.load()
        onPauseOrDispose { }
    }
    LaunchedEffect(viewModel) {
        viewModel.events.collect { event ->
            when (event) {
                is ItemEvent.Notice -> toast.show(event.message)
                is ItemEvent.PresentHold ->
                    paymentSheet.presentWithPaymentIntent(
                        paymentIntentClientSecret = event.sheet.clientSecret.orEmpty(),
                        configuration =
                            StripePaymentSheets.paymentConfiguration(
                                context = context,
                                customerId = event.sheet.customerId,
                                ephemeralKey = event.sheet.ephemeralKey,
                                publishableKey = event.sheet.publishableKey,
                            ),
                    )
            }
        }
    }
    Box(modifier = Modifier.fillMaxSize().background(PantopusColors.appBg).testTag("item")) {
        Column(modifier = Modifier.fillMaxSize()) {
            ContentDetailTopBar(title = if (item?.scope?.side == ItemViewModel.SIDE_WANT) "Looking for" else "Item", onBack = onBack)
            when {
                ui.gone ->
                    EmptyState(
                        icon = PantopusIcon.Info,
                        headline = "This isn't here",
                        subcopy = "It may have closed, or it isn't yours to see.",
                        ctaTitle = "Back",
                        onCta = onBack,
                    )
                item == null && ui.error != null -> ErrorState(message = ui.error.orEmpty(), onRetry = viewModel::load)
                item == null ->
                    Column(Modifier.padding(Spacing.s4)) {
                        Shimmer(width = 328.dp, height = 220.dp, cornerRadius = Radii.lg, modifier = Modifier.fillMaxWidth())
                    }
                else ->
                    Box(Modifier.fillMaxSize().verticalScroll(rememberScrollState()), contentAlignment = Alignment.TopCenter) {
                        Column(
                            modifier = Modifier.widthIn(max = 760.dp).fillMaxWidth().padding(Spacing.s4),
                            verticalArrangement = Arrangement.spacedBy(Spacing.s3),
                        ) {
                            if (item.scope?.side == ItemViewModel.SIDE_WANT) {
                                WantBody(item, ui, viewModel, onOpenItem, onAskPeople, onHandle)
                            } else {
                                val own = item.viewerRole == ROLE_OWNER
                                val changeable = item.status in CHANGEABLE
                                if (own && changeable) PrivateThingNotice(forMatch)
                                ItemHeader(item)
                                PrivateThingParts(forMatch, own, changeable, changed = ui.offerProblem)
                                when (item.viewerRole) {
                                    ROLE_OWNER -> OwnerBody(item, ui, viewModel)
                                    ROLE_PROSPECT -> ProspectBody(item, ui, viewModel)
                                    ROLE_TAKER -> TakerBody(item, ui, viewModel)
                                    ROLE_RELEASED -> ReleasedNote(item)
                                }
                            }
                            Spacer(Modifier.height(Spacing.s10))
                        }
                    }
            }
        }
        ToastHost(controller = toast)
    }
    ui.approving?.let { offer -> ApproveSheet(offer, ui, viewModel) }
    ui.sheet?.let { sheet -> StepSheet(sheet, ui, viewModel) }
}

/** Only something sold or given away can be a private match. */
private val ItemDispatchDto.canBePrivate: Boolean
    get() = routeMode == GoodsRepository.MODE_SALE || routeMode == GoodsRepository.MODE_FREE

/** Photos, what it is, the terms in the server's words, where (the area only), the owner's words and facts. */
@Composable
private fun ItemHeader(item: ItemDispatchDto) {
    val specs = item.scope?.itemSpecs
    DispatchServerPhotos(specs?.photos.orEmpty())
    if (item.canBePrivate) PrivateThingLabel()
    Text(
        specs?.title.orEmpty(),
        fontSize = 22.sp,
        fontWeight = FontWeight.Bold,
        color = PantopusColors.appText,
        modifier = Modifier.semantics { heading() },
    )
    item.statusText?.takeIf { it.isNotBlank() }?.let { StatusChip(it, statusVariant(item.status)) }
    val terms =
        listOfNotNull(
            item.priceText?.takeIf { it.isNotBlank() },
            item.depositText?.takeIf { it.isNotBlank() }?.let(::depositWords),
            item.maxDays?.let { if (it == 1) "up to 1 day" else "up to $it days" }.takeIf { item.routeMode != GoodsRepository.MODE_SALE },
        )
    if (terms.isNotEmpty()) {
        Text(
            terms.joinToString(" · "),
            fontSize = 17.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.appText,
        )
    }
    val where = listOfNotNull(item.areaLabel, item.distanceText).filter { it.isNotBlank() }
    if (where.isNotEmpty()) IconLine(PantopusIcon.MapPin, where.joinToString(" · "))
    specs?.condition?.takeIf { it.isNotBlank() }?.let {
        IconLine(PantopusIcon.Tag, it.replace('_', ' ').replaceFirstChar { c -> c.uppercase() })
    }
    specs?.description?.takeIf { it.isNotBlank() }?.let { Text(it, fontSize = 15.sp, lineHeight = 21.sp, color = PantopusColors.appText) }
    val facts = specs?.facts.orEmpty().filter { !it.label.isNullOrBlank() && !it.value.isNullOrBlank() }
    if (facts.isNotEmpty()) {
        Column(modifier = Modifier.fillMaxWidth().placeSurface().padding(horizontal = 14.dp)) {
            facts.forEachIndexed { i, f ->
                if (i > 0) TodayHairline()
                DetailRow(f.label.orEmpty(), f.value.orEmpty())
            }
        }
    }
}

// ─── The owner ────────────────────────────────────────────────────

@Composable
private fun OwnerBody(
    item: ItemDispatchDto,
    ui: ItemUi,
    viewModel: ItemViewModel,
) {
    val offers = item.offers.orEmpty().filter { !it.id.isNullOrBlank() }
    if (offers.isNotEmpty()) {
        SectionTitle("Offers")
        offers.forEach { offer -> OwnerOffer(offer, item, ui.busy, viewModel) }
    } else if (item.status in setOf("routing", "offers_ready") && item.pendingApproval == null) {
        Note("It's up. People nearby who are looking for one are told privately; offers show here.")
    }
    item.pendingApproval?.payBy?.let { Note("Approved. Waiting for their payment.") }
    Booked(item)
    PaymentLines(item.payments.orEmpty())
    val a = item.actions
    if (a?.handedOff == true) {
        PrimaryButton(
            title = "I handed it over",
            onClick = viewModel::handedOff,
            isLoading = ui.busy,
            modifier = Modifier.fillMaxWidth().testTag("item.handedOff"),
        )
    }
    if (a?.confirmReturn == true) {
        PrimaryButton(
            title = "Returned fine",
            onClick = viewModel::returnConfirmed,
            isLoading = ui.busy,
            modifier = Modifier.fillMaxWidth().testTag("item.returnConfirmed"),
        )
    }
    if (a?.proposeDeposit == true) {
        item.rental?.deposit?.proposal?.let { asked ->
            Text(
                "You asked to keep ${asked.keptText}${asked.backText?.let { "; $it goes back" }.orEmpty()}. Waiting for their answer.",
                fontSize = 14.sp,
                color = PantopusColors.appText,
                modifier = Modifier.testTag("goods.depositAsked"),
            )
        }
        GhostButton(
            title = "Keep part of the deposit",
            onClick = { viewModel.openSheet(ItemSheet.KeepDeposit) },
            modifier = Modifier.fillMaxWidth(),
        )
    }
    Problems(item, ui, viewModel)
    if (a?.refund == true) {
        GhostButton(
            title = "Refund in full",
            onClick = viewModel::refund,
            isLoading = ui.busy,
            modifier = Modifier.fillMaxWidth().testTag("item.refund"),
        )
    }
    if (a?.unpublish == true) {
        GhostButton(
            title = "Take it down",
            onClick = viewModel::takeDown,
            isEnabled = !ui.busy,
            modifier = Modifier.fillMaxWidth().testTag("item.takeDown"),
        )
    }
    // Still up and taking offers, "Take it down" is the way out; calling it off is for a booked hand-over.
    if (a?.cancel == true && a.unpublish != true) {
        CallOffButton("Call it off and put it back up", item.cancelNote, enabled = !ui.busy) { viewModel.cancel(relist = true) }
    }
}

@Composable
private fun OwnerOffer(
    offer: OfferDto,
    item: ItemDispatchDto,
    busy: Boolean,
    viewModel: ItemViewModel,
) {
    Column(
        modifier = Modifier.fillMaxWidth().placeSurface().padding(14.dp).testTag("item.offer"),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Text(
            listOfNotNull(offer.amountText, offer.depositText?.let(::depositWords)).joinToString(" · ").ifEmpty { "Free" },
            fontSize = 18.sp,
            fontWeight = FontWeight.Bold,
            color = PantopusColors.appText,
        )
        windowText(offer.window)?.let { IconLine(PantopusIcon.CalendarDays, it) }
        val from =
            listOfNotNull(
                "Verified resident".takeIf { offer.from?.verifiedResident == true },
                offer.from?.distanceText,
            ).joinToString(
                " · ",
            )
        if (from.isNotBlank()) IconLine(PantopusIcon.ShieldCheck, from)
        // What reaches the owner after Pantopus's fee: the server's amount, with its words.
        offer.youGetText?.takeIf { it.isNotBlank() }?.let {
            Text(if (it.startsWith("You get")) it else "You get $it", fontSize = 13.sp, color = PantopusColors.appTextSecondary)
        }
        offer.stateText?.takeIf { it.isNotBlank() && offer.state != "waiting" }?.let {
            Text(it, fontSize = 13.sp, color = PantopusColors.appTextSecondary)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            if (offer.can?.approve == true || item.actions?.approveOffer == true && offer.state == "waiting") {
                PrimaryButton(
                    title = "Approve",
                    onClick = { viewModel.openApprove(offer) },
                    isEnabled = !busy,
                    modifier = Modifier.weight(1f).testTag("item.offer.approve"),
                )
            }
            if (offer.can?.decline == true) {
                GhostButton(
                    title = "Pass",
                    onClick = { viewModel.decline(offer) },
                    isEnabled = !busy,
                    modifier = Modifier.weight(1f).testTag("item.offer.pass"),
                )
            }
        }
    }
}

// ─── A person nearby ──────────────────────────────────────────────

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ProspectBody(
    item: ItemDispatchDto,
    ui: ItemUi,
    viewModel: ItemViewModel,
) {
    item.myOffer?.let { MyOffer(it, item, ui, viewModel) }
    if (item.actions?.offer == true) {
        SectionTitle("Ask something")
        PantopusTextField(
            label = "Your question",
            value = ui.question,
            onValueChange = viewModel::setQuestion,
            fieldTestTag = "item.question",
            modifier = Modifier.fillMaxWidth(),
        )
        GhostButton(
            title = "Ask",
            onClick = viewModel::ask,
            isEnabled = !ui.busy && ui.question.isNotBlank(),
            modifier = Modifier.fillMaxWidth().testTag("item.ask"),
        )
        ui.answer?.let {
            Text(it, fontSize = 14.sp, lineHeight = 20.sp, color = PantopusColors.appText, modifier = Modifier.testTag("item.answer"))
        }
        OfferTitle(ui, viewModel)
        if (ui.slots.isNotEmpty()) {
            Text("Pickup time", fontSize = 13.sp, color = PantopusColors.appTextSecondary)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                ui.slots.forEachIndexed { i, slot ->
                    AccessChip(windowText(slot) ?: "Time ${i + 1}", ui.slot == slot, "item.slot.$i") { viewModel.setSlot(slot) }
                }
            }
        }
        when (item.routeMode) {
            GoodsRepository.MODE_SALE ->
                PantopusTextField(
                    label = "Your offer (dollars)",
                    value = ui.amount,
                    onValueChange = viewModel::setAmount,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                    fieldTestTag = "item.amount",
                    modifier = Modifier.fillMaxWidth(),
                )
            GoodsRepository.MODE_RENT, GoodsRepository.MODE_BORROW -> {
                Text("For how long", fontSize = 13.sp, color = PantopusColors.appTextSecondary)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                    for (d in 1..(item.maxDays ?: 1)) {
                        AccessChip(if (d == 1) "1 day" else "$d days", ui.days == d, "item.days.$d") { viewModel.setDays(d) }
                    }
                }
            }
        }
        ui.offerProblem?.let {
            DealCard(
                it.title,
                "${it.line} What you typed is still here. Nothing was sent.",
                Modifier.testTag("item.offer.problem"),
                tone = DealTone.Warn,
                live = true,
            )
        }
        PrimaryButton(
            title =
                if (item.routeMode == GoodsRepository.MODE_FREE || item.routeMode == GoodsRepository.MODE_BORROW) {
                    "Ask for it"
                } else {
                    "Send offer"
                },
            onClick = viewModel::offer,
            isLoading = ui.busy,
            modifier = Modifier.fillMaxWidth().testTag("item.offer.send"),
        )
        PrivacyLine("The owner sees that you're a verified resident and roughly how far away, not your name, until a pickup is booked.")
    }
}

/** Where the form for an offer begins. From a search the page opens right here. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun OfferTitle(
    ui: ItemUi,
    viewModel: ItemViewModel,
) {
    val place = remember { BringIntoViewRequester() }
    LaunchedEffect(ui.startsAtOffer) {
        if (!ui.startsAtOffer) return@LaunchedEffect
        // The form's own rows are laid out first, so that it comes up with its button.
        withFrameNanos {}
        withFrameNanos {}
        place.bringIntoView(Rect(0f, 0f, 1f, FORM_HEIGHT))
        viewModel.atOffer()
    }
    Box(Modifier.bringIntoViewRequester(place)) { SectionTitle("Make an offer") }
}

/** Nothing is booked yet. */
private val CHANGEABLE = setOf("drafting", "routing", "offers_ready")

/** About as tall as the form is, in pixels: what should show below its title. */
private const val FORM_HEIGHT = 1100f

@Composable
private fun MyOffer(
    offer: OfferDto,
    item: ItemDispatchDto,
    ui: ItemUi,
    viewModel: ItemViewModel,
) {
    Column(
        modifier = Modifier.fillMaxWidth().placeSurface().padding(14.dp).testTag("item.myOffer"),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Text("Your offer", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
        Text(listOfNotNull(offer.amountText, offer.stateText).joinToString(" · "), fontSize = 14.sp, color = PantopusColors.appText)
        windowText(offer.window)?.let { IconLine(PantopusIcon.CalendarDays, it) }
        offer.message?.takeIf { it.isNotBlank() }?.let { Text(it, fontSize = 13.sp, color = PantopusColors.appTextSecondary) }
        val toPay = item.toPay.orEmpty().mapNotNull { it.amountText }
        if (toPay.isNotEmpty()) {
            Text(
                "To hold on your card: ${toPay.joinToString(" + ")}",
                fontSize = 13.sp,
                color = PantopusColors.appTextSecondary,
            )
        }
        if (offer.can?.pay == true || item.actions?.pay == true) {
            PrimaryButton(
                title = "Pay to book it",
                onClick = viewModel::pay,
                isLoading = ui.busy,
                modifier = Modifier.fillMaxWidth().testTag("item.pay"),
            )
            Text("It's held on your card and taken only when you have it.", fontSize = 12.5.sp, color = PantopusColors.appTextSecondary)
        }
        if (offer.can?.withdraw == true) {
            GhostButton(
                title = "Take my offer back",
                onClick = viewModel::withdraw,
                isEnabled = !ui.busy,
                modifier = Modifier.fillMaxWidth().testTag("item.withdraw"),
            )
        }
    }
}

// ─── The person collecting ────────────────────────────────────────

@Composable
private fun TakerBody(
    item: ItemDispatchDto,
    ui: ItemUi,
    viewModel: ItemViewModel,
) {
    Booked(item)
    PaymentLines(item.payments.orEmpty())
    val a = item.actions
    val rental = item.routeMode == GoodsRepository.MODE_RENT || item.routeMode == GoodsRepository.MODE_BORROW
    if (a?.pickedUp == true) {
        PrimaryButton(
            title = "I have it",
            onClick = { if (rental) viewModel.openSheet(ItemSheet.PickedUp) else viewModel.pickedUp() },
            isEnabled = !ui.busy,
            modifier = Modifier.fillMaxWidth().testTag("item.pickedUp"),
        )
    }
    if (a?.returned == true) {
        PrimaryButton(
            title = "I returned it",
            onClick = { viewModel.openSheet(ItemSheet.Returned) },
            isEnabled = !ui.busy,
            modifier = Modifier.fillMaxWidth().testTag("item.returned"),
        )
    }
    item.rental?.deposit?.proposal?.takeIf { a?.answerDeposit == true }?.let { proposal ->
        Note(
            listOfNotNull(
                "The owner proposes to keep ${proposal.keptText}",
                proposal.backText?.let { "and give back $it" },
            ).joinToString(" ") + ".",
        )
        proposal.notes?.takeIf { it.isNotBlank() }?.let { Text(it, fontSize = 14.sp, color = PantopusColors.appText) }
        DispatchServerPhotos(proposal.media.orEmpty())
        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            PrimaryButton(
                title = "Agree",
                onClick = { viewModel.answerDeposit(true) },
                isEnabled = !ui.busy,
                modifier = Modifier.weight(1f),
            )
            GhostButton(
                title = "Ask the team",
                onClick = { viewModel.answerDeposit(false) },
                isEnabled = !ui.busy,
                modifier = Modifier.weight(1f),
            )
        }
    }
    if (a?.pickupRun == true) {
        GhostButton(
            title = "Ask a helper to collect it",
            onClick = viewModel::pickupRun,
            isEnabled = !ui.busy,
            modifier = Modifier.fillMaxWidth().testTag("item.pickupRun"),
        )
    }
    Problems(item, ui, viewModel)
    if (a?.cancel == true) {
        CallOffButton("Call it off", item.cancelNote, enabled = !ui.busy, modifier = Modifier.testTag("item.cancel")) {
            viewModel.cancel(relist = false)
        }
    }
}

/** A booking that was called off can't be taken back, so it is asked first. `note`: what happens to the money. */
@Composable
private fun CallOffButton(
    title: String,
    note: String?,
    enabled: Boolean,
    modifier: Modifier = Modifier,
    onCallOff: () -> Unit,
) {
    var asking by remember { mutableStateOf(false) }
    GhostButton(title = title, onClick = { asking = true }, isEnabled = enabled, modifier = modifier.fillMaxWidth())
    if (asking) {
        AlertDialog(
            onDismissRequest = { asking = false },
            title = { Text("Call it off?") },
            text = note?.let { { Text(it) } },
            confirmButton = {
                TextButton(onClick = {
                    asking = false
                    onCallOff()
                }) { Text("Call it off", color = PantopusColors.error) }
            },
            dismissButton = { TextButton(onClick = { asking = false }) { Text("Keep it") } },
        )
    }
}

/** The booking: the other person, the pickup time, when the address opens, and the address inside its window. */
@Composable
private fun Booked(item: ItemDispatchDto) {
    val rows =
        listOf(
            "With" to item.otherParty?.name,
            "Pickup" to (windowText(item.pickup?.window) ?: windowText(item.scheduledWindow)),
            "Back by" to item.rental?.returnDueAt?.let { windowText(DispatchWindowDto(startAt = it)) },
            "Address" to addressText(item.address),
            "Note" to item.access?.instructions,
        ).mapNotNull { (k, v) -> v?.takeIf { it.isNotBlank() }?.let { k to it } }
    if (rows.isNotEmpty()) {
        Column(modifier = Modifier.fillMaxWidth().placeSurface().padding(horizontal = 14.dp).testTag("item.booked")) {
            rows.forEachIndexed { i, (k, v) ->
                if (i > 0) TodayHairline()
                DetailRow(k, v)
            }
        }
    }
    val unlocks = item.pickup?.unlocksAt
    // Only before the pickup: once it's handed over the address stays closed, so "shows from" would be wrong.
    val beforePickup = item.viewerRole == ROLE_TAKER && item.status == STATUS_SCHEDULED
    if (beforePickup && item.address == null && unlocks != null) {
        Note("The address shows here from ${windowText(DispatchWindowDto(startAt = unlocks))}.")
    }
}

/** "There's a problem", and ending one between the two people. */
@Composable
private fun Problems(
    item: ItemDispatchDto,
    ui: ItemUi,
    viewModel: ItemViewModel,
) {
    val a = item.actions ?: return
    if (a.resolveSorted == true) {
        GhostButton(
            title = "It's fine after all",
            onClick = { viewModel.resolve(ItemViewModel.OUTCOME_SORTED) },
            isEnabled = !ui.busy,
            modifier = Modifier.fillMaxWidth(),
        )
    }
    if (a.resolveGiveBack == true) {
        GhostButton(
            title = "Call it off and give the money back",
            onClick = { viewModel.resolve(ItemViewModel.OUTCOME_GIVE_BACK) },
            isEnabled = !ui.busy,
            modifier = Modifier.fillMaxWidth(),
        )
    }
    if (a.attention == true) {
        GhostButton(
            title = "There's a problem",
            onClick = { viewModel.openSheet(ItemSheet.Problem) },
            isEnabled = !ui.busy,
            modifier = Modifier.fillMaxWidth().testTag("item.problem"),
        )
    }
}

@Composable
private fun ReleasedNote(item: ItemDispatchDto) =
    Note(
        item.myOffer?.message?.takeIf { it.isNotBlank() } ?: "This one went to someone else. Thanks for asking.",
    )

// ─── A want ───────────────────────────────────────────────────────

@Composable
private fun WantBody(
    item: ItemDispatchDto,
    ui: ItemUi,
    viewModel: ItemViewModel,
    onOpenItem: (String) -> Unit,
    onAskPeople: ((prompt: String) -> Unit)?,
    /** "Let Pantopus handle it"; null while it is off. */
    onHandle: (() -> Unit)?,
) {
    Text(item.scope?.itemWant?.query.orEmpty(), fontSize = 22.sp, fontWeight = FontWeight.Bold, color = PantopusColors.appText)
    item.statusText?.takeIf { it.isNotBlank() }?.let { StatusChip(it, statusVariant(item.status)) }
    MatchList(ui.matches, onOpenItem)
    if (ui.matches.isEmpty()) ui.watchOffer?.sentence?.takeIf { it.isNotBlank() }?.let { Note(it) }
    AskPeopleDoor(ui, onAskPeople)
    HeadsUpDoor(item, onHandle)
    when (item.watch?.state) {
        // The server's own sentence already says it while nothing is up; this line is for when there are matches.
        "watching" -> if (ui.matches.isNotEmpty()) Note("Watching quietly. We'll tell you when another comes up.")
        "found" -> Note("Found one.")
    }
    if (item.actions?.watch == true) {
        PrimaryButton(
            title = "Let me know",
            onClick = viewModel::watch,
            isLoading = ui.busy,
            modifier = Modifier.fillMaxWidth().testTag("item.watch"),
        )
    }
    if (item.actions?.unwatch == true) {
        GhostButton(
            title = "Stop watching",
            onClick = viewModel::unwatch,
            isEnabled = !ui.busy,
            modifier = Modifier.fillMaxWidth().testTag("item.unwatch"),
        )
    }
}

private val List<String>?.isToBorrow: Boolean
    get() = !isNullOrEmpty() && none { it == GoodsRepository.MODE_SALE || it == GoodsRepository.MODE_FREE }

/** It stays a quiet heads-up until its owner opens the sheet and turns the search on. Not for borrowing or renting. */
@Composable
private fun HeadsUpDoor(
    item: ItemDispatchDto,
    onHandle: (() -> Unit)?,
) {
    if (onHandle == null || item.watch?.state != "watching" || item.scope?.itemWant?.modes.isToBorrow) return
    DealCard(
        "Let Pantopus handle it",
        "Say what it must have and by when. I look among listings too. You make every offer.",
        Modifier.testTag("item.handleIt"),
        tone = DealTone.Info,
        onClick = onHandle,
    )
}

/** A borrow want with nothing up: ask the people near you who lend, privately (a count, never names). */
@Composable
private fun AskPeopleDoor(
    ui: ItemUi,
    onAskPeople: ((prompt: String) -> Unit)?,
) {
    val ask = ui.askPeople ?: return
    val words = ask.prompt?.takeIf { it.isNotBlank() } ?: return
    val count = ask.eligibleCount ?: 0
    if (onAskPeople == null || ui.matches.isNotEmpty() || count <= 0) return
    Note("$count people near you lend things like this. Ask them privately; it's free, and the first who can, helps.")
    GhostButton(
        title = "Ask people who lend",
        onClick = { onAskPeople(words) },
        modifier = Modifier.fillMaxWidth().testTag("item.askPeople"),
    )
}

/** Items that match, each opening its page: never a board, and never a "0 results" (the caller says the calm line). */
@Composable
internal fun MatchList(
    matches: List<ItemCardDto>,
    onOpenItem: (String) -> Unit,
) {
    val shown = matches.filter { !it.dispatchId.isNullOrBlank() && !it.title.isNullOrBlank() }
    if (shown.isEmpty()) return
    Column(modifier = Modifier.fillMaxWidth().placeSurface().padding(horizontal = 14.dp).testTag("item.matches")) {
        shown.forEachIndexed { i, card ->
            if (i > 0) TodayHairline()
            Row(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .heightIn(min = 64.dp)
                        .clickable(role = Role.Button) { onOpenItem(card.dispatchId.orEmpty()) }
                        .padding(vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                card.photos?.firstOrNull()?.url?.let { url ->
                    AsyncImage(
                        model = url,
                        contentDescription = null,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier.heightIn(min = 52.dp, max = 52.dp).widthIn(min = 52.dp, max = 52.dp),
                    )
                }
                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(card.title.orEmpty(), fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
                    Text(
                        listOfNotNull(card.priceText, card.areaLabel, card.distanceText).filter { it.isNotBlank() }.joinToString(" · "),
                        fontSize = 12.5.sp,
                        color = PantopusColors.appTextSecondary,
                    )
                }
            }
        }
    }
}

// ─── Sheets ───────────────────────────────────────────────────────

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
private fun ApproveSheet(
    offer: OfferDto,
    ui: ItemUi,
    viewModel: ItemViewModel,
) {
    ItemSheetFrame(onDismiss = viewModel::closeApprove, tag = "item.approveSheet") {
        Text("Approve ${offer.amountText ?: "this offer"}", fontSize = 18.sp, fontWeight = FontWeight.Bold, color = PantopusColors.appText)
        windowText(offer.window)?.let { IconLine(PantopusIcon.CalendarDays, it) }
        Text("How will they get it?", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            AccessChip("On the porch", ui.accessKind == ItemUi.ACCESS_PORCH, "item.access.porch") {
                viewModel.setAccessKind(ItemUi.ACCESS_PORCH)
            }
            AccessChip("I'll be home", ui.accessKind == ItemUi.ACCESS_PERSON, "item.access.person") {
                viewModel.setAccessKind(ItemUi.ACCESS_PERSON)
            }
        }
        PantopusTextField(
            label = "Note for them (optional)",
            value = ui.accessNote,
            onValueChange = viewModel::setAccessNote,
            minLines = 2,
            modifier = Modifier.fillMaxWidth(),
        )
        PrimaryButton(
            title = "Approve",
            onClick = viewModel::approve,
            isLoading = ui.busy,
            modifier = Modifier.fillMaxWidth().testTag("item.approveSheet.approve"),
        )
        PrivacyLine("Your address and note show to them only once it's paid, from shortly before the pickup until just after.")
    }
}

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
private fun StepSheet(
    sheet: ItemSheet,
    ui: ItemUi,
    viewModel: ItemViewModel,
) {
    val photos by viewModel.photos.photos.collectAsStateWithLifecycle()
    val pick = rememberDispatchPhotoPicker(viewModel.photos::add)
    ItemSheetFrame(onDismiss = viewModel::closeSheet, tag = "item.stepSheet") {
        Text(
            when (sheet) {
                ItemSheet.PickedUp -> "You have it"
                ItemSheet.Returned -> "You returned it"
                ItemSheet.Problem -> "What's wrong?"
                ItemSheet.KeepDeposit -> "Keep part of the deposit"
            },
            fontSize = 18.sp,
            fontWeight = FontWeight.Bold,
            color = PantopusColors.appText,
        )
        if (sheet == ItemSheet.Problem) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                PROBLEMS.forEach { (k, label) ->
                    AccessChip(label, ui.attentionKind == k, "item.problem.$k") { viewModel.setAttentionKind(k) }
                }
            }
        }
        if (sheet == ItemSheet.KeepDeposit) {
            PantopusTextField(
                label = "Keep (dollars)",
                value = ui.keep,
                onValueChange = viewModel::setKeep,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                modifier = Modifier.fillMaxWidth(),
            )
        }
        if (sheet != ItemSheet.Problem) {
            Text(
                when {
                    sheet == ItemSheet.KeepDeposit -> "Add photos of the damage."
                    sheet.needsPhoto -> "Add at least one photo of how it looks. Photos of its condition protect you both."
                    else -> "Photos of its condition protect you both."
                },
                fontSize = 13.sp,
                color = PantopusColors.appTextSecondary,
            )
            DispatchPhotoRow(photos, onAdd = pick, onRemove = viewModel.photos::remove, onRetry = viewModel.photos::retry)
        }
        PantopusTextField(
            label = "Note (optional)",
            value = ui.notes,
            onValueChange = viewModel::setNotes,
            minLines = 2,
            modifier = Modifier.fillMaxWidth(),
        )
        ui.sheetError?.let {
            Text(
                it,
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.error,
                modifier = Modifier.testTag("item.stepSheet.error"),
            )
        }
        PrimaryButton(
            title = "Send",
            onClick = viewModel::sendSheet,
            isLoading = ui.busy,
            // Waits for a photo where one is needed, so a tap is never refused without a word.
            isEnabled = !(sheet.needsPhoto && photos.isEmpty()),
            modifier = Modifier.fillMaxWidth().testTag("item.stepSheet.send"),
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ItemSheetFrame(
    onDismiss: () -> Unit,
    tag: String,
    content: @Composable ColumnScope.() -> Unit,
) {
    ModalBottomSheet(
        modifier = Modifier.sheetKeyboardRules(),
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = PantopusColors.appBg,
    ) {
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .imePadding()
                    .navigationBarsPadding()
                    .padding(horizontal = Spacing.s4)
                    .padding(bottom = Spacing.s5)
                    .testTag(tag),
            verticalArrangement = Arrangement.spacedBy(Spacing.s3),
            content = content,
        )
    }
}

@Composable
private fun SectionTitle(text: String) =
    Text(
        text,
        fontSize = 17.sp,
        fontWeight = FontWeight.SemiBold,
        color = PantopusColors.appText,
        modifier = Modifier.padding(top = Spacing.s2).semantics { heading() },
    )

@Composable
private fun Note(text: String) =
    Text(
        text,
        fontSize = 14.sp,
        lineHeight = 20.sp,
        color = PantopusColors.appTextSecondary,
        modifier = Modifier.fillMaxWidth().placeSurface().padding(14.dp),
    )

/** The server's deposit text, which may already say what it is ("$50.00 deposit, given back on return"). */
private fun depositWords(text: String): String = if (text.contains("deposit", ignoreCase = true)) text else "$text deposit"
