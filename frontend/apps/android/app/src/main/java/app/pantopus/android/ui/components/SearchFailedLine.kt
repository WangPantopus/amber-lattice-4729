package app.pantopus.android.ui.components

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Spacing

/**
 * One line under a search box or its results when the search didn't go through: what happened, and Try again. A failed
 * search never reads as one that found nothing.
 */
@Composable
fun SearchFailedLine(
    onRetry: () -> Unit,
    modifier: Modifier = Modifier,
    message: String = "Couldn't search right now.",
    retryTestTag: String = "searchFailedRetry",
) {
    Row(
        modifier = modifier,
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        Text(
            text = message,
            style = PantopusTextStyle.caption,
            color = PantopusColors.appTextMuted,
            // A long sentence wraps and never pushes Try again off the line.
            modifier = Modifier.weight(1f, fill = false),
        )
        Text(
            text = "Try again",
            style = PantopusTextStyle.caption.copy(fontWeight = FontWeight.SemiBold),
            color = PantopusColors.primary600,
            modifier = Modifier.clickable(role = Role.Button, onClick = onRetry).testTag(retryTestTag),
        )
    }
}
