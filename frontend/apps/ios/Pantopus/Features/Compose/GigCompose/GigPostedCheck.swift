//
//  GigPostedCheck.swift
//  Pantopus
//
//  A task that was sent and got no answer may be there all the same. The server is asked by the form's own id, right
//  away, and what it said stays with the form: whether sending it again is safe can't be found out later.
//

import Foundation

/// What is known of a form that was sent and got no answer.
public enum GigFormReply: String, Codable, Sendable {
    /// Nothing yet.
    case waiting
    /// The server keeps the ids and has no such task: sent again, it is one task.
    case notThere
    /// It went to a server that doesn't keep the ids. This stays, also once a newer one would say there is no such task.
    case unknowable
}

@MainActor
enum GigPostedCheck {
    enum Found {
        case posted(MagicPostGigDTO, AlreadyPostedDTO)
        case safeToSend
        /// Only the person can find out, in My Tasks.
        case unknown
    }

    static func ask(about form: GigComposeFormState, api: APIClient) async -> (found: Found, reply: GigFormReply?) {
        guard let id = form.requestId else { return (.unknown, form.reply) }
        do {
            let answer: GigPostedResponse = try await api.request(GigsEndpoints.posted(requestId: id))
            if answer.posted {
                guard let gig = answer.gig, let before = answer.alreadyPosted else { return (.unknown, form.reply) }
                return (.posted(gig, before), nil)
            }
            return form.reply == .unknowable ? (.unknown, .unknowable) : (.safeToSend, .notThere)
        } catch {
            if form.reply == .notThere { return (.safeToSend, .notThere) }
            guard case .notFound? = error as? APIError else { return (.unknown, form.reply) }
            return (.unknown, .unknowable)
        }
    }
}
