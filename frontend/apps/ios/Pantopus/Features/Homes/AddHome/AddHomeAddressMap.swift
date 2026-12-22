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

    /// Nothing found, picked or on its way: the next search starts without the old pins.
    private var isCleared: Bool {
        viewModel.searchResults.isEmpty && !viewModel.isFindingAddress && viewModel.selectedHomeID == nil
    }

    /// Those found; the last ones while the next search runs; then the picked one alone.
    private var shown: [GeoSuggestion] {
        if !viewModel.searchResults.isEmpty { return viewModel.searchResults }
        return viewModel.isFindingAddress ? lastFound : lastFound.filter { $0.suggestionId == viewModel.selectedHomeID }
    }

    private var map: some View {
        PlacesBesideMap(
            places: shown.compactMap(Self.place(for:)),
            subject: viewModel.homeSearchQuery,
            selectedId: viewModel.selectedHomeID,
            center: viewModel.searchArea.map { CLLocationCoordinate2D(latitude: $0.latitude, longitude: $0.longitude) },
            emptyNote: AddHomeMap.note,
            showsNames: true,
            tint: Theme.Color.homeSolid,
            onTap: { id in
                if let result = viewModel.searchResults.first(where: { $0.suggestionId == id }) { onPick(result) }
            },
            card: {}
        )
        .frame(height: AddHomeMap.height)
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

/// The checked address, beside its step. The map's place stays empty, without words, while the check runs and for an
/// address it couldn't place.
struct AddHomeCheckedMap: View {
    let address: AddHomeGeocodedAddress?
    let isChecking: Bool
    var height = AddHomeMap.height
    @Environment(\.wideColumnsSplit) private var isBeside

    var body: some View {
        if isBeside {
            PlacesBesideMap(
                places: place.map { [$0] } ?? [],
                subject: address?.street ?? "",
                selectedId: place?.id,
                emptyNote: address == nil && !isChecking ? AddHomeMap.note : nil,
                showsNames: true,
                tint: Theme.Color.homeSolid,
                onTap: { _ in },
                card: {}
            )
            .frame(height: height)
            .accessibilityElement()
            .accessibilityLabel(place.map { "Map showing \($0.name)" } ?? "")
            .accessibilityIdentifier("addHomeMap")
            .accessibilityHidden(place == nil)
        }
    }

    private var place: PinnedPlace? {
        guard let address, let latitude = address.latitude, let longitude = address.longitude else { return nil }
        return PinnedPlace(id: "home", name: address.street, latitude: latitude, longitude: longitude, icon: .home)
    }
}

private enum AddHomeMap {
    /// About what shows beside the step without scrolling on an iPad held sideways and on the open Duo.
    static let height: CGFloat = 380
    static let note = "Your home shows on a map here once we find its address."
}
