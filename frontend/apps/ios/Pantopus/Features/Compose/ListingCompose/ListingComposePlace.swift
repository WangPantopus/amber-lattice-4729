//
//  ListingComposePlace.swift
//  Pantopus
//
//  Where a listing is, so that a search nearby can find it. Its seller's point goes along as `neighborhood_only`: nobody else gets a pin,
//  a coordinate or an address; a match of "Find it for me" tells whole miles. The home itself is never named: the server gives that back
//  to everybody.
//

import SwiftUI

/// A point on the map that goes up with a listing.
public struct ListingComposePoint: Codable, Sendable, Equatable, Hashable {
    public let latitude: Double
    public let longitude: Double

    /// Nil without a point, and for 0, 0, which stands for none.
    public init?(latitude: Double?, longitude: Double?) {
        guard let latitude, let longitude, !(latitude == 0 && longitude == 0) else { return nil }
        self.latitude = latitude
        self.longitude = longitude
    }
}

/// What is known of the seller's home on the map.
enum ListingHomePlace: Equatable {
    case unasked
    /// It couldn't be read: asked once more when the listing goes up.
    case unread
    /// No home, or none with a point.
    case missing
    case at(ListingComposePoint)
}

extension ListingComposeWizardViewModel {
    /// Only for one that goes up now, or whose place was changed here.
    private var sendsPlace: Bool {
        !isPrivate && (!isEditMode || hasChangedPlace)
    }

    var needsHomePoint: Bool {
        sendsPlace && form.locationKind == .savedAddress
    }

    /// The primary home's saved point, as the task form reads it (`GET /api/homes/primary`).
    func findHomePoint() async {
        guard needsHomePoint, homePlace == .unasked || homePlace == .unread else { return }
        let reading = homeReading ?? Task { await readHomePoint() }
        homeReading = reading
        await reading.value
        homeReading = nil
    }

    private func readHomePoint() async {
        do {
            let response: PrimaryHomeResponse = try await api.request(HomesEndpoints.primary())
            let point = response.home?.location
            homePlace = ListingComposePoint(latitude: point?.latitude, longitude: point?.longitude).map(ListingHomePlace.at) ?? .missing
        } catch {
            homePlace = .unread
        }
    }

    /// Before it goes up: what is still being read, or couldn't be.
    func finishHomePoint() async {
        if homeReading != nil || homePlace == .unread { await findHomePoint() }
    }

    /// What goes along with the listing.
    var sentPoint: ListingComposePoint? {
        guard sendsPlace else { return nil }
        switch form.locationKind {
        case .savedAddress:
            if case let .at(point) = homePlace { return point }
            return nil
        case .meetPoint: return form.meetPoint
        case nil: return nil
        }
    }

    var sentPrecision: String? {
        sentPoint == nil ? nil : "neighborhood_only"
    }

    /// The meet point's name, not one that was typed before the saved address was chosen.
    var sentLocationName: String? {
        guard form.locationKind != .savedAddress || isEditMode, !form.locationLabel.isEmpty else { return nil }
        return form.locationLabel
    }

    /// What buyers get to know, under each of the two choices.
    func placeWords(_ kind: ListingComposeLocationKind) -> String {
        guard !isEditMode || hasChangedPlace else { return kind.subtitle }
        switch kind {
        case .savedAddress:
            return homePlace == .missing || homePlace == .unread
                ? Self.hardToFind
                : "Buyers nearby can find it. They may see about how many miles away it is, but not where. "
                + "We\u{2019}ll share your address after a buyer commits."
        case .meetPoint:
            if form.meetPoint != nil { return "Buyers see its name, and those nearby can find it." }
            return form.locationLabel.isEmpty ? kind.subtitle : Self.hardToFind
        }
    }

    private static let hardToFind = "Buyers searching nearby may not find it."
}

/// "Pick a meet point": a name, with places from the map under it. One that is only typed goes up without a place.
struct ListingMeetPointField: View {
    @Bindable var viewModel: ListingComposeWizardViewModel
    let identifier: String
    @State private var suggestions = AddressSuggestions(streetOnly: false)

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            PantopusTextField(
                "Meet point name",
                text: Binding(get: { viewModel.form.locationLabel }, set: { viewModel.setLocationLabel($0) }),
                placeholder: "Lincoln Park bandshell",
                identifier: identifier
            )
            AddressSuggestionList(suggestions: suggestions, identifier: "\(identifier).place") { suggestion in
                Task { await pick(suggestion) }
            }
        }
        .onChange(of: viewModel.form.locationLabel) { _, words in suggestions.textChanged(words) }
        .task { suggestions.findNear() }
    }

    private func pick(_ suggestion: GeoSuggestion) async {
        guard let found = await suggestions.choose(suggestion) else { return }
        suggestions.accept(suggestion)
        viewModel.pickMeetPoint(suggestion.label, at: ListingComposePoint(latitude: found.latitude, longitude: found.longitude))
        Keyboard.close()
    }
}
