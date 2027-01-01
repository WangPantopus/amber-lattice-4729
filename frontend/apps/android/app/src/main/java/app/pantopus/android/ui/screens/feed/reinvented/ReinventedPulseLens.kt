@file:Suppress("MagicNumber")

package app.pantopus.android.ui.screens.feed.reinvented

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.core.search.PlaceWords
import app.pantopus.android.data.pulse.ReinventedBox
import app.pantopus.android.ui.components.SearchFailedLine
import app.pantopus.android.ui.screens.feed.living.LivingPlacesViewModel
import app.pantopus.android.ui.screens.feed.living.LivingSearchBox
import app.pantopus.android.ui.screens.feed.living.LivingSearchLook
import app.pantopus.android.ui.screens.feed.living.LivingSearchMode
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import kotlinx.coroutines.delay

/*
 * PHASE-6 A1: the search lens in the top line is one field for both jobs. Typed words, then the first suggestion is
 * "Ask the map: …" (the pins that match light up, the rest dim: CONTRACT 9a), the second searches the person's Atlas
 * (CONTRACT 9b, shown in My Atlas). The keyboard's Search key goes to the place the words name (an address, a ZIP code, a
 * town in the list), as a tap on its row does, and otherwise asks the map. The Ask bar that sat under the header is gone, so
 * nothing asks twice.
 */

/** The lens: open or not, and its words. The top line draws the field; the suggestions hang under it. */
@Stable
internal class ReinventedLens(
    open: Boolean = false,
    text: String = "",
) {
    var open by mutableStateOf(open)
    var text by mutableStateOf(text)

    /** Words entered with the Search key, until the suggestions for them say whether they name a place. */
    var entered by mutableStateOf<String?>(null)

    fun close() {
        open = false
        text = ""
        entered = null
    }

    companion object {
        val Saver: Saver<ReinventedLens, Any> =
            Saver(
                save = { listOf(it.open, it.text) },
                restore = { (it as List<*>).let { v -> ReinventedLens(v[0] == true, v[1] as? String ?: "") } },
            )
    }
}

@Composable
internal fun rememberReinventedLens(): ReinventedLens = rememberSaveable(saver = ReinventedLens.Saver) { ReinventedLens() }

/** What the lens's suggestions do with its words; [onPlace] takes the map to a place found (2026-11-29), null for none. */
internal class ReinventedLensActions(
    val onAsk: (String) -> Unit,
    val onSearchAtlas: (String) -> Unit,
    val onPlace: ((ReinventedSearchedPlace) -> Unit)? = null,
    val pickers: ReinventedPulseLensPickers = ReinventedPulseLensPickers(),
    /** A town was followed from its row. */
    val onFollowed: () -> Unit = {},
)

private val LENS_LOOK =
    LivingSearchLook(
        hint = "Ask the map, places, posts…",
        fieldTag = "reinventedPulse.lens.field",
        clearTag = "reinventedPulse.lens.clear",
        clearWords = "Clear the words",
        pill = true,
    )

/** The lens's round button in the top line. */
@Composable
internal fun ReinventedLensButton(
    lens: ReinventedLens,
    floating: Boolean,
) {
    Box(
        contentAlignment = Alignment.Center,
        modifier =
            Modifier
                .size(44.dp)
                .clip(CircleShape)
                .then(if (floating) Modifier.background(PantopusColors.appSurface) else Modifier)
                .clickable(role = Role.Button) { lens.open = true }
                .semantics { contentDescription = "Ask the map or search" }
                .testTag("reinventedPulse.lens"),
    ) {
        PantopusIconImage(
            icon = PantopusIcon.Search,
            contentDescription = null,
            size = 18.dp,
            strokeWidth = 2.2f,
            tint = PantopusColors.appText,
        )
    }
}

/** The open lens in the top line: back, and the field (focused as it opens). The keyboard's Search goes there or asks. */
@Composable
internal fun RowScope.ReinventedLensField(
    lens: ReinventedLens,
    actions: ReinventedLensActions,
    suggestModel: ReinventedPulseSuggestViewModel = hiltViewModel(),
) {
    val focus = remember { FocusRequester() }
    val focusManager = LocalFocusManager.current
    BackHandler(enabled = lens.open) { lens.close() }
    LensEntered(lens, actions, suggestModel)
    LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }
    Box(
        contentAlignment = Alignment.Center,
        modifier =
            Modifier
                .size(44.dp)
                .clip(CircleShape)
                .background(PantopusColors.appSurface)
                .clickable(role = Role.Button) { lens.close() }
                .semantics { contentDescription = "Close the search" }
                .testTag("reinventedPulse.lens.close"),
    ) {
        PantopusIconImage(icon = PantopusIcon.ArrowLeft, contentDescription = null, size = 18.dp, tint = PantopusColors.appText)
    }
    LivingSearchBox(
        text = lens.text,
        look = LENS_LOOK,
        mode =
            when {
                lens.entered != null -> LivingSearchMode.BUSY
                lens.text.isNotEmpty() -> LivingSearchMode.CLEARABLE
                else -> LivingSearchMode.PLAIN
            },
        onText = { lens.text = it },
        onSearch = {
            val words = lens.text.trim()
            if (words.length >= MIN_WORDS) {
                focusManager.clearFocus()
                // Their suggestions couldn't be read before: the Search key asks again.
                if (suggestModel.state.value.problem != null) suggestModel.retry()
                lens.entered = words
            }
        },
        onClear = { lens.text = "" },
        modifier = Modifier.weight(1f).focusRequester(focus),
    )
}

/**
 * The words entered: once their suggestions are in, the map goes to the place they name, and otherwise it is asked. An
 * address or a ZIP code waits for its list as long as the read may take, a name that may be a town's only a moment, and
 * other words not at all. An address whose list couldn't be read stays in the lens, with its "Try again".
 */
@Composable
private fun LensEntered(
    lens: ReinventedLens,
    actions: ReinventedLensActions,
    suggestModel: ReinventedPulseSuggestViewModel,
) {
    val words = lens.entered ?: return
    val suggestions by suggestModel.state.collectAsStateWithLifecycle()
    val landed = suggestions.query == words && !suggestions.loading
    LaunchedEffect(words, landed) {
        val somewhere = PlaceWords.isSomewhere(words)
        if (!landed && PlaceWords.mayBePlace(words)) delay(if (somewhere) PLACE_WAIT_MS else ASK_WAIT_MS)
        if (somewhere && (!landed || suggestions.problem != null)) {
            lens.entered = null
            return@LaunchedEffect
        }
        val place = suggestions.response?.takeIf { landed }?.placeNamed(words)
        suggestModel.recordRecent(place?.label ?: words)
        lens.close()
        if (place != null) actions.onPlace?.invoke(place) else actions.onAsk(words)
    }
}

/** Under the open lens: starter chips + recents when empty, or unified 5-type autocomplete + Ask the map + Atlas. */
@Composable
@Suppress("LongMethod", "LongParameterList")
internal fun ReinventedLensSuggestions(
    lens: ReinventedLens,
    actions: ReinventedLensActions,
    modifier: Modifier = Modifier,
    box: ReinventedBox? = null,
    time: String = "live",
    suggestModel: ReinventedPulseSuggestViewModel = hiltViewModel(),
    placesModel: LivingPlacesViewModel = hiltViewModel(),
) {
    if (!lens.open) return
    val words = lens.text.trim()
    val followed by placesModel.state.collectAsStateWithLifecycle()
    // Only what a Follow here met is said here, not one from Explore's own row.
    var followTried by remember { mutableStateOf(false) }
    LaunchedEffect(placesModel) { placesModel.load() }
    val suggestState by suggestModel.state.collectAsStateWithLifecycle()
    LaunchedEffect(words, box, time) { suggestModel.update(words, box, time) }
    val focusManager = LocalFocusManager.current
    if (words.length < MIN_WORDS) {
        ReinventedPulseStarterChips(
            recents = suggestState.recents,
            onPickQuery = { query ->
                focusManager.clearFocus()
                if (PULSE_STARTER_PROMPTS.any { it.query == query }) {
                    suggestModel.recordRecent(query)
                    actions.onAsk(query)
                    lens.close()
                } else {
                    // A place gone to before goes there again; anything else asks again.
                    lens.text = query
                    lens.entered = query.trim()
                }
            },
            onClearRecents = suggestModel::clearRecents,
            modifier = modifier,
        )
        return
    }
    val shape = RoundedCornerShape(16.dp)
    val response = suggestState.response
    val isQuestion = response?.isQuestionIntent == true
    val askMap = {
        focusManager.clearFocus()
        if (PlaceWords.isSomewhere(words)) {
            // An address is somewhere to go, not a question for the pins.
            lens.entered = words
        } else {
            suggestModel.recordRecent(words)
            actions.onAsk(words)
            lens.close()
        }
    }
    val wrappedPickers =
        ReinventedPulseLensPickers(
            onPickPlace = { place ->
                focusManager.clearFocus()
                suggestModel.recordRecent(place.label)
                lens.close()
                actions.onPlace?.invoke(place)
            },
            onPickBusiness = { biz ->
                focusManager.clearFocus()
                suggestModel.recordRecent(biz.title)
                lens.close()
                actions.pickers.onPickBusiness?.invoke(biz)
            },
            onPickPost = { post ->
                focusManager.clearFocus()
                suggestModel.recordRecent(post.title)
                lens.close()
                actions.pickers.onPickPost?.invoke(post)
            },
            onPickPlan = { plan ->
                focusManager.clearFocus()
                suggestModel.recordRecent(plan.title)
                lens.close()
                actions.pickers.onPickPlan?.invoke(plan)
            },
            onPickPerson = { person ->
                focusManager.clearFocus()
                lens.close()
                actions.pickers.onPickPerson?.invoke(person)
            },
        )
    Column(
        modifier =
            modifier
                .clip(shape)
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, shape)
                .heightIn(max = 360.dp)
                .verticalScroll(rememberScrollState())
                .padding(vertical = 4.dp)
                .testTag("reinventedPulse.lens.suggestions"),
    ) {
        if (isQuestion) {
            Suggestion(PantopusIcon.Sparkles, "Ask the map: “$words”", "reinventedPulse.lens.ask", askMap)
            HorizontalDivider(color = PantopusColors.appBorder.copy(alpha = 0.6f))
        }
        suggestState.problem?.let {
            SearchFailedLine(
                onRetry = suggestModel::retry,
                modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp),
                message = it,
                retryTestTag = "reinventedPulse.lens.retry",
            )
        }
        if (response != null && response.hasResults) {
            ReinventedPulseSuggestGroups(
                response,
                wrappedPickers,
                PulsePlaceFollow(
                    followed = followed.places,
                    saving = followed.saving,
                    error = followed.error?.takeIf { followTried },
                    onFollow = { name, lat, lng ->
                        followTried = true
                        placesModel.follow(name.take(MAX_PLACE_NAME), lat, lng, actions.onFollowed)
                    },
                ),
            )
        }
        if (!isQuestion) {
            Suggestion(PantopusIcon.Sparkles, "Ask the map: “$words”", "reinventedPulse.lens.ask", askMap)
        }
        Suggestion(PantopusIcon.Layers, "Search your Atlas for “$words”", "reinventedPulse.lens.atlas") {
            focusManager.clearFocus()
            actions.onSearchAtlas(words)
            lens.close()
        }
    }
}

@Composable
private fun Suggestion(
    icon: PantopusIcon,
    words: String,
    tag: String,
    onClick: () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .heightIn(min = 44.dp)
                .clickable(role = Role.Button, onClick = onClick)
                .padding(horizontal = 14.dp)
                .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        PantopusIconImage(icon = icon, contentDescription = null, size = 16.dp, tint = PantopusColors.primary600)
        Text(
            words,
            fontSize = 14.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.appText,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

/** Ask the map and Atlas search take two letters or more, as their own fields do. */
private const val MIN_WORDS = 2

/** How long the Search key waits for the suggestions: for an address or a ZIP code, and for a town's name. */
private const val PLACE_WAIT_MS = 10_000L
private const val ASK_WAIT_MS = 1_500L
