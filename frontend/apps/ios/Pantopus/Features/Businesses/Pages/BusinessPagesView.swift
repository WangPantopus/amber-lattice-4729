//
//  BusinessPagesView.swift
//  Pantopus
//
//  C4 — custom business Pages (the multi-page CMS index). Create a page,
//  delete a non-default page, expand revision history, restore a revision,
//  and open the block builder for a page. Mirrors RN
//  `src/components/business/tabs/PagesTab.tsx`. On a big screen a page's
//  blocks open beside the list, with the page as visitors see it beside them
//  where the window has the room.
//

import SwiftUI

/// A page open beside the list.
private struct OpenPage: Hashable {
    let id: String
    let title: String
    /// Goes up when an older version has replaced its draft, so its blocks are read again.
    var reading = 0
}

/// Pages index for one business.
@MainActor
public struct BusinessPagesView: View {
    @State private var viewModel: BusinessPagesViewModel
    /// The page open beside the list, on a big screen. Elsewhere the host pushes it (`onOpenPage`).
    @State private var form = BesideForm<OpenPage>()
    /// Back was tapped with a new page's name half typed.
    @State private var asksAboutNewPage = false
    /// The list has its column beside the open page.
    @State private var isBeside = false
    /// The open page is being saved or published: it stays, and the list waits, until that is done.
    @State private var isSavingOpenPage = false
    /// An older version of the open page, while the person is asked about the unsaved edits it would replace.
    @State private var pendingRestore: Int?
    /// What shows of the list at once, for the note in its middle.
    @State private var height: CGFloat = 0
    private let onBack: @MainActor () -> Void
    /// Host pushes the block builder for the tapped page.
    private let onOpenPage: @MainActor (BusinessPageRow) -> Void

    public init(
        businessId: String,
        onBack: @escaping @MainActor () -> Void,
        onOpenPage: @escaping @MainActor (BusinessPageRow) -> Void
    ) {
        _viewModel = State(initialValue: BusinessPagesViewModel(businessId: businessId))
        self.onBack = onBack
        self.onOpenPage = onOpenPage
    }

    /// Test seam.
    init(
        viewModel: BusinessPagesViewModel,
        onBack: @escaping @MainActor () -> Void,
        onOpenPage: @escaping @MainActor (BusinessPageRow) -> Void
    ) {
        _viewModel = State(initialValue: viewModel)
        self.onBack = onBack
        self.onOpenPage = onOpenPage
    }

    public var body: some View {
        Group {
            if showsBeside {
                ListBesideDetail(opened: opened) { beside in
                    list(beside: beside)
                } detail: { page in
                    editor(page)
                } placeholder: {
                    placeholder
                }
            } else {
                list(beside: false)
            }
        }
        .overlay(alignment: .bottom) { if listIsCovered { toast } }
        .background(Theme.Color.appBg)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .navigationTitle("Pages")
        .navigationBarTitleDisplayMode(.inline)
        .navigationBarBackButtonHidden(true)
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                Button { goBack() } label: {
                    Icon(.arrowLeft, size: 20, color: Theme.Color.appText)
                }
                .accessibilityLabel("Back")
                .accessibilityIdentifier("businessPages.back")
            }
            // Its form opens in the list, so not while the open page covers that.
            if !listIsCovered {
                ToolbarItem(placement: .topBarTrailing) {
                    Button {
                        viewModel.showsAddForm.toggle()
                    } label: {
                        Text(viewModel.showsAddForm ? "Cancel" : "Add page")
                            .pantopusTextStyle(.small)
                            .foregroundStyle(Theme.Color.primaryInk)
                    }
                    .accessibilityIdentifier("businessPages.toggleAdd")
                }
            }
        }
        .task { await viewModel.load() }
        .asksBeforeDiscarding($form, replacesBack: false, leave: onBack)
        .discardQuestion(isPresented: $asksAboutNewPage, discard: onBack)
        .onChange(of: viewModel.state) { _, _ in
            // Removed somewhere else, with nothing changed here to lose.
            if let open = form.item, !form.hasChanges, isGone(open) { form.close() }
        }
        .onChange(of: form.item) { _, _ in isSavingOpenPage = false }
        // An alert keeps Cancel; iOS 27 shows a confirmation dialog as a popover with only the destructive choice.
        .alert(
            viewModel.pendingDelete.map { "Delete “\($0.title)”?" } ?? "",
            isPresented: deleteBinding,
            presenting: viewModel.pendingDelete
        ) { row in
            Button("Delete \(row.title)", role: .destructive) {
                Task {
                    await viewModel.deletePage(row)
                    viewModel.pendingDelete = nil
                    if let open = form.item, open.id == row.id, isGone(open) { form.close() }
                }
            }
            .accessibilityIdentifier("businessPages.deleteConfirm")
            Button("Cancel", role: .cancel) { viewModel.pendingDelete = nil }
        } message: { row in
            Text("The page “\(row.title)”, its blocks and its revision history are removed for good.")
        }
        .alert("Replace your unsaved edits?", isPresented: restoreBinding, presenting: pendingRestore) { revision in
            Button("Restore v\(revision)", role: .destructive) {
                if let open = form.item { restore(revision, pageId: open.id) }
            }
            Button("Keep editing", role: .cancel) {}
        } message: { revision in
            Text("Restoring v\(revision) replaces the draft you're editing.")
        }
        .accessibilityIdentifier("businessPages.screen")
        // On a big screen the menu is one tap away: it asks before a page being named is dropped.
        .swipeBackDisabled(WideLayout.isBigScreen && isNamingPage)
    }

    /// The list, as the whole screen or in its column.
    private func list(beside: Bool) -> some View {
        ZStack(alignment: .bottom) {
            content(beside: beside)
            if !listIsCovered { toast }
        }
        .refreshable { await viewModel.refresh() }
        .offersKeys(create: viewModel.showsAddForm ? nil : AppCommandAction(title: "Add Page") { viewModel.showsAddForm = true })
        .disabled(isSavingOpenPage)
        .onChange(of: beside, initial: true) { _, now in isBeside = now }
    }

    @ViewBuilder private var toast: some View {
        if let toast = viewModel.toastMessage {
            ToastView(message: ToastMessage(text: toast, kind: .neutral))
                .padding(.bottom, Spacing.s16)
                .dismissToast(after: toast, minimum: 2) {
                    viewModel.toastMessage = nil
                }
        }
    }

    // MARK: - States

    @ViewBuilder private func content(beside: Bool) -> some View {
        switch viewModel.state {
        case .loading:
            loadingSkeleton
        case let .error(message):
            ErrorState(
                headline: "Couldn't load pages",
                message: message
            ) { await viewModel.refresh() }
                .accessibilityIdentifier("businessPages.error")
        case .empty:
            ScrollView {
                VStack(spacing: Spacing.s4) {
                    if viewModel.showsAddForm { addForm }
                    EmptyState(
                        icon: .fileText,
                        headline: "No pages yet",
                        subcopy: "Custom pages let you publish a menu, an about page, or anything else at its own link.",
                        cta: firstPage
                    )
                    .centeredClearOfFold(minHeight: noteHeight)
                }
                .padding(Spacing.s4)
            }
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
            .accessibilityIdentifier("businessPages.empty")
        case let .loaded(rows):
            ScrollView {
                LazyVStack(spacing: Spacing.s2) {
                    if viewModel.showsAddForm { addForm }
                    ForEach(rows) { row in
                        pageCard(row, beside: beside)
                            .listKeyHighlight(row.id, cornerRadius: Radii.md)
                    }
                }
                .padding(Spacing.s4)
            }
            .accessibilityIdentifier("businessPages.loaded")
            .listKeys(rows, opened: form.item?.id) { open($0, beside: beside) }
        }
    }

    private var loadingSkeleton: some View {
        VStack(spacing: Spacing.s2) {
            ForEach(0..<4, id: \.self) { _ in
                Shimmer(height: 64, cornerRadius: Radii.md)
            }
            Spacer()
        }
        .padding(Spacing.s4)
        .accessibilityIdentifier("businessPages.loading")
    }

    // MARK: - Add form

    private var addForm: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            PantopusTextField(
                "Page title",
                text: Binding(
                    get: { viewModel.draftTitle },
                    set: { viewModel.draftTitle = $0 }
                ),
                placeholder: "e.g. Menu, About Us",
                isRequired: true,
                identifier: "businessPages.titleField"
            )
            PantopusTextField(
                "Slug",
                text: Binding(
                    get: { viewModel.draftSlug },
                    set: { viewModel.setSlug($0) }
                ),
                placeholder: "e.g. menu, about",
                isRequired: true,
                identifier: "businessPages.slugField"
            )
            PrimaryButton(title: "Create page", isLoading: viewModel.isCreating) {
                await viewModel.createPage()
            }
            .accessibilityIdentifier("businessPages.create")
        }
        .padding(Spacing.s4)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay {
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .strokeBorder(Theme.Color.appBorder, lineWidth: 1)
        }
        // With no list yet the form has the window: it stays at a form's width there.
        .frame(maxWidth: WideLayout.isBigScreen ? 560 : .infinity)
        .accessibilityIdentifier("businessPages.addForm")
    }

    // MARK: - Rows

    private func pageCard(_ row: BusinessPageRow, beside: Bool) -> some View {
        let isOpen = beside && form.item?.id == row.id
        return VStack(spacing: Spacing.s0) {
            Button { open(row, beside: beside) } label: {
                HStack(spacing: Spacing.s3) {
                    VStack(alignment: .leading, spacing: Spacing.s1) {
                        HStack(spacing: Spacing.s2) {
                            Text(row.title)
                                .pantopusTextStyle(.body)
                                .foregroundStyle(Theme.Color.appTextStrong)
                            if row.isDefault {
                                pill("Default", tint: Theme.Color.primary600, bg: Theme.Color.primary50)
                            }
                            pill(
                                row.statusLabel,
                                tint: row.isPublished ? Theme.Color.success : Theme.Color.appTextSecondary,
                                bg: row.isPublished ? Theme.Color.successBg : Theme.Color.appSurfaceSunken
                            )
                        }
                        Text("/\(row.slug)")
                            .pantopusTextStyle(.caption)
                            .foregroundStyle(Theme.Color.appTextMuted)
                    }
                    Spacer()
                    Icon(.chevronRight, size: 16, color: Theme.Color.appTextMuted)
                }
                .padding(Spacing.s3)
                .contentShape(Rectangle())
                .pointerRowHover()
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(isOpen ? .isSelected : [])
            .accessibilityIdentifier("businessPages.row.\(row.slug)")

            HStack(spacing: Spacing.s3) {
                if row.isPublished {
                    Button {
                        Task { await viewModel.toggleRevisions(for: row) }
                    } label: {
                        HStack(spacing: Spacing.s1) {
                            Icon(.history, size: 14, color: Theme.Color.primaryInk)
                            Text(viewModel.expandedRevisionsPageId == row.id ? "Hide history" : "History")
                                .pantopusTextStyle(.caption)
                                .foregroundStyle(Theme.Color.primaryInk)
                        }
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                        .pointerHighlightsWords()
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("businessPages.history.\(row.slug)")
                }
                Spacer()
                if !row.isDefault {
                    Button { viewModel.pendingDelete = row } label: {
                        Icon(.trash2, size: 16, color: Theme.Color.error)
                            .frame(minWidth: 44, minHeight: 44, alignment: .trailing)
                            .contentShape(Rectangle())
                            .pointerHighlight()
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Delete page")
                    .accessibilityIdentifier("businessPages.delete.\(row.slug)")
                }
            }
            .padding(.horizontal, Spacing.s3)

            if viewModel.expandedRevisionsPageId == row.id {
                BusinessPageRevisionsPanel(viewModel: viewModel) { askToRestore($0, pageId: row.id) }
            }
        }
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .overlay {
            // The one open beside the list is outlined.
            RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                .strokeBorder(isOpen ? Theme.Color.business : Theme.Color.appBorder, lineWidth: isOpen ? 2 : 1)
        }
    }

    private func pill(_ text: String, tint: Color, bg: Color) -> some View {
        Text(text)
            .pantopusTextStyle(.caption)
            .foregroundStyle(tint)
            .padding(.horizontal, Spacing.s2)
            .padding(.vertical, 2)
            .background(bg)
            .clipShape(Capsule())
    }
}

// MARK: - No pages yet

private extension BusinessPagesView {
    /// The note's button. On a big screen it goes once the form it opens is there.
    var firstPage: EmptyState.CTA? {
        guard !(WideLayout.isBigScreen && viewModel.showsAddForm) else { return nil }
        return EmptyState.CTA(title: "Add page") {
            await MainActor.run { viewModel.showsAddForm = true }
        }
    }

    /// The note stands in the middle of a big screen until the form is over it.
    var noteHeight: CGFloat {
        WideLayout.isBigScreen && !viewModel.showsAddForm ? max(320, height - 2 * Spacing.s4) : 320
    }
}

// MARK: - What it asks

private extension BusinessPagesView {
    var deleteBinding: Binding<Bool> {
        Binding(
            get: { viewModel.pendingDelete != nil },
            set: { if !$0 { viewModel.pendingDelete = nil } }
        )
    }

    var restoreBinding: Binding<Bool> {
        Binding(get: { pendingRestore != nil }, set: { if !$0 { pendingRestore = nil } })
    }
}

// MARK: - Beside the list

private extension BusinessPagesView {
    /// Pages to pick from. With none, or none read, the list has the screen to itself; what is open stays open.
    var showsBeside: Bool {
        if form.item != nil { return true }
        return switch viewModel.state {
        case .loading, .loaded: true
        case .empty, .error: false
        }
    }

    /// The window has become too narrow for both: the open page is over the list, which waits behind it.
    var listIsCovered: Bool {
        form.item != nil && !isBeside
    }

    var opened: Binding<OpenPage?> {
        Binding(get: { form.item }, set: { page in if canMove() { form.show(page) } })
    }

    /// Whether the open page can be left, asking about unsaved edits aside: not while it is being saved or published.
    func canMove() -> Bool {
        if isSavingOpenPage { viewModel.toastMessage = "Wait for the current update to finish, then try again." }
        return !isSavingOpenPage
    }

    func editor(_ page: OpenPage) -> some View {
        BusinessPageBlocksView(
            businessId: viewModel.businessId,
            pageId: page.id,
            pageTitle: page.title,
            onSaving: { isSavingOpenPage = $0 },
            onPublished: { revision in
                // Its row says which version is live. The first read of the page says it too, with nothing new.
                if viewModel.row(id: page.id)?.publishedRevision != revision { Task { await viewModel.refresh() } }
            }
        )
        // An older version is about to replace what is here.
        .disabled(viewModel.restoringRevision != nil)
        // The keyboard is the list's: only its form for a new page is typed in here, a block has its own sheet.
        .ignoresSafeArea(.keyboard, edges: .bottom)
    }

    /// Beside the list while no page is open.
    @ViewBuilder var placeholder: some View {
        if case .loaded = viewModel.state {
            BesideListNote(
                icon: .fileText,
                line: "Pick a page to see what's on it.",
                identifier: "businessPages.besidePlaceholder"
            )
        }
    }

    /// Back asks first about the page open beside the list, then about one being named.
    func goBack() {
        guard canMove(), form.canLeave() else { return }
        if WideLayout.isBigScreen, isNamingPage {
            asksAboutNewPage = true
        } else {
            onBack()
        }
    }

    /// The Add page form is open with something typed in it.
    var isNamingPage: Bool {
        viewModel.showsAddForm && !(viewModel.draftTitle.isEmpty && viewModel.draftSlug.isEmpty)
    }

    func open(_ row: BusinessPageRow, beside: Bool) {
        guard beside else {
            onOpenPage(row)
            return
        }
        if form.item?.id != row.id { form.show(OpenPage(id: row.id, title: row.title)) }
    }

    /// The list is read and doesn't have it.
    func isGone(_ page: OpenPage) -> Bool {
        switch viewModel.state {
        case .loaded: viewModel.row(id: page.id) == nil
        case .empty: true
        case .loading, .error: false
        }
    }

    /// "Restore" on an older version: first asks where it would replace edits that aren't saved.
    func askToRestore(_ revision: Int, pageId: String) {
        if form.item?.id == pageId, form.hasChanges {
            pendingRestore = revision
        } else {
            restore(revision, pageId: pageId)
        }
    }

    func restore(_ revision: Int, pageId: String) {
        Task {
            guard await viewModel.restore(revision: revision, pageId: pageId) else { return }
            // Open beside the list, the page is read again from its new draft.
            guard var open = form.item, open.id == pageId else { return }
            open.reading += 1
            form.close()
            form.show(open)
        }
    }
}
