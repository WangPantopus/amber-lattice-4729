@file:Suppress("PackageNaming", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.inbox.conversation

import androidx.compose.runtime.Immutable
import app.pantopus.android.core.LaunchFeatures
import app.pantopus.android.data.ai.AIComposerDraft
import app.pantopus.android.data.api.models.ideas.IdeaAnswerDto
import app.pantopus.android.ui.screens.compose.pulse.PulseComposeDraftFields

/** A draft's text for the composer it opens: a post's body (with its type and headline), or a Support Train's story. */
@Immutable
data class ChatAIDraftPrefill(
    val body: String,
    /** The assistant's post type (`lost_found`, `event`, …), for posts. */
    val postType: String? = null,
    /** A post's headline, when the draft has one. */
    val title: String? = null,
    /** A post's exact type and its event, deal, lost-and-found and heads-up fields. */
    val post: PulseComposeDraftFields? = null,
)

/**
 * The household's pickup days as the assistant read them. Save writes them through
 * `PUT /api/homes/:id/calendar/pickup-day`, as the Today editor does.
 */
@Immutable
data class ChatAIPickupSchedule(
    val homeId: String,
    /** MO TU WE TH FR SA SU */
    val garbageWeekday: String,
    /** `not_set`, `weekly` or `biweekly`. */
    val recyclingFrequency: String,
    val recyclingNextDate: String? = null,
    /** Null until the person taps Save. */
    val save: ChatAIPickupSave? = null,
)

sealed interface ChatAIPickupSave {
    data object Saving : ChatAIPickupSave

    data object Saved : ChatAIPickupSave

    data class Failed(val message: String) : ChatAIPickupSave
}

@Immutable
data class ChatAIDraftCard(
    val id: String,
    val type: String,
    val title: String,
    val summary: String? = null,
    val priceLabel: String? = null,
    val valid: Boolean = true,
    /** What "Use draft" carries into the composer. */
    val prefill: ChatAIDraftPrefill? = null,
    /** A pickup-days card's schedule and where its Save stands. */
    val pickup: ChatAIPickupSchedule? = null,
    /** An action card (type `action`): its fields, buttons and how they went. */
    val action: ChatAIActionCard? = null,
    /** A Moment, a letter or a Christmas card: what its button carries into the app's own composer. */
    val opens: AIComposerDraft? = null,
    /** Lines under the summary: how long and for whom, the kind of letter, when the card arrives. */
    val details: List<String> = emptyList(),
    /** One idea nearby, or the question of where they are (`finding_things`); it goes by itself when it isn't true any more. */
    val idea: IdeaAnswerDto? = null,
) {
    /** Launch cut: a task (#4) or listing (#3) draft opens a composer hidden for the first launch. */
    val isLaunchAvailable: Boolean
        get() =
            when (type) {
                "gig" -> LaunchFeatures.openGigs
                "listing" -> LaunchFeatures.marketplace
                else -> true
            }
}
