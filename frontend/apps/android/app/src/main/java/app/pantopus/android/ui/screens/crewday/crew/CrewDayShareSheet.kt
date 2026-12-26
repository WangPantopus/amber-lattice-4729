package app.pantopus.android.ui.screens.crewday.crew

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.Build
import android.print.PrintManager
import android.webkit.WebView
import android.webkit.WebViewClient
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
import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.qrcode.QRCodeWriter
import com.google.zxing.qrcode.decoder.ErrorCorrectionLevel

/** The words on the card to hand out: the invitation's, never a quote, a home or who has booked. */
private data class CardWords(
    val title: String,
    val above: List<String>,
    val below: List<String>,
)

private fun cardWords(day: CrewDayDetailDto): CardWords {
    val price = day.priceOptions.orEmpty().firstOrNull { !it.needsLook && it.priceCents != null }
    val going =
        if (day.confirmed) {
            "${day.crew?.name ?: "The crew"} is coming that day."
        } else {
            "It goes ahead with ${day.minHomes ?: 0} homes by ${day.decideByText.orEmpty()}. No charge if it falls through."
        }
    return CardWords(
        title = day.serviceLabel,
        above = listOfNotNull("${day.streetLabel}, ${day.city}", "${day.dateText}, ${day.windowText}", day.crew?.name),
        below =
            listOfNotNull(
                price?.priceCents?.let { "${price.label} homes ${crewDollars(it)}" + if (day.taxIncluded) " including tax" else "" },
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
            { context.printCard(words, day.shareUrl) },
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

private const val QUIET_ZONE = 2

/** The code as an SVG path, so it prints sharp at any size. */
private fun qrSvg(url: String): String {
    val hints = mapOf(EncodeHintType.ERROR_CORRECTION to ErrorCorrectionLevel.M, EncodeHintType.MARGIN to QUIET_ZONE)
    val code = QRCodeWriter().encode(url, BarcodeFormat.QR_CODE, 1, 1, hints)
    val path =
        buildString {
            for (y in 0 until code.height) for (x in 0 until code.width) if (code[x, y]) append("M$x ${y}h1v1h-1z")
        }
    return "<svg viewBox='0 0 ${code.width} ${code.height}' width='300' height='300' shape-rendering='crispEdges'><path d='$path'/></svg>"
}

/** The page being laid out for the printer: a WebView nobody holds can be collected before the printer asks for it. */
private var printing: WebView? = null

private fun Context.printCard(
    words: CardWords,
    url: String,
) {
    val printer = getSystemService(PrintManager::class.java) ?: return
    val lines = { list: List<String> -> list.joinToString("") { "<p>${it.escaped()}</p>" } }
    val html =
        "<html><head><meta charset='utf-8'><style>body{font-family:sans-serif;text-align:center;padding:48px 24px}" +
            "h1{font-size:34px;margin:0 0 12px}p{font-size:20px;line-height:1.4;margin:4px 0}svg{margin:28px 0}</style></head><body>" +
            "<h1>${words.title.escaped()}</h1>${lines(words.above)}${qrSvg(url)}${lines(words.below)}</body></html>"
    val page = WebView(this)
    printing = page
    page.webViewClient =
        object : WebViewClient() {
            override fun onPageFinished(
                view: WebView,
                loaded: String?,
            ) {
                runCatching { printer.print(JOB, view.createPrintDocumentAdapter(JOB), null) }
                printing = null
            }
        }
    page.loadDataWithBaseURL(null, html, "text/html", "utf-8", null)
}

private const val JOB = "Crew Day card"

private fun String.escaped(): String = replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
