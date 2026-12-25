package app.pantopus.android.ui.screens.compose.pulse

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.hilt.navigation.compose.hiltViewModel
import app.pantopus.android.ui.screens.feed.pulse.PulseIntent
import app.pantopus.android.ui.screens.feed.reinvented.PulseMakeCountsViewModel
import app.pantopus.android.ui.screens.feed.reinvented.PulseMakeStep
import app.pantopus.android.ui.screens.pennames.PenNameChoiceViewModel
import java.io.File

private sealed interface PulseComposeFlowStep {
    data object TargetPicker : PulseComposeFlowStep

    data class PurposePicker(val target: PulsePostingTarget) : PulseComposeFlowStep

    data class Draft(val target: PulsePostingTarget, val purpose: PulseComposePurpose?) : PulseComposeFlowStep

    /** The new Pulse's Post: the words first, with who sees it, its kind and the place beside them ([PulseShortPost]). */
    data object Words : PulseComposeFlowStep
}

/**
 * Three-step Pulse post composer: target → purpose → draft.
 * Edit mode skips straight to the draft step; the new Pulse's + opens on the words ([opensOnWords]).
 */
@Composable
@Suppress("LongParameterList") // One input per way into the composer (edit, prefills, a shared picture, a quote).
fun PulseComposeFlowScreen(
    onBack: () -> Unit,
    onPosted: (String?) -> Unit = {},
    prefillFeedIntent: PulseIntent? = null,
    editingPostId: String? = null,
    /** A Pantopus AI post draft's exact type picks the purpose; its other fields seed the draft step. */
    prefillDraft: PulseComposeDraftFields? = null,
    /** "Before you ask": opens an earlier post over the composer. */
    onOpenPost: (String) -> Unit = {},
    /** Today's sky, shared from under the sun card: the picture, or the clip as a video, in the draft. */
    prefillAttachment: File? = null,
    /**
     * "Repost with your words" (contract §8): the post being quoted. The composer opens straight on the draft, to
     * Connections (what Repost reaches), as a plain Connections post; the composer's view-model reads the same id.
     */
    quotedPostId: String? = null,
    /** The new Pulse is on for the person: the kinds go by their names there (`PulsePostKind`). */
    newNames: Boolean = false,
    /** Opened from the new Pulse's +: the composer starts on the words, as an Update. */
    opensOnWords: Boolean = false,
) {
    // Saved, so the draft step is still there when an opened post comes back to it.
    var step by rememberSaveable(stateSaver = FlowStepSaver) {
        mutableStateOf(firstStep(isDraft = editingPostId != null || quotedPostId != null, opensOnWords = opensOnWords))
    }
    // A quote's "Change" opens the target step over its draft: Cancel there goes back to that draft, not out.
    var changedFrom by rememberSaveable(stateSaver = FlowStepSaver) {
        mutableStateOf<PulseComposeFlowStep>(PulseComposeFlowStep.TargetPicker)
    }

    // Made-up names: "Post as" reads the person's made-up name while the place and the kind are picked, so the draft
    // opens in its final shape (the draft step shares this view-model).
    val penNameChoice: PenNameChoiceViewModel = hiltViewModel(key = "composePenName")
    LaunchedEffect(penNameChoice) { penNameChoice.load() }

    val counts: PulseMakeCountsViewModel = hiltViewModel()
    SideEffect {
        counts.at(
            when (step) {
                PulseComposeFlowStep.TargetPicker -> PulseMakeStep.Where
                is PulseComposeFlowStep.PurposePicker -> PulseMakeStep.WhatFor
                is PulseComposeFlowStep.Draft, PulseComposeFlowStep.Words -> PulseMakeStep.Form
            },
        )
    }

    Box(modifier = Modifier.fillMaxSize().testTag("pulseComposeFlow")) {
        when (val current = step) {
            PulseComposeFlowStep.TargetPicker ->
                PulsePostTargetPickerScreen(
                    onSelect = { target -> handleTargetSelected(target, prefillFeedIntent, prefillDraft) { step = it } },
                    onCancel = {
                        val draft = changedFrom as? PulseComposeFlowStep.Draft
                        if (quotedPostId != null && draft != null) step = draft else onBack()
                    },
                )
            is PulseComposeFlowStep.PurposePicker ->
                PulsePostPurposePickerScreen(
                    target = current.target,
                    newNames = newNames,
                    onSelect = { purpose -> step = PulseComposeFlowStep.Draft(current.target, purpose) },
                    onBack = { step = PulseComposeFlowStep.TargetPicker },
                )
            PulseComposeFlowStep.Words -> {
                val composer: PulseComposeViewModel = hiltViewModel()
                LaunchedEffect(composer) { composer.presses.collect { counts.press(it) } }
                PulseComposeScreen(
                    onBack = onBack,
                    viewModel = composer,
                    onPosted = onPosted,
                    newNames = newNames,
                    onOpenPost = onOpenPost,
                )
            }
            is PulseComposeFlowStep.Draft -> {
                val resolvedPurpose =
                    current.purpose ?: prefillPurpose(current.target, prefillFeedIntent, prefillDraft)
                val composer: PulseComposeViewModel = hiltViewModel()
                LaunchedEffect(composer) { composer.presses.collect { counts.press(it) } }
                // Today's sky goes in the draft once; it stays when the person changes the audience.
                LaunchedEffect(composer, prefillAttachment) { prefillAttachment?.let(composer::attachShared) }
                PulseComposeScreen(
                    onBack = onBack,
                    viewModel = composer,
                    onPosted = onPosted,
                    flowTarget = current.target,
                    flowPurpose = resolvedPurpose,
                    newNames = newNames,
                    onOpenPost = onOpenPost,
                    // "Repost with your words" opens on Connections; the audience is picked on the first step.
                    onChangeTarget =
                        quotedPostId?.let {
                            {
                                changedFrom = current
                                step = PulseComposeFlowStep.TargetPicker
                            }
                        },
                )
            }
        }
    }
}

/** Where the composer opens: an edit and a quote on their draft, the new Pulse's Post on its words. */
private fun firstStep(
    isDraft: Boolean,
    opensOnWords: Boolean,
): PulseComposeFlowStep =
    when {
        isDraft -> PulseComposeFlowStep.Draft(PulsePostingTarget.Connections, null)
        opensOnWords -> PulseComposeFlowStep.Words
        else -> PulseComposeFlowStep.TargetPicker
    }

private fun handleTargetSelected(
    target: PulsePostingTarget,
    prefillFeedIntent: PulseIntent?,
    prefillDraft: PulseComposeDraftFields?,
    setStep: (PulseComposeFlowStep) -> Unit,
) {
    if (target.isNetworkTarget) {
        setStep(PulseComposeFlowStep.Draft(target, null))
        return
    }
    prefillPurpose(target, prefillFeedIntent, prefillDraft)?.let { prefill ->
        setStep(PulseComposeFlowStep.Draft(target, prefill))
        return
    }
    setStep(PulseComposeFlowStep.PurposePicker(target))
}

private fun prefillPurpose(
    target: PulsePostingTarget,
    feedIntent: PulseIntent?,
    draft: PulseComposeDraftFields? = null,
): PulseComposePurpose? {
    // A deal, a local update or a win is its own purpose, not the first one sharing its form.
    draft?.purposeFor(target)?.let { return it }
    // A filtered feed opens its own type's form too (Deals opens Deal); All and Generic have no type.
    val postType = feedIntent?.postType ?: return null
    val candidate = PulseComposePurpose.entries.firstOrNull { it.postType == postType } ?: return null
    return if (PulseComposePurpose.allowedFor(target).contains(candidate)) candidate else null
}

/** The flow's step as saveable parts: its kind, the purpose's name, then the target. */
private val FlowStepSaver: Saver<PulseComposeFlowStep, Any> =
    listSaver(
        save = { step ->
            when (step) {
                PulseComposeFlowStep.TargetPicker -> listOf("picker")
                PulseComposeFlowStep.Words -> listOf("words")
                is PulseComposeFlowStep.PurposePicker -> listOf("purpose", "") + targetParts(step.target)
                is PulseComposeFlowStep.Draft -> listOf("draft", step.purpose?.name.orEmpty()) + targetParts(step.target)
            }
        },
        restore = { parts ->
            val target = targetFrom(parts.drop(2))
            when {
                parts.firstOrNull() == "words" -> PulseComposeFlowStep.Words
                parts.firstOrNull() == "purpose" && target != null -> PulseComposeFlowStep.PurposePicker(target)
                parts.firstOrNull() == "draft" && target != null ->
                    PulseComposeFlowStep.Draft(target, PulseComposePurpose.entries.firstOrNull { it.name == parts.getOrNull(1) })
                else -> PulseComposeFlowStep.TargetPicker
            }
        },
    )

private fun targetParts(target: PulsePostingTarget): List<Any> =
    when (target) {
        is PulsePostingTarget.CurrentLocation -> listOf("current", target.lat, target.lng, target.displayLabel, "")
        is PulsePostingTarget.Home -> listOf("home", target.lat, target.lng, target.displayLabel, target.homeId)
        PulsePostingTarget.Connections -> listOf("connections", 0.0, 0.0, "", "")
    }

// Where [targetParts] puts each part.
private const val PART_KIND = 0
private const val PART_LAT = 1
private const val PART_LNG = 2
private const val PART_LABEL = 3
private const val PART_HOME_ID = 4

private fun targetFrom(parts: List<Any?>): PulsePostingTarget? {
    val kind = parts.getOrNull(PART_KIND)
    if (kind == "connections") return PulsePostingTarget.Connections
    val lat = parts.getOrNull(PART_LAT) as? Double
    val lng = parts.getOrNull(PART_LNG) as? Double
    val label = parts.getOrNull(PART_LABEL) as? String
    if (lat == null || lng == null || label == null) return null
    return when (kind) {
        "current" -> PulsePostingTarget.CurrentLocation(lat, lng, label)
        "home" -> (parts.getOrNull(PART_HOME_ID) as? String)?.let { PulsePostingTarget.Home(it, lat, lng, label) }
        else -> null
    }
}
