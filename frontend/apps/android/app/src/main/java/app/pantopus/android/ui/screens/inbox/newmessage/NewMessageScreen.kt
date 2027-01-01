@file:Suppress("MagicNumber", "PackageNaming", "LongMethod", "CyclomaticComplexMethod", "TooManyFunctions", "LongParameterList")

package app.pantopus.android.ui.screens.inbox.newmessage

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.ui.components.InviteLinks
import app.pantopus.android.ui.components.RefreshOnStoreChange
import app.pantopus.android.ui.components.SearchFailedLine
import app.pantopus.android.ui.components.firstTapClosesKeyboard
import app.pantopus.android.ui.components.keepsKeyboard
import app.pantopus.android.ui.components.shareText
import app.pantopus.android.ui.screens.inbox.group.GroupMark
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import coil.compose.AsyncImage

/**
 * Contact picker for the New Message flow (T6.6b P25). Modal-style
 * top bar (Cancel + title), sticky search bar (the primary
 * affordance), then stacked card-style sections — Connections,
 * Recent, People — each with avatar-first contact rows. Tap a
 * row → emit a [NewMessageDestination] via the VM; the host
 * (RootTabScreen) pops the picker and pushes the chat-conversation
 * route in `person(otherUserId)` mode.
 */
@Composable
fun NewMessageScreen(
    onCancel: () -> Unit,
    onSelect: (NewMessageDestination) -> Unit,
    onInvite: () -> Unit = {},
    // The same picker chooses a co-organizer in Manage train, with its own wording.
    title: String = "New message",
    emptyHeadline: String? = null,
    emptyBody: String? = null,
    // Today's "Send in a chat" lists recent group chats too.
    withGroups: Boolean = false,
    // A Support Train invitation lists only connections (the server takes no one else).
    connectionsOnly: Boolean = false,
    // Messages' own picker: a search that finds nobody offers to invite a business.
    invitesBusinesses: Boolean = false,
    // Messages' own picker: starts a group chat, for those who may (`group_chats`).
    onNewGroup: (() -> Unit)? = null,
    viewModel: NewMessageViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val searchText by viewModel.searchText.collectAsStateWithLifecycle()
    val isSearching by viewModel.isSearching.collectAsStateWithLifecycle()
    val destination by viewModel.destination.collectAsStateWithLifecycle()
    val mayStartGroup by viewModel.mayStartGroup.collectAsStateWithLifecycle()

    LifecycleResumeEffect(Unit) {
        viewModel.includesGroups = withGroups
        viewModel.connectionsOnly = connectionsOnly
        viewModel.load()
        if (onNewGroup != null) viewModel.checkGroups()
        onPauseOrDispose { }
    }
    RefreshOnStoreChange(viewModel::load)

    LaunchedEffect(destination) {
        destination?.let {
            viewModel.consumeDestination()
            onSelect(it)
        }
    }

    Column(
        modifier =
            Modifier
                .fillMaxSize()
                .background(PantopusColors.appBg)
                .testTag("newMessage"),
    ) {
        TopBar(title = title, onCancel = onCancel)
        SearchBar(
            query = searchText,
            isSearching = isSearching,
            onChange = viewModel::updateSearch,
            onClear = viewModel::clearSearch,
        )
        if (onNewGroup != null && mayStartGroup) NewGroupRow(onClick = onNewGroup)
        // While typing, the first tap on the people below only puts the keyboard away.
        Box(modifier = Modifier.fillMaxSize().firstTapClosesKeyboard()) {
            when (val s = state) {
                NewMessageUiState.Loading -> LoadingFrame()
                NewMessageUiState.Empty ->
                    EmptyFrame(
                        headline = emptyHeadline ?: viewModel.emptyHeadline,
                        body = emptyBody ?: viewModel.emptyBody,
                        hints = if (connectionsOnly) emptyList() else viewModel.emptySearchHints,
                        onInvite = onInvite,
                    )
                is NewMessageUiState.Loaded ->
                    LoadedFrame(
                        sections = s.sections,
                        onTap = viewModel::tapRow,
                        isSearching = isSearching,
                        queryLength = searchText.trim().trimStart('@').length,
                        inviteName = searchText.takeIf { invitesBusinesses },
                        onRetrySearch = (viewModel::retrySearch).takeIf { s.searchFailed },
                    )
                NewMessageUiState.SearchFailed ->
                    ErrorFrame(
                        title = "Couldn't search right now",
                        message = "Check your connection and try again.",
                        onRetry = viewModel::retrySearch,
                    )
                is NewMessageUiState.Error ->
                    ErrorFrame(message = s.message, onRetry = viewModel::refresh)
            }
        }
    }
}

@Composable
private fun NewGroupRow(onClick: () -> Unit) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .padding(start = Spacing.s4, end = Spacing.s4, top = Spacing.s3)
                .clip(RoundedCornerShape(Radii.xl))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.xl))
                .clickable(role = Role.Button, onClick = onClick)
                .heightIn(min = 60.dp)
                .padding(horizontal = 14.dp, vertical = Spacing.s2)
                .testTag("newMessageNewGroup"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        GroupMark()
        Column(modifier = Modifier.weight(1f)) {
            Text(text = "New group", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
            Text(text = "Chat with several people at once", fontSize = 12.sp, color = PantopusColors.appTextSecondary)
        }
        PantopusIconImage(icon = PantopusIcon.ChevronRight, contentDescription = null, size = Radii.xl, tint = PantopusColors.appTextMuted)
    }
}

// MARK: - Top bar

@Composable
private fun TopBar(
    title: String,
    onCancel: () -> Unit,
) {
    Box(
        modifier =
            Modifier
                .fillMaxWidth()
                .height(52.dp)
                .background(PantopusColors.appSurface),
    ) {
        Row(
            modifier =
                Modifier
                    .fillMaxSize()
                    .padding(horizontal = Spacing.s3),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                text = "Cancel",
                fontSize = 15.sp,
                fontWeight = FontWeight.Medium,
                color = PantopusColors.primary600,
                modifier =
                    Modifier
                        .padding(horizontal = Spacing.s2)
                        .heightIn(min = 36.dp)
                        .clickable(onClick = onCancel)
                        .testTag("newMessageCancel"),
            )
            Spacer(modifier = Modifier.weight(1f))
            Text(
                text = title,
                fontSize = 16.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.appText,
                modifier =
                    Modifier
                        .semantics { heading() }
                        .testTag("newMessageTitle"),
            )
            Spacer(modifier = Modifier.weight(1f))
            // Spacer matching Cancel's footprint so the title stays centered.
            Box(modifier = Modifier.size(width = 60.dp, height = 36.dp))
        }
        Box(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .height(1.dp)
                    .background(PantopusColors.appBorder)
                    .align(Alignment.BottomCenter),
        )
    }
}

// MARK: - Search bar

@Composable
private fun SearchBar(
    query: String,
    isSearching: Boolean,
    onChange: (String) -> Unit,
    onClear: () -> Unit,
) {
    val hasText = query.isNotEmpty()
    Box(modifier = Modifier.fillMaxWidth().background(PantopusColors.appSurface)) {
        Row(
            modifier =
                Modifier
                    .keepsKeyboard()
                    .fillMaxWidth()
                    .padding(horizontal = Spacing.s4, vertical = Spacing.s3)
                    .clip(RoundedCornerShape(Radii.md))
                    .background(PantopusColors.appSurfaceSunken)
                    .padding(horizontal = Spacing.s3, vertical = 9.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            PantopusIconImage(
                icon = PantopusIcon.Search,
                contentDescription = null,
                size = Radii.xl,
                tint = PantopusColors.appTextSecondary,
            )
            Box(modifier = Modifier.weight(1f)) {
                if (query.isEmpty()) {
                    Text(
                        text = "Search by name, username or area",
                        fontSize = 13.sp,
                        color = PantopusColors.appTextMuted,
                    )
                }
                BasicTextField(
                    value = query,
                    onValueChange = onChange,
                    textStyle =
                        TextStyle(
                            fontSize = 13.sp,
                            color = PantopusColors.appText,
                        ),
                    cursorBrush = SolidColor(PantopusColors.primary600),
                    keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, imeAction = ImeAction.Search),
                    // The keyboard's Search key puts the keyboard away: the results are already showing.
                    keyboardActions = KeyboardActions(onSearch = { defaultKeyboardAction(ImeAction.Done) }),
                    singleLine = true,
                    modifier =
                        Modifier
                            .fillMaxWidth()
                            .testTag("newMessageSearchField"),
                )
            }
            if (isSearching) {
                CircularProgressIndicator(
                    modifier = Modifier.size(16.dp).semantics { contentDescription = "Searching" },
                    color = PantopusColors.primary600,
                    strokeWidth = 2.dp,
                )
            }
            if (hasText) {
                Box(
                    modifier =
                        Modifier
                            .size(20.dp)
                            .clickable(onClick = onClear)
                            .testTag("newMessageSearchClear"),
                    contentAlignment = Alignment.Center,
                ) {
                    PantopusIconImage(
                        icon = PantopusIcon.X,
                        contentDescription = "Clear search",
                        size = 14.dp,
                        tint = PantopusColors.appTextMuted,
                    )
                }
            }
        }
        Box(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .height(1.dp)
                    .background(PantopusColors.appBorder)
                    .align(Alignment.BottomCenter),
        )
    }
}

// MARK: - Frames

@Composable
private fun LoadingFrame() {
    Column(
        modifier =
            Modifier
                .fillMaxSize()
                .padding(horizontal = Spacing.s4, vertical = Spacing.s3)
                .testTag("newMessageLoading"),
        verticalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        repeat(2) {
            SectionSkeleton()
        }
    }
}

@Composable
private fun SectionSkeleton() {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Box(
            modifier =
                Modifier
                    .padding(start = Spacing.s1)
                    .height(11.dp)
                    .size(width = 100.dp, height = 11.dp)
                    .clip(RoundedCornerShape(Radii.xs))
                    .background(PantopusColors.appSurfaceSunken),
        )
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(Radii.xl))
                    .background(PantopusColors.appSurface)
                    .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.xl)),
        ) {
            repeat(3) { idx ->
                Row(
                    modifier =
                        Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 14.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(11.dp),
                ) {
                    Box(
                        modifier =
                            Modifier
                                .size(38.dp)
                                .clip(CircleShape)
                                .background(PantopusColors.appSurfaceSunken),
                    )
                    Column(verticalArrangement = Arrangement.spacedBy(5.dp), modifier = Modifier.weight(1f)) {
                        Box(
                            modifier =
                                Modifier
                                    .size(width = 140.dp, height = 12.dp)
                                    .clip(RoundedCornerShape(Radii.xs))
                                    .background(PantopusColors.appSurfaceSunken),
                        )
                        Box(
                            modifier =
                                Modifier
                                    .size(width = 100.dp, height = 10.dp)
                                    .clip(RoundedCornerShape(Radii.xs))
                                    .background(PantopusColors.appSurfaceSunken),
                        )
                    }
                }
                if (idx < 2) {
                    Box(
                        modifier =
                            Modifier
                                .padding(start = 14.dp)
                                .fillMaxWidth()
                                .height(1.dp)
                                .background(PantopusColors.appBorder.copy(alpha = 0.6f)),
                    )
                }
            }
        }
    }
}

@Composable
private fun EmptyFrame(
    headline: String,
    body: String,
    hints: List<String>,
    onInvite: () -> Unit,
) {
    Column(
        modifier =
            Modifier
                .fillMaxSize()
                .padding(horizontal = Spacing.s8, vertical = Spacing.s8)
                .testTag("newMessageEmpty"),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Box(
            modifier =
                Modifier
                    .size(72.dp)
                    .clip(CircleShape)
                    .background(PantopusColors.primary50),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(
                icon = PantopusIcon.Search,
                contentDescription = null,
                size = 32.dp,
                tint = PantopusColors.primary600,
            )
        }
        Spacer(modifier = Modifier.size(18.dp))
        Text(
            text = headline,
            fontSize = 20.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.appText,
            textAlign = TextAlign.Center,
            modifier = Modifier.semantics { heading() },
        )
        Spacer(modifier = Modifier.size(8.dp))
        Text(
            text = body,
            fontSize = 13.sp,
            color = PantopusColors.appTextSecondary,
            textAlign = TextAlign.Center,
        )
        Spacer(modifier = Modifier.size(24.dp))
        Row(
            horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            hints.forEach { hint -> HintChip(label = hint) }
        }
        Spacer(modifier = Modifier.size(24.dp))
        Row(
            modifier =
                Modifier
                    .clip(RoundedCornerShape(Radii.lg))
                    .background(PantopusColors.appSurface)
                    .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
                    .clickable(onClick = onInvite)
                    .padding(horizontal = Spacing.s5, vertical = Spacing.s3)
                    .testTag("newMessageInvite"),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            PantopusIconImage(
                icon = PantopusIcon.UserPlus,
                contentDescription = null,
                size = 15.dp,
                tint = PantopusColors.appText,
            )
            Text(
                text = "Invite someone to Pantopus",
                fontSize = 13.5.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.appText,
            )
        }
    }
}

@Composable
private fun HintChip(label: String) {
    Row(
        modifier =
            Modifier
                .clip(RoundedCornerShape(Radii.pill))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.pill))
                .padding(horizontal = 10.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        PantopusIconImage(
            icon = PantopusIcon.Search,
            contentDescription = null,
            size = 10.dp,
            tint = PantopusColors.appTextMuted,
        )
        Text(
            text = label,
            fontSize = 11.5.sp,
            fontWeight = FontWeight.Medium,
            color = PantopusColors.appTextStrong,
        )
    }
}

@Composable
private fun LoadedFrame(
    sections: List<NewMessageSection>,
    isSearching: Boolean,
    queryLength: Int,
    inviteName: String?,
    onTap: (NewMessageContactRow) -> Unit,
    /** The people search failed: said under the rows this phone found, with a way to try again. */
    onRetrySearch: (() -> Unit)? = null,
) {
    if (sections.isEmpty()) {
        SearchEmptyState(isSearching, queryLength, inviteName)
        return
    }
    LazyColumn(
        modifier =
            Modifier
                .fillMaxSize()
                .testTag("newMessageContent"),
        contentPadding = PaddingValues(horizontal = Spacing.s4, vertical = Spacing.s3),
        verticalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        items(items = sections, key = { it.id.key }) { section ->
            SectionCard(section = section, onTap = onTap)
        }
        if (onRetrySearch != null) {
            item(key = "searchFailed") { SearchFailedLine(onRetry = onRetrySearch, modifier = Modifier.testTag("newMessageSearchFailed")) }
        }
    }
}

@Composable
private fun SearchEmptyState(
    isSearching: Boolean,
    queryLength: Int,
    inviteName: String?,
) {
    Column(
        modifier =
            Modifier
                .fillMaxSize()
                .padding(top = Spacing.s10)
                .testTag("newMessageNoMatches"),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Top,
    ) {
        Box(
            modifier =
                Modifier
                    .size(56.dp)
                    .clip(CircleShape)
                    .background(PantopusColors.primary50),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(
                icon = PantopusIcon.Search,
                contentDescription = null,
                size = 28.dp,
                tint = PantopusColors.primary600,
            )
        }
        Spacer(modifier = Modifier.size(12.dp))
        Text(
            text =
                when {
                    isSearching -> "Searching…"
                    queryLength < 2 -> "Keep typing"
                    else -> "No matches"
                },
            fontSize = 16.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.appText,
        )
        Spacer(modifier = Modifier.size(6.dp))
        Text(
            text =
                when {
                    isSearching -> "Finding people on Pantopus."
                    queryLength < 2 -> "Enter at least 2 characters to search."
                    else -> "Try a different name, username or area."
                },
            fontSize = 12.5.sp,
            color = PantopusColors.appTextSecondary,
        )
        if (inviteName != null && !isSearching && queryLength >= 2) InviteBusinessLink(name = inviteName)
    }
}

/** "Invite them": the share sheet with the link to "List your business", sent from the customer's own phone. */
@Composable
private fun InviteBusinessLink(name: String) {
    val context = LocalContext.current
    Text(
        text = "Is it a business? Invite them",
        fontSize = 13.5.sp,
        fontWeight = FontWeight.SemiBold,
        color = PantopusColors.business,
        modifier =
            Modifier
                .clickable(role = Role.Button) {
                    context.shareText("${InviteLinks.BUSINESS_INVITE_MESSAGE} ${InviteLinks.businessInviteUrl(name)}", "Invite to Pantopus")
                }.padding(Spacing.s3)
                .testTag("newMessageInviteBusiness"),
    )
}

@Composable
private fun SectionCard(
    section: NewMessageSection,
    onTap: (NewMessageContactRow) -> Unit,
) {
    Column {
        Row(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .padding(start = Spacing.s1, end = Spacing.s1, top = Spacing.s1, bottom = 10.dp)
                    .testTag("newMessageSection_${section.id.key}"),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            Text(
                text = section.label.uppercase(),
                fontSize = 11.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appTextStrong,
            )
            Text(
                text = "(${section.rows.size})",
                fontSize = 11.sp,
                fontWeight = FontWeight.Medium,
                color = PantopusColors.appTextMuted,
            )
        }
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(Radii.xl))
                    .background(PantopusColors.appSurface)
                    .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.xl)),
        ) {
            section.rows.forEachIndexed { index, row ->
                ContactRow(row = row, onTap = onTap)
                if (index < section.rows.size - 1) {
                    Box(
                        modifier =
                            Modifier
                                .padding(start = 14.dp)
                                .fillMaxWidth()
                                .height(1.dp)
                                .background(PantopusColors.appBorder.copy(alpha = 0.6f)),
                    )
                }
            }
        }
    }
}

@Composable
private fun ContactRow(
    row: NewMessageContactRow,
    onTap: (NewMessageContactRow) -> Unit,
) {
    val rowDescription =
        remember(row.id) {
            buildList {
                add(row.name)
                row.locality?.let { add(it) }
                row.sub?.let { add(it) }
                if (row.verified) add("verified")
            }.joinToString(", ")
        }
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clickable { onTap(row) }
                .heightIn(min = 56.dp)
                .padding(horizontal = 14.dp, vertical = 10.dp)
                .semantics { contentDescription = rowDescription }
                .testTag("newMessageRow_${row.userId}"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(11.dp),
    ) {
        AvatarWithBadge(row = row)
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                text = row.name,
                fontSize = 13.5.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.appText,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            row.locality?.let { locality ->
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
                ) {
                    PantopusIconImage(
                        icon = PantopusIcon.MapPin,
                        contentDescription = null,
                        size = 10.dp,
                        tint = PantopusColors.appTextSecondary,
                    )
                    Text(
                        text = locality,
                        fontSize = 11.5.sp,
                        color = PantopusColors.appTextSecondary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
            row.sub?.let { sub ->
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
                ) {
                    row.subIcon?.let { icon ->
                        PantopusIconImage(
                            icon = icon,
                            contentDescription = null,
                            size = 10.dp,
                            tint = PantopusColors.appTextMuted,
                        )
                    }
                    Text(
                        text = sub,
                        fontSize = 11.sp,
                        color = PantopusColors.appTextMuted,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        }
        PantopusIconImage(
            icon = PantopusIcon.ChevronRight,
            contentDescription = null,
            size = Radii.xl,
            tint = PantopusColors.appTextMuted,
        )
    }
}

@Composable
private fun AvatarWithBadge(row: NewMessageContactRow) {
    val badgeColor: Color =
        when (row.identity) {
            NewMessageIdentityBadge.Personal -> PantopusColors.personal
            NewMessageIdentityBadge.Home -> PantopusColors.home
            NewMessageIdentityBadge.Business -> PantopusColors.business
        }
    Box(modifier = Modifier.size(42.dp), contentAlignment = Alignment.BottomEnd) {
        Box(
            modifier =
                Modifier
                    .size(38.dp)
                    .clip(CircleShape)
                    .background(PantopusColors.primary500),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                text = row.initials,
                fontSize = 13.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appTextInverse,
            )
            if (!row.avatarUrl.isNullOrBlank()) {
                AsyncImage(
                    model = row.avatarUrl,
                    contentDescription = null,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.matchParentSize(),
                )
            }
        }
        if (row.verified) {
            Box(
                modifier =
                    Modifier
                        .size(14.dp)
                        .clip(CircleShape)
                        .background(badgeColor)
                        .border(2.dp, PantopusColors.appSurface, CircleShape),
                contentAlignment = Alignment.Center,
            ) {
                PantopusIconImage(
                    icon = PantopusIcon.Check,
                    contentDescription = null,
                    size = Radii.md,
                    strokeWidth = 4f,
                    tint = PantopusColors.appTextInverse,
                )
            }
        }
    }
}

@Composable
private fun ErrorFrame(
    message: String,
    onRetry: () -> Unit,
    title: String = "Couldn't load contacts",
) {
    Column(
        modifier =
            Modifier
                .fillMaxSize()
                .padding(Spacing.s6)
                .testTag("newMessageError"),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        PantopusIconImage(
            icon = PantopusIcon.AlertCircle,
            contentDescription = null,
            size = 40.dp,
            tint = PantopusColors.error,
        )
        Spacer(modifier = Modifier.size(Spacing.s3))
        Text(
            text = title,
            fontSize = 18.sp,
            fontWeight = FontWeight.Bold,
            color = PantopusColors.appText,
        )
        Spacer(modifier = Modifier.size(Spacing.s2))
        Text(
            text = message,
            fontSize = 13.5.sp,
            color = PantopusColors.appTextSecondary,
            textAlign = TextAlign.Center,
        )
        Spacer(modifier = Modifier.size(Spacing.s4))
        Box(
            modifier =
                Modifier
                    .clip(RoundedCornerShape(Radii.pill))
                    .background(PantopusColors.primary600)
                    .clickable(onClick = onRetry)
                    .padding(horizontal = 22.dp)
                    .heightIn(min = 44.dp)
                    .testTag("newMessageRetry"),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                text = "Try again",
                fontSize = 14.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appTextInverse,
            )
        }
    }
}
