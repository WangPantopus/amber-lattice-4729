package app.pantopus.android.ui.screens.homes.finishedjob

import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.dispatch.DispatchDto
import app.pantopus.android.data.api.models.homes.FinishedJobHomeDto
import app.pantopus.android.data.api.models.homes.FinishedJobSaveDto
import app.pantopus.android.data.homes.FinishedJob
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayChoice
import app.pantopus.android.ui.screens.crewday.CrewDayHeading
import app.pantopus.android.ui.screens.crewday.CrewDayIconLine
import app.pantopus.android.ui.screens.crewday.CrewDayLinkRow
import app.pantopus.android.ui.screens.crewday.CrewDayProblem
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDayRowText
import app.pantopus.android.ui.screens.crewday.CrewDayRows
import app.pantopus.android.ui.screens.crewday.CrewDaySheet
import app.pantopus.android.ui.screens.crewday.crewDollars
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusTextStyle
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/**
 * "Save to my home" on a finished task or request, for the person who asked for it: the receipt stays private, and the job
 * goes into a home's record only when they read what is saved and who can read it, and press Save. Drawn as on a Crew Day's
 * visit. With no home to save to, nothing stands here; [modifier] is the card's own, so its margins come and go with it.
 */
@Composable
internal fun FinishedJobHomeSave(
    job: FinishedJob,
    /** The person's own profile, for a missing date of birth. */
    onEditProfile: () -> Unit,
    modifier: Modifier = Modifier,
    /** The page already knows that it is in the record. */
    isSaved: Boolean = false,
    onSaved: () -> Unit = {},
    viewModel: FinishedJobHomeSaveViewModel = hiltViewModel(key = "homeSave.${job.id}"),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    var open by rememberSaveable(job.id) { mutableStateOf(false) }
    LaunchedEffect(job) { viewModel.start(job) }
    LaunchedEffect(ui.savedIn) {
        if (ui.savedIn != null && open) {
            open = false
            onSaved()
        }
    }
    when {
        isSaved || ui.savedIn != null ->
            CrewDayCard(modifier.testTag("homeSave.saved")) {
                CrewDayIconLine(
                    PantopusIcon.CheckCircle,
                    "Saved in the record of ${ui.savedIn ?: "your home"}",
                    tint = PantopusColors.success,
                )
            }
        ui.homes.isNotEmpty() ->
            CrewDayCard(modifier.testTag("homeSave")) {
                CrewDayLinkRow(
                    PantopusIcon.Home,
                    "Save to my home",
                    { open = true },
                    Modifier.testTag("homeSave.open"),
                    detail = "See what would be saved and who can read it first.",
                )
            }
    }
    if (open && ui.homes.isNotEmpty() && ui.savedIn == null) {
        FinishedJobHomeSaveSheet(
            viewModel,
            ui,
            noun = if (job is FinishedJob.Task) "task" else "job",
            onEditProfile = {
                open = false
                onEditProfile()
            },
            onClose = { if (!ui.saving) open = false },
        )
    }
}

@Composable
private fun FinishedJobHomeSaveSheet(
    viewModel: FinishedJobHomeSaveViewModel,
    ui: FinishedJobHomeSaveUi,
    noun: String,
    onEditProfile: () -> Unit,
    onClose: () -> Unit,
) {
    LaunchedEffect(Unit) { viewModel.open() }
    CrewDaySheet(
        "Save to my home",
        onClose,
        "homeSave.sheet",
        foot = { SaveSteps(viewModel, ui, onEditProfile, onClose) },
    ) {
        if (ui.homes.size > 1) {
            CrewDayHeading("Which home was it for?")
            ui.homes.forEach { home ->
                CrewDayChoice(
                    checked = ui.home?.id == home.id,
                    onPick = { viewModel.choose(home) },
                    title = home.name,
                    modifier = Modifier.testTag("homeSave.home.${home.id}"),
                    detail = home.address?.takeIf { it != home.name },
                    enabled = !ui.saving,
                )
            }
        }
        val preview = ui.preview
        when {
            preview != null -> WhatIsSaved(preview, ui, noun, viewModel::togglePrice)
            ui.reading -> CrewDayQuiet("Loading…")
        }
    }
}

/** Every field that is saved, the price only once it is ticked, and who reads it. */
@Composable
private fun WhatIsSaved(
    preview: FinishedJobSaveDto,
    ui: FinishedJobHomeSaveUi,
    noun: String,
    onPrice: () -> Unit,
) {
    val price = preview.priceCents?.takeIf { it > 0 }
    CrewDayRows(
        listOf(
            "Home" to ui.home?.let { it.address ?: it.name },
            "Work" to preview.service,
            "Date" to dayText(preview.doneAt ?: preview.confirmedAt),
            "Done by" to preview.doneBy,
        ).mapNotNull { (label, value) -> value?.let { CrewDayRowText(label, it) } },
        lined = true,
    )
    price?.let {
        CrewDayChoice(
            checked = ui.showPrice,
            onPick = onPrice,
            title = "Also save the price, ${crewDollars(it)}",
            modifier = Modifier.testTag("homeSave.price"),
            detail = "Left out unless you tick this.",
            multiple = true,
            enabled = !ui.saving,
        )
    }
    Text(
        readers(preview.otherReaders ?: 0),
        Modifier.testTag("homeSave.readers"),
        style = PantopusTextStyle.body,
        color = PantopusColors.appTextStrong,
    )
    CrewDayQuiet("Nothing else is saved. Photos, notes and messages stay with the $noun.")
}

@Composable
private fun ColumnScope.SaveSteps(
    viewModel: FinishedJobHomeSaveViewModel,
    ui: FinishedJobHomeSaveUi,
    onEditProfile: () -> Unit,
    onClose: () -> Unit,
) {
    CrewDayProblem(ui.problem)
    when {
        ui.preview != null ->
            CrewDayButton("Save to my home", viewModel::save, Modifier.testTag("homeSave.save"), busy = ui.saving)
        ui.needsAge -> CrewDayButton("Add my date of birth", onEditProfile, Modifier.testTag("homeSave.addAge"))
        ui.problem != null && !ui.reading ->
            CrewDayButton("Try again", viewModel::again, Modifier.testTag("homeSave.again"))
    }
    CrewDayButton("Not now", onClose, style = CrewDayButtonStyle.Secondary, enabled = !ui.saving)
}

private fun readers(others: Int): String {
    val now =
        when (others) {
            0 -> "Only you can read it now."
            1 -> "You and 1 other person can read it now."
            else -> "You and $others other people can read it now."
        }
    return "$now People who can see this home’s record later can read it too."
}

/** "December 30, 2026", on the phone's clock. */
private fun dayText(iso: String?): String? =
    iso
        ?.let { runCatching { OffsetDateTime.parse(it).atZoneSameInstant(ZoneId.systemDefault()) }.getOrNull() }
        ?.let { DateTimeFormatter.ofPattern("MMMM d, yyyy", Locale.US).format(it) }

/** The requester's finished job and the home it was done at: while it can go into its record, and once it is there. */
internal fun DispatchDto.finishedJob(address: String?): FinishedJob.Request? {
    val home = homeId?.takeIf { homeLogId != null || actions?.reviewHomeSave == true } ?: return null
    return FinishedJob.Request(id, FinishedJobHomeDto(home, this.address?.line1 ?: address ?: "your home", address))
}
