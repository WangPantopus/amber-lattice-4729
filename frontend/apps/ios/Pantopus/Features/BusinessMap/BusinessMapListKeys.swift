//
//  BusinessMapListKeys.swift
//  Pantopus
//
//  The business map's list from an iPad's keyboard (`listKeys`): its rows as they lie, each with what a tap on it does.
//

import SwiftUI

extension BusinessMapListContent {
    /// A row, by the id its `ForEach` goes by.
    struct KeyRow: Identifiable {
        let id: String
        let open: @MainActor () -> Void
    }

    var keyRows: [KeyRow] {
        if list.findsItems { return list.isSearching ? list.items.map { item in KeyRow(id: item.id) { open(item) } } : [] }
        let listings = list.listings.map { found in KeyRow(id: found.id) { onPick(.listing(BusinessMapListingRef(found))) } }
        if list.isSearching { return list.results.map { result in KeyRow(id: result.id) { open(result) } } + listings }
        return switch map.mode {
        case .zoomIn: []
        case .cells: map.markers.map(keyRow)
        case .loading, .pins, .pantopusOnly: inView.map(keyRow) + listings
        }
    }

    private func keyRow(_ marker: BusinessMapMarker) -> KeyRow {
        KeyRow(id: marker.id) { onPick(.business(marker)) }
    }

    // MARK: - What a tap does

    func open(_ item: BusinessItemSearchResponse.Item) {
        BusinessPageOpenSource.mark(.search, businessKey: item.business.id)
        if item.match.isOrderable, item.match.inStock { StorefrontOpening.want(.item(item.id), businessId: item.business.id) }
        actions.openBusiness(item.business.id)
    }

    /// A business the map holds shows its card; one it has no point for, its page.
    private func open(_ result: BusinessDiscoverySearchResponse.Item) {
        if let marker = marker(of: result) { onPick(.business(marker)) } else { actions.openBusiness(result.businessUserId) }
    }

    func marker(of result: BusinessDiscoverySearchResponse.Item) -> BusinessMapMarker? {
        map.markers.first { $0.businessUserId == result.businessUserId }
    }
}
