//
//  AssistantMemoryView.swift
//  Pantopus
//
//  Settings → What Pantopus remembers
//  (`docs/product/ai-assistant-phase3-contract-2026-10-22.md` §5.7), in the
//  Settings list style (Security & devices): the header line, the yearly
//  "Still right?" line, one row per item with its caption, Edit and Delete by
//  swipe, and Forget everything at the bottom. Loading, empty, loaded and
//  error states. Reached from the Privacy group and `pantopus://settings/memory`.
//  On a big screen a fact opens beside the list to be edited, instead of over it.
//

import SwiftUI

struct AssistantMemoryView: View {
    @State private var viewModel: AssistantMemoryViewModel
    /// Words typed beside the list and not saved, by fact: opening another one doesn't lose them.
    @State private var drafts: [String: String] = [:]
    /// Why each fact's words couldn't be saved, until they are changed.
    @State private var saveErrors: [String: String] = [:]
    /// Over the list, on a phone: a preference, or what may be learned from.
    @State private var over: MemoryPage?
    private let onBack: @MainActor () -> Void

    init(viewModel: AssistantMemoryViewModel = AssistantMemoryViewModel(), onBack: @escaping @MainActor () -> Void) {
        _viewModel = State(initialValue: viewModel)
        self.onBack = onBack
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            SettingsTopBar(title: "What Pantopus remembers", onBack: onBack)
            content
        }
        .background(Theme.Color.appBg)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .task { await viewModel.load() }
        // Opened by a link before the app knew it: preferences are listed as what they are.
        .onChange(of: DealLearningFlags.shared.isOn) { Task { await viewModel.refresh() } }
        .overlay(alignment: .bottom) {
            if let toast = viewModel.toast {
                ToastView(message: toast)
                    .padding(.bottom, Spacing.s6)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
                    .accessibilityIdentifier("memory.toast")
                    .dismissToast(after: toast) { viewModel.toast = nil }
            }
        }
        .animation(.easeInOut(duration: 0.2), value: viewModel.toast)
        .alert(viewModel.forgetAllTitle, isPresented: $viewModel.isForgetAllConfirmPresented) {
            Button("Cancel", role: .cancel) {}
            Button("Forget everything", role: .destructive) {
                Task { await viewModel.forgetAll() }
            }
        } message: {
            Text(viewModel.forgetAllLine)
        }
        .sheet(item: $viewModel.editing) { row in
            // From the words typed beside the list, if any: a window made narrow edits here.
            AssistantMemoryEditor(row: row, draft: drafts[row.id]) { fact in
                let isBusy = viewModel.busyIds.contains(row.id)
                let problem = await viewModel.save(row, fact: fact)
                if problem == nil, !isBusy { dropDraft(of: row) }
                return problem
            } onCancel: {
                dropDraft(of: row)
            }
        }
        .navigationDestination(item: $over) { page in
            MemoryPageView(page: page, onBack: { over = nil }, onOpen: { over = $0 })
                .readableColumn()
                .toolbar(.hidden, for: .navigationBar)
                .pushedPage(page)
        }
        .onChange(of: over) { before, after in if before != nil, after == nil { Task { await viewModel.refresh() } } }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("memory.screen")
    }

    // MARK: - States

    @ViewBuilder private var content: some View {
        switch viewModel.state {
        case let .error(message):
            ScrollView {
                ErrorState(headline: "Couldn\u{2019}t load what Pantopus remembers", message: message) {
                    await viewModel.load()
                }
                .padding(.horizontal, Spacing.s5)
                .padding(.top, Spacing.s16)
            }
            .accessibilityIdentifier("memory.error")
        case .empty:
            ScrollView {
                VStack(spacing: Spacing.s4) {
                    header
                    if !viewModel.touched.isEmpty { TouchedList(touched: viewModel.touched) { DeepLinkRouter.shared.handle(path: $0) } }
                    if DealLearningFlags.shared.isOn {
                        PlaceGroupSurface(horizontalPadding: Spacing.s4) { learningRow { over = .learning } }
                    }
                    EmptyState(
                        icon: .bookmark,
                        headline: "Nothing yet",
                        subcopy: "Ask Pantopus to remember something, like your furnace filter size."
                    )
                    .accessibilityIdentifier("memory.empty")
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.top, Spacing.s4)
            }
            .refreshable { [weak viewModel] in await viewModel?.refresh() }
        // The loading rows stand in the list's own column, so nothing moves when it arrives.
        case .loading, .loaded:
            ListBesideDetail(
                // Deleted here or on another device: nothing is left to edit.
                opened: Binding(get: { opensLearning ? MemoryPage.learningId : openedRow?.id }, set: { viewModel.openedId = $0 }),
                list: { beside in
                    if case .loading = viewModel.state {
                        skeleton
                    } else {
                        ScrollViewReader { proxy in
                            list(beside: beside)
                                // Beside the open fact ↑ ↓ ↩ go through the ones a tap opens there.
                                .listArrowKeys(
                                    beside ? viewModel.rows.filter { $0.editable || $0.isPreference }.map(\.id) : [],
                                    openRow: viewModel.openedId,
                                    proxy: proxy
                                ) { viewModel.openedId = $0 }
                        }
                    }
                },
                detail: { _ in pane },
                placeholder: {
                    if case .loading = viewModel.state {
                        Color.clear
                    } else {
                        besideNote
                    }
                }
            )
        }
    }

    private var openedRow: AssistantMemoryViewModel.Row? {
        viewModel.rows.first { $0.id == viewModel.openedId }
    }

    private func dropDraft(of row: AssistantMemoryViewModel.Row) {
        drafts[row.id] = nil
        saveErrors[row.id] = nil
    }

    private var opensLearning: Bool {
        viewModel.openedId == MemoryPage.learningId && DealLearningFlags.shared.isOn
    }

    @ViewBuilder private var pane: some View {
        if opensLearning {
            MemoryPageView(
                page: .learning,
                onBack: { viewModel.openedId = nil },
                onChanged: { Task { await viewModel.refresh() } },
                onOpen: { viewModel.openedId = $0.memoryId }
            )
        } else if let row = openedRow, row.isPreference {
            MemoryPageView(
                page: .preference(row.id),
                onBack: closePreference,
                onChanged: { Task { await viewModel.refresh() } },
                onOpen: { viewModel.openedId = $0.memoryId }
            )
            .id(row.id)
        } else if let row = openedRow {
            AssistantMemoryPane(
                row: row,
                draft: $drafts[row.id],
                error: $saveErrors[row.id],
                isBusy: viewModel.busyIds.contains(row.id)
            ) { fact in
                let problem = await viewModel.save(row, fact: fact)
                // Another fact is open by now, or this one was deleted on another device: its editor is gone, so the
                // reason shows over the list.
                if let problem, openedRow?.id != row.id {
                    viewModel.toast = ToastMessage(text: problem, kind: .error)
                }
                return problem
            } onClose: {
                if viewModel.openedId == row.id { viewModel.openedId = nil }
            }
        }
    }

    /// Read, changed or forgotten there: the list has it as it is now.
    private func closePreference() {
        viewModel.openedId = nil
        Task { await viewModel.refresh() }
    }

    private func learningRow(_ open: @escaping () -> Void) -> some View {
        LearningRow(
            title: LearningWords.page,
            line: LearningWords.pageLine,
            isOpen: opensLearning,
            identifier: "memory.learning",
            action: open
        )
    }

    // MARK: - Loaded

    private func list(beside: Bool) -> some View {
        List {
            Section {
                header
                    .listRowBackground(Theme.Color.appBg)
                    .listRowInsets(EdgeInsets(top: Spacing.s2, leading: Spacing.s1, bottom: Spacing.s1, trailing: Spacing.s1))
                    .listRowSeparator(.hidden)
            }
            if DealLearningFlags.shared.isOn {
                Section {
                    learningRow { if beside { viewModel.openedId = MemoryPage.learningId } else { over = .learning } }
                        .listRowBackground(opensLearning ? Theme.Color.primary50 : Theme.Color.appSurface)
                }
            }
            // Its own section, so the card gets all four rounded corners (the header row above has none).
            if viewModel.reviewDue {
                Section {
                    reviewLine
                        .listRowBackground(Theme.Color.appSurface)
                }
            }
            Section {
                ForEach(viewModel.rows) { row in
                    listRow(row, beside: beside)
                        .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                            // A preference is forgotten on its own page, which says first what that changes.
                            if !row.isPreference {
                                Button(role: .destructive) {
                                    Task { await viewModel.delete(row) }
                                } label: {
                                    Label("Delete", systemImage: "trash")
                                }
                                .accessibilityIdentifier("memory.delete")
                            }
                            if row.editable {
                                Button {
                                    if beside { viewModel.openedId = row.id } else { viewModel.editing = row }
                                } label: {
                                    Label("Edit", systemImage: "pencil")
                                }
                                .tint(Theme.Color.primary600)
                                .accessibilityIdentifier("memory.edit")
                            }
                        }
                }
            } header: {
                Text("\(viewModel.rows.count) saved", style: .overline)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .accessibilityAddTraits(.isHeader)
            } footer: {
                howToEdit(beside: beside)
            }
            Section {
                Button {
                    viewModel.isForgetAllConfirmPresented = true
                } label: {
                    HStack(spacing: Spacing.s3) {
                        Text("Forget everything")
                            .font(.system(size: 15, weight: .medium))
                            .foregroundStyle(Theme.Color.error)
                        Spacer(minLength: Spacing.s2)
                        if viewModel.isForgettingAll {
                            ProgressView().controlSize(.small)
                        }
                    }
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .pointerRowHoverPastEdges()
                .disabled(viewModel.isForgettingAll)
                .accessibilityIdentifier("memory.forgetAll")
            }
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
        .background(Theme.Color.appBg)
        .refreshable { [weak viewModel] in await viewModel?.refresh() }
        .accessibilityIdentifier("memory.list")
    }

    /// A row; beside the open fact, one that can be edited opens with a tap.
    @ViewBuilder
    private func listRow(_ row: AssistantMemoryViewModel.Row, beside: Bool) -> some View {
        let label = MemoryRow(row: row, isBusy: viewModel.busyIds.contains(row.id))
        if row.isPreference || (beside && row.editable) {
            Button {
                if beside { viewModel.openedId = row.id } else { over = .preference(row.id) }
            } label: {
                label
                    // Drawn a little around the words; the row keeps its size.
                    .padding(6)
                    .listRowEffects(id: row.id, cornerRadius: Radii.md)
                    .padding(-6)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .listRowBackground(viewModel.openedId == row.id ? Theme.Color.primary50 : Theme.Color.appSurface)
            .accessibilityAddTraits(viewModel.openedId == row.id ? .isSelected : [])
        } else {
            label
        }
    }

    /// "It's been a year. Still right?" with Looks right (§5.5).
    private var reviewLine: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            HStack(alignment: .top, spacing: Spacing.s2) {
                Icon(.history, size: 16, color: Theme.Color.primaryInk)
                    .padding(.top, 2)
                    .accessibilityHidden(true)
                Text("It\u{2019}s been a year. Still right?")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
            }
            CompactButton(title: viewModel.isConfirmingReview ? "Saving\u{2026}" : "Looks right", icon: .check) {
                Task { await viewModel.confirmReview() }
            }
            .disabled(viewModel.isConfirmingReview)
            .accessibilityIdentifier("memory.lookRight")
        }
        .padding(.vertical, Spacing.s1)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("memory.review")
    }
}

/// What stands around the list.
private extension AssistantMemoryView {
    /// A preference is changed and forgotten on its own page.
    @ViewBuilder
    func howToEdit(beside: Bool) -> some View {
        if viewModel.rows.contains(where: { !$0.isPreference }) {
            Text(beside ? "Tap one to edit it. Swipe left on it to delete it." : "Swipe left on one to edit or delete it.")
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextMuted)
        }
    }

    var besideNote: some View {
        BesideListNote(
            icon: .bookmark,
            title: "What Pantopus remembers",
            line: viewModel.rows.contains { !$0.isPreference }
                ? "Pick one to change its words here." : "Pick one to see why I use it.",
            identifier: "memory.besidePlaceholder"
        )
    }

    var skeleton: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                Shimmer(height: 12, cornerRadius: Radii.xs)
                    .frame(maxWidth: 260)
                ForEach(0..<4, id: \.self) { _ in
                    VStack(alignment: .leading, spacing: Spacing.s2) {
                        Shimmer(height: 14, cornerRadius: Radii.xs)
                        Shimmer(width: 180, height: 10, cornerRadius: Radii.xs)
                    }
                    .padding(Spacing.s3)
                    .background(Theme.Color.appSurface)
                    .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                }
            }
            .padding(Spacing.s4)
        }
        .accessibilityIdentifier("memory.loading")
    }

    var header: some View {
        HStack(alignment: .top, spacing: Spacing.s2) {
            Icon(.lock, size: 14, color: Theme.Color.appTextSecondary)
                .padding(.top, 2)
                .accessibilityHidden(true)
            Text(AssistantMemoryViewModel.headerLine)
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("memory.header")
    }
}

/// One remembered item: its words, its caption and, when its home was left, why it isn't used.
private struct MemoryRow: View {
    let row: AssistantMemoryViewModel.Row
    let isBusy: Bool

    private var hint: String {
        if row.isPreference { return "" }
        return row.editable ? "Swipe up or down for Edit and Delete." : "Swipe up or down for Delete."
    }

    var body: some View {
        HStack(alignment: .top, spacing: Spacing.s3) {
            VStack(alignment: .leading, spacing: Spacing.s1) {
                Text(row.fact)
                    .pantopusTextStyle(.small)
                    .foregroundStyle(row.notInUse ? Theme.Color.appTextSecondary : Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                Text(row.caption)
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                if row.notInUse {
                    Text(AssistantMemoryViewModel.notInUseLine)
                        .pantopusTextStyle(.caption)
                        .foregroundStyle(Theme.Color.warning)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            Spacer(minLength: Spacing.s0)
            if isBusy {
                ProgressView().controlSize(.small)
            } else if row.isPreference {
                Icon(.chevronRight, size: 15, strokeWidth: 2.25, color: Theme.Color.appTextMuted)
                    .padding(.top, 2)
                    .accessibilityHidden(true)
            }
        }
        .padding(.vertical, Spacing.s1)
        .opacity(isBusy ? 0.6 : 1)
        .accessibilityElement(children: .combine)
        .accessibilityHint(hint)
        .accessibilityIdentifier("memory.row")
    }
}
