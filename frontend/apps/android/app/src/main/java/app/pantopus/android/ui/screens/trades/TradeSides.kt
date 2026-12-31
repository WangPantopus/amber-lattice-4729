@file:Suppress("PackageNaming", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.trades

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.trades.TradeDto
import app.pantopus.android.data.api.models.trades.TradeListingDto
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import coil.compose.AsyncImage

/*
 * "You give" and "You get", the two sides of a trade as the person looking at it has them (docs/product/trades).
 */

/** A 52 dp photo, or a box with a bag where there is none. */
@Composable
internal fun TradePicture(
    url: String?,
    size: Int = PICTURE,
) = Box(
    modifier = Modifier.size(size.dp).clip(RoundedCornerShape(Radii.md)).background(PantopusColors.appSurfaceSunken),
    contentAlignment = Alignment.Center,
) {
    PantopusIconImage(PantopusIcon.ShoppingBag, contentDescription = null, size = 20.dp, tint = PantopusColors.appTextMuted)
    if (!url.isNullOrBlank()) {
        AsyncImage(model = url, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.size(size.dp))
    }
}

/** One item: its photo, name and price; with [onClick] it opens, and says what there is to see. */
@Composable
internal fun TradeThingRow(
    thing: TradeListingDto,
    onClick: (() -> Unit)? = null,
) = Row(
    modifier =
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(Radii.md))
            .then(if (onClick != null) Modifier.clickable(role = Role.Button, onClick = onClick).testTag("trade.thing.open") else Modifier)
            .semantics(mergeDescendants = true) {},
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
) {
    TradePicture(thing.mediaUrl)
    Column(modifier = Modifier.weight(1f)) {
        Text(thing.name, fontSize = 16.sp, lineHeight = 21.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
        val price = thing.priceLine()
        val line = if (onClick != null) listOf(price, "See photos and details").filter { it.isNotEmpty() }.joinToString(" · ") else price
        if (line.isNotEmpty()) Text(line, fontSize = 14.sp, lineHeight = 19.sp, color = PantopusColors.appTextSecondary)
    }
    if (onClick != null) {
        PantopusIconImage(PantopusIcon.ChevronRight, contentDescription = null, size = 18.dp, tint = PantopusColors.appTextSecondary)
    }
}

/** The money on the proposer's side, and where it goes: from hand to hand, never through Pantopus. */
@Composable
internal fun TradeMoneyRow(
    dollars: Double,
    line: String,
) = Row(
    modifier = Modifier.fillMaxWidth().semantics(mergeDescendants = true) {},
    horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
) {
    Box(
        modifier = Modifier.size(PICTURE.dp).clip(RoundedCornerShape(Radii.md)).background(PantopusColors.successBg),
        contentAlignment = Alignment.Center,
    ) {
        PantopusIconImage(PantopusIcon.DollarSign, contentDescription = null, size = 22.dp, tint = PantopusColors.success)
    }
    Column(modifier = Modifier.weight(1f)) {
        Text(tradeMoney(dollars), fontSize = 16.sp, lineHeight = 21.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
        Text(line, fontSize = 14.sp, lineHeight = 19.sp, color = PantopusColors.appTextSecondary)
    }
}

/** What the money line says for this person. */
internal fun TradeDto.moneyLine(): String =
    when {
        status == TradeStatus.COMPLETED -> "Settled between you two"
        side == OWNER -> "$first gives it to you when you meet. It doesn’t go through Pantopus."
        else -> "You give it to $first when you meet. It doesn’t go through Pantopus."
    }

/** The line with the two arrows between the sides. */
@Composable
internal fun TradeDivider() =
    Row(
        modifier = Modifier.fillMaxWidth().padding(vertical = Spacing.s1),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Box(modifier = Modifier.weight(1f).height(1.dp).background(PantopusColors.appBorder))
        PantopusIconImage(PantopusIcon.ArrowRightLeft, contentDescription = null, size = 18.dp, tint = PantopusColors.appTextSecondary)
        Box(modifier = Modifier.weight(1f).height(1.dp).background(PantopusColors.appBorder))
    }

/** Both sides. [give] and [get] are the headings, "You give" and "You get" unless it is over. What was deleted opens nothing. */
@Composable
internal fun TradeSides(
    trade: TradeDto,
    give: String = "You give",
    get: String = "You get",
    onOpenThing: ((TradeListingDto) -> Unit)? = null,
    /** Opens a thing I give. The one whose page this is already, [here], doesn't open. */
    onOpenGiven: ((TradeListingDto) -> Unit)? = null,
    here: String? = null,
) = Column(modifier = Modifier.testTag("trade.sides"), verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
    val moneyOnGive = trade.side == PROPOSER && trade.cashSupplement > 0
    DealLabel(give)
    trade.iGive().forEach { thing ->
        TradeThingRow(thing, onOpenGiven?.takeIf { thing.id != here && thing.title != null }?.let { open -> { open(thing) } })
    }
    if (moneyOnGive) TradeMoneyRow(trade.cashSupplement, trade.moneyLine())
    TradeDivider()
    DealLabel(get)
    trade.iGet().forEach { thing -> TradeThingRow(thing, onOpenThing?.takeIf { thing.title != null }?.let { open -> { open(thing) } }) }
    if (!moneyOnGive && trade.cashSupplement > 0) TradeMoneyRow(trade.cashSupplement, trade.moneyLine())
}

private const val PICTURE = 52
