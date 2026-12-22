//
//  MomentReplies.swift
//  Pantopus
//
//  Replies people can see on a Moment ("Pulse, reinvented" phase 3, PHASE-3 piece 4; CONTRACT 8a; founder's decision
//  3). On a Friends Moment replies show under it; on a Nearby Moment only if its author chose so; never on a
//  made-up-name Moment; and only while the switch is on for the Moment's author (the server decides each). Under the
//  viewer's header a chip reads "3 replies" (or "Reply for everyone") and opens them: everyone who sees the Moment can
//  read them, its author can remove any, a writer can remove their own, and each can be reported as a Pulse reply is.
//  In Moment options the author shows them or hides them (they stay stored). Today's private reply to chat stays
//  exactly as it is. With the switch off none of this is drawn or sent.
//

import Observation
import SwiftUI

/// The replies open over the viewer (one at a time), and the counts the reader changed in this run.
@Observable
@MainActor
final class MomentRepliesPrompt {
    static let shared = MomentRepliesPrompt()

    var open: MomentDTO?
    /// The viewer they were opened over (`MomentTogetherSheets`).
    var viewer: ObjectIdentifier?
    /// By Moment: the count after the reader added or removed a reply, until the Moment is read again.
    var counts: [String: Int] = [:]
    /// By Moment: the count it answered when the reader's change was kept. A read that answers another count is newer
    /// than that change (others replied since): without this the chip kept the reader's own count for the whole run.
    @ObservationIgnored private var answeredThen: [String: Int] = [:]

    /// What the chip reads for a Moment that answers `answered` replies.
    func count(_ momentId: String, answered: Int) -> Int {
        guard let own = counts[momentId], answeredThen[momentId] == answered else { return answered }
        return own
    }

    /// The reader added or removed a reply or a pin on a Moment that answered `answered`.
    func bump(_ momentId: String, by change: Int, answered: Int) {
        counts[momentId] = max(0, count(momentId, answered: answered) + change)
        answeredThen[momentId] = answered
    }

    /// The account signed out (or another signed in): nothing of the last one's stays here for the next.
    func signedOut() {
        counts = [:]
        answeredThen = [:]
    }
}

extension MomentsViewerModel {
    /// The replies under the Moment showing, while the switch is on and they show.
    var shownReplies: MomentRepliesDTO? {
        guard PulseReinventedFlags.shared.isOn, let replies = moment?.together.replies, replies.shown else { return nil }
        return replies
    }

    /// The viewer holds still while the replies are open, while a pin is being dropped or one is open (8b), and while
    /// a Retake is open over it (8e).
    var repliesOpen: Bool {
        let replies = MomentRepliesPrompt.shared
        return replies.open != nil && replies.viewer == ObjectIdentifier(self) || MomentPinsStore.shared.holds(moment?.id)
            || retakeOpen || convergenceOpen || pinboardOpen || crowdOpen
    }

    /// In the author's Moment options: show the replies to everyone who sees it, or hide them. Nil where it isn't
    /// offered: the switch off, someone else's Moment, a made-up name, an ended Moment.
    var repliesShownChoice: String? {
        guard PulseReinventedFlags.shared.isOn, isMine, let moment, let replies = moment.together.replies,
              !moment.together.underPenName, (moment.expiresAtDate ?? .distantPast) > Date() else { return nil }
        return replies.shown ? "Hide replies from everyone" : "Show replies to everyone who sees it"
    }

    /// The author's choice for this Moment; the Moment is read again with it.
    func flipRepliesShown() {
        guard let moment, let replies = moment.together.replies else { return }
        Task {
            do {
                let answer: MomentEnvelope = try await MomentsAPI.send(
                    TogetherEndpoints.repliesShown(momentId: moment.id, shown: !replies.shown)
                )
                MomentRepliesPrompt.shared.counts[moment.id] = nil
                cache.forget(answer.moment.id)
                // Only while it still shows: an answer that came after the author tapped on sent the next Moment
                // back to its start.
                if brief?.id == moment.id { retry() }
                show(Toast(text: replies.shown
                        ? "Replies are hidden. They stay stored."
                        : "Replies show to everyone who sees it."))
            } catch {
                show(Toast(text: MomentRepliesWords.failure(error)))
                await PulseReinventedFlags.shared.recheck()
            }
        }
    }
}

/// Under the header: "3 replies", or "Reply for everyone" before the first, opening the replies.
struct MomentRepliesChip: View {
    let model: MomentsViewerModel
    @State private var prompt = MomentRepliesPrompt.shared
    @Environment(\.appSceneID) private var sceneID

    var body: some View {
        // Phase 3's chips under the header: the replies and pins where replies show (8a, 8b), a Retake's (8e).
        if let moment = model.moment, model.shownReplies != nil || Self.together(moment, mine: model.isMine) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: Spacing.s2) {
                    if let replies = model.shownReplies {
                        chip(replies, moment: moment)
                        MomentPinControls(moment: moment, canDrop: replies.canReply)
                    }
                    MomentRetakeChip(model: model)
                    MomentConvergenceChip(model: model)
                    MomentPinboardChip(model: model)
                    MomentCrowdChip(model: model)
                    MomentSealMark(model: model)
                }
                .padding(.trailing, Spacing.s4)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.leading, 58)
            .padding(.top, Spacing.s1)
            .sheet(item: AppScenes.shared.oneWindow($prompt.open, "moments.replies", in: sceneID)) { opened in
                MomentRepliesSheet(moment: opened, canReply: opened.together.replies?.canReply ?? false)
                    .presentationDetentsFittingContentOnIPad([.medium, .large], dragIndicator: .visible)
            }
        }
    }

    /// Phase 3 has a chip for this Moment even where replies don't show: a Retake's (8e), the author's own seal (8g).
    private static func together(_ moment: MomentDTO, mine: Bool) -> Bool {
        guard PulseReinventedFlags.shared.isOn else { return false }
        if moment.together.retake != nil || moment.together.convergence != nil || moment.together.pinboard != nil { return true }
        // A crowd's chip (8i) once its scene is read: the first look asks for it.
        return (mine && moment.together.seal?.open == false) || MomentCrowdStore.shared.scene(for: moment) != nil
    }

    private func chip(_ replies: MomentRepliesDTO, moment: MomentDTO) -> some View {
        Button {
            prompt.viewer = ObjectIdentifier(model)
            prompt.open = moment
        } label: {
            HStack(spacing: 6) {
                Icon(.messageCircle, size: 15, strokeWidth: 2.2, color: .white)
                Text(title(replies, momentId: moment.id))
                    .font(.system(size: 13.5, weight: .semibold))
                    .foregroundStyle(.white)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 6)
            .background(Capsule().fill(Color.black.opacity(0.45)))
            .overlay(Capsule().stroke(Color.white.opacity(0.35), lineWidth: 1))
            .contentShape(Capsule())
            .pointerHighlight(cornerRadius: Radii.pill)
        }
        .buttonStyle(.plain)
        .accessibilityHint("Opens the replies everyone who sees this Moment can read")
        .accessibilityIdentifier("moments.viewer.replies")
    }

    private func title(_ replies: MomentRepliesDTO, momentId: String) -> String {
        let count = prompt.count(momentId, answered: replies.count)
        if count > 0 { return count == 1 ? "1 reply" : "\(count) replies" }
        return replies.canReply ? "Reply for everyone" : "Replies"
    }
}

/// The words the replies say when something can't be done.
enum MomentRepliesWords {
    static func failure(_ error: any Error) -> String {
        switch error as? MomentsFailure {
        case .ended: "This Moment has ended."
        case let .other(message) where !message.isEmpty: message
        case let failure?: failure.message
        case nil: "Couldn't do that. Try again."
        }
    }

    /// "now", "5m", "3h", "2d".
    static func ago(_ iso: String) -> String {
        guard let date = MomentTime.parse(iso) else { return "" }
        let minutes = max(0, Int(Date().timeIntervalSince(date) / 60))
        if minutes < 1 { return "now" }
        if minutes < 60 { return "\(minutes)m" }
        if minutes < 1440 { return "\(minutes / 60)h" }
        return "\(minutes / 1440)d"
    }
}

/// Beside the replies chip: drop a pin on the picture (where the reader may reply), and hide or show the pins.
struct MomentPinControls: View {
    let moment: MomentDTO
    let canDrop: Bool
    private let store = MomentPinsStore.shared

    var body: some View {
        let count = store.pins[moment.id]?.count ?? 0
        if canDrop {
            pill(store.dropping == moment.id ? "Cancel" : "Drop a pin", icon: .pin, id: "moments.pins.drop") {
                store.startDropping(on: moment.id)
            }
        }
        if count > 0 {
            pill(store.hidden ? "Show pins (\(count))" : "Hide pins", icon: store.hidden ? .eye : .eyeOff, id: "moments.pins.toggle") {
                store.hidden.toggle()
                store.open = nil
            }
        }
    }

    private func pill(_ title: String, icon: PantopusIcon, id: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 5) {
                Icon(icon, size: 14, strokeWidth: 2.2, color: .white)
                Text(title)
                    .font(.system(size: 13.5, weight: .semibold))
                    .foregroundStyle(.white)
                    .lineLimit(1)
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 6)
            .background(Capsule().fill(Color.black.opacity(0.45)))
            .overlay(Capsule().stroke(Color.white.opacity(0.35), lineWidth: 1))
            .contentShape(Capsule())
            .pointerHighlight(cornerRadius: Radii.pill)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(id)
    }
}
