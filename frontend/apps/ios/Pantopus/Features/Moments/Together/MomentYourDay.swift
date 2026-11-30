//
//  MomentYourDay.swift
//  Pantopus
//
//  "Your day" at 8 pm ("Pulse, reinvented" phase 3, PHASE-3 piece 10; board B12; CONTRACT 8k): in the evening, the
//  photos the person picks from that day, laid along their path, to share or skip. Pantopus never looks through the
//  photo library for it (founder, 2026-11-29, "You pick them"): the card opens Apple's own photo picker, which runs
//  outside the app, and only the photos the person picks there reach Pantopus, as on Android. Each picked photo's place
//  and time are read from its own file; one with no place in it, or not taken today, is left out with words and never
//  guessed. Before Share, the picked photos stay on the phone (each one's place is only checked against the person's
//  home by today's place preview, as a photo picked in the composer is), the path is drawn for them alone, and no trail
//  is ever sent. Share posts the picked photos the person kept, each an ordinary Moment through today's posting
//  (pinned where and when it was taken, as a shared-in photo is), with `your_day: { date, id }`; the server keeps them
//  as posts that stay. The button says how many and for whom. "Not today" puts the card away until tomorrow. Only
//  while `pulse_reinvented` is on for them.
//

import CoreLocation
import Observation
import PhotosUI
import SwiftUI

/// One photo of the day the person picked, as only its owner sees it.
struct YourDayPhoto: Identifiable {
    let id = UUID().uuidString
    /// The picked photo's own bytes, kept in this app's temporary folder until it is shared or the card is put away.
    let file: URL
    let at: Date
    let coordinate: CLLocationCoordinate2D
    /// Its size in bytes: with its time and place, how a photo picked twice is known.
    let bytes: Int
    var thumbnail: UIImage?
    var chosen = true
    /// Taken at the person's home, or not known yet (today's place preview failed or has not answered): it goes out as
    /// its area, never its spot, and the card says so ("Your day" skips today's Post sheet and its home notice). Only an
    /// answer that says away clears it: a home never goes out by mistake.
    var atHome = true
}

@Observable
@MainActor
final class YourDayModel {
    static let shared = YourDayModel()

    /// The account signed out (or another signed in): nothing of the last one's stays here for the next.
    func signedOut() {
        putAway()
        day = Date()
        audience = .connections
    }

    /// From 8 pm to midnight, by the phone's own clock.
    static let opensAtHour = 20
    /// As many photos as one evening's card holds.
    static let most = 12

    enum Phase: Equatable {
        /// Nothing to show (not evening, switch off, or already decided today).
        case hidden
        /// Evening, nothing picked yet: the card offers Apple's photo picker.
        case invites
        /// The picked photos are being read.
        case reading
        case ready
        case posting(done: Int, total: Int)
        case posted(count: Int, audience: MomentAudience)
    }

    private(set) var phase = Phase.hidden
    private(set) var photos: [YourDayPhoto] = []
    private(set) var day = Date()
    var audience: MomentAudience = .connections
    private(set) var note: String?
    @ObservationIgnored private let defaults = UserDefaults.standard

    var chosen: [YourDayPhoto] {
        photos.filter(\.chosen)
    }

    /// How many more the picker may add tonight.
    var room: Int {
        max(0, Self.most - photos.count)
    }

    /// "Your Thursday".
    var title: String {
        "Your \(day.formatted(.dateTime.weekday(.wide)))"
    }

    /// The day as the server keeps it: YYYY-MM-DD in the phone's own time zone.
    static func dateKey(_ date: Date) -> String {
        let format = DateFormatter()
        format.calendar = Calendar(identifier: .gregorian)
        format.locale = Locale(identifier: "en_US_POSIX")
        format.timeZone = .current
        format.dateFormat = "yyyy-MM-dd"
        return format.string(from: date)
    }

    static var isEvening: Bool {
        Calendar.current.component(.hour, from: Date()) >= opensAtHour
    }

    /// Today's card was shared or put away ("Not today"): tonight's reminder isn't needed.
    var decidedToday: Bool {
        guard let account = MomentsComposerModel.account else { return false }
        return defaults.string(forKey: Self.decidedKey(account)) == Self.dateKey(Date())
    }

    private static func decidedKey(_ account: String) -> String {
        "pantopus.yourDay.decided.\(account)"
    }

    /// What the card shows now. It reads nothing from the photo library: only the person's own picks reach it.
    func read() async {
        guard PulseReinventedFlags.shared.isOn, let account = MomentsComposerModel.account else {
            putAway()
            return
        }
        await YourDayReminder.arm()
        switch phase {
        case .posting, .reading: return
        default: break
        }
        let key = Self.dateKey(Date())
        guard Self.isEvening, defaults.string(forKey: Self.decidedKey(account)) != key else {
            if case .posted = phase, Self.dateKey(day) == key { return }
            putAway()
            return
        }
        // The same evening's card keeps the person's picks, and its words, while the list is read again.
        if Self.dateKey(day) == key {
            if phase == .invites { return }
            if phase == .ready, !photos.isEmpty { return }
        }
        putAway()
        day = Date()
        phase = .invites
    }

    /// The photos the person picked in Apple's picker, read from their own files: where and when each was taken. One
    /// with no place in it, or not taken today, is left out with words; nothing is guessed.
    func pick(_ items: [PhotosPickerItem]) async {
        guard !items.isEmpty, phase == .invites || phase == .ready else { return }
        phase = .reading
        note = nil
        let start = Calendar.current.startOfDay(for: day)
        let end = Calendar.current.date(byAdding: .day, value: 1, to: start) ?? .distantFuture
        var added: [YourDayPhoto] = []
        var noPlace = 0
        var otherDay = 0
        var unreadable = 0
        for item in items.prefix(room) {
            guard let data = try? await item.loadTransferable(type: Data.self), let image = UIImage(data: data) else {
                unreadable += 1
                continue
            }
            guard let tagged = await MediaLocationExtractor.imageLocation(from: data) else {
                noPlace += 1
                continue
            }
            guard let at = tagged.capturedAt, at >= start, at < end else {
                otherDay += 1
                continue
            }
            let point = CLLocationCoordinate2D(latitude: tagged.latitude, longitude: tagged.longitude)
            // Picked again: it is on the card already.
            let known = photos + added
            if known.contains(where: { $0.bytes == data.count && $0.at == at && $0.coordinate.latitude == point.latitude }) {
                continue
            }
            guard let file = Self.keep(data) else {
                unreadable += 1
                continue
            }
            let side: CGFloat = 240
            let thumbnail = image.preparingThumbnail(
                of: CGSize(width: side, height: side * image.size.height / max(image.size.width, 1))
            )
            added.append(YourDayPhoto(file: file, at: at, coordinate: point, bytes: data.count, thumbnail: thumbnail))
        }
        // Oldest first: the path runs in time order.
        photos = (photos + added).sorted { $0.at < $1.at }
        phase = photos.isEmpty ? .invites : .ready
        note = Self.leftOut(noPlace: noPlace, otherDay: otherDay, unreadable: unreadable)
        await markHomes(added.map(\.id))
    }

    /// "Left out: 2 photos with no place in them and 1 photo not from today. Nothing is guessed." (Android's words.)
    private static func leftOut(noPlace: Int, otherDay: Int, unreadable: Int) -> String? {
        func photos(_ count: Int) -> String {
            count == 1 ? "1 photo" : "\(count) photos"
        }
        var parts: [String] = []
        if noPlace > 0 { parts.append("\(photos(noPlace)) with no place in \(noPlace == 1 ? "it" : "them")") }
        if otherDay > 0 { parts.append("\(photos(otherDay)) not from today") }
        if unreadable > 0 { parts.append("\(photos(unreadable)) that couldn't be opened") }
        guard !parts.isEmpty else { return nil }
        return "Left out: \(parts.joined(separator: " and ")). Nothing is guessed."
    }

    /// Asks today's place preview where each newly picked photo was taken, once, so the card says which go out as their
    /// area before anything is shared. A preview that fails leaves the photo counted as at home.
    private func markHomes(_ ids: [String]) async {
        for id in ids {
            guard let photo = photos.first(where: { $0.id == id }) else { continue }
            let place: MomentPlacePreviewDTO? = try? await MomentsAPI.send(MomentsEndpoints.placePreview(
                latitude: photo.coordinate.latitude,
                longitude: photo.coordinate.longitude
            ))
            if let place, let index = photos.firstIndex(where: { $0.id == id }) { photos[index].atHome = place.atHome }
        }
    }

    /// A tap on a photo on the card: left out, or back in.
    func toggle(_ photo: YourDayPhoto) {
        guard let index = photos.firstIndex(where: { $0.id == photo.id }) else { return }
        photos[index].chosen.toggle()
    }

    /// "Not today": the card goes until tomorrow evening, with the copies of what was picked.
    func notToday() {
        if let account = MomentsComposerModel.account { defaults.set(Self.dateKey(day), forKey: Self.decidedKey(account)) }
        putAway()
    }

    /// Posts the chosen photos, oldest first, each its own Moment through today's posting, under the chosen audience.
    /// A photo today's posting refuses is left on the card with the words why, and the rest still post; a refusal
    /// because the switch went off puts the card away at once.
    func share() async {
        let chosen = chosen
        guard !chosen.isEmpty, phase == .ready, let account = MomentsComposerModel.account else { return }
        note = nil
        let date = Self.dateKey(day)
        let id = UUID().uuidString.lowercased()
        var posted = 0
        var refused: [String] = []
        phase = .posting(done: 0, total: chosen.count)
        for photo in chosen {
            if let failure = await Self.post(photo, audience: audience, date: date, id: id) {
                await PulseReinventedFlags.shared.recheck()
                guard PulseReinventedFlags.shared.isOn else {
                    putAway()
                    return
                }
                refused.append(failure)
                if let index = photos.firstIndex(where: { $0.id == photo.id }) { photos[index].chosen = false }
            } else {
                posted += 1
                Self.drop([photo])
                photos.removeAll { $0.id == photo.id }
            }
            phase = .posting(done: posted + refused.count, total: chosen.count)
        }
        if refused.isEmpty {
            defaults.set(date, forKey: Self.decidedKey(account))
            Self.drop(photos)
            photos = []
            phase = .posted(count: posted, audience: audience)
            return
        }
        // What wasn't posted stays on the card (left out), with the words why.
        let lead = refused.count == 1 ? "1 photo couldn't be shared" : "\(refused.count) photos couldn't be shared"
        let done = posted > 0 ? " The other \(posted == 1 ? "one was" : "\(posted) were") shared." : ""
        note = "\(lead): \(refused[0])\(done)"
        phase = photos.isEmpty ? .invites : .ready
    }

    /// One photo through today's composer, without its sheet: pinned where its file says it was taken, `your_day`
    /// added by `TogetherStudio`. Nil when it posted, or the words of why not.
    private static func post(_ photo: YourDayPhoto, audience: MomentAudience, date: String, id: String) async -> String? {
        let model = MomentsComposerModel()
        model.restoreChoices()
        // Posted whole, as the person saw it on the card: never cut to fill the Moment's tall frame.
        model.wholeByDefault = true
        await model.use(shared: photo.file, isVideo: false)
        guard model.draft != nil else { return model.error ?? "Couldn't open that photo." }
        // Taken at home, or not known (the composer's own preview failed, or the card's had not said away): shown as its
        // area, as today's Post sheet asks before a Moment from home goes out (with the Sky on the server floats it
        // anyway). The person saw "At home: shown as your area" on the card.
        if model.place == nil || model.place?.atHome == true || photo.atHome { model.showArea = true }
        model.audience = audience
        // Under the person's own name only: a made-up name chosen earlier in the Studio never carries into "Your day".
        model.postsUnderMadeUpName = false
        let together = TogetherStudio.shared
        together.context = .yourDay(date: date, id: id)
        together.claim(model)
        defer { together.release(model) }
        guard model.canPost else { return model.error ?? "Couldn't post that photo. Try again." }
        return await model.post() ? nil : model.error ?? "Couldn't post that photo. Try again."
    }

    // MARK: - The picked photos' copies

    /// Nothing on the card: the copies of what was picked go.
    private func putAway() {
        Self.drop(photos)
        photos = []
        note = nil
        phase = .hidden
    }

    /// Where the picked photos wait: a folder of their own, never the composer's draft files (it sweeps those).
    private static var folder: URL {
        FileManager.default.temporaryDirectory.appendingPathComponent("your-day", isDirectory: true)
    }

    private static func keep(_ data: Data) -> URL? {
        let folder = folder
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let file = folder.appendingPathComponent(UUID().uuidString)
        return (try? data.write(to: file, options: .atomic)) == nil ? nil : file
    }

    private static func drop(_ gone: [YourDayPhoto]) {
        let files = gone.map(\.file)
        guard !files.isEmpty else { return }
        Task.detached(priority: .utility) {
            for file in files {
                try? FileManager.default.removeItem(at: file)
            }
        }
    }
}
