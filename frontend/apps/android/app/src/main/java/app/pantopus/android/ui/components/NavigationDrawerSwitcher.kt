@file:Suppress("MagicNumber")

package app.pantopus.android.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

// The side menu's switcher (founder, 2026-12-03; the original design's "Switcher expanded" frame in
// docs/design/new/nav-drawer-frames.jsx), dropped down from the context pill in place of the rows: Personal, each
// of the person's Homes with "Add a home", each of their Businesses (its new orders beside it) with "List a business".
// Mirrors iOS NavigationDrawerView's switcher.

/** The switcher the drawer draws: dropped down or not, and the person's Homes and Businesses. */
data class NavigationDrawerSwitcher(
    /** Dropped down (it replaces the rows); the host folds it when the menu closes. */
    val open: Boolean = false,
    val onOpenChange: (Boolean) -> Unit = {},
    /** The person's name, under the Personal row whichever context the menu is on, and their photo. */
    val personalName: String = "",
    val personalPictureUrl: String? = null,
    val homes: List<NavigationDrawerSwitchTarget> = emptyList(),
    val businesses: List<NavigationDrawerSwitchTarget> = emptyList(),
    /** Each list was read once: until then no "Add" row shows for it. */
    val homesLoaded: Boolean = false,
    val businessesLoaded: Boolean = false,
    /** New orders waiting at each business, by its id. */
    val newOrders: Map<String, Int> = emptyMap(),
) {
    /** The card's picture: the person's photo, or the logo of the business the menu is on. */
    fun pictureOf(context: NavigationDrawerContext): String? =
        when (context) {
            is NavigationDrawerContext.Personal -> personalPictureUrl
            is NavigationDrawerContext.Home -> null
            is NavigationDrawerContext.Business -> businesses.firstOrNull { it.id == context.id }?.pictureUrl
        }
}

/** One row of the switcher. */
private data class SwitchLine(
    val choice: NavigationDrawerSwitchChoice,
    val pillar: NavigationDrawerPillar,
    val title: String,
    val subtitle: String,
    /** The name whose initials stand in for a missing picture. */
    val avatarName: String = title,
    val pictureUrl: String? = null,
    val newOrders: Int = 0,
)

/** The dropped-down switcher, in place of the rows. */
@Composable
internal fun SwitcherList(
    context: NavigationDrawerContext,
    switcher: NavigationDrawerSwitcher,
    onSwitch: (NavigationDrawerSwitchChoice) -> Unit,
) {
    Column(modifier = Modifier.testTag("navDrawer.switcher")) {
        val personal =
            SwitchLine(
                choice = NavigationDrawerSwitchChoice.Personal,
                pillar = NavigationDrawerPillar.Personal,
                title = "Personal",
                subtitle = switcher.personalName.ifBlank { "You" },
                avatarName = switcher.personalName,
                pictureUrl = switcher.personalPictureUrl,
            )
        SwitchRow(personal, context.isPicked(personal.choice), onSwitch)
        SwitchLabel("Your homes")
        switcher.homes.forEach { home ->
            val choice = NavigationDrawerSwitchChoice.Home(home)
            SwitchRow(SwitchLine(choice, NavigationDrawerPillar.Home, home.title, home.subtitle), context.isPicked(choice), onSwitch)
        }
        if (switcher.homesLoaded) AddRow(NavigationDrawerSwitchChoice.AddHome, "Add a home", onSwitch)
        SwitchLabel("Your businesses")
        switcher.businesses.forEach { business ->
            val choice = NavigationDrawerSwitchChoice.Business(business)
            val line =
                SwitchLine(
                    choice = choice,
                    pillar = NavigationDrawerPillar.Business,
                    title = business.title,
                    subtitle = business.subtitle,
                    pictureUrl = business.pictureUrl,
                    newOrders = switcher.newOrders[business.id] ?: 0,
                )
            SwitchRow(line, context.isPicked(choice), onSwitch)
        }
        // "+ List a business" (spec 2.2).
        if (switcher.businessesLoaded) AddRow(NavigationDrawerSwitchChoice.AddBusiness, "List a business", onSwitch)
    }
}

@Composable
private fun SwitchLabel(text: String) {
    Text(
        text = text.uppercase(),
        fontSize = 11.sp,
        fontWeight = FontWeight.Bold,
        letterSpacing = 1.sp,
        color = PantopusColors.appTextMuted,
        modifier = Modifier.padding(start = Spacing.s5, end = Spacing.s5, top = Spacing.s4, bottom = Spacing.s2).semantics { heading() },
    )
}

@Composable
private fun SwitchRow(
    line: SwitchLine,
    picked: Boolean,
    onSwitch: (NavigationDrawerSwitchChoice) -> Unit,
) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier =
            Modifier
                .padding(horizontal = Spacing.s2, vertical = 2.dp)
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .background(if (picked) PantopusColors.primary50 else Color.Transparent)
                .border(1.dp, if (picked) PantopusColors.primary100 else Color.Transparent, RoundedCornerShape(Radii.lg))
                .selectable(selected = picked, role = Role.Button, onClick = { onSwitch(line.choice) })
                .padding(horizontal = Spacing.s3, vertical = 9.dp)
                .testTag("navDrawer.switch.${line.choice.slug()}"),
    ) {
        DrawerAvatar(line.pillar, line.avatarName, line.pictureUrl, RoundedCornerShape(Radii.md), solid = false)
        Column(modifier = Modifier.weight(1f).padding(horizontal = Spacing.s3)) {
            Text(
                text = line.title,
                fontSize = 14.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appText,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                text = line.subtitle,
                fontSize = 11.5.sp,
                color = PantopusColors.appTextSecondary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        if (line.newOrders > 0) {
            NewOrdersPill(line.newOrders, "navDrawer.switch.${line.choice.slug()}.new")
            if (picked) Spacer(Modifier.width(Spacing.s2))
        }
        if (picked) {
            Box(
                contentAlignment = Alignment.Center,
                modifier = Modifier.size(22.dp).clip(CircleShape).background(PantopusColors.primary600),
            ) {
                PantopusIconImage(
                    icon = PantopusIcon.Check,
                    contentDescription = null,
                    size = 13.dp,
                    strokeWidth = 3.2f,
                    tint = PantopusColors.appTextInverse,
                )
            }
        }
    }
}

@Composable
private fun AddRow(
    choice: NavigationDrawerSwitchChoice,
    title: String,
    onSwitch: (NavigationDrawerSwitchChoice) -> Unit,
) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier =
            Modifier
                .padding(horizontal = Spacing.s2, vertical = 2.dp)
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurfaceMuted)
                .dashedBorder(PantopusColors.appBorderStrong, Radii.lg)
                .clickable(role = Role.Button, onClick = { onSwitch(choice) })
                .padding(horizontal = Spacing.s3, vertical = 11.dp)
                .testTag("navDrawer.switch.${choice.slug()}"),
    ) {
        Box(
            contentAlignment = Alignment.Center,
            modifier = Modifier.size(34.dp).clip(RoundedCornerShape(Radii.sm)).background(PantopusColors.appSurfaceSunken),
        ) {
            PantopusIconImage(
                icon = PantopusIcon.Plus,
                contentDescription = null,
                size = 17.dp,
                strokeWidth = 2.2f,
                tint = PantopusColors.appTextSecondary,
            )
        }
        Text(
            text = title,
            fontSize = 13.5.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.appTextSecondary,
            modifier = Modifier.padding(start = Spacing.s3),
        )
    }
}

/** The design's 1.5 dp dashed outline. */
private fun Modifier.dashedBorder(
    color: Color,
    radius: Dp,
): Modifier =
    drawBehind {
        val stroke = Stroke(width = 1.5.dp.toPx(), pathEffect = PathEffect.dashPathEffect(floatArrayOf(5.dp.toPx(), 4.dp.toPx())))
        drawRoundRect(color = color, style = stroke, cornerRadius = CornerRadius(radius.toPx()))
    }
