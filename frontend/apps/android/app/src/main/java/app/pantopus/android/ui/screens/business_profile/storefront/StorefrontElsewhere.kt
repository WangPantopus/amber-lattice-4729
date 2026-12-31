@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.business_profile.storefront

import android.net.Uri
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.core.routing.DeepLinkRouter
import app.pantopus.android.ui.screens.orders.commercePalette
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/** Anything nearer is said as under this. */
private const val NEAREST_SAID_MILES = 0.1

/**
 * Below what happened to the thing, never in its place (web: components/storefront/Elsewhere.tsx): the person chooses, and
 * there it is a bag of its own, at that shop's prices; nothing goes along. It draws nothing until there is one, so the
 * sheet never waits for it. Only on a shop's own page, and not for the shop's own team.
 */
@Composable
internal fun StorefrontElsewhere(
    item: StorefrontItem,
    /** Closes the sheet this is in. */
    onClose: () -> Unit,
) {
    val shop = shopOnThisPage() ?: return
    if (shop.isTeam) return
    val lookup: StorefrontElsewhereViewModel = hiltViewModel(key = "elsewhere-${item.id}")
    val found by lookup.hit.collectAsStateWithLifecycle()
    LaunchedEffect(lookup) {
        lookup.look(shop.businessId, item.id, shop.places.places.firstOrNull { shop.places.isSold(item.id, it) }?.id)
    }
    val other = found ?: return
    val username = other.business.username ?: return
    val palette = commercePalette
    val miles =
        other.business.distanceMiles?.let {
            if (it < NEAREST_SAID_MILES) "Under $NEAREST_SAID_MILES" else it.toString().removeSuffix(".0")
        }
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        Text(
            "Another shop has something like it",
            color = palette.text,
            fontSize = 14.sp,
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier.semantics { heading() },
        )
        Row(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(Radii.lg))
                    .border(1.dp, palette.border, RoundedCornerShape(Radii.lg))
                    .clickable(role = Role.Button) {
                        onClose()
                        DeepLinkRouter.handle("/b/${Uri.encode(username)}?item=${other.id}&order=1&source=elsewhere")
                    }.padding(Spacing.s3)
                    .testTag("storefront.item.elsewhere"),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
                Text(
                    listOfNotNull(other.name, other.priceText).joinToString(" · "),
                    color = palette.text,
                    fontSize = 14.sp,
                    fontWeight = FontWeight.SemiBold,
                )
                ElsewhereWords(listOfNotNull(other.business.name, other.business.town).joinToString(", "))
                miles?.let { ElsewhereWords("$it mi from ${shop.name}") }
                other.readyText?.let { Text(it, color = palette.text, fontSize = 12.sp, fontWeight = FontWeight.Medium) }
                other.orderByText?.let { ElsewhereWords(it) }
            }
            PantopusIconImage(icon = PantopusIcon.ChevronRight, contentDescription = null, size = 18.dp, tint = palette.textSecondary)
        }
        ElsewhereWords("It’s another shop, with its own prices and a bag of its own.")
    }
}

@Composable
private fun ElsewhereWords(words: String) = Text(words, color = commercePalette.textSecondary, fontSize = 12.sp)
