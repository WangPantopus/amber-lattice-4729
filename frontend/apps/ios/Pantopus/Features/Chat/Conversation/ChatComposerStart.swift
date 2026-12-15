//
//  ChatComposerStart.swift
//  Pantopus
//
//  Words to start a person's conversation with, put in its composer unsent. A profile's door ("Hire Maria for
//  carpentry and repairs", CONTRACT P3.3) opens today's conversation with the person, and the visitor finishes and
//  sends the message themselves; nothing is sent by opening a door. The words wait here for that person's thread,
//  which takes them once, and only into an empty composer (a draft of the visitor's own stays as it was).
//  "Ask for a quote" on a business's page does the same for the business's room (the thread is known by its room id).
//

import Foundation

@MainActor
enum ChatComposerStart {
    private struct Pending {
        let threads: Set<String>
        let text: String
        let at: Date
    }

    private static var pending: Pending?

    /// Words for the next conversation opened with `userId` (a person's id, or a business thread's room id). A chat
    /// opened by its link shows the room or, for a direct one, the conversation with who is in it: `otherId` is the second.
    static func request(_ text: String, for userId: String, or otherId: String? = nil) {
        let words = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !words.isEmpty, !userId.isEmpty else { return }
        pending = Pending(threads: Set([userId, otherId].compactMap(\.self)), text: words, at: Date())
    }

    /// The words for this person's thread, once; stale ones (a minute old) are dropped.
    static func take(for userId: String) -> String? {
        guard let pending, Date().timeIntervalSince(pending.at) < 60 else {
            pending = nil
            return nil
        }
        guard pending.threads.contains(userId) else { return nil }
        self.pending = nil
        return pending.text
    }
}
