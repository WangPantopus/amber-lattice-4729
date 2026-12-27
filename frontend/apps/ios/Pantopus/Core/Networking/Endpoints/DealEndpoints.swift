//
//  DealEndpoints.swift
//  Pantopus
//
//  The deal agent's requests (`docs/product/deal-agent/02-pilot-contract.md`): what a job includes and Compare bids behind
//  `gig_scope`, a person's instructions behind `deal_agent`. With either off the server answers 404.
//

import Foundation

public enum GigScopeEndpoints {
    private struct RequirementsBody: Encodable {
        let category: String
        let text: String?
    }

    /// `POST /api/gigs/requirements` — what a job of this kind can include; `text` marks what the task's words name. They are
    /// sent in the body: they don't belong in an address. Route `backend/routes/gigs.js:3193`.
    public static func requirements(category: String, text: String? = nil) -> Endpoint {
        let words = text.map { String($0.prefix(5000)) }
        return Endpoint(method: .post, path: "/api/gigs/requirements", body: RequirementsBody(category: category, text: words))
    }

    /// `POST /api/gigs/:gigId/bid-preview` — what the helper would take home; nothing is stored.
    /// Route `backend/routes/gigs.js:4230`.
    public static func bidPreview(gigId: String, body: GigBidPreviewBody) -> Endpoint {
        Endpoint(method: .post, path: "/api/gigs/\(gigId)/bid-preview", body: body)
    }

    /// `GET /api/gigs/:gigId/compare` — the bids side by side, for the poster. Route `backend/routes/gigs.js:4217`.
    public static func compare(gigId: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/gigs/\(gigId)/compare")
    }

    /// `POST /api/gigs/:gigId/bids/:bidId/reserve/cancel`: the helper Pantopus reserved is free again.
    public static func releaseReservation(gigId: String, bidId: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/gigs/\(gigId)/bids/\(bidId)/reserve/cancel")
    }

    /// `GET /api/gigs/:gigId/bids/:bidId/reservation`: what became of it, for its poster alone.
    public static func reservationReceipt(gigId: String, bidId: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/gigs/\(gigId)/bids/\(bidId)/reservation")
    }

    /// `GET /api/gigs/:gigId/bids/:bidId/counter-draft` — a change to ask for; nothing is sent.
    /// Route `backend/routes/gigs.js:4223`.
    public static func counterDraft(gigId: String, bidId: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/gigs/\(gigId)/bids/\(bidId)/counter-draft")
    }
}

/// Offers for discussion (`docs/product/deal-agent/05-negotiation-contract.md`, section 4), behind `deal_negotiation`. Beginning one
/// answers 404 while it is off; reading one, passing and taking over always work. Routes `backend/routes/gigTalks.js`.
/// What a discussion is about: a task, or a listing's item. Both have the same steps at the same addresses.
public enum TalkSubject: Hashable, Sendable {
    case gig(String)
    case listing(String)

    var base: String {
        switch self {
        case let .gig(id): "/api/gigs/\(id)"
        case let .listing(id): "/api/listings/\(id)"
        }
    }

    /// Where what was settled is sent.
    var answers: String {
        if case .gig = self { "bids" } else { "offers" }
    }
}

public enum GigTalkEndpoints {
    /// `GET /api/gigs/:gigId/talks`, `/api/listings/:id/talks` — a helper's or a buyer's own discussion, and whether one can begin.
    public static func list(on subject: TalkSubject) -> Endpoint {
        Endpoint(method: .get, path: "\(subject.base)/talks")
    }

    /// `POST /api/gigs/:gigId/talks/preview` — what an offer says and comes to. Nothing is stored and nobody is told.
    public static func preview(on subject: TalkSubject, body: GigTalkStepBody) -> Endpoint {
        Endpoint(method: .post, path: "\(subject.base)/talks/preview", body: body)
    }

    /// `POST /api/gigs/:gigId/talks` — begins one: a helper's first offer, or a poster's answer to a bid that waits.
    public static func begin(on subject: TalkSubject, body: GigTalkStepBody) -> Endpoint {
        Endpoint(method: .post, path: "\(subject.base)/talks", body: body)
    }

    /// `GET /api/gigs/:gigId/talks/:talkId` — the page, for its two people; 404 for anyone else.
    public static func page(on subject: TalkSubject, talkId: String) -> Endpoint {
        Endpoint(method: .get, path: "\(subject.base)/talks/\(talkId)")
    }

    public enum Step: String, Sendable {
        case offer, ask, answer, agree, pass
    }

    /// `POST /api/gigs/:gigId/talks/:talkId/{offer|ask|answer|agree|pass}` — each answers with the whole page.
    public static func say(_ step: Step, on subject: TalkSubject, talkId: String, body: GigTalkStepBody) -> Endpoint {
        Endpoint(method: .post, path: "\(subject.base)/talks/\(talkId)/\(step.rawValue)", body: body)
    }

    /// `POST /api/gigs/:gigId/talks/:talkId/take-over` — this person writes from now on, Pantopus doesn't.
    public static func takeOver(on subject: TalkSubject, talkId: String) -> Endpoint {
        Endpoint(method: .post, path: "\(subject.base)/talks/\(talkId)/take-over")
    }

    /// The settled terms as a bid or an offer, exactly as the page gave it: today's own route. Nil for an address that isn't one
    /// of this task's bids, or this listing's offers.
    public static func send(on subject: TalkSubject, _ send: GigTalkPage.Send) -> Endpoint? {
        let place = "\(subject.base)/\(subject.answers)"
        guard send.path == place || send.path.hasPrefix("\(place)/"),
              let method: Endpoint.Method = ["POST": .post, "PUT": .put][send.method] else { return nil }
        return Endpoint(method: method, path: send.path, body: send.body)
    }
}

public enum DealEndpoints {
    /// `POST /api/ai/deals/preview` — the terms as the server understands them; no permission is written.
    /// Route `backend/routes/ai.js:882`.
    public static func preview(_ body: DealPreviewBody<some Encodable & Sendable>) -> Endpoint {
        Endpoint(method: .post, path: "/api/ai/deals/preview", body: body)
    }

    /// `POST /api/ai/rules` with a deal's card — turns on, or changes, exactly what was read. Sent twice it answers the same
    /// deal. Route `backend/routes/ai.js:835`.
    public static func confirm(cardId: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/ai/rules", body: DealConfirmBody(cardId: cardId))
    }

    /// `GET /api/ai/deals/cards/:id` — the terms behind a card that wasn't tapped yet; 410 once it was used or is over.
    /// Route `backend/routes/ai.js`.
    public static func card(id: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/ai/deals/cards/\(id)")
    }

    /// `GET /api/ai/deals/:id` — a deal's own page, with the jobs that fit. Route `backend/routes/ai.js:886`.
    /// `private=1` only from an app that draws private matches: else the server says that there is more.
    public static func page(id: String, withPrivate: Bool = false) -> Endpoint {
        Endpoint(method: .get, path: "/api/ai/deals/\(id)", query: withPrivate ? ["private": "1"] : [:])
    }

    /// `GET /api/ai/deals/recap` — what was completed in a week or a month, for the person who asks. Route `backend/routes/ai.js:932`.
    public static func recap(period: String, day: String?) -> Endpoint {
        Endpoint(method: .get, path: "/api/ai/deals/recap", query: ["period": period, "of": day].compactMapValues { $0 })
    }

    /// `PUT /api/ai/deals/:id/home` — a buyer's search shared with their home, or taken back, at once.
    /// Route `backend/routes/ai.js`.
    public static func shareAtHome(id: String, shared: Bool) -> Endpoint {
        Endpoint(method: .put, path: "/api/ai/deals/\(id)/home", body: HomeShareBody(shared: shared))
    }

    /// `GET /api/ai/home-searches/:id` — a search of the home, for somebody who joined it. Route `backend/routes/ai.js`.
    public static func homeSearch(id: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/ai/home-searches/\(id)")
    }

    /// `POST /api/ai/home-searches/:id/join` — answers its page. Its owner sees who joined. Route `backend/routes/ai.js`.
    public static func joinHomeSearch(id: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/ai/home-searches/\(id)/join")
    }

    /// `DELETE /api/ai/home-searches/:id` — it isn't followed any more. Route `backend/routes/ai.js`.
    public static func leaveHomeSearch(id: String) -> Endpoint {
        Endpoint(method: .delete, path: "/api/ai/home-searches/\(id)")
    }

    /// `POST /api/ai/deals/:id/end` — over for good; it stands in Off for a month. Route `backend/routes/ai.js:890`.
    public static func end(id: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/ai/deals/\(id)/end")
    }

    /// `GET /api/ai/taken-care-of/pause-preview` — what Pause all would stop. Route `backend/routes/ai.js`.
    public static func pausePreview() -> Endpoint {
        Endpoint(
            method: .get,
            path: "/api/ai/taken-care-of/pause-preview",
            query: ["device_time_zone": TimeZone.current.identifier]
        )
    }
}
