//
//  BusinessMapView+Suggest.swift
//  Pantopus
//
//  The search of `BusinessMapView`: its suggestions, locating an address, and going to the closest match of one that
//  found nothing in view.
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
            await map.start()
            // It is at the place's pin already. One that only serves an area has none: around where the list looked.
            if found.point == nil { _ = map.fly(around: around?.point, wide: false) }
        case .link:
            // At its pin too; where the link doesn't say where that is, its card takes the map there once read.
            await map.start()
        case let .nearby(words, filters, around):
            apply(filters)
            await map.start()
            let words = words?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            // What was asked for may be farther than the streets around home.
            let target = map.fly(around: around?.point, wide: !words.isEmpty || !filters.isEmpty)
            guard !words.isEmpty else { return }
            list.text = words
            // With no place known there is nowhere to go: the words wait in the box until the map is on a town.
            guard let target else { return list.searchOnATown(in: map.box) }
            list.search(onArrivalAt: target)
            try? await Task.sleep(for: .seconds(2))
            if !Task.isCancelled { list.stopWaiting(at: map.box) }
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
                onSubmit: searchTyped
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
        switch item {
        case let .localPlace(place):
            Task {
                guard let coord = await suggest.find(place) else { return }
                suggest.close()
                Keyboard.close()
                let full = place.subtitle.isEmpty ? place.title : "\(place.title), \(place.subtitle)"
                locateAddress(label: full, shortLabel: place.title, coordinate: coord, isAddress: place.isAddress)
            }
        case let .remote(s):
            suggest.forgetFind()
            suggest.close()
            Keyboard.close()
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
            endSearch(for: s.title)
            let ref = BusinessMapListingRef(suggestion: s, listingId: listingId)
            // One that serves an area has no pin: its card alone.
            if let pin = ref.pin { map.pick(pin) } else { map.chosen = nil }
            withAnimation(.snappy(duration: 0.2)) { card = .listing(ref) }
            raiseList()
            return
        }
        if s.kind == "business", let businessId = s.businessUserId {
            if let existing = map.markers.first(where: { $0.businessUserId == businessId }) {
                endSearch(for: s.title)
                let mapItem = BusinessMapItem.business(existing)
                map.pick(mapItem)
                open(mapItem)
            } else if let lat = s.lat, let lng = s.lng {
                endSearch(for: s.title)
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
                map.pick(mapItem)
                open(mapItem)
            } else {
                suggest.recordRecent(label: s.title, kind: "query")
                actions.openBusiness(businessId)
            }
        }
    }

    /// A suggestion picked ends the search before it: its card opens, with everything around it on the map.
    private func endSearch(for title: String) {
        list.clearSearch(in: map.box)
        list.text = title
        list.pickedName = title
        suggest.recordRecent(label: title, kind: "query")
    }

    func pickRecent(_ item: BusinessMapRecentSearch) {
        suggest.forgetFind()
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

    /// Return: on words that name a place the map goes there, as on a tap on its row; on any other the businesses are
    /// searched.
    func submit() {
        let words = list.text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !words.isEmpty, !list.findsItems else { return search() }
        Task {
            let named = await suggest.place(named: words)
            // The person typed on meanwhile, or cleared the box.
            guard words == list.text.trimmingCharacters(in: .whitespacesAndNewlines) else { return }
            if let named {
                pickSuggestion(.localPlace(named))
            } else if TypedPlace(words).isAddressOrZip {
                suggest.saysNotFound()
            } else {
                search()
            }
        }
    }

    /// "Search for …" under the suggestions: an address is somewhere to go here too.
    private func searchTyped() {
        if TypedPlace(list.text).isAddressOrZip { submit() } else { search() }
    }

    func search() {
        suggest.forgetFind()
        suggest.close()
        widenedTo = nil
        Keyboard.close()
        let trimmed = list.text.trimmingCharacters(in: .whitespacesAndNewlines)
        if !trimmed.isEmpty { suggest.recordRecent(label: trimmed, kind: "query") }
        card = nil
        map.chosen = nil
        // First, so the search is for the part of the map the list leaves.
        raiseList()
        searchedAtRest = map.rests
        list.search(in: map.box)
    }

    func clearSearch() {
        suggest.forgetFind()
        suggest.close()
        list.clearSearch(in: map.box)
        map.show(search: nil)
    }

    /// A search that widened: the map flies to the closest match, into the part left open, unless a finger has moved it
    /// since the search began.
    func flyToClosest(in geo: GeometryProxy, beside sides: BusinessMapSides?) {
        guard let line = list.closestLine else { return }
        raiseList()
        AccessibilityNotification.Announcement(line).post()
        guard map.rests == searchedAtRest || !list.movedAway(from: map.restedBox) else { return }
        guard geo.size.height > 0, let closest = closestMatch else { return }
        let part = openPart(in: geo, beside: sides)
        widenedTo = closest
        map.fly(to: closest, span: BusinessMapModel.townSpan, openTop: part.top, openBottom: part.bottom)
    }

    /// Before the map's first frame: at the place it opens on, drawn in the middle of the part left open.
    func aim(in geo: GeometryProxy, beside sides: BusinessMapSides?) {
        // On a big screen a map already drawn says its own size, and `sidesChanged` how the window is shared: what is known
        // here can still be the first layout, a phone's column, and it would stand for good.
        if aimed, WideLayout.isBigScreen { return }
        let inset = geo.safeAreaInsets
        // Beside the list the map's width counts, which runs on under the window's own margins.
        map.mapSize = sides == nil ? geo.size : CGSize(
            width: geo.size.width + inset.leading + inset.trailing,
            height: geo.size.height + inset.top + inset.bottom
        )
        if map.sides == nil {
            map.openPart = openPart(in: geo, beside: sides)
            map.sides = sides
        }
        glide(to: map.chosen?.coordinate, in: geo, beside: sides)
        aimed = true
    }

    /// The chosen pin glides into the middle of the part of the map left open (above the sheet or the deck, or beside the
    /// list).
    func glide(to point: CLLocationCoordinate2D?, in geo: GeometryProxy, beside sides: BusinessMapSides?) {
        guard let point, geo.size.height > 0 else { return }
        let part = openPart(in: geo, beside: sides)
        map.glide(to: point, openTop: part.top, openBottom: part.bottom)
    }

    /// The map came to a place just picked, opened or searched for. A flight set off before the map's own first frame can
    /// end with the pin at the sheet's edge, under the sources line: it glides on into the part left open.
    func keepInSight(in geo: GeometryProxy, beside sides: BusinessMapSides?) {
        guard let point = map.arrivedAt, let region = map.region,
              geo.size.height > 0, !map.position.positionedByUser else { return }
        let part = openPart(in: geo, beside: sides)
        let edge = (part.bottom - part.top) / 4
        let down = 0.5 - (point.latitude - region.center.latitude) / region.span.latitudeDelta
        guard down < Double(part.top + edge) || down > Double(part.bottom - edge) else { return }
        map.glide(to: point, openTop: part.top, openBottom: part.bottom)
    }

    /// Where a widened search's closest match is. It may have no point to show (its address is private): then the first
    /// in the same town that has one.
    var closestMatch: CLLocationCoordinate2D? {
        if let lat = list.expandedNear?.lat, let lng = list.expandedNear?.lng {
            return CLLocationCoordinate2D(latitude: lat, longitude: lng)
        }
        let town = list.expandedNear?.city
        let shown = list.listings.lazy.filter { town == nil || $0.city == town }.compactMap(BusinessMapListing.init).first
        return shown.map { CLLocationCoordinate2D(latitude: $0.lat, longitude: $0.lng) }
    }

    /// The map came to rest. At a widened search's closest match, where it flew by itself, "Search this area" waits for
    /// the person's own next move; a finger on the map before it got there ends that.
    func restAtClosest() {
        guard let closest = widenedTo else { return }
        if map.position.positionedByUser {
            widenedTo = nil
        } else if let box = map.restedBox, box.holds(closest) {
            widenedTo = nil
            searchedAtRest = map.rests
            list.widened(to: box)
        }
    }
}
