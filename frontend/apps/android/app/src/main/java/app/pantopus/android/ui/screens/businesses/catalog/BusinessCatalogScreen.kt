@file:Suppress(
    "PackageNaming",
    "MagicNumber",
    "LongMethod",
    "LongParameterList",
    "TooManyFunctions",
    "ComplexMethod",
)

package app.pantopus.android.ui.screens.businesses.catalog

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.core.LaunchFeatures
import app.pantopus.android.data.orders.capWords
import app.pantopus.android.ui.components.EmptyState
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.Toast
import app.pantopus.android.ui.components.ToastAppearance
import app.pantopus.android.ui.components.toastDurationMillis
import app.pantopus.android.ui.screens.businesses.BusinessAccessNotice
import app.pantopus.android.ui.screens.businesses.catalog.importer.BusinessPosPanel
import app.pantopus.android.ui.screens.businesses.catalog.importer.BusinessPosViewModel
import app.pantopus.android.ui.screens.businesses.catalog.importer.CatalogImportReviewScreen
import app.pantopus.android.ui.screens.businesses.catalog.importer.CatalogImportSheet
import app.pantopus.android.ui.screens.businesses.catalog.importer.CatalogImportViewModel
import app.pantopus.android.ui.screens.businesses.catalog.importer.CatalogPublishedDialog
import app.pantopus.android.ui.screens.businesses.catalog.importer.ImportLane
import app.pantopus.android.ui.screens.businesses.rememberSlowAccessCheck
import app.pantopus.android.ui.screens.shared.content_detail.ContentDetailTopBar
import app.pantopus.android.ui.screens.shared.content_detail.ContentDetailTopBarAction
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.delay

/** Which editor the catalog frame is showing. */
private sealed interface CatalogEditorTarget {
    data object Create : CatalogEditorTarget

    data class Edit(
        val row: BusinessCatalogItemRow,
    ) : CatalogEditorTarget
}

/**
 * A10.7 → Services → "Manage". The owner catalog manager: an in-screen
 * frame of the Business owner dashboard (the same idiom as the existing
 * owner ↔ preview toggle) that lists catalog items in `sort_order` with
 * move-up / move-down reorder, opens the item editor on tap, and archives
 * an item behind a confirm that names it.
 *
 * iOS twin: `Features/Businesses/Catalog/BusinessCatalogView.swift`.
 */
@Composable
fun BusinessCatalogScreen(
    onBack: () -> Unit,
    /** Opens the business's screen that mends why a service can't be booked online: `hours`, `location` or `payouts`. */
    onFixBooking: (fix: String) -> Unit = {},
    viewModel: BusinessCatalogViewModel = hiltViewModel(),
    serviceBooking: ServiceBookingViewModel = hiltViewModel(),
    importer: CatalogImportViewModel = hiltViewModel(),
    pos: BusinessPosViewModel = hiltViewModel(),
    /** Opens the importer with this website filled in (blank: none), from the dashboard's "Import your menu and services". */
    importUrl: String? = null,
) {
    val importing by importer.ui.collectAsStateWithLifecycle()
    val posUi by pos.ui.collectAsStateWithLifecycle()
    val commerce by viewModel.commerce.collectAsStateWithLifecycle()
    val stockWorking by viewModel.stockWorking.collectAsStateWithLifecycle()
    val state by viewModel.state.collectAsStateWithLifecycle()
    val isMutating by viewModel.isMutating.collectAsStateWithLifecycle()
    val toast by viewModel.toast.collectAsStateWithLifecycle()
    val access by viewModel.access.collectAsStateWithLifecycle()
    // A check too slow to go unnoticed counts as no access: its controls go, and the notice says why.
    val isSlowCheck = rememberSlowAccessCheck(access.isChecking)
    val canEditItems = access.canEditItems && !isSlowCheck
    val canManage = access.canManage && !isSlowCheck
    val notice = access.notice ?: "Checking catalog access…".takeIf { isSlowCheck }
    // An open editor or panel names what it lost when the rest of the catalog is still allowed.
    val accessNotice: @Composable (String?) -> Unit = { refusal ->
        (notice ?: refusal.takeUnless { access.isChecking })?.let {
            BusinessAccessNotice(
                message = it,
                canRetry = !access.isChecking,
                onRetry = viewModel::retryAccess,
                testTag = "businessCatalog.accessNotice",
            )
        }
    }

    var editorTarget by remember { mutableStateOf<CatalogEditorTarget?>(null) }
    var showsCategories by remember { mutableStateOf(false) }
    var showsBooking by remember { mutableStateOf(false) }
    var pendingDelete by remember { mutableStateOf<BusinessCatalogItemRow?>(null) }
    var droppingReview by remember { mutableStateOf(false) }
    // An editor's or panel's failed save stays visible while it is open, but not over the list after it closes.
    val closeSubview = {
        editorTarget = null
        showsCategories = false
        viewModel.dismissErrorToast()
    }

    BackHandler {
        when {
            isMutating || importing.review?.publishing == true -> Unit
            importing.review != null -> droppingReview = true
            editorTarget != null || showsCategories -> closeSubview()
            else -> onBack()
        }
    }

    LifecycleResumeEffect(Unit) {
        viewModel.resume()
        onPauseOrDispose { viewModel.pause() }
    }
    LaunchedEffect(toast) {
        if (toast?.kind == BusinessCatalogToastKind.Success) {
            delay(toastDurationMillis(toast?.text.orEmpty(), minimumMillis = 2_000))
            viewModel.dismissToast()
        }
    }

    LaunchedEffect(pos) { pos.synced.collect { viewModel.refresh() } }
    LaunchedEffect(access.canEditItems) {
        if (access.canEditItems) {
            importer.check()
            pos.refresh()
        }
    }
    LaunchedEffect(posUi.returned) {
        if (posUi.returned) {
            importer.open(ImportLane.Pos)
            pos.returnShown()
        }
    }
    var importStarted by rememberSaveable { mutableStateOf(importUrl == null) }
    LaunchedEffect(importing.available) {
        if (importing.available && !importStarted) {
            importStarted = true
            importer.open(ImportLane.Website, importUrl)
        }
    }

    val target = editorTarget
    val review = importing.review
    Box(Modifier.fillMaxSize()) {
        when {
            review != null ->
                CatalogImportReviewScreen(
                    review = review,
                    viewModel = importer,
                    payoutReady = commerce?.payoutReady == true,
                    capText = capWords(commerce?.payAtPickupCapText),
                    onPublished = viewModel::refresh,
                    onBack = { if (!review.publishing) droppingReview = true },
                )
            target != null ->
                BusinessCatalogItemEditor(
                    initialDraft =
                        when (target) {
                            CatalogEditorTarget.Create ->
                                BusinessCatalogItemDraft(orderable = true.takeIf { commerce != null })
                            is CatalogEditorTarget.Edit -> BusinessCatalogItemDraft.from(target.row)
                        },
                    isEditing = target is CatalogEditorTarget.Edit,
                    categories = state.categoryRows,
                    isSaving = isMutating,
                    onClose = closeSubview,
                    onSave = { draft ->
                        when (target) {
                            CatalogEditorTarget.Create ->
                                viewModel.createItem(draft) { ok -> if (ok) editorTarget = null }
                            is CatalogEditorTarget.Edit ->
                                viewModel.updateItem(target.row.id, draft) { ok -> if (ok) editorTarget = null }
                        }
                    },
                    canSave = canEditItems,
                    accessNotice = { accessNotice("You don't have permission to edit catalog items.".takeUnless { canEditItems }) },
                    onOnlineBooking =
                        (target as? CatalogEditorTarget.Edit)
                            ?.row
                            ?.takeIf { LaunchFeatures.publicScheduling && it.canBeBooked }
                            ?.let { row ->
                                {
                                    serviceBooking.open(row.id, row.name)
                                    showsBooking = true
                                }
                            },
                )
            showsCategories ->
                BusinessCatalogCategoriesPanel(
                    categories = state.categoryRows,
                    isSaving = isMutating,
                    onClose = closeSubview,
                    onCreate = { name, done -> viewModel.createCategory(name, done) },
                    onRename = viewModel::renameCategory,
                    onDelete = { id -> viewModel.deleteCategory(id) },
                    errorMessage = toast?.takeIf { it.kind == BusinessCatalogToastKind.Error }?.text,
                    canManage = canManage,
                    accessNotice = { accessNotice("You don't have permission to manage categories.".takeUnless { canManage }) },
                )
            else ->
                CatalogListFrame(
                    state = state,
                    isMutating = isMutating,
                    onBack = onBack,
                    onOpenCategories = ({ showsCategories = true }).takeIf { canManage },
                    onAddItem = ({ editorTarget = CatalogEditorTarget.Create }).takeIf { canEditItems },
                    onEditItem = ({ row: BusinessCatalogItemRow -> editorTarget = CatalogEditorTarget.Edit(row) }).takeIf { canEditItems },
                    onMove = if (canEditItems) viewModel::move else null,
                    onRequestDelete = ({ row: BusinessCatalogItemRow -> pendingDelete = row }).takeIf { canManage },
                    storefront =
                        CatalogStorefrontActions(
                            canImport = importing.available && canEditItems,
                            onImport = importer::open,
                            onImportChoices = importer::openChoices,
                            connected = posUi.connected,
                            stockWorking = stockWorking,
                            onSetInStock = viewModel::setInStock,
                        ).takeIf { (importing.available || commerce != null) && access.canSetStock && !isSlowCheck },
                    onRetry = viewModel::refresh,
                    accessNotice = { accessNotice(null) },
                )
        }
        toast?.let {
            CatalogToast(
                toast = it,
                modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = 88.dp),
            )
        }
    }

    if (showsBooking) {
        ServiceBookingSheet(
            viewModel = serviceBooking,
            onDismiss = { showsBooking = false },
            onSaved = { booking ->
                showsBooking = false
                viewModel.showNotice(
                    booking.note?.takeIf { it.isNotBlank() }
                        ?: if (booking.on) "Customers can book this online." else "Online booking is off.",
                )
                viewModel.refresh()
            },
            onOpened = viewModel::refresh,
            onCopied = { viewModel.showNotice("Link copied.") },
            onFix = { fix ->
                showsBooking = false
                onFixBooking(fix)
            },
        )
    }

    CatalogImportSheet(importing, importer) {
        BusinessPosPanel(viewModel = pos, canManage = canManage, onOpenPayments = { onFixBooking("payouts") })
    }
    importing.published?.let { result ->
        CatalogPublishedDialog(
            result = result,
            onFix = { fix ->
                importer.publishedRead()
                onFixBooking(fix)
            },
            onDone = importer::publishedRead,
        )
    }
    if (droppingReview && importing.review != null) {
        AlertDialog(
            onDismissRequest = { droppingReview = false },
            title = { Text(text = "Leave without publishing?") },
            text = { Text(text = "What we found is dropped. Your catalog stays as it was.") },
            confirmButton = {
                TextButton(onClick = {
                    droppingReview = false
                    importer.drop()
                }) { Text(text = "Leave", color = PantopusColors.error) }
            },
            dismissButton = { TextButton(onClick = { droppingReview = false }) { Text(text = "Keep reviewing") } },
        )
    }

    pendingDelete?.takeIf { canManage }?.let { row ->
        AlertDialog(
            onDismissRequest = { pendingDelete = null },
            title = { Text(text = "Archive item") },
            text = {
                Text(text = "Archive “${row.name}”? It disappears from your page but stays in your records.")
            },
            confirmButton = {
                TextButton(onClick = {
                    pendingDelete = null
                    viewModel.deleteItem(row.id)
                }) {
                    Text(text = "Archive", color = PantopusColors.error)
                }
            },
            dismissButton = {
                TextButton(onClick = { pendingDelete = null }) { Text(text = "Cancel") }
            },
            modifier = Modifier.testTag("businessCatalog.deleteConfirm"),
        )
    }
}

@Composable
private fun CatalogListFrame(
    state: BusinessCatalogUiState,
    isMutating: Boolean,
    onBack: () -> Unit,
    onOpenCategories: (() -> Unit)?,
    onAddItem: (() -> Unit)?,
    onEditItem: ((BusinessCatalogItemRow) -> Unit)?,
    onMove: ((String, BusinessCatalogMoveDirection) -> Unit)?,
    onRequestDelete: ((BusinessCatalogItemRow) -> Unit)?,
    onRetry: () -> Unit,
    /** The importer, the POS line and the stock switches (Wave D); null leaves them out. */
    storefront: CatalogStorefrontActions?,
    accessNotice: @Composable () -> Unit,
) {
    Box(
        modifier =
            Modifier
                .fillMaxSize()
                .background(PantopusColors.appBg)
                .statusBarsPadding()
                .testTag("businessCatalog"),
    ) {
        Column(modifier = Modifier.fillMaxSize()) {
            ContentDetailTopBar(
                title = "Catalog",
                onBack = onBack,
                action =
                    onOpenCategories?.let {
                        ContentDetailTopBarAction(
                            icon = PantopusIcon.FolderPlus,
                            contentDescription = "Manage categories",
                            onClick = it,
                        )
                    },
            )
            Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
                when (state) {
                    BusinessCatalogUiState.Loading -> CatalogLoadingLayout()
                    is BusinessCatalogUiState.Empty ->
                        if (storefront?.canImport == true) {
                            EmptyCatalogWithImport(storefront)
                        } else {
                            EmptyState(
                                icon = PantopusIcon.Tag,
                                headline = "No catalog items yet",
                                subcopy =
                                    if (onAddItem != null) {
                                        "Add the services or products you sell so people can see " +
                                            "what you offer and what it costs."
                                    } else {
                                        "This business hasn't listed anything yet."
                                    },
                                ctaTitle = "Add item".takeIf { onAddItem != null },
                                onCta = onAddItem,
                                tint = PantopusColors.businessBg,
                                accent = PantopusColors.business,
                                modifier = Modifier.testTag("businessCatalog.empty"),
                            )
                        }
                    is BusinessCatalogUiState.Error ->
                        EmptyState(
                            icon = PantopusIcon.AlertCircle,
                            headline = "Couldn't load your catalog",
                            subcopy = state.message,
                            ctaTitle = "Try again",
                            onCta = onRetry,
                            tint = PantopusColors.businessBg,
                            accent = PantopusColors.business,
                            modifier = Modifier.testTag("businessCatalog.error"),
                        )
                    is BusinessCatalogUiState.Loaded ->
                        CatalogList(
                            items = state.content.items,
                            isMutating = isMutating,
                            onEditItem = onEditItem,
                            onMove = onMove,
                            onRequestDelete = onRequestDelete,
                            storefront = storefront,
                        )
                }
            }
        }
        // On the tab bar, or on the strip it leaves while slid away: both already sit below this screen.
        Column(modifier = Modifier.align(Alignment.BottomCenter)) {
            accessNotice()
            onAddItem?.let { CatalogDock(onAddItem = it) }
        }
    }
}

@Composable
private fun CatalogLoadingLayout() {
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .padding(horizontal = Spacing.s4)
                .padding(top = Spacing.s3)
                .testTag("businessCatalog.loading"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        repeat(5) {
            Shimmer(width = 328.dp, height = 66.dp, cornerRadius = Radii.lg)
        }
    }
}

@Composable
private fun CatalogList(
    items: List<BusinessCatalogItemRow>,
    isMutating: Boolean,
    onEditItem: ((BusinessCatalogItemRow) -> Unit)?,
    onMove: ((String, BusinessCatalogMoveDirection) -> Unit)?,
    onRequestDelete: ((BusinessCatalogItemRow) -> Unit)?,
    storefront: CatalogStorefrontActions?,
) {
    LazyColumn(
        modifier = Modifier.fillMaxSize().testTag("businessCatalog.list"),
        contentPadding = PaddingValues(start = Spacing.s4, end = Spacing.s4, top = Spacing.s3, bottom = 96.dp),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        storefront?.let { item(key = "storefront") { CatalogStorefrontHead(it) } }
        itemsIndexed(items, key = { _, row -> row.id }) { index, row ->
            BusinessCatalogItemCard(
                row = row,
                canMoveUp = index > 0 && !isMutating,
                canMoveDown = index < items.size - 1 && !isMutating,
                onEdit = onEditItem?.let { edit -> { edit(row) } },
                onMoveUp = onMove?.let { move -> { move(row.id, BusinessCatalogMoveDirection.Up) } },
                onMoveDown = onMove?.let { move -> { move(row.id, BusinessCatalogMoveDirection.Down) } },
                onDelete = onRequestDelete?.let { archive -> { archive(row) } },
                storefront = storefront,
            )
        }
    }
}

/**
 * One catalog row: reorder chevrons · name + badges + meta · price ·
 * archive. A null action hides its control. Mirrors RN's `catalogCard`.
 */
@Composable
private fun BusinessCatalogItemCard(
    row: BusinessCatalogItemRow,
    canMoveUp: Boolean,
    canMoveDown: Boolean,
    onEdit: (() -> Unit)?,
    onMoveUp: (() -> Unit)?,
    onMoveDown: (() -> Unit)?,
    onDelete: (() -> Unit)?,
    storefront: CatalogStorefrontActions? = null,
) {
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurface)
                .padding(horizontal = 12.dp, vertical = 10.dp)
                .testTag("businessCatalog.item.${row.id}"),
    ) {
        BusinessCatalogItemLine(row, canMoveUp, canMoveDown, onEdit, onMoveUp, onMoveDown, onDelete)
        if (storefront != null && (row.orderable == true || row.syncedBy != null)) CatalogItemStock(row, storefront)
    }
}

@Composable
private fun BusinessCatalogItemLine(
    row: BusinessCatalogItemRow,
    canMoveUp: Boolean,
    canMoveDown: Boolean,
    onEdit: (() -> Unit)?,
    onMoveUp: (() -> Unit)?,
    onMoveDown: (() -> Unit)?,
    onDelete: (() -> Unit)?,
) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        if (onMoveUp != null && onMoveDown != null) {
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                ReorderChevron(
                    icon = PantopusIcon.ChevronUp,
                    enabled = canMoveUp,
                    description = "Move ${row.name} up",
                    testTag = "businessCatalog.moveUp.${row.id}",
                    onClick = onMoveUp,
                )
                ReorderChevron(
                    icon = PantopusIcon.ChevronDown,
                    enabled = canMoveDown,
                    description = "Move ${row.name} down",
                    testTag = "businessCatalog.moveDown.${row.id}",
                    onClick = onMoveDown,
                )
            }
        }
        Row(
            modifier = Modifier.weight(1f).then(if (onEdit != null) Modifier.clickable(onClick = onEdit) else Modifier),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
                ) {
                    Text(
                        text = row.name,
                        color = PantopusColors.appText,
                        fontSize = 13.5.sp,
                        fontWeight = FontWeight.SemiBold,
                        letterSpacing = (-0.1).sp,
                        maxLines = 1,
                    )
                    if (row.kind == BusinessCatalogKind.Donation) {
                        CatalogBadge("Donation", PantopusColors.business, PantopusColors.businessBg)
                    }
                    if (row.isFeatured) {
                        PantopusIconImage(
                            icon = PantopusIcon.Star,
                            contentDescription = "Featured",
                            size = 12.dp,
                            strokeWidth = 2.2f,
                            tint = PantopusColors.warning,
                        )
                    }
                    if (row.taxDeductible) {
                        CatalogBadge("Tax-deductible", PantopusColors.success, PantopusColors.successBg)
                    }
                    if (row.status == BusinessCatalogStatus.Draft) {
                        CatalogBadge("Draft", PantopusColors.warning, PantopusColors.warningBg)
                    }
                }
                Text(text = row.metaLabel, color = PantopusColors.appTextSecondary, fontSize = 11.sp)
                row.categoryName?.takeIf { it.isNotEmpty() }?.let {
                    Text(text = it, color = PantopusColors.appTextMuted, fontSize = 10.5.sp)
                }
            }
            row.priceLabel?.let {
                Text(
                    text = it,
                    color =
                        if (row.kind == BusinessCatalogKind.Donation) {
                            PantopusColors.appTextSecondary
                        } else {
                            PantopusColors.appText
                        },
                    fontSize = 12.5.sp,
                    fontWeight = FontWeight.Bold,
                )
            }
        }
        if (onDelete != null) {
            Box(
                modifier =
                    Modifier
                        .size(32.dp)
                        .clickable(onClick = onDelete)
                        .semantics { contentDescription = "Archive ${row.name}" }
                        .testTag("businessCatalog.delete.${row.id}"),
                contentAlignment = Alignment.Center,
            ) {
                PantopusIconImage(
                    icon = PantopusIcon.Trash2,
                    contentDescription = null,
                    size = 18.dp,
                    strokeWidth = 2f,
                    tint = PantopusColors.error,
                )
            }
        }
    }
}

@Composable
private fun ReorderChevron(
    icon: PantopusIcon,
    enabled: Boolean,
    description: String,
    testTag: String,
    onClick: () -> Unit,
) {
    Box(
        modifier =
            Modifier
                .size(width = 26.dp, height = 20.dp)
                .alpha(if (enabled) 1f else 0.35f)
                .clickable(enabled = enabled, onClick = onClick)
                .semantics { contentDescription = description }
                .testTag(testTag),
        contentAlignment = Alignment.Center,
    ) {
        PantopusIconImage(
            icon = icon,
            contentDescription = null,
            size = 16.dp,
            strokeWidth = 2.2f,
            tint = PantopusColors.appTextSecondary,
        )
    }
}

@Composable
private fun CatalogBadge(
    text: String,
    tint: Color,
    background: Color,
) {
    Box(
        modifier =
            Modifier
                .clip(RoundedCornerShape(Radii.xs))
                .background(background)
                .padding(horizontal = 6.dp, vertical = 1.dp),
    ) {
        Text(text = text, color = tint, fontSize = 9.5.sp, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
private fun CatalogDock(
    onAddItem: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(modifier = modifier.fillMaxWidth().background(PantopusColors.appSurface)) {
        HorizontalDivider(color = PantopusColors.appBorder)
        Row(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 14.dp)
                    .padding(top = 10.dp, bottom = Spacing.s2),
        ) {
            Row(
                modifier =
                    Modifier
                        .weight(1f)
                        .heightIn(min = 44.dp)
                        .clip(RoundedCornerShape(Radii.lg))
                        .background(PantopusColors.business)
                        .clickable(onClick = onAddItem)
                        .semantics { contentDescription = "Add item" }
                        .testTag("businessCatalog.addItem"),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.Center,
            ) {
                PantopusIconImage(
                    icon = PantopusIcon.Plus,
                    contentDescription = null,
                    size = 16.dp,
                    strokeWidth = 2.4f,
                    tint = PantopusColors.appTextInverse,
                )
                Text(
                    text = "Add item",
                    color = PantopusColors.appTextInverse,
                    fontSize = 14.sp,
                    fontWeight = FontWeight.Bold,
                    letterSpacing = (-0.1).sp,
                    modifier = Modifier.padding(start = Spacing.s1),
                )
            }
        }
    }
}

@Composable
private fun CatalogToast(
    toast: BusinessCatalogToast,
    modifier: Modifier = Modifier,
) {
    val background =
        when (toast.kind) {
            BusinessCatalogToastKind.Success -> PantopusColors.success
            BusinessCatalogToastKind.Error -> PantopusColors.error
        }
    Toast(
        text = toast.text,
        appearance =
            ToastAppearance(
                background = background,
                foreground = PantopusColors.appTextInverse,
                textStyle = TextStyle(fontSize = 13.sp),
            ),
        modifier =
            modifier
                .testTag("businessCatalog.toast"),
    )
}
