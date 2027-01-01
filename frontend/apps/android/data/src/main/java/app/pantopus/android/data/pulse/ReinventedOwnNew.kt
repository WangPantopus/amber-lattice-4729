package app.pantopus.android.data.pulse

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import javax.inject.Inject
import javax.inject.Singleton

/** On the composer's and the Studio's pages: opened from the new Pulse's + ([MADE_FROM_PULSE]), not from elsewhere. */
const val MADE_FROM_KEY = "from"
const val MADE_FROM_PULSE = "pulse"

/** A Post begun elsewhere (Create or ask, search) while the new Pulse is on: it opens on the words too, and Pulse counts nothing. */
const val MADE_ON_WORDS = "words"

/** The person's own newest post or Moment, made from the new Pulse's + and up now. */
data class ReinventedOwnNew(
    val id: String,
    val isMoment: Boolean,
    /** Posted to connections, or with no place: Close circle lists it. Else Around me does. */
    val inCircle: Boolean,
    /** What Pulse says about it. */
    val line: String,
    /** Pulse has said its line. */
    val said: Boolean = false,
    /** Its row hasn't stood in Pulse's list yet, and may still come. */
    val waits: Boolean = true,
)

/**
 * The person's own new post first in its list (the founder, 2026-12-21: it was not in view after posting). Both lists ask
 * for it first (`first`) until the person pulls to refresh, changes the reach or the filters, or the app is closed. Kept
 * here because the composer most often still covers Pulse when the post is up: what is new, where it went and the line wait
 * until Pulse shows again.
 */
@Singleton
class ReinventedOwnNewStore
    @Inject
    constructor() {
        private val _new = MutableStateFlow<ReinventedOwnNew?>(null)
        val new: StateFlow<ReinventedOwnNew?> = _new.asStateFlow()

        /** When the row of a new one last came up in Pulse's list, in milliseconds since the phone started; null before one did. */
        @Volatile
        var shownAt: Long? = null
            private set

        /** The id a read of [circle]'s list (else Around me's) asks for first; null when the newest isn't that list's. */
        fun first(circle: Boolean): String? = _new.value?.takeIf { it.inCircle == circle }?.id

        fun made(new: ReinventedOwnNew) {
            _new.value = new
        }

        /** Pulse said the line of [id]. */
        fun said(id: String) = _new.update { if (it?.id == id) it.copy(said = true) else it }

        /** The row of [id] stands in Pulse's list since [at]; null: it never came. */
        fun shown(
            id: String,
            at: Long?,
        ) {
            if (at != null) shownAt = at
            _new.update { if (it?.id == id) it.copy(waits = false) else it }
        }

        /** The person asked for the list as it is (a pull, a reach, the filters). */
        fun forget() {
            _new.value = null
        }

        /** Signed out: nothing of that account stays. */
        fun clearAccount() {
            forget()
            shownAt = null
        }
    }
