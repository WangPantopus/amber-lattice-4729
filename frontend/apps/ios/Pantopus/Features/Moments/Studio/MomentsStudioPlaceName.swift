//
//  MomentsStudioPlaceName.swift
//  Pantopus
//
//  The place's name as the Studio may say it to others: on a "+ Ask / Kind" post, where everyone it reaches reads it,
//  and to Pantopus AI for the words. A post used to carry only a venue picked in the place picker, so the place the bar
//  showed was lost. What the person picked goes as it is. The name the spot gets by itself goes only where it can't
//  point at someone's home: at home, for only the area, under a made-up name and on a plain street, it is the town.
//

import CoreLocation
import Foundation

extension MomentsComposerModel {
    /// A venue picked, the place it is pinned at, or a name picked from the list; else the automatic name of the spot it
    /// is pinned at (an album photo's own, not where the phone is now), or the town. Nil when there is nothing safe to say.
    var studioPlaceName: String? {
        guard !noLocationOn else { return nil }
        if let pickedVenue { return Self.spoken(pickedVenue.name) }
        // The rest are the place's words as last read, which say nothing about a spot it wasn't read for.
        guard let place, placeIsAtPin else { return nil }
        if let picked = skyPlaceName ?? pickedPlace?.label { return Self.spoken(picked) }
        // On a street with no place beside it the person may be standing in a home they never set; and a server that
        // doesn't say what kind of name it is could mean a street.
        let kind = place.places.first?.key ?? "street"
        let onlyTown = place.atHome || showArea || postsUnderMadeUpName || kind == "street"
        guard let name = Self.spoken(onlyTown ? sky?.area?.label ?? place.areaLabel : place.placeLabel) else { return nil }
        // A number could be an address, and a stand-in for a name nobody found says nothing.
        return name.contains(where: \.isNumber) || Self.standIns.contains(name.lowercased()) ? nil : name
    }

    /// The place's words are for the spot it is pinned at: the phone moved on, or an album photo picked a moment ago whose
    /// own place hasn't been read yet, would put another spot's name on it.
    var placeIsAtPin: Bool {
        guard let placeSpot, let basePin else { return false }
        return CLLocation(latitude: placeSpot.latitude, longitude: placeSpot.longitude)
            .distance(from: CLLocation(latitude: basePin.latitude, longitude: basePin.longitude)) <= 100
    }

    /// Just before a post goes: the place's words are read again when they are another spot's (`placeIsAtPin`).
    func readStudioPlaceAtPin() async {
        guard pickedVenue == nil, !placeIsAtPin, let basePin else { return }
        await preview(latitude: basePin.latitude, longitude: basePin.longitude)
    }

    /// What the bar and the server say when a spot has no name of its own.
    private static let standIns: Set<String> = [
        "nearby", "near you", "this area", "your home", "selected location", "finding place\u{2026}"
    ]

    private static func spoken(_ name: String?) -> String? {
        let trimmed = name?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return trimmed.isEmpty ? nil : trimmed
    }
}
