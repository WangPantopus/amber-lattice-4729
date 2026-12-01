//
//  ReinventedMapBox.swift
//  Pantopus
//
//  "Pulse, reinvented": the area a map asks the server about (the map's pins, My Atlas, Ask the map, the beams, the
//  town's sound), held inside the world. The server answers `400 MAP_INVALID` for a south or north past ±90 or a west or
//  east past ±180, and since the globe (#5196) a far-out zoom is ordinary: there the map would get no answer and keep its
//  last pins. So south and north stop at the poles, and a view as wide as the world or across the date line asks for the
//  whole width of the world.
//

import MapKit

struct ReinventedMapBox: Equatable {
    let south: Double
    let west: Double
    let north: Double
    let east: Double

    init(_ region: MKCoordinateRegion) {
        let halfLat = region.span.latitudeDelta / 2
        let halfLng = region.span.longitudeDelta / 2
        south = min(max(region.center.latitude - halfLat, -90), 90)
        north = min(max(region.center.latitude + halfLat, -90), 90)
        // West into [-180, 180), east into (-180, 180]: a box that then runs west past east crosses the date line.
        let rawWest = region.center.longitude - halfLng
        let rawEast = region.center.longitude + halfLng
        let wrappedWest = rawWest - 360 * ((rawWest + 180) / 360).rounded(.down)
        let wrappedEast = rawEast - 360 * ((rawEast - 180) / 360).rounded(.up)
        if region.span.longitudeDelta >= 360 || wrappedWest > wrappedEast {
            west = -180
            east = 180
        } else {
            west = wrappedWest
            east = wrappedEast
        }
    }

    /// Whether a point lies in the box (a box as wide as the world holds every longitude).
    func holds(_ coordinate: CLLocationCoordinate2D) -> Bool {
        coordinate.latitude >= south && coordinate.latitude <= north
            && coordinate.longitude >= west && coordinate.longitude <= east
    }

    /// Two places within about ten metres of each other: a map already there does not move.
    static func near(_ one: CLLocationCoordinate2D, _ other: CLLocationCoordinate2D) -> Bool {
        abs(one.latitude - other.latitude) < 1e-4 && abs(one.longitude - other.longitude) < 1e-4
    }

    /// How far a side may move with the area still the same one: a fiftieth of the box's own height or width, and never
    /// held to less than about ten metres.
    var nudge: (latitude: Double, longitude: Double) {
        (max(1e-4, (north - south) / 50), max(1e-4, (east - west) / 50))
    }

    /// The same area as `other` but for a nudge. The list that follows the map keeps its rows for such a move (a map
    /// following the phone ends one every few seconds, and a finger's touch moves it a point or two).
    func isAbout(_ other: ReinventedMapBox) -> Bool {
        let most = nudge
        return abs(south - other.south) < most.latitude && abs(north - other.north) < most.latitude
            && abs(west - other.west) < most.longitude && abs(east - other.east) < most.longitude
    }

    /// Where the map's middle goes so that `coordinate` lands in this box's middle, this box being the part of `region`
    /// that shows (above the phone's sheet, beside the list window) at the same span: a tapped row's pin is flown into
    /// the part the list follows (PHASE-6 B), not under the sheet. A box as wide as the world: the coordinate itself.
    func centre(putting coordinate: CLLocationCoordinate2D, in region: MKCoordinateRegion) -> CLLocationCoordinate2D {
        guard east - west < 360 else { return coordinate }
        let latitude = coordinate.latitude + region.center.latitude - (south + north) / 2
        let longitude = coordinate.longitude + region.center.longitude - (west + east) / 2
        return CLLocationCoordinate2D(
            latitude: min(max(latitude, -85), 85),
            longitude: longitude - 360 * ((longitude + 180) / 360).rounded(.down)
        )
    }
}
