//
//  ReinventedPostKind.swift
//  Pantopus
//
//  What the new Pulse calls a kind of post, and the one line on its card (founder, 2026-12-21: one name for each kind,
//  said once). A question was "Question", "Ask", "ASK" and "Unanswered Asks", and most cards printed the kind twice.
//  Both come from the stored `post_type`, not from `PulseIntent`: that puts `general` and `service_offer` with a local
//  update, and `share`, `offer` and `personal_update` with the types it doesn't know. Only words live here: the types,
//  the filters' keys and what is sent stay. The older Pulse keeps its own words (`PulseIntent`, `PulseComposePurpose`),
//  so what both share asks for a name here only while `pulse_reinvented` is on for the person.
//

import Foundation

/// A post's kind as the server stored it, with what its card's line says about it.
struct ReinventedPostKind: Sendable, Hashable {
    /// The stored `post_type`.
    var postType: String?
    /// A plan's own post (`post_metadata.plan`).
    var isPlan = false
    /// What a Heads-up is about (`safety_alert_kind`).
    var safetyAlertKind: String?
    /// `lost` or `found`.
    var lostFoundType: String?
    /// A question that was answered, or a lost or found thing that was claimed.
    var isSolved = false

    /// The kind's one name.
    var name: String {
        switch postType {
        case "ask_local": "Question"
        case "alert": "Heads-up"
        case "lost_found": "Lost and found"
        case "recommendation", "share": "Spot"
        case "local_update", "personal_update", "announcement": "Update"
        case "event": isPlan ? "Plan" : "Event"
        case "neighborhood_win": "Local win"
        case "visitor_guide": "Visitor guide"
        case "deal": "Deal"
        case "offer", "service_offer": "Offer"
        default: "Post"
        }
    }

    /// The name and, once it is over, how it ended: "Question · solved", "Lost and found · claimed".
    var nameAndEnding: String {
        guard isSolved, let ending else { return name }
        return "\(name) · \(ending)"
    }

    /// A Heads-up and what it is about, "Heads-up · Road hazard"; nil when it says no more than its name.
    var headsUpLine: String? {
        guard postType == "alert", let about = PulseSafetyAlertKind.words(for: safetyAlertKind) else { return nil }
        return "\(name) · \(about)"
    }

    /// The card's one line: "Question · 3 answers", "Lost · claimed", "Spot · 8 want to go", "Plan · 3 going", "Update".
    func line(answers: Int, wantToGo: Int, going: Int) -> String {
        switch postType {
        case "ask_local": "\(name) · \(isSolved ? "solved" : Self.answered(answers))"
        case "alert": headsUpLine ?? name
        case "lost_found": isSolved ? "\(lostOrFound) · claimed" : lostOrFound
        case "recommendation", "share": wantToGo >= 1 ? "\(name) · \(wantToGo) want to go" : name
        case "event": going >= 1 ? "\(name) · \(going) going" : name
        default: name
        }
    }

    private static func answered(_ count: Int) -> String {
        switch count {
        case 0: "no answers yet"
        case 1: "1 answer"
        default: "\(count) answers"
        }
    }

    private var lostOrFound: String {
        switch lostFoundType {
        case "lost": "Lost"
        case "found": "Found"
        default: name
        }
    }

    private var ending: String? {
        switch postType {
        case "ask_local": "solved"
        case "lost_found": "claimed"
        default: nil
        }
    }
}

extension ReinventedPostKind {
    init(_ post: FeedPostDTO) {
        self.init(
            postType: post.postType,
            isPlan: post.isPlanPost,
            safetyAlertKind: post.safetyAlertKind,
            lostFoundType: post.lostFoundType,
            isSolved: Self.solved(at: post.resolvedAt, state: post.state, resolution: post.resolution)
        )
    }

    init(_ post: MyPostDTO) {
        self.init(
            postType: post.postType,
            isPlan: post.isPlanPost,
            lostFoundType: post.lostFoundType,
            isSolved: Self.solved(at: post.resolvedAt, state: post.state, resolution: post.resolution)
        )
    }

    init(_ post: PostDetailDTO) {
        self.init(postType: post.postType, isPlan: post.isPlanPost, safetyAlertKind: post.safetyAlertKind)
    }

    /// Any of the three marks the server has used for it over time.
    private static func solved(at: String?, state: String?, resolution: String?) -> Bool {
        at != nil || state == "solved" || resolution == "answered"
    }
}

// MARK: - What the older Pulse shares

extension PulseComposePurpose {
    /// What the composer calls this kind: the new Pulse's name while it is on for the person, else today's word.
    @MainActor var shownLabel: String {
        PulseReinventedFlags.shared.isOn ? ReinventedPostKind(postType: postType).name : label
    }
}

extension PulseComposeIntent {
    /// As `PulseComposePurpose.shownLabel`, for the composer's older chips.
    @MainActor var shownLabel: String {
        PulseReinventedFlags.shared.isOn ? ReinventedPostKind(postType: postType).name : label
    }
}
