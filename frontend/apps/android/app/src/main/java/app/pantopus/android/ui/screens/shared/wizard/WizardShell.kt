@file:Suppress("LongMethod", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.shared.wizard

import android.os.Looper
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.text
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.SegmentedProgressBar
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusElevation
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import app.pantopus.android.ui.theme.pantopusShadow

/** Test-tag constants for the wizard chrome. */
object WizardShellTags {
    const val SHELL = "wizardShell"
    const val LEADING = "wizardLeadingButton"
    const val PRIMARY_CTA = "wizardPrimaryCTA"
    const val STEP_READOUT = "wizardStepReadout"
}

private const val DISABLED_CTA_ALPHA = 0.5f

/** From this font scale the top bar's title gets its own row, as ListOfRows switches its top-bar label at the same scale. */
private const val LARGE_FONT_SCALE = 1.3f

/**
 * Generic wizard chrome — top bar (X/back + title + N/M readout),
 * segmented progress bar, scrolling content, and a sticky bottom CTA row
 * with a primary button + optional ghost. Owns the discard-confirm dialog.
 *
 * Concrete wizards supply a [WizardModel] and a content composable; the
 * shell handles everything else.
 *
 * Pass [identity] to repaint the progress rail and the primary CTA in
 * a non-default pillar ([WizardIdentity.Home], [WizardIdentity.Business],
 * [WizardIdentity.Warm]). Default is [WizardIdentity.Personal] so legacy
 * call sites render identically.
 *
 * Without an explicit [chrome], the shell follows [WizardModel.chrome] as
 * the model's state changes (see [rememberLiveChrome]).
 */
@Composable
fun WizardShell(
    model: WizardModel,
    modifier: Modifier = Modifier,
    identity: WizardIdentity = WizardIdentity.Personal,
    handleSystemBack: Boolean = false,
    chrome: WizardChrome? = null,
    scrollResetKey: Any? = null,
    content: @Composable () -> Unit,
) {
    val liveChrome = rememberLiveChrome(model)
    val shown = chrome ?: liveChrome
    var showDiscard by remember { mutableStateOf(false) }
    val focusManager = LocalFocusManager.current
    val scrollState = rememberScrollState()
    LaunchedEffect(scrollResetKey) { scrollState.scrollTo(0) }

    BackHandler(enabled = handleSystemBack && !showDiscard) {
        focusManager.clearFocus()
        if (shown.leading == WizardLeadingControl.Close && shown.dirty) {
            showDiscard = true
        } else {
            model.onLeading()
        }
    }

    Scaffold(
        modifier = modifier.fillMaxSize().testTag(WizardShellTags.SHELL),
        containerColor = PantopusColors.appBg,
        topBar = {
            Column(modifier = Modifier.fillMaxWidth().background(PantopusColors.appSurface)) {
                WizardTopBar(
                    title = shown.title,
                    leading = shown.leading,
                    progressLabel = shown.progressLabel,
                    onLeading = {
                        focusManager.clearFocus()
                        if (shown.leading == WizardLeadingControl.Close && shown.dirty) {
                            showDiscard = true
                        } else {
                            model.onLeading()
                        }
                    },
                )
                if (shown.showsProgressBar) {
                    val total =
                        when (val label = shown.progressLabel) {
                            is WizardProgressLabel.StepOf -> label.total
                            WizardProgressLabel.Hidden -> 1
                        }
                    val filled =
                        shown.progressFraction
                            ?.coerceIn(0f, 1f)
                            ?.let { (it * total).toInt() }
                            ?: 0
                    SegmentedProgressBar(
                        currentStep = filled,
                        totalSteps = total.coerceAtLeast(1),
                        modifier =
                            Modifier
                                .padding(horizontal = Spacing.s4, vertical = Spacing.s2),
                        fillColor = identity.accent,
                    )
                }
            }
        },
        bottomBar = {
            WizardStickyCta(
                chrome = shown,
                tint = identity.accent,
                shadow = identity.ctaShadow,
                onPrimary = {
                    focusManager.clearFocus()
                    model.onPrimary()
                },
                onSecondary = {
                    focusManager.clearFocus()
                    model.onSecondary()
                },
            )
        },
    ) { padding: PaddingValues ->
        Box(
            modifier =
                Modifier
                    .fillMaxSize()
                    .padding(padding)
                    .background(PantopusColors.appBg),
        ) {
            Column(
                modifier =
                    Modifier
                        .fillMaxSize()
                        .verticalScroll(scrollState)
                        .clickable(
                            interactionSource = remember { MutableInteractionSource() },
                            indication = null,
                            onClick = { focusManager.clearFocus() },
                        )
                        .padding(horizontal = Spacing.s4, vertical = Spacing.s4),
                verticalArrangement = Arrangement.spacedBy(Spacing.s5),
            ) {
                content()
            }
        }
    }

    WizardCloseConfirm(
        visible = showDiscard,
        onDiscard = {
            showDiscard = false
            model.onDiscard()
        },
        onKeepGoing = { showDiscard = false },
        // P6c — wizards with a draft store offer "Save draft" too.
        saveDraftLabel = shown.saveDraftLabel,
        onSaveDraft = {
            showDiscard = false
            model.onSaveDraft()
        },
    )
}

/**
 * [WizardModel.chrome] is a plain getter over the model's own state, so
 * reading it doesn't subscribe composition, and with strong skipping the
 * shell is skipped while only the wizard's content recomposes. The footer,
 * step readout and close confirmation then kept the first frame's chrome.
 * Mirror the getter into snapshot state instead: re-read it after each
 * applied snapshot change on the main thread (collected view-model state
 * reaches the content that way) and keep it only when it changed.
 */
@Composable
private fun rememberLiveChrome(model: WizardModel): WizardChrome {
    val live = remember(model) { mutableStateOf(model.chrome) }
    DisposableEffect(model) {
        val refresh = {
            val next = model.chrome
            if (next != live.value) live.value = next
        }
        refresh()
        val observer =
            Snapshot.registerApplyObserver { changed, _ ->
                // Our own write below lands here too; skip it so a refresh never feeds itself.
                if (Looper.myLooper() == Looper.getMainLooper() && changed.any { it !== live }) refresh()
            }
        onDispose { observer.dispose() }
    }
    return live.value
}

@Composable
private fun WizardTopBar(
    title: String,
    leading: WizardLeadingControl,
    progressLabel: WizardProgressLabel,
    onLeading: () -> Unit,
) {
    val interaction = remember { MutableInteractionSource() }
    // At large font scales the centred title ran into the step count ("Start a support train1 of 5"), so it moves to
    // its own row under the bar there. Below that scale the bar is unchanged.
    val titleOwnRow = LocalDensity.current.fontScale >= LARGE_FONT_SCALE
    Box(
        modifier =
            Modifier
                .fillMaxWidth()
                .heightIn(min = 44.dp)
                .background(PantopusColors.appSurface)
                .padding(horizontal = Spacing.s2),
    ) {
        if (!titleOwnRow) {
            Text(
                text = title,
                style = PantopusTextStyle.body,
                color = PantopusColors.appText,
                modifier =
                    Modifier
                        .align(Alignment.Center)
                        .semantics { heading() },
            )
        }
        Box(
            modifier =
                Modifier
                    .align(Alignment.CenterStart)
                    .size(44.dp)
                    .testTag(WizardShellTags.LEADING)
                    .semantics {
                        contentDescription = if (leading == WizardLeadingControl.Close) "Close" else "Back"
                        role = Role.Button
                    }.clickable(
                        interactionSource = interaction,
                        indication = null,
                        onClick = onLeading,
                    ),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(
                icon = if (leading == WizardLeadingControl.Close) PantopusIcon.X else PantopusIcon.ChevronLeft,
                contentDescription = null,
                size = 22.dp,
            )
        }
        if (progressLabel is WizardProgressLabel.StepOf) {
            Text(
                text = "${progressLabel.current} of ${progressLabel.total}",
                style = PantopusTextStyle.caption,
                color = PantopusColors.appTextSecondary,
                modifier =
                    Modifier
                        .align(Alignment.CenterEnd)
                        .padding(end = Spacing.s3)
                        .testTag(WizardShellTags.STEP_READOUT),
            )
        }
    }
    if (titleOwnRow) {
        Text(
            text = title,
            style = PantopusTextStyle.body,
            color = PantopusColors.appText,
            textAlign = TextAlign.Center,
            modifier =
                Modifier
                    .fillMaxWidth()
                    .background(PantopusColors.appSurface)
                    .padding(horizontal = Spacing.s4, vertical = Spacing.s1)
                    .semantics { heading() },
        )
    }
    HorizontalDivider(thickness = 1.dp, color = PantopusColors.appBorderSubtle)
}

@Composable
private fun WizardStickyCta(
    chrome: WizardChrome,
    tint: Color,
    shadow: PantopusElevation,
    onPrimary: () -> Unit,
    onSecondary: () -> Unit,
) {
    Column(modifier = Modifier.fillMaxWidth()) {
        HorizontalDivider(thickness = 1.dp, color = PantopusColors.appBorderSubtle)
        chrome.footerHint?.let { hint ->
            Row(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .background(PantopusColors.appSurface)
                        .padding(horizontal = Spacing.s4, vertical = Spacing.s2)
                        .testTag("wizardFooterHint"),
                horizontalArrangement = Arrangement.spacedBy(Spacing.s1, Alignment.CenterHorizontally),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                PantopusIconImage(
                    icon = PantopusIcon.Hourglass,
                    contentDescription = null,
                    size = Radii.lg,
                    tint = PantopusColors.appTextSecondary,
                )
                Text(text = hint, style = PantopusTextStyle.caption, color = PantopusColors.appTextSecondary)
            }
        }
        Row(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .background(PantopusColors.appSurface)
                    .padding(Spacing.s4),
            horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            chrome.secondaryCta?.let { secondary ->
                GhostButton(
                    title = secondary.label,
                    onClick = onSecondary,
                    modifier = Modifier.weight(1f).testTag(secondary.testTag),
                )
            }
            if (chrome.showsPrimaryCta) {
                WizardPrimaryCta(
                    title = if (chrome.isSubmitting) "Working…" else chrome.primaryCtaLabel,
                    onClick = onPrimary,
                    isLoading = chrome.isSubmitting,
                    isEnabled = chrome.primaryCtaEnabled,
                    tint = tint,
                    shadow = shadow,
                    modifier = Modifier.weight(1f).testTag(chrome.primaryCtaTestTag ?: WizardShellTags.PRIMARY_CTA),
                )
            }
        }
    }
}

/**
 * Primary CTA used by the wizard sticky row. Mirrors the geometry and
 * loading / disabled behaviour of [app.pantopus.android.ui.components.PrimaryButton]
 * but takes an explicit [tint] + [shadow] so the wizard can paint the
 * button in the current identity pillar (sky / home / business / warm-amber).
 */
@Composable
private fun WizardPrimaryCta(
    title: String,
    onClick: () -> Unit,
    tint: Color,
    shadow: PantopusElevation,
    modifier: Modifier = Modifier,
    isLoading: Boolean = false,
    isEnabled: Boolean = true,
) {
    val clickable = isEnabled && !isLoading
    val shape = RoundedCornerShape(Radii.lg)
    Box(
        modifier =
            modifier
                .fillMaxWidth()
                .heightIn(min = 44.dp)
                .alpha(if (isEnabled) 1f else DISABLED_CTA_ALPHA)
                .pantopusShadow(shadow, shape = shape)
                .clip(shape)
                .background(tint)
                .clickable(enabled = clickable, onClick = onClick)
                .padding(horizontal = Spacing.s4)
                // One announcement: the visible title below would otherwise be read again ("Continue. Continue."). The
                // node keeps the title as its text while it shows, as the merged child gave it before.
                .clearAndSetSemantics {
                    contentDescription = title
                    if (!isLoading) text = AnnotatedString(title)
                    role = Role.Button
                },
        contentAlignment = Alignment.Center,
    ) {
        if (isLoading) {
            CircularProgressIndicator(
                color = PantopusColors.appTextInverse,
                strokeWidth = 2.dp,
                modifier = Modifier.size(20.dp),
            )
        } else {
            Text(text = title, style = PantopusTextStyle.body, color = PantopusColors.appTextInverse)
        }
    }
}
