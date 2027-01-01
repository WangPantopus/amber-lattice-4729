//
//  UniversalSearchBefore.swift
//  Pantopus
//
//  The main search on a big screen before anything is typed: what was searched for lately, and what can be found.
//  iPhones and the closed Duo keep the short prompt.
//

import SwiftUI

/// The searches a person made on this device, kept for their account only and gone when they sign out.
@MainActor
struct UniversalSearchRecents {
    /// The search they were made in.
    enum Place: String, CaseIterable {
        case everything = "universalSearch"
        case tasks = "gigSearch"

        var keyPrefix: String {
            "pantopus.\(rawValue).recents"
        }
    }

    private let store: RecentQueriesStore?

    /// Nothing is kept where the page never shows it (an iPhone), or for nobody.
    init(of place: Place = .everything) {
        guard WideLayout.mayBeBigScreen, case let .signedIn(user) = AuthManager.shared.state, !user.id.isEmpty else {
            store = nil
            return
        }
        store = RecentQueriesStore(userDefaultsKey: "\(place.keyPrefix).\(user.id)")
    }

    func load() -> [String] {
        store?.load() ?? []
    }

    func record(_ query: String) {
        store?.record(query)
    }

    func remove(_ query: String) {
        store?.remove(query)
    }

    func clear() {
        store?.clear()
    }

    static func signedOut(defaults: UserDefaults = .standard) {
        let prefixes = Place.allCases.map(\.keyPrefix)
        for key in defaults.dictionaryRepresentation().keys where prefixes.contains(where: key.hasPrefix) {
            defaults.removeObject(forKey: key)
        }
    }
}

/// Two columns where they fit: the recent searches, and the kinds of things there are to find.
struct UniversalSearchBefore: View {
    let recents: [String]
    let activeTab: UniversalSearchTab
    let onRecent: @MainActor (String) -> Void
    let onRemoveRecent: @MainActor (String) -> Void
    let onClearRecents: @MainActor () -> Void
    let onKind: @MainActor (UniversalSearchTab) -> Void
    let onBrowseNearbyBusinesses: @MainActor () -> Void

    var body: some View {
        ScrollView {
            VStack(spacing: Spacing.s0) {
                if activeTab == .businesses {
                    UniversalSearchBrowseNearbyCard(onTap: onBrowseNearbyBusinesses)
                        .padding(.top, Spacing.s3)
                        .readableWidth()
                        .frame(maxWidth: .infinity)
                }
                WideColumns {
                    if !recents.isEmpty {
                        recentSearches.placeColumn(.leading, order: 0)
                    }
                    kinds.placeColumn(.trailing, order: 1)
                }
                if activeTab == .people { UniversalSearchInviteButton().padding(.top, Spacing.s5) }
            }
            .wideColumnsMargins()
            .padding(.bottom, Spacing.s4)
        }
        .scrollDismissesKeyboard(.immediately)
        .background(Theme.Color.appBg)
        .accessibilityIdentifier("universalSearchBefore")
    }

    private var recentSearches: some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            header("Recent searches") {
                Button(action: onClearRecents) {
                    Text("Clear")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Theme.Color.primaryInk)
                        .frame(minWidth: 44, minHeight: 44, alignment: .trailing)
                        .contentShape(Rectangle())
                        .pointerHighlight()
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Clear recent searches")
                .accessibilityIdentifier("universalSearchClearRecents")
            }
            card(recents) { entry in
                HStack(spacing: Spacing.s0) {
                    Button { onRecent(entry) } label: {
                        row(icon: .history, tint: Theme.Color.appTextSecondary, title: entry)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Search for \(entry)")
                    .accessibilityIdentifier("universalSearchRecent_\(entry)")
                    Button { onRemoveRecent(entry) } label: {
                        Icon(.x, size: 14, color: Theme.Color.appTextSecondary)
                            .frame(width: 44, height: 44)
                            .contentShape(Rectangle())
                            .pointerHighlight(cornerRadius: Radii.pill)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Remove \(entry) from recent searches")
                    .accessibilityIdentifier("universalSearchRemoveRecent_\(entry)")
                }
            }
        }
    }

    private var kinds: some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            header("What you can find") { EmptyView() }
            card(UniversalSearchTab.launchCases.filter { $0.kind != nil }) { tab in
                if let kind = tab.kind {
                    Button { onKind(tab) } label: {
                        row(
                            icon: kind.icon,
                            tint: kind.accent,
                            title: tab.title,
                            subtitle: kind.searchedBy,
                            isChosen: tab == activeTab
                        )
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(tab == activeTab ? .isSelected : [])
                    .accessibilityIdentifier("universalSearchKind_\(tab.rawValue)")
                }
            }
        }
    }

    /// The same height with and without a button, so the two cards start level.
    private func header(_ title: String, @ViewBuilder trailing: () -> some View) -> some View {
        HStack(spacing: Spacing.s2) {
            Text(title, style: .overline)
                .foregroundStyle(Theme.Color.appTextStrong)
                .accessibilityAddTraits(.isHeader)
            Spacer(minLength: Spacing.s0)
            trailing()
        }
        .frame(minHeight: 44)
        .padding(.top, Spacing.s2)
    }

    private func card<Item: Hashable>(_ items: [Item], @ViewBuilder row: @escaping (Item) -> some View) -> some View {
        VStack(spacing: Spacing.s0) {
            ForEach(items, id: \.self) { item in
                if item != items.first {
                    Divider()
                        .background(Theme.Color.appBorderSubtle)
                        .padding(.leading, Spacing.s12 + Spacing.s3)
                }
                row(item)
            }
        }
        .background(Theme.Color.appSurface)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
    }

    private func row(
        icon: PantopusIcon,
        tint: Color,
        title: String,
        subtitle: String? = nil,
        isChosen: Bool = false
    ) -> some View {
        HStack(spacing: Spacing.s3) {
            Icon(icon, size: 18, color: tint)
                .frame(width: 36)
            VStack(alignment: .leading, spacing: Spacing.s0) {
                Text(title)
                    .pantopusTextStyle(.body)
                    .foregroundStyle(Theme.Color.appText)
                    .lineLimit(2)
                if let subtitle {
                    Text(subtitle)
                        .pantopusTextStyle(.caption)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
            .multilineTextAlignment(.leading)
            Spacer(minLength: Spacing.s0)
            if isChosen {
                Icon(.check, size: 16, color: Theme.Color.primaryInk)
            }
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, Spacing.s2)
        .frame(minHeight: 52)
        .contentShape(Rectangle())
        .pointerRowHover()
    }
}

private extension UniversalSearchKind {
    /// What the server compares the words with.
    var searchedBy: String {
        switch self {
        case .task: "By what needs doing"
        case .person: "By name or username"
        case .beacon: "By name or handle"
        case .business: "By name or city"
        case .home: "By name, address, city or ZIP code"
        }
    }
}

// MARK: - What was searched for

extension UniversalSearchViewModel {
    /// The words are kept once a search was meant: Return was pressed, or something it found was opened.
    func keepSearch() {
        guard trimmedQuery.count >= Self.minimumQueryLength else { return }
        recents.record(trimmedQuery)
        recentSearches = recents.load()
    }

    func readRecentSearches() {
        recentSearches = recents.load()
    }

    func removeRecentSearch(_ words: String) {
        recents.remove(words)
        recentSearches = recents.load()
    }

    func clearRecentSearches() {
        recents.clear()
        recentSearches = []
    }
}

// MARK: - Words

extension UniversalSearchView {
    /// Launch cuts #4 / #1 / #6: the field prompt names only the sources
    /// still searched ("Search people…" with all three hidden).
    static var searchPrompt: String {
        let names = [
            LaunchFeatures.openGigs ? "tasks" : nil,
            "people",
            LaunchFeatures.beacon ? "Beacons" : nil,
            LaunchFeatures.businessDirectory ? "businesses" : nil
        ].compactMap { $0 }
        return "Search \(names.joined(separator: ", "))…"
    }

    /// Launch cuts #4 / #1 / #6: the idle copy names only the sources still
    /// searched ("Find people and homes nearby…" with all three hidden), and what else can be typed.
    static var idleSubcopy: String {
        let names = [
            LaunchFeatures.openGigs ? "tasks" : nil,
            "people",
            LaunchFeatures.beacon ? "Beacons" : nil,
            LaunchFeatures.businessDirectory ? "businesses" : nil,
            "homes"
        ].compactMap { $0 }
        let list = names.count > 2
            ? names.dropLast().joined(separator: ", ") + ", and " + names[names.count - 1]
            : names.joined(separator: " and ")
        return "Find \(list) nearby, or go somewhere in Pantopus: try \u{201C}my receipts\u{201D} or \u{201C}garbage day\u{201D}."
    }
}

// MARK: - While it looks

/// The results' shapes while they load, under the card the words ask for.
struct UniversalSearchShimmer<Top: View>: View {
    /// The "Items" tab's cards.
    let showsItemCards: Bool
    @ViewBuilder let top: Top

    var body: some View {
        ScrollView {
            top
            Group {
                if showsItemCards {
                    LazyVGrid(columns: UniversalSearchItemList.columns, spacing: Spacing.s3) {
                        ForEach(0..<12, id: \.self) { _ in Shimmer(height: 244, cornerRadius: Radii.xl) }
                    }
                    .besideFold()
                } else {
                    rows
                }
            }
            .wideColumnsMargins()
            .padding(.vertical, Spacing.s4)
        }
        .background(Theme.Color.appBg)
        .accessibilityIdentifier("universalSearchShimmer")
    }

    private var rows: some View {
        // In the results' own places.
        WideColumns {
            ForEach(0..<6, id: \.self) { index in
                HStack(spacing: Spacing.s3) {
                    Shimmer(width: 40, height: 40, cornerRadius: Radii.lg)
                    VStack(alignment: .leading, spacing: Spacing.s1) {
                        Shimmer(width: 180, height: 14)
                        Shimmer(width: 120, height: 12)
                    }
                    Spacer()
                }
                .padding(Spacing.s3)
                .background(Theme.Color.appSurface)
                .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
                .padding(.top, index == 0 ? 0 : Spacing.s3)
                .placeColumn(
                    index.isMultiple(of: 2) ? .leading : .trailing,
                    order: index,
                    trimsTop: index == 1 ? Spacing.s3 : 0
                )
            }
        }
    }
}

// MARK: - Somebody who isn't here yet

/// "Invite someone to Pantopus", under a search for people that found nobody: the person's own invite link, from their
/// phone's share sheet.
struct UniversalSearchInviteButton: View {
    @State private var isInviting = false

    var body: some View {
        Button { isInviting = true } label: {
            HStack(spacing: Spacing.s2) {
                Icon(.userPlus, size: 16, color: Theme.Color.primaryInk)
                Text("Invite someone to Pantopus")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(Theme.Color.primaryInk)
            }
            .padding(.horizontal, Spacing.s5)
            .frame(minHeight: 44)
            .background(Theme.Color.appSurface)
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .pointerLift(cornerRadius: Radii.lg)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("universalSearchInvite")
        .systemShareSheet(isPresented: $isInviting) { InviteLinks.shareItems }
    }
}
