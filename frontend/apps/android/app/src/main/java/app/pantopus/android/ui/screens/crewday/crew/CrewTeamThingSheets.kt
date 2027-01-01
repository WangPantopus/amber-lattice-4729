package app.pantopus.android.ui.screens.crewday.crew

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import app.pantopus.android.data.api.models.crewday.CrewTeamsDto
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayChoice
import app.pantopus.android.ui.screens.crewday.CrewDayField
import app.pantopus.android.ui.screens.crewday.CrewDayHeading
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDaySheet
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Spacing
import com.google.android.gms.maps.model.CameraPosition
import com.google.android.gms.maps.model.LatLng
import com.google.maps.android.compose.GoogleMap
import com.google.maps.android.compose.MapUiSettings
import com.google.maps.android.compose.Marker
import com.google.maps.android.compose.Polyline
import com.google.maps.android.compose.rememberCameraPositionState
import com.google.maps.android.compose.rememberMarkerState

@Composable
internal fun CrewEquipmentSheet(
    draft: CrewEquipmentDraft,
    steps: CrewSheetSteps,
    onChange: (CrewEquipmentDraft) -> Unit,
    onSave: () -> Unit,
    onRemove: () -> Unit,
    onClose: () -> Unit,
) {
    CrewDaySheet(
        if (draft.isNew) "Add a vehicle or equipment" else "Edit",
        onClose,
        "crewDay.equipment.sheet",
        foot = { CrewSheetFoot(steps, draft.missing, "crewDay.equipment.save", onSave) },
    ) {
        CrewDayField("Name", draft.name, { onChange(draft.copy(name = it)) }, max = THING_NAME, testTag = "crewDay.equipment.name")
        CrewSheetHeading("What it is")
        Column(modifier = Modifier.selectableGroup(), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            CrewDayChoice(draft.vehicle, { onChange(draft.copy(vehicle = true)) }, "Vehicle")
            CrewDayChoice(!draft.vehicle, { onChange(draft.copy(vehicle = false)) }, "Equipment")
        }
        OutOfUse(draft.out) { onChange(draft.copy(out = it)) }
        if (!draft.isNew) {
            CrewSheetDelete(
                steps,
                "Delete this",
                "Delete it? It comes off every team that has it.",
                "Delete",
                "crewDay.equipment",
                onRemove,
            )
        }
    }
}

@Composable
private fun OutOfUse(
    all: List<CrewStretch>,
    onChange: (List<CrewStretch>) -> Unit,
) {
    CrewSheetHeading("Out of use")
    all.forEachIndexed { at, off ->
        fun put(next: CrewStretch) = onChange(all.toMutableList().also { it[at] = next })
        CrewDayDateField("From", off.from, { put(off.copy(from = it, to = off.to.takeIf { end -> end >= it } ?: it)) })
        if (!off.open) CrewDayDateField("Until", off.to, { put(off.copy(to = it)) })
        CrewDayChoice(off.open, { put(off.copy(open = !off.open)) }, "Until further notice", multiple = true)
        CrewDayButton("Remove these dates", { onChange(all.filterIndexed { i, _ -> i != at }) }, style = CrewDayButtonStyle.Quiet)
    }
    CrewDayButton(
        "Add time out of use",
        { onChange(all + CrewStretch()) },
        Modifier.testTag("crewDay.equipment.addOut"),
        CrewDayButtonStyle.Quiet,
        PantopusIcon.Plus,
    )
}

@Composable
internal fun CrewBarrierSheet(
    draft: CrewBarrierDraft,
    page: CrewTeamsDto,
    steps: CrewSheetSteps,
    onChange: (CrewBarrierDraft) -> Unit,
    onSave: () -> Unit,
    onRemove: () -> Unit,
    onClose: () -> Unit,
) {
    var drawing by rememberSaveable { mutableStateOf(false) }
    CrewDaySheet(
        if (draft.isNew) "Add a barrier" else "Edit barrier",
        onClose,
        "crewDay.barrier.sheet",
        foot = { CrewSheetFoot(steps, draft.missing, "crewDay.barrier.save", onSave) },
    ) {
        CrewDayField(
            "Name",
            draft.name,
            { onChange(draft.copy(name = it)) },
            placeholder = "Washougal River",
            max = BARRIER_NAME,
            testTag = "crewDay.barrier.name",
        )
        CrewDayField(
            "Minutes the way around takes",
            draft.minutes,
            { typed -> onChange(draft.copy(minutes = typed.filter(Char::isDigit).take(MINUTE_DIGITS))) },
            testTag = "crewDay.barrier.minutes",
            keyboard = KeyboardOptions(keyboardType = KeyboardType.Number, imeAction = ImeAction.Done),
        )
        CrewSheetHeading("Its line")
        CrewDayQuiet(if (draft.line.isEmpty()) "Not drawn yet." else "Drawn with ${draft.line.size} points.")
        CrewDayButton(
            if (draft.line.isEmpty()) "Draw its line" else "Change its line",
            { drawing = true },
            Modifier.testTag("crewDay.barrier.draw"),
            CrewDayButtonStyle.Secondary,
            PantopusIcon.Map,
        )
        if (!draft.isNew) {
            CrewSheetDelete(steps, "Delete this barrier", "Delete this barrier?", "Delete", "crewDay.barrier", onRemove)
        }
    }
    if (drawing) {
        val start = draft.line.firstOrNull() ?: page.teams.firstNotNullOfOrNull { it.area }?.let { CrewPoint(it.latitude, it.longitude) }
        BarrierMap(draft.line, start, { onChange(draft.copy(line = it)) }) { drawing = false }
    }
}

/** A screen of its own: a map inside a sheet fights the sheet for every drag. */
@Composable
private fun BarrierMap(
    line: List<CrewPoint>,
    start: CrewPoint?,
    onChange: (List<CrewPoint>) -> Unit,
    onClose: () -> Unit,
) {
    Dialog(onDismissRequest = onClose, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        val camera =
            rememberCameraPositionState {
                position =
                    start?.let { CameraPosition.fromLatLngZoom(LatLng(it.latitude, it.longitude), STREET_ZOOM) }
                        ?: CameraPosition.fromLatLngZoom(LatLng(MIDDLE_LATITUDE, MIDDLE_LONGITUDE), COUNTRY_ZOOM)
            }
        Column(modifier = Modifier.fillMaxSize().background(PantopusColors.appSurface)) {
            Column(modifier = Modifier.fillMaxWidth().padding(Spacing.s4), verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
                CrewDayHeading("Its line", style = PantopusTextStyle.h3)
                CrewDayQuiet("Tap the map along it, from one end to the other.")
            }
            GoogleMap(
                modifier = Modifier.weight(1f).fillMaxWidth().testTag("crewDay.barrier.map"),
                cameraPositionState = camera,
                uiSettings = MapUiSettings(zoomControlsEnabled = true, mapToolbarEnabled = false, myLocationButtonEnabled = false),
                onMapClick = { if (line.size < MOST_POINTS) onChange(line + CrewPoint(it.latitude, it.longitude)) },
            ) {
                val points = line.map { LatLng(it.latitude, it.longitude) }
                if (points.size > 1) Polyline(points = points, color = PantopusColors.error)
                points.forEachIndexed { at, point -> key(at, point) { Marker(state = rememberMarkerState(position = point)) } }
            }
            Column(modifier = Modifier.fillMaxWidth().padding(Spacing.s4), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                CrewDayButton("Done", onClose, Modifier.testTag("crewDay.barrier.map.done"))
                CrewDayButton("Undo last point", { onChange(line.dropLast(1)) }, style = CrewDayButtonStyle.Quiet)
                CrewDayButton("Start over", { onChange(emptyList()) }, style = CrewDayButtonStyle.Quiet)
            }
        }
    }
}

private const val THING_NAME = 40
private const val BARRIER_NAME = 60
private const val MINUTE_DIGITS = 3
private const val MOST_POINTS = 20
private const val STREET_ZOOM = 14f
private const val COUNTRY_ZOOM = 3f
private const val MIDDLE_LATITUDE = 39.5
private const val MIDDLE_LONGITUDE = -98.35
