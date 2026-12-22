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

@Observable
@MainActor
final class MomentsWatchSession: Identifiable {
    let id = UUID()
    let model: MomentsViewerModel
    /// The reply being typed: a fold keeps the words, and on a big screen so does playing another Moment (`UnsentReplies`).
    var replyText = "" {
        didSet { UnsentReplies.shared.typed(replyText, toAuthorOf: model.brief?.id) }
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
    /// The reply box has the keyboard (as far as the screen showing it last said).
    @ObservationIgnored var replyFocused = false
    /// When the reply box lost the keyboard without being closed: closing or half folding the Duo takes the
    /// keyboard just before the screen is rebuilt, so a screen that comes within a second gives it back.
    @ObservationIgnored var replyFocusDropped: Date?
    /// The Moment a reply is on its way to.
    @ObservationIgnored private var replyingTo: String?

    init(request: MomentsWatchRequest, onWatched: @escaping @MainActor (Set<String>) -> Void) {
        model = MomentsViewerModel(request: request, onWatched: onWatched)
        replyText = UnsentReplies.shared.words(toAuthorOf: model.brief?.id)
    }

    /// Sends the reply. Until the server has answered, sending to the same Moment again (⌘↩ held, a second tap) does
    /// nothing: the server keeps each as a message of its own. Returns whether the box is done with: sent, with its Moment
    /// still on. Another Moment's box keeps what is in it.
    func reply(_ text: String) async -> Bool {
        guard let id = model.moment?.id, replyingTo != id else { return false }
        replyingTo = id
        defer { if replyingTo == id { replyingTo = nil } }
        // On its way, the words no longer wait for this Moment to be opened again; they do if it doesn't go. Never once
        // the session has ended: they are private, and the next account may open the same Moment.
        let unsent = UnsentReplies.shared
        let generation = AuthManager.shared.requestSessionGeneration
        unsent.typed("", toAuthorOf: id)
        guard await model.reply(text) else {
            guard AuthManager.shared.requestSessionGeneration == generation else { return false }
            if unsent.words(toAuthorOf: id).isEmpty { unsent.typed(text, toAuthorOf: id) }
            return false
        }
        if model.brief?.id == id { return true }
        // It went, and another Moment is up. What was written to this one meanwhile waits without the words that went.
        let kept = unsent.words(toAuthorOf: id)
        unsent.typed(kept.hasPrefix(text) ? String(kept.dropFirst(text.count)) : "", toAuthorOf: id)
        return false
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

    /// The real close: the viewer stops (a screen going away never stops it).
    func end() {
        model.stop()
    }
}
