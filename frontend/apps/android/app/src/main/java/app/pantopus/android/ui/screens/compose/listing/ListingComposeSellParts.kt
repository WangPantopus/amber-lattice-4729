@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.compose.listing

import androidx.activity.compose.BackHandler
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import app.pantopus.android.ui.screens.deals.DealAction
import app.pantopus.android.ui.screens.deals.DealButtons
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealNoteAction
import app.pantopus.android.ui.screens.deals.DealRows
import app.pantopus.android.ui.screens.deals.DealSaid
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.deals.items.SellFields
import app.pantopus.android.ui.screens.deals.items.SellLearning
import app.pantopus.android.ui.screens.deals.learning.LocalPreferenceLink
import app.pantopus.android.ui.screens.deals.learning.rememberPreferenceTrip
import app.pantopus.android.ui.screens.settings.rules.CarePage

/** Pantopus may say yes to one offer by itself. */
internal val ListingSell.accepts: Boolean get() = chosen?.terms?.auto != null

private val PUBLIC = setOf("Who can see it", "Asking price")

/** On the form's last step: the way in, and once it is chosen what only the seller sees, apart from what everyone does. */
@Composable
internal fun SellWithPantopus(
    state: ListingComposeUiState,
    vm: ListingComposeWizardViewModel,
) {
    val sell = state.sell
    if (!sell.isOffered || vm.isEditMode) return
    val chosen = sell.chosen
    if (chosen == null) {
        DealCard(
            "Sell with Pantopus",
            "Set a private minimum and let me compare offers. You accept.",
            Modifier.testTag("listing.sell"),
            tone = DealTone.Info,
            onClick = vm.sell::open,
        )
        return
    }
    DealGroup(Modifier.testTag("listing.selling")) {
        DealLabel(DealWords.ONLY_YOU)
        sell.stale?.let {
            DealCard(
                it,
                "Look at it again. Until then I won’t start with this listing.",
                Modifier.testTag("listing.selling.stale"),
                tone = DealTone.Warn,
                onClick = vm.sell::open,
                live = true,
            )
            DealNoteAction(null, "Sell it by myself", vm.sell::drop, Modifier.testTag("listing.selling.drop"), arrow = false)
            return@DealGroup
        }
        DealRows(chosen.summary.filterNot { it.label in PUBLIC }, Modifier.testTag("listing.selling.private"))
        chosen.othersSee?.let { DealNote(it) }
        DealCard(
            if (sell.accepts) "I accept only what you allowed." else "You accept.",
            listOfNotNull("I’ll start when you post it.", chosen.endsLine).joinToString(" "),
            tone = DealTone.Info,
        )
        DealNoteAction(null, "Change something", vm.sell::open, Modifier.testTag("listing.selling.change"))
        DealNoteAction(null, "Sell it by myself", vm.sell::drop, Modifier.testTag("listing.selling.drop"), arrow = false)
    }
}

/** Over the photos: the rest of the form is there already. */
@Composable
internal fun FromDraft(
    state: ListingComposeUiState,
    onStartOver: () -> Unit,
) {
    if (!state.fromDraft) return
    DealGroup(Modifier.testTag("listing.fromDraft")) {
        DealCard("From your draft", listOf(state.form.title.trim(), "Add your photos again.").filter { it.isNotEmpty() }.joinToString(". "))
        DealNoteAction(null, "Start over", onStartOver, Modifier.testTag("listing.startOver"), arrow = false)
    }
}

/** The phone ended the app while the form was open: what was picked or taken here is gone, and no longer counted. */
@Composable
internal fun PhotosGone(
    state: ListingComposeUiState,
    /** To where they are added; null on that page itself. */
    onAgain: (() -> Unit)? = null,
) {
    if (!state.form.photosGone) return
    val which = if (state.form.photos.isEmpty()) "your photos" else "some of your photos"
    // The page opens again where it was read last: this is said in view.
    ComesIntoView(there = true) {
        DealSaid(
            "The app was closed, and $which are gone from this form.${if (onAgain == null) " Add them again." else ""}",
            Modifier.testTag("listing.photosGone"),
            onAgain?.let { DealAction("Add them again", it, tag = "listing.photosAgain") },
        )
    }
}

/** "Sell with Pantopus" over the listing's form (04A). Nothing is posted and nothing is turned on from here. */
@Composable
internal fun SellOverForm(
    state: ListingComposeUiState,
    vm: ListingComposeWizardViewModel,
) {
    val form = state.sell.form
    BackHandler(onBack = vm.sell::close)
    CarePage(
        title = "Sell with Pantopus",
        onBack = vm.sell::close,
        modifier = Modifier.testTag("sell.page"),
    ) {
        SellFields(
            form,
            starts = "I’ll start when you post the listing.",
            onChange = vm.sell::edit,
            onReadAgain = vm.sell::readAgain,
            learning = {
                val toPreference = rememberPreferenceTrip(LocalPreferenceLink.current, vm.sell::readAgain)
                SellLearning(form, toPreference, vm.sell::edit, vm.sell::readAgain)
            },
        )
        DealButtons(
            DealAction(
                "Review listing",
                vm.sell::choose,
                enabled = form.reading.settled && form.draft.isReadable,
                tag = "sell.yes",
            ),
            // What stands here stays, unread by anybody, until the listing is posted or left.
            quiet = DealAction("Not now", vm.sell::close, tag = "sell.no"),
            why = form.missing,
        )
    }
}
