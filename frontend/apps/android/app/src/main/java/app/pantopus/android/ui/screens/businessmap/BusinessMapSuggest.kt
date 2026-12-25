@file:Suppress("MagicNumber", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.businessmap

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.core.search.PlaceWords
import app.pantopus.android.data.api.models.businessdiscovery.BusinessSuggestionDto
import app.pantopus.android.data.pulse.ReinventedPoint
import app.pantopus.android.ui.components.SearchFailedLine
import app.pantopus.android.ui.theme.BusinessMapPalette
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii

/** A street address or town chosen in the search bar so the map flies there and lists nearby businesses. */
data class BusinessMapSearchedAddress(
    val label: String,
    val shortLabel: String,
    val point: ReinventedPoint,
    /** True for a street address (drops a temporary pin and zooms to street level); false for a city/ZIP. */
    val isAddress: Boolean,
)

/** Callbacks for [BusinessMapSuggestOverlay]. */
internal data class BusinessMapSuggestActions(
    val onPick: (BusinessSuggestionDto) -> Unit,
    val onPickRecent: (String) -> Unit,
    val onClearRecents: () -> Unit,
    val onSubmit: () -> Unit,
    val onRetry: () -> Unit,
)

/** The place among these suggestions that [words] name: an address, a ZIP code or a town ([PlaceWords]). */
internal fun List<BusinessSuggestionDto>.placeNamed(words: String): BusinessSuggestionDto? =
    PlaceWords.find(
        words,
        filter { it.kind == "address" || it.kind == "place" },
        isStreet = { it.kind == "address" },
        names = { listOf(it.title, "${it.title}, ${it.subtitle.orEmpty()}") },
    )

/**
 * Floating instant autocomplete panel below the business map search bar: shows recent searches when
 * empty, or live mixed suggestions (businesses, listings, categories, street addresses & places) with
 * distance labels and bolded query highlights.
 */
@Composable
@Suppress("LongMethod")
internal fun BusinessMapSuggestOverlay(
    query: String,
    suggestions: List<BusinessSuggestionDto>,
    loading: Boolean,
    /** Why the suggestions couldn't be read; null when they were. */
    problem: String?,
    recents: List<String>,
    actions: BusinessMapSuggestActions,
    modifier: Modifier = Modifier,
) {
    val trimmed = query.trim()
    val showRecents = trimmed.length < 2
    if (showRecents && recents.isEmpty()) return
    val shape = RoundedCornerShape(Radii.lg)
    Column(
        modifier =
            modifier
                .shadow(10.dp, shape, ambientColor = BusinessMapPalette.ink, spotColor = BusinessMapPalette.ink)
                .clip(shape)
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, shape)
                .heightIn(max = 360.dp)
                .verticalScroll(rememberScrollState())
                .testTag("businessMap.suggest"),
    ) {
        if (showRecents) {
            Row(
                modifier = Modifier.fillMaxWidth().padding(start = 16.dp, end = 8.dp, top = 8.dp, bottom = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    "Recent searches",
                    fontSize = 12.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = PantopusColors.appTextSecondary,
                    modifier = Modifier.weight(1f),
                )
                Text(
                    "Clear",
                    fontSize = 12.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = PantopusColors.primary600,
                    modifier =
                        Modifier
                            .clip(RoundedCornerShape(Radii.sm))
                            .clickable(role = Role.Button, onClick = actions.onClearRecents)
                            .padding(horizontal = 8.dp, vertical = 6.dp)
                            .testTag("businessMap.suggest.clearRecents"),
                )
            }
            recents.forEachIndexed { index, item ->
                if (index > 0) HorizontalDivider(color = PantopusColors.appBorderSubtle, modifier = Modifier.padding(start = 52.dp))
                Row(
                    modifier =
                        Modifier
                            .fillMaxWidth()
                            .heightIn(min = 48.dp)
                            .clickable(role = Role.Button) { actions.onPickRecent(item) }
                            .padding(horizontal = 14.dp, vertical = 10.dp)
                            .testTag("businessMap.suggest.recent.$index"),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Box(Modifier.width(36.dp), contentAlignment = Alignment.Center) {
                        PantopusIconImage(
                            icon = PantopusIcon.Clock,
                            contentDescription = null,
                            size = 18.dp,
                            tint = PantopusColors.appTextSecondary,
                        )
                    }
                    Text(
                        item,
                        fontSize = 15.sp,
                        color = PantopusColors.appText,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        } else {
            if (loading && suggestions.isEmpty()) {
                Text(
                    "Searching…",
                    fontSize = 14.sp,
                    color = PantopusColors.appTextSecondary,
                    modifier = Modifier.padding(horizontal = 16.dp, vertical = 14.dp),
                )
            }
            problem?.let {
                SearchFailedLine(
                    onRetry = actions.onRetry,
                    modifier = Modifier.padding(horizontal = 16.dp, vertical = 10.dp),
                    message = it,
                    retryTestTag = "businessMap.suggest.retry",
                )
            }
            suggestions.forEachIndexed { index, item ->
                if (index > 0) HorizontalDivider(color = PantopusColors.appBorderSubtle, modifier = Modifier.padding(start = 60.dp))
                SuggestRow(item, trimmed) { actions.onPick(item) }
            }
            if (suggestions.isNotEmpty() || !loading) {
                if (suggestions.isNotEmpty()) HorizontalDivider(color = PantopusColors.appBorderSubtle)
                Row(
                    modifier =
                        Modifier
                            .fillMaxWidth()
                            .heightIn(min = 48.dp)
                            .clickable(role = Role.Button, onClick = actions.onSubmit)
                            .padding(horizontal = 14.dp, vertical = 10.dp)
                            .testTag("businessMap.suggest.submit"),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Box(Modifier.width(42.dp), contentAlignment = Alignment.Center) {
                        PantopusIconImage(
                            icon = PantopusIcon.Search,
                            contentDescription = null,
                            size = 18.dp,
                            tint = PantopusColors.primary600,
                        )
                    }
                    Text(
                        "Search for “$trimmed”",
                        fontSize = 14.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = PantopusColors.primary600,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        }
    }
}

private data class SuggestBadgeStyle(val icon: PantopusIcon, val tint: Color, val bg: Color)

private fun suggestBadgeStyle(kind: String): SuggestBadgeStyle =
    when (kind) {
        "address" -> SuggestBadgeStyle(PantopusIcon.Navigation, PantopusColors.error, PantopusColors.error.copy(alpha = 0.12f))
        "place" -> SuggestBadgeStyle(PantopusIcon.MapPin, PantopusColors.appTextSecondary, PantopusColors.appBg)
        "business" -> SuggestBadgeStyle(PantopusIcon.Store, PantopusColors.primary600, PantopusColors.primary600.copy(alpha = 0.12f))
        "category" -> SuggestBadgeStyle(PantopusIcon.Tag, PantopusColors.primary600, PantopusColors.appBg)
        else -> SuggestBadgeStyle(PantopusIcon.MapPin, PantopusColors.appTextSecondary, PantopusColors.appBg)
    }

private fun suggestSubtitle(item: BusinessSuggestionDto): String =
    buildList {
        item.subtitle?.takeIf { it.isNotBlank() }?.let { add(it) }
        if (item.kind == "business") add(if (item.verified) "On Pantopus · Verified" else "On Pantopus")
    }.joinToString(" · ")

@Composable
private fun SuggestRow(
    item: BusinessSuggestionDto,
    query: String,
    onClick: () -> Unit,
) {
    val style = suggestBadgeStyle(item.kind)
    val second = suggestSubtitle(item)
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .heightIn(min = 56.dp)
                .clickable(role = Role.Button, onClick = onClick)
                .padding(horizontal = 12.dp, vertical = 10.dp)
                .testTag("businessMap.suggest.row.${item.id}"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Column(
            modifier = Modifier.width(44.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            Box(
                modifier = Modifier.size(32.dp).clip(CircleShape).background(style.bg),
                contentAlignment = Alignment.Center,
            ) {
                PantopusIconImage(icon = style.icon, contentDescription = null, size = 16.dp, tint = style.tint)
            }
            item.distanceM?.takeIf { it >= 0.0 }?.let { dist ->
                Text(shortMiles(dist), fontSize = 11.sp, color = PantopusColors.appTextSecondary, maxLines = 1)
            }
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                highlightedLabel(item.title, query),
                fontSize = 15.sp,
                color = PantopusColors.appText,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            if (second.isNotEmpty()) {
                val subColor =
                    if (item.kind == "business" && item.subtitle.isNullOrBlank()) {
                        PantopusColors.primary700
                    } else {
                        PantopusColors.appTextSecondary
                    }
                Text(second, fontSize = 13.sp, color = subColor, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

/** Converts a Pantopus business suggestion into a map pin for direct card opening. */
internal fun BusinessSuggestionDto.asPantopusPin(): BusinessPin.OnPantopus? {
    val businessId = businessUserId ?: return null
    val pt = if (lat != null && lng != null) ReinventedPoint(lat, lng) else null
    return BusinessPin.OnPantopus(
        PantopusBusiness(
            id = businessId,
            username = username,
            name = title,
            pictureUrl = null,
            verified = verified,
            rating = null,
            reviewCount = 0,
            openNow = openNow,
            kind = category,
            group = group,
            point = pt,
        ),
    )
}

/** Converts a catalog listing suggestion into a map pin for direct card opening. */
internal fun BusinessSuggestionDto.asListingPin(): BusinessPin.Listing? {
    val targetId = listingId ?: id
    if (targetId.isBlank()) return null
    val pt = if (lat != null && lng != null && !servesArea) ReinventedPoint(lat, lng) else null
    return BusinessPin.Listing(
        id = targetId,
        name = title,
        group = group,
        category = category,
        point = pt,
        openNow = openNow,
        // The row says "Serves Camas, WA"; the card and the list say "Serves" themselves.
        city = subtitle?.removePrefix("Serves "),
        servesArea = servesArea,
        distanceM = distanceM,
    )
}

/** Clearable "Near <address> ✕" pill shown under the filter chips while an address or town is located. */
@Composable
internal fun BusinessMapAddressPill(
    address: BusinessMapSearchedAddress,
    onClear: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val shape = RoundedCornerShape(percent = 50)
    val borderColor =
        if (address.isAddress) {
            PantopusColors.error.copy(alpha = 0.45f)
        } else {
            PantopusColors.primary600.copy(alpha = 0.45f)
        }
    Row(
        modifier =
            modifier
                .height(34.dp)
                .shadow(4.dp, shape, ambientColor = BusinessMapPalette.ink, spotColor = BusinessMapPalette.ink)
                .clip(shape)
                .background(PantopusColors.appSurface)
                .border(1.dp, borderColor, shape)
                .padding(start = 12.dp, end = 4.dp)
                .testTag("businessMap.addressPill"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        PantopusIconImage(
            icon = if (address.isAddress) PantopusIcon.Navigation else PantopusIcon.MapPin,
            contentDescription = null,
            size = 14.dp,
            tint = if (address.isAddress) PantopusColors.error else PantopusColors.primary600,
        )
        Text(
            "Near ${address.shortLabel}",
            fontSize = 13.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.appText,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.widthIn(max = 220.dp),
        )
        Box(
            modifier =
                Modifier
                    .size(28.dp)
                    .clip(CircleShape)
                    .clickable(role = Role.Button, onClick = onClear)
                    .semantics { contentDescription = "Clear located address ${address.shortLabel}" }
                    .testTag("businessMap.addressPill.clear"),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(icon = PantopusIcon.X, contentDescription = null, size = 14.dp, tint = PantopusColors.appTextSecondary)
        }
    }
}

/** Highlights matching words from [query] in bold while keeping the rest regular weight. */
internal fun highlightedLabel(
    label: String,
    query: String,
): AnnotatedString {
    val tokens = query.lowercase().split(Regex("\\s+")).filter { it.length >= 2 }
    if (tokens.isEmpty()) return AnnotatedString(label)
    val lower = label.lowercase()
    val bold = BooleanArray(label.length)
    for (token in tokens) {
        var idx = lower.indexOf(token)
        while (idx >= 0) {
            for (i in idx until (idx + token.length).coerceAtMost(label.length)) bold[i] = true
            idx = lower.indexOf(token, idx + token.length)
        }
    }
    return buildAnnotatedString {
        var i = 0
        while (i < label.length) {
            val isBold = bold[i]
            var end = i + 1
            while (end < label.length && bold[end] == isBold) end++
            if (isBold) {
                withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append(label.substring(i, end)) }
            } else {
                append(label.substring(i, end))
            }
            i = end
        }
    }
}

private fun shortMiles(metres: Double): String {
    val miles = metres / 1_609.344
    return when {
        miles < 0.1 -> "<0.1 mi"
        miles < 10.0 -> "%.1f mi".format(miles)
        else -> "${miles.toInt()} mi"
    }
}

/** Temporary red location pin drawn over GoogleMap for a chosen street address. */
@Composable
internal fun SearchedAddressPin(
    address: BusinessMapSearchedAddress,
    modifier: Modifier = Modifier,
) {
    val halo = PantopusColors.error.copy(alpha = 0.24f)
    Box(
        modifier =
            modifier
                .size(44.dp)
                .clip(CircleShape)
                .background(halo)
                .semantics { contentDescription = "Searched address: ${address.shortLabel}" }
                .testTag("businessMap.searchedAddressPin"),
        contentAlignment = Alignment.Center,
    ) {
        Box(
            modifier =
                Modifier
                    .size(28.dp)
                    .shadow(4.dp, CircleShape, ambientColor = BusinessMapPalette.ink, spotColor = BusinessMapPalette.ink)
                    .clip(CircleShape)
                    .background(PantopusColors.error)
                    .border(2.5.dp, Color.White, CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(icon = PantopusIcon.MapPin, contentDescription = null, size = 15.dp, tint = Color.White)
        }
    }
}
