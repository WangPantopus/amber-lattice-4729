package app.pantopus.android.ui.screens.feed.reinvented.window

import androidx.compose.foundation.layout.Row
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.ui.screens.feed.pulse.PulsePostCopy
import app.pantopus.android.ui.screens.feed.reinvented.ReinventedFollowViewModel
import app.pantopus.android.ui.screens.feed.reinvented.ReinventedPulseViewModel
import app.pantopus.android.ui.screens.feed.reinvented.after.PulsePassItOn

/** The same actions and permission as the current list card, including a list following the map. */
@Composable
internal fun WindowPostActions(
    postId: String,
    following: Boolean,
    pulse: ReinventedPulseViewModel = hiltViewModel(),
    follow: ReinventedFollowViewModel = hiltViewModel(),
) {
    val cards = if (following) follow.cards else pulse.cards
    val current by cards.cards.collectAsStateWithLifecycle()
    val list = if (following) follow.state.collectAsStateWithLifecycle().value.list else pulse.state.collectAsStateWithLifecycle().value
    val card = current.firstOrNull { it.id == postId }
    val travel = list.items.firstOrNull { it.id == postId }?.travel
    if (card == null && travel?.mayPass(pulse.viewer) != true) return
    Row(verticalAlignment = Alignment.CenterVertically) {
        if (card != null && card.canRepost) {
            TextButton(onClick = { cards.openRepostChooser(postId) }, modifier = Modifier.testTag("reinventedPulse.window.repost")) {
                Text(if (card.actions.isReposted) PulsePostCopy.UNDO_REPOST else PulsePostCopy.REPOST)
            }
        }
        PulsePassItOn(postId, travel, pulse.viewer)
    }
}
