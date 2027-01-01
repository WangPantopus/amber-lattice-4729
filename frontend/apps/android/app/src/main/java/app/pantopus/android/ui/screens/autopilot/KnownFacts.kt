@file:Suppress("MatchingDeclarationName")

package app.pantopus.android.ui.screens.autopilot

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.theme.PantopusColors

/** "Open until 3 PM", and where that comes from: never the one without the other. */
data class KnownFacts(
    val facts: List<String> = emptyList(),
    /** "Listed hours, as of November 5. They may have changed." */
    val source: String? = null,
    /** "© OpenStreetMap contributors": a condition of using the list, so it always shows. */
    val credit: String? = null,
    /** The source's own page. */
    val onSource: (() -> Unit)? = null,
)

@Composable
fun KnownFactsLines(
    known: KnownFacts,
    modifier: Modifier = Modifier,
) {
    val source = listOfNotNull(known.source, known.credit).joinToString(" ")
    if (known.facts.isEmpty() && source.isEmpty()) return
    Column(modifier = modifier.padding(top = 4.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        known.facts.forEach {
            Text(it, fontSize = 15.sp, lineHeight = 21.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
        }
        if (source.isNotEmpty()) {
            val linked = known.onSource != null
            Text(
                source,
                fontSize = 13.sp,
                lineHeight = 18.sp,
                color = PantopusColors.appTextSecondary,
                textDecoration = TextDecoration.Underline.takeIf { linked },
                modifier =
                    Modifier
                        .padding(top = 2.dp)
                        .opens(known.onSource, "Open where this comes from")
                        .testTag("idea.source"),
            )
        }
    }
}

internal fun Modifier.opens(
    onOpen: (() -> Unit)?,
    label: String = "Open it",
): Modifier = if (onOpen == null) this else clickable(role = Role.Button, onClickLabel = label, onClick = onOpen)
