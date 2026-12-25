//
//  HomeRecordsView.swift
//  Pantopus
//
//  Home Records — the linked-asset hub behind the Mailbox. Overview:
//  auto-detect banner, room filter chips, and the asset index. Drill-in:
//  asset details + its linked mail, each row pushing the mail item.
//
//  Four states per the Block 2F rule: shimmer skeleton, `EmptyState`,
//  loaded, `ErrorState` with Retry wired to `refresh()`.
//
//  Mirrors `ui/screens/mailbox/home_records/HomeRecordsScreen.kt`.
//

// swiftlint:disable type_body_length file_length

import SwiftUI

public struct HomeRecordsView: View {
    @State private var viewModel: HomeRecordsViewModel
    /// How many assets lie side by side, for the arrow keys.
    @State private var across = 1
    /// What the suggestions to link take in their sheet, margins included.
    @State private var suggestionsHeight: CGFloat = 0

    public init(viewModel: HomeRecordsViewModel) {
        _viewModel = State(initialValue: viewModel)
    }

    public var body: some View {
        VStack(spacing: Spacing.s0) {
            header
            if let asset = viewModel.selectedAsset {
                assetDetail(asset)
            } else {
                overview
            }
        }
        .background(Theme.Color.appBg)
        .navigationBarBackButtonHidden(true)
        // On an iPad window wide enough the assets lie in a grid across it and an asset's details sit beside its mail.
        .wideColumnsScreen()
        .accessibilityIdentifier("homeRecords")
        .task { await viewModel.load() }
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .overlay(alignment: .bottom) { bottomOverlay }
        .sheet(
            isPresented: Binding(
                get: { viewModel.showsSuggestions },
                set: { viewModel.showsSuggestions = $0 }
            )
        ) {
            suggestionsSheet
        }
        .confirmationDialog(
            "Link to which asset?",
            isPresented: Binding(
                get: { viewModel.pendingLinkMailId != nil },
                set: { if !$0 { viewModel.cancelLink() } }
            ),
            titleVisibility: .visible,
            presenting: viewModel.pendingLinkMailId
        ) { mailId in
            ForEach(viewModel.allAssets) { asset in
                Button(asset.name) {
                    Task { await viewModel.linkPendingMail(mailId, to: asset) }
                }
                .accessibilityIdentifier("homeRecords_linkTo_\(asset.id)")
            }
            Button("Cancel", role: .cancel) { viewModel.cancelLink() }
        }
    }

    // MARK: - Header

    private var header: some View {
        HStack(spacing: Spacing.s3) {
            Button(action: { viewModel.tapBack() }, label: {
                Icon(.arrowLeft, size: 20, color: Theme.Color.appText)
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
                    .pointerHighlight(cornerRadius: Radii.pill)
            })
            .buttonStyle(.plain)
            .accessibilityLabel(viewModel.selectedAsset == nil ? "Back to Mailbox" : "Back to records")
            .accessibilityIdentifier("homeRecords_back")
            VStack(alignment: .leading, spacing: 1) {
                Text(viewModel.selectedAsset?.name ?? "Home Records")
                    .font(.system(size: 18, weight: .bold))
                    .foregroundStyle(Theme.Color.appText)
                    .lineLimit(1)
                Text(subtitle)
                    .font(.system(size: 11))
                    .foregroundStyle(Theme.Color.appTextMuted)
                    .lineLimit(1)
            }
            Spacer(minLength: Spacing.s0)
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.bottom, Spacing.s2)
        .topBarSpansWindow()
    }

    private var subtitle: String {
        if let asset = viewModel.selectedAsset {
            let parts = [asset.room, asset.manufacturer].compactMap { $0 }
            return parts.isEmpty ? "No room recorded" : parts.joined(separator: " · ")
        }
        guard case let .loaded(assets, _) = viewModel.state else {
            return "Warranties, receipts, and repairs"
        }
        return "\(assets.count) asset\(assets.count == 1 ? "" : "s") tracked"
    }

    // MARK: - Overview

    @ViewBuilder
    private var overview: some View {
        switch viewModel.state {
        case .loading:
            skeleton
        case .loaded:
            loadedOverview
        case .empty:
            ScrollView {
                VStack(spacing: Spacing.s3) {
                    autoDetect
                        .mailPadFormWidth(MailPadLayout.barWidth)
                    EmptyState(
                        icon: .home,
                        headline: "No assets yet",
                        subcopy: """
                        Link mail items to home assets to track warranties, \
                        receipts, and repairs in one place.
                        """,
                        tint: Theme.Color.homeBg,
                        accent: Theme.Color.home
                    )
                    .frame(maxWidth: .infinity, minHeight: 320)
                }
                .padding(.horizontal, Spacing.s4)
            }
            .refreshable { await viewModel.refresh() }
            .accessibilityIdentifier("homeRecords_empty")
        case let .error(message):
            ScrollView {
                ErrorState(headline: "Couldn't load home records", message: message) {
                    await viewModel.refresh()
                }
                .frame(maxWidth: .infinity, minHeight: 360)
            }
            .refreshable { await viewModel.refresh() }
            .accessibilityIdentifier("homeRecords_error")
        }
    }

    private var loadedOverview: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                if WideLayout.mayBeBigScreen {
                    // As wide as one of the cards under it: its button stays beside its words, not at the far edge.
                    MailCardGrid { autoDetect }
                } else {
                    autoDetect
                }
                if viewModel.rooms.count > 1 {
                    roomChips
                }
                if WideLayout.mayBeBigScreen {
                    // On a big screen, as many assets across as fit at a phone card's width.
                    if !viewModel.filteredAssets.isEmpty {
                        MailCardGrid(across: $across) {
                            assetCards
                        }
                    }
                } else {
                    assetCards
                }
                if viewModel.filteredAssets.isEmpty {
                    Text("No assets in this room.")
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.Color.appTextMuted)
                        .frame(maxWidth: .infinity, alignment: .center)
                        .padding(.vertical, Spacing.s10)
                        .accessibilityIdentifier("homeRecords_roomEmpty")
                }
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.bottom, Spacing.s10)
        }
        .refreshable { await viewModel.refresh() }
        .mailCardGridWidens()
        .accessibilityIdentifier("homeRecords_list")
        .modifier(MailCardKeys(grids: [viewModel.filteredAssets.map(\.id)], across: across) { id in
            if let asset = viewModel.filteredAssets.first(where: { $0.id == id }) { viewModel.openAsset(asset) }
        })
    }

    private var assetCards: some View {
        ForEach(viewModel.filteredAssets) { asset in
            AssetLinkCard(asset: asset) { viewModel.openAsset(asset) }
                .listOfRowsKeyHighlight(asset.id)
        }
    }

    private var autoDetect: some View {
        AutoDetectBanner(
            detectionCount: viewModel.detections.count,
            isScanning: viewModel.isScanning,
            onScan: { Task { await viewModel.runAutoDetect() } },
            onReview: { Task { await viewModel.openSuggestions() } }
        )
    }

    /// All in sight on a big screen, on more lines where they need them; a phone's row scrolls sideways.
    private var roomChips: some View {
        BizChipRow(spacing: WideLayout.isBigScreen ? Spacing.s3 : Spacing.s2) {
            roomChip(label: "All", room: nil)
            ForEach(viewModel.rooms, id: \.self) { room in
                roomChip(label: room, room: room)
            }
        }
        .padding(.vertical, WideLayout.isBigScreen ? 7 : 0)
        .frame(height: WideLayout.isBigScreen ? nil : 40)
    }

    private func roomChip(label: String, room: String?) -> some View {
        let active = viewModel.roomFilter == room
        return Button(action: { viewModel.selectRoom(room) }, label: {
            Text(label)
                .font(.system(size: 12, weight: .bold))
                .foregroundStyle(active ? Theme.Color.appTextInverse : Theme.Color.appTextSecondary)
                .padding(.horizontal, 14)
                .padding(.vertical, 6)
                .background(active ? Theme.Color.homeSolid : Theme.Color.appSurfaceSunken)
                .clipShape(Capsule())
                .pointerLift(cornerRadius: Radii.pill)
                .mailTapReach(vertical: 9)
        })
        .buttonStyle(.plain)
        .accessibilityIdentifier("homeRecords_room_\(room ?? "all")")
        .accessibilityAddTraits(active ? [.isSelected] : [])
    }

    private var skeleton: some View {
        ScrollView {
            MailLoadingGrid(count: 5) {
                HStack(spacing: Spacing.s3) {
                    Shimmer(width: 42, height: 42, cornerRadius: Radii.md)
                    VStack(alignment: .leading, spacing: 5) {
                        Shimmer(width: 150, height: 11, cornerRadius: Radii.xs)
                        Shimmer(width: 90, height: 9, cornerRadius: Radii.xs)
                        Shimmer(width: 120, height: 9, cornerRadius: Radii.xs)
                    }
                    Spacer(minLength: Spacing.s2)
                }
                .padding(Spacing.s3)
                .background(Theme.Color.appSurface)
                .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            }
            .padding(.horizontal, Spacing.s4)
        }
        .mailCardGridWidens()
        .accessibilityIdentifier("homeRecords_loading")
    }

    // MARK: - Asset detail

    @ViewBuilder
    private func assetDetail(_ asset: HomeRecordAsset) -> some View {
        if WideLayout.mayBeBigScreen {
            // The details beside the linked mail, where the window holds two columns.
            ScrollView {
                WideColumns {
                    detailsCard(asset)
                        .placeColumn(.leading, order: 0)
                    linkedMailCard
                        .padding(.top, Spacing.s3)
                        .placeColumn(.trailing, order: 1, trimsTop: Spacing.s3)
                }
                .wideColumnsMargins(Spacing.s4)
                .padding(.bottom, Spacing.s10)
            }
            .accessibilityIdentifier("homeRecords_assetDetail")
        } else {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    detailsCard(asset)
                    linkedMailCard
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.bottom, Spacing.s10)
            }
            .accessibilityIdentifier("homeRecords_assetDetail")
        }
    }

    private func detailsCard(_ asset: HomeRecordAsset) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            SectionHeader("DETAILS")
            if let model = asset.modelNumber {
                detailRow(label: "Model", value: model)
            }
            if let purchased = asset.purchasedLabel {
                detailRow(label: "Purchased", value: purchased)
            }
            HStack {
                Text("Warranty")
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.Color.appTextMuted)
                Spacer(minLength: Spacing.s2)
                Text(asset.warranty.label)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(asset.warranty.tint)
            }
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
    }

    private func detailRow(label: String, value: String) -> some View {
        HStack {
            Text(label)
                .font(.system(size: 13))
                .foregroundStyle(Theme.Color.appTextMuted)
            Spacer(minLength: Spacing.s2)
            Text(value)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
                .multilineTextAlignment(.trailing)
        }
    }

    private var linkedMailCard: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            switch viewModel.detailState {
            case .loading:
                SectionHeader("LINKED MAIL")
                ForEach(0..<3, id: \.self) { _ in
                    Shimmer(height: 12, cornerRadius: Radii.xs)
                }
            case let .loaded(mail, _):
                SectionHeader("LINKED MAIL (\(mail.count))")
                if mail.isEmpty {
                    Text("No mail linked to this asset yet.")
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.Color.appTextMuted)
                        .accessibilityIdentifier("homeRecords_assetMail_empty")
                } else {
                    ForEach(mail) { row in
                        mailRow(row)
                    }
                }
            case let .error(message):
                SectionHeader("LINKED MAIL")
                Text(message)
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.Color.appTextMuted)
                Button {
                    Task { await viewModel.retryAssetDetail() }
                } label: {
                    Text("Try again").mailWordHighlight(vertical: 6)
                }
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Theme.Color.primaryInk)
                .accessibilityIdentifier("homeRecords_assetMail_retry")
            }
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
    }

    private func mailRow(_ row: HomeRecordMailRow) -> some View {
        Button(action: { viewModel.openMail(row.id) }, label: {
            HStack(spacing: Spacing.s2) {
                Icon(.mail, size: 14, color: Theme.Color.home)
                VStack(alignment: .leading, spacing: 1) {
                    Text(row.subject)
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                        .lineLimit(WideLayout.isBigScreen ? 2 : 1)
                    if let caption = mailCaption(row) {
                        Text(caption)
                            .font(.system(size: 11))
                            .foregroundStyle(Theme.Color.appTextMuted)
                            .lineLimit(1)
                    }
                }
                .multilineTextAlignment(.leading)
                Spacer(minLength: Spacing.s2)
                Icon(.chevronRight, size: 14, color: Theme.Color.appBorderStrong)
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
            .mailRowHover()
        })
        .buttonStyle(.plain)
        .accessibilityIdentifier("homeRecords_mail_\(row.id)")
    }

    private func mailCaption(_ row: HomeRecordMailRow) -> String? {
        let parts = [row.senderName, row.deliveredLabel].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    // MARK: - Suggestions sheet

    private var suggestionsSheet: some View {
        NavigationStack {
            Group {
                if viewModel.isLoadingSuggestions {
                    if WideLayout.isBigScreen {
                        ScrollView {
                            suggestionGrid(count: viewModel.detections.count) {
                                ForEach(0..<max(1, viewModel.detections.count), id: \.self) { _ in
                                    Shimmer(height: 56, cornerRadius: Radii.lg)
                                }
                            }
                        }
                    } else {
                        VStack(spacing: Spacing.s3) {
                            ForEach(0..<4, id: \.self) { _ in
                                Shimmer(height: 46, cornerRadius: Radii.lg)
                            }
                            Spacer(minLength: Spacing.s0)
                        }
                        .padding(Spacing.s4)
                    }
                } else if viewModel.suggestions.isEmpty {
                    EmptyState(
                        icon: .fileSearch,
                        headline: "Nothing left to link",
                        subcopy: """
                        Every asset mention we found in your recent mail is \
                        already linked.
                        """,
                        tint: Theme.Color.homeBg,
                        accent: Theme.Color.home
                    )
                } else {
                    ScrollView {
                        suggestionGrid(count: viewModel.suggestions.count) {
                            ForEach(viewModel.suggestions) { suggestion in
                                suggestionRow(suggestion)
                            }
                        }
                    }
                }
            }
            .background(Theme.Color.appBg)
            .navigationTitle("Link suggestions")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Done") { viewModel.dismissSuggestions() }
                        .accessibilityIdentifier("homeRecords_suggestions_done")
                }
            }
        }
        .frame(idealHeight: suggestionsCardHeight)
        .closesOnEscape("Done") { viewModel.dismissSuggestions() }
        // A page-wide card as tall as its suggestions on an iPad, half the open Duo's height to begin with; a phone's
        // full sheet as before.
        .presentationSizingPageFittedOnIPad(WideLayout.isBigScreen ? [.medium, .large] : [.large])
        .accessibilityIdentifier("homeRecords_suggestions")
    }

    /// The navigation stack doesn't pass its content's height on, so the card is told it: the title bar and what the
    /// suggestions take, about 64 pt a line of two until they are measured; the note's where nothing is left to link.
    private var suggestionsCardHeight: CGFloat {
        let count = viewModel.isLoadingSuggestions ? viewModel.detections.count : viewModel.suggestions.count
        if count == 0 { return 400 }
        return 64 + (suggestionsHeight > 0 ? suggestionsHeight : CGFloat((count + 1) / 2) * 64 + Spacing.s8)
    }

    /// One under the other on a phone, two across where the card holds them, so a name and its sender keep to a line
    /// each; a single one isn't stretched across the card.
    private func suggestionGrid(count: Int, @ViewBuilder rows: () -> some View) -> some View {
        LazyVGrid(
            columns: WideLayout.gridColumns(phone: 1, minimum: MailPadLayout.sheetRow, spacing: Spacing.s2),
            spacing: Spacing.s2,
            content: rows
        )
        .mailPadFormWidth(count == 1 ? MailPadLayout.barWidth : .infinity)
        .padding(Spacing.s4)
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { suggestionsHeight = $0 }
    }

    private func suggestionRow(_ suggestion: HomeRecordSuggestion) -> some View {
        HStack(spacing: Spacing.s3) {
            Icon(.sparkles, size: 18, color: Theme.Color.warning)
            VStack(alignment: .leading, spacing: 1) {
                Text(suggestion.candidateName)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                    .lineLimit(2)
                Text(suggestionCaption(suggestion))
                    .font(.system(size: 11))
                    .foregroundStyle(Theme.Color.appTextMuted)
            }
            Spacer(minLength: Spacing.s2)
            Button(action: { viewModel.requestLink(mailId: suggestion.id) }, label: {
                Text("Link")
                    .font(.system(size: 12, weight: .bold))
                    .foregroundStyle(Theme.Color.appTextInverse)
                    .padding(.horizontal, Spacing.s3)
                    .padding(.vertical, 7)
                    .background(Theme.Color.homeSolid)
                    .clipShape(Capsule())
                    .pointerLift(cornerRadius: Radii.pill)
                    .mailTapReach(horizontal: Spacing.s1, vertical: Spacing.s2)
            })
            .buttonStyle(.plain)
            .disabled(viewModel.allAssets.isEmpty)
            .accessibilityIdentifier("homeRecords_suggestion_link_\(suggestion.id)")
        }
        .padding(Spacing.s3)
        // As tall as the one beside it.
        .frame(maxHeight: WideLayout.isBigScreen ? .infinity : nil)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .accessibilityIdentifier("homeRecords_suggestion_\(suggestion.id)")
    }

    private func suggestionCaption(_ suggestion: HomeRecordSuggestion) -> String {
        let brand = suggestion.candidateBrand.map { "\($0) · " } ?? ""
        return "\(brand)\(suggestion.confidencePercent)% match"
    }

    // MARK: - Undo / toast

    private var bottomOverlay: some View {
        VStack(spacing: Spacing.s2) {
            if let undo = viewModel.undoableLink {
                HStack(spacing: Spacing.s3) {
                    Text("Linked to \(undo.assetName)")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Theme.Color.appTextInverse)
                    Spacer(minLength: Spacing.s2)
                    Button {
                        Task { await viewModel.undoLastLink() }
                    } label: {
                        Text("Undo").mailWordHighlight(vertical: 6)
                    }
                    .font(.system(size: 13, weight: .bold))
                    .foregroundStyle(Theme.Color.appTextInverse)
                    .accessibilityIdentifier("homeRecords_undoLink")
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.vertical, Spacing.s3)
                .background(Theme.Color.appText.opacity(0.92))
                .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                // Dark under white words in dark mode too (appText is near white there).
                .environment(\.colorScheme, .light)
                // Not stretched across an iPad window.
                .mailPadBarWidth()
                // Half folded like a book, the iPhone Duo keeps it on the larger page beside the fold.
                .besideFold()
                .padding(.horizontal, Spacing.s4)
                .accessibilityIdentifier("homeRecords_undoBar")
            }
            if let toast = viewModel.toast {
                Text(toast)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.Color.appTextInverse)
                    .padding(.horizontal, Spacing.s4)
                    .padding(.vertical, Spacing.s2)
                    .background(Theme.Color.appText.opacity(0.9))
                    .clipShape(Capsule())
                    // Dark under white words in dark mode too (appText is near white there).
                    .environment(\.colorScheme, .light)
                    // Half folded like a book, the Duo shows it beside the fold rather than across it.
                    .besideFoldKeepingSize()
                    .accessibilityIdentifier("homeRecords_toast")
                    .task {
                        try? await Task.sleep(nanoseconds: 2_200_000_000)
                        viewModel.consumeToast()
                    }
            }
        }
        .padding(.bottom, Spacing.s10)
    }
}
