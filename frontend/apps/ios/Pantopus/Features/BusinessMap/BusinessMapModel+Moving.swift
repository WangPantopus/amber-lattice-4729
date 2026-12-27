//
//  BusinessMapModel+Moving.swift
//  Pantopus
//
//  Moving in and out on the business map, and what it says of how far and how many.
//

import CoreLocation
import MapKit

extension BusinessMapModel {
    /// A town's few streets: listing pins from the first frame.
    static let townSpan = MKCoordinateSpan(latitudeDelta: 0.025, longitudeDelta: 0.025)
    /// Tight street-level span for a chosen street address or business pin.
    static let addressSpan = MKCoordinateSpan(latitudeDelta: 0.008, longitudeDelta: 0.008)
    /// Wider town/ZIP span when locating a city or postal area.
    static let areaSpan = MKCoordinateSpan(latitudeDelta: 0.08, longitudeDelta: 0.08)

    /// Goes around `place` (else the person's home, else the phone); `wide` for a search, which looks further. Returns
    /// where it is going, nil when there is nowhere to go or the map is there already.
    func fly(around place: CLLocationCoordinate2D?, wide: Bool) -> ReinventedMapBox? {
        guard let centre = place ?? origin?.coordinate else { return nil }
        return fly(around: centre, span: wide ? Self.areaSpan : Self.townSpan)
    }

    /// The list's side of the window is known only once the screen is laid out, and the map can be on its way already: it
    /// goes there again. Returns where to now, nil when it was on no such way.
    func flyAroundAgain() -> ReinventedMapBox? {
        guard let surroundings, !position.positionedByUser else { return nil }
        return fly(around: surroundings.centre, span: surroundings.span)
    }

    private func fly(around centre: CLLocationCoordinate2D, span: MKCoordinateSpan) -> ReinventedMapBox? {
        let target = area(putting: centre, span: span, openTop: openPart.top, openBottom: openPart.bottom)
        // What the list will be on: under a sheet all of the map, beside the list the part that list leaves.
        let asked = ReinventedMapBox(leftOpen(of: target))
        if let box, box.shows(asked) { return nil }
        move(to: target, seconds: 0.6)
        surroundings = Surroundings(centre: centre, span: span, asked: asked)
        return asked
    }

    /// What `fly(around:wide:)` is on its way to.
    struct Surroundings {
        let centre: CLLocationCoordinate2D
        let span: MKCoordinateSpan
        let asked: ReinventedMapBox
    }

    /// Flies to a place at `span`, drawn in the middle of the part of the map left open. Before the map's first frame it
    /// opens there.
    func fly(to coordinate: CLLocationCoordinate2D, span: MKCoordinateSpan, openTop: CGFloat, openBottom: CGFloat) {
        let target = area(putting: coordinate, span: span, openTop: openTop, openBottom: openBottom)
        if region == nil { position = .region(target) } else { move(to: target, seconds: 0.6) }
    }

    /// What the map is asked to show at `span` for a place to be drawn in the middle of the part left open: above a sheet,
    /// or beside the list (`beside`), under the top line.
    private func area(
        putting coordinate: CLLocationCoordinate2D,
        span: MKCoordinateSpan,
        openTop: CGFloat,
        openBottom: CGFloat
    ) -> MKCoordinateRegion {
        if sides != nil {
            let shown = beside(MKCoordinateRegion(center: coordinate, span: span)).span
            let middle = centre(putting: coordinate, on: shown, openTop: openTop, openBottom: openBottom)
            return MKCoordinateRegion(center: middle, span: shown)
        }
        // MapKit widens what it is asked for to the screen's shape: on a phone held upright, taller.
        let shape = mapSize.width > 0 ? Double(mapSize.height / mapSize.width) * cos(coordinate.latitude * .pi / 180) : 1
        let tall = max(span.latitudeDelta, span.longitudeDelta * shape)
        let shown = MKCoordinateSpan(latitudeDelta: tall, longitudeDelta: span.longitudeDelta)
        let middle = centre(putting: coordinate, on: shown, openTop: openTop, openBottom: openBottom)
        return MKCoordinateRegion(center: middle, span: span)
    }

    /// Where the map's middle goes for a place to be drawn in the middle of the part left open, with `shown` on the screen.
    func centre(
        putting coordinate: CLLocationCoordinate2D,
        on shown: MKCoordinateSpan,
        openTop: CGFloat,
        openBottom: CGFloat
    ) -> CLLocationCoordinate2D {
        let latitude = coordinate.latitude - (0.5 - Double((openTop + openBottom) / 2)) * shown.latitudeDelta
        let longitude = coordinate.longitude - besideShift * shown.longitudeDelta
        return CLLocationCoordinate2D(latitude: min(max(latitude, -85), 85), longitude: longitude)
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

    /// The middle of what is seen of the map while it shows a region; nil when it shows a good part of the country.
    var regionCenter: CLLocationCoordinate2D? {
        openRegion.flatMap { $0.span.latitudeDelta < 4 ? $0.center : nil }
    }

    // MARK: - What is drawn

    /// Leaflet's zoom for the area shown (the scale the server speaks): 0 is the world in 256 points.
    var zoom: Double {
        guard let region, mapSize.width > 0 else { return 3 }
        let span = max(region.span.longitudeDelta, 1e-6)
        return max(0, min(22, log2(360 * Double(mapSize.width) / (256 * span))))
    }

    /// The listing pins show their group's icon from zoom 15, their names from 16.
    var showsIcons: Bool {
        zoom >= 15
    }

    var showsNames: Bool {
        zoom >= 16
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

extension BusinessMapModel.Mode {
    init(said: String?) {
        switch said {
        case "pins": self = .pins
        case "cells": self = .cells
        case "zoom_in": self = .zoomIn
        default: self = .pantopusOnly
        }
    }
}
