package app.pantopus.android.ui.screens.feed.reinvented.window

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEvent
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.onPreInterceptKeyBeforeSoftKeyboard
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.moments.MomentAuthorDto
import app.pantopus.android.data.api.models.moments.MomentDto
import app.pantopus.android.data.api.models.reinvented.MomentReplyDto
import app.pantopus.android.data.pulse.ReinventedPoint
import app.pantopus.android.ui.components.keepsKeyboard
import app.pantopus.android.ui.screens.feed.pulseReportReasons
import app.pantopus.android.ui.screens.feed.reinvented.ReinventedMapViewModel
import app.pantopus.android.ui.screens.feed.reinvented.after.MomentRepliesUi
import app.pantopus.android.ui.screens.feed.reinvented.after.MomentRepliesViewModel
import app.pantopus.android.ui.screens.moments.components.MomentFace
import app.pantopus.android.ui.screens.moments.components.MomentLayerHold
import app.pantopus.android.ui.screens.moments.components.MomentSignal
import app.pantopus.android.ui.screens.moments.components.MomentSignalBadge
import app.pantopus.android.ui.screens.moments.components.MomentSignalsViewModel
import app.pantopus.android.ui.screens.moments.viewer.MomentsViewerUiState
import app.pantopus.android.ui.screens.moments.viewer.MomentsViewerViewModel
import app.pantopus.android.ui.screens.moments.viewer.ViewerLoad
import app.pantopus.android.ui.screens.moments.viewer.agoLabel
import app.pantopus.android.ui.screens.moments.viewer.earlierLabel
import app.pantopus.android.ui.screens.moments.viewer.leftLabel
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Spacing

/*
 * PHASE-6 section 8, piece O, part 3 on Android's wide window (the iPhone's `ReinventedPostWindowColumn.swift`, #5365, and
 * the web's `MomentColumn.tsx`; what it must reach is `status/IOS-O-ACTIONS.md`): the column of a Moment's window, 360 dp
 * beside the picture where the window has the width, else under it inside the same window, scrolling. Who, where and when;
 * the words; Show on the map (the window closes and the map glides to the ring); More (the viewer's own menu);
 * the five signals; the replies everyone who sees the Moment can read, with a box to add one, where the Moment shows
 * them, else today's private reply to Messages; Seen by on one's own Moment. It follows the Moment the viewer beside it
 * shows and writes through the same view models the viewer and its chips use, so nothing is said twice. A Moment has no
 * Repost and no Send (CONTRACT 8f). Drawn only in the new Pulse's window, which shows only while `pulse_reinvented` is on.
 */

/** The column beside (or under) the picture of a Moment's window. [windowFocus] takes the keys back from a field. */
@Composable
internal fun ReinventedWindowColumn(
    viewer: MomentsViewerViewModel,
    hooks: WindowColumnHooks,
    onOpenProfile: (String, Boolean) -> Unit,
    windowFocus: FocusRequester,
    modifier: Modifier = Modifier,
) {
    val state by viewer.state.collectAsStateWithLifecycle()
    val ring = state.ring?.ring
    val moment = state.moment?.takeIf { it.id == state.brief?.id && state.load is ViewerLoad.Ready }
    // The keyboard comes up over the bottom of the screen: the column's box stays above it.
    val density = LocalDensity.current
    val view = LocalView.current
    val keyboard = WindowInsets.ime.getBottom(density)
    var bottom by remember { mutableFloatStateOf(0f) }
    val lift = if (keyboard > 0) (bottom - (view.rootView.height - keyboard)).coerceAtLeast(0f) else 0f
    Column(
        modifier =
            modifier
                .background(PantopusColors.appSurface)
                .onGloballyPositioned { bottom = it.boundsInWindow().bottom }
                .padding(bottom = with(density) { lift.toDp() })
                .testTag("reinventedPulse.window.column"),
    ) {
        // A business's Moment goes by its name for its own team too.
        if (ring != null) ColumnHeader(state, ring.mine && ring.author.kind != "business", onOpenProfile)
        HorizontalDivider(color = PantopusColors.appBorder)
        if (ring != null && moment != null) {
            val point = ReinventedPoint(moment.latitude ?: ring.latitude, moment.longitude ?: ring.longitude)
            val onMap = !ring.noLocation && !moment.noLocation && (point.latitude != 0.0 || point.longitude != 0.0)
            ColumnBody(
                // A business's team runs its Moment, as in the viewer beside it: only they are told how many watched.
                ColumnInput(
                    viewer,
                    state,
                    moment,
                    ring.mine || moment.viewerCount != null,
                    ring.author.kind == "pantopus",
                    hooks,
                    onOpenProfile,
                    windowFocus,
                ),
                place = point.takeIf { onMap },
            )
        }
    }
}

/** What the column's body reads, bundled so its parts keep readable signatures. */
private data class ColumnInput(
    val viewer: MomentsViewerViewModel,
    val state: MomentsViewerUiState,
    val moment: MomentDto,
    val mine: Boolean,
    val curator: Boolean,
    val hooks: WindowColumnHooks,
    val onOpenProfile: (String, Boolean) -> Unit,
    val windowFocus: FocusRequester,
) {
    val name: String get() = moment.author.firstName ?: moment.author.name ?: "them"

    /** The business its own team answers as (Wave B); null for everyone else, and on a person's Moment. */
    val asBusiness: String?
        get() = (moment.business?.id ?: moment.author.id).takeIf { mine && moment.author.kind == "business" }

    /** A business's Moment shows its replies from the start: the reader may still write to the business alone. */
    fun offersBoth(canReply: Boolean): Boolean = canReply && !mine && moment.author.kind == "business"

    fun replyHint(forEveryone: Boolean): String =
        when {
            asBusiness != null -> "Reply as $name"
            forEveryone -> "Reply for everyone who sees it"
            else -> "Reply to $name…"
        }
}

/** Who, where and when: the face and the name open the profile (none on one's own Moment or the Pantopus account's). */
@Composable
private fun ColumnHeader(
    state: MomentsViewerUiState,
    mine: Boolean,
    onOpenProfile: (String, Boolean) -> Unit,
) {
    val ring = state.ring?.ring ?: return
    val author = ring.author
    val moment = state.moment?.takeIf { it.id == state.brief?.id }
    val place = moment?.placeLabel ?: ring.placeLabel
    val time = if (moment?.earlier == true) earlierLabel(moment.createdAt) else agoLabel(moment?.createdAt ?: state.brief?.createdAt)
    val left = leftLabel(moment?.expiresAt ?: state.brief?.expiresAt).takeIf { state.load != ViewerLoad.Ended }
    val opens = author.opener(mine, onOpenProfile)
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .opening(opens)
                .padding(horizontal = Spacing.s4, vertical = Spacing.s3)
                .semantics(mergeDescendants = true) {}
                .testTag("reinventedPulse.window.author"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        MomentFace(author = author, size = FACE, initialsSize = 12.sp)
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Text(
                text = if (mine) "Your Moment" else author.name ?: author.firstName ?: "",
                color = PantopusColors.appText,
                fontSize = 15.sp,
                fontWeight = FontWeight.SemiBold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                text = listOfNotNull(place, time, left).joinToString(" · "),
                color = PantopusColors.appTextSecondary,
                fontSize = 12.sp,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.testTag("reinventedPulse.window.meta"),
            )
        }
    }
}

/** A face or a name that opens a profile, where there is one to open. */
private fun Modifier.opening(onOpen: (() -> Unit)?): Modifier =
    if (onOpen == null) this else clickable(onClickLabel = "Open profile", role = Role.Button, onClick = onOpen)

private fun MomentAuthorDto.opener(
    mine: Boolean,
    onOpenProfile: (String, Boolean) -> Unit,
): (() -> Unit)? = if (mine || kind == "pantopus" || id.isBlank()) null else ({ onOpenProfile(id, kind == "business") })

@Composable
private fun ColumnScope.ColumnBody(
    input: ColumnInput,
    place: ReinventedPoint?,
) {
    val moment = input.moment
    val replies: MomentRepliesViewModel = hiltViewModel()
    val repliesUi by replies.ui.collectAsStateWithLifecycle()
    val answered = moment.replies
    val shown = answered != null && (repliesUi.shown.takeIf { repliesUi.momentId == moment.id } ?: answered.shown)
    LaunchedEffect(moment.id, shown) { if (shown) replies.open(moment.id) }
    var note by remember(moment.id) { mutableStateOf<String?>(null) }
    Column(
        modifier =
            Modifier
                .weight(1f)
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = Spacing.s4, vertical = Spacing.s3),
        verticalArrangement = Arrangement.spacedBy(Spacing.s4),
    ) {
        val words = if (moment.kind == "text") moment.text else moment.caption
        if (!words.isNullOrBlank()) {
            Text(words, color = PantopusColors.appText, fontSize = 14.sp, modifier = Modifier.testTag("reinventedPulse.window.words"))
        }
        ColumnActions(place, onMore = { input.hooks.more.intValue += 1 })
        if (!input.mine) ColumnSignals(moment, onMessage = { note = it })
        if (input.mine) ColumnSeenBy(input)
        if (shown) ColumnReplies(repliesUi.takeIf { it.momentId == moment.id } ?: MomentRepliesUi(), replies)
        (repliesUi.note?.takeIf { repliesUi.momentId == moment.id } ?: note)?.let {
            Text(it, color = PantopusColors.appTextSecondary, fontSize = 13.sp, modifier = Modifier.testTag("reinventedPulse.window.note"))
        }
    }
    ColumnFoot(input, shown, canReply = shown && answered?.canReply == true, sending = repliesUi.sending, replies = replies)
}

/**
 * The column's foot: a reply for everyone where the Moment shows its replies and the reader may add one; where it shows
 * none, today's private reply to Messages (none on one's own Moment or to the Pantopus account). A business's Moment
 * shows its replies from the start (Wave B), so there the reader picks; its team answers as the business.
 */
@Composable
private fun ColumnFoot(
    input: ColumnInput,
    shown: Boolean,
    canReply: Boolean,
    sending: Boolean,
    replies: MomentRepliesViewModel,
) {
    val moment = input.moment
    var draft by remember(moment.id) { mutableStateOf("") }
    var typing by remember { mutableStateOf(false) }
    // Typing, or words left in the box, holds the Moment still, as the viewer's own reply box does.
    val holds = typing || draft.isNotBlank()
    DisposableEffect(moment.id, holds) {
        if (holds) MomentLayerHold.hold(HOLD, moment.id) else MomentLayerHold.release(HOLD, moment.id)
        onDispose { MomentLayerHold.release(HOLD, moment.id) }
    }
    val offersBoth = input.offersBoth(canReply)
    var privately by remember(moment.id) { mutableStateOf(false) }
    val forEveryone = shown && !(offersBoth && privately)
    val toAuthor = !forEveryone && !input.mine && !input.curator
    if (!canReply && !toAuthor) return
    HorizontalDivider(color = PantopusColors.appBorder)
    if (offersBoth) PrivateReplySwitch(input.name, privately) { privately = !privately }
    ColumnReplyBox(
        draft = draft,
        onDraft = { draft = it.take(if (forEveryone) PUBLIC_MOST else PRIVATE_MOST) },
        placeholder = input.replyHint(forEveryone),
        sending = forEveryone && sending,
        onFocus = { typing = it },
        windowFocus = input.windowFocus,
        onSend = {
            if (forEveryone) {
                replies.send(draft, actingAsBusinessId = input.asBusiness)
                draft = ""
            } else {
                input.viewer.reply(draft) { draft = "" }
            }
        },
    )
}

/** On a business's Moment: the reply goes to everyone who sees it, or to the business's Messages alone. */
@Composable
private fun PrivateReplySwitch(
    name: String,
    privately: Boolean,
    onSwitch: () -> Unit,
) {
    TextButton(onClick = onSwitch, modifier = Modifier.testTag("reinventedPulse.window.replyTo")) {
        Text(if (privately) "Reply for everyone instead" else "Message $name privately instead", fontSize = 13.sp)
    }
}

/** Show on the map (where the Moment has a place) and More. */
@Composable
private fun ColumnActions(
    place: ReinventedPoint?,
    onMore: () -> Unit,
) {
    val map: ReinventedMapViewModel = hiltViewModel()
    Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        if (place != null) {
            ColumnPill(PantopusIcon.MapPin, "Show on the map", "reinventedPulse.window.onMap") {
                ReinventedWindow.dismiss()
                map.flyTo(place)
            }
        }
        ColumnPill(PantopusIcon.MoreHorizontal, "More", "reinventedPulse.window.more", onMore)
    }
}

@Composable
private fun ColumnPill(
    icon: PantopusIcon,
    words: String,
    tag: String,
    onClick: () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .heightIn(min = PILL_TALL)
                .clip(RoundedCornerShape(PILL_TALL / 2))
                .background(PantopusColors.appBg)
                .clickable(role = Role.Button, onClick = onClick)
                .padding(horizontal = Spacing.s3)
                .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        PantopusIconImage(icon = icon, contentDescription = null, size = 16.dp, strokeWidth = 2f, tint = PantopusColors.appText)
        Text(words, color = PantopusColors.appText, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
    }
}

/** The five signals, the one given marked; tapped again, it is taken back (today's `MomentSignalsViewModel`). */
@Composable
private fun ColumnSignals(
    moment: MomentDto,
    onMessage: (String) -> Unit,
) {
    val signals: MomentSignalsViewModel = hiltViewModel()
    val given by signals.given.collectAsStateWithLifecycle()
    val chosen = signals.chosen(given, moment.id, moment.mySignal)
    Row(
        modifier = Modifier.fillMaxWidth().testTag("reinventedPulse.window.signals"),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        MomentSignal.entries.forEach { signal ->
            val on = chosen == signal.wire
            Column(
                modifier =
                    Modifier
                        .weight(1f)
                        .heightIn(min = SIGNAL_TALL)
                        .clip(RoundedCornerShape(SIGNAL_CORNER))
                        .background(if (on) PantopusColors.primary600 else PantopusColors.appBg)
                        .clickable(role = Role.Button) { signals.give(moment.id, moment.mySignal, signal, onMessage) }
                        .padding(vertical = Spacing.s2)
                        .testTag("reinventedPulse.window.signal.${signal.wire}")
                        .clearAndSetSemantics {
                            contentDescription = signal.title
                            role = Role.Button
                            selected = on
                        },
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(Spacing.s1),
            ) {
                val ink = if (on) Color.White else PantopusColors.appText
                PantopusIconImage(icon = signal.icon, contentDescription = null, size = 18.dp, strokeWidth = 2f, tint = ink)
                Text(
                    text = signal.title,
                    color = if (on) Color.White else PantopusColors.appTextSecondary,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

/** On one's own Moment: who watched it, newest first, with their signal or "Replied" (the viewer's `loadViewers`). */
@Composable
private fun ColumnSeenBy(input: ColumnInput) {
    val moment = input.moment
    var asked by remember(moment.id) { mutableStateOf(false) }
    LaunchedEffect(moment.id) {
        input.viewer.loadViewers()
        asked = true
    }
    val read = input.state.viewers.takeIf { asked && !input.state.viewersLoading }
    val count = read?.count ?: moment.viewerCount ?: 0
    Column(modifier = Modifier.testTag("reinventedPulse.window.seenBy"), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        Text(
            text = if (count > 0) "Seen by $count" else "No views yet",
            color = PantopusColors.appText,
            fontSize = 15.sp,
            fontWeight = FontWeight.SemiBold,
        )
        if (read == null && count > 0) Text("Loading…", color = PantopusColors.appTextSecondary, fontSize = 14.sp)
        if (read != null && count > 0 && moment.author.kind == "business") {
            Text("Businesses see how many people watched, never who.", color = PantopusColors.appTextSecondary, fontSize = 14.sp)
        }
        read?.viewers?.forEach { seen ->
            Row(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .opening(seen.user.opener(false, input.onOpenProfile))
                        .padding(vertical = Spacing.s1)
                        .semantics(mergeDescendants = true) {}
                        .testTag("reinventedPulse.window.seenBy.${seen.user.id}"),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
            ) {
                MomentFace(author = seen.user, size = FACE, initialsSize = 12.sp)
                Column(modifier = Modifier.weight(1f)) {
                    Text(seen.user.name ?: seen.user.firstName ?: "", color = PantopusColors.appText, fontSize = 14.sp, maxLines = 1)
                    agoLabel(seen.viewedAt)?.let { Text(it, color = PantopusColors.appTextSecondary, fontSize = 12.sp) }
                }
                MomentSignal.of(seen.signal)?.let { MomentSignalBadge(it) }
                if (seen.replied) Text("Replied", color = PantopusColors.primary600, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
            }
        }
    }
}

/** The replies everyone who sees the Moment can read (CONTRACT 8a), oldest first, 30 a page. */
@Composable
private fun ColumnReplies(
    ui: MomentRepliesUi,
    replies: MomentRepliesViewModel,
) {
    Column(modifier = Modifier.testTag("reinventedPulse.window.replies"), verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
        Text("Replies", color = PantopusColors.appText, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
        if (ui.replies.isEmpty()) {
            Text(if (ui.loading) "Loading…" else "No replies yet.", color = PantopusColors.appTextSecondary, fontSize = 14.sp)
        }
        ui.replies.forEach { reply -> ColumnReply(reply, replies) }
        if (ui.cursor != null) {
            TextButton(
                onClick = { replies.more() },
                enabled = !ui.loading,
                modifier = Modifier.testTag("reinventedPulse.window.replies.more"),
            ) {
                Text(if (ui.loading) "Loading…" else "Show more")
            }
        }
    }
}

@Composable
private fun ColumnReply(
    reply: MomentReplyDto,
    replies: MomentRepliesViewModel,
) {
    var menu by remember { mutableStateOf(false) }
    Row(
        modifier = Modifier.fillMaxWidth().testTag("reinventedPulse.window.reply.${reply.id}"),
        verticalAlignment = Alignment.Top,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        val author = reply.author
        if (author != null) {
            MomentFace(author = author, size = FACE, initialsSize = 12.sp)
        } else {
            Box(Modifier.size(FACE).clip(CircleShape).background(PantopusColors.appBg))
        }
        Column(modifier = Modifier.weight(1f)) {
            Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    text = author?.name?.takeIf { it.isNotBlank() } ?: author?.firstName ?: "Someone",
                    color = PantopusColors.appText,
                    fontSize = 14.sp,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f, fill = false),
                )
                agoLabel(reply.at)?.let { Text(it, color = PantopusColors.appTextSecondary, fontSize = 12.sp) }
            }
            Text(reply.text, color = PantopusColors.appText, fontSize = 14.sp)
        }
        if (reply.canRemove || !reply.mine) {
            Box {
                TextButton(onClick = { menu = true }, modifier = Modifier.testTag("reinventedPulse.window.reply.more.${reply.id}")) {
                    Text("•••", color = PantopusColors.appTextSecondary)
                }
                DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                    if (reply.canRemove) {
                        DropdownMenuItem(text = { Text("Remove") }, onClick = {
                            menu = false
                            replies.remove(reply)
                        })
                    }
                    if (!reply.mine) {
                        pulseReportReasons.forEach { (key, label) ->
                            DropdownMenuItem(text = { Text("Report: $label") }, onClick = {
                                menu = false
                                replies.report(reply, key)
                            })
                        }
                    }
                }
            }
        }
    }
}

/**
 * The box at the column's foot. Escape in it leaves the field first (the words stay; the next Escape closes the window),
 * and the arrow keys move in the words, never to the next Moment.
 */
@OptIn(ExperimentalComposeUiApi::class)
@Suppress("LongParameterList") // The box's own inputs, each read once.
@Composable
private fun ColumnReplyBox(
    draft: String,
    onDraft: (String) -> Unit,
    placeholder: String,
    sending: Boolean,
    onFocus: (Boolean) -> Unit,
    windowFocus: FocusRequester,
    onSend: () -> Unit,
) {
    var focused by remember { mutableStateOf(false) }
    val focusManager = LocalFocusManager.current
    val keyboard = LocalSoftwareKeyboardController.current
    val leaveField: (KeyEvent) -> Boolean = { event ->
        val escape = focused && event.key == Key.Escape
        if (escape && event.type == KeyEventType.KeyDown) {
            keyboard?.hide()
            focusManager.clearFocus(force = true)
            windowFocus.requestFocus()
        }
        escape
    }
    Row(
        modifier = Modifier.fillMaxWidth().padding(horizontal = Spacing.s3, vertical = Spacing.s2),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        BasicTextField(
            value = draft,
            onValueChange = onDraft,
            textStyle = TextStyle(color = PantopusColors.appText, fontSize = 14.sp),
            cursorBrush = SolidColor(PantopusColors.appText),
            maxLines = BOX_LINES,
            modifier =
                Modifier
                    .keepsKeyboard()
                    .weight(1f)
                    .clip(RoundedCornerShape(BOX_CORNER))
                    .background(PantopusColors.appBg)
                    .padding(horizontal = Spacing.s3, vertical = Spacing.s3)
                    .onFocusChanged {
                        focused = it.isFocused
                        onFocus(it.isFocused)
                    }.onPreInterceptKeyBeforeSoftKeyboard(leaveField)
                    .onPreviewKeyEvent(leaveField)
                    .onKeyEvent { it.key == Key.DirectionLeft || it.key == Key.DirectionRight }
                    .testTag("reinventedPulse.window.replyField"),
            decorationBox = { field ->
                Box {
                    if (draft.isEmpty()) Text(placeholder, color = PantopusColors.appTextSecondary, fontSize = 14.sp, maxLines = 1)
                    field()
                }
            },
        )
        TextButton(
            onClick = onSend,
            enabled = draft.isNotBlank() && !sending,
            modifier = Modifier.keepsKeyboard().testTag("reinventedPulse.window.replySend"),
        ) { Text(if (sending) "Sending…" else "Send") }
    }
}

private val FACE = 32.dp
private val PILL_TALL = 36.dp
private val SIGNAL_TALL = 52.dp
private val SIGNAL_CORNER = 12.dp
private val BOX_CORNER = 12.dp
private const val BOX_LINES = 4

/** A reply for everyone (CONTRACT 8a) and today's private reply (the viewer's own limit). */
private const val PUBLIC_MOST = 500
private const val PRIVATE_MOST = 1000

/** The column's reason in [MomentLayerHold]. */
private const val HOLD = "windowColumn"
