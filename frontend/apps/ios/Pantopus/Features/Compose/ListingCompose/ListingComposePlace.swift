//
//  ListingComposePlace.swift
//  Pantopus
//
//  Where a listing is, so that a search nearby can find it. Its seller's point goes along as `neighborhood_only`: nobody else gets a pin,
//  a coordinate or an address; a match of "Find it for me" tells whole miles. With "Show about where it is on the map" it goes along as
//  `approx_area`: the server moves the point, the same way for everybody and for all that is sold there, and the app never does. The home
//  itself is never named: the server gives that back to everybody.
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

/// Where one that is up already is, and what others are shown of that.
struct ListingListedPlace: Equatable {
    var point: ListingComposePoint?
    /// Others see a pin.
    var isOnMap = false
    /// A search nearby finds it.
    var isFindable = false

    init() {}

    init(_ listing: ListingDTO) {
        point = ListingComposePoint(latitude: listing.latitude, longitude: listing.longitude)
        isOnMap = listing.isOnMapForOthers
        isFindable = point != nil && listing.locationPrecision != "none"
    }
}

extension ListingComposeWizardViewModel {
    /// Only for one that goes up now, whose place was changed here, or that is to be on the map and has no place yet.
    private var sendsPlace: Bool {
        !isPrivate && (!isEditMode || hasChangedPlace || form.showsOnMap && listed.point == nil)
    }

    /// Also to know whether one that is up without a place could be on the map.
    var needsHomePoint: Bool {
        form.locationKind == .savedAddress && (sendsPlace || isEditMode && listed.point == nil)
    }

    /// The point of the home they open Pantopus on: the one they chose, where they have several.
    func findHomePoint() async {
        guard needsHomePoint, homePlace == .unasked || homePlace == .unread else { return }
        let reading = homeReading ?? Task { await readHomePoint() }
        homeReading = reading
        await reading.value
        homeReading = nil
    }

    private func readHomePoint() async {
        do {
            let response: MyHomesResponse = try await api.request(HomesEndpoints.myHomes())
            let home = response.homes.first { $0.id == response.defaultHomeId }
            let point = home?.location
            homeName = response.homes.count > 1 ? home.map { $0.home.address ?? $0.areaLabel } : nil
            homePlace = ListingComposePoint(latitude: point?.latitude, longitude: point?.longitude).map(ListingHomePlace.at) ?? .missing
        } catch {
            homePlace = .unread
        }
    }

    /// Before it goes up: what is still being read, or couldn't be.
    func finishHomePoint() async {
        if sendsPlace, homeReading != nil || homePlace == .unread { await findHomePoint() }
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
        // Only the choice was changed: the place that is up stays as it is.
        guard sentPoint != nil || keepsListedPoint && hasChosenPin else { return nil }
        return form.showsOnMap ? "approx_area" : "neighborhood_only"
    }

    private var keepsListedPoint: Bool {
        isEditMode && !hasChangedPlace && listed.point != nil
    }

    /// Whether there is a place that could be on the map. Never for a private match.
    var asksPin: Bool {
        guard !isPrivate, let kind = form.locationKind else { return false }
        if keepsListedPoint { return true }
        switch kind {
        case .savedAddress:
            if case .at = homePlace { return true }
            return false
        case .meetPoint: return form.meetPoint != nil
        }
    }

    /// Others will see a pin.
    var hasPin: Bool {
        form.showsOnMap && asksPin
    }

    /// What the choice means, under it.
    var pinWords: String {
        form.locationKind == .meetPoint
            ? "Buyers see a pin near the meet point, not at it."
            : "Buyers see a pin near your home, not at it. Never your address."
    }

    /// The meet point's name, not one that was typed before the saved address was chosen. Empty takes back the one that is up.
    var sentLocationName: String? {
        if form.locationKind == .savedAddress, !isEditMode || hasChangedPlace { return isEditMode ? "" : nil }
        return form.locationLabel.isEmpty ? nil : form.locationLabel
    }

    /// Whether a search nearby can find what just went up.
    var isFoundNearby: Bool {
        isEditMode || sentPoint != nil
    }

    /// What buyers get to know, under each of the two choices. `saysWhoShares`: false where the page says that over them.
    func placeWords(_ kind: ListingComposeLocationKind, saysWhoShares: Bool = true) -> String {
        let keeps = keepsListedPoint && listed.isFindable && kind == form.locationKind
        guard !isEditMode || hasChangedPlace || keeps || hasPin else { return kind.subtitle }
        let pin = hasPin && kind == form.locationKind
        switch kind {
        case .savedAddress:
            if !keeps, homePlace == .missing || homePlace == .unread { return Self.hardToFind }
            // Only where there are several is it said which.
            let seen = (homeName.map { "\($0). " } ?? "") + homeWords(pin: pin)
            return saysWhoShares ? seen + " You share your address yourself, after you say yes." : seen
        case .meetPoint:
            if form.meetPoint != nil || keeps { return meetWords(pin: pin) }
            return form.locationLabel.isEmpty ? kind.subtitle : Self.hardToFind
        }
    }

    private func homeWords(pin: Bool) -> String {
        pin
            ? "Buyers nearby can find it and see a pin near your home, not at it."
            : "Buyers nearby can find it. They may see about how many miles away it is, but not where."
    }

    private func meetWords(pin: Bool) -> String {
        let seen = pin ? " and a pin near it" : ""
        // The server keeps back a part of a name that has a number in it: it could be a street address.
        return form.locationLabel.contains(where: \.isNumber)
            ? "Buyers nearby can find it. They may see only the town\(seen)."
            : "Buyers see its name\(seen), and those nearby can find it."
    }

    private static let hardToFind = "Buyers searching nearby may not find it."
}

/// "Show about where it is on the map": the seller's choice, wherever there is a place to show.
struct ListingPinChoice: View {
    @Bindable var viewModel: ListingComposeWizardViewModel
    /// Inside a card that has its own edge, with that card's smaller words.
    var isInCard = false

    var body: some View {
        if viewModel.asksPin {
            Toggle(isOn: Binding(get: { viewModel.form.showsOnMap }, set: { viewModel.setShowsOnMap($0) })) {
                VStack(alignment: .leading, spacing: isInCard ? 2 : Spacing.s1) {
                    Text("Show about where it is on the map")
                        .scaledFont(isInCard ? 13 : PantopusTextStyle.body.size, weight: isInCard ? .semibold : .regular)
                        .foregroundStyle(Theme.Color.appText)
                    Text(viewModel.pinWords)
                        .scaledFont(isInCard ? 11 : PantopusTextStyle.caption.size)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .tint(Theme.Color.primarySolid)
            .padding(Spacing.s3)
            .background(Theme.Color.appSurface, in: shape)
            .overlay(shape.stroke(Theme.Color.appBorder, lineWidth: isInCard ? 0 : 1))
            .accessibilityIdentifier("listingCompose_showsOnMap")
        }
    }

    private var shape: RoundedRectangle {
        RoundedRectangle(cornerRadius: isInCard ? 0 : Radii.md, style: .continuous)
    }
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
