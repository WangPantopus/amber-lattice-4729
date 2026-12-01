package app.pantopus.android.ui.screens.moments.deck

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.screens.feed.reinvented.after.TogetherStudio
import app.pantopus.android.ui.screens.moments.compose.MomentsComposeUiState
import app.pantopus.android.ui.screens.moments.studio.studioPair
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.Spacing
import java.util.UUID

/*
 * A step deck in the Studio ("Pulse, reinvented" phase 2, PHASE-2 piece 7; CONTRACT 7g; the iPhone's
 * `MomentsStudioDeck.swift`): two to four photos or videos of one recipe or repair, picked together in the library, posted
 * one by one as today's several are, each with its own caption and its own voice tip. The drawer of the first offers
 * "Post these 3 as steps", off by default; on, every step says which it is, and the Studio says once that readers can
 * save the steps' words. Under a made-up name, as a before and after, or for a video posted in parts, nothing of it is
 * sent. Each step is an ordinary Moment to anyone whose switch is off. Hung on the Studio by one line each (the hook
 * rule): the drawer's row, the stage's [MomentsStudioDeckStage], and the key on the create request ([StudioDeck.fields]).
 */

/** The deck being made in the Studio open now; null sends nothing. */
object StudioDeck {
    /** Its id (the same on every step), how many steps, and whether the first went out carrying it. */
    data class Deck(
        val count: Int,
        val id: String = UUID.randomUUID().toString().lowercase(),
        val started: Boolean = false,
    )

    val deck = mutableStateOf<Deck?>(null)

    fun clear() {
        deck.value = null
    }

    /** The deck may go with this Moment: a photo or a video under the person's own name, not a before and after. */
    internal fun fits(state: MomentsComposeUiState): Boolean = state.media != null && !state.madeUp && state.studioPair == null

    /** Where the one in the Studio is among several picked together (1 for the first); null for one alone. */
    internal fun step(state: MomentsComposeUiState): Int? = state.pickedAt.takeIf { state.pickedTogether > 1 && it >= 1 }

    /** "Post these N as steps" may be chosen: the first of two to four picked together. */
    internal fun offers(state: MomentsComposeUiState): Boolean = state.pickedTogether in 2..MOST && step(state) == 1 && fits(state)

    /**
     * The `deck` key for the Moment the Studio is making now, or nothing: the switch on, the Studio on screen, a deck
     * chosen for exactly these, its first step already out (or this is it), and never a video posted in parts. Taking the
     * first step marks the deck started, so the ones after it may follow (the server refuses a later step otherwise).
     */
    fun fields(state: MomentsComposeUiState): Map<String, Any> {
        val chosen = deck.value?.takeIf { sendsFor(it, state) } ?: return emptyMap()
        val step = step(state) ?: return emptyMap()
        if (step == 1 && !chosen.started) deck.value = chosen.copy(started = true)
        return mapOf("deck" to mapOf("id" to chosen.id, "index" to step, "count" to chosen.count))
    }

    /** [chosen] goes with the Moment the Studio on screen is making now (switch on), as its first step or after it. */
    private fun sendsFor(
        chosen: Deck,
        state: MomentsComposeUiState,
    ): Boolean {
        val staged = TogetherStudio.owner?.switchOn == true && TogetherStudio.staged.value
        val these = chosen.count == state.pickedTogether && fits(state) && state.videoParts <= 1
        val step = step(state) ?: return false
        return staged && these && (step == 1 || chosen.started)
    }

    /** At most four steps (CONTRACT 7g). */
    const val MOST = 4
}

/**
 * On the Studio's stage (no drawing, no touch): drops a deck that was not finished when the Studio leaves, or when the
 * ones picked together change under it (before and after, a photostrip, or a new pick).
 */
@Composable
fun MomentsStudioDeckStage(state: MomentsComposeUiState) {
    DisposableEffect(Unit) { onDispose { StudioDeck.clear() } }
    LaunchedEffect(state.pickedTogether, state.pickedAt) {
        val chosen = StudioDeck.deck.value ?: return@LaunchedEffect
        if (chosen.count != state.pickedTogether || (state.pickedAt <= 1 && chosen.started)) StudioDeck.clear()
    }
}

/** The drawer's row: "Post these 3 as steps" on the first, "Step 2 of 3" on the ones after it. */
@Composable
fun MomentsStudioDeckRow(state: MomentsComposeUiState) {
    val chosen by StudioDeck.deck
    val step = StudioDeck.step(state) ?: return
    val first = step == 1
    val later = chosen != null && !first && StudioDeck.fits(state)
    if (!StudioDeck.offers(state) && !later) return
    val on = chosen != null && (first || chosen?.started == true)
    val title = if (first) "Post these ${state.pickedTogether} as steps" else "Step $step of ${state.pickedTogether}"
    val line =
        when {
            !on -> "One recipe or repair, step by step. Each gets its own words and voice tip."
            first -> "Readers can save your steps' words."
            else -> "Off, this one and the rest go as their own Moments."
        }
    Row(
        modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp).padding(horizontal = Spacing.s5).testTag("moments.studio.deck.row"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Text(text = title, fontSize = 15.sp, fontWeight = FontWeight.Medium, color = PantopusColors.appText)
            Text(text = line, fontSize = 12.5.sp, lineHeight = 16.sp, color = PantopusColors.appTextSecondary)
        }
        Switch(
            checked = on,
            onCheckedChange = { wanted ->
                // Started only on the first; on a later step it can only be switched off (the rest go as their own).
                StudioDeck.deck.value =
                    when {
                        !wanted -> null
                        first -> chosen ?: StudioDeck.Deck(count = state.pickedTogether)
                        else -> chosen
                    }
            },
            modifier = Modifier.testTag("moments.studio.deck").semantics { contentDescription = "$title. $line" },
            colors =
                SwitchDefaults.colors(
                    checkedTrackColor = PantopusColors.primary600,
                    uncheckedTrackColor = PantopusColors.momentSwitchTrack,
                    uncheckedBorderColor = PantopusColors.momentSwitchTrack,
                    uncheckedThumbColor = Color.White,
                ),
        )
    }
}
