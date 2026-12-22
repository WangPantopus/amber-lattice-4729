//
//  MomentsWatchSession.swift
//  Pantopus
//
//  Watching, held by whoever opened it, above the screen that shows it. On
//  the iPhone Duo a fold moves the window between screens: SwiftUI can take
//  the viewer down and build it again, and on the open Duo the Moment moves
//  between a full-screen cover and a card beside the map. Everything a fold
//  must keep lives here: the Moment and the second it's at, the queue, a
//  half-typed reply, whether the reactions or Seen by are open, and whether
//  the reply box had the keyboard. It stops only when the person closes it.
//

import Foundation
import Observation
import SwiftUI

@Observable
@MainActor
final class MomentsWatchSession: Identifiable {
    let id = UUID()
    let model: MomentsViewerModel
    /// Who watches, and in which window: whose replies wait (`UnsentReplies`).
    let writer = UnsentReplies.writer
    /// The reply being typed: a fold keeps the words, and on a big screen so does playing another Moment (`UnsentReplies`).
    var replyText = "" {
        didSet { UnsentReplies.shared.typed(replyText, toAuthorOf: model.brief?.id, by: writer) }
    }

    var showsReactions = false
    var showsSeenBy = false
    /// The profile opened from the header's face or name, or from a Seen by row: the Moment waits under it.
    var profile: MomentsViewerProfile?
    /// The payment link its chip opened is over the Moment, which waits under it.
    var isPaying = false
    /// What its chip sells, being bought over the Moment (Wave D).
    var buying: MomentPurchase?
    /// On a table, the big pause button (board T1): it stays paused until it's tapped again. Off the table it plays on
    /// (the viewer clears it).
    var paused = false
    /// The Studio or the camera is open over the card or the window this plays in: it waits until that closes.
    var isUnderStudio = false
    /// The reply box has the keyboard (as far as the screen showing it last said).
    @ObservationIgnored var replyFocused = false
    /// When the reply box lost the keyboard without being closed: closing or half folding the Duo takes the
    /// keyboard just before the screen is rebuilt, so a screen that comes within a second gives it back.
    @ObservationIgnored var replyFocusDropped: Date?
    /// The Moment a reply is on its way to.
    @ObservationIgnored private var replyingTo: String?

    init(request: MomentsWatchRequest, onWatched: @escaping @MainActor (Set<String>) -> Void) {
        model = MomentsViewerModel(request: request, onWatched: onWatched)
        replyText = UnsentReplies.shared.words(toAuthorOf: model.brief?.id, by: writer)
    }

    /// Sends the reply. Until the server has answered, sending to the same Moment again (⌘↩ held, a second tap) does
    /// nothing: the server keeps each as a message of its own. Returns whether the box is done with: sent, with its Moment
    /// still on. Another Moment's box keeps what is in it.
    func reply(_ text: String) async -> Bool {
        guard let id = model.moment?.id, replyingTo != id else { return false }
        replyingTo = id
        defer { if replyingTo == id { replyingTo = nil } }
        // On its way, the words no longer wait for this Moment to be opened again; they do if it doesn't go.
        let unsent = UnsentReplies.shared
        let generation = AuthManager.shared.requestSessionGeneration
        unsent.typed("", toAuthorOf: id, by: writer)
        guard await model.reply(text) else {
            // Not when it didn't go because the session ended: signing out leaves no words behind.
            guard AuthManager.shared.requestSessionGeneration == generation else { return false }
            if unsent.words(toAuthorOf: id, by: writer).isEmpty { unsent.typed(text, toAuthorOf: id, by: writer) }
            return false
        }
        if model.brief?.id == id { return true }
        unsent.went(text, toAuthorOf: id, by: writer)
        return false
    }

    /// The Duo opened on a reply typed while it was closed: from here on it waits like one typed open. Not one that is on
    /// its way.
    func keepReply() {
        guard let id = model.brief?.id, replyingTo != id, !replyText.isEmpty else { return }
        UnsentReplies.shared.typed(replyText, toAuthorOf: id, by: writer)
    }

    /// The reply box had the keyboard a moment ago and nobody closed it: a fold took it.
    var wantsReplyFocusBack: Bool {
        guard let dropped = replyFocusDropped else { return false }
        return Date().timeIntervalSince(dropped) < 1
    }

    /// The person closed the reply (sent it, tapped away, chose a reaction): nothing to give back.
    func replyClosed() {
        replyFocused = false
        replyFocusDropped = nil
    }

    /// The Duo was half folded onto a table, or lifted off it. On a table the viewer draws no chips, and what was opened
    /// from one goes with it: it is put away here, or the Moment stood still for a sheet nobody could close. A reply half
    /// typed waits (`UnsentReplies`). Off the table, a Moment its pause button held plays on.
    func stands(onTable: Bool) {
        guard onTable else { return paused = false }
        MomentCrowdPrompt.shared.close(over: model)
        MomentTogetherSheets.viewerGone(model)
        // A pin with no spot yet: its Cancel is a chip too. One with a spot has its card on the picture.
        let pins = MomentPinsStore.shared
        if let id = model.moment?.id, pins.dropping == id, pins.spot == nil { pins.closeCard() }
    }

    /// The real close: the viewer stops (a screen going away never stops it).
    func end() {
        model.stop()
    }
}

/// The viewer's reply box, and what waits for it (`UnsentReplies`).
struct MomentsReplyWaits: ViewModifier {
    let session: MomentsWatchSession

    func body(content: Content) -> some View {
        content
            // A reply half-typed for one person is never left in the next person's box.
            .onChange(of: session.model.brief?.id) { _, id in
                session.replyText = UnsentReplies.shared.words(toAuthorOf: id, by: session.writer)
            }
            .onChange(of: WideLayout.isBigScreen, initial: true) { _, isBig in
                if isBig { session.keepReply() }
            }
    }
}
