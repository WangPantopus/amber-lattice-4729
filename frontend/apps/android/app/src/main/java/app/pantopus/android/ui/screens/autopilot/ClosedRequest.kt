package app.pantopus.android.ui.screens.autopilot

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.theme.PantopusColors

/** A request's link opened after its deadline: it says so, and that nothing is asked of the person any more. */
@Composable
fun ClosedRequestPage(
    asker: PersonDot,
    askedBy: String,
    words: String,
    footer: String,
    modifier: Modifier = Modifier,
) = Column(modifier = modifier.fillMaxSize().background(PantopusColors.appSurface).systemBarsPadding()) {
    Column(
        modifier =
            Modifier
                .weight(1f)
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 24.dp, vertical = 32.dp)
                .testTag("closedRequest"),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Text("Pantopus", fontSize = 17.sp, lineHeight = 22.sp, fontWeight = FontWeight.Bold, color = PantopusColors.primary600)
        Row(
            modifier = Modifier.padding(top = 40.dp).semantics(mergeDescendants = true) {},
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            PersonCircle(asker, size = 48.dp)
            Text(askedBy, fontSize = 18.sp, lineHeight = 24.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appTextSecondary)
        }
        Text(
            "This request has closed",
            fontSize = 30.sp,
            lineHeight = 36.sp,
            fontWeight = FontWeight.Bold,
            letterSpacing = (-0.8).sp,
            color = PantopusColors.appText,
            modifier = Modifier.semantics { heading() },
        )
        Text(words, fontSize = 18.sp, lineHeight = 26.sp, color = PantopusColors.appTextSecondary)
    }
    Text(
        footer,
        fontSize = 14.sp,
        lineHeight = 19.sp,
        color = PantopusColors.appTextSecondary,
        textAlign = TextAlign.Center,
        modifier = Modifier.fillMaxWidth().padding(24.dp),
    )
}
