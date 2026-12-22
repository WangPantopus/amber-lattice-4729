//
//  MomentsComposerModel+Several.swift
//  Pantopus
//
//  Several photos and videos picked together in the library (founder,
//  2026-11-11): each is its own Moment. The first takes the Post sheet; when
//  it has posted, the next takes it, pinned where it was taken and with its
//  own caption, under the same "How long" and "Who sees it". Retake drops the
//  ones still waiting. Also here: what the camera's chip reads and the last
//  choices (kept and read back), moved out of the model's main file for room.
//

import Foundation
import Photos

extension MomentsComposerModel {
    /// As many as can be picked together.
    static let pickLimit = 10

    /// Several picked together: the first takes the sheet now, the rest wait their turn (`moveOn`).
    func use(assets: [PHAsset]) async {
        guard let first = assets.first else { return }
        waiting = Array(assets.dropFirst())
        pickedTogether = assets.count
        await use(asset: first)
        // The first couldn't be opened: nothing waits behind a sheet that never came.
        if draft == nil { (waiting, pickedTogether) = ([], 0) }
    }

    /// "2 of 3" while the ones picked together are being posted; nil for one on its own.
    var pickedPosition: String? {
        pickedTogether > 1 ? "\(pickedTogether - waiting.count) of \(pickedTogether)" : nil
    }

    /// The camera is what's showing: the capture session runs only then.
    var wantsCamera: Bool {
        gate == .open && mode == .camera && draft == nil
    }

    /// The place chip: "Esther Short Park", "Your home" at home (as the Post sheet says; others read the
    /// town), or why there's no pin yet.
    var placeChip: String {
        // A business's Moment pins at its storefront, wherever the person posting it is.
        if isBusinessMode { return placeLine }
        switch locating {
        case .locating: return "Finding where you are…"
        case .unavailable: return choseNoLocation ? "No location" : "Location is off"
        case .located:
            if place?.atHome == true { return "Your home" }
            return place?.placeLabel.isEmpty == false ? place?.placeLabel ?? "" : "Near you"
        }
    }

    /// The one on the sheet has posted: the next of the ones picked together takes the sheet, with its own place and
    /// words and the same "How long" and "Who sees it". False when none is left: the composer closes.
    func moveOn() async -> Bool {
        // The one that posted: the outbox has its files now, so its library copy or recording goes.
        MomentsDraftFiles.drop(draft?.video)
        guard !waiting.isEmpty else { return false }
        // The storefront's count for today moved with the one that posted.
        if isBusinessMode { await refreshBusinessPreview() }
        isPosting = true
        defer { isPosting = false }
        let wasElsewhere = capture != nil
        (caption, venue, placeKey) = ("", nil, nil)
        while !waiting.isEmpty {
            (capture, takenAt) = (nil, nil)
            await use(asset: waiting.removeFirst())
            // One that can't be opened is passed over; the next takes its turn.
            guard error == nil else { continue }
            // It never said where it was taken, and the one before it did: the sheet is back where you are.
            if capture == nil, wasElsewhere, let here = fix?.coordinate {
                await preview(latitude: here.latitude, longitude: here.longitude)
            }
            return true
        }
        pickedTogether = 0
        return false
    }

    static var account: String? {
        guard case let .signedIn(user) = AuthManager.shared.state else { return nil }
        return user.id
    }

    static func hoursKey(_ account: String) -> String {
        "pantopus.moments.lastHours.\(account)"
    }

    static func audienceKey(_ account: String) -> String {
        "pantopus.moments.lastAudience.\(account)"
    }

    static func showHeightKey(_ account: String) -> String {
        "pantopus.moments.lastShowHeight.\(account)"
    }

    static func showWeatherKey(_ account: String) -> String {
        "pantopus.moments.lastShowWeather.\(account)"
    }

    /// Opens on a Moment the assistant wrote ("Open in Moments" in the Pantopus AI thread): its words on a text card, or
    /// the camera with its caption waiting for the picture. Everything else, and Post, is the person's, as ever.
    convenience init(assistantDraft: AIMomentDraft) {
        self.init()
        self.assistantDraft = assistantDraft
        if let words = assistantDraft.text {
            text = words
            mode = .text
        }
        if let background = assistantDraft.background, Self.backgrounds.contains(background) { self.background = background }
        caption = assistantDraft.caption ?? ""
    }

    /// The sheet opens with the last "How long", "Who sees it", "Show elevation" and "Show the weather" (kept on the
    /// phone, per account; the weather starts on). "Show the area instead" always starts off. A Moment the assistant
    /// wrote keeps its own hours and who it is for.
    func restoreChoices() {
        guard let account = Self.account else { return }
        let savedHours = defaults.integer(forKey: Self.hoursKey(account))
        if [1, 6, 24, 48].contains(savedHours) { hours = savedHours }
        if !keepsAudience, let saved = defaults.string(forKey: Self.audienceKey(account)).flatMap(MomentAudience.init(rawValue:)) {
            audience = saved
        }
        if let hours = assistantDraft?.hours, [1, 6, 24, 48].contains(hours) { self.hours = hours }
        if let audience = assistantDraft?.audience { self.audience = audience }
        showHeight = defaults.bool(forKey: Self.showHeightKey(account))
        live.showWeather = defaults.object(forKey: Self.showWeatherKey(account)) as? Bool ?? true
    }

    func saveChoices() {
        // A business's Moment has its own hours and goes to everyone: the person's own choices stay as they were.
        guard !isBusinessMode, let account = Self.account else { return }
        defaults.set(hours, forKey: Self.hoursKey(account))
        defaults.set(audience.rawValue, forKey: Self.audienceKey(account))
        // Only a sheet that offered the switch says what the person wants: one that hid it keeps the last answer.
        if offersHeight { defaults.set(showHeight, forKey: Self.showHeightKey(account)) }
        if offersWeather { defaults.set(live.showWeather, forKey: Self.showWeatherKey(account)) }
    }
}
