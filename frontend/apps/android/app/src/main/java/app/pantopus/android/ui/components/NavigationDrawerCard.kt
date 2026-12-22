@file:Suppress("MagicNumber")

package app.pantopus.android.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.orders.CommerceSettingsDto
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import coil.compose.SubcomposeAsyncImage

// The side menu's card (nav simplification spec 2.2 and 3.3): who the menu is on, with their photo or the business's
// logo, "Switch ⌄", and under a business's name whether it takes orders now and its public page. Mirrors iOS's
// `NavigationDrawerView.contextPill` and `businessState`.

/** A business takes orders now, or has paused them. */
enum class BusinessOrdersNow {
    Open,
    Paused,
    ;

    companion object {
        /** Null for a business that takes no orders, or can't yet (no way to pay for one), as its public page says it. */
        fun of(settings: CommerceSettingsDto?): BusinessOrdersNow? {
            if (settings?.orderingEnabled != true) return null
            val canPay = settings.payAtPickupEnabled == true || (settings.prepaidEnabled == true && settings.payoutReady == true)
            return when {
                !canPay -> null
                settings.paused ?: (settings.pauseOrdersUntil != null) -> Paused
                else -> Open
            }
        }
    }
}

/** The line under a business's name (spec 3.3): each part only when it is known. */
data class NavigationDrawerBusinessState(
    val orders: BusinessOrdersNow? = null,
    /** Its page is live; null: not known. */
    val published: Boolean? = null,
    /** "Live page ↗": the page as people see it. */
    val onOpenLivePage: () -> Unit = {},
)

/**
 * The card drops the switcher down and folds it back up. The name is whole (two lines at most): "Switch ⌄" stands beside
 * it where both fit on one line, else under it.
 */
@Composable
internal fun ContextCard(
    context: NavigationDrawerContext,
    pictureUrl: String?,
    open: Boolean,
    business: NavigationDrawerBusinessState?,
    onToggle: () -> Unit,
) {
    val pillar = context.pillar()
    val state = business.takeIf { context is NavigationDrawerContext.Business && it?.isKnown == true }
    BoxWithConstraints(
        modifier =
            Modifier
                .padding(horizontal = Spacing.s3)
                .padding(top = Spacing.s5, bottom = Spacing.s3)
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .background(pillar.tintBackground())
                .border(1.dp, if (open) pillar.tint() else Color.Transparent, RoundedCornerShape(Radii.lg)),
    ) {
        val width = maxWidth
        val beside = switchFitsBeside(context.headerTitle(), context.headerSubtitle(), width)
        Column {
            Row(
                verticalAlignment = if (beside) Alignment.CenterVertically else Alignment.Top,
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .clickable(
                            onClickLabel = if (open) "Close the list" else "Switch between Personal, your homes and your businesses",
                            onClick = onToggle,
                        ).padding(horizontal = Spacing.s3)
                        .padding(top = Spacing.s2, bottom = if (state == null) Spacing.s2 else 2.dp)
                        .testTag("navDrawer.contextPill"),
            ) {
                DrawerAvatar(pillar, context.avatarName(), pictureUrl, CircleShape, solid = true)
                Column(modifier = Modifier.weight(1f).padding(start = Spacing.s3)) {
                    Text(
                        text = context.headerTitle(),
                        fontSize = NAME_SIZE,
                        fontWeight = FontWeight.Bold,
                        color = PantopusColors.appText,
                        maxLines = if (beside) 1 else 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Text(
                        text = context.headerSubtitle(),
                        fontSize = SUBTITLE_SIZE,
                        fontWeight = FontWeight.SemiBold,
                        color = pillar.tint(),
                        maxLines = if (beside) 1 else 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                    if (!beside) {
                        Spacer(Modifier.height(6.dp))
                        SwitchCue(pillar, open)
                    }
                }
                if (beside) SwitchCue(pillar, open)
            }
            if (state != null) {
                // Under the name; from the card's edge where the phone is narrow or its text large.
                val room = width - Spacing.s3 * 2
                val line = STATE_MARKS + STATE_WORDS * LocalDensity.current.fontScale
                val name = AVATAR + Spacing.s3
                BusinessStateLine(state, start = Spacing.s3 + if (line + name <= room) name else 0.dp, oneLine = line <= room)
            }
        }
    }
}

private val NavigationDrawerBusinessState.isKnown: Boolean get() = orders != null || published != null

/** The name whose initials stand in for a missing picture. */
private fun NavigationDrawerContext.avatarName(): String =
    when (this) {
        is NavigationDrawerContext.Personal -> name
        is NavigationDrawerContext.Home -> title
        is NavigationDrawerContext.Business -> title
    }

/** Whether the name (and the line under it) fits on one line with "Switch" beside it. */
@Composable
private fun switchFitsBeside(
    title: String,
    subtitle: String,
    width: Dp,
): Boolean {
    val measurer = rememberTextMeasurer()
    val density = LocalDensity.current
    val base = LocalTextStyle.current
    return remember(title, subtitle, width, density, base) {
        fun wide(
            text: String,
            size: TextUnit,
            weight: FontWeight,
        ): Int =
            measurer.measure(
                text = text,
                style = base.merge(TextStyle(fontSize = size, fontWeight = weight)),
                softWrap = false,
                maxLines = 1,
            ).size.width
        val names = maxOf(wide(title, NAME_SIZE, FontWeight.Bold), wide(subtitle, SUBTITLE_SIZE, FontWeight.SemiBold))
        val cue = wide("Switch", CUE_SIZE, FontWeight.Bold)
        with(density) { names + cue + (AVATAR + CARD_GAPS).roundToPx() <= width.roundToPx() }
    }
}

/** The explicit "Switch ⌄" (spec 2.2, NAV-4): the card is where Personal, a Home or a Business is picked. */
@Composable
private fun SwitchCue(
    pillar: NavigationDrawerPillar,
    open: Boolean,
) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(2.dp),
        modifier =
            Modifier
                .clip(RoundedCornerShape(Radii.pill))
                .background(PantopusColors.appSurface)
                .padding(start = Spacing.s2, end = 6.dp, top = 4.dp, bottom = 4.dp)
                .testTag("navDrawer.contextPill.switch"),
    ) {
        Text(text = if (open) "Close" else "Switch", fontSize = CUE_SIZE, fontWeight = FontWeight.Bold, color = pillar.tint())
        PantopusIconImage(
            icon = if (open) PantopusIcon.ChevronUp else PantopusIcon.ChevronDown,
            contentDescription = null,
            size = 15.dp,
            strokeWidth = 2.6f,
            tint = pillar.tint(),
        )
    }
}

/**
 * "● Open for orders · Live page ↗": green while it takes orders, amber while it paused them, no word on orders for one
 * that takes none; "Not published" alone while its page isn't live: nobody can order from it then.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun BusinessStateLine(
    state: NavigationDrawerBusinessState,
    start: Dp,
    /** Both parts fit on one line, with the dot between them. */
    oneLine: Boolean,
) {
    FlowRow(
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        modifier = Modifier.fillMaxWidth().padding(start = start, end = Spacing.s3, bottom = 2.dp),
    ) {
        state.orders?.takeIf { state.published != false }?.let { orders ->
            val open = orders == BusinessOrdersNow.Open
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                modifier = Modifier.padding(vertical = STATE_PADDING).testTag("navDrawer.business.orders"),
            ) {
                Box(Modifier.size(7.dp).clip(CircleShape).background(if (open) PantopusColors.success else PantopusColors.star))
                if (open) {
                    StateText("Open for orders", PantopusColors.success)
                } else {
                    StateText("Orders paused", PantopusColors.warningStrong)
                }
            }
            if (state.published != null && oneLine) {
                StateText("·", PantopusColors.appTextMuted, Modifier.padding(vertical = STATE_PADDING).clearAndSetSemantics {})
            }
        }
        when (state.published) {
            true ->
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(2.dp),
                    modifier =
                        Modifier
                            .clip(RoundedCornerShape(Radii.sm))
                            .clickable(
                                role = Role.Button,
                                onClickLabel = "Open your page as people see it",
                                onClick = state.onOpenLivePage,
                            ).padding(vertical = STATE_PADDING)
                            .testTag("navDrawer.business.livePage"),
                ) {
                    StateText("Live page", PantopusColors.business)
                    PantopusIconImage(
                        icon = PantopusIcon.ArrowUpRight,
                        contentDescription = null,
                        size = 13.dp,
                        strokeWidth = 2.4f,
                        tint = PantopusColors.business,
                    )
                }
            false ->
                StateText(
                    "Not published",
                    PantopusColors.appTextSecondary,
                    Modifier.padding(vertical = STATE_PADDING).testTag("navDrawer.business.notPublished"),
                )
            null -> Unit
        }
    }
}

@Composable
private fun StateText(
    text: String,
    color: Color,
    modifier: Modifier = Modifier,
) {
    Text(text = text, fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold, color = color, maxLines = 1, modifier = modifier)
}

/** The person's photo or the business's logo, else the name's initials; a Home, or no name yet, keeps the drawn icon. */
@Composable
internal fun DrawerAvatar(
    pillar: NavigationDrawerPillar,
    name: String,
    pictureUrl: String?,
    shape: Shape,
    /** On the card: white on the pillar's colour; in the switcher's list: the colour on its light tint. */
    solid: Boolean,
) {
    val ink = if (solid) PantopusColors.appTextInverse else pillar.tint()
    val home = pillar == NavigationDrawerPillar.Home
    Box(
        contentAlignment = Alignment.Center,
        modifier = Modifier.size(AVATAR).clip(shape).background(if (solid) pillar.tint() else pillar.tintBackground()),
    ) {
        if (home || pictureUrl.isNullOrBlank()) {
            AvatarLetters(pillar, if (home) "" else avatarLetters(name), ink)
        } else {
            SubcomposeAsyncImage(
                model = pictureUrl,
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize(),
                loading = { AvatarLetters(pillar, avatarLetters(name), ink) },
                error = { AvatarLetters(pillar, avatarLetters(name), ink) },
            )
        }
    }
}

@Composable
private fun AvatarLetters(
    pillar: NavigationDrawerPillar,
    letters: String,
    ink: Color,
) {
    Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        if (letters.isEmpty()) {
            PantopusIconImage(icon = pillar.icon(), contentDescription = null, size = 19.dp, strokeWidth = 2.2f, tint = ink)
        } else {
            // Sized with the circle, not with the phone's text size, so two letters always fit in it.
            val size = with(LocalDensity.current) { 14.dp.toSp() }
            Text(text = letters, fontSize = size, lineHeight = size * 1.2f, fontWeight = FontWeight.Bold, color = ink, maxLines = 1)
        }
    }
}

/** "Sunrise Test Bakery" is "ST"; a name with no letter or digit has none. */
internal fun avatarLetters(name: String): String =
    name
        .split(' ')
        .mapNotNull { word -> word.firstOrNull { it.isLetterOrDigit() }?.uppercaseChar() }
        .take(2)
        .joinToString("")

/** "2 new": a business's orders waiting to be accepted, on the "Open <Business>" chip and in the switcher. */
@Composable
internal fun NewOrdersPill(
    count: Int,
    tag: String,
) {
    Box(
        contentAlignment = Alignment.Center,
        modifier =
            Modifier
                .clip(RoundedCornerShape(Radii.pill))
                .background(PantopusColors.error)
                .padding(horizontal = 7.dp, vertical = 2.dp)
                .testTag(tag),
    ) {
        Text(
            text = "${if (count > 99) "99+" else count} new",
            fontSize = 11.5.sp,
            fontWeight = FontWeight.Bold,
            color = PantopusColors.appTextInverse,
            maxLines = 1,
        )
    }
}

private val AVATAR = 38.dp
private val NAME_SIZE = 15.sp
private val SUBTITLE_SIZE = 11.5.sp
private val CUE_SIZE = 12.5.sp

/** The card's own padding (12 + 12), the gap after the avatar (12), and the cue's padding, chevron and room (43). */
private val CARD_GAPS = 79.dp

/** Above and below the state line's words, so "Live page" is an easy tap. */
private val STATE_PADDING = 8.dp

/** "● Open for orders · Live page ↗": its words at the usual text size, and its marks and gaps, which don't grow. */
private val STATE_WORDS = 146.dp
private val STATE_MARKS = 40.dp
