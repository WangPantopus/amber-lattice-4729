package app.pantopus.android.data.takencare

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Something was turned on while everything is paused (contract section 5), here or in Ask Pantopus: the server saved it
 * and said `"paused": true`. The app then asks once, over whatever is on show, whether to resume everything.
 */
@Singleton
class PausedAsk
    @Inject
    constructor() {
        private val _open = MutableStateFlow(false)

        /** The question is on screen. */
        val open: StateFlow<Boolean> = _open.asStateFlow()

        /** [paused] as the server's answer said it; anything but a clear true asks nothing. */
        fun turnedOn(paused: Boolean?) {
            if (paused == true) _open.value = true
        }

        /** Everything is paused, as the last answer about it said. */
        @Volatile var everythingPaused: Boolean = false

        /** A plan set to repeat in its own form: that answer names no pause, so the last one known decides. */
        fun repeatStarted() = turnedOn(everythingPaused)

        fun close() {
            _open.value = false
        }

        /** Another account, or the switch went off: what the last one's answers said says nothing here. */
        fun reset() {
            everythingPaused = false
            close()
        }
    }
