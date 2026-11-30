package app.pantopus.android.ui.screens.moments.suggest

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.moments.MomentPlayItemDto
import app.pantopus.android.data.api.models.moments.MomentPlayKinds
import app.pantopus.android.data.api.models.moments.MomentPlayLimits
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.moments.MomentMediaFile
import app.pantopus.android.data.moments.fieldcard.MomentFieldCardRepository
import app.pantopus.android.data.pulse.PulseReinventedFeature
import app.pantopus.android.ui.screens.moments.compose.MomentsComposeUiState
import app.pantopus.android.ui.screens.moments.deck.StudioDeck
import app.pantopus.android.ui.screens.moments.studio.STUDIO_PLAY_KINDS
import app.pantopus.android.ui.screens.moments.studio.newPlayItem
import app.pantopus.android.ui.screens.moments.studio.offersBeforeAfter
import app.pantopus.android.ui.screens.moments.studio.offersPlayCards
import app.pantopus.android.ui.screens.moments.studio.studioPair
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Spacing
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/*
 * Illuminate's suggestion ("Pulse, reinvented" phase 2, PHASE-2 piece 9; CONTRACT 7i; the iPhone's
 * `MomentsStudioSuggest.swift`): at most one playable kind for what the person is making, worked out on the phone from
 * what the Studio already holds, by the one table all three apps use. No request but the person's own Pantopus AI choice,
 * no model call: the unposted words never leave the phone, and the server never learns that a suggestion was shown, taken
 * or dropped (it sees an ordinary play item, as if picked from the tray). Only while the person's Pantopus AI is on. A tap
 * opens that kind's own form filled only with what the caption already says; nothing is added until the person finishes
 * it; ✕ drops it for this post until the Studio opens again. Hung on the Studio by one call (the hook rule).
 */

/** What the table suggests, with the chip's words (CONTRACT 7i). */
enum class StudioSuggestion(
    val words: String,
) {
    DECK("Post these as steps?"),
    BEFORE_AFTER("Show before and after?"),
    GUESS("Let people guess?"),
    POLL("Make it a poll?"),
    QUESTION("Ask with a question box?"),
    SWATCH("Try the colours on?"),
}

/** The table's answer: the kind, and a poll's choices. */
data class StudioSuggestionMatch(
    val kind: StudioSuggestion,
    val choices: List<String> = emptyList(),
)

/** The table (CONTRACT 7i), first match wins. Pure: the same words give the same answer on every app. */
object MomentsSuggestRules {
    data class Input(
        val caption: String,
        /** Photos and videos picked together, on the first of them (0 for one alone or a later one). */
        val picked: Int,
        val mayDeck: Boolean,
        val mayBeforeAfter: Boolean,
        /** A playable item may go on this post at all. */
        val mayPlay: Boolean,
        val mayPhotoOnly: Boolean,
    )

    private val howWords =
        listOf("how many", "how much", "how far", "how long", "how tall", "how old", "how deep", "how high", "how big", "what year")

    private val colourWords =
        (
            "red orange yellow green blue purple violet pink brown black white gray grey gold silver teal navy beige cream maroon " +
                "turquoise lavender olive mint coral peach rust burgundy ivory charcoal emerald crimson amber tan sage paint colour " +
                "color colours colors swatch"
        ).split(" ").toSet()

    private val digit = Regex("[0-9]")
    private val notLetters = Regex("[^\\p{L}]+")
    private val orWord = Regex("\\bor\\b", RegexOption.IGNORE_CASE)

    fun suggest(input: Input): StudioSuggestionMatch? =
        when {
            input.picked in DECK_PICKED..StudioDeck.MOST && input.mayDeck -> StudioSuggestionMatch(StudioSuggestion.DECK)
            input.picked == PAIR_PICKED && input.mayBeforeAfter -> StudioSuggestionMatch(StudioSuggestion.BEFORE_AFTER)
            input.mayPlay -> fromWords(input.caption.trim(), input.mayPhotoOnly)
            else -> null
        }

    /** Rules 3 to 6: what the words say. */
    private fun fromWords(
        caption: String,
        mayPhotoOnly: Boolean,
    ): StudioSuggestionMatch? {
        if (caption.isEmpty()) return null
        val lower = caption.lowercase()
        val question = caption.contains('?') || caption.contains('？')
        val guess = digit.containsMatchIn(lower) || howWords.any { has(lower, it) }
        val choices = if (question && !guess && has(lower, "or")) choices(caption) else null
        return when {
            question && guess -> StudioSuggestionMatch(StudioSuggestion.GUESS)
            choices != null -> StudioSuggestionMatch(StudioSuggestion.POLL, choices)
            question -> StudioSuggestionMatch(StudioSuggestion.QUESTION)
            mayPhotoOnly && lower.split(notLetters).any { it in colourWords } -> StudioSuggestionMatch(StudioSuggestion.SWATCH)
            else -> null
        }
    }

    /** A poll's choices (rule 4): without its "?", what follows its last ":", split on commas and the whole word "or". */
    fun choices(caption: String): List<String>? {
        var text = caption.replace("?", "").replace("？", "")
        val colon = text.lastIndexOf(':')
        if (colon >= 0) text = text.substring(colon + 1)
        val parts = text.replace(orWord, ",").split(",").map { it.trim() }.filter { it.isNotEmpty() }
        return parts.takeIf { it.size in 2..MOST_CHOICES && it.all { part -> part.length in 1..MomentPlayLimits.OPTION_LETTERS } }
    }

    /** The phrase as whole words ("door" is not "or", "redwood" is not "red"). */
    private fun has(
        lower: String,
        phrase: String,
    ): Boolean = Regex("\\b${Regex.escape(phrase)}\\b").containsMatchIn(lower)

    private const val MOST_CHOICES = 4
    private const val DECK_PICKED = 3
    private const val PAIR_PICKED = 2
}

/** The suggestion's state for the Studio open now: the posts it was dropped on, and the form it filled. */
object StudioSuggest {
    /** The steps (1 for one alone) whose suggestion was dropped in this Studio visit. */
    val droppedOn = mutableStateOf<Set<Int>>(emptySet())

    /** The play form the chip opened, filled; given to the form only while it is open on [SEED]. */
    private var seed: MomentPlayItemDto? = null

    /** What the Studio's `playItem` holds while the play form is open on the chip's filled item. */
    const val SEED = "suggestion"

    /** The play form's item while it is open on [SEED]; null otherwise (the tray and an item's tap open as before). */
    fun seed(editing: String?): MomentPlayItemDto? = seed.takeIf { editing == SEED }

    internal fun fill(item: MomentPlayItemDto) {
        seed = item
    }

    fun reset() {
        droppedOn.value = emptySet()
        seed = null
    }
}

/** The person's own Pantopus AI choice (CONTRACT 7d), read when the Studio opens while the switch is on. */
@HiltViewModel
class MomentsStudioSuggestViewModel
    @Inject
    constructor(
        private val fieldCards: MomentFieldCardRepository,
        feature: PulseReinventedFeature,
    ) : ViewModel() {
        val on: StateFlow<Boolean> = feature.on

        private val _ai = MutableStateFlow<Boolean?>(null)

        /** On, off, or not known yet (no suggestion until it is known to be on). */
        val ai: StateFlow<Boolean?> = _ai.asStateFlow()

        fun read() {
            if (_ai.value != null) return
            viewModelScope.launch { (fieldCards.pantopusAi() as? NetworkResult.Success)?.let { _ai.value = it.data } }
        }
    }

/** The one suggestion for what is in the Studio now, or null (CONTRACT 7i's "when it shows nothing"). */
internal fun MomentsComposeUiState.studioSuggestion(dropped: Set<Int>): StudioSuggestionMatch? {
    if (items.isNotEmpty() || studioPair != null) return null
    val step = StudioDeck.step(this)
    if ((step ?: 1) in dropped) return null
    val words = if (media == null) text else caption
    if (pickedTogether < 2 && words.isBlank()) return null
    val first = step == 1
    val swatchMade = STUDIO_PLAY_KINDS.any { it.first == MomentPlayKinds.SWATCH }
    return MomentsSuggestRules.suggest(
        MomentsSuggestRules.Input(
            caption = words,
            picked = if (first) pickedTogether else 0,
            mayDeck = StudioDeck.offers(this) && StudioDeck.deck.value == null,
            mayBeforeAfter = first && offersBeforeAfter(pickedTogether - pickedAt),
            mayPlay = offersPlayCards,
            mayPhotoOnly = media is MomentMediaFile.Photo && swatchMade,
        ),
    )
}

/**
 * The chip, over the caption: a tap opens the kind's form, ✕ drops it for this post. The deck opens the drawer at its
 * own row (unticked); before and after opens the tray at its row; the rest open the play form on that kind, filled with
 * what the caption says ([onForm] gets the kind and [StudioSuggest.SEED], or null for a form that fills itself).
 */
@Composable
fun MomentsStudioSuggestChip(
    state: MomentsComposeUiState,
    onDrawer: () -> Unit,
    onTray: () -> Unit,
    onForm: (kind: String, seed: String?) -> Unit,
    viewModel: MomentsStudioSuggestViewModel = hiltViewModel(),
) {
    val on by viewModel.on.collectAsStateWithLifecycle()
    val ai by viewModel.ai.collectAsStateWithLifecycle()
    val dropped by StudioSuggest.droppedOn
    // A dropped suggestion and a filled form last for this Studio visit only.
    DisposableEffect(Unit) { onDispose { StudioSuggest.reset() } }
    LaunchedEffect(on) { if (on) viewModel.read() }
    if (!on || ai != true || state.posting) return
    val match = state.studioSuggestion(dropped) ?: return
    val open = { openSuggestion(match, state, onDrawer, onTray, onForm) }
    Row(
        modifier =
            Modifier
                .padding(start = Spacing.s4, end = Spacing.s4, bottom = Spacing.s3)
                .clip(RoundedCornerShape(percent = PILL_PERCENT))
                .background(PantopusColors.momentCaptionPill)
                .testTag("moments.studio.suggestion"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Row(
            modifier =
                Modifier
                    .clickable(role = Role.Button, onClick = open)
                    .padding(start = Spacing.s3, end = Spacing.s1, top = 10.dp, bottom = 10.dp)
                    .semantics { contentDescription = "${match.kind.words} $SUGGESTED" }
                    .testTag("moments.studio.suggest"),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            PantopusIconImage(icon = PantopusIcon.Sparkles, contentDescription = null, size = 16.dp, strokeWidth = 2.2f, tint = Color.White)
            Text(match.kind.words, color = Color.White, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
        }
        Box(
            contentAlignment = Alignment.Center,
            modifier =
                Modifier
                    .size(44.dp)
                    .clickable { StudioSuggest.droppedOn.value = dropped + (StudioDeck.step(state) ?: 1) }
                    .semantics {
                        contentDescription = "Drop the suggestion"
                        role = Role.Button
                    }.testTag("moments.studio.suggest.drop"),
        ) {
            PantopusIconImage(icon = PantopusIcon.X, contentDescription = null, size = 14.dp, strokeWidth = 2.4f, tint = Color.White)
        }
    }
}

/** A tap on the chip: the kind's own place, its form filled only with what the caption says. */
private fun openSuggestion(
    match: StudioSuggestionMatch,
    state: MomentsComposeUiState,
    onDrawer: () -> Unit,
    onTray: () -> Unit,
    onForm: (kind: String, seed: String?) -> Unit,
) {
    val prompt = (if (state.media == null) state.text else state.caption).trim().take(MomentPlayLimits.QUESTION_LETTERS)
    when (match.kind) {
        StudioSuggestion.DECK -> onDrawer()
        StudioSuggestion.BEFORE_AFTER -> onTray()
        StudioSuggestion.SWATCH -> onForm(MomentPlayKinds.SWATCH, null)
        StudioSuggestion.GUESS, StudioSuggestion.QUESTION -> {
            val kind = if (match.kind == StudioSuggestion.GUESS) MomentPlayKinds.GUESS else MomentPlayKinds.QUESTION
            StudioSuggest.fill(newPlayItem(kind, state.items).copy(prompt = prompt))
            onForm(kind, StudioSuggest.SEED)
        }
        StudioSuggestion.POLL -> {
            StudioSuggest.fill(newPlayItem(MomentPlayKinds.POLL, state.items).copy(question = prompt, options = match.choices))
            onForm(MomentPlayKinds.POLL, StudioSuggest.SEED)
        }
    }
}

/** What TalkBack adds to the chip's words. */
private const val SUGGESTED = "Pantopus AI suggests this. Nothing is added until you finish it."

/** The chip's round ends. */
private const val PILL_PERCENT = 50
