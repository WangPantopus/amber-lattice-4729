package app.pantopus.android.ui.screens.gigs.again

import app.pantopus.android.data.api.models.deals.RequirementPickDto
import app.pantopus.android.data.api.models.gigs.VisitIncludedDto
import app.pantopus.android.ui.screens.gigs.gigInstant
import app.pantopus.android.ui.screens.gigs.quickpost.PostGigV1Form
import java.time.Instant
import java.time.LocalDateTime
import java.time.ZoneId

/**
 * "Look for someone else": the ordinary composer, filled in with the same work. The person reviews and posts it themselves. It
 * holds no name of a helper, no note to one, no price, no list, no address and nothing of how to get in.
 */
data class PublicTaskStart(
    val title: String,
    val words: String?,
    val category: String?,
    /** What the job includes; null where the earlier task had no such list. */
    val includes: List<VisitIncludedDto>?,
    val minutes: Int?,
    /** Only a time that is still ahead is taken along, by the phone's own clock, as the composer shows it. */
    val start: LocalDateTime? = null,
) {
    companion object {
        /** From this page to the composer that opens next, which takes it once. Never written down. */
        private var waiting: PublicTaskStart? = null

        fun give(start: PublicTaskStart) {
            waiting = start
        }

        fun take(): PublicTaskStart? = waiting.also { waiting = null }

        internal fun ahead(iso: String?): LocalDateTime? =
            gigInstant(iso)?.takeIf { it > Instant.now() }?.atZone(ZoneId.systemDefault())?.toLocalDateTime()
    }
}

/** The form with the work filled in; what the composer has of its own stays. */
internal fun PostGigV1Form.startedWith(start: PublicTaskStart): PostGigV1Form =
    copy(
        title = start.title,
        description = start.words.orEmpty(),
        includes = start.includes?.associate { it.key to (it.by ?: RequirementPickDto.BY_HELPER) } ?: includes,
        scheduledAt = start.start ?: scheduledAt,
    )
