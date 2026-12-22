//
//  ReinventedPulseStream.swift
//  Pantopus
//
//  Continuous swipeable viewer stream and interactive tap-cue metadata for the new Pulse's 2-column Moment Mosaic.
//  Kept beside `ReinventedPulseView.swift` and `ReinventedMomentTiles.swift` so both stay well under file-length limits.
//

import Foundation
import SwiftUI

// MARK: - Multi-Moment Ring for Stacked Bursts

extension MomentRingDTO {
    /// Several live Moments from the same author in one Story ring (used when a stacked grid tile opens).
    init?(moments: [MomentDTO], mine: Bool) {
        guard let first = moments.first else { return nil }
        self.init(moment: first, mine: mine || moments.contains { $0.viewerCount != nil })
        self.moments = moments.map {
            MomentBriefDTO(id: $0.id, kind: $0.kind, createdAt: $0.createdAt, expiresAt: $0.expiresAt, seen: $0.seen)
        }
        liveUntil = moments.compactMap(\.live.liveUntil).max()
    }
}

// MARK: - Continuous Grid Viewer Stream

/// Builds a bounded, continuous swipeable `MomentsWatchRequest` from the current Pulse list so 1 tap on any grid tile
/// flows across that author's stacked Moments and right on through the rest of the grid (matching Web's `momentIds`).
/// The Moment tapped always opens first; `alone` (a link) plays only it, as before.
enum ReinventedPulseStream {
    private static let maxRings = 60

    @MainActor
    static func request(startingAt tapped: MomentDTO, in model: ReinventedPulseModel, alone: Bool = false) -> MomentsWatchRequest {
        let one = MomentsWatchRequest(rings: [MomentRingDTO(moment: tapped, mine: model.isMine(tapped))], start: 0, newOnly: false)
        if alone { return one }
        let now = Date()
        let cells = ReinventedPulseLine.stackedCells(of: model.rows, seenIds: model.seenIds)
        var rings: [MomentRingDTO] = []
        var startIndex: Int?

        for cell in cells {
            let playable = cell.allMoments.filter { Self.isPlayable($0, now: now) }
            guard !playable.isEmpty else { continue }
            let containsTapped = playable.contains { $0.id == tapped.id }
            let ordered = containsTapped ? Self.prioritizing(tapped.id, in: playable) : playable
            guard var ring = MomentRingDTO(moments: ordered, mine: model.isMine(ordered[0])) else { continue }
            if containsTapped, startIndex == nil {
                startIndex = rings.count
                // The viewer opens a ring at its first Moment not watched yet: the one tapped, first here, opens even when
                // it was watched and the stack holds one that wasn't.
                ring.moments[0].seen = false
            }
            rings.append(ring)
        }

        guard let start = startIndex, !rings.isEmpty else { return one }

        // Keep memory & viewer read-ahead bounded on deep scroll sessions while preserving backwards & forwards swipe.
        if rings.count > maxRings {
            let back = min(start, 10)
            let lower = start - back
            let upper = min(lower + maxRings, rings.count)
            let slice = Array(rings[lower..<upper])
            return MomentsWatchRequest(rings: slice, start: start - lower, newOnly: false)
        }
        return MomentsWatchRequest(rings: rings, start: start, newOnly: false)
    }

    @MainActor
    static func stripRequest(startingAt ring: MomentRingDTO, in strip: ReinventedStripResponse?) -> MomentsWatchRequest {
        guard let people = strip?.people, people.count > 1,
              let index = people.firstIndex(where: { $0.id == ring.id }) else {
            return MomentsWatchRequest(rings: [ring], start: 0, newOnly: false)
        }
        return MomentsWatchRequest(rings: people, start: index, newOnly: false)
    }

    private static func isPlayable(_ moment: MomentDTO, now: Date) -> Bool {
        if moment.together.retake != nil || moment.together.convergence != nil || moment.together.pinboard != nil {
            return false
        }
        if let end = moment.expiresAtDate, end <= now { return false }
        return true
    }

    /// Keeps the tapped Moment first inside its ring so the viewer always opens directly on what the user tapped.
    private static func prioritizing(_ id: String, in moments: [MomentDTO]) -> [MomentDTO] {
        guard let idx = moments.firstIndex(where: { $0.id == id }), idx > 0 else { return moments }
        var reordered = [moments[idx]]
        reordered.append(contentsOf: moments.prefix(idx))
        reordered.append(contentsOf: moments.dropFirst(idx + 1))
        return reordered
    }
}

// MARK: - Interactive Tap Cues ("Movie Poster" Affordances)

/// A compact, high-signal cue surfaced on a Moment tile when tapping in unlocks audio, play, Field Cards, steps, or replies.
struct ReinventedTileCue: Equatable {
    let icon: PantopusIcon
    let label: String

    /// The single clearest interactive reason to tap into this Moment (nil for a pure photo — keeps the image clean).
    static func primary(for moment: MomentDTO) -> Self? {
        if let sound = moment.layers.sound {
            return Self(icon: sound.kind == .voice ? .mic : .volume2, label: sound.kind == .voice ? "Voice" : "Sound")
        }
        if let play = moment.layers.play.first(where: { Self.isInteractive($0.kind) }) {
            return Self.cue(for: play.kind)
        }
        if !moment.layers.dots.isEmpty {
            let hasThing = moment.layers.dots.contains { $0.kind == .thing }
            let count = moment.layers.dots.count
            return Self(icon: .sparkles, label: hasThing ? "Field card" : "\(count) \(count == 1 ? "note" : "notes")")
        }
        if let deck = moment.layers.deck, deck.count > 1 {
            return Self(icon: .layers, label: "\(deck.count) steps")
        }
        if moment.guess != nil {
            return Self(icon: .compass, label: "Guess spot")
        }
        return nil
    }

    static func replyCount(for moment: MomentDTO) -> Int {
        guard let replies = moment.together.replies, replies.shown else { return 0 }
        return max(replies.count, 0)
    }

    private static func isInteractive(_ kind: MomentPlayItem.Kind) -> Bool {
        switch kind {
        case .poll, .slider, .board, .question, .guess, .beforeAfter: true
        case .countdown, .quote, .fog, .swatch, .movingWords, .unknown: false
        }
    }

    private static func cue(for kind: MomentPlayItem.Kind) -> Self {
        switch kind {
        case .poll: Self(icon: .barChart3, label: "Poll")
        case .guess: Self(icon: .helpCircle, label: "Guess")
        case .slider: Self(icon: .slidersHorizontal, label: "Rate")
        case .question: Self(icon: .messageSquareText, label: "Question")
        case .beforeAfter: Self(icon: .layers, label: "Before / After")
        case .board: Self(icon: .sparkles, label: "Join in")
        default: Self(icon: .sparkles, label: "Play")
        }
    }
}
