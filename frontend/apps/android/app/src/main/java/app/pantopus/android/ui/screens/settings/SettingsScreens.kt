@file:Suppress("MagicNumber", "PackageNaming")

package app.pantopus.android.ui.screens.settings

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.core.app.NotificationManagerCompat
import androidx.fragment.app.FragmentActivity
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.core.security.findFragmentActivity
import app.pantopus.android.ui.components.RefreshOnStoreChange
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.components.ToastHost
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.screens.pennames.PenNameSettingsRow
import app.pantopus.android.ui.screens.plans.teams.PlanTeamsSheet
import app.pantopus.android.ui.screens.shared.grouped_list.GroupedListBanner
import app.pantopus.android.ui.screens.shared.grouped_list.GroupedListCallbacks
import app.pantopus.android.ui.screens.shared.grouped_list.GroupedListScreen
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.Spacing

/**
 * T3.1 Settings index. Thin wrapper around [GroupedListScreen] —
 * the [SettingsIndexViewModel] projects the auth state into chevron
 * rows + status chips and routes taps via `onNavigate`.
 */
@Composable
fun SettingsIndexScreen(
    onClose: () -> Unit = {},
    onNavigate: (SettingsRoute) -> Unit = {},
    viewModel: SettingsIndexViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val refreshing by viewModel.refreshing.collectAsStateWithLifecycle()
    val footer by viewModel.footerCaption.collectAsStateWithLifecycle()
    val navigation by viewModel.navigation.collectAsStateWithLifecycle()
    var confirmSignOut by remember { mutableStateOf(false) }

    LaunchedEffect(Unit) { viewModel.load() }
    RefreshOnStoreChange(viewModel::load)
    LaunchedEffect(navigation) {
        navigation?.let {
            viewModel.consumeNavigation()
            onNavigate(it)
        }
    }

    GroupedListScreen(
        title = viewModel.title,
        state = state,
        refreshing = refreshing,
        onRefresh = viewModel::refresh,
        footerCaption = footer,
        callbacks =
            GroupedListCallbacks(
                onBack = onClose,
                // Log out asks first, as the You screen does.
                onTapRow = { rowId -> if (rowId == "signOut") confirmSignOut = true else viewModel.onRow(rowId) },
                onToggleRow = viewModel::onToggle,
                onRetry = viewModel::refresh,
            ),
    )

    if (confirmSignOut) {
        AlertDialog(
            onDismissRequest = { confirmSignOut = false },
            title = { Text("Sign out of Pantopus?") },
            // Instant Screens contract §7: the sign-out confirmation says the phone's saved copy goes too.
            text = { Text(signOutWords()) },
            modifier = Modifier.testTag("settingsSignOutDialog"),
            confirmButton = {
                TextButton(onClick = {
                    confirmSignOut = false
                    viewModel.onRow("signOut")
                }) {
                    Text("Sign out", color = PantopusColors.error)
                }
            },
            dismissButton = {
                TextButton(onClick = { confirmSignOut = false }) { Text("Cancel") }
            },
        )
    }
}

/**
 * A14.5 Notification & briefing preferences, backed by
 * `GET/PUT /api/hub/preferences`. Toggles / chips / radios flip
 * optimistically and debounce-save; the toast surfaces the save result
 * (and the rollback) exactly like iOS `NotificationSettingsView`.
 */
@Composable
fun NotificationSettingsScreen(
    onBack: () -> Unit = {},
    viewModel: NotificationSettingsViewModel = hiltViewModel(),
) {
    var showsTeams by remember { mutableStateOf(false) }
    if (showsTeams) PlanTeamsSheet({ showsTeams = false })
    val state by viewModel.state.collectAsStateWithLifecycle()
    val refreshing by viewModel.refreshing.collectAsStateWithLifecycle()
    val footer by viewModel.footerCaption.collectAsStateWithLifecycle()
    val toast by viewModel.toast.collectAsStateWithLifecycle()
    val refreshNotice by viewModel.refreshNotice.collectAsStateWithLifecycle()
    val toastController = remember { ToastController() }
    val shownToast by toastController.current.collectAsStateWithLifecycle()
    val context = LocalContext.current
    // The switch lives in the system settings the banner opens, so re-read
    // it whenever the screen comes back to the foreground.
    var notificationsBlocked by remember { mutableStateOf(!context.notificationsAllowed()) }
    val lifecycleOwner = LocalLifecycleOwner.current
    DisposableEffect(lifecycleOwner) {
        val observer =
            LifecycleEventObserver { _, event ->
                if (event == Lifecycle.Event.ON_RESUME) notificationsBlocked = !context.notificationsAllowed()
            }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    LaunchedEffect(Unit) { viewModel.load() }
    RefreshOnStoreChange(viewModel::load)
    LaunchedEffect(toast) {
        toast?.let {
            toastController.show(it)
            viewModel.consumeToast()
        }
    }

    Box(modifier = Modifier.fillMaxSize()) {
        GroupedListScreen(
            title = viewModel.title,
            state = state,
            refreshing = refreshing,
            onRefresh = viewModel::refresh,
            footerCaption = footer,
            refreshNotice = refreshNotice,
            // Parity with iOS `NotificationSettingsViewModel.banner`.
            banner =
                if (notificationsBlocked) {
                    GroupedListBanner(
                        icon = PantopusIcon.BellOff,
                        title = "Notifications are off",
                        subtitle = "Turn them on in Settings to get alerts from Pantopus.",
                        actionLabel = "Open Settings",
                    )
                } else {
                    null
                },
            callbacks =
                GroupedListCallbacks(
                    onBack = onBack,
                    onToggleRow = viewModel::onToggle,
                    onTapRow = { if (it == "sportsTeams") showsTeams = true else viewModel.onTapRow(it) },
                    onSelectRadio = viewModel::onSelectRadio,
                    onSelectChip = viewModel::onSelectChip,
                    onRetry = viewModel::refresh,
                    onTapBanner = { context.openAppNotificationSettings() },
                ),
        )
        // Tag mirrors iOS `NotificationSettingsView`'s
        // `notificationSettingsToast`, which likewise exists only while
        // a toast is up.
        ToastHost(
            controller = toastController,
            modifier =
                if (shownToast != null) {
                    Modifier.testTag(NOTIFICATION_SETTINGS_TOAST_TAG)
                } else {
                    Modifier
                },
        )
    }
}

/** Mirrors iOS `notificationSettingsToast`. */
const val NOTIFICATION_SETTINGS_TOAST_TAG = "notificationSettingsToast"

/** Where the Privacy screen leads, as on iPhone. */
enum class PrivacyLink {
    DataExport,
    PrivacyPolicy,

    /** "How neighbors see you": the name and photo neighbors see are edited in Edit profile (PRF: one editor). */
    EditProfile,

    /** "Businesses that know me" (Wave A, board U1); the row shows only while the server offers the list. */
    BusinessesThatKnowMe,

    /** "Open your wallet", in the delete sheet while money is left there. */
    Wallet,
}

/** A14.7 Privacy preferences (biometric security, search privacy, data rows, delete). */
@Composable
fun PrivacySettingsScreen(
    onBack: () -> Unit = {},
    /** The screens this one leads to; the host opens them. */
    onOpen: (PrivacyLink) -> Unit = {},
    /** Opened from Settings' "Delete account": the page starts at its Delete part. */
    atDelete: Boolean = false,
    viewModel: PrivacySettingsViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val refreshing by viewModel.refreshing.collectAsStateWithLifecycle()
    val refreshNotice by viewModel.refreshNotice.collectAsStateWithLifecycle()
    val banner by viewModel.banner.collectAsStateWithLifecycle()
    val toast by viewModel.toast.collectAsStateWithLifecycle()
    val deleteSheetVisible by viewModel.deleteSheetVisible.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val activity = context.findFragmentActivity()
    val toastController = remember { ToastController() }
    val shownToast by toastController.current.collectAsStateWithLifecycle()

    LifecycleResumeEffect(Unit) {
        viewModel.load()
        onPauseOrDispose { }
    }
    RefreshOnStoreChange(viewModel::load)
    LaunchedEffect(toast) {
        toast?.let {
            toastController.show(it)
            viewModel.consumeToast()
        }
    }

    if (deleteSheetVisible) DeleteAccountSheetHost(viewModel, activity) { onOpen(PrivacyLink.Wallet) }

    Box(modifier = Modifier.fillMaxSize()) {
        GroupedListScreen(
            title = viewModel.title,
            state = state,
            refreshing = refreshing,
            refreshNotice = refreshNotice,
            onRefresh = viewModel::refresh,
            banner = banner,
            header = { PrivacyHeader { onOpen(PrivacyLink.EditProfile) } },
            startAtGroup = PRIVACY_DELETE_GROUP.takeIf { atDelete },
            callbacks =
                GroupedListCallbacks(
                    onBack = onBack,
                    onToggleRow = { rowId, isOn -> viewModel.onToggle(rowId, isOn, activity) },
                    onSelectRadio = viewModel::onRadio,
                    onTapRow = { rowId ->
                        when (rowId) {
                            "appLockOpenSettings" -> context.openAppDetailsSettings()
                            "downloadData" -> onOpen(PrivacyLink.DataExport)
                            "whatWeCollect" -> onOpen(PrivacyLink.PrivacyPolicy)
                            ROW_BUSINESSES_THAT_KNOW_ME -> onOpen(PrivacyLink.BusinessesThatKnowMe)
                            else -> viewModel.onTapRow(rowId)
                        }
                    },
                    onRetry = viewModel::refresh,
                ),
        )
        // Tag mirrors iOS `PrivacyView`'s `privacySettingsToast`
        // identifier, which likewise exists only while a toast is up.
        ToastHost(
            controller = toastController,
            modifier =
                if (shownToast != null) {
                    Modifier.testTag(PRIVACY_SETTINGS_TOAST_TAG)
                } else {
                    Modifier
                },
        )
    }
}

/** Mirrors iOS `privacySettingsToast`. */
const val PRIVACY_SETTINGS_TOAST_TAG = "privacySettingsToast"

private fun Context.notificationsAllowed(): Boolean =
    runCatching { NotificationManagerCompat.from(this).areNotificationsEnabled() }.getOrDefault(true)

private fun Context.openAppDetailsSettings() {
    val intent =
        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
            data = Uri.fromParts("package", packageName, null)
        }
    runCatching { startActivity(intent) }
}

private fun Context.openAppNotificationSettings() {
    runCatching {
        startActivity(
            Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
    }
}

/** The delete sheet over the Privacy screen. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun DeleteAccountSheetHost(
    viewModel: PrivacySettingsViewModel,
    activity: FragmentActivity?,
    onOpenWallet: () -> Unit,
) {
    val deletingAccount by viewModel.deletingAccount.collectAsStateWithLifecycle()
    val deleteAccountError by viewModel.deleteAccountError.collectAsStateWithLifecycle()
    val deletionWaitsForWallet by viewModel.deletionWaitsForWallet.collectAsStateWithLifecycle()
    val organizedLiveTrainCount by viewModel.organizedLiveTrainCount.collectAsStateWithLifecycle()
    val leavingNotices by viewModel.leavingNotices.collectAsStateWithLifecycle()
    ModalBottomSheet(
        modifier = Modifier.sheetKeyboardRules(),
        onDismissRequest = { viewModel.dismissDeleteSheet() },
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = PantopusColors.appSurface,
    ) {
        AccountDeleteSheet(
            isDeleting = deletingAccount,
            errorMessage = deleteAccountError,
            onCancel = { viewModel.dismissDeleteSheet() },
            onConfirm = { viewModel.confirmDeleteAccount(activity) },
            leavingNotices =
                leavingNotices +
                    listOfNotNull(organizedLiveTrainCount.takeIf { it > 0 }?.let(::accountDeleteOrganizerNotice)),
            onOpenWallet =
                {
                    viewModel.dismissDeleteSheet()
                    onOpenWallet()
                }.takeIf { deletionWaitsForWallet },
        )
    }
}

/** Privacy's header: how others see you, and the person's made-up name (made-up names). */
@Composable
private fun PrivacyHeader(onOpenEditProfile: () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
        NeighborsSeeYouRow(onOpen = onOpenEditProfile)
        PenNameSettingsRow()
    }
}
