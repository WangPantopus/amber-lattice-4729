package app.pantopus.android.ui.screens.moments.deck

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.moments.MomentBriefDto
import app.pantopus.android.data.api.models.moments.MomentDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.moments.MomentsRepository
import app.pantopus.android.data.moments.deck.MomentDeckDto
import app.pantopus.android.data.moments.deck.MomentDeckRepository
import app.pantopus.android.data.moments.deck.MomentSavedDeckDto
import app.pantopus.android.data.pulse.PulseReinventedFeature
import app.pantopus.android.ui.screens.moments.components.MomentLayerHold
import app.pantopus.android.ui.screens.moments.fieldcard.MomentsFieldGuideSheet
import app.pantopus.android.ui.screens.moments.viewer.MomentsViewerViewModel
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Spacing
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/*
 * A step deck in the viewer ("Pulse, reinvented" phase 2; CONTRACT 7g; the iPhone's `MomentDeckStrip.swift`), only while
 * the switch is on for the person watching (the viewer draws it only then): "Step 2 of 4" under the header, one bar per
 * step to tap or drag across (a scrub through the steps that play in this ring), and, for a reader, "Save the steps",
 * which keeps only the steps' words in their field guide. The viewer holds still on a photo step, so the reader goes
 * through the steps at their own pace; a video step plays. With the switch off each step is an ordinary Moment, as today.
 */

/** The decks this reader saved (read once from their field guide), and the one being sent. */
data class MomentDeckUi(
    val saved: Set<String> = emptySet(),
    val known: Boolean = false,
    val sending: String? = null,
)

@HiltViewModel
class MomentDeckViewModel
    @Inject
    constructor(
        private val decks: MomentDeckRepository,
        private val moments: MomentsRepository,
        feature: PulseReinventedFeature,
    ) : ViewModel() {
        val on: StateFlow<Boolean> = feature.on

        private val _ui = MutableStateFlow(MomentDeckUi())
        val ui: StateFlow<MomentDeckUi> = _ui.asStateFlow()

        private val _guide = MutableStateFlow<List<MomentSavedDeckDto>?>(null)

        /** The field guide's saved decks; null while they load. */
        val guide: StateFlow<List<MomentSavedDeckDto>?> = _guide.asStateFlow()

        private val _guideProblem = MutableStateFlow(false)
        val guideProblem: StateFlow<Boolean> = _guideProblem.asStateFlow()

        /** Which decks this reader already saved: once per viewer, the first time a step of a deck shows. */
        fun knowSaved() {
            if (_ui.value.known) return
            _ui.update { it.copy(known = true) }
            viewModelScope.launch {
                val read = decks.saved() as? NetworkResult.Success ?: return@launch
                _ui.update { ui -> ui.copy(saved = ui.saved + read.data.mapNotNull { it.deckId }) }
            }
        }

        /** "Save the steps", or let them go; [onDone] gets the line to show. */
        fun toggle(
            deck: MomentDeckDto,
            momentId: String,
            onDone: (String) -> Unit,
        ) {
            if (_ui.value.sending != null) return
            val keep = deck.id !in _ui.value.saved
            _ui.update { it.copy(sending = deck.id) }
            viewModelScope.launch {
                when (decks.save(momentId, keep)) {
                    is NetworkResult.Success -> {
                        _ui.update { it.copy(sending = null, saved = if (keep) it.saved + deck.id else it.saved - deck.id) }
                        onDone(if (keep) "Saved the steps' words in your field guide" else "Let the steps go")
                    }
                    is NetworkResult.Failure -> {
                        _ui.update { it.copy(sending = null) }
                        onDone(SAVE_FAILED)
                    }
                }
            }
        }

        /**
         * A step opened by itself (Pulse's list and a link open one Moment) reads the deck's other steps this reader may
         * see and puts them in the ring, in the deck's order where the step showing is, so the bars can open them and a tap
         * on goes to the next step. Steps that ended or that the reader can't open are left out.
         */
        fun join(
            deck: MomentDeckDto,
            showing: String,
            viewer: MomentsViewerViewModel,
        ) {
            val ring = viewer.state.value.ring ?: return
            val held = ring.moments.associateBy { it.id }
            val missing = deck.steps.filter { it !in held }
            if (missing.isEmpty()) return
            viewModelScope.launch {
                val read =
                    moments.moments(missing).associate { it.id to MomentBriefDto(it.id, it.kind, it.createdAt, it.expiresAt, seen = false) }
                val now = viewer.state.value.ring ?: return@launch
                val at = now.moments.indexOfFirst { it.id == showing }
                if (at < 0 || viewer.state.value.brief?.id != showing) return@launch
                val inDeck = deck.steps.toSet()
                val briefs = held + read
                val joined =
                    now.moments.take(at).filter { it.id !in inDeck } +
                        deck.steps.mapNotNull { briefs[it] } +
                        now.moments.drop(at + 1).filter { it.id !in inDeck }
                if (joined.size != now.moments.size) viewer.joinRing(joined, showing)
            }
        }

        fun loadGuide() {
            _guideProblem.value = false
            viewModelScope.launch {
                when (val read = decks.saved()) {
                    is NetworkResult.Success -> _guide.value = read.data
                    is NetworkResult.Failure -> _guideProblem.value = true
                }
            }
        }

        /** "Let it go" from the field guide. */
        fun letGo(deck: MomentSavedDeckDto) {
            viewModelScope.launch {
                if (decks.save(deck.firstMomentId, keep = false) is NetworkResult.Success) {
                    _guide.update { list -> list?.filterNot { it.firstMomentId == deck.firstMomentId } }
                    deck.deckId?.let { id -> _ui.update { it.copy(saved = it.saved - id) } }
                } else {
                    _guideProblem.value = true
                }
            }
        }

        private companion object {
            const val SAVE_FAILED = "The steps couldn't be saved. Try again."
        }
    }

/** Under the viewer's header on a step of a deck (the viewer draws it only while the switch is on). */
@Composable
fun MomentDeckStrip(
    moment: MomentDto,
    mine: Boolean,
    viewer: MomentsViewerViewModel,
    onMessage: (String) -> Unit,
    modifier: Modifier = Modifier,
    viewModel: MomentDeckViewModel = hiltViewModel(),
) {
    val on by viewModel.on.collectAsStateWithLifecycle()
    // A deck the answer couldn't fill (no id or no step number) draws nothing: the Moment plays as today's.
    val deck = moment.deck?.takeIf { on && it.id.isNotBlank() && it.index >= 1 } ?: return
    val viewing by viewer.state.collectAsStateWithLifecycle()
    val ring = viewing.ring?.moments.orEmpty().map { it.id }.toSet()
    var guideOpen by rememberSaveable(moment.id) { mutableStateOf(false) }
    // A step opened by itself brings the deck's other steps into the ring; a reader learns which decks they saved.
    LaunchedEffect(moment.id) {
        viewModel.join(deck, moment.id, viewer)
        if (!mine) viewModel.knowSaved()
    }
    // A photo step holds still (the reader's own pace), and so does any step while the field guide is open over it.
    val holds = moment.kind == "photo" || guideOpen
    DisposableEffect(moment.id, holds) {
        MomentLayerHold.hold(HOLD, moment.id.takeIf { holds })
        onDispose { MomentLayerHold.release(HOLD, moment.id) }
    }
    Column(
        modifier = modifier.fillMaxWidth().padding(horizontal = Spacing.s4).testTag("moments.viewer.deck"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            PantopusIconImage(
                icon = PantopusIcon.ListChecks,
                contentDescription = null,
                size = 15.dp,
                strokeWidth = 2.2f,
                tint = Color.White,
            )
            Text(
                text = "Step ${deck.index} of ${maxOf(deck.count, deck.steps.size)}",
                color = Color.White,
                fontSize = 14.sp,
                fontWeight = FontWeight.Bold,
                modifier = Modifier.weight(1f).testTag("moments.viewer.deck.step"),
            )
            if (!mine) SaveSteps(deck, moment.id, viewModel, onMessage, onOpenGuide = { guideOpen = true })
        }
        if (deck.steps.size > 1) StepBars(deck.steps, showing = moment.id, plays = { it in ring }) { viewer.showInRing(it) }
    }
    if (guideOpen) MomentsFieldGuideSheet(onDismiss = { guideOpen = false })
}

/** "Save the steps" / "Steps saved" (a tap lets them go), and "Open" for the field guide once saved. */
@Composable
private fun SaveSteps(
    deck: MomentDeckDto,
    momentId: String,
    viewModel: MomentDeckViewModel,
    onMessage: (String) -> Unit,
    onOpenGuide: () -> Unit,
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val saved = deck.id in ui.saved
    if (saved) {
        Pill(
            "Open",
            PantopusIcon.BookOpen,
            filled = false,
            tag = "moments.viewer.deck.guide",
            spoken = "Open your field guide",
            onClick = onOpenGuide,
        )
    }
    Pill(
        words = if (saved) "Steps saved" else "Save the steps",
        icon = if (saved) PantopusIcon.Check else PantopusIcon.Bookmark,
        filled = !saved,
        tag = "moments.viewer.deck.save",
        spoken = if (saved) "Steps saved in your field guide. Tap to let them go." else "Save the steps' words in your field guide",
        enabled = ui.sending != deck.id,
    ) { viewModel.toggle(deck, momentId, onMessage) }
}

@Composable
private fun Pill(
    words: String,
    icon: PantopusIcon?,
    filled: Boolean,
    tag: String,
    spoken: String,
    enabled: Boolean = true,
    onClick: () -> Unit,
) {
    Box(
        contentAlignment = Alignment.Center,
        modifier =
            Modifier
                .heightIn(min = 44.dp)
                .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
                .semantics { contentDescription = spoken }
                .testTag(tag),
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(5.dp),
            modifier =
                Modifier
                    .clip(RoundedCornerShape(percent = PILL_PERCENT))
                    .background(if (filled) PantopusColors.primary600 else PantopusColors.studioPillFill)
                    .padding(horizontal = 11.dp, vertical = 6.dp),
        ) {
            icon?.let { PantopusIconImage(icon = it, contentDescription = null, size = 13.dp, strokeWidth = 2.4f, tint = Color.White) }
            Text(words, color = Color.White, fontSize = 13.sp, fontWeight = FontWeight.Bold)
        }
    }
}

/** One bar per step this reader may see; the one showing is filled. A tap or a drag opens a step that plays here. */
@Composable
private fun StepBars(
    steps: List<String>,
    showing: String,
    plays: (String) -> Boolean,
    onOpen: (String) -> Unit,
) {
    // Changing steps during a drag must keep the finger that started it.
    val scrubTo by rememberUpdatedState<(String) -> Unit> { id ->
        if (id != showing && plays(id)) onOpen(id)
    }
    Row(
        horizontalArrangement = Arrangement.spacedBy(4.dp),
        modifier =
            Modifier
                .fillMaxWidth()
                .height(28.dp)
                .pointerInput(steps) {
                    detectHorizontalDragGestures { change, _ ->
                        val share = (change.position.x / size.width.coerceAtLeast(1)).coerceIn(0f, LAST_SHARE)
                        val id = steps[(share * steps.size).toInt()]
                        scrubTo(id)
                    }
                },
    ) {
        steps.forEachIndexed { place, id ->
            val playable = plays(id)
            val fill =
                when {
                    id == showing -> Color.White
                    playable -> PantopusColors.studioPillSecondary
                    else -> PantopusColors.studioPillFill
                }
            Box(
                contentAlignment = Alignment.Center,
                modifier =
                    Modifier
                        .weight(1f)
                        .height(28.dp)
                        .clickable(enabled = playable && id != showing, role = Role.Button) { onOpen(id) }
                        .semantics {
                            contentDescription = "Step ${place + 1}"
                            if (id == showing) stateDescription = "Showing"
                        }.testTag("moments.viewer.deck.bar.${place + 1}"),
            ) {
                Spacer(Modifier.fillMaxWidth().height(6.dp).clip(RoundedCornerShape(percent = PILL_PERCENT)).background(fill))
            }
        }
    }
}

/** The reader's saved steps in their field guide (under the field cards): each step's words, in order; "Let it go". */
@Composable
fun MomentsSavedDecks(viewModel: MomentDeckViewModel = hiltViewModel()) {
    val on by viewModel.on.collectAsStateWithLifecycle()
    if (!on) return
    val decks by viewModel.guide.collectAsStateWithLifecycle()
    val problem by viewModel.guideProblem.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { viewModel.loadGuide() }
    val list = decks.orEmpty()
    if (list.isEmpty() && !problem) return
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s3), modifier = Modifier.fillMaxWidth().testTag("moments.fieldGuide.decks")) {
        Text(
            "Saved steps",
            color = Color.White,
            fontSize = 15.sp,
            fontWeight = FontWeight.Bold,
            modifier = Modifier.padding(top = Spacing.s2).semantics { heading() },
        )
        list.forEach { deck -> SavedDeckRow(deck) { viewModel.letGo(deck) } }
        if (problem) {
            Text("Your saved steps didn't load. Try again.", color = PantopusColors.studioPillSecondary, fontSize = 12.sp)
            Pill("Try again", null, filled = false, tag = "moments.fieldGuide.decks.retry", spoken = "Try again") {
                viewModel.loadGuide()
            }
        }
    }
}

@Composable
private fun SavedDeckRow(
    deck: MomentSavedDeckDto,
    onLetGo: () -> Unit,
) {
    Column(
        verticalArrangement = Arrangement.spacedBy(6.dp),
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(14.dp))
                .background(PantopusColors.studioPillFill)
                .padding(12.dp)
                .testTag("moments.fieldGuide.deck"),
    ) {
        Text(
            if (deck.steps.size == 1) "1 step" else "${deck.steps.size} steps",
            color = Color.White,
            fontSize = 15.sp,
            fontWeight = FontWeight.Bold,
        )
        deck.steps.forEach { step ->
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(
                    "${step.index}. ${step.caption?.takeIf { it.isNotBlank() } ?: "Step ${step.index}"}",
                    color = Color.White,
                    fontSize = 14.sp,
                    fontWeight = FontWeight.SemiBold,
                )
                step.words?.takeIf { it.isNotBlank() }?.let { Text(it, color = PantopusColors.studioPillSecondary, fontSize = 13.sp) }
            }
        }
        if (!deck.open) Text("The steps have faded; their words stay here.", color = PantopusColors.studioPillSecondary, fontSize = 12.sp)
        Pill("Let it go", null, filled = false, tag = "moments.fieldGuide.deck.letGo", spoken = "Let these steps go", onClick = onLetGo)
    }
}

/** The viewer's hold reason for a step (MomentLayerHold). */
private const val HOLD = "deck"

/** A pill's round ends. */
private const val PILL_PERCENT = 50

/** Where a drag past the last bar still opens the last step. */
private const val LAST_SHARE = 0.999f
