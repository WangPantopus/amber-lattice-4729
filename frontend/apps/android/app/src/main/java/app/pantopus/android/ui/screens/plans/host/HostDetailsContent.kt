@file:Suppress("MagicNumber", "TooManyFunctions")

package app.pantopus.android.ui.screens.plans.host

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import app.pantopus.android.data.plans.KidsAgeBand
import app.pantopus.android.data.plans.PlanAutoRule
import app.pantopus.android.data.plans.PlanFormat
import app.pantopus.android.data.plans.PlanKind
import app.pantopus.android.data.plans.PlanStudyStyle
import app.pantopus.android.ui.screens.plans.colors
import app.pantopus.android.ui.screens.plans.components.PlanChoice
import app.pantopus.android.ui.screens.plans.components.PlanChoiceGroup
import app.pantopus.android.ui.screens.plans.components.PlanDivider
import app.pantopus.android.ui.screens.plans.components.PlanField
import app.pantopus.android.ui.screens.plans.components.PlanFormCard
import app.pantopus.android.ui.screens.plans.components.PlanIconTile
import app.pantopus.android.ui.screens.plans.components.PlanNote
import app.pantopus.android.ui.screens.plans.components.PlanOptionRow
import app.pantopus.android.ui.screens.plans.components.PlanRadio
import app.pantopus.android.ui.screens.plans.components.PlanScopeLine
import app.pantopus.android.ui.screens.plans.components.PlanSegmented
import app.pantopus.android.ui.screens.plans.components.PlanStepperRow
import app.pantopus.android.ui.screens.plans.components.PlanSwitchRow
import app.pantopus.android.ui.screens.plans.components.PlanTextArea
import app.pantopus.android.ui.screens.plans.components.PlanTile
import app.pantopus.android.ui.screens.plans.components.PlanWhenCard
import app.pantopus.android.ui.screens.plans.detail.extraGearWord
import app.pantopus.android.ui.screens.plans.teams.PlanWatchGameFields
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import java.util.Locale

/** H2 to H5: the details for the chosen type. */
@Composable
internal fun HostDetailsStep(
    ui: HostUi,
    vm: HostFlowViewModel,
    scroll: ScrollState,
    onBack: () -> Unit,
) {
    val kind = ui.draft.kind ?: return
    val business = ui.business
    HostStepScaffold(
        // A business's kinds read for a business ("Sports", board B2).
        // An occasion's name ("Thanksgiving dinner", Plans for the holidays A2) titles its form.
        title =
            business?.kinds?.firstOrNull { it.kind == kind.wire }?.name?.takeIf(String::isNotBlank)
                ?: ui.draft.occasionText.takeIf { business == null }
                ?: kind.label,
        step = "2 of ${ui.stepTotal}",
        leadingClose = false,
        onLeading = onBack,
        footer = {
            ui.error?.let { Text(text = it, style = PantopusTextStyle.small, color = PantopusColors.error) }
            HostFooterButton(title = "Preview", onClick = vm::preview)
        },
        scroll = scroll,
    ) {
        when {
            business != null -> BusinessFields(ui, vm)
            else -> NeighborFields(kind, ui, vm)
        }
    }
}

/** A neighbor's own plan: H2 to H5 by kind, as they have always been. */
@Composable
private fun ColumnScope.NeighborFields(
    kind: PlanKind,
    ui: HostUi,
    vm: HostFlowViewModel,
) {
    when (kind) {
        PlanKind.WATCH_PARTY -> WatchFields(ui, vm)
        PlanKind.PLAYDATE -> PlaydateFields(ui, vm)
        PlanKind.PICKUP_GAME -> PickupFields(ui, vm)
        PlanKind.WALK_COFFEE -> WalkFields(ui, vm)
        PlanKind.STUDY_GROUP -> StudyFields(ui, vm)
        // Plans step 4 (HostMoreFields.kt).
        PlanKind.FOOD_DRINKS -> FoodFields(ui, vm)
        PlanKind.GAME_NIGHT -> GameNightFields(ui, vm)
        PlanKind.OUTDOORS -> OutdoorsFields(ui, vm)
        PlanKind.SOMETHING_ELSE -> SomethingElseFields(ui, vm)
    }
}

/**
 * B2, a business's plan: what guests see it called, the title, when, where (one of its own locations), spots and who
 * gets in. No price and no repeats in this step; no neighbor's choices (home, place search, rules).
 */
@Composable
private fun ColumnScope.BusinessFields(
    ui: HostUi,
    vm: HostFlowViewModel,
) {
    val draft = ui.draft
    val business = ui.business ?: return
    PlanField(label = "What guests see it called", modifier = Modifier.testTag("planBusinessLabels")) {
        PlanChoiceGroup(
            choices = ui.labels.map { PlanChoice(it.key, it.text) },
            isSelected = { it.id == draft.label },
            onSelect = { choice -> vm.pickLabel(choice.id) },
            tagPrefix = "planBusinessLabels",
        )
    }
    if (draft.kind == PlanKind.STUDY_GROUP) {
        PlanField(label = "Subject") {
            PlanTextArea(value = draft.subject, onValue = vm::setSubject, placeholder = "SAT math", label = "Subject", singleLine = true)
        }
    }
    TitleField(draft.title, vm::setTitle, placeholder = "Beginner pickleball clinic")
    WhenField(ui, vm)
    BusinessWhereField(business, draft.locationId, onPick = vm::pickLocation)
    PlanStepperRow(
        title = "Spots",
        caption = "Guests see how many are left",
        value = draft.spots,
        range = 1..business.limits.spotsMax,
        onChange = { value -> vm.edit { it.copy(spots = value) } },
    )
    // Business track B2: "Price a spot", while the business's switch is on.
    if (ui.showsPrice) BusinessPriceField(ui, vm)
    // Business track B5: "Guests can pay their bill here" and "Take tips".
    if (ui.showsPayHere) BusinessPayHereField(ui, vm)
    PlanField(label = "Who gets in") {
        PlanSegmented(
            options = listOf(WHO_OPEN to "Right away", WHO_APPROVE to "I approve each"),
            selected = if (draft.approveEach) WHO_APPROVE else WHO_OPEN,
            onSelect = { choice -> vm.edit { it.copy(approveEach = choice == WHO_APPROVE) } },
            modifier = Modifier.testTag("planWhoGetsIn"),
            optionTags = listOf("planWhoGetsIn.$WHO_OPEN", "planWhoGetsIn.$WHO_APPROVE"),
        )
    }
    NoteField(draft.note, label = "Note for people who are in", placeholder = "Check in at the front desk.") { text ->
        vm.edit { it.copy(note = text) }
    }
    PlanField(label = "About · everyone sees this") {
        PlanTextArea(
            value = draft.about,
            onValue = { text -> vm.edit { it.copy(about = text.take(ABOUT_MAX)) } },
            placeholder = "Learn the serve, the score and the kitchen line with a coach.",
            label = "About, everyone sees this",
        )
    }
}

private const val WHO_OPEN = "open"
private const val WHO_APPROVE = "approve"

/** H2: watch party. */
@Composable
private fun ColumnScope.WatchFields(
    ui: HostUi,
    vm: HostFlowViewModel,
) {
    val draft = ui.draft
    PlanWatchGameFields(ui, vm)
    TitleField(draft.title, vm::setTitle)
    WhenField(ui, vm)
    WhereField(ui, vm, homeLabel = "My place")
    AudienceField(ui, vm)
    RoomField(ui, vm, title = "Spots", caption = "People who can join, besides you")
    HowPeopleGetIn(ui, vm)
    AddToThisPlan(ui, vm)
    NoteField(
        draft.note,
        label = "Note for people who are in",
        placeholder =
            when {
                // An online plan's own hint (Plans step 3, as on iPhone).
                ui.isOnline -> ONLINE_NOTE_HINT
                draft.atHome -> "Park on the street. The side gate is open."
                else -> "We'll be at the big table by the window."
            },
    ) { text ->
        vm.edit { it.copy(note = text) }
    }
    PlanField(label = "About · everyone sees this") {
        PlanTextArea(
            value = draft.about,
            onValue = { text -> vm.edit { it.copy(about = text.take(ABOUT_MAX)) } },
            placeholder = "Big screen in the backyard. Kids welcome.",
            label = "About, everyone sees this",
        )
    }
}

/** H3: playdate. */
@Composable
private fun ColumnScope.PlaydateFields(
    ui: HostUi,
    vm: HostFlowViewModel,
) {
    val draft = ui.draft
    PlanNote(
        if (ui.isPrivate) {
            // The people a host invites get in right away (Plans step 1).
            "Playdates happen in public places, parents stay, and only ages are shared."
        } else {
            "Playdates happen in public places, parents stay, and only ages are shared. You approve each family."
        },
    )
    PlanField(label = "Kids' ages") {
        PlanChoiceGroup(
            choices = KidsAgeBand.entries.map { PlanChoice(it.wire, it.label) },
            isSelected = { it.id in draft.kidsAgeBands },
            onSelect = { choice -> vm.edit { it.copy(kidsAgeBands = it.kidsAgeBands.toggle(choice.id)) } },
            multiSelect = true,
        )
    }
    TitleField(draft.title, vm::setTitle)
    PlanField(label = "When") {
        PlanWhenCard(
            start = draft.start,
            end = draft.end,
            onStart = vm::setStart,
            onEnd = vm::setEnd,
            repeats = ui.repeatsValue,
            onRepeats = vm::openRepeats,
        )
        // "Tomorrow morning", as others will see it (and as on iOS).
        val shown = draft.start?.let { "“${PlanFormat.dayPartPhrase(it.atZone(ui.zone))}”" } ?: "the part of the day"
        // A private playdate is seen only by the families invited (Plans step 1): nobody else to hide it from.
        if (!ui.isPrivate) PlanScopeLine("Others see $shown until you accept them.")
    }
    PlanField(label = "Where") {
        PlaceRow(ui, onClick = vm::openPlaces)
        if (!ui.isPrivate) PlanScopeLine("Families you accept see the exact spot. Others see the general area.")
    }
    AudienceField(ui, vm)
    PlanStepperRow(
        title = "Families",
        caption = "Besides yours",
        value = draft.spots,
        range = 1..MAX_FAMILIES,
        onChange = { value -> vm.edit { it.copy(spots = value) } },
    )
    if (ui.isPrivate) {
        GuestsCanInviteRow(ui, vm)
    } else {
        PlanField(label = "How families get in") {
            PlanFormCard {
                PlanOptionRow(first = true) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(text = "You approve each family", style = semibold, color = PantopusColors.appText)
                        Text(text = "Always on for playdates", style = PantopusTextStyle.small, color = PantopusColors.appTextSecondary)
                    }
                    PantopusIconImage(
                        icon = PantopusIcon.Lock,
                        contentDescription = null,
                        size = 18.dp,
                        tint = PantopusColors.appTextSecondary,
                    )
                }
            }
        }
    }
    NoteField(draft.note, label = "Note for families who are in", placeholder = "Meet by the big slide. We'll bring bubbles.") { text ->
        vm.edit { it.copy(note = text) }
    }
}

/** H4: pickup game. */
@Composable
private fun ColumnScope.PickupFields(
    ui: HostUi,
    vm: HostFlowViewModel,
) {
    val draft = ui.draft
    PlanField(label = "Sport") {
        PlanChoiceGroup(
            choices = sports.map { (id, label) -> PlanChoice(id, label) },
            isSelected = { it.id == draft.sport },
            onSelect = { choice ->
                vm.edit { d ->
                    val label = sports.firstOrNull { it.first == choice.id }?.second ?: "Pickup game"
                    d.copy(sport = choice.id, title = if (d.titleEdited) d.title else "$label, need ${d.spots}")
                }
            },
        )
    }
    PlanField(label = "Level") {
        PlanSegmented(
            options = listOf("any" to "Any level", "casual" to "Casual", "competitive" to "Competitive"),
            selected = draft.level,
            onSelect = { level -> vm.edit { it.copy(level = level) } },
        )
    }
    PlanField(label = "When") {
        PlanSegmented(
            options = listOf("now" to "Now", "later" to "Later"),
            selected = if (draft.pickupNow) "now" else "later",
            onSelect = { vm.setPickupNow(it == "now") },
        )
        PlanWhenCard(
            start = draft.start,
            end = draft.end,
            onStart = vm::setStart,
            onEnd = vm::setEnd,
            showStart = !draft.pickupNow,
            endLabel = if (draft.pickupNow) "Until" else "Ends",
            repeats = ui.repeatsValue,
            onRepeats = vm::openRepeats,
        )
    }
    PlanField(label = "Where") {
        PlaceRow(ui, onClick = vm::openPlaces)
        // A private plan needs no fix to prove the host is nearby (Plans step 1).
        if (!ui.isPrivate) PlanScopeLine("Your location only proves you're nearby. The pin shows the place's area.")
    }
    AudienceField(ui, vm)
    PlanStepperRow(
        title = "Players needed",
        caption = "Shown as “need ${draft.spots}”",
        value = draft.spots,
        range = 1..MAX_SPOTS,
        onChange = { value ->
            vm.edit { d ->
                val label = sports.firstOrNull { it.first == d.sport }?.second ?: "Pickup game"
                d.copy(spots = value, title = if (d.titleEdited) d.title else "$label, need $value")
            }
        },
    )
    HowPeopleGetIn(ui, vm)
    PlanSwitchRow(
        title = "I have extra ${extraGearWord(draft.sport)}",
        caption = "Shown on the plan",
        checked = draft.extraGear,
        onChecked = { on -> vm.edit { it.copy(extraGear = on) } },
    )
    NoteField(draft.note, label = "Note for people who are in", placeholder = "Court 3, by the fence.", singleLine = true) { text ->
        vm.edit { it.copy(note = text) }
    }
}

/** H5: walk and coffee. */
@Composable
private fun ColumnScope.WalkFields(
    ui: HostUi,
    vm: HostFlowViewModel,
) {
    val draft = ui.draft
    PlanField(label = "Kind") {
        PlanChoiceGroup(
            choices = walkKinds.map { (id, label) -> PlanChoice(id, label) },
            isSelected = { it.id == draft.walkKind },
            onSelect = { choice -> vm.edit { it.copy(walkKind = choice.id) } },
        )
    }
    TitleField(draft.title, vm::setTitle)
    PlanField(label = "Pace") {
        PlanSegmented(
            options = listOf("easy" to "Easy", "brisk" to "Brisk"),
            selected = draft.pace,
            onSelect = { pace -> vm.edit { it.copy(pace = pace) } },
        )
    }
    PlanSwitchRow(
        title = "Dogs welcome",
        caption = "Shown on the plan",
        checked = draft.dogsWelcome,
        onChecked = { on -> vm.edit { it.copy(dogsWelcome = on) } },
    )
    WhenField(ui, vm)
    WhereField(ui, vm, homeLabel = "My porch")
    AudienceField(ui, vm)
    RoomField(ui, vm, title = "People", caption = "Besides you")
    HowPeopleGetIn(ui, vm)
    AddToThisPlan(ui, vm)
    NoteField(
        draft.note,
        label = "Note for people who are in",
        placeholder = if (ui.isOnline) ONLINE_NOTE_HINT else "Meet at the trailhead sign. Coffee after.",
        singleLine = true,
    ) { text ->
        vm.edit { it.copy(note = text) }
    }
}

/** Study group (founder, 2026-10-17): what you're studying and how, always at a public place. */
@Composable
private fun ColumnScope.StudyFields(
    ui: HostUi,
    vm: HostFlowViewModel,
) {
    val draft = ui.draft
    PlanField(label = "Subject") {
        PlanTextArea(
            value = draft.subject,
            onValue = vm::setSubject,
            placeholder = "Spanish",
            label = "Subject",
            singleLine = true,
        )
    }
    PlanField(label = "How you'll study") {
        PlanChoiceGroup(
            choices = PlanStudyStyle.entries.map { PlanChoice(it.wire, it.label) },
            isSelected = { it.id == draft.studyStyle.wire },
            onSelect = { choice -> vm.edit { it.copy(studyStyle = PlanStudyStyle.from(choice.id)) } },
        )
    }
    TitleField(draft.title, vm::setTitle, placeholder = "Spanish practice at the library")
    WhenField(ui, vm)
    // A public place, so no "My place" choice (and, as for a watch party, no line under it); or online (Plans step 3).
    PlanField(label = "Where") {
        PlaceOrOnline(ui, vm)
    }
    AudienceField(ui, vm)
    RoomField(ui, vm, title = "Spots", caption = "People who can join, besides you")
    HowPeopleGetIn(ui, vm)
    AddToThisPlan(ui, vm)
    NoteField(
        draft.note,
        label = "Note for people who are in",
        placeholder = if (ui.isOnline) ONLINE_NOTE_HINT else "Second floor, the long table by the windows.",
    ) { text ->
        vm.edit { it.copy(note = text) }
    }
}

internal const val MAX_SPOTS = 30

/** A private plan's "Room for" goes to 100 (Plans for the holidays, contract 5.1). */
internal const val ROOM_FOR_MAX = 100

/** Holding the plus on "Room for" steps by 5. */
private const val ROOM_FOR_HOLD_STEP = 5
private const val MAX_FAMILIES = 10
internal const val ABOUT_MAX = 500
private const val NOTE_MAX = 500

private val semibold = PantopusTextStyle.body.copy(fontWeight = FontWeight.SemiBold)

private val sports =
    listOf(
        "pickleball" to "Pickleball",
        "basketball" to "Basketball",
        "soccer" to "Soccer",
        "tennis" to "Tennis",
        "volleyball" to "Volleyball",
        "running" to "Running",
        "other" to "Other",
    )

private val walkKinds =
    listOf(
        "walk" to "Walk",
        "dog_walk" to "Dog walk",
        "stroller_walk" to "Stroller walk",
        "coffee" to "Coffee",
    )

@Composable
internal fun TitleField(
    title: String,
    onTitle: (String) -> Unit,
    placeholder: String = "Give it a short title",
) {
    PlanField(label = "Title") {
        PlanTextArea(value = title, onValue = onTitle, placeholder = placeholder, label = "Title", singleLine = true)
    }
}

@Composable
internal fun WhenField(
    ui: HostUi,
    vm: HostFlowViewModel,
) {
    // The holidays' find a date: the times the host offers take the place of the one time (and of Repeats).
    if (ui.postsFindDate) {
        OfferedTimesField(ui, vm)
        return
    }
    PlanField(label = "When") {
        // The Repeats row (Plans step 2) on a person's own plan; never on a business's.
        PlanWhenCard(
            start = ui.draft.start,
            end = ui.draft.end,
            onStart = vm::setStart,
            onEnd = vm::setEnd,
            repeats = ui.repeatsValue,
            onRepeats = vm::openRepeats,
        )
    }
}

/**
 * "A public place" or "My place" (H2) / "My porch" (H5), with the place or home row and its promise; with "Online"
 * (Plans step 3, board Details: "A place / My place / Online") the link field instead.
 */
@Composable
internal fun WhereField(
    ui: HostUi,
    vm: HostFlowViewModel,
    homeLabel: String,
) {
    val draft = ui.draft
    PlanField(label = "Where") {
        WhereChoice(ui, vm, homeLabel)
        if (ui.isOnline) {
            OnlineLinkField(ui, vm)
        } else if (draft.atHome) {
            MyPlaceRow(ui, homeLabel, vm::chooseHome)
            PlanScopeLine(
                if (ui.isPrivate) {
                    "People you invite see your address once they say they're in."
                } else {
                    "Only people you accept see your address. Everyone else sees the area."
                },
            )
        } else {
            PlaceRow(ui, onClick = vm::openPlaces)
        }
    }
}

/** The home the plan is at. Someone with more than one reads which, and a tap offers the others. */
@Composable
private fun MyPlaceRow(
    ui: HostUi,
    homeLabel: String,
    onChoose: (String) -> Unit,
) {
    var choosing by remember { mutableStateOf(false) }
    val several = ui.homes.size > 1
    PlanFormCard {
        PlanOptionRow(
            first = true,
            onClick = if (several) ({ choosing = true }) else null,
            modifier = Modifier.testTag("planMyPlace"),
        ) {
            PlanIconTile(
                PantopusIcon.Home,
                PantopusColors.appSurfaceSunken,
                PantopusColors.appTextStrong,
                size = 36.dp,
                glyph = 18.dp,
                corner = 10.dp,
            )
            Column(modifier = Modifier.weight(1f)) {
                Text(text = homeLabel, style = semibold, color = PantopusColors.appText)
                Text(
                    text = ui.home?.let { if (several) it.saysWhich else it.saysCity } ?: ui.noHomeWords,
                    style = PantopusTextStyle.small,
                    color = PantopusColors.appTextSecondary,
                )
            }
            if (several) {
                Box {
                    PantopusIconImage(PantopusIcon.ChevronDown, contentDescription = null, size = 16.dp, tint = PantopusColors.appTextMuted)
                    DropdownMenu(expanded = choosing, onDismissRequest = { choosing = false }) {
                        ui.homes.forEach { home ->
                            DropdownMenuItem(
                                text = { Text(home.saysWhich) },
                                onClick = {
                                    choosing = false
                                    onChoose(home.id)
                                },
                            )
                        }
                    }
                }
            }
        }
    }
}

/** The chosen public place, or "Choose a place", opening H6. */
@Composable
internal fun PlaceRow(
    ui: HostUi,
    onClick: () -> Unit,
) {
    val place = ui.draft.place
    val kind = ui.draft.kind ?: PlanKind.PICKUP_GAME
    PlanFormCard {
        PlanOptionRow(
            first = true,
            onClick = onClick,
            modifier = Modifier.semantics(mergeDescendants = true) { role = Role.Button },
        ) {
            if (place?.hereNow == true) {
                // Board H4: the place "You're here now" found wears the location arrow.
                PlanIconTile(PantopusIcon.Navigation, kind.colors.tint, kind.colors.accent, size = 36.dp, glyph = 18.dp, corner = 10.dp)
            } else {
                PlanTile(kind, size = 36.dp, glyph = 18.dp, corner = 10.dp)
            }
            Column(modifier = Modifier.weight(1f)) {
                Text(text = place?.name ?: "Choose a place", style = semibold, color = PantopusColors.appText)
                Text(
                    text = place?.let { placeCaption(it) } ?: placeHint(kind),
                    style = PantopusTextStyle.small,
                    color = PantopusColors.appTextSecondary,
                )
            }
            PantopusIconImage(icon = PantopusIcon.ChevronRight, contentDescription = null, size = 16.dp, tint = PantopusColors.appTextMuted)
        }
    }
}

/** The place row's second line before a place is picked: the places that suit the kind. */
private fun placeHint(kind: PlanKind): String =
    when (kind) {
        PlanKind.STUDY_GROUP -> "Libraries, cafés, community centers"
        // Plans step 4, the places the server suggests for each (planPlaces.js).
        PlanKind.FOOD_DRINKS -> "Restaurants, cafés, bars"
        PlanKind.GAME_NIGHT -> "Cafés, community centers, libraries"
        PlanKind.OUTDOORS -> "Trails and parks"
        else -> "Parks, courts, trails, libraries, cafés"
    }

/** "Also let in people I've hosted" with its second line under it, as board H2 draws the row (and iOS). */
@Composable
private fun HostedBeforeRow(
    checked: Boolean,
    onChange: (Boolean) -> Unit,
) {
    val box = RoundedCornerShape(Radii.sm)
    PlanOptionRow(modifier = Modifier.toggleable(value = checked, role = Role.Checkbox, onValueChange = onChange)) {
        Box(
            modifier =
                Modifier
                    .size(22.dp)
                    .clip(box)
                    .background(if (checked) PantopusColors.primary600 else PantopusColors.appSurface)
                    .border(1.5.dp, if (checked) PantopusColors.primary600 else PantopusColors.appBorderStrong, box),
            contentAlignment = Alignment.Center,
        ) {
            if (checked) {
                PantopusIconImage(icon = PantopusIcon.Check, contentDescription = null, size = 14.dp, tint = PantopusColors.appTextInverse)
            }
        }
        Column(modifier = Modifier.weight(1f)) {
            Text(text = "Also let in people I've hosted", style = semibold, color = PantopusColors.appText)
            Text(
                text = "They get in right away, until the spots fill",
                style = PantopusTextStyle.small,
                color = PantopusColors.appTextSecondary,
            )
        }
    }
}

/** "Park · public place · 0.4 mi" (the host's own distance to a public place); "You're here now" (board H4). */
internal fun placeCaption(place: PickedPlace): String {
    if (place.hereNow) return "You're here now"
    val distance = place.distanceMeters?.let { metersToMiles(it) }
    return listOfNotNull(place.category?.replaceFirstChar { it.titlecase() }, "public place", distance).joinToString(" · ")
}

/** H6's row: "Court · tennis · 0.1 mi", "Park · 0.4 mi" (the host's own distance to a public place). */
internal fun placeRowCaption(place: PickedPlace): String {
    val words = place.categories.distinct().take(2).mapIndexed { i, w -> if (i == 0) w.replaceFirstChar { it.titlecase() } else w }
    return (words + listOfNotNull(place.distanceMeters?.let { metersToMiles(it) })).joinToString(" · ")
}

internal fun metersToMiles(meters: Double): String {
    val miles = meters / METERS_PER_MILE
    return when {
        miles < HERE_MILES -> "here"
        else -> String.format(Locale.US, "%.1f mi", miles.coerceAtLeast(0.1))
    }
}

private const val HERE_MILES = 0.03

private const val METERS_PER_MILE = 1609.344

/** How people get in (H2, H4, H5), by the rules in decisions D6 and D7. */
@Composable
internal fun HowPeopleGetIn(
    ui: HostUi,
    vm: HostFlowViewModel,
) {
    val draft = ui.draft
    val kind = draft.kind ?: return
    // The people a host invites get in right away (Plans step 1): a private plan asks only whether they may bring a friend.
    if (ui.isPrivate) {
        GuestsCanInviteRow(ui, vm)
        return
    }
    PlanField(label = "How people get in") {
        PlanFormCard {
            if (draft.atHome) {
                PlanOptionRow(first = true) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(text = "I approve each person", style = semibold, color = PantopusColors.appText)
                        Text(
                            text = "Always on for plans at your place",
                            style = PantopusTextStyle.small,
                            color = PantopusColors.appTextSecondary,
                        )
                    }
                    PantopusIconImage(icon = PantopusIcon.Check, contentDescription = null, size = 22.dp, tint = PantopusColors.primary600)
                }
            } else {
                val rule = if (kind == PlanKind.PICKUP_GAME) PlanAutoRule.ANYONE_NEARBY else PlanAutoRule.VERIFIED
                val (title, caption) =
                    if (rule == PlanAutoRule.ANYONE_NEARBY) {
                        "Anyone nearby gets in right away" to "Until the spots fill"
                    } else {
                        "People with a verified address get in right away" to "Others ask, and you approve"
                    }
                RuleOption(title, caption, selected = !draft.approveEach, first = true) {
                    vm.edit { it.copy(approveEach = false, autoRule = rule) }
                }
                RuleOption("I approve each person", null, selected = draft.approveEach, first = false) {
                    vm.edit { it.copy(approveEach = true, autoRule = null) }
                }
            }
            // Not for a pickup game (board H4 has no such row).
            if (kind != PlanKind.PICKUP_GAME) {
                HostedBeforeRow(checked = draft.hostedBefore) { on -> vm.edit { it.copy(hostedBefore = on) } }
            }
        }
    }
}

/**
 * The room stepper: on a private plan with Plans for the holidays, "Room for" / "Adults and kids, besides your
 * household", to 100, holding the plus steps by 5 (board 3); otherwise the kind's own row ([title], [caption]), to 30.
 */
@Composable
internal fun RoomField(
    ui: HostUi,
    vm: HostFlowViewModel,
    title: String,
    caption: String,
) {
    val draft = ui.draft
    if (ui.showsRoomFor) {
        PlanStepperRow(
            title = "Room for",
            caption = "Adults and kids, besides your household",
            value = draft.spots,
            range = 1..ROOM_FOR_MAX,
            onChange = { value -> vm.edit { it.copy(spots = value.coerceIn(1, ROOM_FOR_MAX)) } },
            modifier = Modifier.testTag("planRoomFor"),
            holdStep = ROOM_FOR_HOLD_STEP,
        )
    } else {
        PlanStepperRow(
            title = title,
            caption = caption,
            value = draft.spots.coerceAtMost(MAX_SPOTS),
            range = 1..MAX_SPOTS,
            onChange = { value -> vm.edit { it.copy(spots = value) } },
        )
    }
}

/**
 * "Add to this plan" (Plans for the holidays, board 3): one card of switches on a private plan, each a small tile, a
 * name, a line under it and a switch, then the line that says only what is on shows. H1 has "Kids welcome"; the bring
 * list joins it with H2.
 */
@Composable
internal fun AddToThisPlan(
    ui: HostUi,
    vm: HostFlowViewModel,
) {
    if (!ui.showsAddToPlan) return
    PlanField(label = "Add to this plan", modifier = Modifier.testTag("planAddToPlan")) {
        PlanFormCard {
            // Each row after the first draws a divider above it.
            var rows = 0
            // The holidays' find a date (extras section 2, board 26): on, "When" above becomes the times offered.
            if (ui.showsFindDate) {
                AddToPlanRow(
                    first = rows++ == 0,
                    icon = PantopusIcon.CalendarCheck,
                    title = "Let guests pick the date",
                    caption = "They tick what works; you choose",
                    checked = ui.draft.dateOptions != null,
                    tag = "planFindDate",
                    onChecked = vm::setFindDate,
                )
            }
            if (ui.showsBringRow) BringListRow(ui, vm, first = rows++ == 0)
            if (ui.showsChipIn) {
                // The holidays' chip in (extras section 3, board 26).
                AddToPlanRow(
                    first = rows++ == 0,
                    icon = PantopusIcon.DollarSign,
                    title = "Chip in",
                    caption = "Guests pay you, not Pantopus",
                    checked = ui.draft.chipIn != null,
                    tag = "planChipIn",
                    onChecked = vm::setChipIn,
                )
            }
            if (ui.showsGift) {
                // The holidays' gift exchange (extras section 4, board 26).
                AddToPlanRow(
                    first = rows++ == 0,
                    icon = PantopusIcon.Gift,
                    title = "Gift exchange",
                    caption = "Everyone who joins draws one name",
                    checked = ui.draft.gift != null,
                    tag = "planGift",
                    onChecked = vm::setGift,
                )
            }
            if (ui.showsKidsWelcome) {
                AddToPlanRow(
                    first = rows == 0,
                    icon = PantopusIcon.AdultChild,
                    title = "Kids welcome",
                    caption = "Guests say how many adults and kids",
                    checked = ui.draft.kidsWelcome,
                    tag = "planKidsWelcome",
                    onChecked = vm::setKidsWelcome,
                )
            }
        }
        PlanScopeLine("Only what you switch on shows on the plan. Everything else stays out of the way.", icon = PantopusIcon.Info)
    }
    val chip = ui.draft.chipIn
    if (ui.showsChipIn && chip != null) ChipInFields(chip, ui.chipInErrors, vm::editChipIn)
    val gift = ui.draft.gift
    if (ui.showsGift && gift != null) GiftFields(gift, ui.giftErrors, drawn = false, onEdit = vm::editGift)
}

/** H2's "Bring list" row: "{n} things · guests pick what they'll bring", in the plan's kind color (board 3). */
@Composable
private fun BringListRow(
    ui: HostUi,
    vm: HostFlowViewModel,
    first: Boolean,
) {
    val bring = ui.draft.bring
    val count = bring?.items?.size ?: 0
    val colors = ui.draft.kind?.colors
    AddToPlanRow(
        first = first,
        icon = PantopusIcon.List,
        title = "Bring list",
        caption =
            when (count) {
                0 -> "Guests pick what they'll bring"
                1 -> "1 thing · guests pick what they'll bring"
                else -> "$count things · guests pick what they'll bring"
            },
        checked = bring != null,
        tag = "planBringList",
        onChecked = vm::setBringList,
        tileBackground = colors?.tint ?: PantopusColors.appSurfaceSunken,
        tileTint = colors?.accent ?: PantopusColors.appTextStrong,
        onOpen = vm::openBringList,
    )
}

/** One row of "Add to this plan": a 36 dp tile with its glyph, the name and its line, and a switch (board "rowlink"). */
@Suppress("LongParameterList")
@Composable
internal fun AddToPlanRow(
    first: Boolean,
    icon: PantopusIcon,
    title: String,
    caption: String,
    checked: Boolean,
    tag: String,
    onChecked: (Boolean) -> Unit,
    tileBackground: Color = PantopusColors.appSurfaceSunken,
    tileTint: Color = PantopusColors.appTextStrong,
    onOpen: (() -> Unit)? = null,
) {
    // A row that opens something once on (the bring list) opens it from the row and switches from the switch alone.
    val opens = onOpen != null && checked
    Column(modifier = Modifier.fillMaxWidth()) {
        if (!first) PlanDivider()
        Row(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 56.dp)
                    .testTag(tag)
                    .then(
                        if (opens) {
                            Modifier.clickable(role = Role.Button, onClickLabel = "Open $title", onClick = onOpen!!)
                        } else {
                            Modifier.toggleable(value = checked, role = Role.Switch, onValueChange = onChecked)
                        },
                    ).padding(vertical = Spacing.s2),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            PlanIconTile(icon = icon, background = tileBackground, tint = tileTint, size = 36.dp, glyph = 18.dp, corner = 10.dp)
            Column(modifier = Modifier.weight(1f)) {
                Text(text = title, style = semibold, color = PantopusColors.appText)
                Text(text = caption, style = PantopusTextStyle.small, color = PantopusColors.appTextSecondary)
            }
            Switch(
                checked = checked,
                onCheckedChange = if (opens) onChecked else null,
                modifier = if (opens) Modifier.semantics { contentDescription = title } else Modifier,
                colors = SwitchDefaults.colors(checkedTrackColor = PantopusColors.primary600),
            )
        }
    }
}

/**
 * "Who can see this" (board Details, Plans step 1): anyone nearby, or only the people the host invites, with what a
 * private plan allows under it. Only with `plans_private`, and never on a business's plan.
 */
@Composable
internal fun AudienceField(
    ui: HostUi,
    vm: HostFlowViewModel,
) {
    if (!ui.showsAudience) return
    PlanField(label = "Who can see this") {
        PlanFormCard(modifier = Modifier.selectableGroup()) {
            AudienceRow(
                first = true,
                selected = !ui.draft.isPrivate,
                title = "Anyone nearby",
                // An online plan has no pin, ever (Plans step 3).
                caption =
                    if (ui.isOnline) {
                        "On the list for people nearby. People ask to join."
                    } else {
                        "On the map and the list. People ask to join."
                    },
                lock = false,
                tag = "plansAudienceNearby",
                onClick = { vm.setPrivate(false) },
            )
            AudienceRow(
                first = false,
                selected = ui.draft.isPrivate,
                title = "Only people I invite",
                caption =
                    if (ui.guestAnswersOn) {
                        // Plans for the holidays (board 3): people invited can answer from the link, app or not.
                        "Private. Not on the map, the list or anywhere else. They can answer from the link, with or without the app."
                    } else {
                        "Private. Not on the map, the list or anywhere else."
                    },
                lock = true,
                tag = "plansAudienceInvited",
                onClick = { vm.setPrivate(true) },
            )
        }
        PlanScopeLine(
            "The people you invite get in right away. A private plan can be anywhere, up to 60 days ahead.",
            icon = PantopusIcon.Info,
        )
    }
}

@Composable
private fun AudienceRow(
    first: Boolean,
    selected: Boolean,
    title: String,
    caption: String,
    lock: Boolean,
    tag: String,
    onClick: () -> Unit,
) {
    PlanOptionRow(
        first = first,
        modifier =
            Modifier
                .testTag(tag)
                .selectable(selected = selected, role = Role.RadioButton, onClick = onClick),
    ) {
        PlanRadio(selected = selected)
        Column(modifier = Modifier.weight(1f)) {
            Text(text = title, style = semibold, color = PantopusColors.appText)
            Text(text = caption, style = PantopusTextStyle.small, color = PantopusColors.appTextSecondary)
        }
        if (lock) {
            PantopusIconImage(icon = PantopusIcon.Lock, contentDescription = null, size = 18.dp, tint = PantopusColors.appTextSecondary)
        }
    }
}

/** "Guests can bring a friend" on a private plan (board Details): each person invited may invite one more. */
@Composable
private fun GuestsCanInviteRow(
    ui: HostUi,
    vm: HostFlowViewModel,
) {
    PlanSwitchRow(
        title = "Guests can bring a friend",
        caption = "Each person you invite may invite one more",
        checked = ui.draft.guestsCanInvite,
        onChecked = vm::setGuestsCanInvite,
        modifier = Modifier.testTag("plansGuestsCanInvite"),
    )
}

@Composable
private fun RuleOption(
    title: String,
    caption: String?,
    selected: Boolean,
    first: Boolean,
    onClick: () -> Unit,
) {
    PlanOptionRow(
        first = first,
        onClick = onClick,
        modifier =
            Modifier.semantics(mergeDescendants = true) {
                role = Role.RadioButton
                this.selected = selected
            },
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(text = title, style = semibold, color = PantopusColors.appText)
            caption?.let { Text(text = it, style = PantopusTextStyle.small, color = PantopusColors.appTextSecondary) }
        }
        if (selected) {
            PantopusIconImage(icon = PantopusIcon.Check, contentDescription = null, size = 22.dp, tint = PantopusColors.primary600)
        } else {
            Row(modifier = Modifier.size(22.dp), verticalAlignment = Alignment.CenterVertically) {}
        }
    }
}

@Composable
internal fun NoteField(
    note: String,
    label: String,
    placeholder: String,
    singleLine: Boolean = false,
    onNote: (String) -> Unit,
) {
    PlanField(label = label, lock = true) {
        PlanTextArea(
            value = note,
            onValue = { onNote(it.take(NOTE_MAX)) },
            placeholder = placeholder,
            label = label,
            singleLine = singleLine,
        )
    }
}

/** Adds [value] when it's missing, removes it when it's there. */
private fun Set<String>.toggle(value: String): Set<String> = if (value in this) this - value else this + value
