//
//  BusinessMapModel+Beside.swift
//  Pantopus
//
//  The business map from 700 pt on, where the list stands beside it (`BusinessMapPanel`): how the window is shared, and
//  where the map goes. A place picked, searched for or flown to comes to rest in the middle of the part the list
//  leaves, and that part is what the list holds, as on the Pulse map. Where the list is a sheet (phones, the closed
//  Duo, narrow windows) every move is what it was.
//

import MapKit
import SwiftUI

/// How a window of 700 pt and more is shared between the list, the top line and the map.
struct BusinessMapSides: Equatable {
    /// The list panel's width.
    let panel: CGFloat
    /// How far the search box, its suggestions and "Near …" run, their margins included.
    let line: CGFloat
    /// How far the row of chips runs.
    let chips: CGFloat
    /// The Duo's fold runs down the window: the top line ends at it, and the map's side has nothing at its top.
    let isClearOnTop: Bool
    /// Where the open part of the map begins, in the view's points; `putAway`, with the list put away.
    private let open: CGFloat
    private let putAway: CGFloat
    /// The window's own margins at the sides, under which the map runs on.
    private let leading: CGFloat
    private let trailing: CGFloat

    init(size: CGSize, insets: EdgeInsets, hinge: PlaceHinge?) {
        let margin = ReinventedPulseColumns.margin
        if let hinge {
            // The list has one side of the fold, the map the other.
            panel = hinge.minX - 2 * margin
            line = hinge.minX
            chips = hinge.minX
            open = hinge.maxX
            // Half folded, the middle of the whole map is the crease.
            putAway = hinge.isHalfFolded ? hinge.maxX : 0
        } else {
            panel = size.width < 800 ? 340 : 380
            line = min(size.width - 120, 560)
            chips = size.width
            open = panel + 2 * margin
            putAway = 0
        }
        isClearOnTop = hinge != nil
        leading = insets.leading
        trailing = insets.trailing
    }

    /// Where what stands at the top of the map begins, in the view's points: beside the list, and on the Duo past the
    /// fold with the list put away too, as the search box keeps the other side.
    func topOpens(putAway isPutAway: Bool) -> CGFloat {
        isPutAway && !isClearOnTop ? 0 : open
    }

    /// The open part, in the points of a map `width` wide that runs under the window's margins; nil where none is left.
    func openPart(of width: CGFloat, putAway isPutAway: Bool) -> ClosedRange<CGFloat>? {
        let from = leading + (isPutAway ? putAway : open), to = width - trailing
        return from + 100 < to ? from...to : nil
    }
}

extension BusinessMapModel {
    /// The part of the map the list leaves open, in its own points; nil where the list is a sheet over it. (`openPart` is
    /// what a sheet leaves, up and down.)
    private var openAcross: ClosedRange<CGFloat>? {
        guard mapSize.width > 0 else { return nil }
        return sides?.openPart(of: mapSize.width, putAway: listPutAway)
    }

    /// How far the middle of the open part stands to the right of the map's own, as a share of its width.
    var besideShift: Double {
        guard let openAcross else { return 0 }
        return Double((openAcross.lowerBound + openAcross.upperBound) / 2 / mapSize.width) - 0.5
    }

    /// A place in the middle of the part left open, and the map's scale around it.
    struct Middle {
        let place: CLLocationCoordinate2D
        let degreesPerPoint: Double
    }

    /// What stands in the middle of the part left open, as the map is now.
    var openMiddle: Middle? {
        guard let region, mapSize.width > 0 else { return nil }
        return Middle(
            place: CLLocationCoordinate2D(
                latitude: region.center.latitude + (0.5 - Double((openPart.top + openPart.bottom) / 2)) * region.span.latitudeDelta,
                longitude: region.center.longitude + besideShift * region.span.longitudeDelta
            ),
            degreesPerPoint: region.span.longitudeDelta / Double(mapSize.width)
        )
    }

    /// What is to stay in the middle after the window changed its shape, since when, and how often the map has been sent there.
    struct Stays {
        let middle: Middle
        let since: Date
        var sent = 0

        /// MapKit says once or twice that it stands still, up to a second or two after the turn. A rest long after is one of
        /// the person's own.
        var holds: Bool {
            since.timeIntervalSinceNow > -4
        }
    }

    /// The Duo was opened or turned, or a window made wider or narrower: what is in the middle now stays there, unless the
    /// map is on its way elsewhere. Turned on before it is there, it is still what stood there first.
    func keepMiddle() {
        guard surroundings == nil, spot == nil else { return }
        let first = stays.flatMap { $0.holds ? $0.middle : nil }
        stays = (first ?? middle).map { Stays(middle: $0, since: Date()) }
        // The map can have settled before its last size was known here (an iPad turned: its new width comes before its new
        // height), and says nothing more then.
        Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(700))
            if let self, !moving { bringBack() }
        }
    }

    /// The map stands still: soon after a turn the picked pin, or else what stood in the middle of the open part, comes back
    /// there at the scale it had. MapKit fits the area it was asked for into the new shape, and kept as it then stood the
    /// map went out by a third with every turn.
    func bringBack() {
        guard let kept = stays, kept.holds, mapSize.width > 0, mapSize.height > 0, let region else { return stays = nil }
        // Moved by hand since it was sent there: it stays where they left it.
        if kept.sent > 0, position.positionedByUser || kept.sent > 5 { return stays = nil }
        let picked = position.positionedByUser ? nil : chosen?.coordinate
        let place = picked ?? kept.middle.place, scale = kept.middle.degreesPerPoint
        // A hair wider each time: asked in the middle of the turn it was fitted into a shape on the way, and the same area asked
        // for again is no change to the map, which leaves it there.
        let hair = 1 + Double(kept.sent) * 1e-4
        let span = MKCoordinateSpan(
            latitudeDelta: min(scale * cos(place.latitude * .pi / 180) * Double(mapSize.height), 140) * hair,
            longitudeDelta: min(scale * Double(mapSize.width), 300) * hair
        )
        let centre = centre(putting: place, on: span, openTop: openPart.top, openBottom: openPart.bottom)
        let sameScale = abs(span.longitudeDelta - region.span.longitudeDelta) < region.span.longitudeDelta / 50
        if sameScale, abs(centre.latitude - region.center.latitude) < region.span.latitudeDelta / 100,
           abs(centre.longitude - region.center.longitude) < region.span.longitudeDelta / 100 { return }
        move(to: MKCoordinateRegion(center: centre, span: span), seconds: 0.45)
        stays = Stays(middle: Middle(place: place, degreesPerPoint: scale), since: kept.since, sent: kept.sent + 1)
        // As after a glide to a picked pin: what was read holds it still.
        if picked != nil { glidingUntil = Date().addingTimeInterval(1.2) }
    }

    /// What shows of the area the map is on: the part beside the list, all of it where the list is a sheet.
    var openRegion: MKCoordinateRegion? {
        region.map(leftOpen)
    }

    /// What shows of `region` once the whole map is on it.
    func leftOpen(of region: MKCoordinateRegion) -> MKCoordinateRegion {
        guard let openAcross else { return region }
        let share = Double((openAcross.upperBound - openAcross.lowerBound) / mapSize.width)
        return MKCoordinateRegion(
            center: CLLocationCoordinate2D(
                latitude: region.center.latitude,
                longitude: region.center.longitude + besideShift * region.span.longitudeDelta
            ),
            span: MKCoordinateSpan(
                latitudeDelta: region.span.latitudeDelta,
                longitudeDelta: region.span.longitudeDelta * share
            )
        )
    }

    /// The region the whole map shows once `target` fills the open part.
    func beside(_ target: MKCoordinateRegion) -> MKCoordinateRegion {
        guard let openAcross, mapSize.height > 0 else { return target }
        // As many degrees to a point as the target needs one way or the other. A degree of latitude is drawn taller
        // than one of longitude is wide, the more so the further north.
        let taller = max(cos(target.center.latitude * .pi / 180), 0.05)
        let perPoint = max(
            target.span.longitudeDelta / Double(openAcross.upperBound - openAcross.lowerBound),
            target.span.latitudeDelta / taller / Double(mapSize.height)
        )
        let longitudes = min(perPoint * Double(mapSize.width), 300)
        return MKCoordinateRegion(
            center: CLLocationCoordinate2D(
                latitude: target.center.latitude,
                longitude: target.center.longitude - besideShift * longitudes
            ),
            span: MKCoordinateSpan(
                latitudeDelta: min(perPoint * taller * Double(mapSize.height), 140),
                longitudeDelta: longitudes
            )
        )
    }

    /// A count bubble or a gathered pill: the map flies in, centred on it.
    func flyIn(to coordinate: CLLocationCoordinate2D) {
        let now = region?.span ?? Self.country.span
        let span = MKCoordinateSpan(latitudeDelta: now.latitudeDelta / 4, longitudeDelta: now.longitudeDelta / 4)
        let centre = CLLocationCoordinate2D(
            latitude: coordinate.latitude,
            longitude: coordinate.longitude - besideShift * span.longitudeDelta
        )
        move(to: MKCoordinateRegion(center: centre, span: span), seconds: 0.6)
    }

    /// A group of pins: the map zooms in until they part. False at one spot, where no zoom parts them.
    func zoom(into group: BusinessPinGroup) -> Bool {
        guard !group.oneSpot else { return false }
        let target = beside(group.region).span, now = region?.span ?? Self.country.span
        if target.latitudeDelta >= now.latitudeDelta * 0.8, target.longitudeDelta >= now.longitudeDelta * 0.8 {
            flyIn(to: group.region.center)
        } else {
            fly(group.region)
        }
        return true
    }

    /// The rail's + and −: what stands in the middle of the open part stays there.
    func zoom(by factor: Double) {
        guard let region else { return }
        let lat = min(max(region.span.latitudeDelta * factor, 0.0008), 140)
        let lng = min(max(region.span.longitudeDelta * factor, 0.0008), 300)
        let centre = CLLocationCoordinate2D(
            latitude: region.center.latitude,
            longitude: region.center.longitude + besideShift * (region.span.longitudeDelta - lng)
        )
        move(to: MKCoordinateRegion(center: centre, span: MKCoordinateSpan(latitudeDelta: lat, longitudeDelta: lng)), seconds: 0.35)
    }
}
