package app.pantopus.android.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.IconButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Spacing

/**
 * What Today's and Pulse's `[🔍] [+]` open (nav simplification spec 2.1): the Order, book & shop doorway, and the
 * Create or ask sheet. Set by `RootTabScreen` while it shows; null elsewhere (previews, tests), where the buttons draw
 * nothing, as [MessagesButton] does.
 */
data class CreateAskEntry(
    val openShop: () -> Unit,
    val openCreate: () -> Unit,
)

object CreateAskEntryHolder {
    var current: CreateAskEntry? by mutableStateOf(null)
}

/** `🔍`: "Order, book & shop", beside the chat button on Today and Pulse. */
@Composable
fun ShopSearchButton(
    testTag: String,
    modifier: Modifier = Modifier,
    size: Dp = Spacing.s12,
    /** A shopping bag where the screen already has a search of its own (Pulse, reinvented's map lens). */
    icon: PantopusIcon = PantopusIcon.Search,
) {
    val entry = CreateAskEntryHolder.current ?: return
    IconButton(
        onClick = entry.openShop,
        modifier = modifier.size(size).testTag(testTag).semantics { contentDescription = "Order, book and shop" },
    ) {
        PantopusIconImage(icon = icon, contentDescription = null, size = Spacing.s5, tint = PantopusColors.appText)
    }
}

/** `+`: "Create or ask", a filled circle beside the chat button on Today and Pulse. */
@Composable
fun CreateAskButton(
    testTag: String,
    modifier: Modifier = Modifier,
    size: Dp = Spacing.s12,
) {
    val entry = CreateAskEntryHolder.current ?: return
    IconButton(
        onClick = entry.openCreate,
        modifier = modifier.size(size).testTag(testTag).semantics { contentDescription = "Create or ask" },
    ) {
        Box(
            contentAlignment = Alignment.Center,
            modifier = Modifier.size(30.dp).clip(CircleShape).background(PantopusColors.primary600),
        ) {
            PantopusIconImage(
                icon = PantopusIcon.Plus,
                contentDescription = null,
                size = 18.dp,
                strokeWidth = 2.6f,
                tint = PantopusColors.appTextInverse,
            )
        }
    }
}
