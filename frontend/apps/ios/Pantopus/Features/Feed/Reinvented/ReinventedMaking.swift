//
//  ReinventedMaking.swift
//  Pantopus
//
//  What is counted in the new Pulse (founder, 2026-12-21): how its list is opened, and how often a post or Moment started
//  from its + is posted, refused or left, and where. Only these few fixed words are sent, never what was written, who or
//  where, through the app's own `PilotEvents`: once, never tried again, never in the way of anything.
//

import SwiftUI

/// One post or Moment being made from the new Pulse's +, from its start to its one end. It goes along with the composer or
/// the Studio; one opened from anywhere else ("Create or ask", a link) has none, and nothing is counted.
@MainActor
final class ReinventedMaking {
    enum Kind: String {
        case post, moment
    }

    enum Start: String {
        case chooser, hold, several
        case other = "switch"
    }

    enum Step: String {
        case place = "where"
        case purpose = "what_for"
        case form, studio
    }

    enum Refusal: String {
        case place, title, words, details, server
    }

    private let kind: Kind
    /// Posted, left, or gone on as the other kind: said once.
    private var ended = false

    init(_ kind: Kind, by start: Start) {
        self.kind = kind
        PilotEvents.shared.record(.pulsePostStarted, meta: ["kind": kind.rawValue, "trigger": start.rawValue])
    }

    /// Post was pressed and refused. `kind`: the Studio's "+ Ask / Kind" makes a post of a Moment.
    func refused(_ why: Refusal, in step: Step, as kind: Kind? = nil) {
        guard !ended else { return }
        let meta = ["kind": (kind ?? self.kind).rawValue, "action": step.rawValue, "decision": why.rawValue]
        PilotEvents.shared.record(.pulsePostRefused, meta: meta)
    }

    func sent(from step: Step, as kind: Kind? = nil) {
        end(.pulsePostSent, step, kind)
    }

    /// The composer or the Studio is gone, whichever way. After a post or a switch this says nothing.
    func closed(at step: Step, as kind: Kind? = nil) {
        end(.pulsePostLeft, step, kind)
    }

    /// Moment became Post, or the other way: not left, and the other one starts.
    func switched(to other: Kind, by start: Start = .other) -> ReinventedMaking {
        ended = true
        return ReinventedMaking(other, by: start)
    }

    private func end(_ event: PilotEvents.Event, _ step: Step, _ kind: Kind?) {
        guard !ended else { return }
        ended = true
        PilotEvents.shared.record(event, meta: ["kind": (kind ?? self.kind).rawValue, "action": step.rawValue])
    }
}

/// How the list became open: once a visit for each way.
@MainActor
enum ReinventedListOpened {
    enum Way: String {
        case swipe, header, remembered
    }

    private static var visit = 0
    private static var counted: Set<Way> = []

    static func note(_ way: Way) {
        if visit != PilotEvents.shared.visit {
            visit = PilotEvents.shared.visit
            counted = []
        }
        guard counted.insert(way).inserted else { return }
        PilotEvents.shared.record(.pulseListOpened, meta: ["trigger": way.rawValue])
    }
}

/// Pulse came up with its list open, as the person last left it. Asked once in the screen's life: coming back to it from
/// a post or another tab opens nothing.
struct ReinventedOpenedRemembered: ViewModifier {
    let open: Bool
    @State private var asked = false

    func body(content: Content) -> some View {
        content.onAppear {
            guard !asked else { return }
            asked = true
            if open { ReinventedListOpened.note(.remembered) }
        }
    }
}

extension PulseComposeField {
    /// What a post refused for this field lacked.
    var refusal: ReinventedMaking.Refusal {
        switch self {
        case .title: .title
        case .body: .words
        default: .details
        }
    }
}

extension MomentsComposerModel {
    /// As what the Studio posts now.
    private var makingKind: ReinventedMaking.Kind {
        studioPostKind == nil ? .moment : .post
    }

    /// Post was pressed and didn't go: said when a reason is on the screen (a Post that Retake cancelled has none).
    func countStudioRefusal() {
        guard error != nil else { return }
        let needsPlace = pin == nil && !(studioPostKind == nil ? noLocationOn : !studioPostPlaced)
        making?.refused(needsPlace ? .place : .server, in: .studio, as: makingKind)
    }

    /// A post of a kind lacks something (`studioKindBlocker`).
    func countStudioBlocker() {
        let why: ReinventedMaking.Refusal = if studioCountdownEnded {
            .details
        } else if studioPostPlaced, pin == nil {
            .place
        } else if studioPostWords.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            .words
        } else {
            .details
        }
        making?.refused(why, in: .studio, as: makingKind)
    }

    func countStudioSent(as kind: ReinventedMaking.Kind) {
        making?.sent(from: .studio, as: kind)
    }

    func countStudioClosed() {
        making?.closed(at: .studio, as: makingKind)
    }
}
