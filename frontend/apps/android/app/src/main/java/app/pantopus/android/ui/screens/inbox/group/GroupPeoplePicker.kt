@file:Suppress("MatchingDeclarationName", "MagicNumber", "PackageNaming", "LongMethod", "LongParameterList", "TooManyFunctions")

package app.pantopus.android.ui.screens.inbox.group

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.core.identity.MadeUpUsername
import app.pantopus.android.core.search.TypedWords
import app.pantopus.android.data.api.models.chats.GroupPersonDto
import app.pantopus.android.ui.components.EmptyState
import app.pantopus.android.ui.components.ErrorState
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.firstTapClosesKeyboard
import app.pantopus.android.ui.components.keepsKeyboard
import app.pantopus.android.ui.screens.calls.initialsOf
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import coil.compose.AsyncImage

/** The people someone may put in a group, as they are read. */
sealed interface GroupPeopleState {
    data object Loading : GroupPeopleState

    data class Loaded(
        val limit: Int,
        val people: List<GroupPersonDto>,
    ) : GroupPeopleState

    data class Failed(
        val message: String,
    ) : GroupPeopleState
}

internal fun peopleCount(count: Int): String = if (count == 1) "1 person" else "$count people"

/** Search over those people, any number of them chosen. [room]: how many more the group can take. */
@Composable
internal fun GroupPeoplePicker(
    state: GroupPeopleState,
    chosen: List<GroupPersonDto>,
    search: String,
    room: Int,
    enabled: Boolean,
    onSearch: (String) -> Unit,
    onToggle: (GroupPersonDto) -> Unit,
    onRetry: () -> Unit,
    modifier: Modifier = Modifier,
    /** Offered to someone who has nobody to add yet. */
    onInvite: (() -> Unit)? = null,
    onSearching: (Boolean) -> Unit = {},
) {
    Column(modifier = modifier) {
        when (state) {
            GroupPeopleState.Loading -> PeopleSkeleton()
            is GroupPeopleState.Failed ->
                ErrorState(headline = "The people you can add didn't load", message = state.message, onRetry = onRetry)
            is GroupPeopleState.Loaded ->
                if (state.people.isEmpty()) {
                    EmptyState(
                        icon = PantopusIcon.Users,
                        headline = "Nobody to add yet",
                        subcopy = "A group is made of your connections and the people in your home. Connect with someone first.",
                        ctaTitle = onInvite?.let { "Invite someone to Pantopus" },
                        onCta = onInvite,
                    )
                } else {
                    ChosenStrip(chosen = chosen, enabled = enabled, onToggle = onToggle)
                    GroupSearchField(value = search, onChange = onSearch, onFocus = onSearching)
                    if (chosen.size >= room) {
                        Text(
                            text = "A group can have up to ${state.limit} people.",
                            fontSize = 12.sp,
                            color = PantopusColors.appTextSecondary,
                            modifier = Modifier.padding(horizontal = Spacing.s4, vertical = Spacing.s1),
                        )
                    }
                    PeopleList(state.people, chosen, search, room, enabled, onToggle)
                }
        }
    }
}

/** One row, there from the start: names added to it never move the list under a finger. */
@Composable
private fun ChosenStrip(
    chosen: List<GroupPersonDto>,
    enabled: Boolean,
    onToggle: (GroupPersonDto) -> Unit,
) {
    Box(modifier = Modifier.fillMaxWidth().height(52.dp), contentAlignment = Alignment.CenterStart) {
        if (chosen.isEmpty()) {
            Text(
                text = "Nobody chosen yet",
                fontSize = 12.sp,
                color = PantopusColors.appTextSecondary,
                modifier = Modifier.padding(horizontal = Spacing.s4),
            )
            return@Box
        }
        val list = rememberLazyListState()
        // Whoever was chosen last is in sight.
        LaunchedEffect(chosen.size) { list.scrollToItem(chosen.lastIndex) }
        LazyRow(
            state = list,
            contentPadding =
                androidx.compose.foundation.layout
                    .PaddingValues(horizontal = Spacing.s4),
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            items(items = chosen, key = { it.id }) { person ->
                Row(
                    modifier =
                        Modifier
                            .heightIn(min = 40.dp)
                            .clip(RoundedCornerShape(Radii.pill))
                            .background(PantopusColors.primary50)
                            .clickable(enabled = enabled, role = Role.Button, onClickLabel = "Take off") { onToggle(person) }
                            .padding(start = Spacing.s3, end = Spacing.s2)
                            .testTag("groupChosen_${person.id}"),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
                ) {
                    Text(
                        text = person.name,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = PantopusColors.primary700,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.widthIn(max = 160.dp),
                    )
                    PantopusIconImage(icon = PantopusIcon.X, contentDescription = null, size = 14.dp, tint = PantopusColors.primary700)
                }
            }
        }
    }
}

/** Finds someone in a list of people by name, as New message's search does. */
@Composable
internal fun GroupSearchField(
    value: String,
    onChange: (String) -> Unit,
    onFocus: (Boolean) -> Unit = {},
) {
    Row(
        modifier =
            Modifier
                .keepsKeyboard()
                .fillMaxWidth()
                .padding(horizontal = Spacing.s4, vertical = Spacing.s1)
                .clip(RoundedCornerShape(Radii.md))
                .background(PantopusColors.appSurfaceSunken)
                .heightIn(min = 44.dp)
                .padding(start = Spacing.s3),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        PantopusIconImage(icon = PantopusIcon.Search, contentDescription = null, size = Radii.xl, tint = PantopusColors.appTextSecondary)
        Box(modifier = Modifier.weight(1f), contentAlignment = Alignment.CenterStart) {
            if (value.isEmpty()) Text(text = "Search by name", fontSize = 14.sp, color = PantopusColors.appTextSecondary)
            BasicTextField(
                value = value,
                onValueChange = { onChange(it.take(100)) },
                textStyle = TextStyle(fontSize = 14.sp, color = PantopusColors.appText),
                cursorBrush = SolidColor(PantopusColors.primary600),
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                // The Search key puts the keyboard away: the results are already showing.
                keyboardActions = KeyboardActions(onSearch = { defaultKeyboardAction(ImeAction.Done) }),
                singleLine = true,
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .onFocusChanged { onFocus(it.isFocused) }
                        .semantics { contentDescription = "Search by name" }
                        .testTag("groupSearch"),
            )
        }
        if (value.isNotEmpty()) {
            Box(
                modifier =
                    Modifier
                        .size(44.dp)
                        .clip(CircleShape)
                        .clickable(role = Role.Button) { onChange("") }
                        .testTag("groupSearchClear"),
                contentAlignment = Alignment.Center,
            ) {
                PantopusIconImage(
                    icon = PantopusIcon.X,
                    contentDescription = "Clear search",
                    size = 14.dp,
                    tint = PantopusColors.appTextSecondary,
                )
            }
        }
    }
}

@Composable
private fun PeopleList(
    people: List<GroupPersonDto>,
    chosen: List<GroupPersonDto>,
    search: String,
    room: Int,
    enabled: Boolean,
    onToggle: (GroupPersonDto) -> Unit,
) {
    val typed = TypedWords(search)
    val shown = remember(people, search) { people.filter { typed.foundIn(it.name, it.username) } }
    val picked = remember(chosen) { chosen.map { it.id }.toSet() }
    if (shown.isEmpty()) {
        Note("Nobody by that name. You can add your connections and the people in your home.")
        return
    }
    // While typing, the first tap on the people below only puts the keyboard away.
    LazyColumn(modifier = Modifier.fillMaxWidth().firstTapClosesKeyboard().testTag("groupPeople")) {
        items(items = shown, key = { it.id }) { person ->
            val on = person.id in picked
            GroupPersonRow(
                name = person.name,
                detail = if (person.inGroup) "In the group" else MadeUpUsername.handle(person.username).orEmpty(),
                avatarUrl = person.avatarUrl,
                modifier =
                    Modifier
                        .toggleable(
                            value = on || person.inGroup,
                            enabled = enabled && !person.inGroup && (on || chosen.size < room),
                            role = Role.Checkbox,
                            onValueChange = { onToggle(person) },
                        ).testTag("groupPerson_${person.id}"),
            ) {
                Tick(on = on, there = person.inGroup)
            }
        }
    }
}

@Composable
private fun Tick(
    on: Boolean,
    there: Boolean,
) {
    val fill =
        when {
            there -> PantopusColors.appSurfaceSunken
            on -> PantopusColors.primary600
            else -> PantopusColors.appSurface
        }
    Box(
        modifier =
            Modifier
                .size(24.dp)
                .clip(CircleShape)
                .background(fill)
                .then(if (on || there) Modifier else Modifier.border(2.dp, PantopusColors.appTextMuted, CircleShape)),
        contentAlignment = Alignment.Center,
    ) {
        if (on || there) {
            PantopusIconImage(
                icon = PantopusIcon.Check,
                contentDescription = null,
                size = 14.dp,
                strokeWidth = 3f,
                tint = if (there) PantopusColors.appTextSecondary else PantopusColors.appTextInverse,
            )
        }
    }
}

/** Someone in a list of a group's people: their face, their name, a line under it, and what [trailing] adds. */
@Composable
internal fun GroupPersonRow(
    name: String,
    detail: String,
    avatarUrl: String?,
    modifier: Modifier = Modifier,
    /** Whose initials the face shows where [name] isn't their name ("You"). */
    faceName: String = name,
    trailing: @Composable RowScope.() -> Unit = {},
) {
    Row(
        modifier = modifier.fillMaxWidth().heightIn(min = 60.dp).padding(horizontal = Spacing.s4, vertical = Spacing.s2),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Box(
            // The name is read right after: its initials say nothing more.
            modifier = Modifier.size(40.dp).clip(CircleShape).background(PantopusColors.primary600).clearAndSetSemantics {},
            contentAlignment = Alignment.Center,
        ) {
            Text(text = initialsOf(faceName), fontSize = 13.sp, fontWeight = FontWeight.Bold, color = PantopusColors.appTextInverse)
            if (!avatarUrl.isNullOrBlank()) {
                AsyncImage(
                    model = avatarUrl,
                    contentDescription = null,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.matchParentSize(),
                )
            }
        }
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = name,
                fontSize = 14.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.appText,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            if (detail.isNotEmpty()) {
                Text(
                    text = detail,
                    fontSize = 12.sp,
                    color = PantopusColors.appTextSecondary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        trailing()
    }
}

/** Group chats go by this mark, in the Messages list and in their own header. */
@Composable
internal fun GroupMark(size: androidx.compose.ui.unit.Dp = 40.dp) {
    Box(modifier = Modifier.size(size).clip(CircleShape).background(PantopusColors.successLight), contentAlignment = Alignment.Center) {
        PantopusIconImage(icon = PantopusIcon.Users, contentDescription = null, size = 20.dp, tint = PantopusColors.success)
    }
}

@Composable
internal fun Note(text: String) {
    Text(
        text = text,
        fontSize = 14.sp,
        color = PantopusColors.appTextSecondary,
        textAlign = TextAlign.Center,
        modifier = Modifier.fillMaxWidth().padding(horizontal = Spacing.s8, vertical = Spacing.s10),
    )
}

@Composable
private fun PeopleSkeleton() {
    Column(modifier = Modifier.padding(Spacing.s4), verticalArrangement = Arrangement.spacedBy(Spacing.s4)) {
        repeat(5) {
            Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s3), verticalAlignment = Alignment.CenterVertically) {
                Shimmer(width = 40.dp, height = 40.dp, cornerRadius = Radii.pill)
                Shimmer(width = 160.dp, height = 14.dp)
            }
        }
    }
}
