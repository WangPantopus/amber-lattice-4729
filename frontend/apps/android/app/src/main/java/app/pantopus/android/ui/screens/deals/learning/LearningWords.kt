@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.learning

import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.deals.dealCode
import app.pantopus.android.data.deals.isUnheard

/** The sentences the app holds itself (docs/product/deal-agent/10-learning-contract.md, section 11), word for word. */
object LearningWords {
    const val NOTHING_CHANGED = "I couldn’t confirm that. Nothing changed yet."
    const val CHECK_MEMORY = "I couldn’t confirm that. Check What Pantopus remembers."
    const val REMEMBERED = "Remembered. You can change or forget it any time."
    const val NOT_AGAIN = "Okay. I won’t ask again."
    const val ONCE = "Just this time. Nothing was kept."
    const val MAY_ASK = "I may ask about it again."
    const val OFFLINE = "You’re offline. This can’t be changed right now."
    const val MEMORY = "What Pantopus remembers"
    const val LEARN_FROM = "What I can learn from"
}

/** `deal_learning` went off meanwhile. */
internal val NetworkError.isLearningOff: Boolean get() = dealCode == "LEARNING_OFF"

/** Forgotten on another device, or not theirs. */
internal val NetworkError.isGone: Boolean get() = code == NOT_FOUND && !isLearningOff

private const val NOT_FOUND = 404

/** The server's own reason, or [unheard] when no answer came. */
internal fun NetworkError.said(unheard: String): String = if (isUnheard) unheard else message
