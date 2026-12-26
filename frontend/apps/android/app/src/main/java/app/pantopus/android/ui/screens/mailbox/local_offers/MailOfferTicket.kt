@file:Suppress("PackageNaming", "MagicNumber", "LongMethod", "CyclomaticComplexMethod", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.mailbox.local_offers

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import coil.compose.SubcomposeAsyncImage

/** What a mail coupon's ticket says. Every word is the server's or the composer's own. */
data class MailOfferTicketModel(
    val businessName: String,
    val initials: String? = null,
    val logoUrl: String? = null,
    val verified: Boolean = false,
    /** "0.4 mi · Local offer" */
    val businessLine: String? = null,
    /** "25% OFF"; a postcard's or a note's ticket has none and leads with [headline]. */
    val discountLabel: String? = null,
    val headline: String? = null,
    val subline: String? = null,
    /** "$8 minimum · 1 per home" */
    val termsLine: String? = null,
    /** "14 days left" */
    val daysLeftLabel: String? = null,
    /** "BO-7K9M-2P4X" once the home has a code; "Single use" until then. */
    val code: String? = null,
    /** Greyed: the offer ended or was used. */
    val spent: Boolean = false,
    /** The single-use stub past the tear line: a coupon has one, a postcard or a note doesn't. */
    val stub: Boolean = true,
    /** "Verified business · State license on file", as the server words it. */
    val verificationText: String? = null,
    val heroImageUrl: String? = null,
)

/**
 * The perforated coupon ticket (design A17.5, as Wave E's mailer): a warm amber card with the verified pill and the
 * days left, the business, the discount in heavy numerals, and a single-use stub past a dashed tear line with a punch
 * at each end. The same ticket is the resident's coupon and the composer's live preview.
 */
@Composable
fun MailOfferTicket(
    model: MailOfferTicketModel,
    modifier: Modifier = Modifier,
    /** The page behind the ticket, which the two punches show through. */
    punchColor: Color = PantopusColors.appBg,
) {
    val ink = if (model.spent) PantopusColors.appTextSecondary else PantopusColors.warmAmber
    val body = if (model.spent) PantopusColors.appTextSecondary else PantopusColors.warningDeep
    val quiet = if (model.spent) PantopusColors.appTextMuted else PantopusColors.warningStrong
    val shape = RoundedCornerShape(18.dp)
    val paper =
        if (model.spent) {
            Brush.linearGradient(listOf(PantopusColors.appSurfaceSunken, PantopusColors.appSurfaceSunken))
        } else {
            Brush.linearGradient(listOf(PantopusColors.warmAmberSoft, PantopusColors.warmAmberBg))
        }
    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .shadow(
                    if (model.spent) 0.dp else 6.dp,
                    shape,
                    ambientColor = PantopusColors.warmAmber,
                    spotColor = PantopusColors.warmAmber,
                )
                .clip(shape)
                .background(paper)
                .testTag("mailOfferTicket"),
    ) {
        // The business's photo, 16:9 as the server cropped it.
        model.heroImageUrl?.takeIf { it.isNotBlank() }?.let { photo ->
            SubcomposeAsyncImage(
                model = photo,
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxWidth().aspectRatio(16f / 9f).testTag("mailOfferTicket.photo"),
            )
        }
        TicketBody(model, punchColor, ink, body, quiet)
    }
}

/** The pills in a line; under each other at large text, where a wrapped line isn't measured and the terms were cut off. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun TicketPills(pills: @Composable () -> Unit) {
    if (LocalDensity.current.fontScale > 1.2f) {
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) { pills() }
    } else {
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
            verticalArrangement = Arrangement.spacedBy(Spacing.s1),
        ) { pills() }
    }
}

@Composable
private fun TicketBody(
    model: MailOfferTicketModel,
    punchColor: Color,
    ink: Color,
    body: Color,
    quiet: Color,
) {
    Row(modifier = Modifier.fillMaxWidth().height(IntrinsicSize.Min)) {
        Column(
            modifier = Modifier.weight(1f).padding(Spacing.s4),
            verticalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            TicketPills {
                if (model.verified) {
                    TicketPill(
                        text = model.verificationText?.takeIf { it.isNotBlank() } ?: "Verified business",
                        color = PantopusColors.success,
                        border = PantopusColors.successLight,
                        icon = PantopusIcon.ShieldCheck,
                    )
                }
                model.daysLeftLabel?.let { TicketPill(text = it, color = quiet, border = PantopusColors.warmAmberBorder) }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                BusinessMonogram(name = model.businessName, initials = model.initials, logoUrl = model.logoUrl)
                Column {
                    Text(
                        model.businessName,
                        color = PantopusColors.appText,
                        fontSize = 14.sp,
                        fontWeight = FontWeight.Bold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    model.businessLine?.let { Text(it, color = body, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis) }
                }
            }
            Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
                val lead = model.discountLabel?.takeIf { it.isNotBlank() }
                if (lead != null) {
                    Text(
                        text = lead,
                        color = ink,
                        fontSize = 38.sp,
                        lineHeight = 40.sp,
                        fontWeight = FontWeight.Black,
                        letterSpacing = (-1).sp,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.semantics { heading() }.testTag("mailOfferTicket.discount"),
                    )
                }
                model.headline?.takeIf { it.isNotBlank() }?.let {
                    Text(
                        it,
                        color = body,
                        fontSize = if (lead == null) 22.sp else 14.sp,
                        lineHeight = if (lead == null) 26.sp else 18.sp,
                        fontWeight = if (lead == null) FontWeight.ExtraBold else FontWeight.SemiBold,
                    )
                }
                model.subline?.takeIf { it.isNotBlank() }?.let { Text(it, color = body, fontSize = 13.sp) }
            }
            model.termsLine?.takeIf { it.isNotBlank() }?.let {
                Box(Modifier.fillMaxWidth().height(1.dp).background(PantopusColors.warmAmberBorder))
                Text(it, color = quiet, fontSize = 12.sp)
            }
        }
        if (model.stub) {
            // The tear line, with a punch through the ticket at each end.
            val dash = if (model.spent) PantopusColors.appBorderStrong else PantopusColors.warning
            Box(
                modifier =
                    Modifier
                        .width(1.dp)
                        .fillMaxHeight()
                        .drawBehind {
                            drawLine(
                                color = dash,
                                start = Offset(0f, 14.dp.toPx()),
                                end = Offset(0f, size.height - 14.dp.toPx()),
                                strokeWidth = 2.dp.toPx(),
                                pathEffect = PathEffect.dashPathEffect(floatArrayOf(6.dp.toPx(), 5.dp.toPx())),
                            )
                            // Under a photo the tear starts at the photo's edge: no punch is cut into the picture.
                            if (model.heroImageUrl.isNullOrBlank()) drawCircle(punchColor, radius = 10.dp.toPx(), center = Offset(0f, 0f))
                            drawCircle(punchColor, radius = 10.dp.toPx(), center = Offset(0f, size.height))
                        },
            )
            Column(
                modifier = Modifier.width(96.dp).fillMaxHeight().padding(horizontal = Spacing.s2, vertical = Spacing.s4),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.SpaceBetween,
            ) {
                Text("SINGLE USE", color = quiet, fontSize = 10.sp, fontWeight = FontWeight.Bold, letterSpacing = 0.8.sp)
                Box(
                    modifier =
                        Modifier
                            .clip(RoundedCornerShape(Radii.md))
                            .background(PantopusColors.appSurface)
                            .border(1.dp, PantopusColors.warmAmberBorder, RoundedCornerShape(Radii.md))
                            .padding(Spacing.s2),
                ) {
                    PantopusIconImage(
                        PantopusIcon.QrCode,
                        contentDescription = null,
                        size = 40.dp,
                        strokeWidth = 1.6f,
                        tint = PantopusColors.appText,
                    )
                }
                Text(
                    text = model.code?.takeIf { it.isNotBlank() } ?: "In store",
                    color = body,
                    fontSize = 11.sp,
                    fontFamily = FontFamily.Monospace,
                    fontWeight = FontWeight.Bold,
                    textAlign = TextAlign.Center,
                    modifier = Modifier.testTag("mailOfferTicket.code"),
                )
            }
        }
    }
}

@Composable
private fun TicketPill(
    text: String,
    color: Color,
    border: Color,
    icon: PantopusIcon? = null,
) {
    Row(
        modifier =
            Modifier
                .clip(RoundedCornerShape(Radii.pill))
                .background(PantopusColors.appSurface)
                .border(1.dp, border, RoundedCornerShape(Radii.pill))
                .padding(horizontal = Spacing.s2, vertical = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(3.dp),
    ) {
        if (icon != null) PantopusIconImage(icon, contentDescription = null, size = 11.dp, strokeWidth = 2.4f, tint = color)
        Text(text, color = color, fontSize = 11.sp, fontWeight = FontWeight.Bold, maxLines = 1)
    }
}
