//
//  BusinessCatalogView.swift
//  Pantopus
//
//  A10.7 → Services → "Manage". The owner catalog manager: an in-screen
//  frame of the Business owner dashboard (same idiom as the existing
//  owner ↔ preview toggle) that lists catalog items in `sort_order` with
//  move-up / move-down reorder, opens the item editor sheet on tap, and
//  archives an item behind a confirm that names it. On a big screen the
//  editor opens beside the list.
//
//  Android twin: `ui/screens/businesses/catalog/BusinessCatalogScreen.kt`.
//

import SwiftUI

/// Owner catalog manager frame.
@MainActor
public struct BusinessCatalogView: View {
    @State var viewModel: BusinessCatalogViewModel
    @State private var editorTarget: BusinessCatalogEditorTarget?
    /// The item open beside the list, on a big screen. Elsewhere it opens in a sheet (`editorTarget`).
    @State private var form = BesideForm<BusinessCatalogEditorTarget>()
    /// Why the item open beside the list wasn't saved. (`mutationError` is the list's too: a move, an archive.)
    @State private var besideError: String?
    @State private var showsCategories = false
    @State private var pendingDelete: BusinessCatalogItemRow?
    @State private var isImporting = false
    /// Whose link and code are open.
    @State private var linked: BusinessCatalogItemRow?
    /// "Offer a batch" is open (`+Batch`).
    @State var batching: OfferBatchTarget?
    /// The item whose sizes are asked for, in place of its switch.
    @State var restocking: BusinessCatalogItemRow?
    @State var filter = BusinessCatalogFilter()
    /// The item Insights' "Update … stock" asked for: its editor opens over the list, once.
    @State private var asked: String?

    private let onBack: @MainActor () -> Void
    /// Where the address and hours are, and payouts: what an import can find still missing.
    private let onOpenLocations: (@MainActor () -> Void)?
    private let onOpenPayments: (@MainActor () -> Void)?
    /// Where its page's phone and website are.
    private let onEditPage: (@MainActor () -> Void)?

    /// Drawn as Business Mode's Catalog · Items & stock (2026-12-20): the tab's header replaces the bar; its action stays.
    private let embedded: Bool
    let rights: BusinessCatalogRights
    /// Counts what changed the catalog from beside this screen (the tab's registers): it is read again.
    private let changes: Int

    init(
        businessId: String,
        itemId: String? = nil,
        onBack: @escaping @MainActor () -> Void,
        onOpenLocations: (@MainActor () -> Void)? = nil,
        onOpenPayments: (@MainActor () -> Void)? = nil,
        onEditPage: (@MainActor () -> Void)? = nil,
        embedded: Bool = false,
        rights: BusinessCatalogRights = BusinessCatalogRights(),
        changes: Int = 0
    ) {
        _viewModel = State(initialValue: BusinessCatalogViewModel(businessId: businessId))
        _asked = State(initialValue: itemId)
        self.onBack = onBack
        self.onOpenLocations = onOpenLocations
        self.onOpenPayments = onOpenPayments
        self.onEditPage = onEditPage
        self.embedded = embedded
        self.rights = rights
        self.changes = changes
    }

    /// Test / preview seam — inject a view-model that skips the network.
    init(viewModel: BusinessCatalogViewModel, onBack: @escaping @MainActor () -> Void) {
        _viewModel = State(initialValue: viewModel)
        self.onBack = onBack
        onOpenLocations = nil
        onOpenPayments = nil
        onEditPage = nil
        embedded = false
        rights = BusinessCatalogRights()
        changes = 0
    }

    /// The categories, for someone who may change them.
    private var categoriesAction: ContentDetailTopBarAction? {
        guard rights.manages else { return nil }
        return ContentDetailTopBarAction(icon: .folderPlus, accessibilityLabel: "Manage categories") {
            Task { @MainActor in showsCategories = true }
        }
    }

    public var body: some View {
        Group {
            if rights.edits {
                ListBesideDetail(opened: $form.opened) { beside in
                    catalog(beside: beside)
                } detail: { target in
                    editor(
                        target,
                        listed: viewModel.state.items.first { $0.id == target.id },
                        error: besideError
                    ) { form.close() } onSave: { await saveBeside($0, to: target) }
                        .readableColumn()
                } placeholder: {
                    placeholder
                }
            } else {
                // Nothing opens from it, so nothing is kept free beside it.
                catalog(beside: false)
            }
        }
        .overlay(alignment: .bottom) { toastOverlay }
        .accessibilityIdentifier("businessCatalog")
        .task {
            await viewModel.load()
            if let row = viewModel.state.items.first(where: { $0.id == asked }), rights.edits { (asked, editorTarget) = (nil, .edit(row)) }
        }
        .onChange(of: changes) { _, _ in Task { await viewModel.refresh() } }
        .onChange(of: filter.show) { _, show in if show == .archived { Task { await viewModel.loadArchived() } } }
        // The role was changed while an item was open: nothing left here to save.
        .onChange(of: rights.edits) { _, edits in
            guard !edits else { return }
            form.close()
            editorTarget = nil
        }
        .asksBeforeDiscarding($form, leave: onBack)
        .onChange(of: form.item) { _, _ in besideError = nil }
        .onChange(of: viewModel.state) { _, state in closeIfGone(state) }
        .sheet(item: $editorTarget) { target in
            editor(target, error: viewModel.mutationError) { editorTarget = nil } onSave: { draft in
                let ok = await save(draft, to: target)
                if ok { editorTarget = nil }
                return ok
            }
            // A long editor: a page-sized sheet on an iPad; phones keep their sheet.
            .presentationSizingPageOnIPad()
        }
        .sheet(isPresented: $showsCategories) {
            BusinessCatalogCategoriesView(
                categories: viewModel.state.categories,
                isSaving: viewModel.isMutating,
                errorMessage: viewModel.mutationError,
                onClose: { showsCategories = false },
                onCreate: { name in await viewModel.createCategory(name: name) },
                onRename: { id, name in await viewModel.renameCategory(id: id, name: name) },
                onDelete: { id in await viewModel.deleteCategory(id: id) }
            )
        }
        .sheet(item: $linked) { row in
            BusinessCatalogItemLinkSheet(
                row: viewModel.state.items.first { $0.id == row.id } ?? row,
                pageURL: viewModel.pageURL,
                takesOrders: viewModel.takesOrders
            )
        }
        .sheet(item: $batching) { OfferBatchSheet(catalog: viewModel, target: $0) }
        .sheet(item: $restocking) { restockSheet($0) }
        .sheet(isPresented: $isImporting) {
            CatalogImportSheet(
                businessId: viewModel.businessId,
                templates: viewModel.importTemplates,
                canManageTills: rights.manages,
                onOpenLocations: onOpenLocations,
                onOpenPayments: onOpenPayments
            ) { changed in
                if changed { Task { await viewModel.refresh() } }
            }
            // A long editor: a page-sized sheet on an iPad; phones keep their sheet.
            .presentationSizingPageOnIPad()
        }
        .onChange(of: editorTarget?.id) { _, _ in viewModel.clearMutationError() }
        .onChange(of: showsCategories) { _, _ in viewModel.clearMutationError() }
    }

    private func archiveQuestion(_ place: DialogPlace) -> CatalogArchiveQuestion {
        CatalogArchiveQuestion(target: $pendingDelete, place: place) { archive($0) }
    }

    private func catalog(beside: Bool) -> some View {
        VStack(spacing: Spacing.s0) {
            if embedded {
                EmbeddedTopAction(action: categoriesAction)
            } else {
                ContentDetailTopBar(title: "Catalog", onBack: { if form.canLeave() { onBack() } }, action: categoriesAction)
            }
            stateBody(for: viewModel.state, beside: beside)
        }
        .background(Theme.Color.appBg)
        .overlay(alignment: .bottom) { if rights.edits, !noteAddsFirstItem(beside: beside) { dock(beside: beside) } }
        // The keyboard is the open form's: Add item stays where it was.
        .ignoresSafeArea(beside ? .keyboard : [], edges: .bottom)
    }

    /// Nothing in the catalog yet: the note beside the list has Add item in it (`placeholder`), once is enough.
    private func noteAddsFirstItem(beside: Bool) -> Bool {
        guard beside, viewModel.importTemplates != nil, case .empty = viewModel.state else { return false }
        return form.item == nil
    }

    /// Beside the list while nothing is open.
    @ViewBuilder private var placeholder: some View {
        switch viewModel.state {
        case .loaded:
            BesideListNote(
                icon: .tag,
                line: "Pick an item to change it, or add a new one.",
                identifier: "businessCatalog.besidePlaceholder"
            )
        case .empty where viewModel.importTemplates != nil:
            nothingYet(beside: true)
        case .empty, .loading, .error:
            EmptyView()
        }
    }

    // MARK: - States

    @ViewBuilder
    private func stateBody(for state: BusinessCatalogState, beside: Bool) -> some View {
        switch state {
        case .loading:
            loadingLayout
        // An empty catalog may still have archived items to put back.
        case let .empty(categories) where filter.show == .archived:
            list(BusinessCatalogContent(items: [], categories: categories), beside: beside)
        case .empty:
            VStack(spacing: Spacing.s0) {
                importCard
                    .padding(.horizontal, Spacing.s4)
                    .padding(.top, Spacing.s3)
                // Everything was archived: the way back to it. A new business has nothing there, and is shown nothing.
                if !archivedRows.isEmpty {
                    BusinessCatalogFilterBar(filter: $filter, itemCount: 0, categories: [])
                        .padding(.horizontal, Spacing.s4)
                }
                if beside, viewModel.importTemplates != nil {
                    // Importing on this side, adding the first one by hand on the other (`placeholder`).
                    Spacer(minLength: Spacing.s0)
                } else {
                    nothingYet(beside: beside)
                        .frame(maxHeight: .infinity)
                }
            }
        case let .loaded(content):
            list(content, beside: beside)
        case let .error(message):
            EmptyState(
                icon: .alertCircle,
                headline: "Couldn't load your catalog",
                subcopy: message,
                cta: EmptyState.CTA(title: "Try again") {
                    await viewModel.refresh()
                },
                tint: Theme.Color.businessBg,
                accent: Theme.Color.business
            )
            .frame(maxHeight: .infinity)
            .accessibilityIdentifier("businessCatalog.error")
        }
    }

    private func nothingYet(beside: Bool) -> some View {
        EmptyState(
            icon: .tag,
            headline: "No catalog items yet",
            subcopy: rights.edits
                ? "Add the services or products you sell so people can see what you offer and what it costs."
                : "What this business sells shows up here once it is added.",
            cta: rights.edits
                ? EmptyState.CTA(title: "Add item") { await MainActor.run { open(.create, beside: beside) } }
                : nil,
            tint: Theme.Color.businessBg,
            accent: Theme.Color.business
        )
        .accessibilityIdentifier("businessCatalog.empty")
    }

    private var loadingLayout: some View {
        ScrollView {
            cards {
                ForEach(0..<5, id: \.self) { _ in
                    Shimmer(height: 66, cornerRadius: Radii.lg)
                }
            }
            .wideColumnsMargins(Spacing.s4)
            .padding(.top, Spacing.s3)
        }
        .accessibilityIdentifier("businessCatalog.loading")
    }

    private func list(_ content: BusinessCatalogContent, beside: Bool) -> some View {
        let isArchive = filter.show == .archived
        let shown = isArchive ? [] : filter.narrowed(content.items)
        return ScrollView {
            LazyVStack(spacing: Spacing.s2) {
                if !isArchive { importCard }
                if !isArchive { oldCounts(onChange: openForCounts(beside: beside)) }
                BusinessCatalogFilterBar(
                    filter: $filter,
                    itemCount: isArchive ? archivedRows.count : content.items.count,
                    categories: content.categories
                )
                if isArchive {
                    archivedItems
                } else if shown.isEmpty {
                    nothing("No items match.")
                } else if looksOnly {
                    LevelCardGrid(phoneSpacing: Spacing.s2) { itemCards(shown, beside: beside) }
                } else {
                    itemCards(shown, beside: beside)
                }
            }
            .wideColumnsMargins(Spacing.s4)
            .padding(.top, Spacing.s3)
            .padding(.bottom, WideLayout.mayBeBigScreen ? Spacing.s0 : 96)
        }
        // The room of the bar over the list's end, as an inset: the arrow keys scroll an item clear of it.
        .safeAreaPadding(.bottom, WideLayout.mayBeBigScreen ? 96 : Spacing.s0)
        .scrollDismissesKeyboard(.interactively)
        .refreshable {
            await viewModel.refresh()
            if isArchive { await viewModel.loadArchived() }
        }
        .accessibilityIdentifier("businessCatalog.list")
        .listKeys(shown, opened: form.item?.id, isOn: rights.edits) { open(.edit($0), beside: beside) }
    }

    private func itemCards(_ shown: [BusinessCatalogItemRow], beside: Bool) -> some View {
        ForEach(Array(shown.enumerated()), id: \.element.id) { index, row in
            BusinessCatalogItemCard(
                row: row,
                rights: rights,
                canReorder: filter.isWhole,
                isChangingStock: viewModel.changingStock.contains(row.id),
                places: viewModel.places,
                onStock: { inStock, option in setStock(inStock, option: option, of: row) },
                onCount: { count, seen, option in
                    Task { await viewModel.setInStock(true, itemId: row.id, option: option, count: count, seen: seen) }
                },
                canMoveUp: index > 0 && !viewModel.isMutating,
                canMoveDown: index < shown.count - 1 && !viewModel.isMutating,
                onEdit: { open(.edit(row), beside: beside) },
                onMove: { direction in Task { await viewModel.move(itemId: row.id, direction: direction) } },
                onCopy: { open(.copy(row), beside: beside) },
                onStatus: { status in Task { await viewModel.setStatus(status, of: row) } },
                onLink: linkAction(row),
                onBatch: batchAction(row),
                onDelete: { pendingDelete = row },
                isOpen: beside && form.item?.id == row.id,
                archiveQuestion: archiveQuestion
            )
            .listKeyHighlight(row.id)
        }
    }

    /// Wave D: only from a server that imports catalogs.
    @ViewBuilder private var importCard: some View {
        if viewModel.importTemplates != nil, rights.edits {
            CatalogImportCard { isImporting = true }
        }
    }
}

// MARK: - Dock

private extension BusinessCatalogView {
    /// Opens an item's link and code, once it is known whether the business's page is published.
    func linkAction(_ row: BusinessCatalogItemRow) -> (@MainActor () -> Void)? {
        guard viewModel.knowsPage else { return nil }
        return { linked = row }
    }

    func dock(beside: Bool) -> some View {
        HStack(spacing: Spacing.s2) {
            offerBatchButton
            addItemButton(beside: beside)
        }
        .padding(.horizontal, 14)
        .padding(.top, 10)
        .padding(.bottom, Spacing.s2)
        .background(
            Theme.Color.appSurface
                .opacity(0.97)
                .overlay(alignment: .top) {
                    Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
                }
                .ignoresSafeArea(edges: .bottom)
        )
    }

    func addItemButton(beside: Bool) -> some View {
        Button { open(.create, beside: beside) } label: {
            HStack(spacing: Spacing.s1) {
                Icon(.plus, size: 16, strokeWidth: 2.4, color: Theme.Color.appTextInverse)
                Text("Add item")
                    .font(.system(size: 14, weight: .bold))
                    .tracking(-0.1)
                    .foregroundStyle(Theme.Color.appTextInverse)
            }
            .frame(maxWidth: .infinity, minHeight: 44)
            .background(Theme.Color.businessSolid)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .pointerLift()
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("businessCatalog.addItem")
        .offersKeys(create: AppCommandAction(title: "Add Item") { open(.create, beside: beside) })
    }
}

// MARK: - The editor

private extension BusinessCatalogView {
    /// Where the old counts open an item whose sizes are counted one by one; nil for someone who may not change items.
    func openForCounts(beside: Bool) -> (@MainActor (BusinessCatalogItemRow) -> Void)? {
        guard rights.edits else { return nil }
        return { open(.edit($0), beside: beside) }
    }

    /// An item's tap and Add item: beside the list where both fit, else in a sheet.
    func open(_ target: BusinessCatalogEditorTarget, beside: Bool) {
        if beside {
            form.show(target)
        } else {
            editorTarget = target
        }
    }

    func editor(
        _ target: BusinessCatalogEditorTarget,
        listed: BusinessCatalogItemRow? = nil,
        error: String?,
        onCancel: @escaping @MainActor () -> Void,
        onSave: @escaping @MainActor (BusinessCatalogItemDraft) async -> Bool
    ) -> some View {
        BusinessCatalogItemEditorView(
            target: target,
            listed: listed,
            categories: viewModel.state.categories,
            places: viewModel.places,
            isSaving: viewModel.isMutating,
            errorMessage: error,
            countNow: viewModel.countNow,
            businessId: viewModel.businessId,
            wayFixes: ServiceWayFixes(places: onOpenLocations, page: onEditPage, closing: closeEditor),
            offersOrdering: viewModel.importTemplates != nil,
            takesOrders: viewModel.takesOrders,
            isUploadingPhoto: viewModel.isUploadingPhoto,
            onUploadPhoto: { await viewModel.uploadPhoto($0) },
            onCancel: onCancel,
            onSave: onSave
        )
    }

    func closeEditor() {
        editorTarget = nil
        form.close()
    }

    func save(_ draft: BusinessCatalogItemDraft, to target: BusinessCatalogEditorTarget) async -> Bool {
        switch target {
        case .create, .copy: await viewModel.createItem(draft)
        case let .edit(row): await viewModel.updateItem(id: row.id, draft: draft)
        }
    }

    /// Beside the list, a saved item stays open and a new one, once added, closes: it is in the list.
    func saveBeside(_ draft: BusinessCatalogItemDraft, to target: BusinessCatalogEditorTarget) async -> Bool {
        besideError = nil
        let ok = await save(draft, to: target)
        // Another one was opened meanwhile.
        guard form.item == target else { return ok }
        if !ok {
            besideError = viewModel.mutationError
        } else if !target.isSaved {
            form.close()
        }
        return ok
    }

    func archive(_ id: String) {
        Task {
            await viewModel.deleteItem(id: id)
            if form.item?.id == id, !viewModel.state.items.contains(where: { $0.id == id }) { form.close() }
        }
    }

    /// An item archived somewhere else closes beside the list too, unless something typed in it isn't saved.
    func closeIfGone(_ state: BusinessCatalogState) {
        guard case let .edit(open)? = form.item, !form.hasChanges else { return }
        switch state {
        case .loading, .error: return
        case .empty, .loaded: if !state.items.contains(where: { $0.id == open.id }) { form.close() }
        }
    }
}
