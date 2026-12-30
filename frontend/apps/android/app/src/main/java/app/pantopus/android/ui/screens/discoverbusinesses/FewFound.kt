@file:Suppress("LongMethod", "TooManyFunctions")

package app.pantopus.android.ui.screens.discoverbusinesses

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.core.routing.DeepLinkRouter
import app.pantopus.android.core.routing.MapsPlace
import app.pantopus.android.core.routing.openInMapsApp
import app.pantopus.android.data.api.models.businessdiscovery.NearbyShopDto
import app.pantopus.android.data.pulse.ReinventedPoint
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.screens.business_profile.storefront.ShopWatchesSheet
import app.pantopus.android.ui.screens.business_profile.storefront.ShopWatchesViewModel
import app.pantopus.android.ui.screens.business_profile.storefront.WATCHES_FULL
import app.pantopus.android.ui.screens.business_profile.storefront.WatchButton
import app.pantopus.android.ui.screens.businessmap.BusinessMapOpening
import app.pantopus.android.ui.screens.businessmap.distanceWords
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import timber.log.Timber
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/**
 * "Shops you could try" and "Watch for this", after an item search that finds little. The shops are the business map's:
 * what one of them has or asks for isn't known, so a row says who and where it is and leads to the map, its own website and
 * directions; never to a price, a rating or a bag.
 */
@Composable
internal fun FewFound(
    words: String,
    near: ReinventedPoint?,
    onMap: ((BusinessMapOpening) -> Unit)?,
    modifier: Modifier = Modifier,
    viewModel: FewFoundViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    LaunchedEffect(words, near) { viewModel.show(FewFoundAsk(words, near)) }
    var showsWatches by rememberSaveable { mutableStateOf(false) }
    if (showsWatches) {
        AllWatches(
            onClose = {
                showsWatches = false
                // One may have been stopped or paused there.
                viewModel.readWatch()
            },
        )
    }
    val shape = RoundedCornerShape(Radii.lg)
    Column(
        modifier
            .fillMaxWidth()
            .clip(shape)
            .background(PantopusColors.appSurface)
            .border(1.dp, PantopusColors.appBorderSubtle, shape)
            .testTag("fewFound"),
    ) {
        if (state.reading) {
            Shimmer(width = 300.dp, height = 56.dp, cornerRadius = Radii.lg, modifier = Modifier.fillMaxWidth().padding(Spacing.s3))
            Line()
        }
        if (state.shops.isNotEmpty()) Shops(state.shops, onMap)
        when {
            state.reading -> Unit
            state.unread -> Unread("We couldn't look for other shops just now.", viewModel::readShops)
            state.none -> {
                Small("We don't know of other shops near there that sell it.", Modifier.padding(Spacing.s3))
                Line()
            }
        }
        if (state.watchesUnread) {
            Unread("We couldn't check what you're watching for.", viewModel::readWatch, last = true)
        } else {
            Watch(state, words, viewModel::start, viewModel::stop, viewModel::goOn, onAll = { showsWatches = true })
        }
    }
}

/** "Your watches", over the search. */
@Composable
private fun AllWatches(
    onClose: () -> Unit,
    watches: ShopWatchesViewModel = hiltViewModel(key = "watches"),
) {
    ShopWatchesSheet(watches, onDismiss = onClose) { link ->
        onClose()
        DeepLinkRouter.handle(link)
    }
}

@Composable
private fun Shops(
    shops: List<NearbyShopDto>,
    onMap: ((BusinessMapOpening) -> Unit)?,
) {
    Column(Modifier.padding(Spacing.s3), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(
            "Shops you could try",
            color = PantopusColors.appText,
            fontSize = 15.sp,
            fontWeight = FontWeight.Bold,
            modifier = Modifier.semantics { heading() },
        )
        Small("They're from a public directory. We don't know what they have or what it costs, so check with them before you go.")
    }
    Line()
    shops.forEach { shop ->
        ShopRow(shop, onMap)
        Line()
    }
    Small(PLACES_SOURCES, Modifier.padding(Spacing.s3))
    Line()
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ShopRow(
    shop: NearbyShopDto,
    onMap: ((BusinessMapOpening) -> Unit)?,
) {
    val context = LocalContext.current
    Column(
        Modifier.fillMaxWidth().padding(Spacing.s3).testTag("fewFound.shop"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Column(Modifier.semantics(mergeDescendants = true) {}, verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(shop.name, color = PantopusColors.appText, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
            Small(shop.facts())
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            if (onMap != null) {
                Way("Map", PantopusIcon.Map, "${shop.name} on the map") {
                    onMap(BusinessMapOpening.Link(shop.id, ReinventedPoint(shop.lat, shop.lng)))
                }
            }
            val site = shop.site()
            val phone = shop.phone?.takeIf { it.isNotBlank() }
            if (site != null) {
                Way("Website", PantopusIcon.Globe, "${shop.name}'s website") { context.open(Intent(Intent.ACTION_VIEW, site)) }
            } else if (phone != null) {
                // Without a website, the one other way to ask them.
                Way("Call", PantopusIcon.Phone, "Call ${shop.name}") { context.open(Intent(Intent.ACTION_DIAL, Uri.parse("tel:$phone"))) }
            }
            Way("Directions", PantopusIcon.Navigation, "Directions to ${shop.name}") {
                context.openInMapsApp(MapsPlace.point(shop.lat, shop.lng, shop.name))
            }
        }
    }
}

/** "Bakery · 1.6 mi · Open now", and how old its listing is: the shop may have changed since. */
private fun NearbyShopDto.facts(): String {
    val listed = listedOn?.let { runCatching { LocalDate.parse(it) }.getOrNull() }
    return listOfNotNull(
        category,
        distanceWords(distanceMiles),
        openNow?.let { if (it) "Open now" else "Closed now" },
        listed?.let { "listing from ${it.format(MONTH)}" },
    ).joinToString(" · ")
}

/** Only a web page: a listing's link is somebody else's words. */
private fun NearbyShopDto.site(): Uri? {
    val text = website?.trim()?.takeIf { it.isNotEmpty() } ?: return null
    val link = Uri.parse(if ("://" in text) text else "https://$text")
    return link.takeIf { it.scheme?.lowercase(Locale.US) in setOf("https", "http") }
}

private fun Context.open(intent: Intent) {
    try {
        startActivity(intent)
    } catch (e: ActivityNotFoundException) {
        Timber.w(e, "No app for a shop's website or number")
    }
}

@Composable
private fun Way(
    title: String,
    icon: PantopusIcon,
    spoken: String,
    onClick: () -> Unit,
) {
    Row(
        Modifier
            .heightIn(min = 48.dp)
            .padding(vertical = 6.dp)
            .clip(CircleShape)
            .border(1.dp, PantopusColors.appBorder, CircleShape)
            .clickable(role = Role.Button, onClickLabel = null, onClick = onClick)
            .padding(horizontal = Spacing.s3)
            .semantics { contentDescription = spoken },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        PantopusIconImage(icon, contentDescription = null, size = 14.dp, tint = PantopusColors.primary600)
        Text(
            title,
            color = PantopusColors.primary600,
            fontSize = 13.sp,
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier.clearAndSetSemantics { },
        )
    }
}

/** One tap, for 30 days, and only the person who asked ever sees it. */
@Composable
private fun Watch(
    state: FewFoundState,
    words: String,
    onStart: () -> Unit,
    onStop: () -> Unit,
    onGoOn: () -> Unit,
    onAll: () -> Unit,
) {
    val miles = WATCH_MILES.toInt()
    val ends = state.watchEnds
    val running = ends != null && !state.elsewhere
    Column(Modifier.fillMaxWidth().padding(Spacing.s3), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        Small(
            when {
                state.elsewhere ->
                    "Your watch for “$words” is around another area${if (state.paused) ", and paused" else ""}. " +
                        "Watch here to move it, for $WATCH_DAYS days."
                ends != null && state.paused ->
                    "Your watch for “$words” is paused. It ends ${DAY.format(ends.atZone(ZoneId.systemDefault()))} either way."
                ends != null ->
                    "Watching for “$words” until ${DAY.format(ends.atZone(ZoneId.systemDefault()))}. " +
                        "We'll tell you when a shop or a person within $miles miles adds it."
                else ->
                    "We can tell you when a shop or a person within $miles miles adds “$words”. " +
                        "It lasts $WATCH_DAYS days, and only you see it."
            },
        )
        val enabled = state.knowsWatches && !state.changing
        val tag = Modifier.testTag("fewFound.watch")
        if (running && state.paused) {
            PrimaryButton("Go on", onGoOn, tag, isLoading = state.changing, isEnabled = enabled)
        } else if (running) {
            GhostButton("Stop watching", onStop, tag, isLoading = state.changing, isEnabled = enabled)
        } else {
            val title = if (state.elsewhere) "Watch here" else "Watch for this"
            PrimaryButton(title, onStart, tag, isLoading = state.changing, isEnabled = enabled)
        }
        if (state.watch != null || state.problem == WATCHES_FULL) WatchButton("Your watches", tag = "fewFound.watches", onClick = onAll)
        state.problem?.let {
            Text(
                it,
                color = PantopusColors.error,
                fontSize = 13.sp,
                fontWeight = FontWeight.Medium,
                modifier = Modifier.testTag("fewFound.problem"),
            )
        }
    }
}

@Composable
private fun Unread(
    words: String,
    onRetry: () -> Unit,
    last: Boolean = false,
) {
    Column(Modifier.padding(horizontal = Spacing.s3).padding(top = Spacing.s3)) {
        Small(words)
        Text(
            "Try again",
            color = PantopusColors.primary600,
            fontSize = 13.sp,
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier.clickable(role = Role.Button, onClick = onRetry).heightIn(min = 48.dp).padding(vertical = 14.dp),
        )
    }
    if (!last) Line()
}

@Composable
private fun Line() = HorizontalDivider(color = PantopusColors.appBorderSubtle)

@Composable
private fun Small(
    text: String,
    modifier: Modifier = Modifier,
) = Text(text, color = PantopusColors.appTextSecondary, fontSize = 13.sp, modifier = modifier)

private val MONTH = DateTimeFormatter.ofPattern("MMMM yyyy", Locale.US)
private val DAY = DateTimeFormatter.ofPattern("MMM d", Locale.US)
