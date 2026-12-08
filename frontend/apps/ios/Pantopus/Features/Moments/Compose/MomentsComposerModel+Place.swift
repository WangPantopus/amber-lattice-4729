//
//  MomentsComposerModel+Place.swift
//  Pantopus
//
//  What the Post sheet shows about the place: the name others will read, the
//  short list of names that fit the pin, the venue picked in the place picker
//  (the Pulse composer's, around the pin; founder 2026-11-11) and the pin the
//  small map shows, plus "Taken Oct 3" for an old album photo or video.
//

import CoreLocation
import Foundation

extension MomentsComposerModel {
    /// "Post with no location" on the location card (founder 2026-11-11): the camera, the library and a text card
    /// work as usual, and the Moment goes to connections only, with no pin. Needs a connection and the 18+ answer.
    func continueWithoutLocation() async {
        error = nil
        do {
            let reply: MomentPlacePreviewDTO = try await MomentsAPI.send(MomentsEndpoints.postingPreview)
            if let has = reply.hasConnections { hasConnections = has }
            guard reply.hasConnections != false else {
                error = MomentsFailure.noConnections.message
                return
            }
            if reply.adultConfirmed == false { asksAdult = true }
            noLocation = true
            choseNoLocation = true
            previewSettled = true
        } catch let failure as MomentsFailure {
            error = failure.message
        } catch {
            self.error = MomentsFailure.offline.message
        }
    }

    /// A place picked in the place picker: a venue near the pin names the Moment and moves its pin there (the server
    /// finds it again by its id). Only venues are offered (see the sheet's filter).
    func pickVenue(_ tag: PostPlaceTag) {
        guard let id = tag.placeId, id.hasPrefix("osm:"), let basePin else { return }
        placeKey = nil
        venue = MomentVenue(placeId: id, name: tag.name, latitude: tag.latitude, longitude: tag.longitude, around: basePin)
        findsPlace = false
        // The Sky: a place picked turns "Pin it at a place" on.
        if place?.sky != nil { pinsAtPlace = true }
    }

    /// "Remove location" in the place picker: back to the name the spot gets by itself.
    func clearVenue() {
        venue = nil
        findsPlace = false
        // The Sky: with no place picked the Moment is where it was taken again.
        pinsAtPlace = false
    }

    /// The Post sheet's "Don't show where". It stays on when there's no pin; it needs a connection.
    func setNoLocation(_ on: Bool) {
        if !on, noLocationLocked { return }
        if on, hasConnections == false {
            error = MomentsFailure.noConnections.message
            return
        }
        error = nil
        noLocation = on
    }

    /// What the place row says: the verified storefront in Business mode, else the place, the town for an area, or
    /// "Your home".
    var placeLine: String {
        if isBusinessMode {
            return businessPreview?.placeLabel ?? selectedBusinessLocation?.label ?? selectedBusiness?.name ?? "Storefront"
        }
        if noLocationOn { return "No location" }
        // The Sky: "At Esther Short Park"; at home "Around Washougal, WA"; else the name of where it was taken.
        if let sky {
            if let skyPlaceName { return SkyWords.at(skyPlaceName) }
            if floats { return SkyWords.floatingOver(sky.area?.label ?? place?.areaLabel ?? "this area") }
            return place?.placeLabel.isEmpty == false ? place?.placeLabel ?? "" : "Near you"
        }
        if showArea { return place?.areaLabel ?? place?.placeLabel ?? "This area" }
        if let pickedVenue { return pickedVenue.name }
        if place?.atHome == true { return "Your home" }
        if let picked = pickedPlace { return picked.label }
        return place?.placeLabel.isEmpty == false ? place?.placeLabel ?? "" : "Near you"
    }

    /// The names to pick from: more than one fits the exact pin, and neither the area nor the home hides it. None
    /// under the Sky or in Business mode (storefront location is locked).
    var placeChoices: [MomentPlaceChoiceDTO] {
        guard !isBusinessMode, let place, place.sky == nil, place.places.count > 1, !showArea, !noLocationOn,
              !place.atHome else { return [] }
        return place.places
    }

    /// The name the person picked, while it can still be picked.
    var pickedPlace: MomentPlaceChoiceDTO? {
        guard let placeKey else { return nil }
        return placeChoices.first { $0.key == placeKey }
    }

    /// The row with the check: the picked one, else the automatic one (the first); none while a venue names it.
    var selectedPlaceKey: String? {
        guard pickedVenue == nil else { return nil }
        return pickedPlace?.key ?? placeChoices.first?.key
    }

    /// A venue picked in the place picker moves the pin off the home (the server checks its point again).
    var showsHomeNotice: Bool {
        !isBusinessMode && sky == nil && place?.atHome == true && !showArea && pickedVenue == nil && !noLocationOn
    }

    /// The pin the sheet's map shows: verified storefront coordinate in Business mode (never staff home/GPS),
    /// else at the venue picked, else `basePin`.
    var pin: CLLocationCoordinate2D? {
        if isBusinessMode {
            if let preview = businessPreview {
                return CLLocationCoordinate2D(latitude: preview.business.latitude, longitude: preview.business.longitude)
            }
            if let loc = selectedBusinessLocation {
                return CLLocationCoordinate2D(latitude: loc.latitude, longitude: loc.longitude)
            }
            return nil
        }
        guard let pickedVenue else { return basePin }
        if sky != nil, let basePin {
            let spot = CLLocation(latitude: basePin.latitude, longitude: basePin.longitude)
            let far = CLLocation(latitude: pickedVenue.latitude, longitude: pickedVenue.longitude).distance(from: spot)
            if far > pickWithinM { return basePin }
        }
        return CLLocationCoordinate2D(latitude: pickedVenue.latitude, longitude: pickedVenue.longitude)
    }

    /// The venue that names the Moment: for an exact pin, while the pin is still the one it was picked around.
    var pickedVenue: MomentVenue? {
        guard !isBusinessMode, let venue, !showArea, let basePin, venue.around.latitude == basePin.latitude,
              venue.around.longitude == basePin.longitude else { return nil }
        return venue
    }

    /// An exact pin can name a venue from the place picker (around the photo's spot, or where you are).
    var canFindPlace: Bool {
        guard !isBusinessMode else { return false }
        // The Sky: the place picker picks the place to pin at, anywhere but at home.
        if let sky { return sky.canPin && basePin != nil && draft != nil && !noLocationOn }
        return !showArea && basePin != nil && draft != nil && !noLocationOn
    }

    /// No location: switched on, or there's no pin at all (location off and nothing in the file). Never in Business mode.
    var noLocationOn: Bool {
        !isBusinessMode && (noLocation || basePin == nil)
    }

    /// With no pin at all the switch stays on: there's nowhere to pin the Moment.
    var noLocationLocked: Bool {
        !isBusinessMode && basePin == nil
    }

    /// How far from the pin the picker's places may be (the server's number, else 1500 m). Under the Sky the server
    /// gives less where the spot is built up and more in open country.
    var pickWithinM: Double {
        place?.pickWithinM ?? 1500
    }

    /// The place picker's anchor: the pin before any venue (only ever local; never sent as is).
    var placePickerAnchor: MediaCaptureLocation? {
        basePin.map { MediaCaptureLocation(latitude: $0.latitude, longitude: $0.longitude, capturedAt: nil) }
    }

    /// "Taken Oct 3" on the Post sheet: an album photo or video taken more than a day ago (everyone will see it).
    var takenLine: String? {
        guard let takenAt, draft != .text, draft != nil, MomentTime.takenLongAgo(takenAt) else { return nil }
        return MomentTime.taken(takenAt)
    }

    /// Both place sheets go away (the list of names and the place picker share one sheet).
    func closePlaceSheets() {
        picksPlace = false
        findsPlace = false
    }

    var canPost: Bool {
        if isBusinessMode {
            return !isPosting && selectedBusinessLocation != nil && !businessCapReached && draft != nil && !asksAdult
        }
        return !isPosting && (pin != nil || noLocationOn) && draft != nil && !asksAdult
    }

    var postLabel: String {
        if isBusinessMode, let biz = selectedBusiness {
            let effectiveHours = allowedBusinessHours.contains(hours) ? hours : 24
            return "Post as \(biz.name) · \(effectiveHours)h"
        }
        // Several picked together: which one this is. The hours are on the sheet's own row either way.
        if let pickedPosition { return "Post \(pickedPosition)" }
        // A video longer than one Moment's: said on the button, before it posts.
        if parts > 1 { return "Post as \(parts) Moments" }
        // The Sky's "Share later": "Share at 6:40 pm · shows for 24 hours".
        if let sharesAt { return SkyWords.shareAtButton(sharesAt, hours: hours) }
        return "Post · shows for \(hours == 1 ? "1 hour" : "\(hours) hours")"
    }

    // MARK: - Wave B: Business Moments

    var selectedBusiness: BusinessMomentOptionDTO? {
        guard let selectedBusinessId else { return nil }
        return businessOptions.first { $0.id == selectedBusinessId }
    }

    /// The business as the Moment's author, for the face on the small map's pin.
    var selectedBusinessAuthor: MomentAuthorDTO? {
        selectedBusiness.map { business in
            MomentAuthorDTO(
                id: business.id,
                name: business.name,
                firstName: nil,
                avatarURL: business.avatarURL,
                initials: nil,
                verified: business.verified,
                kind: .business
            )
        }
    }

    var selectedBusinessLocation: BusinessMomentLocationDTO? {
        guard let biz = selectedBusiness else { return nil }
        if let selectedBusinessLocationId,
           let matched = biz.locations.first(where: { $0.id == selectedBusinessLocationId }) {
            return matched
        }
        return biz.locations.first
    }

    var isBusinessMode: Bool {
        selectedBusiness != nil
    }

    var allowedBusinessHours: [Int] {
        let allowed = businessPreview?.allowedHours ?? [6, 24]
        return allowed.isEmpty ? [6, 24] : allowed
    }

    var businessCap: BusinessMomentDailyCapDTO? {
        businessPreview?.business.dailyCap ?? selectedBusinessLocation?.dailyCap
    }

    var businessCapReached: Bool {
        (businessCap?.remaining ?? 1) <= 0
    }

    func loadBusinessOptions() async {
        businessError = nil
        do {
            let reply: BusinessMomentsOptionsResponse = try await MomentsAPI.send(MomentsEndpoints.businessOptions)
            businessOptions = reply.enabled ? reply.businesses : []
            guard let initialBusinessId else { return }
            if businessOptions.contains(where: { $0.id == initialBusinessId }) {
                await selectBusiness(initialBusinessId)
            } else {
                businessError = "This business can't post Moments right now. It needs to be verified, with a public storefront."
            }
        } catch {
            businessError = (error as? MomentsFailure)?.message ?? MomentsFailure.offline.message
        }
    }

    func selectBusiness(_ id: String?) async {
        if id != nil, selectedBusinessId == nil { personalHours = hours }
        selectedBusinessId = id
        selectedBusinessAction = nil
        businessPreview = nil
        error = nil
        guard let id, let biz = businessOptions.first(where: { $0.id == id }) else {
            selectedBusinessLocationId = nil
            // Their own name was picked: "How long" goes back to what it was.
            initialBusinessId = nil
            if let personalHours { hours = personalHours }
            personalHours = nil
            return
        }
        selectedBusinessLocationId = biz.locations.first?.id
        if !allowedBusinessHours.contains(hours) {
            hours = allowedBusinessHours.contains(24) ? 24 : (allowedBusinessHours.first ?? 24)
        }
        await refreshBusinessPreview()
    }

    func selectBusinessLocation(_ locationId: String) async {
        selectedBusinessLocationId = locationId
        error = nil
        await refreshBusinessPreview()
    }

    func refreshBusinessPreview() async {
        guard let bizId = selectedBusiness?.id, let locId = selectedBusinessLocation?.id else { return }
        do {
            let reply: BusinessMomentPlacePreviewDTO = try await MomentsAPI.send(
                MomentsEndpoints.businessPlacePreview(businessUserId: bizId, locationId: locId)
            )
            // Another name or storefront was picked meanwhile.
            guard bizId == selectedBusiness?.id, locId == selectedBusinessLocation?.id else { return }
            businessPreview = reply
            if !reply.allowedHours.contains(hours) {
                hours = reply.allowedHours.contains(24) ? 24 : (reply.allowedHours.first ?? 24)
            }
            if reply.adultConfirmed == false { asksAdult = true }
        } catch {
            businessError = (error as? MomentsFailure)?.message ?? MomentsFailure.offline.message
        }
    }
}

/// A venue picked in the place picker, with the pin it was picked around (contract v3.3 `venue_id`).
struct MomentVenue: Equatable {
    let placeId: String
    let name: String
    let latitude: Double
    let longitude: Double
    let around: CLLocationCoordinate2D

    static func == (lhs: MomentVenue, rhs: MomentVenue) -> Bool {
        lhs.placeId == rhs.placeId && lhs.around.latitude == rhs.around.latitude && lhs.around.longitude == rhs.around.longitude
    }
}
