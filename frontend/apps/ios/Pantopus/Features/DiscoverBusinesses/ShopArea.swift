//
//  ShopArea.swift
//  Pantopus
//
//  Where "Order, book & shop" looks for a person with no home (founder, December 29): the area they chose, else an address
//  they saved, else where the phone is. The chosen area is the account's own viewing area, the one Pulse uses and web's
//  picker writes, so it is there after a relaunch and on their other devices. "Change area" opens Pulse's sheet with a
//  search for a town or an address under it. Parity: Android `ShopArea.kt`.
//

import SwiftUI

struct ShopArea: Equatable {
    static let here = "where you are"

    let point: UserCoordinate
    /// "Camas, WA", or `here`.
    let name: String

    init(point: UserCoordinate, name: String = ShopArea.here) {
        self.point = point
        self.name = name
    }

    private init(latitude: Double, longitude: Double, name: String) {
        self.init(point: UserCoordinate(latitude: latitude, longitude: longitude, accuracyMeters: 0), name: name)
    }

    /// The server says it, for web too: the area they chose, else a saved address. This phone's own location comes after
    /// those, and before a place "Use my location" found more than a day ago. Asks nobody for anything: the phone's
    /// location only while it is shared already.
    @MainActor
    static func find(api: APIClient = .shared) async -> ShopArea? {
        let known = await known(api: api)
        if let known, !isOldFix(known) {
            return ShopArea(known, name: known.type == "gps" ? here : tidy(known.label))
        }
        if let seen = lastKnownPlace() { return ShopArea(point: seen) }
        if let known { return ShopArea(known, name: "your last location") }
        return TodayAreaStore.shared.area.map { ShopArea(latitude: $0.latitude, longitude: $0.longitude, name: here) }
    }

    private init(_ place: ViewingLocationDTO, name: String) {
        self.init(latitude: place.latitude, longitude: place.longitude, name: name)
    }

    /// Unread, the area this phone read last.
    @MainActor
    private static func known(api: APIClient) async -> ViewingLocationDTO? {
        do {
            let answer: SetViewingLocationResponse = try await api.request(ViewingLocationEndpoints.resolve())
            return answer.viewingLocation
        } catch {
            return ScreenStore.store(for: api).peek(ViewingLocationEndpoints.current(), as: ViewingLocationPayload.self)?.value
                .viewingLocation
        }
    }

    /// Where the device was, not a place they chose: good for a day, as on the server.
    private static func isOldFix(_ place: ViewingLocationDTO) -> Bool {
        guard place.type == "gps", place.isPinned != true else { return false }
        guard let read = StorefrontTime.date(place.updatedAt) else { return true }
        return Date().timeIntervalSince(read) > 24 * 60 * 60
    }

    /// Where the phone last was, while its location is shared; never asks.
    @MainActor
    static func lastKnownPlace() -> UserCoordinate? {
        DeviceLocationProvider.shared.lastKnown().map {
            UserCoordinate(latitude: $0.latitude, longitude: $0.longitude, accuracyMeters: 0)
        }
    }

    /// "Camas, Camas, WA", as a picked town is kept, is "Camas, WA".
    static func tidy(_ label: String) -> String {
        var seen = Set<String>()
        return label.components(separatedBy: ", ").filter { seen.insert($0).inserted }.joined(separator: ", ")
    }
}

/// "Looking around Camas, WA · Change area".
struct ShopAreaLine: View {
    let name: String
    let changed: @MainActor () -> Void

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: Spacing.s2) { parts }
            VStack(alignment: .leading, spacing: 0) { parts }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("orderBookShop.area")
    }

    @ViewBuilder private var parts: some View {
        HStack(alignment: .firstTextBaseline, spacing: 5) {
            Icon(.mapPin, size: 14, color: Theme.Color.appTextSecondary)
            Text("Looking around \(Text(name).fontWeight(.semibold).foregroundStyle(Theme.Color.appText))")
                .scaledFont(14)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .combine)
        ShopAreaButton(title: "Change area", changed: changed)
    }
}

/// Opens Pulse's sheet of places with a search under it; `changed` once another area was chosen.
struct ShopAreaButton: View {
    let title: String
    let changed: @MainActor () -> Void
    @State private var picker: FeedContextBarViewModel?

    var body: some View {
        Button {
            let sheet = FeedContextBarViewModel(onChange: changed)
            picker = sheet
            Task { await sheet.openSwitcher() }
        } label: {
            Text(title)
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(Theme.Color.primaryInk)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
                .pointerHighlightsWords()
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("orderBookShop.changeArea")
        .sheet(isPresented: isOpen) {
            if let picker {
                ShopAreaSheet(picker: picker)
                    // A plain sheet, which the list fills: in one sized to its content the search box stood in the middle on
                    // an iPad.
                    .sheetLeavesScreenColumn()
            }
        }
    }

    private var isOpen: Binding<Bool> {
        Binding(get: { picker?.isSheetPresented == true }, set: { shown in if !shown { picker?.isSheetPresented = false } })
    }
}

/// Pulse's places, with a search at the foot.
private struct ShopAreaSheet: View {
    let picker: FeedContextBarViewModel
    @FocusState private var isTyping: Bool

    var body: some View {
        FeedLocationSwitcherSheet(viewModel: picker)
            .safeAreaInset(edge: .bottom, spacing: 0) { ShopAreaSearch(picker: picker, isTyping: $isTyping) }
            // Room for the keyboard only while there is one: an iPad turned on its side after typing upright still kept the old
            // keyboard's room in the next sheet, and the search box stood in the middle of the list.
            .ignoresSafeArea(isTyping ? [] : .keyboard, edges: .bottom)
    }
}

/// A town or an address typed by hand: for a person who doesn't share where they are and saved no place.
private struct ShopAreaSearch: View {
    let picker: FeedContextBarViewModel
    @FocusState.Binding var isTyping: Bool
    @State private var text = ""
    @State private var suggestions = AddressSuggestions(streetOnly: false)
    /// The place picked has no point on the map.
    @State private var nowhere = false

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if nowhere {
                Text("We couldn\u{2019}t find that place on the map. Pick another.")
                    .pantopusTextStyle(.small)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            AddressSuggestionList(suggestions: suggestions, identifier: "shopArea.suggestion") { suggestion in
                Task { if let place = await suggestions.choose(suggestion) { await choose(place) } }
            }
            TextField("Search a city or address", text: $text)
                .focused($isTyping)
                .font(.system(size: 15))
                .autocorrectionDisabled()
                .submitLabel(.search)
                .padding(.horizontal, Spacing.s3)
                .frame(minHeight: 44)
                .typesInFieldOnTap($isTyping)
                .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: Radii.md, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
                .accessibilityIdentifier("shopArea.field")
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, Spacing.s2)
        .background(Theme.Color.appBg)
        .onChange(of: text) { _, words in
            nowhere = false
            suggestions.textChanged(words)
        }
    }

    private func choose(_ place: NormalizedAddress) async {
        guard let latitude = place.latitude, let longitude = place.longitude else {
            nowhere = true
            return
        }
        let parts = [place.address, place.city, place.state].compactMap(\.self).filter { !$0.isEmpty }
        await picker.select(FeedLocationOption(
            id: "searched",
            kind: .savedPlace, // sent as "searched"
            label: ShopArea.tidy(parts.joined(separator: ", ")),
            subtitle: nil,
            latitude: latitude,
            longitude: longitude,
            sourceId: nil,
            city: place.city,
            state: place.state
        ))
    }
}
