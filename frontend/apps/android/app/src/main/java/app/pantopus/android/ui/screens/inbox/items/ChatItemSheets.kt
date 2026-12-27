@file:Suppress("MagicNumber", "PackageNaming", "LongParameterList", "LongMethod")

package app.pantopus.android.ui.screens.inbox.items

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.SelectableDates
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TimePicker
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.material3.rememberTimePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import app.pantopus.android.data.api.models.chats.ChatAskKindDto
import app.pantopus.android.data.api.models.chats.ChatItemActionDto
import app.pantopus.android.data.api.models.chats.ChatItemCardDto
import app.pantopus.android.data.api.models.chats.ChatItemHomeDto
import app.pantopus.android.data.api.models.chats.ChatItemMenuDto
import app.pantopus.android.ui.components.keepsKeyboard
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.delay
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.ZonedDateTime

/** A sheet over the conversation, with its title. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ChatItemSheet(
    title: String,
    tag: String,
    onDismiss: () -> Unit,
    // From a form back to its list.
    onBack: (() -> Unit)? = null,
    content: @Composable () -> Unit,
) {
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        modifier = Modifier.sheetKeyboardRules(),
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = PantopusColors.appSurface,
    ) {
        Column(Modifier.fillMaxWidth().heightIn(min = 240.dp).padding(bottom = Spacing.s4).testTag(tag)) {
            Row(Modifier.padding(horizontal = Spacing.s4).padding(bottom = Spacing.s3), verticalAlignment = Alignment.CenterVertically) {
                onBack?.let { back ->
                    Box(
                        Modifier
                            .size(36.dp)
                            .clip(CircleShape)
                            .clickable(role = Role.Button, onClick = back)
                            .semantics { contentDescription = "Back" },
                        contentAlignment = Alignment.CenterStart,
                    ) {
                        PantopusIconImage(
                            PantopusIcon.ChevronLeft,
                            contentDescription = null,
                            size = 20.dp,
                            tint = PantopusColors.appText,
                        )
                    }
                }
                Text(title, fontSize = 17.sp, fontWeight = FontWeight.Bold, color = PantopusColors.appText)
            }
            content()
        }
    }
}

/** The one thing an answer needs: which home, which business, or another time. */
@Composable
internal fun ChatItemAnswerSheet(
    action: ChatItemActionDto,
    host: ChatItemsHost,
    startsAt: String?,
    isSending: Boolean,
    problem: String?,
    onDismiss: () -> Unit,
    onAnswer: (Map<String, Any>) -> Unit,
) {
    val title =
        when (action.needs) {
            "home" -> "Which address?"
            "business" -> "Recommend a business"
            else -> "Change the time"
        }
    ChatItemSheet(title, "chatItemAnswerSheet", onDismiss) {
        when (action.needs) {
            "home" -> HomeList(host) { onAnswer(mapOf("id" to it.id)) }
            "business" ->
                ItemSearch(host, "Search businesses", "Type a business’s name.", kind = "business", pickLabel = "Recommend") {
                    onAnswer(mapOf("id" to it.id))
                }
            else -> {
                var time by remember { mutableStateOf(startsAt?.let(::zoned) ?: firstGuess()) }
                Column(Modifier.padding(horizontal = Spacing.s4), verticalArrangement = Arrangement.spacedBy(Spacing.s4)) {
                    TimeField("When works for you?", time) { time = it }
                    SubmitButton("Suggest this time", enabled = !isSending) { onAnswer(timeInput("starts_at", time)) }
                }
            }
        }
        problem?.let { Text(it, fontSize = 13.sp, color = PantopusColors.error, modifier = Modifier.padding(Spacing.s4)) }
    }
}

/** "From Pantopus": search over the person's own things, newest first. */
@Composable
internal fun ChatSendItemSheet(
    host: ChatItemsHost,
    asBusinessUserId: String?,
    otherName: String?,
    onDismiss: () -> Unit,
    onPick: (ChatItemCardDto) -> Unit,
) {
    var menu by remember { mutableStateOf<ChatItemMenuDto?>(null) }
    LaunchedEffect(Unit) { menu = host.roomId()?.let { host.viewModel.menu(it, asBusinessUserId) } }
    ChatItemSheet("Send from Pantopus", "chatSendItemSheet", onDismiss) {
        menu?.reason?.let { reason ->
            Text(
                reason,
                fontSize = 14.sp,
                color = PantopusColors.appTextSecondary,
                modifier =
                    Modifier
                        .padding(horizontal = Spacing.s4)
                        .padding(bottom = Spacing.s3)
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(Radii.lg))
                        .background(PantopusColors.appSurfaceSunken)
                        .padding(Spacing.s3),
            )
        }
        ItemSearch(
            host = host,
            prompt = "Search your plans, posts, businesses…",
            emptyText = "Your plans, posts, Moments and listings show here.",
            asBusinessUserId = asBusinessUserId,
            otherName = otherName,
            onPick = onPick,
        )
    }
}

/** "Ask for something": what this person can be asked for, and the few words or the time a request takes. */
@Composable
internal fun ChatAskSheet(
    host: ChatItemsHost,
    asBusinessUserId: String?,
    otherName: String?,
    onDismiss: () -> Unit,
    onSend: (ChatAskKindDto, Map<String, Any>) -> Unit,
) {
    var menu by remember { mutableStateOf<ChatItemMenuDto?>(null) }
    var failed by remember { mutableStateOf(false) }
    var attempt by remember { mutableIntStateOf(0) }
    var chosen by remember { mutableStateOf<ChatAskKindDto?>(null) }
    LaunchedEffect(attempt) {
        failed = false
        menu = host.roomId()?.let { host.viewModel.menu(it, asBusinessUserId) }
        failed = menu == null
    }
    val ask = chosen
    ChatItemSheet(
        ask?.label ?: otherName?.let {
            "Ask $it"
        } ?: "Ask for something",
        "chatAskSheet",
        onDismiss,
        onBack = { chosen = null }.takeIf { ask != null },
    ) {
        val found = menu
        when {
            ask != null -> AskForm(ask, host) { onSend(ask, it) }
            failed -> Retry("We couldn’t load this.") { attempt += 1 }
            found == null -> Loading()
            found.ask.isEmpty() -> Note(found.reason ?: "There’s nothing to ask for in this chat.")
            else ->
                LazyColumn {
                    items(found.ask, key = { it.type }) { kind ->
                        PickRow(
                            title = kind.label,
                            detail = null,
                            tag = "chatAsk_${kind.type}",
                            opens = true,
                            lead = {
                                Box(
                                    Modifier.size(40.dp).clip(RoundedCornerShape(Radii.md)).background(PantopusColors.primary50),
                                    contentAlignment = Alignment.Center,
                                ) {
                                    PantopusIconImage(
                                        chatItemIcon(kind.icon),
                                        contentDescription = null,
                                        size = 19.dp,
                                        tint = PantopusColors.primary600,
                                    )
                                }
                            },
                        ) { chosen = kind }
                    }
                }
        }
    }
}

@Composable
private fun AskForm(
    ask: ChatAskKindDto,
    host: ChatItemsHost,
    onSend: (Map<String, Any>) -> Unit,
) {
    ask.fields.firstOrNull { it.kind == "home" }?.let { field ->
        HomeList(host) { onSend(mapOf(field.key to it.id)) }
        return
    }
    ask.fields.firstOrNull { it.kind == "plan" }?.let { field ->
        ItemSearch(
            host,
            prompt = "Search your plans",
            emptyText = "Plans you host show here.",
            kind = "plan",
        ) { onSend(mapOf(field.key to it.id)) }
        return
    }
    val words = remember(ask.type) { mutableStateMapOf<String, String>() }
    var time by remember(ask.type) { mutableStateOf(firstGuess()) }
    Column(Modifier.padding(horizontal = Spacing.s4), verticalArrangement = Arrangement.spacedBy(Spacing.s4)) {
        ask.about?.let { Text(it, fontSize = 14.sp, color = PantopusColors.appTextSecondary) }
        ask.fields.forEach { field ->
            if (field.kind == "time") {
                TimeField(field.label, time) { time = it }
            } else if (field.kind == "home") {
                Column { HomeList(host, chosen = words[field.key].orEmpty()) { words[field.key] = it.id } }
            } else {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(field.label, fontSize = 15.sp, fontWeight = FontWeight.Medium, color = PantopusColors.appText)
                    TypedBox(words[field.key].orEmpty(), field.placeholder.orEmpty(), "chatAskField_${field.key}") {
                        words[field.key] = it.take(field.max ?: 300)
                    }
                }
            }
        }
        val filled = ask.fields.filter { it.kind != "time" }.all { !words[it.key].isNullOrBlank() }
        SubmitButton(ask.submit, enabled = filled) {
            val fields = mutableMapOf<String, Any>()
            ask.fields.forEach { field ->
                if (field.kind == "time") fields += timeInput(field.key, time) else fields[field.key] = words[field.key].orEmpty()
            }
            onSend(fields)
        }
    }
}

/**
 * Search over the person's own things, and the ones a kind lets anyone find. One the other can't open says so and can't
 * be sent.
 */
@Composable
internal fun ItemSearch(
    host: ChatItemsHost,
    prompt: String,
    emptyText: String,
    kind: String? = null,
    // To invite the other person to, so whether they can open it yet doesn't matter.
    toInvite: Boolean = false,
    pickLabel: String = "Send",
    asBusinessUserId: String? = null,
    otherName: String? = null,
    onPick: (ChatItemCardDto) -> Unit,
) {
    var typed by remember { mutableStateOf("") }
    var cards by remember { mutableStateOf<List<ChatItemCardDto>?>(null) }
    var failed by remember { mutableStateOf(false) }
    var attempt by remember { mutableIntStateOf(0) }
    val search = typed.trim().takeIf { it.isNotEmpty() }
    LaunchedEffect(search, attempt) {
        if (search != null) delay(250)
        // Without the room, nobody can say what the other may open: the list then offers to try again.
        val found = host.roomId()?.let { host.viewModel.mine(it, kind, search, asBusinessUserId, toInvite) }
        failed = found == null
        cards = found
    }
    Column(Modifier.fillMaxWidth()) {
        Box(Modifier.padding(horizontal = Spacing.s4).padding(bottom = Spacing.s2)) {
            TypedBox(typed, prompt, "chatItemSearch", icon = PantopusIcon.Search) { typed = it }
        }
        val found = cards
        when {
            failed -> Retry("We couldn’t load your things.") { attempt += 1 }
            found == null -> Loading()
            found.isEmpty() -> Note(search?.let { "Nothing found for “$it”." } ?: emptyText)
            else ->
                LazyColumn(Modifier.heightIn(max = 460.dp)) {
                    itemsIndexed(found, key = { _, card -> card.ref }) { index, card ->
                        Column {
                            card.group?.takeIf { kind == null && it != found.getOrNull(index - 1)?.group }?.let { Heading(it) }
                            ItemRow(card, otherName, pickLabel) { onPick(card) }
                        }
                    }
                    if (search == null && kind == null) item { Note("These are your newest. Search to find more.") }
                }
        }
    }
}

@Composable
private fun Heading(text: String) {
    Text(
        text,
        fontSize = 13.sp,
        fontWeight = FontWeight.SemiBold,
        color = PantopusColors.appTextSecondary,
        modifier = Modifier.padding(horizontal = Spacing.s4).padding(top = Spacing.s3).semantics { heading() },
    )
}

/** Only the button sends: a row looked at doesn't. */
@Composable
private fun ItemRow(
    card: ChatItemCardDto,
    otherName: String?,
    pickLabel: String,
    onPick: () -> Unit,
) {
    val shut = card.theyCanSee == false
    val line = if (shut) "${otherName ?: "They"} can’t open this" else card.startsAt?.let(::chatItemTime) ?: card.detail ?: card.note
    Row(
        Modifier.fillMaxWidth().padding(horizontal = Spacing.s4, vertical = Spacing.s2),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        ChatItemThumb(card, Modifier.alpha(if (shut) 0.5f else 1f))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                card.title,
                fontSize = 15.sp,
                fontWeight = FontWeight.Medium,
                color = if (shut) PantopusColors.appTextSecondary else PantopusColors.appText,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            line?.let {
                Text(
                    it,
                    fontSize = 13.sp,
                    color = PantopusColors.appTextSecondary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        Box(
            Modifier
                .heightIn(min = 44.dp)
                .clickable(enabled = !shut, onClickLabel = "$pickLabel ${card.title}", role = Role.Button, onClick = onPick)
                .testTag("chatPick_${card.kind}"),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                pickLabel,
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
                color = if (shut) PantopusColors.appTextMuted else PantopusColors.appTextInverse,
                modifier =
                    Modifier
                        .clip(CircleShape)
                        .background(if (shut) PantopusColors.appSurfaceSunken else PantopusColors.primary600)
                        .padding(horizontal = Spacing.s4, vertical = Spacing.s2),
            )
        }
    }
}

@Composable
private fun HomeList(
    host: ChatItemsHost,
    // The one picked, where a button sends it.
    chosen: String? = null,
    onPick: (ChatItemHomeDto) -> Unit,
) {
    var homes by remember { mutableStateOf<List<ChatItemHomeDto>?>(null) }
    var failed by remember { mutableStateOf(false) }
    var attempt by remember { mutableIntStateOf(0) }
    LaunchedEffect(attempt) {
        homes = host.viewModel.homes()
        failed = homes == null
    }
    val found = homes
    when {
        failed -> Retry("We couldn’t load your homes.") { attempt += 1 }
        found == null -> Loading()
        found.isEmpty() -> Note("Add your home in Pantopus first.")
        else ->
            found.forEach { home ->
                PickRow(home.name, home.address.takeIf { it != home.name }, "chatPickHome", chosen = chosen == home.id) { onPick(home) }
            }
    }
}

@Composable
private fun PickRow(
    title: String,
    detail: String?,
    tag: String,
    chosen: Boolean = false,
    // It leads on to a form.
    opens: Boolean = false,
    lead: @Composable () -> Unit = {},
    onClick: () -> Unit,
) {
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(role = Role.Button, onClick = onClick)
            .semantics { if (chosen) selected = true }
            .padding(horizontal = Spacing.s4, vertical = 10.dp)
            .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        lead()
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                title,
                fontSize = 15.sp,
                fontWeight = FontWeight.Medium,
                color = PantopusColors.appText,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            detail?.let {
                Text(
                    it,
                    fontSize = 13.sp,
                    color = PantopusColors.appTextSecondary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        when {
            chosen -> PantopusIconImage(PantopusIcon.Check, contentDescription = null, size = 18.dp, tint = PantopusColors.primary600)
            opens ->
                PantopusIconImage(
                    PantopusIcon.ChevronRight,
                    contentDescription = null,
                    size = 18.dp,
                    tint = PantopusColors.appTextMuted,
                )
        }
    }
}

@Composable
internal fun TypedBox(
    value: String,
    placeholder: String,
    tag: String,
    icon: PantopusIcon? = null,
    onChange: (String) -> Unit,
) {
    val shape = RoundedCornerShape(Radii.lg)
    BasicTextField(
        value = value,
        onValueChange = onChange,
        textStyle = TextStyle(fontSize = 15.sp, color = PantopusColors.appText),
        cursorBrush = SolidColor(PantopusColors.primary600),
        modifier = Modifier.fillMaxWidth().keepsKeyboard().testTag(tag),
        // A search looks for the words as typed.
        keyboardOptions = if (icon != null) KeyboardOptions(autoCorrectEnabled = false) else KeyboardOptions.Default,
        singleLine = icon != null,
        decorationBox = { field ->
            Row(
                Modifier
                    .fillMaxWidth()
                    .clip(shape)
                    .background(if (icon != null) PantopusColors.appSurfaceSunken else PantopusColors.appSurface)
                    .border(1.dp, if (icon != null) PantopusColors.appSurfaceSunken else PantopusColors.appBorderStrong, shape)
                    .padding(Spacing.s3),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
            ) {
                icon?.let { PantopusIconImage(it, contentDescription = null, size = 16.dp, tint = PantopusColors.appTextMuted) }
                Box(Modifier.weight(1f)) {
                    if (value.isEmpty()) Text(placeholder, fontSize = 15.sp, color = PantopusColors.appTextMuted)
                    field()
                }
            }
        },
    )
}

@Composable
private fun SubmitButton(
    label: String,
    enabled: Boolean,
    onClick: () -> Unit,
) {
    Box(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .alpha(if (enabled) 1f else 0.5f)
            .clip(CircleShape)
            .background(PantopusColors.primary600)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .testTag("chatItemSubmit"),
        contentAlignment = Alignment.Center,
    ) { Text(label, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appTextInverse) }
}

/** A day and a time, each opening the system's own picker. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun TimeField(
    label: String,
    value: ZonedDateTime,
    onChange: (ZonedDateTime) -> Unit,
) {
    var picksDay by remember { mutableStateOf(false) }
    var picksTime by remember { mutableStateOf(false) }
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(label, fontSize = 15.sp, fontWeight = FontWeight.Medium, color = PantopusColors.appText)
        val shown = chatItemTime(value.toInstant().toString()).orEmpty()
        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            Chip(shown.substringBeforeLast(", "), "chatItemDay") { picksDay = true }
            Chip(shown.substringAfterLast(", "), "chatItemTime") { picksTime = true }
        }
    }
    if (picksDay) {
        val today = LocalDate.now()
        val state =
            rememberDatePickerState(
                initialSelectedDateMillis = value.toLocalDate().atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli(),
                selectableDates =
                    object : SelectableDates {
                        override fun isSelectableDate(utcTimeMillis: Long): Boolean = !utcDay(utcTimeMillis).isBefore(today)
                    },
            )
        DatePickerDialog(
            onDismissRequest = { picksDay = false },
            confirmButton = {
                TextButton(onClick = {
                    state.selectedDateMillis?.let { onChange(value.with(utcDay(it))) }
                    picksDay = false
                }) { Text("OK") }
            },
        ) { DatePicker(state) }
    }
    if (picksTime) {
        val state = rememberTimePickerState(initialHour = value.hour, initialMinute = value.minute, is24Hour = false)
        Dialog(onDismissRequest = { picksTime = false }) {
            Column(
                Modifier.clip(RoundedCornerShape(Radii.xl)).background(PantopusColors.appSurface).padding(Spacing.s4),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                TimePicker(state)
                TextButton(onClick = {
                    onChange(value.with(LocalTime.of(state.hour, state.minute)))
                    picksTime = false
                }) { Text("OK") }
            }
        }
    }
}

@Composable
private fun Chip(
    text: String,
    tag: String,
    onClick: () -> Unit,
) {
    Text(
        text,
        fontSize = 15.sp,
        color = PantopusColors.appText,
        modifier =
            Modifier
                .clip(RoundedCornerShape(Radii.md))
                .background(PantopusColors.appSurfaceSunken)
                .clickable(role = Role.Button, onClick = onClick)
                .padding(horizontal = Spacing.s3, vertical = 10.dp)
                .testTag(tag),
    )
}

@Composable
private fun Note(text: String) {
    Text(
        text,
        fontSize = 14.sp,
        color = PantopusColors.appTextSecondary,
        textAlign = TextAlign.Center,
        modifier = Modifier.fillMaxWidth().padding(horizontal = Spacing.s4, vertical = Spacing.s6),
    )
}

@Composable
private fun Retry(
    text: String,
    onRetry: () -> Unit,
) {
    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
        Note(text)
        TextButton(onClick = onRetry) { Text("Try again") }
    }
}

@Composable
private fun Loading() {
    Column(Modifier.padding(horizontal = Spacing.s4), verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
        repeat(
            4,
        ) { Box(Modifier.fillMaxWidth().height(44.dp).clip(RoundedCornerShape(Radii.md)).background(PantopusColors.appSurfaceSunken)) }
    }
}

private fun utcDay(millis: Long): LocalDate = Instant.ofEpochMilli(millis).atZone(ZoneOffset.UTC).toLocalDate()

private fun zoned(iso: String): ZonedDateTime? = runCatching { Instant.parse(iso).atZone(ZoneId.systemDefault()) }.getOrNull()

/** Tomorrow evening at six, a fair first guess for something between two people. */
private fun firstGuess(): ZonedDateTime = LocalDate.now().plusDays(1).atTime(18, 0).atZone(ZoneId.systemDefault())

private fun timeInput(
    key: String,
    time: ZonedDateTime,
): Map<String, Any> = mapOf(key to time.toInstant().toString(), "time_zone" to ZoneId.systemDefault().id)
