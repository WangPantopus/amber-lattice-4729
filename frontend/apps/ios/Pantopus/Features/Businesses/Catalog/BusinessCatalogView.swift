//
//  BusinessCatalogView.swift
//  Pantopus
//
//  A10.7 → Services → "Manage". The owner catalog manager: an in-screen
//  frame of the Business owner dashboard (same idiom as the existing
//  owner ↔ preview toggle) that lists catalog items in `sort_order` with
//  move-up / move-down reorder, opens the item editor sheet on tap, and
//  archives an item behind a confirm that names it.
//
//  Android twin: `ui/screens/businesses/catalog/BusinessCatalogScreen.kt`.
//

import SwiftUI

/// Which editor the sheet is showing.
enum BusinessCatalogEditorTarget: Identifiable {
    case create
    /// A new item that starts as this one.
    case copy(BusinessCatalogItemRow)
    case edit(BusinessCatalogItemRow)

    var id: String {
        switch self {
        case .create: "create"
        case let .copy(row): "copy-\(row.id)"
        case let .edit(row): row.id
        }
    }
}

/// Owner catalog manager frame.
@MainActor
public struct BusinessCatalogView: View {
    @State private var viewModel: BusinessCatalogViewModel
    @State private var editorTarget: BusinessCatalogEditorTarget?
    @State private var showsCategories = false
    @State private var pendingDelete: BusinessCatalogItemRow?
    @State private var isImporting = false
    @State private var filter = BusinessCatalogFilter()

    private let onBack: @MainActor () -> Void
    /// Where the address and hours are, and payouts: what an import can find still missing.
    private let onOpenLocations: (@MainActor () -> Void)?
    private let onOpenPayments: (@MainActor () -> Void)?

    /// Drawn as Business Mode's Catalog · Items & stock (2026-12-20): the tab's header replaces the bar; its action stays.
    private let embedded: Bool
    private let rights: BusinessCatalogRights
    /// Counts what changed the catalog from beside this screen (the tab's registers): it is read again.
    private let changes: Int

    init(
        businessId: String,
        onBack: @escaping @MainActor () -> Void,
        onOpenLocations: (@MainActor () -> Void)? = nil,
        onOpenPayments: (@MainActor () -> Void)? = nil,
        embedded: Bool = false,
        rights: BusinessCatalogRights = BusinessCatalogRights(),
        changes: Int = 0
    ) {
        _viewModel = State(initialValue: BusinessCatalogViewModel(businessId: businessId))
        self.onBack = onBack
        self.onOpenLocations = onOpenLocations
        self.onOpenPayments = onOpenPayments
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
        VStack(spacing: Spacing.s0) {
            if embedded {
                EmbeddedTopAction(action: categoriesAction)
            } else {
                ContentDetailTopBar(title: "Catalog", onBack: onBack, action: categoriesAction)
            }
            stateBody(for: viewModel.state)
        }
        .background(Theme.Color.appBg)
        .overlay(alignment: .bottom) { if rights.edits { dock } }
        .overlay(alignment: .bottom) { toastOverlay }
        .accessibilityIdentifier("businessCatalog")
        .task { await viewModel.load() }
        .onChange(of: changes) { _, _ in Task { await viewModel.refresh() } }
        .onChange(of: filter.show) { _, show in if show == .archived { Task { await viewModel.loadArchived() } } }
        .sheet(item: $editorTarget) { target in
            BusinessCatalogItemEditorView(
                target: target,
                categories: viewModel.state.categories,
                places: viewModel.places,
                isSaving: viewModel.isMutating,
                errorMessage: viewModel.mutationError,
                businessId: viewModel.businessId,
                offersOrdering: viewModel.importTemplates != nil,
                isUploadingPhoto: viewModel.isUploadingPhoto,
                onUploadPhoto: { await viewModel.uploadPhoto($0) },
                onCancel: { editorTarget = nil },
                onSave: { draft in
                    let ok: Bool = switch target {
                    case .create, .copy:
                        await viewModel.createItem(draft)
                    case let .edit(row):
                        await viewModel.updateItem(id: row.id, draft: draft)
                    }
                    if ok { editorTarget = nil }
                }
            )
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
        }
        .onChange(of: editorTarget?.id) { _, _ in viewModel.clearMutationError() }
        .onChange(of: showsCategories) { _, _ in viewModel.clearMutationError() }
        .confirmationDialog(
            "Archive item",
            isPresented: Binding(
                get: { pendingDelete != nil },
                set: { if !$0 { pendingDelete = nil } }
            ),
            titleVisibility: .visible,
            presenting: pendingDelete
        ) { row in
            Button("Archive", role: .destructive) {
                let id = row.id
                pendingDelete = nil
                Task { await viewModel.deleteItem(id: id) }
            }
            Button("Cancel", role: .cancel) { pendingDelete = nil }
        } message: { row in
            Text("Archive “\(row.name)”? It goes off your page. You can put it back from Archived.")
        }
    }

    // MARK: - States

    @ViewBuilder
    private func stateBody(for state: BusinessCatalogState) -> some View {
        switch state {
        case .loading:
            loadingLayout
        // An empty catalog may still have archived items to put back.
        case let .empty(categories) where filter.show == .archived:
            list(BusinessCatalogContent(items: [], categories: categories))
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
                EmptyState(
                    icon: .tag,
                    headline: "No catalog items yet",
                    subcopy: rights.edits
                        ? "Add the services or products you sell so people can see what you offer and what it costs."
                        : "What this business sells shows up here once it is added.",
                    cta: rights.edits
                        ? EmptyState.CTA(title: "Add item") { await MainActor.run { editorTarget = .create } }
                        : nil,
                    tint: Theme.Color.businessBg,
                    accent: Theme.Color.business
                )
                .frame(maxHeight: .infinity)
                .accessibilityIdentifier("businessCatalog.empty")
            }
        case let .loaded(content):
            list(content)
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

    private var loadingLayout: some View {
        ScrollView {
            VStack(spacing: Spacing.s2) {
                ForEach(0..<5, id: \.self) { _ in
                    Shimmer(height: 66, cornerRadius: Radii.lg)
                }
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.top, Spacing.s3)
        }
        .accessibilityIdentifier("businessCatalog.loading")
    }

    private func list(_ content: BusinessCatalogContent) -> some View {
        let isArchive = filter.show == .archived
        return ScrollView {
            LazyVStack(spacing: Spacing.s2) {
                if !isArchive { importCard }
                BusinessCatalogFilterBar(
                    filter: $filter,
                    itemCount: isArchive ? archivedRows.count : content.items.count,
                    categories: content.categories
                )
                if isArchive { archive } else { items(content) }
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.top, Spacing.s3)
            .padding(.bottom, 96)
        }
        .scrollDismissesKeyboard(.interactively)
        .refreshable {
            await viewModel.refresh()
            if isArchive { await viewModel.loadArchived() }
        }
        .accessibilityIdentifier("businessCatalog.list")
    }

    @ViewBuilder
    private func items(_ content: BusinessCatalogContent) -> some View {
        let shown = filter.narrowed(content.items)
        if shown.isEmpty { nothing("No items match.") }
        ForEach(Array(shown.enumerated()), id: \.element.id) { index, row in
            BusinessCatalogItemCard(
                row: row,
                rights: rights,
                canReorder: filter.isWhole,
                isChangingStock: viewModel.changingStock.contains(row.id),
                places: viewModel.places,
                onStock: { inStock in Task { await viewModel.setInStock(inStock, itemId: row.id) } },
                canMoveUp: index > 0 && !viewModel.isMutating,
                canMoveDown: index < shown.count - 1 && !viewModel.isMutating,
                onEdit: { editorTarget = .edit(row) },
                onMove: { direction in Task { await viewModel.move(itemId: row.id, direction: direction) } },
                onCopy: { editorTarget = .copy(row) },
                onStatus: { status in Task { await viewModel.setStatus(status, of: row) } },
                onDelete: { pendingDelete = row }
            )
        }
    }

    /// Wave D: only from a server that imports catalogs.
    @ViewBuilder private var importCard: some View {
        if viewModel.importTemplates != nil, rights.edits {
            CatalogImportCard { isImporting = true }
        }
    }

    // MARK: - Dock

    private var dock: some View {
        Button { editorTarget = .create } label: {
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
        }
        .buttonStyle(.plain)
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
        .accessibilityIdentifier("businessCatalog.addItem")
    }

    @ViewBuilder private var toastOverlay: some View {
        if let toast = viewModel.toast {
            ToastView(message: toast)
                .padding(.bottom, 96)
                .dismissToast(after: toast, minimum: 2) {
                    viewModel.toast = nil
                }
                .transition(.opacity)
                .accessibilityIdentifier("businessCatalog.toast")
        }
    }
}

// MARK: - Archived items

private extension BusinessCatalogView {
    var archivedRows: [BusinessCatalogItemRow] {
        if case let .loaded(rows) = viewModel.archived { return rows }
        return []
    }

    @ViewBuilder var archive: some View {
        switch viewModel.archived {
        case .unread, .loading:
            ForEach(0..<3, id: \.self) { _ in Shimmer(height: 66, cornerRadius: Radii.lg) }
        case let .failed(message):
            nothing(message)
            Button("Try again") { Task { await viewModel.loadArchived() } }
                .foregroundStyle(Theme.Color.business)
                .frame(minHeight: 44)
        case let .loaded(rows):
            let shown = filter.narrowed(rows)
            if shown.isEmpty {
                nothing(rows.isEmpty ? "Nothing is archived. Items you archive wait here, and you can put them back." : "No items match.")
            }
            ForEach(shown) { row in
                BusinessCatalogArchivedCard(row: row, canPutBack: rights.edits && !viewModel.isMutating) {
                    Task { await viewModel.setStatus(.active, of: row) }
                }
            }
        }
    }

    func nothing(_ text: String) -> some View {
        Text(text)
            .pantopusTextStyle(.small)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)
            .padding(.vertical, Spacing.s6)
    }
}
