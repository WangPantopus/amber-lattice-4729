@file:Suppress("MagicNumber", "PackageNaming", "LongMethod", "TooManyFunctions")

package app.pantopus.android.ui.screens.businesses.owner_dashboard.components

import android.content.Context
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.screens.businesses.owner_dashboard.OwnerProfileStrength
import app.pantopus.android.ui.screens.businesses.owner_dashboard.OwnerStrengthStep
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii

/**
 * A10.7 — the owner's profile-strength card: a percentage + caption over a
 * completion bar and a "finish these" checklist (done steps strike through;
 * the pending step surfaces an inline "Add" that opens Edit Business Page).
 *
 * This is the strength-meter idiom (a progress bar over a per-item list)
 * applied to page completeness; the shared `StrengthMeter` primitive is
 * password-specific, so the owner page-strength reads as its own card.
 *
 * It folds to one line ("Profile strength · 6 of 8"): by itself once every
 * step is done, else by a tap, remembered for the business on this device.
 * Mirrors iOS `ProfileStrengthCard.swift`.
 */
@Composable
fun ProfileStrengthCard(
    strength: OwnerProfileStrength,
    businessId: String,
    onAddStep: (OwnerStrengthStep) -> Unit,
    modifier: Modifier = Modifier,
) {
    val context = LocalContext.current
    var choice by remember(businessId) { mutableStateOf(StrengthFold.read(context, businessId)) }
    val done = strength.steps.count { it.done }
    val complete = strength.steps.isNotEmpty() && done == strength.steps.size
    // Nothing to fold away while the steps aren't known.
    val folded =
        strength.steps.isNotEmpty() &&
            when (choice) {
                StrengthFold.Folded -> true
                StrengthFold.OpenedComplete -> false
                StrengthFold.Opened, null -> complete
            }
    val toggle = {
        val next =
            when {
                !folded -> StrengthFold.Folded
                complete -> StrengthFold.OpenedComplete
                else -> StrengthFold.Opened
            }
        choice = next
        next.keep(context, businessId)
    }
    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurface)
                .animateContentSize(tween(FOLD_MS))
                .testTag("businessOwner.profileStrength"),
    ) {
        val fold =
            if (strength.steps.isEmpty()) {
                Modifier.fillMaxWidth()
            } else {
                Modifier
                    .fillMaxWidth()
                    .clickable(role = Role.Button, onClick = toggle)
                    .semantics { stateDescription = if (folded) "Collapsed" else "Expanded" }
                    .testTag("businessOwner.profileStrength.fold")
            }
        if (folded) {
            FoldedLine(text = "Profile strength · $done of ${strength.steps.size}", complete = complete, modifier = fold)
        } else {
            StrengthHeader(strength, modifier = fold)
            StrengthSteps(strength, onAddStep)
        }
    }
}

private const val FOLD_MS = 180

/** What the person last chose for a business's setup list, on this device; none yet follows the list itself. */
private enum class StrengthFold {
    Folded,
    Opened,

    /** Opened after every step was done: finishing the last step folds a list left open, this keeps it open. */
    OpenedComplete,
    ;

    fun keep(
        context: Context,
        businessId: String,
    ) = prefs(context).edit().putString(businessId, name).apply()

    companion object {
        fun read(
            context: Context,
            businessId: String,
        ): StrengthFold? = prefs(context).getString(businessId, null)?.let { kept -> entries.firstOrNull { it.name == kept } }

        private fun prefs(context: Context) = context.getSharedPreferences("business_setup_fold", Context.MODE_PRIVATE)
    }
}

/** The card on one line. */
@Composable
private fun FoldedLine(
    text: String,
    complete: Boolean,
    modifier: Modifier,
) {
    Row(
        modifier = modifier.heightIn(min = 48.dp).padding(horizontal = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(
            modifier = Modifier.weight(1f),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text(
                text = text,
                color = PantopusColors.appText,
                fontSize = 13.5.sp,
                fontWeight = FontWeight.Bold,
                modifier = Modifier.weight(1f, fill = false),
            )
            if (complete) {
                PantopusIconImage(
                    icon = PantopusIcon.CheckCircle,
                    contentDescription = null,
                    size = 16.dp,
                    strokeWidth = 2.4f,
                    tint = PantopusColors.success,
                )
            }
        }
        FoldChevron(PantopusIcon.ChevronDown)
    }
}

@Composable
private fun FoldChevron(icon: PantopusIcon) {
    PantopusIconImage(icon = icon, contentDescription = null, size = 16.dp, strokeWidth = 2.2f, tint = PantopusColors.appTextMuted)
}

/** "Profile strength", what is left and the percentage; a tap folds the card. */
@Composable
private fun StrengthHeader(
    strength: OwnerProfileStrength,
    modifier: Modifier,
) {
    Row(
        modifier = modifier.padding(horizontal = 14.dp).padding(top = 13.dp, bottom = 9.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Text(
                text = "Profile strength",
                color = PantopusColors.appText,
                fontSize = 13.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = (-0.1).sp,
            )
            Text(
                text = strength.caption,
                color = PantopusColors.appTextSecondary,
                fontSize = 11.sp,
            )
        }
        Text(
            text = "${strength.percent}%",
            color = PantopusColors.success,
            fontSize = 18.sp,
            fontWeight = FontWeight.ExtraBold,
            letterSpacing = (-0.4).sp,
            modifier = Modifier.semantics { contentDescription = "${strength.percent} percent complete" },
        )
        if (strength.steps.isNotEmpty()) FoldChevron(PantopusIcon.ChevronUp)
    }
}

/** The completion bar over the steps. */
@Composable
private fun StrengthSteps(
    strength: OwnerProfileStrength,
    onAddStep: (OwnerStrengthStep) -> Unit,
) {
    Column(modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp).padding(bottom = 14.dp)) {
        Box(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .height(7.dp)
                    .clip(RoundedCornerShape(Radii.xs))
                    .background(PantopusColors.appSurfaceSunken),
        ) {
            Box(
                modifier =
                    Modifier
                        .fillMaxWidth(strength.percent.coerceIn(0, 100) / 100f)
                        .fillMaxHeight()
                        .clip(RoundedCornerShape(Radii.xs))
                        .background(PantopusColors.success),
            )
        }
        Column(
            modifier = Modifier.fillMaxWidth().padding(top = 11.dp),
            verticalArrangement = Arrangement.spacedBy(7.dp),
        ) {
            strength.steps.forEach { step ->
                StepRow(step = step, onAdd = { onAddStep(step) })
            }
        }
    }
}

@Composable
private fun StepRow(
    step: OwnerStrengthStep,
    onAdd: () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .semantics { contentDescription = "${step.label}, ${if (step.done) "done" else "to do"}" },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(9.dp),
    ) {
        Checkmark(done = step.done)
        Text(
            text = step.label,
            color = if (step.done) PantopusColors.appTextSecondary else PantopusColors.appText,
            fontSize = 12.5.sp,
            fontWeight = if (step.done) FontWeight.Medium else FontWeight.SemiBold,
            textDecoration = if (step.done) TextDecoration.LineThrough else null,
            modifier = Modifier.weight(1f),
        )
        if (step.ctaLabel != null && !step.done) {
            Box(
                modifier =
                    Modifier
                        .clip(RoundedCornerShape(Radii.md))
                        .background(PantopusColors.businessBg)
                        .clickable(onClick = onAdd)
                        .padding(horizontal = 11.dp, vertical = 4.dp),
            ) {
                Text(
                    text = step.ctaLabel,
                    color = PantopusColors.business,
                    fontSize = 11.5.sp,
                    fontWeight = FontWeight.SemiBold,
                )
            }
        }
    }
}

@Composable
private fun Checkmark(done: Boolean) {
    if (done) {
        Box(
            modifier = Modifier.size(18.dp).clip(RoundedCornerShape(Radii.pill)).background(PantopusColors.successBg),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(
                icon = PantopusIcon.Check,
                contentDescription = null,
                size = 11.dp,
                strokeWidth = 3f,
                tint = PantopusColors.success,
            )
        }
    } else {
        val border = PantopusColors.appBorder
        Box(
            modifier =
                Modifier.size(18.dp).drawBehind {
                    drawCircle(
                        color = border,
                        radius = size.minDimension / 2 - 0.75.dp.toPx(),
                        style =
                            Stroke(
                                width = 1.5.dp.toPx(),
                                pathEffect = PathEffect.dashPathEffect(floatArrayOf(3.dp.toPx(), 2.dp.toPx()), 0f),
                            ),
                    )
                },
        )
    }
}
