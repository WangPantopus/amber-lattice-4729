@file:Suppress("LongMethod", "MagicNumber")

package app.pantopus.android.ui.screens.profile.sources

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.screens.profile.PreviewAudience
import app.pantopus.android.ui.screens.profile.profileLargeText
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage

// Board 15, "Who sees what" (SPEC phase 5, CONTRACT P5.1): how far each part of the page travels, closest on the left.
// The server works out every distance from verified homes and never sends one; this screen only chooses settings.

/** Closest first, as the server's `choices` come. `members` is the older word for `world`. */
internal val REACH_ORDER = listOf("connections", "nearby", "town", "city", "region", "country", "world", "anyone")

internal val REACH_WORD =
    mapOf(
        "connections" to "Connections",
        "nearby" to "Nearby",
        "town" to "Town",
        "city" to "City",
        "region" to "Region",
        "country" to "Country",
        "world" to "World",
        "members" to "World",
        "anyone" to "Anyone with the link",
    )

/** What each setting reaches, in words (for TalkBack, and under a part kept to a distance). */
internal val REACH_DETAIL =
    mapOf(
        "connections" to "Your connections and the people you live with",
        "nearby" to "People signed in within a mile of your home, and closer",
        "town" to "People signed in within 5 miles, and closer",
        "city" to "People signed in within 25 miles, and closer",
        "region" to "People signed in within 150 miles, and closer",
        "country" to "People signed in in your country, and closer",
        "world" to "Everyone signed in to Pantopus",
        "anyone" to "Anyone with your link, signed in or not",
    )

/** Parts listed in Who sees what even with nothing in them yet (as on the web). */
private val ALWAYS_LISTED = setOf("says", "prompts", "shelf", "city", "doors")

/** The stops a part may take: the server's `choices`, else every stop, closest first. */
internal fun SharePart.stops(): List<String> = REACH_ORDER.filter { it in (choices ?: REACH_ORDER) }

/** A part kept to a distance or to connections says how far it goes; anything else keeps the switch's words. */
internal fun SharePart.reachNote(): String? =
    when {
        choices == null || on || reach == SharePart.WORLD -> null
        reach == "connections" -> "Connections only"
        else -> "People signed in, ${REACH_WORD[reach].orEmpty().lowercase()} and closer"
    }

/**
 * Who sees what (board 15): one track per part, closest on the left, farthest on the right; picks save together half
 * a second after the last. [onPreview] opens the owner's Preview as at that distance (or as a connection).
 */
@Composable
internal fun WhoSeesWhatScreen(
    share: ProfileShareState,
    saving: Boolean,
    onPick: (key: String, setting: String) -> Unit,
    onPreview: ((PreviewAudience) -> Unit)?,
    onClose: () -> Unit,
    /** A failed save, in the server's words: a red line over the tracks (WhoSeesWhat.tsx). */
    error: String? = null,
    /** The city note's "Change it": Edit profile's "Who sees your city". */
    onOpenCitySetting: (() -> Unit)? = null,
) {
    val rows =
        PART_WORDS.mapNotNull { (key, words) ->
            share.parts.firstOrNull { it.key == key && it.choices != null && (it.hasContent || key in ALWAYS_LISTED) }?.let { it to words }
        }
    Column(Modifier.fillMaxSize().background(PantopusColors.appBg).testTag("profileSources.whoSeesWhat")) {
        EditorTopBar(title = "Who sees what", onClose = onClose, onSaveDraft = null, draftEnabled = false)
        Column(
            Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(start = 16.dp, end = 16.dp, top = 16.dp, bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text("Choose how far each part travels", style = SourcesType.h3, modifier = Modifier.semantics { heading() })
                Text(
                    "Each part of your profile shows out to the distance you pick, and to everyone closer than that.",
                    style = SourcesType.body.copy(color = PantopusColors.appTextSecondary),
                )
            }
            Column(Modifier.sourcesCard().padding(horizontal = 16.dp, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Legend()
                Text(
                    "Closest on the left, farthest on the right",
                    style = SourcesType.caption,
                    textAlign = TextAlign.Center,
                    modifier = Modifier.fillMaxWidth(),
                )
            }
            error?.let { ShareSaveError(it) }
            if (rows.isNotEmpty()) {
                Column(Modifier.sourcesCard()) {
                    rows.forEachIndexed { index, (part, words) ->
                        if (index > 0) SourcesDivider()
                        Track(
                            part = part,
                            label = words.title,
                            note = cityNote(share).takeIf { part.key == "city" },
                            onNote = onOpenCitySetting,
                            enabled = !saving,
                            onPick = { onPick(part.key, it) },
                        )
                    }
                    SourcesDivider()
                    Row(
                        Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 14.dp).semantics(mergeDescendants = true) { },
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        Column(Modifier.weight(1f)) {
                            Text("Phone and email", style = SourcesType.title)
                            Text("Never on a link. Connections only.", style = SourcesType.caption)
                        }
                        Text("Connections", style = SourcesType.secondary.copy(fontWeight = FontWeight.SemiBold))
                    }
                }
            }
            onPreview?.let { preview ->
                Column(Modifier.sourcesCard()) {
                    SourcesOverline(
                        "See your profile as",
                        modifier = Modifier.padding(start = 16.dp, end = 16.dp, top = 14.dp, bottom = 2.dp),
                    )
                    SEE_AS.forEachIndexed { index, (audience, label, detail) ->
                        if (index > 0) SourcesDivider()
                        Row(
                            Modifier
                                .fillMaxWidth()
                                .heightIn(min = 56.dp)
                                .clickable(role = Role.Button) { preview(audience) }
                                .padding(horizontal = 16.dp, vertical = 12.dp)
                                .semantics(mergeDescendants = true) { }
                                .testTag("profileSources.whoSeesWhat.seeAs.${audience.apiValue}"),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Column(Modifier.weight(1f)) {
                                Text(label, style = SourcesType.title)
                                Text(detail, style = SourcesType.caption)
                            }
                            PantopusIconImage(
                                icon = PantopusIcon.ChevronRight,
                                contentDescription = null,
                                size = 18.dp,
                                tint = PantopusColors.appTextMuted,
                            )
                        }
                    }
                }
            }
            Text(
                "Your address is never part of your profile, at any distance. Your city shows only to people who are signed in.",
                style = SourcesType.secondary.copy(color = PantopusColors.primary900),
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(16.dp))
                        .background(PantopusColors.primary50)
                        .border(1.dp, PantopusColors.primary200, RoundedCornerShape(16.dp))
                        .padding(horizontal = 14.dp, vertical = 12.dp),
            )
        }
    }
}

/** A save that failed, as the web's `role="alert"` line: red, and read out at once. */
@Composable
internal fun ShareSaveError(text: String) {
    Text(
        text,
        style = SourcesType.secondary.copy(color = PantopusColors.error),
        modifier =
            Modifier
                .fillMaxWidth()
                .semantics { liveRegion = LiveRegionMode.Assertive }
                .testTag("profileSources.share.error"),
    )
}

/** "See your profile as" (board 15): the owner's preview at a distance. */
private val SEE_AS =
    listOf(
        Triple(PreviewAudience.World, "Someone far away", "World"),
        Triple(PreviewAudience.Nearby, "Someone nearby", "Nearby"),
        Triple(PreviewAudience.Connections, "A connection", "Connections"),
    )

/** The privacy setting "Who sees your city" wins over the City part's stop (as the share sheet says). */
private fun cityNote(share: ProfileShareState): String? =
    when (share.cityLimit) {
        "none" -> "Your privacy settings keep your city to you, whatever you pick here."
        "anyone" -> null
        else -> "Your privacy settings keep your city to connections, whatever you pick here."
    }

/** The labels over the tracks: every stop, alternately above and below so they never run together. */
@Composable
private fun Legend() {
    if (profileLargeText()) {
        // At the largest text sizes eight labels can't share one line: they are listed, closest first.
        Text(
            REACH_ORDER.joinToString(" · ") { if (it == "anyone") "Link" else REACH_WORD.getValue(it) },
            style = SourcesType.secondary.copy(fontWeight = FontWeight.SemiBold),
            textAlign = TextAlign.Center,
            modifier = Modifier.fillMaxWidth().clearAndSetSemantics { },
        )
        return
    }
    Column(Modifier.fillMaxWidth().clearAndSetSemantics { }) {
        listOf(0, 1).forEach { row ->
            if (row == 1) {
                Row(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
                    REACH_ORDER.forEach { _ ->
                        Box(Modifier.weight(1f), contentAlignment = Alignment.Center) {
                            Box(
                                Modifier.size(
                                    12.dp,
                                ).clip(
                                    CircleShape,
                                ).background(PantopusColors.appSurface).border(1.5.dp, PantopusColors.appBorderStrong, CircleShape),
                            )
                        }
                    }
                }
            }
            Row(Modifier.fillMaxWidth()) {
                REACH_ORDER.forEachIndexed { i, stop ->
                    Box(Modifier.weight(1f), contentAlignment = Alignment.Center) {
                        if (i % 2 == row) {
                            Text(
                                if (stop == "anyone") "Link" else REACH_WORD.getValue(stop),
                                style =
                                    SourcesType.caption.copy(
                                        fontSize = 11.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        color = PantopusColors.appTextSecondary,
                                    ),
                                maxLines = 1,
                                softWrap = false,
                                // A label is wider than its stop: it spills over its empty neighbours, the ends inward.
                                modifier =
                                    Modifier.wrapContentWidth(
                                        align =
                                            when (i) {
                                                0 -> Alignment.Start
                                                REACH_ORDER.lastIndex -> Alignment.End
                                                else -> Alignment.CenterHorizontally
                                            },
                                        unbounded = true,
                                    ),
                            )
                        }
                    }
                }
            }
        }
    }
}

/** One part's track: a radio group of the stops it may take; the stops at or inside its setting are filled. */
@Composable
private fun Track(
    part: SharePart,
    label: String,
    note: String?,
    enabled: Boolean,
    onPick: (String) -> Unit,
    /** "Change it" after the note (the city's: "Who sees your city"). */
    onNote: (() -> Unit)? = null,
) {
    val stops = part.stops()
    val current = part.reach
    val at = REACH_ORDER.indexOf(current)
    val line = PantopusColors.appText
    Column(
        Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 14.dp).testTag("profileSources.whoSeesWhat.${part.key}"),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(label, style = SourcesType.title, modifier = Modifier.weight(1f))
            Text(REACH_WORD[current] ?: current, style = SourcesType.link)
        }
        Row(
            Modifier
                .fillMaxWidth()
                .height(48.dp)
                .drawBehind {
                    // The line through the filled stops.
                    if (at > 0) {
                        val step = size.width / REACH_ORDER.size
                        drawLine(
                            line,
                            Offset(step / 2, size.height / 2),
                            Offset(step * at + step / 2, size.height / 2),
                            strokeWidth = 2.dp.toPx(),
                        )
                    }
                }.selectableGroup()
                .semantics { contentDescription = "$label: how far it travels" },
            verticalAlignment = Alignment.CenterVertically,
        ) {
            REACH_ORDER.forEachIndexed { i, stop ->
                val allowed = stop in stops
                val checked = stop == current
                Box(
                    Modifier
                        .weight(1f)
                        .height(48.dp)
                        .then(
                            if (allowed) {
                                Modifier
                                    .selectable(
                                        selected = checked,
                                        enabled = enabled,
                                        role = Role.RadioButton,
                                    ) { if (!checked) onPick(stop) }
                                    .semantics { contentDescription = "${REACH_WORD.getValue(stop)}: ${REACH_DETAIL.getValue(stop)}" }
                                    .testTag("profileSources.whoSeesWhat.${part.key}.$stop")
                            } else {
                                Modifier.clearAndSetSemantics { }
                            },
                        ).alpha(if (enabled) 1f else 0.6f),
                    contentAlignment = Alignment.Center,
                ) {
                    if (allowed) {
                        val dot =
                            if (i <= at) {
                                Modifier.size(14.dp).clip(CircleShape).background(PantopusColors.appText)
                            } else {
                                Modifier.size(
                                    14.dp,
                                ).clip(
                                    CircleShape,
                                ).background(PantopusColors.appSurface).border(1.5.dp, PantopusColors.appBorderStrong, CircleShape)
                            }
                        Box(
                            if (checked) {
                                Modifier.size(
                                    24.dp,
                                ).border(2.dp, PantopusColors.primary600, CircleShape)
                            } else {
                                Modifier.size(24.dp)
                            },
                            contentAlignment = Alignment.Center,
                        ) {
                            Box(dot)
                        }
                    }
                }
            }
        }
        note?.let {
            Text(it, style = SourcesType.caption)
            onNote?.let { open ->
                Text(
                    "Change it",
                    style = SourcesType.link,
                    modifier =
                        Modifier
                            .heightIn(min = 48.dp)
                            .clickable(role = Role.Button, onClick = open)
                            .padding(vertical = 14.dp)
                            .testTag("profileSources.whoSeesWhat.city.change"),
                )
            }
        }
    }
}
