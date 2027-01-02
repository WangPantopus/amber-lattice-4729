@file:Suppress("MagicNumber", "PackageNaming")

package app.pantopus.android.ui.screens.business_profile.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.screens.business_profile.BusinessServiceBooking
import app.pantopus.android.ui.screens.business_profile.BusinessServiceRow
import app.pantopus.android.ui.screens.businesses.catalog.CatalogItemPicture
import app.pantopus.android.ui.screens.businesses.ways.LocalServiceWayOpener
import app.pantopus.android.ui.screens.businesses.ways.ServiceWaysList
import app.pantopus.android.ui.screens.saved.MarkedOnPage
import app.pantopus.android.ui.screens.saved.SaveProductButton
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/** Where a service's words start, past its tile. */
private val ServiceTextInset = 34.dp + Spacing.s3

/**
 * A10.6 — the Services card: priced rows with a business-tinted glyph
 * tile, name + meta, and a right-aligned price + unit.
 *
 * Mirror of iOS `Features/BusinessProfile/Components/ServicesList.swift`.
 */
@Composable
fun ServicesList(
    services: List<BusinessServiceRow>,
    modifier: Modifier = Modifier,
    /** "Ask for a quote" on each service priced by the job (Wave C); null leaves it out. */
    onAskForQuote: ((serviceId: String) -> Unit)? = null,
    /** "Book" on each service with times to book (Wave C), instead of asking; null leaves it out. */
    onBook: ((BusinessServiceBooking) -> Unit)? = null,
    /** The one a link or Saved asked for. */
    markedId: String? = null,
) {
    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurface)
                .testTag("businessProfile.services"),
    ) {
        services.forEachIndexed { index, service ->
            MarkedOnPage(marked = service.id == markedId) {
                ServiceRow(
                    service = service,
                    onAskForQuote = onAskForQuote?.takeIf { service.quotable }?.let { ask -> { ask(service.id) } },
                    onBook = onBook,
                )
            }
            if (index != services.lastIndex) {
                HorizontalDivider(
                    color = PantopusColors.appBorderSubtle,
                    modifier = Modifier.padding(horizontal = 14.dp),
                )
            }
        }
    }
}

@Composable
private fun ServiceRow(
    service: BusinessServiceRow,
    onAskForQuote: (() -> Unit)?,
    onBook: ((BusinessServiceBooking) -> Unit)?,
) {
    Column(modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 12.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            ServiceLine(service, Modifier.weight(1f))
            SaveProductButton(service.id, service.name, Modifier.padding(start = Spacing.s1))
        }
        val booking = service.booking
        val opener = LocalServiceWayOpener.current
        when {
            service.ways.isNotEmpty() ->
                ServiceWaysList(
                    service = service.name,
                    ways = service.ways,
                    onPick = { opener?.open(service.id, it) },
                    modifier = Modifier.padding(start = ServiceTextInset),
                )
            booking != null && onBook != null ->
                BookButton(serviceName = service.name, payText = booking.payText, onClick = { onBook(booking) })
            onAskForQuote != null -> AskForQuoteButton(serviceName = service.name, onClick = onAskForQuote)
        }
    }
}

/** What booking costs, and "Book". */
@Composable
private fun BookButton(
    serviceName: String,
    payText: String?,
    onClick: () -> Unit,
) {
    payText?.let {
        Text(
            text = it,
            color = PantopusColors.appTextSecondary,
            fontSize = 11.sp,
            modifier = Modifier.padding(start = ServiceTextInset, top = Spacing.s1),
        )
    }
    ServicePill(
        text = "Book",
        label = "Book $serviceName",
        tag = "businessProfile.service.book",
        background = PantopusColors.business,
        color = PantopusColors.appTextInverse,
        onClick = onClick,
    )
}

@Composable
private fun AskForQuoteButton(
    serviceName: String,
    onClick: () -> Unit,
) {
    ServicePill(
        text = "Ask for a quote",
        label = "Ask for a quote for $serviceName",
        tag = "businessProfile.service.askQuote",
        background = PantopusColors.businessBg,
        color = PantopusColors.business,
        onClick = onClick,
    )
}

/** Under the service's words, in line with them: a small pill, in a full touch target. */
@Composable
private fun ServicePill(
    text: String,
    label: String,
    tag: String,
    background: Color,
    color: Color,
    onClick: () -> Unit,
) {
    Box(
        modifier =
            Modifier
                .padding(start = ServiceTextInset)
                .heightIn(min = 44.dp)
                .clip(RoundedCornerShape(Radii.pill))
                .clickable(role = Role.Button, onClick = onClick)
                .testTag(tag),
        contentAlignment = Alignment.CenterStart,
    ) {
        Text(
            text = text,
            color = color,
            fontSize = 13.sp,
            fontWeight = FontWeight.Bold,
            modifier =
                Modifier
                    .clip(RoundedCornerShape(Radii.pill))
                    .background(background)
                    .heightIn(min = 32.dp)
                    .wrapContentHeight()
                    .padding(horizontal = Spacing.s4)
                    .clearAndSetSemantics { contentDescription = label },
        )
    }
}

@Composable
private fun ServiceLine(
    service: BusinessServiceRow,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier =
            modifier
                .semantics { contentDescription = "${service.name}, ${service.priceLabel}" },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        if (service.imageUrl != null) {
            CatalogItemPicture(service.imageUrl, 44.dp)
        } else {
            Box(
                modifier =
                    Modifier
                        .size(34.dp)
                        .clip(RoundedCornerShape(Radii.md))
                        .background(PantopusColors.businessBg),
                contentAlignment = Alignment.Center,
            ) {
                PantopusIconImage(
                    icon = service.icon,
                    contentDescription = null,
                    size = 16.dp,
                    strokeWidth = 2f,
                    tint = PantopusColors.business,
                )
            }
        }
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = service.name,
                color = PantopusColors.appText,
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
                letterSpacing = (-0.1).sp,
            )
            if (!service.detail.isNullOrEmpty()) {
                Text(
                    text = service.detail,
                    color = PantopusColors.appTextSecondary,
                    fontSize = 11.sp,
                )
            }
        }
        Column(horizontalAlignment = Alignment.End) {
            Text(
                text = service.priceLabel,
                color = PantopusColors.appText,
                fontSize = 13.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = (-0.2).sp,
            )
            if (!service.unit.isNullOrEmpty()) {
                Text(
                    text = service.unit,
                    color = PantopusColors.appTextMuted,
                    fontSize = 10.sp,
                )
            }
        }
    }
}
