@file:Suppress("PackageNaming", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.compose.listing

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import app.pantopus.android.data.api.models.deals.AudienceBlockedDto
import app.pantopus.android.data.api.models.deals.AudienceDto
import app.pantopus.android.data.api.models.deals.BlockedButtonDto
import app.pantopus.android.data.api.models.deals.DealProblemDto
import app.pantopus.android.data.api.models.deals.LabeledValueDto
import app.pantopus.android.data.api.models.deals.PrivatePreviewDto
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.components.CareTextAction
import app.pantopus.android.ui.screens.deals.AudienceLabel
import app.pantopus.android.ui.screens.deals.ChoiceKind
import app.pantopus.android.ui.screens.deals.ChoiceRow
import app.pantopus.android.ui.screens.deals.DealAction
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealChoice
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealHeading
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealProblem
import app.pantopus.android.ui.screens.deals.DealRows
import app.pantopus.android.ui.screens.deals.DealRowsCard
import app.pantopus.android.ui.screens.deals.DealSaid
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.deals.DollarsRow
import app.pantopus.android.ui.screens.deals.SumLine
import app.pantopus.android.ui.screens.deals.ThingPhoto
import app.pantopus.android.ui.screens.deals.items.PickupFields
import app.pantopus.android.ui.screens.deals.items.TickRow
import app.pantopus.android.ui.screens.deals.items.grayUnless

/** What can help somebody to a private match: a verified home, a way to be paid. */
class PrivateHelp(
    val onVerifyHome: () -> Unit = {},
    val onPayouts: () -> Unit = {},
)

private const val HOME = "home"
private const val PAYOUTS = "payouts"
private const val CATEGORY = "category"
private const val PUBLIC = "public"

/** A vehicle, a rental or something wanted: the server isn't asked about one, and these are its own words for such a kind. */
private val ALWAYS_PUBLIC =
    AudienceBlockedDto(
        title = "This kind of thing can’t be a private match",
        line = "Nothing was posted, and it isn’t public. Choose what to do.",
        note = "Your photos and answers stay here.",
        buttons = listOf(BlockedButtonDto(CATEGORY, "Choose another category"), BlockedButtonDto(PUBLIC, "Review as a public listing")),
    )

/** Under the price (38): one choice of two, the public one first and chosen. It opens in place. */
@Composable
internal fun WhoCanSeeIt(
    state: ListingComposeUiState,
    vm: ListingComposeWizardViewModel,
    help: PrivateHelp,
) {
    val privately = state.privately
    val audiences = privately.audiences
    if (privately.off || audiences == null) {
        if (privately.chosen) NotThere(state, vm, help)
        return
    }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { vm.privately.lookAgain() }
    DealGroup(Modifier.testTag("listing.audience")) {
        DealLabel(audiences.title.ifBlank { "Who can see it" })
        audiences.audiences.forEach { one ->
            val isPrivate = one == audiences.privateOne
            DealChoice(
                one.label,
                one.line,
                chosen = privately.chosen == isPrivate,
                onChoose = { vm.chooseAudience(isPrivate) },
                modifier = Modifier.testTag("listing.audience.${one.value}").grayUnless(one.offered || privately.chosen == isPrivate),
                enabled = one.offered || privately.chosen == isPrivate,
                radio = true,
            )
            if (!one.offered && !privately.chosen) NotOffered(one, help)
        }
        privately.blocked?.let { Blocked(it, vm, help) }
        audiences.note?.takeIf { privately.blocked == null }?.let { DealNote(it, Modifier.testTag("listing.audience.note")) }
    }
    if (privately.chosen && privately.blocked == null) PrivateTerms(state, vm)
}

/** Chosen, and what can be chosen isn't known: private matches were switched off, or it couldn't be read. Only a tap makes it public. */
@Composable
private fun NotThere(
    state: ListingComposeUiState,
    vm: ListingComposeWizardViewModel,
    help: PrivateHelp = PrivateHelp(),
) = DealGroup(Modifier.testTag("listing.audience")) {
    val privately = state.privately
    DealLabel("Who can see it")
    when {
        privately.off -> {
            DealCard(
                "Private matches are off right now",
                "Nothing was posted, and it isn’t public.",
                Modifier.testTag("listing.audience.blocked"),
                tone = DealTone.Warn,
                live = true,
            )
            CareButton(
                "Review as a public listing",
                { vm.chooseAudience(false) },
                Modifier.fillMaxWidth().testTag("listing.audience.public"),
                kind = CareButtonKind.Outlined,
            )
            DealNote("Your photos and answers stay here.")
        }
        state.form.category?.canBePrivate == false -> Blocked(ALWAYS_PUBLIC, vm, help)
        privately.unread ->
            DealSaid(
                DealWords.COULDNT_LOAD,
                Modifier.testTag("listing.audience.unread"),
                DealAction(DealWords.TRY_AGAIN, vm.privately::lookAgain, tag = "listing.audience.readAgain"),
            )
        else -> DealNote("One moment…")
    }
}

/**
 * More than a private match keeps. Who can see it is chosen a step further, where a gray "Continue" doesn't lead: the way back to
 * a public listing is here, too, and nothing of the text is lost.
 */
@Composable
internal fun TooLongForPrivate(
    state: ListingComposeUiState,
    vm: ListingComposeWizardViewModel,
) {
    if (!state.isPrivate || state.form.bodyText.trim().length <= state.descriptionMost) return
    DealGroup(Modifier.testTag("listing.private.tooLong")) {
        DealNote("A private match has room for 1,000 characters. Shorten it, or make it a public listing.")
        CareButton(
            "Review as a public listing",
            { vm.chooseAudience(false) },
            Modifier.fillMaxWidth().testTag("listing.private.tooLong.public"),
            kind = CareButtonKind.Outlined,
        )
    }
}

/** Gray, with the server's reason; a way only where something can be done. */
@Composable
private fun NotOffered(
    one: AudienceDto,
    help: PrivateHelp,
) {
    one.why?.let { DealNote(it, Modifier.testTag("listing.audience.why")) }
    when (one.needs) {
        HOME -> CareTextAction("Verify your home", help.onVerifyHome)
        PAYOUTS -> CareTextAction("Set up payouts", help.onPayouts)
    }
}

/** It was chosen and can't be had any more: it stays chosen, nothing goes up, and only a tap makes it a public listing. */
@Composable
private fun Blocked(
    blocked: AudienceBlockedDto,
    vm: ListingComposeWizardViewModel,
    help: PrivateHelp,
) {
    DealCard(blocked.title, blocked.line, Modifier.testTag("listing.audience.blocked"), tone = DealTone.Warn, live = true)
    blocked.buttons.forEachIndexed { at, button ->
        // What keeps it private comes first and is filled (79).
        CareButton(
            button.label,
            {
                when (button.kind) {
                    HOME -> help.onVerifyHome()
                    PAYOUTS -> help.onPayouts()
                    CATEGORY -> vm.toCategory()
                    else -> vm.chooseAudience(false)
                }
            },
            Modifier.fillMaxWidth().testTag("listing.audience.${button.kind}"),
            kind = if (at == 0 && button.kind != PUBLIC) CareButtonKind.Filled else CareButtonKind.Outlined,
        )
    }
    blocked.note?.let { DealNote(it) }
}

/** What a private match needs beside its price: the least, when it can be collected, and how they get it. Nobody brings one. */
@Composable
private fun PrivateTerms(
    state: ListingComposeUiState,
    vm: ListingComposeWizardViewModel,
) {
    val privately = state.privately
    val read = privately.reading.read
    if (!state.form.isFree) {
        DealGroup(Modifier.testTag("listing.private.least")) {
            DealRowsCard(
                rows =
                    listOf {
                        DollarsRow(
                            "Minimum after fees",
                            privately.least,
                            read?.problems?.firstOrNull { it.field == "min_net_cents" }?.line,
                            "listing.private.leastAmount",
                            onChange = vm.privately::setLeast,
                        )
                        read?.sums?.get("least")?.line?.let { SumLine(it, privately.reading.settled) }
                    },
            )
            val asked = state.form.priceAmount.ifBlank { null }?.let { "$$it" } ?: "what you ask"
            DealNote("Offers that leave you less are turned away. Left empty, that’s every offer under $asked. ${DealWords.ONLY_YOU}.")
        }
    }
    PickupFields(state.form.item, vm::setItem)
    DealRowsCard(
        rows =
            listOf {
                ChoiceRow("How they get it", ACCESS, privately.access, "listing.private.access", onChoose = vm.privately::setAccess)
            },
    )
    DealNote("A private match is collected. Delivery and loading aren’t part of it.")
}

private val ACCESS = listOf(ListingPrivate.PORCH to "Left on the porch", ListingPrivate.PERSON to "I’ll hand it over")

/** The review of a private match (39), in place of the listing's own: every row is the server's reading of the form. */
@Composable
internal fun PrivateReview(
    state: ListingComposeUiState,
    vm: ListingComposeWizardViewModel,
) {
    val privately = state.privately
    val read = privately.reading.read
    if (privately.off) return NotThere(state, vm)
    DealGroup(Modifier.testTag("listing.private.review")) {
        state.form.photos.firstOrNull()?.localImageData?.let {
            ThingPhoto(it, Modifier.fillMaxWidth().height(PHOTO.dp).clip(RoundedCornerShape(14.dp)))
        }
        DealHeading(state.form.title.trim())
        AudienceLabel("Private match")
    }
    // Why it didn't go up. While nobody knows whether it did, that is said below, with the way to find out.
    state.errorMessage?.takeUnless { privately.unsure }?.let {
        ComesIntoView(there = true) { DealSaid(it, Modifier.testTag("listing.private.refused")) }
    }
    when {
        privately.checking -> DealNote("Checking what went up…", Modifier.testTag("listing.private.checking"))
        privately.unsure ->
            DealSaid(
                "I couldn’t confirm that ${privately.unsureOf?.let { "“$it”" } ?: "it"} went up. Until I know, nothing else is sent.",
                Modifier.testTag("listing.private.unsure"),
                DealAction("Check again", vm.privately::review, tag = "listing.private.check"),
            )
        privately.adding -> DealNote("Adding your photos…", Modifier.testTag("listing.private.adding"))
        privately.photosGone ->
            DealSaid(
                "The app was closed, and your photos are gone from this form.",
                Modifier.testTag("listing.private.photosGone"),
                DealAction("Add them again", vm::photosAgain, tag = "listing.private.photosAgain"),
            )
        privately.unadded > 0 ->
            DealSaid(
                if (privately.unadded == 1) "One photo couldn’t be added." else "Some photos couldn’t be added.",
                Modifier.testTag("listing.private.unadded"),
                DealAction(DealWords.TRY_AGAIN, vm.privately::review, tag = "listing.private.addAgain"),
            )
        privately.reading.failed != null ->
            DealSaid(
                privately.reading.failed,
                Modifier.testTag("listing.private.unread"),
                DealAction(DealWords.TRY_AGAIN, vm.privately::readAgain, tag = "listing.private.readAgain"),
            )
        read == null -> DealNote("One moment…")
    }
    if (read != null && privately.isKnown) PrivateReading(read, state, vm)
    if (state.form.photos.size > ListingComposePrivate.MOST_PHOTOS) {
        DealNote("A private match has up to six photos. The others are left out.", Modifier.testTag("listing.private.mostPhotos"))
    }
}

private const val PHOTO = 150
private const val PICKUP = "Pickup"

@Composable
private fun PrivateReading(
    read: PrivatePreviewDto,
    state: ListingComposeUiState,
    vm: ListingComposeWizardViewModel,
) {
    // What was chosen on the form, beside the server's reading of the rest.
    val access = LabeledValueDto("How they get it", ACCESS.firstOrNull { it.first == state.privately.access }?.second.orEmpty())
    DealRows(
        read.rows.flatMap { row -> if (row.label == PICKUP) listOf(row, access) else listOf(row) },
        Modifier.testTag("listing.private.rows"),
    )
    if (read.facts.isNotEmpty()) {
        DealGroup {
            DealLabel("What you confirmed")
            read.facts.forEach { TickRow(it.text) }
        }
    }
    DealChoice(
        "Someone nearby may collect it for the buyer",
        read.runnerNote ?: "Off: only the buyer collects it.",
        chosen = state.privately.runner,
        onChoose = { vm.privately.setRunner(!state.privately.runner) },
        modifier = Modifier.testTag("listing.private.runner"),
        kind = ChoiceKind.Toggle,
        radio = true,
    )
    read.othersSee?.let { DealCard("What others see", it, Modifier.testTag("listing.private.othersSee")) }
    // A problem is said in the server's words, and leads to its field.
    read.problems.filter { state.privately.unadded == 0 && !state.privately.adding }.forEach { problem -> PrivateProblem(problem, vm) }
}

@Composable
private fun PrivateProblem(
    problem: DealProblemDto,
    vm: ListingComposeWizardViewModel,
) {
    DealProblem(problem.line, Modifier.testTag("listing.private.problem"))
    val step =
        when (problem.field) {
            "title", CATEGORY -> ListingComposeStep.TitleCategory
            "description", "condition", "item" -> ListingComposeStep.ConditionDescription
            "photo_file_ids" -> ListingComposeStep.Photos
            else -> ListingComposeStep.Price
        }
    CareTextAction("Change it", { vm.toStep(step) })
}
