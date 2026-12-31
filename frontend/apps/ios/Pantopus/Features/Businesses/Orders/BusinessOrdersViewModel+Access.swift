//
//  BusinessOrdersViewModel+Access.swift
//  Pantopus
//
//  Who may see the queue: the server says when a place on the team ended, or no longer has the orders, and what the
//  screen showed goes then, not when the app is opened again.
//

import Foundation

/// `business:orders:ended`, to the screens of somebody who doesn't handle the business's orders any more.
private struct BusinessOrdersEndedSignal: Decodable, Hashable {
    let businessId: String

    private enum CodingKeys: String, CodingKey {
        case businessId = "business_id"
    }
}

extension BusinessOrdersViewModel {
    /// The order a notice or a link named, and where it stands: when its list comes in after it, the screen goes to it again.
    var focusedAt: String? {
        focused.map { id in "\(id)-\(tab)-\(orders(tab).firstIndex { $0.id == id } ?? -1)" }
    }

    /// The queue is read again: the answer, not this word, is what empties the screen.
    func listenForTheEnd() async {
        let signals = SocketClient.shared.events(
            named: "business:orders:ended", as: BusinessOrdersEndedSignal.self, keyDecodingStrategy: .useDefaultKeys
        )
        for await signal in signals where signal.businessId == businessId {
            await load()
        }
    }

    /// Not theirs to see (any more), as the server says: a sheet about one of the orders goes too. Anything else that went
    /// wrong leaves the queue on the screen.
    static func isShut(_ failure: StorefrontFailure) -> Bool {
        [403, 404].contains(failure.refusal?.status)
    }

    static func words(for failure: StorefrontFailure, or fallback: String) -> String {
        if failure.refusal?.status == 403 { return failure.message(or: "You don't have permission to do that here.") }
        if failure.code == .captureFailed {
            return failure.message(or: "The card couldn't be charged. Try again, or decline the order.")
        }
        return failure.message(or: fallback)
    }
}

extension Notification.Name {
    /// Fewer or more orders wait at a business (its id) than when its queue was opened.
    static let storefrontQueueMoved = Notification.Name("storefrontQueueMoved")
}
