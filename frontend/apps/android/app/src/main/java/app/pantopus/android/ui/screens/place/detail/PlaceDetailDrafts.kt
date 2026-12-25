package app.pantopus.android.ui.screens.place.detail

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.SnapshotStateList
import app.pantopus.android.data.api.models.place.FridgeCardItem
import app.pantopus.android.data.api.models.place.ResidencyClaimScope

/**
 * What the person has typed on a section page and not sent yet. The page's view model holds it, so turning the phone or
 * a moment in another app keeps it. In memory only, never in saved state: it can be medical, or about money.
 */
@Stable
class PlaceDetailDrafts {
    var letterPurpose by mutableStateOf("")
    var passScope by mutableStateOf(ResidencyClaimScope.CITY)
    var passDays by mutableIntStateOf(DEFAULT_CLAIM_DAYS)
    var loanMonth by mutableStateOf("")
    val fridgeCard = FridgeCardDraft()
    val mortgage = MortgageDraft()
    val rent = KeptDraft<RentDraft>()
    val blockInvite = KeptDraft<BlockInviteDraft>()
}

/** The rent form: empty for a first report, else starting from the saved one. */
@Stable
class RentDraft(rent: String, bedrooms: String) {
    var rent by mutableStateOf(rent)
    var bedrooms by mutableStateOf(bedrooms)
}

/** The equity calculator: [stage] 0 asks, 1 is the form, 2 the result. */
@Stable
class MortgageDraft {
    var stage by mutableIntStateOf(0)
    var loan by mutableStateOf("")
    var rate by mutableStateOf("")
}

/** The fridge card being written: its name and each section's rows. */
@Stable
class FridgeCardDraft {
    var label by mutableStateOf("")
    val sections = mutableStateMapOf<String, SnapshotStateList<FridgeCardItem>>()

    /** The home's shutoffs were filled in once; rows the person took out don't come back. */
    var seeded = false
}

/** A draft that starts from something the server sent, and starts over when that changes. */
class KeptDraft<T : Any> {
    private var kept: Pair<Any?, T>? = null

    /** The draft started from [source], or a new one from [start]. */
    fun of(
        source: Any?,
        start: () -> T,
    ): T = kept?.takeIf { it.first == source }?.second ?: start().also { kept = source to it }

    /** Sent, or given up. */
    fun clear() {
        kept = null
    }
}
