//
//  SaveSearchSheet.swift
//  Pantopus
//
//  "Save this search" on the Marketplace: the button under the chips, and the sheet that asks how far to look and whether
//  to tell of new items. A search saved before says so, and the same sheet changes or deletes it.
//

import SwiftUI

/// The button, once there is something to look for.
struct SaveSearchRow: View {
    let search: ItemSearch
    let area: SearchArea
    let radiusMiles: Double
    let searches: SavedItemSearches
    /// The room over the button: the chips leave their own where they are above it.
    let above: CGFloat
    @State private var isOpen = false

    private var saved: SavedItemSearchDTO? {
        searches.all.first { search.isSame(as: $0) }
    }

    var body: some View {
        Button {
            searches.problem = nil
            isOpen = true
        } label: {
            HStack(spacing: 6) {
                Icon(.bookmark, size: 14, color: Theme.Color.primaryInk)
                    .symbolVariant(saved == nil ? .none : .fill)
                Text(saved == nil ? "Save this search" : "Search saved")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.Color.primaryInk)
            }
            .padding(.horizontal, 14)
            .frame(minHeight: 32)
            .background(saved == nil ? Theme.Color.appSurface : Theme.Color.primary50)
            .overlay(Capsule().stroke(saved == nil ? Theme.Color.appBorder : Theme.Color.primary600, lineWidth: 1))
            .clipShape(Capsule())
            .pointerLift(cornerRadius: Radii.pill)
            .hitArea(horizontal: 0, vertical: 6)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("marketplaceSaveSearch")
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, Spacing.s4)
        .padding(.top, above)
        .padding(.bottom, Spacing.s2)
        .task { await searches.read() }
        .hearsSaved { change in
            // Taken off, or put back, in Saved.
            if change.kind == "item_search", change.saved != searches.all.contains(where: { $0.id == change.id }) {
                Task { await searches.read() }
            }
        }
        .sheet(isPresented: $isOpen) {
            SaveSearchSheet(search: search, saved: saved, area: area, radiusMiles: radiusMiles, searches: searches)
        }
    }
}

private struct SaveSearchSheet: View {
    let search: ItemSearch
    let saved: SavedItemSearchDTO?
    let area: SearchArea
    let searches: SavedItemSearches
    private let asOpened: (miles: Double, tells: Bool)
    @State private var miles: Double
    @State private var tells: Bool
    @Environment(\.dismiss) private var dismiss

    init(search: ItemSearch, saved: SavedItemSearchDTO?, area: SearchArea, radiusMiles: Double, searches: SavedItemSearches) {
        self.search = search
        self.saved = saved
        self.area = area
        self.searches = searches
        asOpened = (saved?.radiusMiles ?? SearchDistance.nearest(radiusMiles), saved?.notify ?? true)
        _miles = State(initialValue: asOpened.miles)
        _tells = State(initialValue: asOpened.tells)
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            header
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    distances
                    Divider()
                    alerts
                    if let problem = searches.problem {
                        Text(problem)
                            .scaledFont(PantopusTextStyle.small.size)
                            .foregroundStyle(Theme.Color.error)
                            .fixedSize(horizontal: false, vertical: true)
                            .accessibilityIdentifier("saveSearchProblem")
                    }
                    buttons
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.bottom, Spacing.s4)
            }
        }
        .background(Theme.Color.appSurface)
        .presentationDetentsFittingContentOnIPad([.medium, .large], dragIndicator: .visible)
        .keepsTypedWords(miles != asOpened.miles || tells != asOpened.tells, isBusy: searches.isBusy)
        .closesOnEscape("Cancel", enabled: !searches.isBusy) { dismiss() }
        .accessibilityIdentifier("saveSearchSheet")
    }

    private var header: some View {
        HStack(alignment: .top) {
            VStack(alignment: .leading, spacing: 2) {
                Text(saved == nil ? "Save this search" : "Saved search")
                    .scaledFont(PantopusTextStyle.h3.size, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityAddTraits(.isHeader)
                Text(search.inWords)
                    .scaledFont(PantopusTextStyle.small.size)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("saveSearchWords")
            }
            Spacer(minLength: Spacing.s2)
            Button { dismiss() } label: {
                Icon(.x, size: 20, color: Theme.Color.appTextSecondary)
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
                    .pointerHighlight()
            }
            .buttonStyle(.plain)
            .disabled(searches.isBusy)
            .accessibilityLabel("Close")
            .accessibilityIdentifier("saveSearchClose")
        }
        .padding(.leading, Spacing.s4)
        .padding(.trailing, Spacing.s2)
        .padding(.top, Spacing.s5)
        .padding(.bottom, Spacing.s3)
    }

    private var distances: some View {
        let offered = SearchDistance.offered
        let shown = offered.contains(miles) ? offered : (offered + [miles]).sorted()
        return VStack(alignment: .leading, spacing: Spacing.s1) {
            Text("How far to look")
                .scaledFont(15, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
            ChipPicker(
                options: shown.map { ChipPicker.Option(id: SearchDistance.words($0), label: "\(SearchDistance.words($0)) mi") },
                // One is always picked.
                selection: Binding(
                    get: { SearchDistance.words(miles) },
                    set: { if let picked = $0.flatMap(Double.init) { miles = picked } }
                ),
                identifier: "saveSearchDistance"
            )
            Text(areaInWords)
                .scaledFont(PantopusTextStyle.small.size)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("saveSearchArea")
        }
    }

    private var areaInWords: String {
        let within = "Within \(SearchDistance.words(miles)) miles of \(area.name ?? "where you are now")."
        guard let saved, area.isElsewhere(than: saved) else { return within }
        return within + " It looks around another area now; saving moves it here."
    }

    private var alerts: some View {
        Toggle(isOn: $tells) {
            VStack(alignment: .leading, spacing: 2) {
                Text("Tell me about new items")
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                Text("A notification when somebody posts a match in this distance.")
                    .scaledFont(PantopusTextStyle.small.size)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .tint(Theme.Color.primary600)
        .accessibilityIdentifier("saveSearchAlerts")
    }

    private var buttons: some View {
        VStack(spacing: Spacing.s1) {
            PrimaryButton(title: saved == nil ? "Save search" : "Save changes", isLoading: searches.isBusy) {
                if await searches.save(search, around: area, miles: miles, tells: tells) { dismiss() }
            }
            .accessibilityIdentifier("saveSearchSubmit")
            if let saved {
                Button {
                    Task { if await searches.delete(saved.id) { dismiss() } }
                } label: {
                    Text("Delete this search")
                        .scaledFont(15, weight: .semibold)
                        .foregroundStyle(Theme.Color.error)
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .contentShape(Rectangle())
                        .pointerHighlight(cornerRadius: Radii.md)
                }
                .buttonStyle(.plain)
                .disabled(searches.isBusy)
                .accessibilityIdentifier("saveSearchDelete")
            }
        }
    }
}

/// What only a saved search is narrowed by ("Furniture · Under $25"), before the category chips; a tap takes it off.
struct SavedSearchFiltersChip: View {
    let filters: ItemSearchFilters
    let onClear: @MainActor () -> Void

    var body: some View {
        let words = filters.inWords.joined(separator: " · ")
        if !words.isEmpty {
            Button(action: onClear) {
                HStack(spacing: 6) {
                    Text(words)
                        .font(.system(size: 12.5, weight: .semibold))
                    Icon(.x, size: 11, color: Theme.Color.appTextInverse)
                }
                .foregroundStyle(Theme.Color.appTextInverse)
                .padding(.horizontal, 14)
                .frame(height: 28)
                .background(Theme.Color.primarySolid)
                .clipShape(Capsule())
                .pointerLift(cornerRadius: Radii.pill)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(words)
            .accessibilityHint("Removes this filter")
            .accessibilityIdentifier("marketplaceExtras")
        }
    }
}

/// What was just saved or deleted; after a save, "View" opens Saved.
struct SavedSearchToast: View {
    let searches: SavedItemSearches

    var body: some View {
        if let toast = searches.toast {
            ToastView(message: toast, action: searches.toastOpensSaved ? SavedDoor.toastAction("searches") : nil)
                .padding(.bottom, Spacing.s8)
                .transition(.move(edge: .bottom).combined(with: .opacity))
                .dismissToast(after: toast, minimum: searches.toastOpensSaved ? 6 : 2.5) { searches.toast = nil }
                .accessibilityIdentifier("marketplaceToast")
        }
    }
}
