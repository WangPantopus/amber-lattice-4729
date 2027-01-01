import Foundation

/// The rooms already known to be a sender's direct conversation with someone. A person's thread joins several rooms, and
/// a reply may only go to the direct one, so each reply asked the server which room it was in, twice, before it left.
/// A direct room keeps its two people for good, so once is enough; the server still checks every reply it stores.
@MainActor
final class ChatDirectRooms {
    static let shared = ChatDirectRooms()

    private var known: Set<String> = []

    func remember(room: String, sender: String, peer: String) {
        known.insert(Self.key(room, sender, peer))
    }

    func isKnown(room: String, sender: String, peer: String) -> Bool {
        known.contains(Self.key(room, sender, peer))
    }

    /// Signed out or switched account.
    func clear() {
        known.removeAll()
    }

    private static func key(_ room: String, _ sender: String, _ peer: String) -> String {
        "\(room.lowercased())|\(sender.lowercased())|\(peer.lowercased())"
    }
}
