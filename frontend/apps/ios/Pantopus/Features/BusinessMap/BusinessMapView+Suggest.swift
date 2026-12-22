//
//  BusinessMapView+Suggest.swift
//  Pantopus
//
//  Suggestion tap handling, address locating, and expanded-search camera glide for `BusinessMapView`.
//

import MapKit
import SwiftUI

private extension UserCoordinate {
    var point: CLLocationCoordinate2D {
        CLLocationCoordinate2D(latitude: latitude, longitude: longitude)
    }
}

extension BusinessMapView {
    /// The map starts, on what the door that opened it asked for.
    func openAsAsked() async {
        guard let opening, !openedAsAsked else {
            await map.start()
            return
        }
        openedAsAsked = true
        switch opening {
        case let .place(found, around):
            let pin = BusinessMapListing(found).map(BusinessMapItem.listing)
            if let pin {
                map.chosen = pin
                map.openAt(pin.coordinate)
            }
            card = .listing(BusinessMapListingRef(found))
            await map.start()
            if pin == nil { _ = map.fly(around: around?.point, wide: false) }
        case let .nearby(words, filters, around):
            apply(filters)
            await map.start()
            let words = words?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            // What was asked for may be farther than the streets around home.
            let target = map.fly(around: around?.point, wide: !words.isEmpty || !filters.isEmpty)
            guard !words.isEmpty else { return }
            list.text = words
            // With no place known there is nowhere to go: the words wait in the box until the map is on a town.
            if let target { list.search(onArrivalAt: target) } else { list.searchOnATown(in: map.box) }
        }
    }

    @ViewBuilder
    var suggestOverlay: some View {
        if suggest.isOpen, !list.findsItems {
            BusinessMapSuggestOverlay(
                model: suggest,
                query: list.text,
                room: suggestRoom,
                onPickItem: pickSuggestion,
                onPickRecent: pickRecent,
                onSubmit: search
            )
            .padding(.top, Self.suggestTop)
            .transition(.opacity)
        }
    }

    func handleSuggestFocus(_ focused: Bool) {
        if focused {
            suggest.isOpen = true
            suggest.update(
                query: list.text,
                region: map.region,
                box: map.box,
                origin: map.origin?.coordinate,
                filters: map.filters
            )
        } else {
            suggest.close()
        }
    }

    func handleSuggestText(_ text: String) {
        if text.isEmpty, list.isSearching {
            list.clearSearch(in: map.box)
            map.show(search: nil)
        }
        if suggest.isOpen {
            suggest.update(
                query: text,
                region: map.region,
                box: map.box,
                origin: map.origin?.coordinate,
                filters: map.filters
            )
        }
    }

    func pickSuggestion(_ item: BusinessMapSuggestItem) {
        suggest.close()
        Keyboard.close()
        switch item {
        case let .localPlace(place):
            Task {
                guard let coord = await suggest.resolve(place.completion) else { return }
                let full = place.subtitle.isEmpty ? place.title : "\(place.title), \(place.subtitle)"
                locateAddress(label: full, shortLabel: place.title, coordinate: coord, isAddress: place.isAddress)
            }
        case let .remote(s):
            pickRemoteSuggestion(s)
        }
    }

    func pickRemoteSuggestion(_ s: BusinessSuggestion) {
        if s.kind == "address" || s.kind == "place", let lat = s.lat, let lng = s.lng {
            let full = (s.subtitle?.isEmpty == false) ? "\(s.title), \(s.subtitle ?? "")" : s.title
            locateAddress(
                label: full,
                shortLabel: s.title,
                coordinate: CLLocationCoordinate2D(latitude: lat, longitude: lng),
                isAddress: s.kind == "address"
            )
            return
        }
        if s.kind == "category" {
            if let group = s.group {
                var next = map.filters
                next.groups = [group]
                apply(next)
            }
            list.text = s.queryText ?? s.title
            search()
            return
        }
        if s.kind == "listing", let listingId = s.listingId {
            list.text = s.title
            suggest.recordRecent(label: s.title, kind: "query")
            let ref = BusinessMapListingRef(suggestion: s, listingId: listingId)
            if let coord = ref.coordinate {
                let pin = BusinessMapListing(
                    id: listingId,
                    name: s.title,
                    group: s.group,
                    category: s.category,
                    lat: coord.latitude,
                    lng: coord.longitude,
                    openNow: s.openNow
                )
                let mapItem = BusinessMapItem.listing(pin)
                map.show(search: [mapItem])
                map.chosen = mapItem
            }
            withAnimation(.snappy(duration: 0.2)) { card = .listing(ref) }
            raiseList()
            if let coord = ref.coordinate { map.flyToSpot(coord) }
            return
        }
        if s.kind == "business", let businessId = s.businessUserId {
            list.text = s.title
            suggest.recordRecent(label: s.title, kind: "query")
            if let existing = map.markers.first(where: { $0.businessUserId == businessId }) {
                let mapItem = BusinessMapItem.business(existing)
                map.chosen = mapItem
                // The list first: the map goes to the part it leaves.
                open(mapItem)
                map.flyToSpot(mapItem.coordinate)
            } else if let lat = s.lat, let lng = s.lng {
                let marker = BusinessMapMarker(
                    businessUserId: businessId,
                    username: s.username,
                    name: s.title,
                    latitude: lat,
                    longitude: lng,
                    categories: s.category.map { [$0] } ?? [],
                    isOpenNow: s.openNow,
                    verified: s.verified,
                    group: s.group
                )
                let mapItem = BusinessMapItem.business(marker)
                map.show(search: [mapItem])
                map.chosen = mapItem
                open(mapItem)
                map.flyToSpot(mapItem.coordinate)
            } else {
                actions.openBusiness(businessId)
            }
        }
    }

    func pickRecent(_ item: BusinessMapRecentSearch) {
        suggest.close()
        Keyboard.close()
        if item.kind == "address" || item.kind == "place", let lat = item.latitude, let lng = item.longitude {
            let short = item.label.components(separatedBy: ",").first ?? item.label
            locateAddress(
                label: item.label,
                shortLabel: short,
                coordinate: CLLocationCoordinate2D(latitude: lat, longitude: lng),
                isAddress: item.kind == "address"
            )
            return
        }
        list.text = item.label
        search()
    }

    func locateAddress(label: String, shortLabel: String, coordinate: CLLocationCoordinate2D, isAddress: Bool) {
        card = nil
        list.clearSearch(in: nil)
        let address = BusinessMapSearchedAddress(
            label: label,
            shortLabel: shortLabel,
            latitude: coordinate.latitude,
            longitude: coordinate.longitude,
            isAddress: isAddress
        )
        suggest.recordRecent(label: label, kind: isAddress ? "address" : "place", coordinate: coordinate)
        map.flyToAddress(address)
        if height == .full { withAnimation(.interpolatingSpring(duration: 0.35, bounce: 0.14)) { height = .half } }
    }

    func flyToExpandedResult() {
        guard list.expandedSearch else { return }
        if let first = list.listings.first(where: { !$0.servesArea && $0.lat != nil && $0.lng != nil }),
           let lat = first.lat, let lng = first.lng {
            map.fly(MKCoordinateRegion(
                center: CLLocationCoordinate2D(latitude: lat, longitude: lng),
                span: BusinessMapModel.townSpan
            ))
        }
    }
}
