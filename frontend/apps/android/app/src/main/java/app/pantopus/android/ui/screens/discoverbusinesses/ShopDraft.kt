package app.pantopus.android.ui.screens.discoverbusinesses

import androidx.compose.runtime.Composable
import app.pantopus.android.core.LaunchFeatures
import app.pantopus.android.ui.components.CreateAskEntryHolder

/**
 * Words somebody brings to "Order, book & shop" from another page ("Find it nearby" on a plan's bring list). They stand in its
 * box as a draft: nothing is looked for until the person searches or changes them. Only the words come along, and only in
 * the app's own memory.
 */
object ShopDraft {
    private var words: String? = null

    /** The draft, once. */
    fun take(): String? = words.also { words = null }

    /** What a tap on "Find it nearby" does for [label]; null where that page isn't there to open. */
    @Composable
    fun opener(): ((label: String) -> Unit)? {
        val openShop = CreateAskEntryHolder.current?.openShop?.takeIf { LaunchFeatures.businessDirectory } ?: return null
        return { label ->
            words = label.trim().takeIf(String::isNotEmpty)
            openShop()
        }
    }
}
