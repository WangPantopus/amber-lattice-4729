@file:Suppress("MagicNumber", "LongMethod", "LongParameterList", "TooManyFunctions")

package app.pantopus.android.ui.screens.businesses.mode

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.components.LocalHostedInTab
import app.pantopus.android.ui.components.NavigationMenuButton
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.staysInSight
import app.pantopus.android.ui.screens.place.today.TodayAskBar
import app.pantopus.android.ui.screens.root.tabLabelFontScale
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

// Business Mode's chrome (nav simplification spec 3.1–3.2): the violet business tint at the top of every tab, so it is
// always clear the person acts as the business (R6); ☰ top-left on all five tab roots (NAV-7); the tab's sub-tabs; and
// the five-tab bar that takes the Personal bar's place while the person is in Business Mode.

/** A top-right icon on a tab's header ("View public page", the counter QR). */
data class BusinessHeaderAction(
    val icon: PantopusIcon,
    val description: String,
    val tag: String,
    val onClick: () -> Unit,
)

/**
 * A Business Mode tab root: the business tint, ☰, the business's name with [subtitle], [actions], the [subs] row
 * when there are two or more (each with what waits in it, "Orders 2"), then [content] drawn as hosted (its own top bar
 * keeps only its actions).
 */
@Composable
fun BusinessTabScaffold(
    businessName: String,
    subtitle: String,
    onOpenMenu: () -> Unit,
    tab: BusinessTab,
    subs: List<BusinessSub>,
    selected: BusinessSub?,
    onSelect: (BusinessSub) -> Unit,
    actions: List<BusinessHeaderAction> = emptyList(),
    counts: Map<BusinessSub, Int> = emptyMap(),
    content: @Composable () -> Unit,
) {
    Column(modifier = Modifier.fillMaxSize().background(PantopusColors.appBg).testTag("businessTab.${tab.key}")) {
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .background(Brush.verticalGradient(listOf(PantopusColors.businessBg, PantopusColors.appSurface)))
                    .padding(bottom = Spacing.s2),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth().padding(start = 4.dp, end = Spacing.s2, top = Spacing.s1),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                NavigationMenuButton(onClick = onOpenMenu, testTag = "businessTab.menu")
                Column(modifier = Modifier.weight(1f).padding(start = 2.dp)) {
                    Text(
                        businessName,
                        fontSize = 18.sp,
                        fontWeight = FontWeight.Bold,
                        color = PantopusColors.appText,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.semantics { heading() },
                    )
                    Text(
                        subtitle,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = PantopusColors.business,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                actions.forEach { action -> HeaderIcon(action) }
            }
            if (subs.size > 1) {
                Row(
                    modifier =
                        Modifier
                            .fillMaxWidth()
                            .horizontalScroll(rememberScrollState())
                            .padding(horizontal = Spacing.s4)
                            .padding(top = Spacing.s1)
                            .selectableGroup(),
                    horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
                ) {
                    subs.forEach { sub ->
                        val on = sub == selected
                        SubChip(sub, on, counts[sub] ?: 0, Modifier.staysInSight(on, counts)) { onSelect(sub) }
                    }
                }
            }
        }
        // Each sub-tab keeps its scroll while another one is open.
        val kept = rememberSaveableStateHolder()
        Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
            CompositionLocalProvider(LocalHostedInTab provides true) {
                kept.SaveableStateProvider(selected?.key ?: tab.key) { content() }
            }
        }
    }
}

@Composable
private fun HeaderIcon(action: BusinessHeaderAction) {
    Box(
        modifier =
            Modifier
                .padding(start = Spacing.s1)
                .size(40.dp)
                .clip(CircleShape)
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, CircleShape)
                .clickable(role = Role.Button, onClick = action.onClick)
                .semantics { contentDescription = action.description }
                .testTag(action.tag),
        contentAlignment = Alignment.Center,
    ) {
        PantopusIconImage(icon = action.icon, contentDescription = null, size = 18.dp, strokeWidth = 2.2f, tint = PantopusColors.business)
    }
}

@Composable
private fun SubChip(
    sub: BusinessSub,
    on: Boolean,
    /** What waits there; zero shows nothing. */
    count: Int,
    modifier: Modifier,
    onClick: () -> Unit,
) {
    Box(
        modifier =
            modifier
                .heightIn(min = 40.dp)
                .clip(RoundedCornerShape(Radii.pill))
                .background(if (on) PantopusColors.business else PantopusColors.appSurface)
                .border(1.dp, if (on) PantopusColors.business else PantopusColors.appBorder, RoundedCornerShape(Radii.pill))
                .selectable(selected = on, role = Role.Tab, onClick = onClick)
                .padding(horizontal = Spacing.s3, vertical = 8.dp)
                .testTag("businessTab.sub.${sub.key}"),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            if (count > 0) "${sub.label} $count" else sub.label,
            color = if (on) PantopusColors.appTextInverse else PantopusColors.appTextStrong,
            fontSize = 13.sp,
            fontWeight = FontWeight.SemiBold,
        )
    }
}

/**
 * The five-tab bar (or fewer, by permission), violet for the business; [badges]: Orders' new orders. Its labels and the
 * badge follow the Personal bar's text-size rule, so none is cut at a large text size.
 */
@Composable
fun BusinessModeBar(
    tabs: List<BusinessTab>,
    lit: BusinessTab?,
    onSelect: (BusinessTab) -> Unit,
    badges: Map<BusinessTab, Int> = emptyMap(),
) {
    BoxWithConstraints(modifier = Modifier.fillMaxWidth()) {
        val labelScale =
            tabLabelFontScale(
                labels = tabs.map { it.label },
                tabWidth = maxWidth / tabs.size.coerceAtLeast(1),
                style = barLabelStyle.copy(fontWeight = FontWeight.Bold),
            )
        Row(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .background(PantopusColors.appSurface)
                    .border(1.dp, PantopusColors.appBorder)
                    .navigationBarsPadding()
                    .height(72.dp)
                    .selectableGroup()
                    .testTag("businessBar"),
            horizontalArrangement = Arrangement.SpaceAround,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            tabs.forEach { tab -> BarTab(tab, tab == lit, badges[tab] ?: 0, labelScale) { onSelect(tab) } }
        }
    }
}

private val barLabelStyle = PantopusTextStyle.caption.copy(fontSize = 11.sp)

@Composable
private fun RowScope.BarTab(
    tab: BusinessTab,
    on: Boolean,
    badge: Int,
    labelScale: Float,
    onClick: () -> Unit,
) {
    val tint = if (on) PantopusColors.business else PantopusColors.appTextSecondary
    Column(
        modifier =
            Modifier
                .weight(1f)
                .fillMaxSize()
                .selectable(selected = on, role = Role.Tab, onClick = onClick)
                .semantics {
                    selected = on
                    contentDescription = if (badge > 0) "${tab.label}, $badge new" else tab.label
                }
                .testTag("businessBar.${tab.key}"),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, labelScale)) {
            Box {
                PantopusIconImage(
                    icon = tab.icon,
                    contentDescription = null,
                    size = 22.dp,
                    strokeWidth = if (on) 2.4f else 2f,
                    tint = tint,
                )
                if (badge > 0) {
                    Box(
                        modifier =
                            Modifier
                                .align(Alignment.TopEnd)
                                .offset(x = 10.dp, y = (-6).dp)
                                .defaultMinSize(minWidth = 16.dp, minHeight = 16.dp)
                                .clip(CircleShape)
                                .background(PantopusColors.error)
                                .padding(horizontal = 3.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(if (badge > 99) "99+" else badge.toString(), fontSize = 10.sp, color = PantopusColors.appTextInverse)
                    }
                }
            }
            Spacer(Modifier.height(4.dp))
            Text(
                tab.label,
                style = barLabelStyle,
                fontWeight = if (on) FontWeight.Bold else FontWeight.Medium,
                color = tint,
                maxLines = 1,
                softWrap = false,
            )
        }
    }
}

/**
 * One line of what waits on Home, opening where it is: "2 new orders waiting" ([urgent]: a customer is waiting now, drawn
 * red), "1 booking request" and "1 quote asked" (amber).
 */
data class BusinessWaitingLine(
    val text: String,
    val tag: String,
    val urgent: Boolean = false,
    val onOpen: () -> Unit,
)

/** One of Home's four quick actions (a 2 × 2 grid). */
data class BusinessQuickAction(
    val icon: PantopusIcon,
    val label: String,
    val sub: String,
    val tag: String,
    val onClick: () -> Unit,
)

/**
 * Home's command center (spec 3.2 tab 1), first on the business's dashboard: a line for each thing that waits, the most
 * urgent first, then the four quick actions, with room before the cover picture. The dashboard below keeps every card it
 * had (this week's numbers, setup steps, every section).
 */
@Composable
fun BusinessHomeTop(
    waiting: List<BusinessWaitingLine>,
    quick: List<BusinessQuickAction>,
    modifier: Modifier = Modifier,
    onAsk: (() -> Unit)? = null,
) {
    Column(
        modifier = modifier.fillMaxWidth().padding(horizontal = Spacing.s4).padding(top = Spacing.s3, bottom = Spacing.s4),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        onAsk?.let { TodayAskBar(onAsk = it, words = "Ask about this business") }
        waiting.forEach { line -> WaitingRow(line) }
        quick.chunked(2).forEach { row ->
            // Two beside each other are equally high, also where large text wraps in one of them.
            Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), modifier = Modifier.fillMaxWidth().height(IntrinsicSize.Max)) {
                row.forEach { action -> QuickTile(action, Modifier.weight(1f).fillMaxHeight()) }
                if (row.size == 1) Spacer(Modifier.weight(1f))
            }
        }
    }
}

@Composable
private fun WaitingRow(line: BusinessWaitingLine) {
    val ink = if (line.urgent) PantopusColors.error else PantopusColors.warningStrong
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .background(if (line.urgent) PantopusColors.errorBg else PantopusColors.warningBg)
                .border(1.dp, if (line.urgent) PantopusColors.error else PantopusColors.warningLight, RoundedCornerShape(Radii.lg))
                .clickable(role = Role.Button, onClick = line.onOpen)
                .heightIn(min = 48.dp)
                .padding(horizontal = Spacing.s3, vertical = Spacing.s2)
                .testTag(line.tag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Box(modifier = Modifier.size(8.dp).clip(CircleShape).background(if (line.urgent) PantopusColors.error else PantopusColors.star))
        Text(
            line.text,
            color = PantopusColors.appText,
            fontSize = 14.sp,
            fontWeight = FontWeight.Bold,
            modifier = Modifier.weight(1f),
        )
        Text("Open", color = ink, fontSize = 13.5.sp, fontWeight = FontWeight.Bold)
    }
}

@Composable
private fun QuickTile(
    action: BusinessQuickAction,
    modifier: Modifier,
) {
    Column(
        modifier =
            modifier
                .heightIn(min = 84.dp)
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
                .clickable(role = Role.Button, onClick = action.onClick)
                .padding(Spacing.s3)
                .testTag(action.tag),
        verticalArrangement = Arrangement.spacedBy(3.dp),
    ) {
        PantopusIconImage(icon = action.icon, contentDescription = null, size = 20.dp, strokeWidth = 2.2f, tint = PantopusColors.business)
        Text(action.label, color = PantopusColors.appText, fontSize = 14.sp, fontWeight = FontWeight.Bold)
        Text(action.sub, color = PantopusColors.appTextSecondary, fontSize = 12.sp)
    }
}

/** A row inside a sub-tab that opens a screen of its own (Booking setup, Mail & Offers, Scan coupon). */
@Composable
fun BusinessLinkRow(
    title: String,
    line: String,
    tag: String,
    onClick: () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .background(PantopusColors.appSurface)
                .clickable(role = Role.Button, onClick = onClick)
                .heightIn(min = 56.dp)
                .padding(horizontal = Spacing.s4, vertical = Spacing.s3)
                .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(title, color = PantopusColors.appText, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
            Text(line, color = PantopusColors.appTextSecondary, fontSize = 12.5.sp)
        }
        PantopusIconImage(icon = PantopusIcon.ChevronRight, contentDescription = null, size = 16.dp, tint = PantopusColors.appTextMuted)
    }
}

/** A tab while what the person may open there is read: rows like the lists inside it. */
@Composable
fun BusinessTabLoading() {
    Column(
        modifier = Modifier.fillMaxSize().padding(Spacing.s4).testTag("businessTab.loading"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        repeat(LOADING_ROWS) { Shimmer(width = 320.dp, height = 72.dp, cornerRadius = Radii.lg, modifier = Modifier.fillMaxWidth()) }
    }
}

private const val LOADING_ROWS = 5

/** A sub-tab whose screen is a panel rather than a list (Registers): it scrolls in the tab's room. */
@Composable
fun BusinessScrollPane(content: @Composable () -> Unit) {
    Column(modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(Spacing.s4)) { content() }
}
