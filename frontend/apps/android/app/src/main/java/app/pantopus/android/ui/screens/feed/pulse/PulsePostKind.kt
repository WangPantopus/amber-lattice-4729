package app.pantopus.android.ui.screens.feed.pulse

import androidx.compose.runtime.Immutable
import app.pantopus.android.data.api.models.feed.FeedPost
import app.pantopus.android.data.api.models.posts.PostDetailDto
import app.pantopus.android.ui.screens.compose.pulse.PulseSafetyAlertKind

/**
 * What the new Pulse (`pulse_reinvented`) calls a post: one name for each kind, and the one line its card shows, the same
 * on web, iPhone and Android (founder, 2026-12-21). It goes by the raw `post_type`, because [PulseIntent] groups kinds
 * that have names of their own (`share`, `offer`, `personal_update` and `general` are all its "Post"). The older Pulse
 * keeps [PulseIntent]'s names, so a component both draw is told by its caller which to use.
 */
@Immutable
data class PulsePostKind(
    val postType: String?,
    /** A plan's own post (`post_metadata.plan`). */
    val isPlan: Boolean = false,
    /** A story Today's Around you posted for an outlet is named by its topic, as its chip is. */
    val topic: String? = null,
    val lostFoundType: String? = null,
    val safetyAlertKind: String? = null,
    /** A question solved, or a lost or found thing claimed. */
    val isSolved: Boolean = false,
    /** How many people chose "Want to go". */
    val wantToGo: Int = 0,
) {
    val name: String get() = topic ?: pulseKindName(postType, isPlan)

    /** The card's one line: the name, then how it stands ("Question · 3 answers", "Heads-up · Road hazard"). */
    fun line(
        answers: Int,
        going: Int,
    ): String {
        if (topic != null) return topic
        val stands =
            when (postType) {
                "ask_local" -> if (isSolved) "solved" else answerWords(answers)
                "alert" -> alertWords(safetyAlertKind)
                "lost_found" -> "claimed".takeIf { isSolved }
                "recommendation", "share" -> "$wantToGo want to go".takeIf { wantToGo > 0 }
                "event" -> "$going going".takeIf { going > 0 }
                else -> null
            }
        return listOfNotNull(lostOrFound() ?: name, stands).joinToString(" · ")
    }

    private fun lostOrFound(): String? =
        when (lostFoundType.takeIf { postType == "lost_found" }) {
            "lost" -> "Lost"
            "found" -> "Found"
            else -> null
        }

    companion object {
        private const val WANT_TO_GO = "want_to_go"

        fun of(
            post: FeedPost,
            /** The viewer marked it solved here, ahead of the next read. */
            solvedHere: Boolean = false,
        ): PulsePostKind =
            PulsePostKind(
                postType = post.postType,
                isPlan = post.isPlanPost,
                topic = aroundTopicTitle(post.aroundYou),
                lostFoundType = post.lostFoundType,
                safetyAlertKind = post.safetyAlertKind,
                isSolved = solvedHere || post.resolvedAt != null || post.state == "solved" || post.resolution == "answered",
                wantToGo = post.signals?.firstOrNull { it.signal == WANT_TO_GO }?.count ?: 0,
            )

        /** For the post's page, which names its kind; how the post stands is the card's to say. */
        fun of(post: PostDetailDto): PulsePostKind =
            PulsePostKind(
                postType = post.postType,
                isPlan = post.isPlanPost,
                topic = aroundTopicTitle(post.lifecycleMetadata?.aroundYou),
                lostFoundType = post.lostFoundType,
                safetyAlertKind = post.safetyAlertKind,
            )

        private fun answerWords(answers: Int): String =
            when (answers) {
                0 -> "no answers yet"
                1 -> "1 answer"
                else -> "$answers answers"
            }

        /** What a Heads-up warns of, in the composer's words; null for "Other", which says nothing more. */
        private fun alertWords(kind: String?): String? {
            val key = kind?.trim()?.takeIf { it.isNotEmpty() && it != PulseSafetyAlertKind.Other.key } ?: return null
            return PulseSafetyAlertKind.labelFor(key)
        }
    }
}

/** The new Pulse's one name for a `post_type`. */
internal fun pulseKindName(
    postType: String?,
    isPlan: Boolean = false,
): String =
    when (postType) {
        "ask_local" -> "Question"
        "alert" -> "Heads-up"
        "lost_found" -> "Lost and found"
        "recommendation", "share" -> "Spot"
        "local_update", "personal_update", "announcement" -> "Update"
        "event" -> if (isPlan) "Plan" else "Event"
        "neighborhood_win" -> "Local win"
        "visitor_guide" -> "Visitor guide"
        "deal" -> "Deal"
        "offer", "service_offer" -> "Offer"
        else -> "Post"
    }
