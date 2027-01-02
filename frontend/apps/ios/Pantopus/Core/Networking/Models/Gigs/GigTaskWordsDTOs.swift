//
//  GigTaskWordsDTOs.swift
//  Pantopus
//
//  What the server says about a task that somebody has taken, in its own words
//  (backend/services/gigConfirm.js, gigEnding.js, gigNewTime.js, blockedTasks.js): what silence means once the work is
//  marked done, ending it by agreement, and the way out for whoever blocked the other side. They ride
//  `GET /api/gigs/:id`; an older server sends none of them.
//

import Foundation

/// The parts of a task's row that only its two sides get, and what its poster filled in, as this reader may read it.
public struct GigTaskWords: Decodable, Sendable, Hashable {
    /// Work marked done: what happens without an answer, and by when.
    public let confirmNote: String?
    /// The poster reported a problem with it: nothing is confirmed by itself.
    public let problemAt: String?
    public let ending: GigEndingDTO?
    public let blocked: GigBlockedDTO?
    /// The poster asked for a photo of the finished work.
    public let photoRequired: Bool?
    /// What the poster filled in for this kind of task, and a line under it.
    public let answers: [GigAnswerDTO]?
    public let answersNote: String?
    /// Before the start: a new time that was suggested, or the way to suggest one.
    public let newTime: GigNewTimeDTO?
    /// The picked helper alone, on a paid task: they can't be paid out yet.
    public let payoutSetup: PayoutSetupDTO?
    /// Two people agreed on it in private: it never opens for offers. Missing on every other task.
    public let privateVisit: Bool?
    /// Something went wrong, and support looks at it: this reader's own cases.
    public let supportCases: GigCasesDTO?

    enum CodingKeys: String, CodingKey {
        case confirmNote = "confirm_note"
        case problemAt = "completion_problem_at"
        case ending, blocked, answers
        case answersNote = "answers_note"
        case newTime = "new_time"
        case payoutSetup = "payout_setup"
        case privateVisit = "private_visit"
        case supportCases = "support_cases"
        case photoRequired = "delivery_proof_required"
    }
}

/// One fact of a task ("Vehicle", "Van"), in the server's words.
public struct GigAnswerDTO: Decodable, Sendable, Hashable {
    public let key: String
    public let label: String
    public let value: String
    /// Read by the poster and the helper they pick alone.
    public let helperOnly: Bool?

    enum CodingKeys: String, CodingKey {
        case key, label, value
        case helperOnly = "helper_only"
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

/// The poster suggests a new time for a booked task; it counts once the helper says yes, and the old one stands until then.
public struct GigNewTimeDTO: Decodable, Sendable, Hashable {
    /// The open suggestion, for the answer.
    public let id: String?
    /// none, asked, no or no_answer.
    public let state: String?
    public let mine: Bool?
    /// The suggested time while one is open, and the one they agreed on.
    public let start: String?
    public let oldStart: String?
    public let line: String?
    /// Before the poster sends one: what stands meanwhile, and what a later time means for the hold on their card.
    public let rule: String?
    /// What this reader can do: suggest, withdraw, yes or no.
    public let can: [String]?

    enum CodingKeys: String, CodingKey {
        case id, state, mine, start, line, rule, can
        case oldStart = "old_start"
    }

    func allows(_ step: String) -> Bool {
        can?.contains(step) == true
    }
}

/// The support cases of a task as one of its two people may read them, in the server's words.
public struct GigCasesDTO: Decodable, Sendable, Hashable {
    public let items: [GigCaseDTO]?
    public let canOpen: Bool?

    enum CodingKeys: String, CodingKey {
        case items
        case canOpen = "can_open"
    }

    /// One open case of their own at a time.
    var takesAnother: Bool {
        canOpen == true && !(items ?? []).contains { $0.mine == true && $0.state == "open" }
    }
}

public struct GigCaseDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    /// "TC-1F2E-3D4C"
    public let caseNo: String
    public let mine: Bool?
    public let legText: String?
    /// open or closed.
    public let state: String?
    public let stateText: String?
    /// By when support answers, or how it ended.
    public let line: String?
    /// What they wrote, for whoever opened it alone.
    public let said: String?

    enum CodingKeys: String, CodingKey {
        case id, mine, state, line, said
        case caseNo = "case_no"
        case legText = "leg_text"
        case stateText = "state_text"
    }
}

/// `POST /api/gigs/:gigId/problem/case`: the case that is open now.
struct GigCaseOpenedResponse: Decodable {
    let now: GigCaseDTO?

    enum CodingKeys: String, CodingKey {
        case now = "case"
    }
}

struct GigOpenCaseBody: Encodable {
    let message: String
    /// The stop it is about: pickup or dropoff.
    let leg: String?
    let requestId: String

    enum CodingKeys: String, CodingKey {
        case message, leg
        case requestId = "request_id"
    }
}

struct GigSuggestNewTimeBody: Encodable {
    let start: String
    let note: String?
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
