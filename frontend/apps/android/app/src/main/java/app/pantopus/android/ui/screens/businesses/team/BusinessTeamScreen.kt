@file:Suppress("PackageNaming", "LongMethod", "TooManyFunctions", "MagicNumber")

package app.pantopus.android.ui.screens.businesses.team

import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.core.security.SensitiveClipboard
import app.pantopus.android.data.api.models.businesses.BusinessRolePresetDto
import app.pantopus.android.data.api.models.businesses.BusinessSeatDto
import app.pantopus.android.ui.components.EmptyState
import app.pantopus.android.ui.components.OfflineBannerHost
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.Toast
import app.pantopus.android.ui.components.ToastKind
import app.pantopus.android.ui.components.ToastMessage
import app.pantopus.android.ui.components.closesKeyboardOnTapOrScroll
import app.pantopus.android.ui.screens.shared.content_detail.ContentDetailTopBar
import app.pantopus.android.ui.screens.shared.list_of_rows.GradientPair
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import coil.compose.AsyncImage
import kotlinx.coroutines.delay

/** Test tag on the Business Team list root container. */
const val BUSINESS_TEAM_TAG = "businessTeam.screen"

/** Which modal sheet is presented. */
private sealed interface TeamSheet {
    data object Invite : TeamSheet

    data class ChangeRole(val row: BusinessTeamMemberRow) : TeamSheet

    data class Permissions(val row: BusinessTeamMemberRow) : TeamSheet
}

private fun TeamSheet.isAllowed(
    canInvite: Boolean,
    canManage: Boolean,
): Boolean = if (this == TeamSheet.Invite) canInvite else canManage

/**
 * B2C — owner-side business team & roles management. A faithful clone of
 * the per-home Members screen: a roster grouped into role sections + a
 * pending-invites section, each row with an avatar, name/email, and a role
 * pill, plus an overflow menu (Change role / Manage permissions / Remove)
 * and an invite wizard. Mirrors iOS `BusinessTeamView`.
 */
@Composable
fun BusinessTeamScreen(
    onBack: () -> Unit,
    /** A member's profile, from their photo and name. */
    onOpenProfile: ((String) -> Unit)? = null,
    viewModel: BusinessTeamViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val presets by viewModel.rolePresets.collectAsStateWithLifecycle()
    val online by viewModel.isOnline.collectAsStateWithLifecycle()
    val mutationError by viewModel.mutationError.collectAsStateWithLifecycle()
    val showsPlans by viewModel.showsPlansPermissions.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { viewModel.checkPlansPermissions() }

    var sheet by remember { mutableStateOf<TeamSheet?>(null) }
    var removeTarget by remember { mutableStateOf<BusinessTeamMemberRow?>(null) }
    var cancelTarget by remember { mutableStateOf<BusinessTeamPendingRow?>(null) }
    var transferTarget by remember { mutableStateOf<BusinessTeamMemberRow?>(null) }
    val notice by viewModel.notice.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val inviteLink = remember(context) { InviteLinkHandoff(context) }

    LifecycleResumeEffect(Unit) {
        viewModel.resume()
        onPauseOrDispose { viewModel.pause() }
    }

    val inviteEnabled =
        when (val s = state) {
            is BusinessTeamUiState.Loaded -> s.content.canInvite
            is BusinessTeamUiState.Empty -> s.canInvite
            else -> false
        }
    // A permission revoked while a sheet or confirm was open closes it too: the server would refuse what it offers.
    val manageEnabled = (state as? BusinessTeamUiState.Loaded)?.content?.canManage == true

    Box(modifier = Modifier.fillMaxSize().background(PantopusColors.appBg).testTag(BUSINESS_TEAM_TAG)) {
        Column(Modifier.fillMaxSize()) {
            ContentDetailTopBar(title = "Team", onBack = onBack)
            OfflineBannerHost(isOffline = !online) {
                when (val current = state) {
                    BusinessTeamUiState.Loading -> TeamLoading()
                    is BusinessTeamUiState.Loaded ->
                        TeamLoaded(
                            content = current.content,
                            onOverflowChangeRole = { sheet = TeamSheet.ChangeRole(it) },
                            onOverflowPermissions = { sheet = TeamSheet.Permissions(it) },
                            onOverflowRemove = { removeTarget = it },
                            onOverflowTransfer = { transferTarget = it },
                            onCancelPending = { cancelTarget = it },
                            onOpenProfile = onOpenProfile,
                        )
                    is BusinessTeamUiState.Empty ->
                        EmptyState(
                            icon = PantopusIcon.Users,
                            headline = "No teammates yet",
                            subcopy = "Invite someone to help run your business. You control what each role can see and do.",
                            ctaTitle = if (current.canInvite) "Invite a teammate" else null,
                            onCta = { sheet = TeamSheet.Invite },
                            tint = PantopusColors.businessBg,
                            accent = PantopusColors.business,
                            modifier = Modifier.testTag("businessTeam.empty"),
                        )
                    is BusinessTeamUiState.Error ->
                        EmptyState(
                            icon = PantopusIcon.AlertCircle,
                            headline = "Couldn't load your team",
                            subcopy = current.message,
                            ctaTitle = "Try again",
                            onCta = { viewModel.refresh() },
                            modifier = Modifier.testTag("businessTeam.error"),
                        )
                }
            }
        }

        // Both measure from the top of the tab bar (or its strip), which already sits below this screen; the list's
        // closing space keeps its last row clear of the button.
        if (inviteEnabled) {
            InviteFab(
                onClick = { sheet = TeamSheet.Invite },
                modifier = Modifier.align(Alignment.BottomEnd).padding(Spacing.s4),
            )
        }

        InviteLinkToast(
            handoff = inviteLink,
            modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = 96.dp),
        )
        TeamNotice(
            message = notice,
            onShown = viewModel::noticeShown,
            modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = 96.dp),
        )
    }

    // ─── Sheets ───────────────────────────────────────────────────
    when (val s = sheet?.takeIf { it.isAllowed(canInvite = inviteEnabled, canManage = manageEnabled) }) {
        null -> Unit
        TeamSheet.Invite ->
            InviteTeammateWizardSheet(
                businessId = viewModel.businessId,
                onClose = { seat, link ->
                    sheet = null
                    seat?.let(viewModel::handleInvited)
                    inviteLink.handOff(seat, link)
                },
            )
        is TeamSheet.ChangeRole ->
            ChangeRoleSheet(
                memberName = s.row.name,
                currentRole = s.row.role,
                presets = presets,
                onDismiss = { sheet = null },
                onPick = { preset: BusinessRolePresetDto -> viewModel.changeRole(s.row.userId, preset) },
            )
        is TeamSheet.Permissions ->
            ManagePermissionsSheet(
                memberName = s.row.name,
                loadPermissions = { viewModel.memberPermissions(s.row.userId) },
                toggle = { permission, allowed -> viewModel.togglePermission(s.row.userId, permission, allowed) },
                onDismiss = { sheet = null },
                showsPlans = showsPlans,
            )
    }

    // ─── Confirms ─────────────────────────────────────────────────
    InviteLinkDialog(inviteLink)

    removeTarget?.takeIf { manageEnabled }?.let { row ->
        AlertDialog(
            onDismissRequest = { removeTarget = null },
            title = { Text("Remove member?") },
            text = { Text("${row.name} will lose access to this business. They can be re-invited later.") },
            confirmButton = {
                TextButton(
                    onClick = {
                        viewModel.remove(row.userId)
                        removeTarget = null
                    },
                    modifier = Modifier.testTag("businessTeam_removeConfirm"),
                ) { Text("Remove ${row.name}") }
            },
            dismissButton = { TextButton(onClick = { removeTarget = null }) { Text("Cancel") } },
        )
    }

    TransferOwnershipDialog(
        row = transferTarget,
        onConfirm = { row ->
            transferTarget = null
            viewModel.transferOwnership(row)
        },
        onDismiss = { transferTarget = null },
    )

    cancelTarget?.takeIf { manageEnabled }?.let { row ->
        AlertDialog(
            onDismissRequest = { cancelTarget = null },
            title = { Text("Cancel invite?") },
            text = { Text("The pending invite for ${row.name} will be withdrawn.") },
            confirmButton = {
                TextButton(
                    onClick = {
                        viewModel.cancelInvite(row.seatId)
                        cancelTarget = null
                    },
                    modifier = Modifier.testTag("businessTeam_cancelConfirm"),
                ) { Text("Cancel invite") }
            },
            dismissButton = { TextButton(onClick = { cancelTarget = null }) { Text("Keep invite") } },
        )
    }

    mutationError?.let { message ->
        AlertDialog(
            onDismissRequest = viewModel::mutationErrorShown,
            title = { Text("Couldn't update team") },
            text = { Text(message) },
            confirmButton = { TextButton(onClick = viewModel::mutationErrorShown) { Text("OK") } },
        )
    }
}

/** Says what went through, for a few seconds. */
@Composable
private fun TeamNotice(
    message: String?,
    onShown: () -> Unit,
    modifier: Modifier = Modifier,
) {
    if (message == null) return
    LaunchedEffect(message) {
        delay(4_000)
        onShown()
    }
    Toast(message = ToastMessage(text = message, kind = ToastKind.Success), modifier = modifier.testTag("businessTeam.notice"))
}

/** The word that has to be typed before a business changes hands. */
private const val TRANSFER_WORD = "transfer"

/** Handing the business over can't be undone by the person who does it, so it takes a typed word. */
@Composable
private fun TransferOwnershipDialog(
    /** Who it goes to; null while nobody was picked. */
    row: BusinessTeamMemberRow?,
    onConfirm: (BusinessTeamMemberRow) -> Unit,
    onDismiss: () -> Unit,
) {
    if (row == null) return
    var typed by remember { mutableStateOf("") }
    AlertDialog(
        modifier = Modifier.closesKeyboardOnTapOrScroll(),
        onDismissRequest = onDismiss,
        title = { Text("Make ${row.name} the owner?") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
                Text(
                    "${row.name} will own this business: its payouts, its team and closing it. " +
                        "You stay as an admin, and only they can give it back.",
                )
                PantopusTextField(
                    label = "Type $TRANSFER_WORD to go ahead",
                    value = typed,
                    onValueChange = { typed = it },
                    fieldTestTag = "businessTeam.transfer.word",
                )
            }
        },
        confirmButton = {
            TextButton(
                onClick = { onConfirm(row) },
                enabled = typed.trim().equals(TRANSFER_WORD, ignoreCase = true),
                modifier = Modifier.testTag("businessTeam.transfer.confirm"),
            ) { Text("Transfer") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}

/**
 * Hands the inviter a new teammate's invite link, the only way to join: it is copied and a toast names who to share
 * it with, or, when the copy fails, it is shown to copy by hand.
 */
@Stable
private class InviteLinkHandoff(
    private val context: Context,
) {
    var toast by mutableStateOf<String?>(null)
    var linkToShare by mutableStateOf<String?>(null)

    fun handOff(
        seat: BusinessSeatDto?,
        link: String?,
    ) {
        if (seat == null || link == null) return
        if (SensitiveClipboard.copy(context, "Invite link", link)) {
            val name = listOfNotNull(seat.displayName, seat.inviteEmail).map { it.trim() }.firstOrNull { it.isNotEmpty() } ?: "them"
            toast = "Invite link copied — share it with $name"
        } else {
            linkToShare = link
        }
    }
}

@Composable
private fun InviteLinkToast(
    handoff: InviteLinkHandoff,
    modifier: Modifier,
) {
    val message = handoff.toast ?: return
    LaunchedEffect(message) {
        delay(3_000)
        handoff.toast = null
    }
    Toast(message = ToastMessage(text = message, kind = ToastKind.Success), modifier = modifier.testTag("businessTeam.toast"))
}

@Composable
private fun InviteLinkDialog(handoff: InviteLinkHandoff) {
    val link = handoff.linkToShare ?: return
    AlertDialog(
        onDismissRequest = { handoff.linkToShare = null },
        title = { Text("Share this invite link") },
        text = { SelectionContainer { Text(link, modifier = Modifier.testTag("businessTeam.inviteLink")) } },
        confirmButton = { TextButton(onClick = { handoff.linkToShare = null }) { Text("Done") } },
    )
}

@Composable
private fun TeamLoaded(
    content: BusinessTeamContent,
    onOverflowChangeRole: (BusinessTeamMemberRow) -> Unit,
    onOverflowPermissions: (BusinessTeamMemberRow) -> Unit,
    onOverflowRemove: (BusinessTeamMemberRow) -> Unit,
    onCancelPending: (BusinessTeamPendingRow) -> Unit,
    onOpenProfile: ((String) -> Unit)? = null,
    onOverflowTransfer: ((BusinessTeamMemberRow) -> Unit)? = null,
) {
    Column(
        modifier =
            Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(Spacing.s4),
        verticalArrangement = Arrangement.spacedBy(Spacing.s4),
    ) {
        content.sections.forEach { section ->
            SectionBlock(
                tag = "businessTeam.section.${section.role.wire}",
                title = section.headerTitle,
                count = section.rows.size,
            ) {
                section.rows.forEach { row ->
                    MemberRowCard(
                        row = row,
                        onChangeRole = onOverflowChangeRole,
                        onPermissions = onOverflowPermissions,
                        onRemove = onOverflowRemove,
                        onOpenProfile = onOpenProfile,
                        onTransfer = onOverflowTransfer.takeIf { content.canTransfer },
                    )
                }
            }
        }
        if (content.pending.isNotEmpty()) {
            SectionBlock(
                tag = "businessTeam.pendingSection",
                title = "Pending invites",
                count = content.pending.size,
            ) {
                content.pending.forEach { row ->
                    PendingRowCard(row = row, onCancel = onCancelPending)
                }
            }
        }
        Spacer(Modifier.height(Spacing.s10))
    }
}

@Composable
private fun SectionBlock(
    tag: String,
    title: String,
    count: Int,
    content: @Composable () -> Unit,
) {
    Column(
        modifier = Modifier.fillMaxWidth().testTag(tag),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            Text(
                text = title.uppercase(),
                color = PantopusColors.appTextSecondary,
                fontSize = 10.5.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = 0.8.sp,
                modifier = Modifier.semantics { heading() },
            )
            Text(text = "($count)", style = PantopusTextStyle.caption, color = PantopusColors.appTextMuted)
        }
        content()
    }
}

@Composable
private fun MemberRowCard(
    row: BusinessTeamMemberRow,
    onChangeRole: (BusinessTeamMemberRow) -> Unit,
    onPermissions: (BusinessTeamMemberRow) -> Unit,
    onRemove: (BusinessTeamMemberRow) -> Unit,
    onOpenProfile: ((String) -> Unit)? = null,
    onTransfer: ((BusinessTeamMemberRow) -> Unit)? = null,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
                .padding(Spacing.s3)
                .testTag("businessTeam.row.${row.userId}"),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
        verticalAlignment = Alignment.Top,
    ) {
        // The member's photo and name open their profile; the role menu stays on its own button.
        Row(
            modifier =
                Modifier
                    .weight(1f)
                    .then(
                        onOpenProfile?.let { open ->
                            Modifier.clickable(onClickLabel = "Open profile", role = Role.Button) { open(row.userId) }
                        } ?: Modifier,
                    ),
            horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
            verticalAlignment = Alignment.Top,
        ) {
            TeamAvatar(name = row.name, gradient = row.avatarGradient, imageUrl = row.avatarUrl)
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                NameWithRole(name = row.name, role = row.role)
                row.email?.takeIf { it.isNotEmpty() }?.let { MetaLine(text = it, icon = PantopusIcon.Mail) }
                row.joinedText?.let { MetaLine(text = it, icon = PantopusIcon.Clock) }
            }
        }
        if (row.canManage) {
            OverflowButton(
                row = row,
                onChangeRole = onChangeRole,
                onPermissions = onPermissions,
                onRemove = onRemove,
                onTransfer = onTransfer,
            )
        }
    }
}

@Composable
private fun PendingRowCard(
    row: BusinessTeamPendingRow,
    onCancel: (BusinessTeamPendingRow) -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.warningBg, RoundedCornerShape(Radii.lg))
                .padding(Spacing.s3)
                .testTag("businessTeam.row.${row.seatId}"),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
        verticalAlignment = Alignment.Top,
    ) {
        TeamAvatar(name = row.name, gradient = BusinessTeamAvatarTone.toneFor(row.seatId).gradient, icon = PantopusIcon.Mail)
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            NameWithRole(name = row.name, role = row.role)
            row.email?.takeIf { it.isNotEmpty() }?.let { MetaLine(text = it, icon = PantopusIcon.Mail) }
            row.invitedText?.let { MetaLine(text = it, icon = PantopusIcon.Mailbox) }
        }
        if (row.canManage) {
            Text(
                text = "Cancel",
                style = PantopusTextStyle.caption,
                color = PantopusColors.appTextSecondary,
                fontWeight = FontWeight.SemiBold,
                modifier =
                    Modifier
                        .clip(RoundedCornerShape(Radii.pill))
                        .clickable { onCancel(row) }
                        .padding(horizontal = Spacing.s3, vertical = Spacing.s2)
                        .testTag("businessTeam.pendingCancel.${row.seatId}"),
            )
        }
    }
}

@Composable
private fun OverflowButton(
    row: BusinessTeamMemberRow,
    onChangeRole: (BusinessTeamMemberRow) -> Unit,
    onPermissions: (BusinessTeamMemberRow) -> Unit,
    onRemove: (BusinessTeamMemberRow) -> Unit,
    onTransfer: ((BusinessTeamMemberRow) -> Unit)?,
) {
    var expanded by remember { mutableStateOf(false) }
    Box {
        Box(
            modifier =
                Modifier
                    .size(40.dp)
                    .clip(CircleShape)
                    .clickable { expanded = true }
                    .semantics { contentDescription = "More actions for ${row.name}" }
                    .testTag("businessTeam.overflow"),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(
                icon = PantopusIcon.MoreHorizontal,
                contentDescription = null,
                size = 20.dp,
                tint = PantopusColors.appTextSecondary,
            )
        }
        DropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }) {
            DropdownMenuItem(
                text = { Text("Change role") },
                onClick = {
                    expanded = false
                    onChangeRole(row)
                },
                modifier = Modifier.testTag("businessTeam.changeRole"),
            )
            DropdownMenuItem(
                text = { Text("Manage permissions") },
                onClick = {
                    expanded = false
                    onPermissions(row)
                },
                modifier = Modifier.testTag("businessTeam.managePermissions"),
            )
            onTransfer?.let { transfer ->
                DropdownMenuItem(
                    text = { Text("Make owner") },
                    onClick = {
                        expanded = false
                        transfer(row)
                    },
                    modifier = Modifier.testTag("businessTeam.transfer"),
                )
            }
            DropdownMenuItem(
                text = { Text("Remove from team", color = PantopusColors.error) },
                onClick = {
                    expanded = false
                    onRemove(row)
                },
                modifier = Modifier.testTag("businessTeam.remove"),
            )
        }
    }
}

/** The list shell's large-text step (`LARGE_FONT_SCALE` in ListOfRowsScreen), where Members rows stack their chip. */
private const val LARGE_FONT_SCALE = 1.3f

/**
 * A row's name and role chip, stacked as the per-home Members rows stack theirs. Below the large-text step they share a
 * line, and a long name wraps beside the chip. From that step the chip goes under the name, so the chip is never
 * squeezed into breaking inside its word ("Ad / min" at 200%). The name has no line limit, so none of it is cut off.
 */
@Composable
private fun NameWithRole(
    name: String,
    role: BusinessRole,
) {
    if (LocalDensity.current.fontScale >= LARGE_FONT_SCALE) {
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            RowName(name = name)
            RolePill(role = role)
        }
    } else {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s1)) {
            RowName(name = name, modifier = Modifier.weight(1f, fill = false))
            RolePill(role = role)
        }
    }
}

@Composable
private fun RowName(
    name: String,
    modifier: Modifier = Modifier,
) {
    Text(
        text = name,
        style = PantopusTextStyle.body,
        color = PantopusColors.appText,
        fontWeight = FontWeight.SemiBold,
        modifier = modifier,
    )
}

@Composable
private fun RolePill(role: BusinessRole) {
    val palette = role.palette
    Row(
        modifier =
            Modifier
                .clip(RoundedCornerShape(Radii.pill))
                .background(palette.background)
                .padding(horizontal = Spacing.s2, vertical = 3.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(3.dp),
    ) {
        PantopusIconImage(icon = role.icon, contentDescription = null, size = 11.dp, tint = palette.foreground)
        Text(text = role.label, style = PantopusTextStyle.caption, color = palette.foreground)
    }
}

@Composable
private fun MetaLine(
    text: String,
    icon: PantopusIcon,
) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s1)) {
        PantopusIconImage(icon = icon, contentDescription = null, size = 11.dp, tint = PantopusColors.appTextSecondary)
        // No line limit: Android breaks an email address before its dots, so a one-line cap showed only the part
        // before the first dot at large text, and an invitee's address can need three lines in a pending row.
        Text(text = text, style = PantopusTextStyle.caption, color = PantopusColors.appTextSecondary)
    }
}

@Composable
private fun TeamAvatar(
    name: String,
    gradient: GradientPair,
    icon: PantopusIcon? = null,
    imageUrl: String? = null,
) {
    Box(
        modifier = Modifier.size(40.dp).clip(CircleShape).background(Brush.linearGradient(listOf(gradient.start, gradient.end))),
        contentAlignment = Alignment.Center,
    ) {
        if (icon != null) {
            PantopusIconImage(icon = icon, contentDescription = null, size = 16.dp, tint = PantopusColors.appTextInverse)
        } else {
            Text(text = initials(name), color = PantopusColors.appTextInverse, fontSize = 13.sp, fontWeight = FontWeight.Bold)
        }
        // The member's photo over their initials.
        if (!imageUrl.isNullOrBlank()) {
            AsyncImage(
                model = imageUrl,
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = Modifier.matchParentSize(),
            )
        }
    }
}

private fun initials(name: String): String = name.split(" ").filter { it.isNotEmpty() }.take(2).joinToString("") { it.first().uppercase() }

@Composable
private fun InviteFab(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Box(
        modifier =
            modifier
                .size(52.dp)
                .clip(CircleShape)
                .background(PantopusColors.business)
                .clickable(onClick = onClick)
                .semantics { contentDescription = "Invite teammate" }
                .testTag("businessTeam.inviteBtn"),
        contentAlignment = Alignment.Center,
    ) {
        PantopusIconImage(icon = PantopusIcon.UserPlus, contentDescription = null, size = 22.dp, tint = PantopusColors.appTextInverse)
    }
}

@Composable
private fun TeamLoading() {
    Column(
        modifier = Modifier.fillMaxSize().padding(Spacing.s4).testTag("businessTeam.loading"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s4),
    ) {
        repeat(2) {
            Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                Shimmer(width = 90.dp, height = 12.dp, cornerRadius = Radii.sm)
                repeat(2) {
                    Row(
                        modifier =
                            Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(Radii.lg))
                                .background(PantopusColors.appSurface)
                                .padding(Spacing.s3),
                        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Shimmer(width = 40.dp, height = 40.dp, cornerRadius = Radii.pill)
                        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
                            Shimmer(width = 160.dp, height = 14.dp)
                            Shimmer(width = 120.dp, height = 12.dp)
                        }
                    }
                }
            }
        }
    }
}
