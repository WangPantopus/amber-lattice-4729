//
//  AINotice.swift
//  Pantopus
//
//  Who runs Pantopus AI, told before the first use and asked once per account: "Continue" is kept by the server
//  (`/api/ai/notice`), so another phone doesn't ask again. The check sits where requests leave the app (`APIClient`,
//  `MultipartUploader`, the assistant's own stream), so no screen can send a person's words to the AI before it.
//  "Not now" sends nothing: a request that only the AI can answer is refused here with a sentence that says so, and one
//  that can do without goes out marked, and the server answers it without the AI. The next use asks again.
//
//  The checks for safety (a Moment's picture, a post's words) are not this: they run on the server for everybody.
//  Android: `data/ai/AiNotice.kt`.
//

import Foundation

/// `GET` and `POST /api/ai/notice`.
struct AINoticeDTO: Decodable {
    let agreed: Bool
    /// The person's own Pantopus AI switch; only the `GET` says it, and an older server doesn't.
    let on: Bool?
}

@MainActor
final class AINotice {
    static let shared = AINotice()

    /// Shows the notice, with why it came where the person didn't just use Pantopus AI, and answers whether "Continue" was
    /// pressed. The app's root installs it (`AINoticePrompter`); without it (unit tests) nothing waits here.
    var ask: (@MainActor (_ why: String?) async -> Bool)?

    private var asking: Task<Bool, Never>?
    /// "Not now" during this run, by account: a search isn't interrupted a second time.
    private var saidNotNow: Set<String> = []

    private nonisolated static let agreedKey = "pantopus.aiNotice.agreed."
    private nonisolated static let toldKey = "pantopus.aiNotice.comesFirst."
    private nonisolated static let shownKey = "pantopus.aiNotice.shown."
    private nonisolated static let withoutAI = ["X-Pantopus-AI": "off"]

    /// Requests that carry what the person wrote, photographed or keeps in Pantopus to the AI.
    private nonisolated static let onlyAI = [
        "^/api/ai/(chat|transcribe|draft/.+|summarize/.+)$",
        "^/api/activities/support-trains/(draft-from-story|[^/]+/nudges/draft)$",
        "^/api/profile-page/(id/)?[^/]+/ask$",
        "^/api/dispatch/goods/(items/draft-from-photos|[^/]+/questions)$",
        "^/api/businesses/[^/]+/catalog/import/(photos|url)$"
    ]
    /// The same, where the server has an answer without the AI too.
    private nonisolated static let alsoWithoutAI = ["^/api/reinvented/map/ask$", "^/api/plans/places/suggest$"]
    /// What starts without being asked for: the note above a letter that is opened ("Pantopus read this for you"), a
    /// draft while the words are typed. Never a reason to show the notice; the server goes by the answer it keeps.
    private nonisolated static let startsByItself = [
        "GET": ["^/api/mailbox/(v2/item/)?[0-9a-fA-F-]{36}$"],
        "POST": ["^/api/gigs/magic-draft$", "^/api/dispatch/draft$"]
    ]

    nonisolated static func isOnlyAI(_ path: String) -> Bool {
        onlyAI.contains { path.range(of: $0, options: .regularExpression) != nil }
    }

    nonisolated static func isAlsoWithoutAI(_ path: String) -> Bool {
        alsoWithoutAI.contains { path.range(of: $0, options: .regularExpression) != nil }
    }

    /// Before a request leaves: the headers to add to it. Throws when it may not go.
    func admit(method: String, path: String) async throws -> [String: String] {
        if Self.startsByItself[method]?.contains(where: { path.range(of: $0, options: .regularExpression) != nil }) == true {
            return ["X-Pantopus-AI": "notice"]
        }
        guard method == "POST" else { return [:] }
        if Self.isAlsoWithoutAI(path) {
            if let id = account, saidNotNow.contains(id) { return Self.withoutAI }
            return await allows() ? [:] : Self.withoutAI
        }
        guard Self.isOnlyAI(path) else { return [:] }
        guard await allows() else { throw Self.refusal }
        return [:]
    }

    /// Whether the person agreed; asks when they haven't been asked. One notice at a time: others wait for its answer.
    func allows(why: String? = nil) async -> Bool {
        guard let ask, let id = account else { return true }
        if UserDefaults.standard.bool(forKey: Self.agreedKey + id) { return true }
        if let asking { return await asking.value }
        let task = Task { @MainActor in
            // Pressed on another phone, or on this one before the app was installed again.
            if let kept = try? await APIClient.shared.request(AIEndpoints.notice, as: AINoticeDTO.self), kept.agreed {
                UserDefaults.standard.set(true, forKey: Self.agreedKey + id)
                return true
            }
            UserDefaults.standard.set(true, forKey: Self.shownKey + id)
            guard await ask(why), account == id else {
                saidNotNow.insert(id)
                return false
            }
            await agreed()
            return true
        }
        asking = task
        defer { asking = nil }
        return await task.value
    }

    /// The answer without asking, for Settings: the server's, which another phone may have changed. Without one, what
    /// this phone knows, and nothing known counts as not asked yet.
    func isAgreed() async -> Bool {
        guard let id = account else { return false }
        _ = await standing()
        return UserDefaults.standard.bool(forKey: Self.agreedKey + id)
    }

    /// Whether Pantopus AI may write what this person switched on, such as Suggestions.
    enum Standing {
        case ready
        /// They haven't pressed "Continue".
        case waitsForOK
        /// Their own Pantopus AI switch is off.
        case off
    }

    /// The server's word on it; nil when it can't be asked.
    func standing() async -> Standing? {
        guard let id = account,
              let kept = try? await APIClient.shared.request(AIEndpoints.notice, as: AINoticeDTO.self) else { return nil }
        UserDefaults.standard.set(kept.agreed, forKey: Self.agreedKey + id)
        if kept.on == false { return .off }
        return kept.agreed ? .ready : .waitsForOK
    }

    /// Whether the notice may come without a use of Pantopus AI: once, to somebody who never saw it on this phone and has
    /// no answer kept. Somebody who switched Pantopus AI off has decided, and isn't asked.
    func mayComeByItself() async -> Bool {
        guard let id = account, !UserDefaults.standard.bool(forKey: Self.shownKey + id) else { return false }
        return await standing() == .waitsForOK
    }

    /// Signed in: tells the server once per account that this app asks first. Until "Continue", the server starts nothing
    /// with the AI by itself either (the morning brief, lost and found, somebody's question about this person's record).
    func comesFirst() async {
        guard let id = account, !UserDefaults.standard.bool(forKey: Self.toldKey + id) else { return }
        guard let kept = try? await APIClient.shared.request(AIEndpoints.noticeComesFirst, as: AINoticeDTO.self) else { return }
        UserDefaults.standard.set(true, forKey: Self.toldKey + id)
        if kept.agreed { UserDefaults.standard.set(true, forKey: Self.agreedKey + id) }
    }

    /// Pantopus AI turned off in Settings: the next use asks again, on every phone that asks the server.
    func takeBack() async {
        guard let id = account else { return }
        UserDefaults.standard.removeObject(forKey: Self.agreedKey + id)
        _ = try? await APIClient.shared.request(AIEndpoints.takeBackNotice, as: AINoticeDTO.self)
    }

    /// "Continue" here, or "Turn on" under Suggestions, whose notice says the same.
    func agreed() async {
        guard let id = account else { return }
        saidNotNow.remove(id)
        UserDefaults.standard.set(true, forKey: Self.agreedKey + id)
        _ = try? await APIClient.shared.request(AIEndpoints.agreeToNotice, as: AINoticeDTO.self)
    }

    private var account: String? {
        if case let .signedIn(user) = AuthManager.shared.state { return user.id }
        return nil
    }

    /// Shaped as the server's own refusals, so every screen that shows one shows this.
    private nonisolated static let refusal = APIError.clientError(
        status: 403,
        message: #"{"error":"\#(AINoticeCopy.refused)","message":"\#(AINoticeCopy.refused)","code":"AI_NOT_AGREED"}"#
    )
}

/// The notice's words, as the privacy page says them (section 5). Android: `AiNoticeCopy`.
enum AINoticeCopy {
    static let title = "Before you use Pantopus AI"
    static let runsOn = "Pantopus AI runs on Claude, an AI model made by Anthropic."
    static let sends =
        "When you use it, we send Anthropic what it needs to answer you: "
            + "what you write or attach, and what it looks up for you in Pantopus. "
            + "For the short note above a letter you open, that is the letter\u{2019}s text."
    static let training = "Anthropic doesn\u{2019}t use it to train its models."
    static let refused = "Nothing was sent to Pantopus AI."
    /// First, where the notice comes by itself: Suggestions were on before the app asked.
    static let suggestionsWait = "Suggestions from Pantopus are on, and Pantopus AI writes them. They wait for your OK."
    /// Under "Suggestions from Pantopus", which the AI writes without being asked each time.
    static let suggestions =
        "Pantopus AI writes them. It runs on Claude, an AI model made by Anthropic: we send Anthropic what it needs to write them, "
            + "such as your plans and what\u{2019}s due at home. Anthropic doesn\u{2019}t use it to train its models."
    static let privacy = URL(string: "https://www.pantopus.com/privacy")
}
