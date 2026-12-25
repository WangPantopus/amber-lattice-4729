package app.pantopus.android.ui.components

import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.theme.PantopusColors

/** What became of a refund this person's bank sent back, in the server's words, under the amount it is about. */
@Composable
fun RefundNote(
    words: String,
    modifier: Modifier = Modifier,
) = Text(
    words,
    fontSize = 14.sp,
    lineHeight = 19.sp,
    fontWeight = FontWeight.SemiBold,
    color = PantopusColors.appText,
    modifier = modifier.testTag("refundNote"),
)
