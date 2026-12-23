//
//  BusinessMapModel+Moving.swift
//  Pantopus
//
//  Moving in and out on the business map, and what it says of how far and how many.
//

import CoreLocation
import MapKit

extension BusinessMapModel {
    /// Goes around `place` (else the person's home, else the phone); `wide` for a search, which looks further. Returns
    /// where it is going, nil when there is nowhere to go or the map is there already.
    func fly(around place: CLLocationCoordinate2D?, wide: Bool) -> ReinventedMapBox? {
        guard let centre = place ?? origin?.coordinate else { return nil }
        let span = wide ? Self.areaSpan : Self.townSpan
        let target = area(putting: centre, span: span, openTop: openPart.top, openBottom: openPart.bottom)
        let asked = ReinventedMapBox(target)
        if let region, ReinventedMapBox(region).shows(asked) { return nil }
        fly(target)
        return asked
    }

    /// Flies to a place at `span`, drawn in the middle of the part of the map left open. Before the map's first frame it
    /// opens there.
    func fly(to coordinate: CLLocationCoordinate2D, span: MKCoordinateSpan, openTop: CGFloat, openBottom: CGFloat) {
        let target = area(putting: coordinate, span: span, openTop: openTop, openBottom: openBottom)
        if region == nil { position = .region(target) } else { fly(target) }
    }

    /// What the map is asked to show at `span` for a place to be drawn in the middle of the part left open.
    private func area(
        putting coordinate: CLLocationCoordinate2D,
        span: MKCoordinateSpan,
        openTop: CGFloat,
        openBottom: CGFloat
    ) -> MKCoordinateRegion {
        // MapKit widens what it is asked for to the screen's shape: on a phone held upright, taller.
        let shape = mapSize.width > 0 ? Double(mapSize.height / mapSize.width) * cos(coordinate.latitude * .pi / 180) : 1
        let tall = max(span.latitudeDelta, span.longitudeDelta * shape)
        let middle = centre(putting: coordinate, tall: tall, openTop: openTop, openBottom: openBottom)
        return MKCoordinateRegion(center: middle, span: span)
    }

    /// Where the map's middle goes for a place to be drawn in the middle of the part left open, with `tall` degrees of
    /// latitude on the screen.
    func centre(
        putting coordinate: CLLocationCoordinate2D,
        tall: Double,
        openTop: CGFloat,
        openBottom: CGFloat
    ) -> CLLocationCoordinate2D {
        let latitude = coordinate.latitude - (0.5 - Double((openTop + openBottom) / 2)) * tall
        return CLLocationCoordinate2D(latitude: min(max(latitude, -85), 85), longitude: coordinate.longitude)
    }

    /// A count bubble or a gathered pill: the map flies in, centred on it.
    func flyIn(to coordinate: CLLocationCoordinate2D) {
        let span = region?.span ?? Self.country.span
        fly(MKCoordinateRegion(
            center: coordinate,
            span: MKCoordinateSpan(latitudeDelta: span.latitudeDelta / 4, longitudeDelta: span.longitudeDelta / 4)
        ))
    }

    /// A group of pins: the map zooms in until they part. False at one spot, where no zoom parts them.
    func zoom(into group: BusinessPinGroup) -> Bool {
        guard !group.oneSpot else { return false }
        let target = group.region.span, now = region?.span ?? Self.country.span
        if target.latitudeDelta >= now.latitudeDelta * 0.8, target.longitudeDelta >= now.longitudeDelta * 0.8 {
            flyIn(to: group.region.center)
        } else {
            fly(group.region)
        }
        return true
    }

    /// The rail's + and −.
    func zoom(by factor: Double) {
        guard let region else { return }
        let lat = min(max(region.span.latitudeDelta * factor, 0.0008), 140)
        let lng = min(max(region.span.longitudeDelta * factor, 0.0008), 300)
        fly(MKCoordinateRegion(center: region.center, span: MKCoordinateSpan(latitudeDelta: lat, longitudeDelta: lng)), seconds: 0.35)
    }

    /// Where a wide view's "14 on Pantopus" pill hangs: below the largest count bubble's edge (84 pt across) with a gap,
    /// as the design draws it. The pill's anchor is moved there rather than padded down to it: MapKit draws the more
    /// southern annotation on top, so the pill lies over the bubble it hangs under, never beneath it.
    func underBubble(_ coordinate: CLLocationCoordinate2D) -> CLLocationCoordinate2D {
        guard let region, mapSize.height > 0 else { return coordinate }
        let points = 42 + Double(Spacing.s3)
        return CLLocationCoordinate2D(
            latitude: coordinate.latitude - region.span.latitudeDelta / Double(mapSize.height) * points,
            longitude: coordinate.longitude
        )
    }

    /// "0.4 mi from home" / "0.4 mi away", when there is somewhere to measure from.
    func distanceLine(to coordinate: CLLocationCoordinate2D?) -> String? {
        guard let coordinate else { return nil }
        if let addr = searchedAddress {
            let meters = CLLocation(latitude: addr.latitude, longitude: addr.longitude)
                .distance(from: CLLocation(latitude: coordinate.latitude, longitude: coordinate.longitude))
            return BusinessMapWords.distance(meters: meters) + " from here"
        }
        guard let origin else { return nil }
        let meters = CLLocation(latitude: origin.coordinate.latitude, longitude: origin.coordinate.longitude)
            .distance(from: CLLocation(latitude: coordinate.latitude, longitude: coordinate.longitude))
        return BusinessMapWords.distance(meters: meters) + (origin.home ? " from home" : " away")
    }

    // MARK: - The counts

    /// Every business in view: the listings after the filters and the Pantopus businesses.
    var totalHere: Int {
        (listingsTotal ?? listings.count) + markers.count
    }

    /// In a wide view: what the count bubbles hold, and the Pantopus businesses.
    var totalInCells: Int {
        cells.reduce(0) { $0 + $1.count } + markers.count
    }

    var largestCell: Int {
        cells.map(\.count).max() ?? 0
    }
}
