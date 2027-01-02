package app.pantopus.android.ui.screens.crewday.crew

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.Build
import android.widget.Toast
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import app.pantopus.android.data.api.models.crewday.CrewDayDetailDto
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayHeading
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDaySheet
import app.pantopus.android.ui.screens.crewday.crewDollars
import app.pantopus.android.ui.screens.crewday.shareCrewDay
import app.pantopus.android.ui.screens.scheduling.bookingpage.QrCanvas
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

private fun cardWords(day: CrewDayDetailDto): CrewDayCardWords {
    val price = day.priceOptions.orEmpty().firstOrNull { !it.needsLook && it.priceCents != null }
    val going =
        if (day.confirmed) {
            "${day.crew?.name ?: "The crew"} is coming that day."
        } else {
            "It goes ahead with ${day.minHomes ?: 0} homes by ${day.decideByText.orEmpty()}. No charge if it falls through."
        }
    return CrewDayCardWords(
        title = day.serviceLabel,
        above = listOfNotNull("${day.streetLabel}, ${day.city}", "${day.dateText}, ${day.windowText}", day.crew?.name),
        below =
            listOfNotNull(
                price?.priceCents?.let {
                    when {
                        price.taxAdded -> "${price.label} homes about ${crewDollars(it)} with tax"
                        day.taxIncluded -> "${price.label} homes ${crewDollars(it)} including tax"
                        else -> "${price.label} homes ${crewDollars(it)}"
                    }
                },
                "Scan to see what's included or ask about your home. You can decide later.",
                going,
            ),
    )
}

/** The invitation to hand out: its link, and a card with its QR code to print. */
@Composable
internal fun CrewDayShareSheet(
    day: CrewDayDetailDto,
    onPreview: () -> Unit,
    onClose: () -> Unit,
) {
    val context = LocalContext.current
    val words = cardWords(day)
    val second = CrewDayButtonStyle.Secondary
    CrewDaySheet("Street invitation", onClose, "crewDay.shareSheet", subhead = "The same for every home. It never shows who has booked.") {
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(Radii.xl))
                    .background(PantopusColors.appSurface)
                    .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.xl))
                    .padding(Spacing.s4),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(Spacing.s1),
        ) {
            CrewDayHeading(words.title, style = PantopusTextStyle.h3)
            words.above.forEach { CardLine(it) }
            QrCanvas(
                day.shareUrl,
                Modifier.padding(vertical = Spacing.s3).size(176.dp).semantics { contentDescription = "QR code that opens the invitation" },
            )
            words.below.forEach { CardLine(it) }
        }
        CrewDayButton(
            "Share the link",
            { context.shareCrewDay(day.title, day.dateText, day.windowText, day.shareUrl) },
            Modifier.testTag("crewDay.shareLink"),
            icon = PantopusIcon.Share,
        )
        CrewDayButton(
            "Print a card",
            { context.printCrewDayCard(words, day.shareUrl) },
            Modifier.testTag("crewDay.print"),
            second,
            PantopusIcon.Printer,
        )
        CrewDayButton("Preview", onPreview, style = second, icon = PantopusIcon.Eye)
        CrewDayButton("Copy the link", { context.copyLink(day.shareUrl) }, style = second, icon = PantopusIcon.Copy)
        CrewDayQuiet(day.shareUrl, Modifier.fillMaxWidth(), TextAlign.Center)
    }
}

@Composable
private fun CardLine(text: String) =
    Text(text, style = PantopusTextStyle.small, color = PantopusColors.appText, textAlign = TextAlign.Center)

private fun Context.copyLink(url: String) {
    getSystemService(ClipboardManager::class.java)?.setPrimaryClip(ClipData.newPlainText("Crew Day invitation", url))
    // Android 13 and later say so themselves.
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) Toast.makeText(this, "Link copied.", Toast.LENGTH_SHORT).show()
}
