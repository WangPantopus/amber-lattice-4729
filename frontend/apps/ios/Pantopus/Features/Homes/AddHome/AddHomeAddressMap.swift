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

    var body: some View {
        if isBeside {
            let found = viewModel.searchResults.filter { $0.latitude != nil && $0.longitude != nil }
            let area = viewModel.searchArea
            if found.isEmpty, area == nil {
                AddHomeMapPlaceholder()
            } else {
                PlacesBesideMap(
                    places: found.compactMap { result in
                        guard let latitude = result.latitude, let longitude = result.longitude else { return nil }
                        return PlacesBesideMap.Place(
                            id: result.suggestionId,
                            name: result.primaryText,
                            latitude: latitude,
                            longitude: longitude,
                            icon: .home
                        )
                    },
                    center: area.map { CLLocationCoordinate2D(latitude: $0.latitude, longitude: $0.longitude) },
                    showsNames: true,
                    tint: Theme.Color.homeSolid
                ) { id in
                    if let result = viewModel.searchResults.first(where: { $0.suggestionId == id }) { onPick(result) }
                }
                .frame(height: AddHomeMapPlaceholder.height)
                .accessibilityIdentifier("addHomeMap")
            }
        }
    }
}

/// The checked address, beside its step; nothing for an address the check couldn't place.
struct AddHomeCheckedMap: View {
    let address: AddHomeGeocodedAddress?
    @Environment(\.wideColumnsSplit) private var isBeside

    var body: some View {
        if isBeside {
            if let address, let latitude = address.latitude, let longitude = address.longitude {
                PlacesBesideMap(
                    places: [
                        PlacesBesideMap.Place(
                            id: "home",
                            name: address.street,
                            latitude: latitude,
                            longitude: longitude,
                            icon: .home
                        )
                    ],
                    selectedId: "home",
                    showsNames: true,
                    tint: Theme.Color.homeSolid
                ) { _ in }
                    .frame(height: AddHomeMapPlaceholder.height)
                    .accessibilityElement()
                    .accessibilityLabel("Map showing \(address.street)")
                    .accessibilityIdentifier("addHomeMap")
            } else {
                AddHomeMapPlaceholder()
            }
        }
    }
}

/// The map's place before there is an address to show.
private struct AddHomeMapPlaceholder: View {
    /// About what shows beside the step without scrolling on an iPad held sideways and on the open Duo.
    static let height: CGFloat = 380

    var body: some View {
        VStack(spacing: Spacing.s3) {
            Icon(.mapPin, size: 28, color: Theme.Color.appTextMuted)
            Text("Your home shows on a map here once we find its address.")
                .pantopusTextStyle(.small)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
        }
        .padding(Spacing.s6)
        .frame(maxWidth: .infinity)
        .frame(height: Self.height)
        .background(Theme.Color.appSurfaceSunken, in: RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("addHomeMapPlaceholder")
    }
}
