//
//  BusinessPageBlocksView.swift
//  Pantopus
//
//  C4 — the block-based business Page builder. Separate surface from
//  `EditBusinessPageView` (which edits business *profile* fields): this one
//  drives `/api/businesses/:id/pages/:pageId/blocks`, `…/publish` and
//  `…/revisions`. Mirrors RN `src/app/businesses/[id]/page-editor.tsx`.
//  Pushed from the list of pages, or open beside it on a big screen.
//

// swiftlint:disable file_length type_body_length

import SwiftUI

/// Block builder for one custom business page.
@MainActor
public struct BusinessPageBlocksView: View {
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
    @Environment(\.isOpenedBesideList) private var isOpenedBesideList
    @State private var viewModel: BusinessPageBlocksViewModel
    @State private var showsDiscardConfirm = false
    /// The screen's width, for the side-by-side layout on a wide window.
    @State private var width: CGFloat = 0
    /// The Duo's fold where it runs down the screen (held sideways): the blocks end at it, the page starts past it.
    @State private var hinge: PlaceHinge?
    private let pageTitle: String
    private let onBack: @MainActor () -> Void
    /// Beside the list of pages: a save or a publish started or ended.
    private var onSaving: (@MainActor (Bool) -> Void)?
    /// Beside the list of pages: the version that is live now.
    private var onPublished: (@MainActor (Int) -> Void)?

    public init(
        businessId: String,
        pageId: String,
        pageTitle: String,
        onBack: @escaping @MainActor () -> Void
    ) {
        _viewModel = State(
            initialValue: BusinessPageBlocksViewModel(businessId: businessId, pageId: pageId)
        )
        self.pageTitle = pageTitle
        self.onBack = onBack
    }

    /// Beside the list of pages (`ListBesideDetail`). It has no Back: the list's Back and rows ask about unsaved edits
    /// (`BesideForm`).
    init(
        businessId: String,
        pageId: String,
        pageTitle: String,
        onSaving: @escaping @MainActor (Bool) -> Void,
        onPublished: @escaping @MainActor (Int) -> Void
    ) {
        self.init(businessId: businessId, pageId: pageId, pageTitle: pageTitle) {}
        self.onSaving = onSaving
        self.onPublished = onPublished
    }

    /// Test seam.
    init(
        viewModel: BusinessPageBlocksViewModel,
        pageTitle: String,
        onBack: @escaping @MainActor () -> Void
    ) {
        _viewModel = State(initialValue: viewModel)
        self.pageTitle = pageTitle
        self.onBack = onBack
    }

    public var body: some View {
        if isOpenedBesideList {
            besideList
        } else {
            pushed
        }
    }

    /// A screen of its own, with its Back and the preview switch in the navigation bar.
    private var pushed: some View {
        editor
            .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
            .navigationTitle(pageTitle.isEmpty ? "Page editor" : pageTitle)
            .navigationBarTitleDisplayMode(.inline)
            .navigationBarBackButtonHidden(true)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button { requestBack() } label: {
                        Icon(.arrowLeft, size: 20, color: Theme.Color.appText)
                    }
                    .accessibilityLabel("Back")
                    .accessibilityIdentifier("businessPageBlocks.back")
                }
                // Beside the blocks on a wide window the page is always in view, so there is nothing to switch.
                if !isWide {
                    ToolbarItem(placement: .topBarTrailing) {
                        previewSwitch { previewIcon }
                    }
                }
            }
            .alert("Discard unsaved edits?", isPresented: $showsDiscardConfirm) {
                Button("Discard edits", role: .destructive) { requestBack(discardingChanges: true) }
                Button("Keep editing", role: .cancel) {}
            }
    }

    /// The navigation bar is the list's: the page's name and the preview switch go over the blocks.
    private var besideList: some View {
        VStack(spacing: Spacing.s0) {
            HStack(spacing: Spacing.s2) {
                Text(pageTitle.isEmpty ? "Page editor" : pageTitle)
                    .scaledFont(20, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier("businessPageBlocks.title")
                Spacer(minLength: Spacing.s2)
                if !isWide {
                    previewSwitch {
                        previewIcon
                            .frame(width: 44, height: 44)
                            .contentShape(Rectangle())
                            .pointerHighlight(cornerRadius: Radii.md)
                    }
                    .buttonStyle(.plain)
                }
            }
            .frame(minHeight: 44)
            .padding(.horizontal, Spacing.s4)
            .padding(.top, Spacing.s2)
            editor
        }
        .background(Theme.Color.appBg)
        .hasUnsavedChanges(viewModel.hasChanges)
        .onChange(of: viewModel.isSaving || viewModel.isPublishing) { _, isSaving in onSaving?(isSaving) }
        .onChange(of: viewModel.publishedRevision) { _, revision in onPublished?(revision) }
    }

    /// The blocks, or the page as visitors see it.
    private func previewSwitch(@ViewBuilder label: () -> some View) -> some View {
        Button { viewModel.isPreviewing.toggle() } label: { label() }
            .accessibilityLabel(viewModel.isPreviewing ? "Exit preview" : "Preview")
            .accessibilityIdentifier("businessPageBlocks.previewToggle")
    }

    private var previewIcon: some View {
        Icon(
            viewModel.isPreviewing ? .pencil : .eye,
            size: 20,
            color: viewModel.isPreviewing ? Theme.Color.business : Theme.Color.appText
        )
    }

    private var editor: some View {
        ZStack(alignment: .bottom) {
            content
            if let toast = viewModel.toastMessage {
                ToastView(message: ToastMessage(text: toast, kind: .neutral))
                    .padding(.bottom, Spacing.s16)
                    .dismissToast(after: toast, minimum: 2) {
                        viewModel.toastMessage = nil
                    }
            }
        }
        .background(Theme.Color.appBg)
        .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .readsPlaceHinge($hinge)
        // Where the blocks stand beside the page (an iPad window, the open Duo held sideways) the editor takes the
        // window's whole width.
        .readableColumnWidens(
            from: WideLayout.isBigScreen && !dynamicTypeSize.isAccessibilitySize ? WideLayout.minimumScreenWidth : .infinity
        )
        // Back asks before unsaved edits are dropped; the edge swipe would leave without asking.
        .swipeBackDisabled(viewModel.hasChanges || viewModel.isSaving || viewModel.isPublishing)
        .task { await viewModel.load() }
        .refreshable { await viewModel.refresh() }
        .sheet(isPresented: pickerBinding) {
            BusinessPageBlockTypePicker(
                onSelect: { kind in
                    viewModel.showsPicker = false
                    viewModel.addBlock(kind: kind)
                },
                onClose: { viewModel.showsPicker = false }
            )
        }
        .sheet(item: editingBinding) { target in
            BusinessPageBlockEditorSheet(
                block: target.block,
                onSave: { updated in
                    viewModel.update(at: target.index, to: updated)
                    viewModel.editingIndex = nil
                },
                onClose: { viewModel.editingIndex = nil }
            )
        }
        // An alert keeps Cancel; iOS 27 shows a confirmation dialog as a popover with only the destructive choice.
        .alert("Delete block", isPresented: deleteBinding) {
            Button("Delete block", role: .destructive) {
                if let index = viewModel.pendingDeleteIndex {
                    viewModel.deleteBlock(at: index)
                }
                viewModel.pendingDeleteIndex = nil
            }
            .accessibilityIdentifier("businessPageBlocks.deleteConfirm")
            Button("Cancel", role: .cancel) { viewModel.pendingDeleteIndex = nil }
        } message: {
            Text("Remove this block? It disappears from the draft until you undo it by re-adding it.")
        }
        .accessibilityIdentifier("businessPageBlocks.screen")
    }

    // MARK: - States

    @ViewBuilder private var content: some View {
        switch viewModel.state {
        case .loading:
            loadingSkeleton
        case let .error(message):
            ErrorState(
                headline: "Couldn't load this page",
                message: message
            ) { await viewModel.refresh() }
                .accessibilityIdentifier("businessPageBlocks.error")
        case .loaded:
            // A wide window: the blocks on the left, the page as visitors will see it on the right, following every
            // edit. Elsewhere one or the other, as on a phone. Each keeps its place, so turning or resizing the window
            // keeps where the list was scrolled to.
            HStack(spacing: Spacing.s0) {
                if isWide || !viewModel.isPreviewing {
                    editorBody
                        .frame(width: isWide ? blocksWidth : nil)
                }
                if isWide { betweenPanes }
                if isWide || viewModel.isPreviewing {
                    previewBody(showsExit: !isWide)
                }
            }
        }
    }

    /// A window that holds two columns (the shared rule).
    private var isWide: Bool {
        WideLayout.splits(width: width, dynamicTypeSize: dynamicTypeSize)
    }

    /// The blocks' side of a wide window: up to the Duo's fold, else two fifths of it.
    private var blocksWidth: CGFloat {
        foldGap > 0 ? ListBesideDetailWidth.list(in: width, hinge: hinge) : max(380, (width * 0.42).rounded())
    }

    /// Between the two sides: the Duo's fold; none elsewhere.
    private var foldGap: CGFloat {
        ListBesideDetailWidth.foldGap(in: width, hinge: hinge)
    }

    @ViewBuilder private var betweenPanes: some View {
        if foldGap > 0 { Color.clear.frame(width: foldGap) }
        Rectangle().fill(Theme.Color.appBorder).frame(width: 1).ignoresSafeArea(edges: .bottom)
    }

    /// The blocks as gray cards, and beside them on a wide window the page's first two.
    private var loadingSkeleton: some View {
        HStack(alignment: .top, spacing: Spacing.s0) {
            loadingCards([72, 72, 72, 72])
                .frame(width: isWide ? blocksWidth : nil)
            if isWide {
                betweenPanes
                loadingCards([220, 130])
            }
        }
        .accessibilityIdentifier("businessPageBlocks.loading")
    }

    private func loadingCards(_ heights: [CGFloat]) -> some View {
        VStack(spacing: Spacing.s3) {
            ForEach(Array(heights.enumerated()), id: \.offset) { _, height in
                Shimmer(height: height, cornerRadius: Radii.lg)
            }
            Spacer()
        }
        .padding(Spacing.s4)
    }

    // MARK: - Preview mode

    /// The page as visitors will see it. On a phone it replaces the blocks until Exit preview; beside them on a wide
    /// window it has no Exit.
    private func previewBody(showsExit: Bool) -> some View {
        VStack(spacing: Spacing.s0) {
            HStack(spacing: Spacing.s2) {
                Icon(.eye, size: 16, color: Theme.Color.warning)
                Text(viewModel.hasChanges ? "Preview mode — changes not saved" : "Preview mode — saved draft")
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.warning)
                Spacer()
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, Spacing.s3)
            .background(Theme.Color.warningBg)

            if !showsExit, BusinessPageBlocksPreview.shown(viewModel.blocks, forVisitors: false).isEmpty {
                // Beside the blocks with nothing of them to show.
                BesideListNote(
                    icon: .eye,
                    line: viewModel.blocks.isEmpty
                        ? "Your page shows here as you add blocks."
                        : "Every block is hidden, so visitors see an empty page.",
                    identifier: "businessPageBlocks.previewNote"
                )
                .centeredClearOfFold()
            } else {
                ScrollView {
                    BusinessPageBlocksPreview(blocks: viewModel.blocks)
                        .padding(Spacing.s4)
                }
            }

            if showsExit {
                VStack(spacing: Spacing.s0) {
                    PrimaryButton(title: "Exit preview") { viewModel.isPreviewing = false }
                        .accessibilityIdentifier("businessPageBlocks.exitPreview")
                        .padBottomActionWidth()
                }
                .padding(Spacing.s4)
                .background(Theme.Color.appSurface)
            }
        }
        .accessibilityIdentifier("businessPageBlocks.previewMode")
    }

    // MARK: - Editor mode

    private var editorBody: some View {
        VStack(spacing: Spacing.s0) {
            revisionStrip
            if viewModel.blocks.isEmpty {
                EmptyState(
                    icon: .package,
                    headline: "No blocks yet",
                    subcopy: "Add blocks to build your page content.",
                    cta: EmptyState.CTA(title: "Add block") {
                        await MainActor.run { viewModel.showsPicker = true }
                    }
                )
                .accessibilityIdentifier("businessPageBlocks.empty")
            } else {
                ScrollView {
                    LazyVStack(spacing: Spacing.s2) {
                        ForEach(Array(viewModel.blocks.enumerated()), id: \.element.localId) { index, block in
                            blockCard(index: index, block: block)
                                .listKeyHighlight(block.id, cornerRadius: Radii.md)
                        }
                    }
                    .padding(Spacing.s4)
                }
                .listKeys(viewModel.blocks, isOn: !viewModel.isBusy) { block in
                    viewModel.editingIndex = viewModel.blocks.firstIndex { $0.id == block.id }
                }
            }
            bottomBar
        }
        .disabled(viewModel.isBusy)
    }

    private func requestBack(discardingChanges: Bool = false) {
        guard !viewModel.isSaving, !viewModel.isPublishing else {
            viewModel.toastMessage = "Wait for the current update to finish, then try again."
            return
        }
        if viewModel.hasChanges, !discardingChanges {
            showsDiscardConfirm = true
        } else {
            onBack()
        }
    }

    private var revisionStrip: some View {
        actionLayout {
            if viewModel.publishedRevision > 0 {
                Text("v\(viewModel.publishedRevision)")
                    .scaledFont(12)
                    .foregroundStyle(Theme.Color.success)
                    .accessibilityIdentifier("businessPageBlocks.publishedRevision")
            } else {
                Text("Unpublished")
                    .scaledFont(12)
                    .foregroundStyle(Theme.Color.appTextMuted)
            }
            if viewModel.hasChanges {
                HStack(spacing: Spacing.s2) {
                    Circle()
                        .fill(Theme.Color.warningSolid)
                        .frame(width: 6, height: 6)
                        .accessibilityHidden(true)
                    Text("Unsaved")
                        .scaledFont(12)
                        .foregroundStyle(Theme.Color.warning)
                        .accessibilityIdentifier("businessPageBlocks.unsaved")
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, Spacing.s2)
    }

    private func blockCard(index: Int, block: BusinessPageBlock) -> some View {
        let entry = BusinessPageBlockRegistry.entry(for: block.kind)
        return VStack(spacing: Spacing.s0) {
            Button {
                viewModel.editingIndex = index
            } label: {
                HStack(spacing: Spacing.s3) {
                    ZStack {
                        RoundedRectangle(cornerRadius: Radii.sm, style: .continuous)
                            .fill(Theme.Color.primary50)
                            .frame(width: 32, height: 32)
                        Icon(entry.icon, size: 16, color: Theme.Color.primaryInk)
                    }
                    VStack(alignment: .leading, spacing: 2) {
                        Text(entry.label)
                            .scaledFont(16)
                            .foregroundStyle(Theme.Color.appTextStrong)
                        Text(block.summaryLine)
                            .scaledFont(12)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .lineLimit(dynamicTypeSize.isAccessibilitySize ? nil : 1)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    Spacer()
                    if !block.isVisible {
                        Icon(.eyeOff, size: 16, color: Theme.Color.warning)
                    }
                    Icon(.chevronRight, size: 16, color: Theme.Color.appTextMuted)
                }
                .padding(Spacing.s3)
                .contentShape(Rectangle())
                .pointerRowHover()
            }
            .buttonStyle(.plain)
            // A hidden block says so: the eye-off icon alone is not announced.
            .accessibilityValue(block.isVisible ? "" : "Hidden from visitors")
            .accessibilityIdentifier("businessPageBlocks.block.\(index)")

            Divider().overlay(Theme.Color.appBorderSubtle)

            blockActions(index: index)
        }
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .overlay {
            RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                .strokeBorder(
                    block.isVisible ? Theme.Color.appBorder : Theme.Color.warningLight,
                    lineWidth: 1
                )
        }
    }

    private func blockActions(index: Int) -> some View {
        HStack(spacing: Spacing.s2) {
            Button { viewModel.moveUp(index) } label: {
                Icon(
                    .arrowUp,
                    size: 16,
                    color: index == 0 ? Theme.Color.appBorderStrong : Theme.Color.appTextSecondary
                )
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
                .pointerHighlight()
            }
            .buttonStyle(.plain)
            .disabled(index == 0)
            .accessibilityLabel("Move up")
            .accessibilityIdentifier("businessPageBlocks.moveUp.\(index)")

            Button { viewModel.moveDown(index) } label: {
                Icon(
                    .arrowDown,
                    size: 16,
                    color: index == viewModel.blocks.count - 1
                        ? Theme.Color.appBorderStrong
                        : Theme.Color.appTextSecondary
                )
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
                .pointerHighlight()
            }
            .buttonStyle(.plain)
            .disabled(index == viewModel.blocks.count - 1)
            .accessibilityLabel("Move down")
            .accessibilityIdentifier("businessPageBlocks.moveDown.\(index)")

            Spacer()

            Button { viewModel.pendingDeleteIndex = index } label: {
                Icon(.trash2, size: 16, color: Theme.Color.error)
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
                    .pointerHighlight()
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Delete block")
            .accessibilityIdentifier("businessPageBlocks.delete.\(index)")
        }
        .padding(.horizontal, Spacing.s3)
    }

    private var bottomBar: some View {
        HStack(spacing: Spacing.s2) {
            Button { viewModel.showsPicker = true } label: {
                Icon(.plus, size: 18, color: Theme.Color.appTextStrong)
                    .frame(width: 44, height: 44)
                    .background(Theme.Color.appSurface)
                    .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                    .overlay {
                        RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                            .strokeBorder(Theme.Color.appBorder, lineWidth: 1)
                    }
                    .pointerLift()
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Add block")
            .accessibilityIdentifier("businessPageBlocks.addBlock")
            saveActions
        }
        .padding(Spacing.s4)
        .background(Theme.Color.appSurface)
    }

    private var actionLayout: AnyLayout {
        dynamicTypeSize.isAccessibilitySize && horizontalSizeClass != .regular
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.s2))
            : AnyLayout(HStackLayout(spacing: Spacing.s2))
    }

    private var saveActions: some View {
        actionLayout {
            GhostButton(
                title: "Save draft",
                isLoading: viewModel.isSaving,
                isEnabled: viewModel.hasChanges && !viewModel.isBusy
            ) {
                await viewModel.saveDraft()
            }
            .accessibilityIdentifier("businessPageBlocks.saveDraft")

            PrimaryButton(
                title: "Publish",
                isLoading: viewModel.isPublishing,
                isEnabled: !viewModel.blocks.isEmpty && !viewModel.isBusy
            ) {
                await viewModel.publish()
            }
            .accessibilityIdentifier("businessPageBlocks.publish")
        }
    }

    // MARK: - Bindings

    private struct EditingTarget: Identifiable {
        let index: Int
        let block: BusinessPageBlock
        var id: String {
            block.localId
        }
    }

    private var editingBinding: Binding<EditingTarget?> {
        Binding(
            get: {
                guard let index = viewModel.editingIndex,
                      viewModel.blocks.indices.contains(index) else { return nil }
                return EditingTarget(index: index, block: viewModel.blocks[index])
            },
            set: { if $0 == nil { viewModel.editingIndex = nil } }
        )
    }

    private var deleteBinding: Binding<Bool> {
        Binding(
            get: { viewModel.pendingDeleteIndex != nil },
            set: { if !$0 { viewModel.pendingDeleteIndex = nil } }
        )
    }

    private var pickerBinding: Binding<Bool> {
        Binding(
            get: { viewModel.showsPicker },
            set: { viewModel.showsPicker = $0 }
        )
    }
}
