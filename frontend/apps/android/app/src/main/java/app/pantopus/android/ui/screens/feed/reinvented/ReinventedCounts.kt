@file:Suppress("MatchingDeclarationName")

package app.pantopus.android.ui.screens.feed.reinvented

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import app.pantopus.android.data.analytics.PilotEvents
import app.pantopus.android.data.pulse.MADE_FROM_KEY
import app.pantopus.android.data.pulse.MADE_FROM_PULSE
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject

/*
 * What is counted about the new Pulse (the founder, 2026-12-21): that its list was opened, and what became of a post or a
 * Moment started from its +. Sent once and forgotten, with no words, ids, places or names ([PilotEvents]).
 */

/** Why a press on Post posted nothing. */
enum class PulseRefusal(
    val wire: String,
) {
    Kind("kind"),
    Place("place"),
    Title("title"),
    Words("words"),
    Details("details"),
    Server("server"),
}

/** What became of one press on Post. */
sealed interface PulsePress {
    data class Refused(
        val why: PulseRefusal,
    ) : PulsePress

    data object Sent : PulsePress
}

/** Where a composer stands: what leaving it there is counted as. */
enum class PulseMakeStep(
    val wire: String,
) {
    /** "Where": near you, a home, or connections. */
    Where("where"),

    /** "What is this post for?" */
    WhatFor("what_for"),
    Form("form"),
    Studio("studio"),
}

/** Counts in Pulse itself: the list opened, and Moment or Post chosen from its +. */
@HiltViewModel
class ReinventedCountsViewModel
    @Inject
    constructor(
        private val events: PilotEvents,
    ) : ViewModel() {
        /** The list became open: by a [swipe] on it, by its header, or (null) at the size kept for the person. Once a visit each. */
        fun listOpened(swipe: Boolean?) {
            val trigger =
                when (swipe) {
                    true -> "swipe"
                    false -> "header"
                    null -> "remembered"
                }
            events.recordOnce(PilotEvents.Event.PulseListOpened, mapOf("trigger" to trigger))
        }

        fun started(kind: ReinventedCreateKind) =
            events.record(PilotEvents.Event.PulsePostStarted, mapOf("kind" to kind.tag, "trigger" to "chooser"))
    }

/**
 * Counts for one composer or Studio on its own page: only one the new Pulse's + opened ([MADE_FROM_KEY]). Leaving counts
 * whichever way it goes (Cancel, a swipe, system Back), unless something was posted.
 */
@HiltViewModel
class PulseMakeCountsViewModel
    @Inject
    constructor(
        savedState: SavedStateHandle,
        private val events: PilotEvents,
    ) : ViewModel() {
        private val counts = savedState.get<String>(MADE_FROM_KEY) == MADE_FROM_PULSE
        private var step: PulseMakeStep? = null
        private var kind = ReinventedCreateKind.Post
        private var sent = false

        /** What is being made, and where it stands now. */
        fun at(
            step: PulseMakeStep,
            kind: ReinventedCreateKind = ReinventedCreateKind.Post,
        ) {
            this.step = step
            this.kind = kind
        }

        fun press(press: PulsePress) {
            val form = step?.wire ?: return
            when (press) {
                is PulsePress.Refused ->
                    record(PilotEvents.Event.PulsePostRefused, mapOf("action" to form, "decision" to press.why.wire))
                PulsePress.Sent -> {
                    // Several Moments picked together are one start and one post made.
                    if (!sent) record(PilotEvents.Event.PulsePostSent, mapOf("action" to form))
                    sent = true
                }
            }
        }

        override fun onCleared() {
            val left = step ?: return
            if (!sent) record(PilotEvents.Event.PulsePostLeft, mapOf("action" to left.wire))
        }

        private fun record(
            event: PilotEvents.Event,
            meta: Map<String, String>,
        ) {
            if (counts) events.record(event, meta + ("kind" to kind.tag))
        }
    }
