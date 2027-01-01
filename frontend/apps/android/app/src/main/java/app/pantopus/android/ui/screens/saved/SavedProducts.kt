@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.saved

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.saved.SavedRepository
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/** What of one business the person saved, and what the last tap did. */
data class SavedProductsUi(
    val ids: Set<String> = emptySet(),
    val notice: String? = null,
)

/** Saving one product or service of a business from its page: which of its things are saved, read once for the page. */
@HiltViewModel
class SavedProductsViewModel
    @Inject
    constructor(
        private val repo: SavedRepository,
    ) : ViewModel() {
        private val _ui = MutableStateFlow(SavedProductsUi())
        val ui: StateFlow<SavedProductsUi> = _ui.asStateFlow()

        private val saving = mutableSetOf<String>()

        /** The taps so far: a read that began before the latest one says what was true then. */
        private var taps = 0

        fun read(businessId: String) {
            val before = taps
            viewModelScope.launch {
                val answer = repo.productsAt(businessId)
                if (answer is NetworkResult.Success && before == taps && saving.isEmpty()) {
                    _ui.update { it.copy(ids = answer.data.ids.toSet()) }
                }
            }
        }

        /** Saves it, or takes it off: shown at once, and put back when it didn't work. */
        fun toggle(
            id: String,
            name: String,
        ) {
            if (!saving.add(id)) return
            taps += 1
            val was = id in _ui.value.ids
            mark(id, !was)
            viewModelScope.launch {
                val answer = if (was) repo.remove(KIND, id) else repo.saveProduct(id)
                val worked = answer is NetworkResult.Success
                if (!worked) mark(id, was)
                val words =
                    when {
                        worked -> if (was) SavedDoor.REMOVED else SavedDoor.SAVED
                        was -> SavedDoor.NOT_REMOVED
                        else -> "Couldn't save $name. Try again."
                    }
                _ui.update { it.copy(notice = words) }
                saving.remove(id)
            }
        }

        fun noticeShown() = _ui.update { it.copy(notice = null) }

        private fun mark(
            id: String,
            saved: Boolean,
        ) = _ui.update { it.copy(ids = if (saved) it.ids + id else it.ids - id) }

        companion object {
            private const val KIND = "product"
            const val CATEGORY = "products"
        }
    }

/** The bookmarks of a business's page. */
data class SavedProducts(
    val ids: Set<String>,
    /** What the last tap did, for a sheet over the page to say. */
    val notice: String?,
    val onToggle: (id: String, name: String) -> Unit,
)

/** Null where nothing can be saved: the owner's preview, a business's other screens. */
val LocalSavedProducts = compositionLocalOf<SavedProducts?> { null }

/** The bookmark of one product or service. */
@Composable
fun SaveProductButton(
    id: String,
    name: String,
    modifier: Modifier = Modifier,
    size: Dp = 32.dp,
) {
    val products = LocalSavedProducts.current ?: return
    val saved = id in products.ids
    Box(
        modifier =
            modifier
                .size(size)
                .clip(CircleShape)
                .toggleable(value = saved, role = Role.Checkbox) { products.onToggle(id, name) }
                .semantics { contentDescription = if (saved) "Remove $name from Saved" else "Save $name" }
                .testTag("saveProduct.$id"),
        contentAlignment = Alignment.Center,
    ) {
        PantopusIconImage(
            icon = if (saved) PantopusIcon.Bookmark else PantopusIcon.BookmarkOutline,
            contentDescription = null,
            size = 22.dp,
            tint = if (saved) PantopusColors.business else PantopusColors.appTextSecondary,
        )
    }
}

/** Around one row: outlined, and brought into view once, when it is the one a link or Saved asked for. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun MarkedOnPage(
    marked: Boolean,
    content: @Composable () -> Unit,
) {
    if (!marked) return content()
    val place = remember { BringIntoViewRequester() }
    var height by remember { mutableStateOf(0) }
    var shown by rememberSaveable { mutableStateOf(false) }
    // Clear of the page's round buttons above it and its dock below.
    val room = with(LocalDensity.current) { 180.dp.toPx() }
    LaunchedEffect(Unit) {
        if (shown) return@LaunchedEffect
        val tall = snapshotFlow { height }.first { it > 0 }
        withFrameNanos { }
        place.bringIntoView(Rect(0f, -room, 1f, tall + room))
        shown = true
    }
    Box(
        Modifier
            .bringIntoViewRequester(place)
            .onSizeChanged { height = it.height }
            .border(2.dp, PantopusColors.business, RoundedCornerShape(Radii.lg))
            .testTag("markedOnPage"),
    ) { content() }
}

/** The same list, with the one that was asked for first where it isn't among the [count] that show before the rest. */
fun <T> List<T>.showing(
    wanted: String?,
    count: Int,
    id: (T) -> String,
): List<T> {
    val place = if (wanted == null) -1 else indexOfFirst { id(it) == wanted }
    return if (place < count) this else listOf(this[place]) + take(place) + drop(place + 1)
}
