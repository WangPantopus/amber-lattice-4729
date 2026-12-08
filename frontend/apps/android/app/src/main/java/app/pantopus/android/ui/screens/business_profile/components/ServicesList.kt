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
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.screens.business_profile.BusinessServiceBooking
import app.pantopus.android.ui.screens.business_profile.BusinessServiceRow
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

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
            ServiceRow(
                service = service,
                onAskForQuote = onAskForQuote?.takeIf { service.quotable }?.let { ask -> { ask(service.id) } },
                onBook = onBook,
            )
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
        ServiceLine(service)
        val booking = service.booking
        when {
            booking != null && onBook != null ->
                BookButton(serviceName = service.name, payText = booking.payText, onClick = { onBook(booking) })
            onAskForQuote != null -> AskForQuoteButton(serviceName = service.name, onClick = onAskForQuote)
        }
    }
}

/** What booking costs, and "Book", in line with the service's name. */
@Composable
private fun BookButton(
    serviceName: String,
    payText: String?,
    onClick: () -> Unit,
) {
    Column(modifier = Modifier.padding(start = 34.dp + Spacing.s3)) {
        payText?.let {
            Text(
                text = it,
                color = PantopusColors.appTextSecondary,
                fontSize = 11.sp,
                modifier = Modifier.padding(top = Spacing.s1),
            )
        }
        // The pill is 32 tall in a full touch target.
        Box(
            modifier =
                Modifier
                    .heightIn(min = 44.dp)
                    .clip(RoundedCornerShape(Radii.pill))
                    .clickable(role = Role.Button, onClick = onClick)
                    .semantics { contentDescription = "Book $serviceName" }
                    .testTag("businessProfile.service.book"),
            contentAlignment = Alignment.CenterStart,
        ) {
            Text(
                text = "Book",
                color = PantopusColors.appTextInverse,
                fontSize = 13.sp,
                fontWeight = FontWeight.Bold,
                modifier =
                    Modifier
                        .clip(RoundedCornerShape(Radii.pill))
                        .background(PantopusColors.business)
                        .heightIn(min = 32.dp)
                        .wrapContentHeight()
                        .padding(horizontal = Spacing.s4),
            )
        }
    }
}

/** Under the service's name, a full touch target tall. */
@Composable
private fun AskForQuoteButton(
    serviceName: String,
    onClick: () -> Unit,
) {
    Box(
        modifier =
            Modifier
                // In line with the service's name, past its tile.
                .padding(start = 34.dp + Spacing.s1)
                .heightIn(min = 44.dp)
                .clip(RoundedCornerShape(Radii.md))
                .clickable(role = Role.Button, onClick = onClick)
                .semantics { contentDescription = "Ask for a quote for $serviceName" }
                .padding(horizontal = Spacing.s2)
                .testTag("businessProfile.service.askQuote"),
        contentAlignment = Alignment.CenterStart,
    ) {
        Text(text = "Ask for a quote", color = PantopusColors.business, fontSize = 13.sp, fontWeight = FontWeight.Bold)
    }
}

@Composable
private fun ServiceLine(service: BusinessServiceRow) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .semantics { contentDescription = "${service.name}, ${service.priceLabel}" },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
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
