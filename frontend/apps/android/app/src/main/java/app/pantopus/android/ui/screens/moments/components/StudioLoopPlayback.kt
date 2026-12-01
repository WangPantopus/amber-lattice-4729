package app.pantopus.android.ui.screens.moments.components

import androidx.media3.common.MediaItem
import androidx.media3.common.Player
import app.pantopus.android.data.api.models.moments.MomentDto

/*
 * "Pulse, reinvented" (CONTRACT 7j; iPhone's `MomentLoopPlayback.swift`): a loop in today's viewer. A video Moment whose
 * answer carries `loop` plays that span over and over, muted, with no sound button, for as long as a photo shows (the
 * viewer's clock, not the video's end, moves on). Only while the switch is on for the person watching: without it no
 * answer carries `loop`, and every video plays once with its sound, exactly as today.
 */
internal object StudioLoopPlayback {
    /** A standby clip is reusable only while both the Moment and its playback span still match. */
    data class Prepared(
        val momentId: String,
        val span: LongRange?,
    )

    /** The span a video Moment repeats, in ms, with the switch on; null plays it as today. */
    fun span(
        moment: MomentDto?,
        studio: Boolean,
    ): LongRange? = moment?.takeIf { studio && it.kind == "video" }?.loop?.span

    /** The Moment on screen is a loop for this person. */
    fun loops(
        moment: MomentDto?,
        studio: Boolean,
    ): Boolean = span(moment, studio) != null

    /** What the player plays: a loop's span only; anything else is today's item for the link. */
    fun item(
        link: String,
        moment: MomentDto?,
        studio: Boolean,
    ): MediaItem {
        val span = span(moment, studio) ?: return MediaItem.fromUri(link)
        return MediaItem
            .Builder()
            .setUri(link)
            .setClippingConfiguration(
                MediaItem.ClippingConfiguration
                    .Builder()
                    .setStartPositionMs(span.first)
                    .setEndPositionMs(span.last + 1)
                    .build(),
            ).build()
    }

    /** A loop's span starts again at its end; every other video ends as today. */
    fun repeatMode(
        moment: MomentDto?,
        studio: Boolean,
    ): Int = if (loops(moment, studio)) Player.REPEAT_MODE_ONE else Player.REPEAT_MODE_OFF
}
