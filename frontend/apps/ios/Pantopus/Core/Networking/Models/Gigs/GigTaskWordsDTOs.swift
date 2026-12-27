//
//  GigTaskWordsDTOs.swift
//  Pantopus
//
//  What the server says about a task that somebody has taken, in its own words
//  (backend/services/gigConfirm.js, gigEnding.js, blockedTasks.js): what silence means once the work is
//  marked done, ending it by agreement, and the way out for whoever blocked the other side. They ride
//  `GET /api/gigs/:id`; an older server sends none of them.
//

import Foundation

/// The parts of a task's row that only its two sides get.
public struct GigTaskWords: Decodable, Sendable, Hashable {
    /// Work marked done: what happens without an answer, and by when.
    public let confirmNote: String?
    /// The poster reported a problem with it: nothing is confirmed by itself.
    public let problemAt: String?
    public let ending: GigEndingDTO?
    public let blocked: GigBlockedDTO?
    /// The poster asked for a photo of the finished work.
    public let photoRequired: Bool?

    enum CodingKeys: String, CodingKey {
        case confirmNote = "confirm_note"
        case problemAt = "completion_problem_at"
        case ending, blocked
        case photoRequired = "delivery_proof_required"
    }
}

/// One side suggests ending a started task, the other answers, and support decides when they don't agree.
public struct GigEndingDTO: Decodable, Sendable, Hashable {
    public struct Reason: Decodable, Sendable, Hashable, Identifiable {
        public let key: String
        public let label: String
        public var id: String {
            key
        }
    }

    /// none, goes_on, asked, with_support or agreed.
    public let state: String?
    public let line: String?
    /// How it works, before somebody suggests it.
    public let rule: String?
    public let reasons: [Reason]?
    /// What this reader can do: ask, agree, decline or withdraw.
    public let can: [String]?

    func allows(_ step: String) -> Bool {
        can?.contains(step) == true
    }
}

/// Whoever blocked the other side calls the task off, lets it go or suggests ending it. Nobody else gets this.
public struct GigBlockedDTO: Decodable, Sendable, Hashable {
    /// call_off, leave, end or open (it is being ended already).
    public let step: String?
    public let label: String?
    public let line: String?
}

struct GigSuggestEndingBody: Encodable {
    let reason: String
    let note: String?
}

struct GigAnswerEndingBody: Encodable {
    let answer: String
}

struct GigReportProblemBody: Encodable {
    let message: String
}

/// What a step answers: where the task stands now. The page is read again after it.
struct GigStepResponse: Decodable {
    struct Gig: Decodable {
        let status: String?
    }

    let gig: Gig?
}

/// `POST /api/users/:userId/block`: the tasks the two still have together.
struct BlockUserResponse: Decodable {
    struct Task: Decodable, Identifiable, Hashable {
        let id: String
        let label: String?
        let line: String?
    }

    let tasks: [Task]?
}
