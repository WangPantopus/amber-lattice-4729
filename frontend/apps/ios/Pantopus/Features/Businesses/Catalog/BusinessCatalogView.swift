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
    case edit(BusinessCatalogItemRow)

    var id: String {
        switch self {
        case .create: "create"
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
        .sheet(item: $editorTarget) { target in
            BusinessCatalogItemEditorView(
                target: target,
                categories: viewModel.state.categories,
                isSaving: viewModel.isMutating,
                errorMessage: viewModel.mutationError,
                businessId: viewModel.businessId,
                offersOrdering: viewModel.importTemplates != nil,
                onCancel: { editorTarget = nil },
                onSave: { draft in
                    let ok: Bool = switch target {
                    case .create:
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
            Text("Archive “\(row.name)”? It disappears from your page but stays in your records.")
        }
    }

    // MARK: - States

    @ViewBuilder
    private func stateBody(for state: BusinessCatalogState) -> some View {
        switch state {
        case .loading:
            loadingLayout
        case .empty:
            VStack(spacing: Spacing.s0) {
                importCard
                    .padding(.horizontal, Spacing.s4)
                    .padding(.top, Spacing.s3)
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
        ScrollView {
            VStack(spacing: Spacing.s2) {
                importCard
                ForEach(Array(content.items.enumerated()), id: \.element.id) { index, row in
                    BusinessCatalogItemCard(
                        row: row,
                        rights: rights,
                        isChangingStock: viewModel.changingStock.contains(row.id),
                        onStock: { inStock in Task { await viewModel.setInStock(inStock, itemId: row.id) } },
                        canMoveUp: index > 0 && !viewModel.isMutating,
                        canMoveDown: index < content.items.count - 1 && !viewModel.isMutating,
                        onEdit: { editorTarget = .edit(row) },
                        onMoveUp: { Task { await viewModel.move(itemId: row.id, direction: .up) } },
                        onMoveDown: { Task { await viewModel.move(itemId: row.id, direction: .down) } },
                        onDelete: { pendingDelete = row }
                    )
                }
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.top, Spacing.s3)
            .padding(.bottom, 96)
        }
        .refreshable { await viewModel.refresh() }
        .accessibilityIdentifier("businessCatalog.list")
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

// MARK: - Item card

/// One catalog row: reorder chevrons · name + badges + meta · price ·
/// archive. Mirrors RN's `catalogCard`.
@MainActor
struct BusinessCatalogItemCard: View {
    let row: BusinessCatalogItemRow
    var rights = BusinessCatalogRights()
    var isChangingStock = false
    /// Sold out or back in stock, on an item people can order (Wave D).
    var onStock: @MainActor (Bool) -> Void = { _ in }
    let canMoveUp: Bool
    let canMoveDown: Bool
    let onEdit: @MainActor () -> Void
    let onMoveUp: @MainActor () -> Void
    let onMoveDown: @MainActor () -> Void
    let onDelete: @MainActor () -> Void

    var body: some View {
        HStack(alignment: .center, spacing: Spacing.s2) {
            if rights.edits { reorderColumn }
            VStack(alignment: .leading, spacing: Spacing.s1) {
                if rights.edits {
                    Button(action: onEdit) { detail }
                        .buttonStyle(.plain)
                } else {
                    detail
                }
                if row.isOrderable {
                    if rights.changesStock { stock } else { stockWords }
                }
            }
            if rights.manages {
                Button(action: onDelete) {
                    Icon(.trash2, size: 18, strokeWidth: 2, color: Theme.Color.error)
                        .frame(width: 32, height: 32)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Archive \(row.name)")
                .accessibilityIdentifier("businessCatalog.delete.\(row.id)")
            }
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, 10)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .accessibilityIdentifier("businessCatalog.item.\(row.id)")
    }

    /// One switch, and where the item comes from when a till keeps it.
    private var stock: some View {
        HStack(spacing: Spacing.s2) {
            Toggle(isOn: Binding(get: { row.inStock }, set: { onStock($0) })) { stockWords }
                .toggleStyle(.switch)
                .controlSize(.mini)
                .tint(Theme.Color.successSolid)
                .disabled(isChangingStock)
                .accessibilityLabel("\(row.name) in stock")
                .accessibilityIdentifier("businessCatalog.stock.\(row.id)")
        }
    }

    /// "In stock · 12 left · from Square".
    private var stockWords: some View {
        Text([
            row.inStock ? "In stock" : "Sold out",
            row.stockQuantity.map { "\($0) left" },
            CatalogSource.words(row.externalProvider)
        ]
        .compactMap { $0 }
        .joined(separator: " \u{00B7} "))
            .scaledFont(12, weight: .semibold)
            .foregroundStyle(row.inStock ? Theme.Color.success : Theme.Color.error)
            .fixedSize(horizontal: false, vertical: true)
    }

    private var reorderColumn: some View {
        VStack(spacing: Spacing.s1) {
            Button(action: onMoveUp) {
                Icon(
                    .chevronUp,
                    size: 16,
                    strokeWidth: 2.2,
                    color: canMoveUp ? Theme.Color.appTextSecondary : Theme.Color.appTextMuted
                )
                .frame(width: 26, height: 20)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .disabled(!canMoveUp)
            .accessibilityLabel("Move \(row.name) up")
            .accessibilityIdentifier("businessCatalog.moveUp.\(row.id)")

            Button(action: onMoveDown) {
                Icon(
                    .chevronDown,
                    size: 16,
                    strokeWidth: 2.2,
                    color: canMoveDown ? Theme.Color.appTextSecondary : Theme.Color.appTextMuted
                )
                .frame(width: 26, height: 20)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .disabled(!canMoveDown)
            .accessibilityLabel("Move \(row.name) down")
            .accessibilityIdentifier("businessCatalog.moveDown.\(row.id)")
        }
    }

    private var detail: some View {
        HStack(alignment: .center, spacing: Spacing.s2) {
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: Spacing.s1) {
                    Text(row.name)
                        .font(.system(size: 13.5, weight: .semibold))
                        .tracking(-0.1)
                        .foregroundStyle(Theme.Color.appText)
                        .lineLimit(1)
                    if row.kind == .donation { badge("Donation", tint: Theme.Color.business, bg: Theme.Color.businessBg) }
                    if row.isFeatured {
                        Icon(.star, size: 12, strokeWidth: 2.2, color: Theme.Color.warning)
                    }
                    if row.taxDeductible { badge("Tax-deductible", tint: Theme.Color.success, bg: Theme.Color.successBg) }
                    if row.status == .draft { badge("Draft", tint: Theme.Color.warning, bg: Theme.Color.warningBg) }
                }
                Text(row.metaLabel)
                    .font(.system(size: 11))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                if let categoryName = row.categoryName, !categoryName.isEmpty {
                    Text(categoryName)
                        .font(.system(size: 10.5))
                        .foregroundStyle(Theme.Color.appTextMuted)
                }
            }
            Spacer(minLength: Spacing.s2)
            if let priceLabel = row.priceLabel {
                Text(priceLabel)
                    .font(.system(size: 12.5, weight: .bold))
                    .foregroundStyle(row.kind == .donation ? Theme.Color.appTextSecondary : Theme.Color.appText)
            }
        }
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(row.name), \(row.metaLabel)\(row.priceLabel.map { ", \($0)" } ?? "")")
        .accessibilityHint("Opens the item editor")
    }

    private func badge(_ text: String, tint: Color, bg: Color) -> some View {
        Text(text)
            .font(.system(size: 9.5, weight: .semibold))
            .foregroundStyle(tint)
            .padding(.horizontal, 6)
            .padding(.vertical, 1)
            .background(bg)
            .clipShape(RoundedRectangle(cornerRadius: Radii.xs, style: .continuous))
    }
}
