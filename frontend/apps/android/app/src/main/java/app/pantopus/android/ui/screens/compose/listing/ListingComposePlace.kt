@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.compose.listing

import app.pantopus.android.data.api.models.geo.GeoSuggestion
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.listings.ListingPlaces
import app.pantopus.android.data.listings.PlacePoint
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** What the form knows about where the thing changes hands, beside what was chosen. */
data class ListingPlaceUi(
    val home: PlacePoint? = null,
    /** The home was asked for and answered, also when there is none. */
    val homeRead: Boolean = false,
    val finding: Boolean = false,
    val found: List<GeoSuggestion> = emptyList(),
    val problem: String? = null,
) {
    override fun toString(): String = "ListingPlaceUi"
}

/** The point the listing goes up with; null: as before, and a search nearby doesn't find it. */
internal val ListingComposeUiState.placePoint: PlacePoint?
    get() =
        when (form.locationKind) {
            ListingComposeLocationKind.SavedAddress -> place.home
            ListingComposeLocationKind.MeetPoint -> form.meetPoint
            null -> null
        }

/** What buyers see and find with that choice; null while it isn't known. */
internal fun ListingComposeUiState.placeLine(kind: ListingComposeLocationKind): String? =
    when (kind) {
        ListingComposeLocationKind.SavedAddress ->
            when {
                place.home == null -> UNSEEN_LINE.takeIf { place.homeRead }
                shows(kind) -> HOME_ON_MAP_LINE
                else -> HOME_LINE
            }
        ListingComposeLocationKind.MeetPoint ->
            when {
                form.meetPoint != null -> pickedLine(form.locationLabel, onMap = shows(kind))
                place.finding -> null
                else -> UNSEEN_LINE
            }
    }

private fun ListingComposeUiState.shows(kind: ListingComposeLocationKind): Boolean = form.showsArea && form.locationKind == kind

/** The server keeps back a part of a name that has a number in it: it could be a street address. */
private fun pickedLine(
    name: String,
    onMap: Boolean,
): String {
    val pin = if (onMap) " and a pin near it" else ""
    return if (name.any(Char::isDigit)) {
        "Buyers nearby can find it. They may see only the town$pin."
    } else {
        "Buyers see its name$pin, and those nearby can find it."
    }
}

/** Under the saved address also where nothing is said about finding it: a listing that is up, or a home that isn't read yet. */
internal const val HOME_SHARED = "You share your address yourself, after you say yes."
private const val HOME_LINE = "Buyers nearby can find it. They may see about how many miles away it is, but not where. $HOME_SHARED"
private const val HOME_ON_MAP_LINE = "Buyers nearby can find it and see a pin near your home, not at it. $HOME_SHARED"
private const val UNSEEN_LINE = "Buyers searching nearby may not find it."

/**
 * Where a listing changes hands: the seller's home, which goes along as a point that nobody is shown, or a meet point they pick.
 * An edit leaves the place alone until the person changes it.
 */
internal class ListingComposePlace(
    private val places: ListingPlaces?,
    private val state: MutableStateFlow<ListingComposeUiState>,
    private val scope: CoroutineScope,
    private val isEdit: Boolean,
    private val persist: () -> Unit,
) {
    private var homeJob: Job? = null
    private var search: Job? = null

    private fun change(edit: (ListingPlaceUi) -> ListingPlaceUi) = state.update { it.copy(place = edit(it.place)) }

    private fun changeForm(edit: (ListingComposeFormState) -> ListingComposeFormState) {
        state.update { it.copy(form = edit(it.form).copy(placeChanged = it.form.placeChanged || isEdit)) }
        persist()
    }

    /** It goes up, or went up, without a point: what follows must not promise that people nearby find it. */
    fun isUnseen(now: ListingComposeUiState): Boolean = (!isEdit || now.form.placeChanged) && now.placePoint == null

    fun choose(kind: ListingComposeLocationKind) {
        // A pin near a park isn't one near their home: for another place it is chosen anew.
        if (state.value.form.locationKind != kind) changeForm { it.copy(locationKind = kind, showsArea = false) }
        readHome()
    }

    /** "Show about where it is on the map". A listing that went up without a point gets the chosen place's along with it. */
    fun showArea(on: Boolean) {
        if (isEdit && state.value.form.showedArea == null) return changeForm { it.copy(showsArea = on) }
        state.update { it.copy(form = it.form.copy(showsArea = on)) }
        persist()
    }

    /** Other words are another place: it is picked again. */
    fun name(words: String) {
        changeForm { it.copy(locationLabel = words, meetPoint = null) }
        find(words.trim())
    }

    fun findAgain() = find(state.value.form.locationLabel.trim())

    private fun find(words: String) {
        search?.cancel()
        val from = places
        if (from == null || words.length < LEAST_LETTERS) return change { it.copy(finding = false, found = emptyList(), problem = null) }
        change { it.copy(finding = true, problem = null) }
        search =
            scope.launch {
                delay(PAUSE)
                val answer = from.find(words, state.value.place.home)
                change {
                    when (answer) {
                        is NetworkResult.Success -> it.copy(finding = false, found = answer.data)
                        is NetworkResult.Failure -> it.copy(finding = false, found = emptyList(), problem = NOT_FOUND)
                    }
                }
            }
    }

    /** One of the places that were found: its name is what buyers read, and its point is what a search needs. */
    fun pick(suggestion: GeoSuggestion) {
        val from = places ?: return
        search?.cancel()
        change { it.copy(finding = true, problem = null) }
        search =
            scope.launch {
                val point = (from.pointOf(suggestion) as? NetworkResult.Success)?.data
                if (point == null) return@launch change { it.copy(finding = false, problem = NOT_PICKED) }
                changeForm { it.copy(locationLabel = suggestion.primaryText, meetPoint = point) }
                change { it.copy(finding = false, found = emptyList()) }
            }
    }

    fun readHome() {
        if (places == null || state.value.place.homeRead || homeJob?.isActive == true) return
        homeJob = scope.launch { askHome() }
    }

    private suspend fun askHome() {
        val answer = places?.home() as? NetworkResult.Success ?: return
        change { it.copy(home = answer.data, homeRead = true) }
    }

    /** Right before the listing goes up: the home that couldn't be read until now is asked for once more. */
    suspend fun ready() {
        if (state.value.form.locationKind != ListingComposeLocationKind.SavedAddress) return
        homeJob?.join()
        if (!state.value.place.homeRead) askHome()
    }

    private companion object {
        const val LEAST_LETTERS = 3

        /** Every lookup is billed: one after the typing has stopped. */
        const val PAUSE = 300L
        const val NOT_FOUND = "Place search is unavailable. Try again."
        const val NOT_PICKED = "Couldn't load that place. Try again."
    }
}
