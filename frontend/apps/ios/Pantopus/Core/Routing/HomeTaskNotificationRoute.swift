import Foundation

/// Only exact task metadata selects a task; legacy links retain their old path.
enum HomeTaskNotificationRoute {
    static func isTask(_ type: String?) -> Bool {
        ["task_assigned", "task_completed", "task_due"].contains(type?.lowercased() ?? "")
    }

    static func path(type: String?, homeId: String?, taskId: String?) -> String? {
        guard isTask(type), let homeId, let taskId,
              UUID(uuidString: homeId) != nil, UUID(uuidString: taskId) != nil else { return nil }
        return "/app/homes/\(homeId.lowercased())/tasks/\(taskId.lowercased())"
    }

    nonisolated static func pushPath(_ userInfo: [AnyHashable: Any]) -> String? {
        let metadata = userInfo["metadata"] as? [String: Any]
        return path(
            type: userInfo["type"] as? String,
            homeId: userInfo["homeId"] as? String ?? userInfo["home_id"] as? String ?? metadata?["home_id"] as? String,
            taskId: userInfo["taskId"] as? String ?? userInfo["task_id"] as? String ?? metadata?["task_id"] as? String
        )
    }
}

/// While the server has the Marketplace closed, a notice about a card that is held for an item goes out as a payment's,
/// to the wallet. It opens what it is about: the page where its two people confirm it, cancel it or say what is wrong.
enum HeldItemNotificationRoute {
    nonisolated static func path(type: String?, link: String?, listingId: String?, offerId: String?) -> String? {
        guard type == "payment", link == "/app/wallet", let listingId, let offerId,
              UUID(uuidString: listingId) != nil, UUID(uuidString: offerId) != nil else { return nil }
        return "/listings/\(listingId.lowercased())/handover/\(offerId.lowercased())"
    }

    nonisolated static func pushPath(_ userInfo: [AnyHashable: Any]) -> String? {
        path(
            type: userInfo["type"] as? String,
            link: userInfo["link"] as? String,
            listingId: userInfo["listingId"] as? String,
            offerId: userInfo["offerId"] as? String
        )
    }
}

/// Notification metadata is heterogeneous. Unrelated or malformed fields must
/// not make the entire notification list fail to decode.
public struct HomeTaskNotificationMetadata: Decodable, Sendable, Hashable {
    public let homeId: String?
    public let taskId: String?
    /// A brief's or nudge's assistant conversation (AI assistant phase 2 §3.2).
    public let conversationId: String?
    /// Plans for the holidays: the screen a Plans notice opens over its plan (`whos_coming`).
    public let opens: String?
    /// A quote's notice (business Wave C follow-up §1.5): its job.
    public let quoteId: String?
    /// `"cancel_job"` while the customer's notice offers Cancel job, in `cancelJobText`'s words, asked first with
    /// `cancelText` ("You get $96.00 back.").
    public let action: String?
    public let cancelJobText: String?
    public let cancelText: String?
    /// A refund Pantopus couldn't make: the email to support that "Contact Pantopus support" opens.
    public let supportUrl: String?
    /// A notice about an item and one offer on it.
    public let listingId: String?
    public let offerId: String?
    private enum CodingKeys: String, CodingKey {
        case homeId = "home_id", taskId = "task_id", conversationId = "conversation_id", opens
        case quoteId = "quote_id", action, cancelJobText = "cancel_job_text", cancelText = "cancel_text"
        case supportUrl = "support_url", listingId, offerId
    }

    public init(from decoder: any Decoder) throws {
        let fields = try? decoder.container(keyedBy: CodingKeys.self)
        homeId = try? fields?.decode(String.self, forKey: .homeId)
        taskId = try? fields?.decode(String.self, forKey: .taskId)
        conversationId = try? fields?.decode(String.self, forKey: .conversationId)
        opens = try? fields?.decode(String.self, forKey: .opens)
        quoteId = try? fields?.decode(String.self, forKey: .quoteId)
        action = try? fields?.decode(String.self, forKey: .action)
        cancelJobText = try? fields?.decode(String.self, forKey: .cancelJobText)
        cancelText = try? fields?.decode(String.self, forKey: .cancelText)
        supportUrl = try? fields?.decode(String.self, forKey: .supportUrl)
        listingId = try? fields?.decode(String.self, forKey: .listingId)
        offerId = try? fields?.decode(String.self, forKey: .offerId)
    }
}
