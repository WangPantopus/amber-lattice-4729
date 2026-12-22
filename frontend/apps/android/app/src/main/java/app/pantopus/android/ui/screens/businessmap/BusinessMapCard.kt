@file:Suppress("MagicNumber", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.businessmap

import android.telephony.PhoneNumberUtils
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.core.LaunchFeatures
import app.pantopus.android.data.api.models.businessdiscovery.BusinessListingDetail
import app.pantopus.android.data.api.models.businessdiscovery.BusinessSearchListing
import app.pantopus.android.data.pulse.ReinventedPoint
import app.pantopus.android.data.scheduling.SchedulingFeatureFlags
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.screens.business_profile.BusinessProfileContent
import app.pantopus.android.ui.screens.business_profile.BusinessProfileMapper
import app.pantopus.android.ui.screens.business_profile.BusinessServiceBooking
import app.pantopus.android.ui.theme.BusinessMapPalette
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import coil.compose.AsyncImage
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.format.DateTimeFormatter
import java.util.Locale

/** What a card's buttons do; the screen turns them into the phone's own apps and the app's screens. */
data class BusinessCardActions(
    val call: (String) -> Unit,
    val website: (String) -> Unit,
    val directions: (name: String, point: ReinventedPoint?, address: String?) -> Unit,
    val invite: (String) -> Unit,
    val claim: (candidateId: String, name: String) -> Unit,
    val report: (listingId: String, name: String) -> Unit,
    val message: (PantopusBusiness) -> Unit,
    val follow: () -> Unit,
    val openPage: (businessId: String) -> Unit,
    val close: () -> Unit,
    val retry: () -> Unit,
    /** "Ask for a quote" (Wave C), about one service (its id) or the business (null). */
    val askQuote: (serviceId: String?) -> Unit = {},
    /** A service's times (Wave C). */
    val bookService: (BusinessServiceBooking) -> Unit = {},
    /** The business's booking page, by its slug (Wave C). */
    val bookPage: (pageSlug: String) -> Unit = {},
    /** The live Moment's ring is about to play (Wave B): the card is read again when the person comes back. */
    val watching: () -> Unit = {},
    /** Wave D: the business's page on one thing it sells; a null item opens it to order from. */
    val openItem: (businessId: String, itemId: String?) -> Unit = { _, _ -> },
)

/**
 * The card a pin or a row opened (the plan's card table): the same card for every business, filled with what is known.
 * Nothing is invented and a line with no fact isn't drawn.
 */
@Composable
internal fun BusinessCardView(
    card: BusinessCard,
    origin: BusinessOrigin?,
    actions: BusinessCardActions,
    modifier: Modifier = Modifier,
) {
    val tag = if (card.pin is BusinessPin.OnPantopus) "businessMap.businessCard" else "businessMap.listingCard"
    Column(modifier = modifier.fillMaxWidth().padding(horizontal = 20.dp).padding(top = 4.dp, bottom = 24.dp).testTag(tag)) {
        when (card) {
            is BusinessCard.Loading -> CardLoading(card.pin, origin)
            is BusinessCard.Failed -> CardFailed(card, actions)
            is BusinessCard.Listing -> ListingCard(card.detail, card.pin, origin, actions)
            is BusinessCard.OnPantopus -> PantopusCard(card, origin, actions)
        }
    }
}

/** While the card is read: its name and kind at once, the rest as quiet placeholders (its name too, from a link with only its id). */
@Composable
private fun CardLoading(
    pin: BusinessPin,
    origin: BusinessOrigin?,
) {
    if (pin.name.isBlank()) Shimmer(width = 180.dp, height = 24.dp) else Title(pin.name)
    pinSubtitle(pin, origin)?.let { Subtitle(it) }
    Spacer(Modifier.height(14.dp))
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        repeat(3) {
            Box(
                Modifier
                    .weight(1f)
                    .height(48.dp)
                    .clip(RoundedCornerShape(12.dp))
                    .background(PantopusColors.appSurfaceSunken),
            )
        }
    }
}

@Composable
private fun CardFailed(
    card: BusinessCard.Failed,
    actions: BusinessCardActions,
) {
    if (card.pin.name.isNotBlank()) Title(card.pin.name)
    Text(
        if (card.gone) "This listing isn't on the map any more." else "Couldn't load this business.",
        fontSize = 15.sp,
        color = PantopusColors.appTextSecondary,
        modifier = Modifier.padding(top = 6.dp),
    )
    if (card.gone) return
    CardButton("Try again", primary = true, modifier = Modifier.padding(top = 12.dp).fillMaxWidth(), onClick = actions.retry)
}

/** A listing not claimed yet (the approved "phone-listing" screen). */
@Composable
@Suppress("CyclomaticComplexMethod") // Each line drawn only when its fact is known.
private fun ListingCard(
    listing: BusinessListingDetail,
    pin: BusinessPin,
    origin: BusinessOrigin?,
    actions: BusinessCardActions,
) {
    val point = if (listing.lat != null && listing.lng != null && !listing.servesArea) ReinventedPoint(listing.lat, listing.lng) else null
    Title(listing.name.ifBlank { pin.name })
    val kind = listing.category ?: (pin as? BusinessPin.Listing)?.category
    val distance = point?.let { p -> origin?.let { distanceWords(it, p) } }
    listOfNotNull(kind, distance).joinToString(" · ").takeIf { it.isNotEmpty() }?.let { Subtitle(it) }
    listing.openLine?.takeIf { it.isNotBlank() }?.let { OpenLine(it, listing.openNow) }

    val phone = listing.phoneE164?.takeIf { it.isNotBlank() }
    val site = listing.website?.takeIf { it.isNotBlank() }
    val address = listingAddress(listing)
    // Only to a street it is at: one run from a home has none, and neither its town nor a nearby point is the business.
    val routable = !listing.servesArea && !listing.street.isNullOrBlank()
    Spacer(Modifier.height(14.dp))
    CardButtons(
        buildList {
            phone?.let { add(CardAction("Call") { actions.call(it) }) }
            site?.let { add(CardAction("Website") { actions.website(it) }) }
            if (routable) add(CardAction("Directions") { actions.directions(listing.name, point, address) })
            add(CardAction("Invite") { actions.invite(listing.name) })
        }.mapIndexed { n, action -> action.copy(primary = n == 0) },
    )

    val lines =
        buildList<@Composable () -> Unit> {
            if (listing.servesArea) {
                listing.city?.let { add { FactLine("Serves this area · $it") } }
            } else {
                address?.let { add { FactLine(it) } }
            }
            phone?.let { add { FactLine(phoneWords(it), onClick = { actions.call(it) }) } }
            site?.let { add { FactLine(siteWords(it), onClick = { actions.website(it) }) } }
            listing.officialLines.forEach { line ->
                add {
                    val source =
                        listOfNotNull(
                            line.sourceLabel?.replaceFirstChar { it.lowercase(Locale.US) },
                            monthWords(line.checkedOn),
                        ).joinToString(", ")
                    FactLine(
                        buildAnnotatedString {
                            append("${line.label}: ${line.value}")
                            if (source.isNotEmpty()) withStyle(SpanStyle(color = PantopusColors.appTextSecondary)) { append(" · $source") }
                        },
                    )
                }
            }
        }
    if (lines.isNotEmpty()) FactLines(lines)

    Spacer(Modifier.height(14.dp))
    val footer =
        listOfNotNull(
            listing.sourceLabel ?: "Business listing",
            monthWords(listing.sourceDate)?.let {
                "checked $it"
            },
        ).joinToString(" · ")
    Text(footer, fontSize = 13.sp, color = PantopusColors.appTextSecondary)
    listing.claimCandidateId?.takeIf { listing.claimedBy == null }?.let { candidate ->
        Spacer(Modifier.height(10.dp))
        ClaimButton { actions.claim(candidate, listing.name) }
    }
    Text(
        "Report a problem with this listing",
        fontSize = 14.sp,
        fontWeight = FontWeight.SemiBold,
        color = PantopusColors.appTextSecondary,
        textAlign = TextAlign.Center,
        modifier =
            Modifier
                .fillMaxWidth()
                .padding(top = 6.dp)
                .heightIn(min = 44.dp)
                .clickable(role = Role.Button) { actions.report(listing.id, listing.name) }
                .padding(vertical = 12.dp)
                .testTag("businessMap.card.report"),
    )
}

/** A business on Pantopus (the approved "phone-on-pantopus" screen), its facts from its own page. */
@Composable
@Suppress("CyclomaticComplexMethod", "LongMethod") // Each line drawn only when its fact is known.
private fun PantopusCard(
    card: BusinessCard.OnPantopus,
    origin: BusinessOrigin?,
    actions: BusinessCardActions,
) {
    val business = card.pin.business
    // Booking as the business page offers it, so the card and the page never say two things (Wave C).
    val paidBooking = remember { SchedulingFeatureFlags().paidSchedulingEnabled }
    val content: BusinessProfileContent? =
        card.detail?.let {
            runCatching {
                BusinessProfileMapper.build(it, card.page, null, booksHere = { b -> BusinessProfileMapper.booksHere(b, paidBooking) })
            }.getOrNull()
        }
    val team = content?.viewerOnTeam == true
    val location = card.detail?.locations?.firstOrNull { it.isPrimary == true } ?: card.detail?.locations?.firstOrNull()
    // One run from a home, or that nobody comes to (no street is told), is only near its point: no Directions, nor while
    // its location couldn't be read.
    val place = location?.takeUnless { it.isApproximateHome }
    val street = place?.streetLine
    val point = business.point
    val routable = street != null
    val verified = content?.header?.isVerified ?: business.verified
    // At most four buttons, the first filled: Order (Wave D), else Book, else Ask for a quote, else Message (CONTRACT 11).
    val primary =
        if (!team && content?.storefront != null) {
            CardAction("Order", primary = true, tag = "order") { actions.openItem(business.id, null) }
        } else {
            primaryAction(content, team, paidBooking, actions)
        }
    val phone = content?.phoneNumber?.takeIf { it.isNotBlank() }
    val others =
        buildList {
            if (!team) {
                add(
                    CardAction(
                        "Message",
                        primary = primary == null,
                        weight = if (primary == null) 2f else 1f,
                    ) { actions.message(business) },
                )
            }
            phone?.let { add(CardAction("Call") { actions.call(it) }) }
            if (routable) add(CardAction("Directions") { actions.directions(business.name, point, street) })
        }
    val followLabel = if (card.following == true) "Following" else "Follow"
    // With five, Follow goes beside the name, one tap away.
    val followBesideName = !team && primary != null && others.size >= 3
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
        BusinessLogo(business.copy(pictureUrl = content?.header?.logoUrl ?: business.pictureUrl), size = 56.dp, square = true)
        Column(Modifier.weight(1f)) {
            Title(content?.header?.displayName ?: business.name)
            Text(
                if (verified) "On Pantopus · Verified" else "On Pantopus",
                fontSize = 14.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.primary700,
                modifier = Modifier.padding(top = 3.dp),
            )
            val kind = content?.categories?.firstOrNull()?.label ?: business.kind
            val distance = point?.let { p -> origin?.let { distanceWords(it, p, short = true) } }
            val open =
                content?.status?.let {
                        s ->
                    if (s.isOpen) "Open · ${s.statusDetail.replaceFirstChar { it.lowercase(Locale.US) }}" else s.statusLabel
                }
            val isOpen = content?.status?.isOpen
            val line =
                buildAnnotatedString {
                    append(listOfNotNull(kind, distance).joinToString(" · "))
                    if (open != null) {
                        if (length > 0) append(" · ")
                        withStyle(
                            SpanStyle(
                                color = if (isOpen == true) BusinessMapPalette.open else PantopusColors.appTextSecondary,
                                fontWeight = FontWeight.SemiBold,
                            ),
                        ) { append(open) }
                    }
                }
            if (line.isNotEmpty()) {
                Text(
                    line,
                    fontSize = 14.sp,
                    color = PantopusColors.appTextSecondary,
                    modifier = Modifier.padding(top = 3.dp),
                )
            }
        }
        if (followBesideName) FollowMini(followLabel, following = card.following == true, onClick = actions.follow)
    }
    content?.reviewSummary?.takeIf { it.count > 0 }?.let { r ->
        Text(
            buildAnnotatedString {
                withStyle(SpanStyle(fontWeight = FontWeight.Bold, color = PantopusColors.appText)) { append("%.1f".format(r.average)) }
                append(" · ${r.count} ${if (r.count == 1) "review" else "reviews"}")
                if (r.paidCustomers > 0) append(" from paying customers")
            },
            fontSize = 14.sp,
            color = PantopusColors.appTextStrong,
            modifier = Modifier.padding(top = 14.dp),
        )
    }
    content?.about?.takeIf { it.isNotBlank() }?.let {
        Text(
            it,
            fontSize = 15.sp,
            color = PantopusColors.appTextStrong,
            maxLines = 3,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.padding(top = 10.dp),
        )
    }
    val live = content?.liveMoments?.firstOrNull() ?: business.liveMoment.takeIf { content == null }
    live?.let { LiveMoment(it, business, actions) }
    Spacer(Modifier.height(14.dp))
    CardButtons(
        buildList {
            primary?.let { add(it) }
            addAll(others)
            if (!team && !followBesideName) add(CardAction(followLabel, onClick = actions.follow, tag = "follow"))
        },
    )
    val photos = content?.gallery?.mapNotNull { it.imageUrl }.orEmpty().ifEmpty { listOfNotNull(content?.header?.bannerUrl) }.take(3)
    if (photos.isNotEmpty()) {
        Row(Modifier.padding(top = 14.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            photos.forEach { url ->
                AsyncImage(
                    model = url,
                    contentDescription = null,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.weight(1f).height(84.dp).clip(RoundedCornerShape(12.dp)).background(PantopusColors.primary100),
                )
            }
            repeat(3 - photos.size) { Spacer(Modifier.weight(1f)) }
        }
    }
    val services = content?.services.orEmpty().filter { it.priceLabel.isNotBlank() }.take(3)
    val lines =
        buildList<@Composable () -> Unit> {
            services.forEach { s ->
                // A service books its own times here, else asks for a quote about itself (Wave C).
                val booking = s.booking
                val tap: (() -> Unit)? =
                    when {
                        team -> null
                        booking != null -> {
                            { actions.bookService(booking) }
                        }
                        s.quotable -> {
                            { actions.askQuote(s.id) }
                        }
                        else -> null
                    }
                add { PriceLine(s.name, listOfNotNull(s.priceLabel, s.unit).joinToString(" "), tap, tag = s.id) }
            }
            content?.trust?.lines?.forEach { t ->
                val text = t.text.takeIf { it.isNotBlank() } ?: return@forEach
                add { FactLine(text) }
            }
        }
    if (lines.isNotEmpty()) {
        Spacer(Modifier.height(14.dp))
        FactLines(lines)
    }
    Spacer(Modifier.height(14.dp))
    val since = monthWords(card.detail?.profile?.publishedAt ?: card.detail?.business?.createdAt)?.let { "On Pantopus since $it" }
    listOfNotNull(since, street).joinToString(" · ").takeIf { it.isNotEmpty() }?.let {
        Text(it, fontSize = 13.sp, color = PantopusColors.appTextSecondary)
    }
    Text(
        "See the whole page",
        fontSize = 15.sp,
        fontWeight = FontWeight.SemiBold,
        color = PantopusColors.primary700,
        textAlign = TextAlign.Center,
        modifier =
            Modifier
                .fillMaxWidth()
                .padding(top = 6.dp)
                .heightIn(min = 44.dp)
                .clickable(role = Role.Button) { actions.openPage(business.id) }
                .padding(vertical = 12.dp)
                .testTag("businessMap.card.page"),
    )
}

@Composable
private fun Title(text: String) {
    Text(
        text,
        fontSize = 22.sp,
        fontWeight = FontWeight.Bold,
        color = PantopusColors.appText,
        maxLines = 2,
        overflow = TextOverflow.Ellipsis,
        modifier = Modifier.semantics { heading() }.testTag("businessMap.card.title"),
    )
}

@Composable
private fun Subtitle(text: String) {
    Text(text, fontSize = 15.sp, color = PantopusColors.appTextSecondary, modifier = Modifier.padding(top = 4.dp))
}

@Composable
private fun OpenLine(
    text: String,
    open: Boolean?,
) {
    Text(
        text,
        fontSize = 15.sp,
        fontWeight = FontWeight.SemiBold,
        color = if (open == true) BusinessMapPalette.open else PantopusColors.appTextSecondary,
        modifier = Modifier.padding(top = 4.dp),
    )
}

/** One of a card's buttons; [weight] is its share of the row (Message takes two). */
private data class CardAction(
    val label: String,
    val primary: Boolean = false,
    val weight: Float = 1f,
    /** Its test tag's last part (as iOS's identifier); the label's words when none is given. */
    val tag: String? = null,
    val onClick: () -> Unit,
)

/**
 * The card's buttons on one row, as drawn; with large text two to a row, all the same width, so no word is cut
 * ("Directions", not "Dire…").
 */
@Composable
private fun CardButtons(actions: List<CardAction>) {
    val large = LocalDensity.current.fontScale > LARGE_TEXT
    val perRow = if (large) 2 else actions.size.coerceAtLeast(1)
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        actions.chunked(perRow).forEach { row ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                row.forEach { action ->
                    CardButton(
                        action.label,
                        primary = action.primary,
                        modifier = Modifier.weight(if (large) 1f else action.weight),
                        tag = action.tag,
                        onClick = action.onClick,
                    )
                }
                // A last row with one button keeps that button half wide, as the others.
                if (large && row.size < perRow) Spacer(Modifier.weight(1f))
            }
        }
    }
}

/** From this text size the card's buttons go two to a row. */
private const val LARGE_TEXT = 1.3f

/** A card button: 48 dp tall, the first one filled in the brand colour. */
@Composable
internal fun CardButton(
    label: String,
    primary: Boolean,
    modifier: Modifier = Modifier,
    tag: String? = null,
    onClick: () -> Unit,
) {
    val shape = RoundedCornerShape(12.dp)
    Box(
        modifier =
            modifier
                .heightIn(min = 48.dp)
                .clip(shape)
                .background(if (primary) PantopusColors.primary600 else PantopusColors.appSurface)
                .then(if (primary) Modifier else Modifier.border(1.dp, PantopusColors.appBorderStrong, shape))
                .clickable(role = Role.Button, onClick = onClick)
                .padding(horizontal = 6.dp, vertical = 8.dp)
                .testTag("businessMap.card.${tag ?: label.lowercase(Locale.US)}"),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            label,
            fontSize = 14.sp,
            fontWeight = if (primary) FontWeight.Bold else FontWeight.SemiBold,
            color = if (primary) Color.White else PantopusColors.appText,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

/** "Is this your business? Claim it". */
@Composable
private fun ClaimButton(onClick: () -> Unit) {
    val shape = RoundedCornerShape(14.dp)
    Box(
        modifier =
            Modifier
                .fillMaxWidth()
                .heightIn(min = 52.dp)
                .clip(shape)
                .background(PantopusColors.primary50)
                .border(2.dp, PantopusColors.primary600, shape)
                .clickable(role = Role.Button, onClick = onClick)
                .padding(horizontal = 12.dp, vertical = 10.dp)
                .testTag("businessMap.card.claim"),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            "Is this your business? Claim it",
            fontSize = 16.sp,
            fontWeight = FontWeight.Bold,
            color = PantopusColors.primary700,
            textAlign = TextAlign.Center,
        )
    }
}

/** The card's fact lines, between hairlines. */
@Composable
private fun FactLines(lines: List<@Composable () -> Unit>) {
    Column(Modifier.fillMaxWidth().padding(top = 14.dp)) {
        HorizontalDivider(color = PantopusColors.appBorder)
        lines.forEachIndexed { n, line ->
            line()
            if (n < lines.lastIndex) HorizontalDivider(color = PantopusColors.appBorderSubtle)
        }
    }
}

@Composable
private fun FactLine(
    text: String,
    onClick: (() -> Unit)? = null,
) = FactLine(buildAnnotatedString { append(text) }, onClick)

@Composable
private fun FactLine(
    text: androidx.compose.ui.text.AnnotatedString,
    onClick: (() -> Unit)? = null,
) {
    Text(
        text,
        fontSize = 15.sp,
        color = PantopusColors.appText,
        modifier =
            Modifier
                .fillMaxWidth()
                .then(if (onClick != null) Modifier.clickable(role = Role.Button, onClick = onClick) else Modifier)
                .padding(vertical = 11.dp),
    )
}

@Composable
private fun PriceLine(
    name: String,
    price: String,
    onClick: (() -> Unit)? = null,
    tag: String? = null,
) {
    Row(
        Modifier
            .fillMaxWidth()
            .then(
                if (onClick != null) {
                    Modifier.clickable(role = Role.Button, onClick = onClick).testTag("businessMap.card.service.$tag")
                } else {
                    Modifier
                },
            ).padding(vertical = 10.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            name,
            fontSize = 15.sp,
            color = PantopusColors.appText,
            modifier = Modifier.weight(1f),
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
        )
        Text(
            price,
            fontSize = 15.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.appText,
            modifier = Modifier.padding(start = 12.dp),
        )
        if (onClick != null) {
            PantopusIconImage(
                icon = PantopusIcon.ChevronRight,
                contentDescription = null,
                size = 16.dp,
                tint = PantopusColors.appTextSecondary,
                modifier = Modifier.padding(start = 6.dp),
            )
        }
    }
}

/** The first, filled button (CONTRACT 11): Book where the business takes bookings here, else Ask for a quote; else none. */
private fun primaryAction(
    content: BusinessProfileContent?,
    team: Boolean,
    paidBooking: Boolean,
    actions: BusinessCardActions,
): CardAction? {
    if (content == null || team) return null
    val page = content.bookingPage
    // The first service booked here (the business page's own Book), else the page while it has a service that takes no
    // money to book, or paid bookings are on here.
    val slug =
        if (page == null) {
            null
        } else {
            content.bookingPageSlug
                ?: page.slug.takeIf { LaunchFeatures.publicScheduling && (paidBooking || page.freeServiceCount > 0) }
        }
    if (slug != null) return CardAction("Book", primary = true, weight = 2f, tag = "book") { actions.bookPage(slug) }
    if (content.canAskForQuote) return CardAction("Ask for a quote", primary = true, weight = 2f, tag = "quote") { actions.askQuote(null) }
    return null
}

/** "Bakery · 0.4 mi from home" while the card is read; also the list's and the deck's second line. */
internal fun pinSubtitle(
    pin: BusinessPin,
    origin: BusinessOrigin?,
): String? {
    val kind =
        when (pin) {
            is BusinessPin.Listing -> pin.category
            is BusinessPin.OnPantopus -> pin.business.kind
        }
    val distance =
        pin.point?.let { p -> origin?.let { distanceWords(it, p) } }
            ?: (pin as? BusinessPin.Listing)?.distanceM?.let { milesWords(it) }
            ?: (pin as? BusinessPin.OnPantopus)?.business?.distanceMiles?.let { milesWords(it * METRES_PER_MILE) }
    val area = (pin as? BusinessPin.Listing)?.takeIf { it.servesArea }?.city?.let { "Serves $it" }
    return listOfNotNull(kind, distance ?: area).joinToString(" · ").ifEmpty { null }
}

private const val METRES_PER_MILE = 1_609.344

/** Where a listing found by a search is, in its row: how far, else its town; one that serves an area, that town. */
internal fun placeWords(listing: BusinessSearchListing): String? {
    val town = listing.city?.takeIf { it.isNotBlank() }
    if (listing.servesArea) return town?.let { "Serves $it" } ?: "Serves this area"
    return listing.distanceM?.let { milesWords(it) } ?: town
}

/** "0.4 mi from home", or "0.4 mi" when [short]; "from here" for a searched address, "away" when measured from the phone. */
internal fun distanceWords(
    origin: BusinessOrigin,
    to: ReinventedPoint,
    short: Boolean = false,
): String {
    val words = milesWords(metresBetween(origin.point, to))
    return when {
        short -> words
        origin.home -> "$words from home"
        origin.searched -> "$words from here"
        else -> "$words away"
    }
}

/** "118 Mill Street, Alder Creek"; never a street for a home-like row (the server leaves it out). */
private fun listingAddress(listing: BusinessListingDetail): String? {
    if (listing.servesArea) return null
    return listOfNotNull(listing.street?.takeIf { it.isNotBlank() }, listing.city?.takeIf { it.isNotBlank() })
        .joinToString(", ")
        .ifEmpty { null }
}

/** "(555) 010-0142" for a US number (as the approved card); the number in its own form otherwise. */
private fun phoneWords(e164: String): String {
    val national = e164.removePrefix("+1").takeIf { e164.startsWith("+1") && it.length == US_DIGITS }
    return national?.let { PhoneNumberUtils.formatNumber(it, "US") } ?: PhoneNumberUtils.formatNumber(e164, "US") ?: e164
}

private const val US_DIGITS = 10

/** "corneroven.example" */
private fun siteWords(url: String): String = url.removePrefix("https://").removePrefix("http://").removePrefix("www.").trimEnd('/')

/** "November 2026" from "2026-11-18" or a timestamp; null when it can't be read. */
internal fun monthWords(date: String?): String? {
    if (date.isNullOrBlank()) return null
    val day =
        runCatching { LocalDate.parse(date.take(10)) }.getOrNull()
            ?: runCatching { OffsetDateTime.parse(date).toLocalDate() }.getOrNull()
            ?: return null
    return day.format(DateTimeFormatter.ofPattern("MMMM yyyy", Locale.US))
}

/** The small round mark in a list row: the business's logo, or its group's colour and icon. */
@Composable
internal fun BusinessRowMark(pin: BusinessPin) {
    when (pin) {
        is BusinessPin.OnPantopus -> BusinessLogo(pin.business, size = 40.dp, square = true)
        is BusinessPin.Listing ->
            Box(
                Modifier.size(40.dp).clip(CircleShape).background(BusinessMapPalette.group(pin.group)),
                contentAlignment = Alignment.Center,
            ) {
                PantopusIconImage(icon = groupIcon(pin.group), contentDescription = null, size = 18.dp, tint = Color.White)
            }
    }
}
