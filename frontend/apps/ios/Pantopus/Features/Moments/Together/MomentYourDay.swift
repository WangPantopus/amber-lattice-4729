//
//  MomentYourDay.swift
//  Pantopus
//
//  "Your day" at 8 pm ("Pulse, reinvented" phase 3, PHASE-3 piece 10; board B12; CONTRACT 8k): in the evening, the
//  photos the person picks from that day, laid along their path, to share or skip. Pantopus never looks through the
//  photo library for it (founder, 2026-11-29, "You pick them"): the card opens Apple's own photo picker, which runs
//  outside the app, and only the photos the person picks there reach Pantopus, as on Android. Each picked photo's place
//  and time are read from its own file; one with no place in it, or not taken today, can't go on the path and is never
//  guessed: the card shows it apart with the reason, and a tap opens it in the Studio as an ordinary Moment (founder,
//  2026-11-30: a notice, not an error, and another way to post it). Before Share, the picked photos stay on the phone
//  (each one's place is only checked against the person's home by today's place preview, as a photo picked in the
//  composer is), the path is drawn for them alone, and no trail is ever sent. Share posts the picked photos the person
//  kept, each an ordinary Moment through today's posting (pinned where and when it was taken, as a shared-in photo is),
//  with `your_day: { date, id }`; the server keeps them as posts that stay. The button says how many and for whom.
//  "Not today" puts the card away until tomorrow. Only while `pulse_reinvented` is on for them.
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

/// A picked photo that can't go on the day's path: the card shows it apart, with why, and a tap posts it another way.
struct YourDayAside: Identifiable {
    enum Why {
        /// Its file says nowhere it was taken.
        case noPlace
        /// Taken another day, or its file says no time.
        case otherDay
    }

    let id = UUID().uuidString
    /// Its own bytes, kept as a photo on the path is, until it goes to the Studio or the card is put away.
    let file: URL
    let why: Why
    /// With `why`, how a photo picked twice is known.
    let bytes: Int
    var thumbnail: UIImage?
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
    /// Why a photo couldn't be shared: an error, in the error's colour.
    private(set) var note: String?
    /// The picked photos that can't go on the path. Not an error: the card says why and offers the Studio for each.
    private(set) var aside: [YourDayAside] = []
    /// How many of the last pick couldn't be opened at all.
    private(set) var unopened = 0
    /// The 18+ question, when "Your day" would be the account's first Moment: the card shows today's sheet for it.
    private(set) var adult: MomentsComposerModel?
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

    private static let dayKeyFormatter: DateFormatter = {
        let format = DateFormatter()
        format.calendar = Calendar(identifier: .gregorian)
        format.locale = Locale(identifier: "en_US_POSIX")
        format.dateFormat = "yyyy-MM-dd"
        return format
    }()

    /// The day as the server keeps it: YYYY-MM-DD in the phone's own time zone.
    static func dateKey(_ date: Date) -> String {
        dayKeyFormatter.timeZone = .current
        return dayKeyFormatter.string(from: date)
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
        // The card doesn't wait for it: iOS can be slow to answer.
        Task { await YourDayReminder.arm() }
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
        // A new evening's card starts with an empty folder: copies an earlier run of the app left there (it was closed
        // with photos on the card) were never removed.
        try? FileManager.default.removeItem(at: Self.folder)
        day = Date()
        phase = .invites
    }

    /// The photos the person picked in Apple's picker, read from their own files: where and when each was taken. One
    /// with no place in it, or not taken today, goes aside with its reason; nothing is guessed.
    func pick(_ items: [PhotosPickerItem]) async {
        await add(items.map { item in { try? await item.loadTransferable(type: Data.self) } })
    }

    /// Photos dragged onto the card from another app beside this one: read as picked ones are.
    func drop(_ dropped: [DroppedPhoto]) async {
        await add(dropped.map { photo in { photo.data } })
    }

    private func add(_ items: [@Sendable () async -> Data?]) async {
        guard !items.isEmpty, phase == .invites || phase == .ready else { return }
        let account = MomentsComposerModel.account
        phase = .reading
        note = nil
        unopened = 0
        let start = Calendar.current.startOfDay(for: day)
        let end = Calendar.current.date(byAdding: .day, value: 1, to: start) ?? .distantFuture
        var added: [YourDayPhoto] = []
        var apart: [YourDayAside] = []
        var unreadable = 0
        for item in items.prefix(room) {
            guard let data = await item() else {
                unreadable += 1
                continue
            }
            let thumb = await Task.detached(priority: .userInitiated) {
                ReinventedTilePictures.downsample(data: data, maxPixelSize: 320)
            }.value
            guard let thumb else {
                unreadable += 1
                continue
            }
            let tagged = await MediaLocationExtractor.imageLocation(from: data)
            guard let tagged, let at = tagged.capturedAt, at >= start, at < end else {
                let why: YourDayAside.Why = tagged == nil ? .noPlace : .otherDay
                // Picked again: it is on the card already.
                if (aside + apart).contains(where: { $0.bytes == data.count && $0.why == why }) { continue }
                guard let file = await Self.keepAsync(data) else {
                    unreadable += 1
                    continue
                }
                apart.append(YourDayAside(file: file, why: why, bytes: data.count, thumbnail: thumb))
                continue
            }
            let point = CLLocationCoordinate2D(latitude: tagged.latitude, longitude: tagged.longitude)
            // Picked again: it is on the card already.
            let known = photos + added
            if known.contains(where: { $0.bytes == data.count && $0.at == at && $0.coordinate.latitude == point.latitude }) {
                continue
            }
            guard let file = await Self.keepAsync(data) else {
                unreadable += 1
                continue
            }
            added.append(YourDayPhoto(file: file, at: at, coordinate: point, bytes: data.count, thumbnail: thumb))
        }
        // The account signed out while its photos were being read (the card was emptied then): they are no one else's.
        // Put on the card all the same, the next account to sign in that evening was shown them, with Share.
        guard account != nil, MomentsComposerModel.account == account else {
            Self.drop(added.map(\.file) + apart.map(\.file))
            if phase == .reading { phase = .hidden }
            return
        }
        // Oldest first: the path runs in time order.
        photos = (photos + added).sorted { $0.at < $1.at }
        // The newest of what is apart, as many as the card holds.
        let all = aside + apart
        Self.drop(all.dropLast(Self.most).map(\.file))
        aside = Array(all.suffix(Self.most))
        unopened = unreadable
        phase = photos.isEmpty ? .invites : .ready
        await markHomes(added.map(\.id))
    }

    /// As wide as the card draws it, twice over for the screen's dots.
    private static func thumbnail(_ image: UIImage) -> UIImage? {
        let side: CGFloat = 240
        return image.preparingThumbnail(of: CGSize(width: side, height: side * image.size.height / max(image.size.width, 1)))
    }

    /// A tap on a photo that is apart: the Studio opens with it as it does with a photo another app shared in (pinned
    /// where its file says, or where the person is when the file names no place), and it leaves the card. Posting it
    /// there is an ordinary Moment: never part of the day.
    func postAsMoment(_ photo: YourDayAside) {
        guard phase == .invites || phase == .ready || isPosted, aside.contains(where: { $0.id == photo.id }) else { return }
        // A Moment is being made in another window: the photo stays on the card, and the person is told.
        guard ReinventedStudioPresenter.shared.hasRoomOrShowsIt() else { return }
        // The Studio's own copy: this card's files go when it is put away, which may be before the Studio reads it.
        let copy = FileManager.default.temporaryDirectory.appendingPathComponent("shared-\(UUID().uuidString)-your-day")
        guard (try? FileManager.default.copyItem(at: photo.file, to: copy)) != nil else { return }
        aside.removeAll { $0.id == photo.id }
        Self.drop([photo.file])
        ReinventedStudioPresenter.shared.open(MomentsComposeRequest(
            model: MomentsComposerModel(), studio: true, shared: MomentsSharedMedia(file: copy, isVideo: false)
        ))
    }

    private var isPosted: Bool {
        if case .posted = phase { return true }
        return false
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
                // The account never answered "I'm 18 or older": today's sheet asks it from the card (the composer's own
                // screens, which ask it, are skipped here) and the photos wait as chosen. The card said "Try again",
                // which could never work.
                if failure == Self.asksAdult {
                    let asks = MomentsComposerModel()
                    asks.asksAdult = true
                    adult = asks
                    note = failure
                    phase = .ready
                    return
                }
                await PulseReinventedFlags.shared.recheck()
                guard PulseReinventedFlags.shared.isOn else {
                    putAway()
                    return
                }
                refused.append(failure)
                if let index = photos.firstIndex(where: { $0.id == photo.id }) { photos[index].chosen = false }
            } else {
                posted += 1
                Self.drop([photo.file])
                photos.removeAll { $0.id == photo.id }
            }
            phase = .posting(done: posted + refused.count, total: chosen.count)
        }
        if refused.isEmpty {
            defaults.set(date, forKey: Self.decidedKey(account))
            Self.drop(photos.map(\.file))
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

    /// The 18+ sheet has gone. Answered yes, the share that was asked for goes on; an account under 18 keeps the words.
    func adultSheetClosed(answered: Bool) async {
        guard let asked = adult else { return }
        adult = nil
        if answered, !asked.asksAdult, !asked.ageRefused { await share() }
    }

    /// What `post` answers for an account that never answered "I'm 18 or older": the card asks it (`adult`).
    private static let asksAdult = MomentsFailure.adultConfirmRequired.message

    /// One photo through today's composer, without its sheet: pinned where its file says it was taken, `your_day`
    /// added by `TogetherStudio`. Nil when it posted, or the words of why not.
    private static func post(_ photo: YourDayPhoto, audience: MomentAudience, date: String, id: String) async -> String? {
        let model = MomentsComposerModel()
        // "Who sees them" is the card's own choice. The composer stores the audience it posts with as the account's
        // last one, so the day's Friends became the next Moment's "Who sees it": the stored one is put back.
        let audienceKey = MomentsComposerModel.account.map(MomentsComposerModel.audienceKey)
        let remembered = audienceKey.flatMap { model.defaults.string(forKey: $0) }
        defer { if let audienceKey { model.defaults.set(remembered, forKey: audienceKey) } }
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
        // `your_day` rides this photo's own request, never the Studio's shared choices: a Studio opened meanwhile keeps
        // its seal, Retake, pinboard or Eyes-on, and this photo keeps its day.
        let together = TogetherStudio.shared
        // One request id for this picked photo all evening: a try whose answer was lost made its Moment, and the next
        // try, with a new composer, made a second one.
        together.postsYourDay(model, date: date, id: id, requestId: photo.id.lowercased())
        defer { together.yourDayDone(model) }
        if model.canPost, await model.post() { return nil }
        return model.asksAdult ? asksAdult : model.error ?? "Couldn't post that photo. Try again."
    }

    // MARK: - The picked photos' copies

    /// Nothing on the card: the copies of what was picked go.
    private func putAway() {
        Self.drop(photos.map(\.file) + aside.map(\.file))
        photos = []
        aside = []
        unopened = 0
        note = nil
        adult = nil
        phase = .hidden
    }

    /// Where the picked photos wait: a folder of their own, never the composer's draft files (it sweeps those).
    private static var folder: URL {
        FileManager.default.temporaryDirectory.appendingPathComponent("your-day", isDirectory: true)
    }

    private static func keepAsync(_ data: Data) async -> URL? {
        let folder = folder
        return await Task.detached(priority: .utility) {
            try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            let file = folder.appendingPathComponent(UUID().uuidString)
            return (try? data.write(to: file, options: .atomic)) == nil ? nil : file
        }.value
    }

    private static func drop(_ files: [URL]) {
        guard !files.isEmpty else { return }
        Task.detached(priority: .utility) {
            for file in files {
                try? FileManager.default.removeItem(at: file)
            }
        }
    }
}
