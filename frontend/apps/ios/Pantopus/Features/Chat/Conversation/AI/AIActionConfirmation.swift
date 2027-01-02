//
//  AIActionConfirmation.swift
//  Pantopus
//
//  Whether the reply to an action card shows that what it promised was done.
//

import Foundation

/// A card that asks businesses, or sets a heads-up for something wanted, is done only when the reply shows it: the draft
/// before it reaches nobody. The website's `aiActionCards.ts` holds the same rule.
enum AIActionConfirmation {
    enum Kind { case ask, watch }

    static let draftPaths: Set<String> = ["/api/dispatch/draft", "/api/dispatch/goods/wants"]
    /// A 4xx is the server's refusal: nothing went out, and its words say why. A timeout (408), a 5xx or no answer isn't known.
    static func isRefusal(_ status: Int?) -> Bool {
        status.map { (400..<500).contains($0) && $0 != 408 } ?? false
    }

    /// What a request promises, and the dispatch it is for; nil for every other card.
    static func target(of path: String) -> (kind: Kind, id: String)? {
        let parts = path.split(separator: "/").map(String.init)
        if parts.count == 4, parts[0] == "api", parts[1] == "dispatch", parts[3] == "route" { return (.ask, parts[2]) }
        if parts.count == 6, parts[1] == "dispatch", parts[2] == "goods", parts[3] == "wants", parts[5] == "watch" {
            return (.watch, parts[4])
        }
        return nil
    }

    static func unconfirmed(_ kind: Kind) -> String {
        switch kind {
        case .watch: "We couldn\u{2019}t confirm the heads-up. Check your watches before trying again."
        case .ask: "We couldn\u{2019}t confirm whether your request was sent. Check its status before trying again."
        }
    }

    static func holds(_ kind: Kind, id: String, body: JSONValue?, reply: Any?) -> Bool {
        guard let whole = reply as? [String: Any], let result = whole["dispatch"] as? [String: Any],
              (result["id"] as? String)?.lowercased() == id.lowercased(),
              result["viewer_role"] as? String == "requester", result["status"] as? String == "routing" else { return false }
        let asked = body?.dictValue ?? [:]
        if kind == .watch {
            let want = ((result["scope"] as? [String: Any])?["item_want"] as? [String: Any]) ?? [:]
            let watch = result["watch"] as? [String: Any]
            return result["dispatch_kind"] as? String == "item"
                && (result["scope"] as? [String: Any])?["side"] as? String == "want"
                && watch?["state"] as? String == "watching" && isAhead(watch?["expires_at"])
                && same(asked["max_price_cents"], want["max_price_cents"])
                && same(asked["radius_miles"], want["radius_miles"])
        }
        guard whole["pay"] == nil || whole["pay"] is NSNull, isAhead(result["routing_expires_at"]) else { return false }
        let mode = result["route_mode"] as? String
        if asked["route_mode"]?.stringValue == "favor" { return mode == "favor" }
        if let group = asked["crew_day_group_id"]?.stringValue {
            return mode == "crew_day" && (result["crew_day"] as? [String: Any])?["group_id"] as? String == group
        }
        guard mode == "business_quote" || mode == "direct_rebook",
              let wanted = asked["selected_business_ids"]?.arrayValue, !wanted.isEmpty,
              let invited = result["invited_businesses"] as? [[String: Any]] else { return false }
        let chosen = wanted.compactMap(\.stringValue)
        return chosen.count == wanted.count && invited.count == chosen.count
            && Set(chosen) == Set(invited.compactMap { $0["id"] as? String }) && Set(chosen).count == chosen.count
    }

    /// What the card sent, if it sent one, is what was saved.
    private static func same(_ sent: JSONValue?, _ saved: Any?) -> Bool {
        guard let sent, sent != .null else { return true }
        guard let number = sent.numberValue, let kept = saved as? NSNumber else { return false }
        return number == kept.doubleValue
    }

    private static func isAhead(_ value: Any?) -> Bool {
        guard let text = value as? String, let date = PlanTime.parse(text) else { return false }
        return date > Date()
    }
}
