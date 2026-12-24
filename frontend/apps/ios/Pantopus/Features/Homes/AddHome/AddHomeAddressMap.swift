//
//  AddHomeAddressMap.swift
//  Pantopus
//
//  The map beside Add a home's address steps on a big screen: the addresses found, each a pin that picks it as its row
//  does, then the checked address alone, so the person sees it is their building before they go on. Only beside the
//  step (`WideColumns` in two columns): phones and narrow windows keep the step as it was.
//

import CoreLocation
import SwiftUI

/// The addresses found so far, beside the search.
struct AddHomeResultsMap: View {
    let viewModel: AddHomeWizardViewModel
    let onPick: (GeoSuggestion) -> Void
    @Environment(\.wideColumnsSplit) private var isBeside
    /// The addresses found last. The search empties its list at every key, and so does a pick, so they are kept until the
    /// next ones come, or the map would go and come back with each letter.
    @State private var lastFound: [GeoSuggestion] = []

    var body: some View {
        if isBeside {
            map
                .onChange(of: viewModel.searchResults, initial: true) { _, results in
                    if !results.isEmpty { lastFound = results }
                }
                .onChange(of: isCleared) { _, isCleared in
                    if isCleared { lastFound = [] }
                }
        }
    }

    /// Nothing found by words and nothing on its way: the next search starts without the old pins.
    private var isCleared: Bool {
        viewModel.searchResults.isEmpty && !viewModel.isFindingAddress
    }

    /// Those found; then the one in the fields; the last ones while the next search runs.
    private var shown: [PinnedPlace] {
        if !viewModel.searchResults.isEmpty { return viewModel.searchResults.compactMap(Self.place(for:)) }
        if let found { return [found] }
        return viewModel.isFindingAddress ? lastFound.compactMap(Self.place(for:)) : []
    }

    private var found: PinnedPlace? {
        viewModel.foundPlace
    }

    private var map: some View {
        PlacesBesideMap(
            places: shown,
            // An address picked, located or chosen is a subject of its own, so the map goes to it whatever was typed.
            subject: found.map { "\($0.name) \($0.latitude)" } ?? viewModel.homeSearchQuery,
            selectedId: AddHomeMap.homeId,
            center: viewModel.searchArea.map { CLLocationCoordinate2D(latitude: $0.latitude, longitude: $0.longitude) },
            emptyNote: AddHomeMap.note,
            showsNames: true,
            tint: Theme.Color.homeSolid,
            onTap: { id in
                if let result = viewModel.searchResults.first(where: { $0.suggestionId == id }) { onPick(result) }
            },
            card: {}
        )
        .modifier(AddHomeMapHeight())
    }

    private static func place(for result: GeoSuggestion) -> PinnedPlace? {
        guard let latitude = result.latitude, let longitude = result.longitude else { return nil }
        return PinnedPlace(
            id: result.suggestionId,
            name: result.primaryText,
            latitude: latitude,
            longitude: longitude,
            icon: .home
        )
    }
}

extension AddHomeWizardViewModel {
    /// The found address, as long as the fields still name it. A unit typed after it doesn't move the building.
    var foundPlace: PinnedPlace? {
        let fields = form.address
        guard let address = foundAddress, address.address == fields.street, address.city == fields.city,
              address.state == fields.state, address.zipcode == fields.zipCode,
              let latitude = address.latitude, let longitude = address.longitude else { return nil }
        return PinnedPlace(id: AddHomeMap.homeId, name: fields.street, latitude: latitude, longitude: longitude, icon: .home)
    }
}

/// The checked address, beside its step. While the check runs the picked address keeps its pin (`found`); the map's place
/// stays empty, without words, for an address it couldn't place.
struct AddHomeCheckedMap: View {
    let address: AddHomeGeocodedAddress?
    let isChecking: Bool
    /// The address as it was picked, before its check has an answer.
    var found: PinnedPlace?
    /// Nil for what the window leaves beside the step.
    var height: CGFloat?
    @Environment(\.wideColumnsSplit) private var isBeside

    var body: some View {
        if isBeside {
            PlacesBesideMap(
                places: place.map { [$0] } ?? [],
                // The check can put the address a little aside of where it was found: the map goes to it then.
                subject: place.map { "\($0.name) \($0.latitude) \($0.longitude)" } ?? "",
                selectedId: place?.id,
                emptyNote: address == nil && !isChecking ? AddHomeMap.note : nil,
                showsNames: true,
                tint: Theme.Color.homeSolid,
                onTap: { _ in },
                card: {}
            )
            .modifier(AddHomeMapHeight(fixed: height))
            .accessibilityElement()
            .accessibilityLabel(place.map { "Map showing \($0.name)" } ?? "")
            .accessibilityIdentifier("addHomeMap")
            .accessibilityHidden(place == nil)
        }
    }

    private var place: PinnedPlace? {
        guard let address else { return isChecking ? found : nil }
        guard let latitude = address.latitude, let longitude = address.longitude else { return nil }
        return PinnedPlace(id: AddHomeMap.homeId, name: address.street, latitude: latitude, longitude: longitude, icon: .home)
    }
}

/// As tall as what shows beside the step without scrolling, under its heading: 380 points on the open Duo and in a low
/// window, up to 620 on a tall iPad.
private struct AddHomeMapHeight: ViewModifier {
    var fixed: CGFloat?

    func body(content: Content) -> some View {
        if let fixed {
            content.frame(height: fixed)
        } else {
            content.containerRelativeFrame(.vertical) { length, _ in min(max(380, length - 180), 620) }
        }
    }
}

private enum AddHomeMap {
    static let homeId = "home"
    static let note = "Your home shows on a map here once we find its address."
}
