@file:Suppress("MagicNumber", "UnusedPrivateMember", "PackageNaming", "LongMethod", "LongParameterList", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.shared.content_detail

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.pantopus.android.ui.components.LocalHostedInTab
import app.pantopus.android.ui.screens.root.ScrollAwayHeaderLayout
import app.pantopus.android.ui.screens.root.ScrollAwayHeaderPage
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Spacing

/** Trailing top-bar action payload. */
data class ContentDetailTopBarAction(
    val icon: PantopusIcon,
    val contentDescription: String,
    /** A test tag for the button, when a screen's tests address it. */
    val testTag: String? = null,
    /** The icon's colour; null keeps the bar's text colour. */
    val tint: Color? = null,
    /** Its choices, when the button opens a menu instead of doing one thing. */
    val menu: List<Pair<String, () -> Unit>> = emptyList(),
    // Last, so `ContentDetailTopBarAction(icon, label) { … }` keeps working.
    val onClick: () -> Unit,
)

/** Test tag on the shell root. */
const val CONTENT_DETAIL_TAG = "contentDetail"

/**
 * Reusable content-detail scaffold. Concrete screens provide three slots
 * via `@Composable` parameters: `header`, `body`, and an optional `cta`.
 *
 * The shell handles the 44dp top bar (back chevron + centered title + optional
 * action) and the scroll container. No tab bar — this archetype always
 * sits on a nav stack. The page runs under the bar, which slides away while
 * the page scrolls down and comes back near its top (founder request
 * 2026-11-07, as on iPhone; [ScrollAwayHeaderLayout]).
 */
@Composable
fun ContentDetailShell(
    title: String?,
    onBack: (() -> Void)? = null,
    topBarAction: ContentDetailTopBarAction? = null,
    topBarSecondaryAction: ContentDetailTopBarAction? = null,
    /** A third trailing action, before the other two (a post's Ask Pantopus). */
    topBarTertiaryAction: ContentDetailTopBarAction? = null,
    cta: @Composable () -> Unit = {},
    header: @Composable () -> Unit,
    body: @Composable () -> Unit,
) {
    Box(
        modifier =
            Modifier
                .fillMaxSize()
                .background(PantopusColors.appBg)
                .testTag(CONTENT_DETAIL_TAG),
    ) {
        ScrollAwayHeaderLayout(
            header = {
                ContentDetailTopBar(
                    title = title,
                    onBack = onBack,
                    action = topBarAction,
                    secondaryAction = topBarSecondaryAction,
                    tertiaryAction = topBarTertiaryAction,
                )
            },
            modifier = Modifier.fillMaxSize(),
            headerBackground = PantopusColors.appSurface,
        ) { top ->
            val scroll = rememberScrollState()
            ScrollAwayHeaderPage(scroll)
            Column(
                modifier =
                    Modifier
                        .fillMaxSize()
                        .verticalScroll(scroll)
                        .padding(top = top + Spacing.s4, bottom = Spacing.s4),
                verticalArrangement = Arrangement.spacedBy(Spacing.s4),
            ) {
                header()
                body()
                Spacer(Modifier.height(Spacing.s10))
            }
        }
        Box(
            modifier = Modifier.align(Alignment.BottomEnd).padding(Spacing.s4),
        ) {
            cta()
        }
    }
}

@Composable
private fun TopBarMenu(
    choices: List<Pair<String, () -> Unit>>,
    open: Boolean,
    onClose: () -> Unit,
) {
    DropdownMenu(expanded = open, onDismissRequest = onClose, modifier = Modifier.background(PantopusColors.appSurface)) {
        choices.forEach { (label, onChoose) ->
            DropdownMenuItem(
                text = { Text(label, color = PantopusColors.appText) },
                onClick = {
                    onClose()
                    onChoose()
                },
            )
        }
    }
}

/** 44dp top bar. */
@Suppress("CyclomaticComplexMethod")
@Composable
fun ContentDetailTopBar(
    title: String?,
    onBack: (() -> Void)? = null,
    action: ContentDetailTopBarAction? = null,
    secondaryAction: ContentDetailTopBarAction? = null,
    tertiaryAction: ContentDetailTopBarAction? = null,
) {
    // Inside a Business Mode tab: only the screen's own actions, on the right; the tab has the title and the menu.
    if (LocalHostedInTab.current) {
        val actions = listOfNotNull(tertiaryAction, secondaryAction, action)
        if (actions.isEmpty()) return
        Row(
            modifier = Modifier.fillMaxWidth().background(PantopusColors.appSurface).height(44.dp).padding(horizontal = Spacing.s2),
            horizontalArrangement = Arrangement.End,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            actions.forEach { hosted ->
                var menuOpen by remember { mutableStateOf(false) }
                Box(
                    modifier =
                        Modifier
                            .size(44.dp)
                            .clickable { if (hosted.menu.isEmpty()) hosted.onClick() else menuOpen = true }
                            .semantics { contentDescription = hosted.contentDescription }
                            .then(hosted.testTag?.let { Modifier.testTag(it) } ?: Modifier),
                    contentAlignment = Alignment.Center,
                ) {
                    PantopusIconImage(
                        icon = hosted.icon,
                        contentDescription = null,
                        size = 22.dp,
                        tint = hosted.tint ?: PantopusColors.appText,
                    )
                    TopBarMenu(hosted.menu, menuOpen) { menuOpen = false }
                }
            }
        }
        return
    }
    // Android stretches a lone 44 dp button to the 48 dp a finger needs, but not two that touch: those are that wide.
    // Three at that width would leave a narrow phone no room for the title, so they stay as they were.
    val side = if (secondaryAction != null && tertiaryAction == null) Spacing.s12 else 44.dp
    Column {
        Row(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .background(PantopusColors.appSurface)
                    .height(44.dp)
                    .padding(horizontal = Spacing.s2),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (onBack != null) {
                Box(
                    modifier =
                        Modifier
                            .size(width = side, height = 44.dp)
                            .clickable(onClick = onBack)
                            .semantics { contentDescription = "Back" },
                    contentAlignment = Alignment.Center,
                ) {
                    PantopusIconImage(
                        icon = PantopusIcon.ChevronLeft,
                        contentDescription = null,
                        size = 22.dp,
                        tint = PantopusColors.appText,
                    )
                }
            } else {
                Spacer(Modifier.width(side))
            }
            // Balance the trailing actions so the title stays centered.
            if (secondaryAction != null) {
                Spacer(Modifier.width(side))
            }
            if (tertiaryAction != null) {
                Spacer(Modifier.width(side))
            }
            // Measure all action slots first. Only the visible title can shrink, never a button or its touch target.
            Box(Modifier.weight(1f), contentAlignment = Alignment.Center) {
                if (title != null) {
                    Text(
                        text = title,
                        style = PantopusTextStyle.h3,
                        color = PantopusColors.appText,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.semantics { heading() },
                    )
                }
            }
            if (tertiaryAction != null) {
                Box(
                    modifier =
                        Modifier
                            .size(width = side, height = 44.dp)
                            .clickable(onClick = tertiaryAction.onClick)
                            .sizeIn(minWidth = 44.dp, minHeight = 44.dp)
                            .semantics { contentDescription = tertiaryAction.contentDescription }
                            .then(tertiaryAction.testTag?.let { Modifier.testTag(it) } ?: Modifier),
                    contentAlignment = Alignment.Center,
                ) {
                    PantopusIconImage(
                        icon = tertiaryAction.icon,
                        contentDescription = null,
                        size = 22.dp,
                        tint = tertiaryAction.tint ?: PantopusColors.appText,
                    )
                }
            }
            if (secondaryAction != null) {
                var menuOpen by remember { mutableStateOf(false) }
                Box(
                    modifier =
                        Modifier
                            .size(width = side, height = 44.dp)
                            .clickable { if (secondaryAction.menu.isEmpty()) secondaryAction.onClick() else menuOpen = true }
                            .sizeIn(minWidth = 44.dp, minHeight = 44.dp)
                            .semantics { contentDescription = secondaryAction.contentDescription }
                            .then(secondaryAction.testTag?.let { Modifier.testTag(it) } ?: Modifier),
                    contentAlignment = Alignment.Center,
                ) {
                    PantopusIconImage(
                        icon = secondaryAction.icon,
                        contentDescription = null,
                        size = 22.dp,
                        tint = PantopusColors.appText,
                    )
                    TopBarMenu(secondaryAction.menu, menuOpen) { menuOpen = false }
                }
            }
            if (action != null) {
                Box(
                    modifier =
                        Modifier
                            .size(width = side, height = 44.dp)
                            .clickable(onClick = action.onClick)
                            .sizeIn(minWidth = 44.dp, minHeight = 44.dp)
                            .semantics { contentDescription = action.contentDescription }
                            .then(action.testTag?.let { Modifier.testTag(it) } ?: Modifier),
                    contentAlignment = Alignment.Center,
                ) {
                    PantopusIconImage(
                        icon = action.icon,
                        contentDescription = null,
                        size = 22.dp,
                        tint = PantopusColors.appText,
                    )
                }
            } else {
                Spacer(Modifier.width(side))
            }
        }
        HorizontalDivider(color = PantopusColors.appBorderSubtle, thickness = 1.dp)
    }
}

// Kotlin alias so the Swift-style `Void` closure type above reads cleanly.
private typealias Void = Unit
