//
//  AIEndpoints.swift
//  Pantopus
//
//  Endpoint builders for `backend/routes/ai.js`. Mounted at `/api/ai`.
//  The chat stream itself (`POST /api/ai/chat`, SSE) is consumed by
//  `AIChatStreamClient` directly — only the JSON routes live here.
//

import Foundation

/// Endpoints under `/api/ai/*` consumed by the Ask-Pantopus thread.
public enum AIEndpoints {
    /// `GET /api/ai/notice` — whether the person agreed to the notice before the first use, on any phone (`AINotice`).
    static var notice: Endpoint {
        Endpoint(method: .get, path: "/api/ai/notice", cachePolicy: .reloadIgnoringLocalCacheData, timeout: 8, retries: false)
    }

    /// `POST /api/ai/notice/first` — this app asks before the first use: until "Continue" the server starts nothing with
    /// the AI by itself for this person.
    static var noticeComesFirst: Endpoint {
        Endpoint(method: .post, path: "/api/ai/notice/first", timeout: 8)
    }

    /// `POST /api/ai/notice` — "Continue" on it, pressed `waitedMs` ago. "Not now" is never sent.
    static func agreeToNotice(waitedMs: Int) -> Endpoint {
        Endpoint(method: .post, path: "/api/ai/notice", body: AINoticeAnswer(waitedMs: waitedMs), timeout: 8)
    }

    /// `DELETE /api/ai/notice` — Pantopus AI turned off in Settings: the next use asks again.
    static var takeBackNotice: Endpoint {
        Endpoint(method: .delete, path: "/api/ai/notice", timeout: 8, retries: false)
    }

    /// `GET /api/ai/conversations` — the caller's AI conversation list,
    /// newest-updated first (server caps at 50). Summaries only; a
    /// conversation's turns come from `conversationMessages(id:)`.
    /// Route `backend/routes/ai.js:359`.
    /// With `businessId`, only the ones the person had inside that business; those are never in their own list.
    public static func conversations(oldestFirst: Bool = false, businessId: String? = nil) -> Endpoint {
        var query: [String: String] = oldestFirst ? ["order": "oldest"] : [:]
        if let businessId { query["business_id"] = businessId }
        return Endpoint(method: .get, path: "/api/ai/conversations", query: query)
    }

    /// `GET /api/ai/health` — `business_ask`: this server keeps what is asked inside a business apart. An older one would
    /// answer it as a personal question, so the app asks there only once the server says so.
    static var health: Endpoint {
        Endpoint(method: .get, path: "/api/ai/health", timeout: 8)
    }

    /// `GET /api/ai/conversations/:id/messages?cards=` — one conversation's
    /// earlier turns, so a restored thread shows what the assistant
    /// remembers. `cards` is the list the chat stream sends
    /// (`AIChatStreamRequest.supportedCards`): the server leaves out the
    /// cards an app doesn't list, so builds without action cards never get
    /// one back from history (contract section 4.1).
    /// Route `backend/routes/ai.js:445`.
    public static func conversationMessages(id: String, cards: [String], businessId: String? = nil) -> Endpoint {
        var query = ["cards": cards.joined(separator: ",")]
        if let businessId { query["business_id"] = businessId }
        return Endpoint(method: .get, path: "/api/ai/conversations/\(id)/messages", query: query)
    }

    /// `DELETE /api/ai/conversations?business_id=` — all the person had inside one business, closed ones too (those are
    /// never listed). They needn't be on its team any more, and their own conversations stay.
    static func deleteConversations(businessId: String) -> Endpoint {
        Endpoint(method: .delete, path: "/api/ai/conversations", query: ["business_id": businessId])
    }

    /// `DELETE /api/ai/conversations/:id` — delete one AI conversation.
    /// Route `backend/routes/ai.js:363`.
    public static func deleteConversation(id: String) -> Endpoint {
        Endpoint(method: .delete, path: "/api/ai/conversations/\(id)")
    }

    /// `POST /api/ai/cards/:cardId/state` — what ran on one of the person's
    /// action cards, or "Not now", so the card shows the same on their other
    /// phones and after a reinstall
    /// (`docs/product/ai-assistant-phase3-contract-2026-10-22.md` §4.2). A card
    /// from before phase 3 answers `404 CARD_UNKNOWN`.
    /// Route `backend/routes/ai.js:577`.
    public static func cardState(cardId: String, report: AICardStateReport) -> Endpoint {
        Endpoint(method: .post, path: "/api/ai/cards/\(cardId)/state", body: report)
    }

    // MARK: - What Pantopus remembers (phase 3 contract §5.4)

    /// `GET /api/ai/memory` — the person's own items, newest first, with when
    /// the yearly review is due. An item is added only from a `memory_save`
    /// card they tapped (the card's own `POST /api/ai/memory`).
    /// Route `backend/routes/ai.js:598`.
    public static func memory() -> Endpoint {
        Endpoint(method: .get, path: "/api/ai/memory")
    }

    /// `PATCH /api/ai/memory/:id` — new words for a `fact` item, checked as a
    /// new one (`400 MEMORY_FACT_INVALID` with the reason). Counts as reviewing it.
    /// Route `backend/routes/ai.js:611`.
    public static func editMemory(id: String, fact: String) -> Endpoint {
        Endpoint(method: .patch, path: "/api/ai/memory/\(id)", body: AIMemoryEditRequest(fact: fact))
    }

    /// `DELETE /api/ai/memory/:id` — forget one item (`204`).
    /// Route `backend/routes/ai.js:615`.
    public static func forgetMemory(id: String) -> Endpoint {
        Endpoint(method: .delete, path: "/api/ai/memory/\(id)")
    }

    /// `DELETE /api/ai/memory` — Forget everything: `{ deleted: n }`.
    /// Route `backend/routes/ai.js:620`.
    public static func forgetAllMemory() -> Endpoint {
        Endpoint(method: .delete, path: "/api/ai/memory")
    }

    /// `POST /api/ai/memory/reviewed` — "Looks right" on the yearly review:
    /// every item counts as confirmed today.
    /// Route `backend/routes/ai.js:607`.
    public static func memoryReviewed() -> Endpoint {
        Endpoint(method: .post, path: "/api/ai/memory/reviewed")
    }

    /// `GET /api/ai/needs-you` — what waits on the person, most urgent first
    /// (at most 20), read as them from the screens' own services; Today's
    /// Needs you card (phase 3 contract §6.2, §6.4).
    /// Route `backend/routes/ai.js:628`.
    public static func needsYou() -> Endpoint {
        Endpoint(method: .get, path: "/api/ai/needs-you")
    }

    // MARK: - The simpler Today and "Taken care of" (`taken_care_of`; autopilot-v2/10-first-part-contract.md)

    /// The phone's own zone, which the server writes times in for someone whose home or place it doesn't know.
    private static var deviceZone: [String: String] {
        ["device_time_zone": TimeZone.current.identifier]
    }

    /// `GET /api/ai/needs-you?view=today` — one thing first, the rest in the server's order. `homeId`: the home Today
    /// shows, whose later tasks "Coming up at home" has. `opens`: what this app can open; the rest never leads. `kept`: the
    /// thing the app goes on showing first: `more_line_kept` is about all the others.
    /// Route `backend/routes/ai.js`.
    public static func needsYouToday(homeId: String?, opens: [String], kept: String? = nil) -> Endpoint {
        var query = ["view": "today", "opens": opens.joined(separator: ",")].merging(deviceZone) { mine, _ in mine }
        if let homeId { query["home_id"] = homeId }
        if let kept { query["kept"] = kept }
        return Endpoint(method: .get, path: "/api/ai/needs-you", query: query)
    }

    /// `GET /api/ai/taken-care-of` — the whole page and the page about each thing. Route `backend/routes/ai.js`.
    public static func takenCareOf() -> Endpoint {
        Endpoint(method: .get, path: "/api/ai/taken-care-of", query: deviceZone)
    }

    /// `GET /api/ai/taken-care-of/earlier?before=` — what was done before today. Route `backend/routes/ai.js`.
    public static func takenCareOfEarlier(before: String?) -> Endpoint {
        var query = deviceZone
        if let before { query["before"] = before }
        return Endpoint(method: .get, path: "/api/ai/taken-care-of/earlier", query: query)
    }

    /// `POST /api/ai/taken-care-of/pause` or `/resume` — both answer the whole page, already changed.
    /// Route `backend/routes/ai.js`.
    public static func takenCareOf(paused: Bool) -> Endpoint {
        Endpoint(method: .post, path: "/api/ai/taken-care-of/\(paused ? "pause" : "resume")", query: deviceZone)
    }

    /// `DELETE /api/ai/follow-ups/:id` — a check-back that hasn't come yet. Route `backend/routes/ai.js`.
    public static func deleteFollowUp(id: String) -> Endpoint {
        Endpoint(method: .delete, path: "/api/ai/follow-ups/\(id)")
    }

    // MARK: - What Pantopus does for you (phase 3 contract §18.5)

    /// `GET /api/ai/rules` — the person's standing rules with their last 5
    /// runs. A rule is turned on only from a `rule_save` card they tapped.
    /// Route `backend/routes/ai.js:688`.
    public static func rules() -> Endpoint {
        Endpoint(method: .get, path: "/api/ai/rules")
    }

    /// `PATCH /api/ai/rules/:id` — `{ enabled }` switches it off or on
    /// (`409 RULE_CANNOT_RUN` with the reason when it can't run), `{ extend:
    /// true }` gives a weekly plan 12 more weeks.
    /// Route `backend/routes/ai.js:699`.
    public static func changeRule(id: String, _ body: AIRuleChangeRequest) -> Endpoint {
        Endpoint(method: .patch, path: "/api/ai/rules/\(id)", body: body)
    }

    /// `DELETE /api/ai/rules/:id` — the rule and its runs (`204`); the plans
    /// it posted stay.
    /// Route `backend/routes/ai.js:703`.
    public static func deleteRule(id: String) -> Endpoint {
        Endpoint(method: .delete, path: "/api/ai/rules/\(id)")
    }

    /// `GET /api/ai/glance/:topic` — `pickup`, `today` or `nearby` in one to
    /// three sentences for Siri, with up to 5 rows for its card, written by
    /// the server from facts (phase 3 contract §8.2). `404 { code, speech,
    /// link }` when there's no home, pickup days or place.
    /// Route `backend/routes/ai.js:663`.
    public static func glance(topic: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/ai/glance/\(topic)", timeout: 10)
    }

    /// `GET /api/ai/pulse?homeId=` — the Neighborhood Pulse for a home
    /// (the priority-ranked signal stream behind the Place "Today's
    /// Pulse" surface). NOTE: the query param is camelCase `homeId`
    /// (Joi `pulseSchema`, `backend/routes/ai.js:102`).
    /// Route `backend/routes/ai.js:332`.
    public static func pulse(homeId: String) -> Endpoint {
        Endpoint(
            method: .get,
            path: "/api/ai/pulse",
            query: ["homeId": homeId]
        )
    }

    /// `POST /api/ai/draft/listing-vision` — Snap & Sell: draft a
    /// listing (title, description, category, condition, price) from
    /// item photos, with an optional comp-range price suggestion.
    /// Route `backend/routes/ai.js:199`.
    public static func draftListingVision(_ body: AIDraftListingVisionRequest) -> Endpoint {
        // 45s: the backend gives the vision model 30s
        // (`DRAFT_TIMEOUT_MS`, `backend/services/ai/agentService.js:30`)
        // and the multi-image upload itself takes a few seconds.
        Endpoint(method: .post, path: "/api/ai/draft/listing-vision", body: body, timeout: 45)
    }

    /// `POST /api/ai/draft/post` — single-turn post draft from a
    /// free-text prompt. Edit Profile's "Generate with AI" bio action
    /// feeds it the name / skills / tagline / city the user already
    /// entered and writes `draft.content` back into the bio field.
    /// Route `backend/routes/ai.js:218`.
    public static func draftPost(_ body: AIDraftPostRequest) -> Endpoint {
        // 35s: the backend gives the draft model 30s
        // (`DRAFT_TIMEOUT_MS`, `backend/services/ai/agentService.js:30`),
        // which overruns the session's 20s inactivity default.
        Endpoint(method: .post, path: "/api/ai/draft/post", body: body, timeout: 35)
    }

    /// `POST /api/ai/draft/pickup-schedule` — the pickup days on a photo of
    /// the household's hauler's flyer, for the Today pickup editor to fill
    /// in. Nothing is saved: the editor's own Save writes the days.
    /// Route `backend/routes/ai.js:249`.
    public static func draftPickupSchedule(_ body: AIDraftPickupScheduleRequest) -> Endpoint {
        // 45s like the listing vision read: the backend gives the model 30s.
        Endpoint(method: .post, path: "/api/ai/draft/pickup-schedule", body: body, timeout: 45)
    }
}
