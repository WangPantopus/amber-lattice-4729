//
//  VacationHoldHome.swift
//  Pantopus
//
//  Which home the travel dates are for: named on the page, and chosen by somebody with two of them. "Home while you're away"
//  is about that home, so nothing is chosen silently (after the check of the phones, December 24, 2026).
//

import SwiftUI

/// "Give the dates" on "Going away?": the page that opens says what they are for. Kept in memory alone.
@MainActor
enum HomeAwayDates {
    private static var askedAt: Date?

    static func ask() {
        askedAt = Date()
    }

    /// Whether it opens for that; answers once.
    static func takeAsk() -> Bool {
        defer { askedAt = nil }
        return askedAt.map { Date().timeIntervalSince($0) < 60 } ?? false
    }
}

extension VacationHoldViewModel {
    /// The homes the dates can be for, the one Today shows first.
    func keepHomes(_ response: MyHomesResponse) {
        let first = response.defaultSharedHome
        homes = (first.map { [$0] } ?? []) + response.sharedHomes.filter { $0.id != first?.id }
    }

    func loadHomes() async {
        guard api != nil, homes.isEmpty, let snapshot = try? await HomesStoreReads.myHomes() else { return }
        keepHomes(snapshot.value)
    }

    /// The home the saved dates are for; nil while there are none.
    private var savedHomeId: String? {
        activeHoldDTO?.homeId
    }

    /// The home new dates are for.
    var homeOfNewDates: MyHome? {
        homes.first { $0.id == chosenHomeId } ?? homes.first
    }

    /// New dates, and more than one home they could be for.
    var choosesHome: Bool {
        savedHomeId == nil && homes.count > 1
    }

    /// "14 Alder Lane, Camas", under the page's title.
    var homeLine: String? {
        guard !choosesHome else { return nil }
        let id = savedHomeId ?? homes.first?.id
        return homes.first { $0.id == id }?.streetAndCity
    }
}

extension MyHome {
    /// "14 Alder Lane, Camas".
    var streetAndCity: String {
        let street = home.address?.split(separator: ",").first.map { $0.trimmingCharacters(in: .whitespaces) } ?? home.name
        let words = [street, home.city].compactMap(\.self).filter { !$0.isEmpty }
        return words.isEmpty ? "Your home" : words.joined(separator: ", ")
    }
}

/// "For 14 Alder Lane, Camas · Change", above the dates.
struct VacationHomeRow: View {
    @Bindable var model: VacationHoldViewModel
    @State private var isChoosing = false

    var body: some View {
        if let home = model.homeOfNewDates {
            Button { isChoosing = true } label: {
                HStack(spacing: Spacing.s3) {
                    Icon(.home, size: 18, color: Theme.Color.home)
                        .accessibilityHidden(true)
                    Text("For \(home.streetAndCity)")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    Text("Change")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(Theme.Color.primaryInk)
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.vertical, Spacing.s3)
                .frame(minHeight: 52)
                .contentShape(Rectangle())
                .pointerRowHover()
            }
            .buttonStyle(.plain)
            .disabled(model.mutationInFlight)
            .accessibilityHint("Choose another of your homes")
            .accessibilityIdentifier("vacationHoldHome")
            .confirmationDialog("Which home are these days for?", isPresented: $isChoosing, titleVisibility: .visible) {
                ForEach(model.homes) { home in
                    Button(home.streetAndCity) { model.chosenHomeId = home.id }
                        .accessibilityIdentifier("vacationHoldHome.\(home.id)")
                }
            }
        }
    }
}
