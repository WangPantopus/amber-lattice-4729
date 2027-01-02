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
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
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
import app.pantopus.android.ui.screens.businesses.catalog.batch.OfferBatchSheet
import app.pantopus.android.ui.screens.businesses.catalog.batch.OfferBatchViewModel
import app.pantopus.android.ui.screens.businesses.catalog.batch.canBeBatch
import app.pantopus.android.ui.screens.businesses.catalog.importer.BusinessPosPanel
import app.pantopus.android.ui.screens.businesses.catalog.importer.BusinessPosViewModel
import app.pantopus.android.ui.screens.businesses.catalog.importer.CatalogImportReviewScreen
import app.pantopus.android.ui.screens.businesses.catalog.importer.CatalogImportSheet
import app.pantopus.android.ui.screens.businesses.catalog.importer.CatalogImportViewModel
import app.pantopus.android.ui.screens.businesses.catalog.importer.CatalogPublishedDialog
import app.pantopus.android.ui.screens.businesses.catalog.importer.ImportLane
import app.pantopus.android.ui.screens.businesses.rememberSlowAccessCheck
import app.pantopus.android.ui.screens.orders.CommerceButton
import app.pantopus.android.ui.screens.orders.CommerceButtonStyle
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

    /** A new item that starts as this one. */
    data class Copy(
        val row: BusinessCatalogItemRow,
    ) : CatalogEditorTarget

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
    batches: OfferBatchViewModel = hiltViewModel(),
    /** Opens the importer with this website filled in (blank: none), from the dashboard's "Import your menu and services". */
    importUrl: String? = null,
    /** The item something else asked for (Insights' "Update … stock"): its editor opens over the list, once. */
    openItemId: String? = null,
) {
    val importing by importer.ui.collectAsStateWithLifecycle()
    val posUi by pos.ui.collectAsStateWithLifecycle()
    val commerce by viewModel.commerce.collectAsStateWithLifecycle()
    val stockWorking by viewModel.stockWorking.collectAsStateWithLifecycle()
    val places by viewModel.places.collectAsStateWithLifecycle()
    val state by viewModel.state.collectAsStateWithLifecycle()
    val isMutating by viewModel.isMutating.collectAsStateWithLifecycle()
    val toast by viewModel.toast.collectAsStateWithLifecycle()
    val countNow by viewModel.countNow.collectAsStateWithLifecycle()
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
    var openedAsked by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(state, canEditItems) {
        val row = (state as? BusinessCatalogUiState.Loaded)?.content?.items?.firstOrNull { it.id == openItemId }
        if (row != null && canEditItems && !openedAsked) {
            openedAsked = true
            editorTarget = CatalogEditorTarget.Edit(row)
        }
    }
    var linkedId by rememberSaveable { mutableStateOf<String?>(null) }
    var showsCategories by remember { mutableStateOf(false) }
    var restocking by remember { mutableStateOf<BusinessCatalogItemRow?>(null) }
    var showsBooking by remember { mutableStateOf(false) }
    var pendingDelete by remember { mutableStateOf<BusinessCatalogItemRow?>(null) }
    var droppingReview by remember { mutableStateOf(false) }
    var filter by remember { mutableStateOf(BusinessCatalogFilter()) }
    val archived by viewModel.archived.collectAsStateWithLifecycle()
    val isUploadingPhoto by viewModel.isUploadingPhoto.collectAsStateWithLifecycle()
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
                            CatalogEditorTarget.Create -> BusinessCatalogItemDraft(isNew = true)
                            is CatalogEditorTarget.Copy -> BusinessCatalogItemDraft.copyOf(target.row)
                            is CatalogEditorTarget.Edit -> BusinessCatalogItemDraft.from(target.row)
                        },
                    // A new item can be ordered from the start only where the business takes orders (as on the web).
                    orderableAtFirst = commerce?.orderingEnabled.takeIf { target == CatalogEditorTarget.Create },
                    isCopy = target is CatalogEditorTarget.Copy,
                    isUploadingPhoto = isUploadingPhoto,
                    onPickPhoto = viewModel::uploadPhoto,
                    places = places,
                    isEditing = target is CatalogEditorTarget.Edit,
                    categories = state.categoryRows,
                    isSaving = isMutating,
                    countNow = countNow?.takeIf { it.itemId == (target as? CatalogEditorTarget.Edit)?.row?.id },
                    onCountTaken = viewModel::countTaken,
                    showsBigItem =
                        access.canPriceShipping &&
                            (target as? CatalogEditorTarget.Edit)?.row?.let { it.ships || it.bigItemCents != null } == true,
                    onClose = closeSubview,
                    onSave = { draft ->
                        when (target) {
                            CatalogEditorTarget.Create, is CatalogEditorTarget.Copy ->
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
                    onOfferBatch = ({ batches.open(null) }).takeIf { canEditItems && commerce != null },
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
                            onCountSize = viewModel::countSize,
                            onRestock = { restocking = it },
                            editsItems = canEditItems,
                            counts =
                                OldCountActions(
                                    waits = commerce?.autoAcceptPrepaid == true && commerce?.prepaidEnabled == true,
                                    onKeep = viewModel::keepCounts,
                                    // Counted by size, its numbers are changed in the item.
                                    onChange =
                                        ({ row: BusinessCatalogItemRow -> editorTarget = CatalogEditorTarget.Edit(row) })
                                            .takeIf { canEditItems },
                                ).takeIf { commerce?.orderingEnabled == true },
                        ).takeIf { (importing.available || commerce != null) && access.canSetStock && !isSlowCheck },
                    onRetry = viewModel::refresh,
                    more =
                        CatalogMoreActions(
                            filter = filter,
                            onFilter = {
                                val opensArchive = it.show == BusinessCatalogFilter.Show.Archived && filter.show != it.show
                                if (opensArchive) viewModel.loadArchived()
                                filter = it
                            },
                            archived = archived,
                            onRetryArchived = viewModel::loadArchived,
                            onCopy =
                                { row: BusinessCatalogItemRow ->
                                    editorTarget = CatalogEditorTarget.Copy(row)
                                }.takeIf { canEditItems },
                            onStatus = if (canEditItems) viewModel::setStatus else null,
                            onLink = commerce?.let { { row: BusinessCatalogItemRow -> linkedId = row.id } },
                            onBatch = commerce?.takeIf { canEditItems }?.let { { row: BusinessCatalogItemRow -> batches.open(row) } },
                            places = places,
                        ),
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

    restocking?.let { row ->
        row.optionCounts?.let { counts ->
            CatalogSizeRestockDialog(row.name, counts, onDismiss = { restocking = null }) { sizes, done ->
                viewModel.restock(row.id, counts.groupId, sizes, done)
            }
        }
    }

    LaunchedEffect(places) { batches.know(places) }
    val ordinary by batches.ordinary.collectAsStateWithLifecycle()
    LaunchedEffect(ordinary) {
        ordinary?.let {
            batches.heard()
            viewModel.showNotice("$it is sold without a batch again.")
            viewModel.refresh()
        }
    }
    OfferBatchSheet(
        viewModel = batches,
        items = (state as? BusinessCatalogUiState.Loaded)?.content?.items.orEmpty(),
        places = places,
        onLink = {
            batches.close()
            viewModel.refresh()
            linkedId = it.id
        },
        onDismiss = {
            batches.close()
            viewModel.refresh()
        },
    )

    (state as? BusinessCatalogUiState.Loaded)?.content?.items?.firstOrNull { it.id == linkedId }?.let { row ->
        CatalogItemLinkSheet(
            row = row,
            pageUrl = commerce?.pageUrl,
            takesOrders = commerce?.orderingEnabled == true,
            onCopied = { viewModel.showNotice("Link copied.") },
            onDismiss = { linkedId = null },
        )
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
                Text(text = "Archive “${row.name}”? It goes off your page. You can put it back from Archived.")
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
    /** "Offer a batch"; null where nobody may, or the business can't take orders here. */
    onOfferBatch: (() -> Unit)?,
    onEditItem: ((BusinessCatalogItemRow) -> Unit)?,
    onMove: ((String, BusinessCatalogMoveDirection) -> Unit)?,
    onRequestDelete: ((BusinessCatalogItemRow) -> Unit)?,
    onRetry: () -> Unit,
    /** The importer, the POS line and the stock switches (Wave D); null leaves them out. */
    storefront: CatalogStorefrontActions?,
    more: CatalogMoreActions,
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
                        if (more.filter.show == BusinessCatalogFilter.Show.Archived) {
                            // An empty catalog may still have archived items to put back.
                            CatalogList(emptyList(), state.categories, isMutating, null, null, null, storefront, more)
                        } else if (storefront?.canImport == true) {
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
                            categories = state.content.categories,
                            isMutating = isMutating,
                            onEditItem = onEditItem,
                            onMove = onMove,
                            onRequestDelete = onRequestDelete,
                            storefront = storefront,
                            more = more,
                        )
                }
            }
        }
        // Everything was archived: the way back to it. A new business has nothing there, and is shown nothing.
        val hasArchived = (more.archived as? BusinessCatalogArchive.Loaded)?.items?.isNotEmpty() == true
        if (state is BusinessCatalogUiState.Empty && hasArchived && more.filter.show != BusinessCatalogFilter.Show.Archived) {
            TextButton(
                onClick = { more.onFilter(more.filter.copy(show = BusinessCatalogFilter.Show.Archived)) },
                modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = 72.dp).testTag("businessCatalog.emptyArchived"),
            ) { Text(text = "See archived items", color = PantopusColors.business) }
        }
        // On the tab bar, or on the strip it leaves while slid away: both already sit below this screen.
        Column(modifier = Modifier.align(Alignment.BottomCenter)) {
            accessNotice()
            onAddItem?.let { CatalogDock(onAddItem = it, onOfferBatch = onOfferBatch) }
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

/** The list, or what was archived, under the search box and the two choices of what to list. */
@Composable
private fun CatalogList(
    items: List<BusinessCatalogItemRow>,
    categories: List<BusinessCatalogCategoryRow>,
    isMutating: Boolean,
    onEditItem: ((BusinessCatalogItemRow) -> Unit)?,
    onMove: ((String, BusinessCatalogMoveDirection) -> Unit)?,
    onRequestDelete: ((BusinessCatalogItemRow) -> Unit)?,
    storefront: CatalogStorefrontActions?,
    more: CatalogMoreActions,
) {
    val filter = more.filter
    val isArchive = filter.show == BusinessCatalogFilter.Show.Archived
    val archivedRows = (more.archived as? BusinessCatalogArchive.Loaded)?.items.orEmpty()
    val source = if (isArchive) archivedRows else items
    val shown = remember(source, filter) { filter.narrowed(source) }
    LazyColumn(
        modifier = Modifier.fillMaxSize().testTag("businessCatalog.list"),
        contentPadding = PaddingValues(start = Spacing.s4, end = Spacing.s4, top = Spacing.s3, bottom = 96.dp),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        if (!isArchive) {
            storefront?.let { item(key = "storefront") { CatalogStorefrontHead(it) } }
            storefront?.counts?.let { counts ->
                val asked = items.filter { it.countIsAsked(counts.waits) }
                if (asked.isNotEmpty()) item(key = "oldCounts") { BusinessCatalogOldCounts(asked, counts, storefront.stockWorking) }
            }
        }
        item(key = "filters") { BusinessCatalogFilterBar(filter, more.onFilter, source.size, categories) }
        when {
            isArchive && more.archived is BusinessCatalogArchive.Loading -> item(key = "loading") { CatalogLoadingRows() }
            isArchive && more.archived is BusinessCatalogArchive.Failed ->
                item(key = "failed") { CatalogNote(more.archived.message, "Try again", more.onRetryArchived) }
            shown.isEmpty() ->
                item(key = "none") {
                    CatalogNote(
                        if (isArchive && archivedRows.isEmpty()) {
                            "Nothing is archived. Items you archive wait here, and you can put them back."
                        } else {
                            "No items match."
                        },
                    )
                }
            isArchive ->
                items(shown, key = { "archived-${it.id}" }) { row ->
                    BusinessCatalogArchivedCard(
                        row = row,
                        onPutBack = more.onStatus?.takeUnless { isMutating }?.let { set -> { set(row, BusinessCatalogStatus.Active) } },
                    )
                }
            else ->
                itemsIndexed(shown, key = { _, row -> row.id }) { index, row ->
                    BusinessCatalogItemCard(
                        row = row,
                        canMoveUp = index > 0 && !isMutating,
                        canMoveDown = index < shown.size - 1 && !isMutating,
                        onEdit = onEditItem?.let { edit -> { edit(row) } },
                        // Only the whole list, in its own order, can be put in another.
                        onMove = onMove?.takeIf { filter.isWhole }?.let { move -> { direction -> move(row.id, direction) } },
                        onCopy = more.onCopy?.let { copy -> { copy(row) } },
                        onStatus = more.onStatus?.let { set -> { status -> set(row, status) } },
                        onLink = more.onLink?.let { open -> { open(row) } },
                        onBatch = more.onBatch?.takeIf { row.batch != null || row.canBeBatch }?.let { open -> { open(row) } },
                        onDelete = onRequestDelete?.let { archive -> { archive(row) } },
                        storefront = storefront,
                        places = more.places,
                    )
                }
        }
    }
}

@Composable
private fun CatalogLoadingRows() {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        repeat(3) { Shimmer(width = 328.dp, height = 66.dp, cornerRadius = Radii.lg) }
    }
}

@Composable
private fun CatalogNote(
    text: String,
    action: String? = null,
    onAction: () -> Unit = {},
) {
    Column(modifier = Modifier.fillMaxWidth().padding(vertical = Spacing.s5), horizontalAlignment = Alignment.CenterHorizontally) {
        Text(text = text, color = PantopusColors.appTextSecondary, fontSize = 13.sp, textAlign = TextAlign.Center)
        action?.let { TextButton(onClick = onAction) { Text(text = it, color = PantopusColors.business) } }
    }
}

@Composable
private fun CatalogDock(
    onAddItem: () -> Unit,
    onOfferBatch: (() -> Unit)?,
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
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            onOfferBatch?.let {
                CommerceButton(
                    "Offer a batch",
                    it,
                    style = CommerceButtonStyle.Outline,
                    minHeight = 44.dp,
                    modifier = Modifier.weight(1f).testTag("businessCatalog.offerBatch"),
                )
            }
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
