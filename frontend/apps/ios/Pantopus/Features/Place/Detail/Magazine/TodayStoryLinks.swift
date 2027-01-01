//
//  TodayStoryLinks.swift
//  Pantopus
//
//  A story link waiting for Today (`/app/today/around/:storyId` from a
//  notification or a briefing row, a public `pantopus.com/news/…` story
//  tapped inside the app): Today switches to Around you and opens it in the
//  Story Reader, beside the magazine where two pages fit and pushed where
//  they don't. A place with no Around you (or none yet) still opens the
//  story, pushed over Today.
//

import Observation
import SwiftUI

@Observable
@MainActor
final class TodayStoryLinks {
    static let shared = TodayStoryLinks()

    /// The story to open, and a count so the same story asked twice opens twice.
    private(set) var request: TodayStoryLinkRequest?
    @ObservationIgnored private var count = 0

    private init() {}

    /// `fromChat`: tapped in a chat, where Back from the reader returns.
    func open(_ key: String, fromChat: Bool = false) {
        count += 1
        request = TodayStoryLinkRequest(key: key, count: count, fromChat: fromChat)
    }

    /// Today took the link.
    func taken(_ request: TodayStoryLinkRequest) {
        if self.request == request { self.request = nil }
    }

    /// A Pantopus story link tapped inside the app (`https://pantopus.com/news/…`, `/app/today/around/…`, or a
    /// `/posts/<id>` link to a story's post) opens in the Story Reader. A link to any other post goes to `other` (the
    /// caller's browser sheet), as before. Returns whether the link was taken.
    static func openInApp(_ url: URL, other: @escaping @MainActor (URL) -> Void) -> Bool {
        guard let host = url.host()?.lowercased(), WebLinkFallback.hosts.contains(host) else { return false }
        switch DeepLinkRouter.shared.resolve(url: url) {
        case .todayStory:
            DeepLinkRouter.shared.handle(url: url)
            return true
        case let .post(postId):
            Task { @MainActor in
                if await AroundYouStoryProbe.isStory(postId: postId) {
                    DeepLinkRouter.shared.handle(path: "/app/today/around/\(postId)")
                } else {
                    other(url)
                }
            }
            return true
        default:
            return false
        }
    }
}

/// Whether a post is an Around you story (`GET /api/around-you/stories/<postId>` answers it; 404 for any other post):
/// a link to it opens the Story Reader instead of the post page (AYM contract §3.6).
@MainActor
enum AroundYouStoryProbe {
    /// Posts already asked about this session, so a post opened twice asks once.
    private static var answers: [String: Bool] = [:]
    /// The story each check read, by its post's id: the reader that opens next shows it at once instead of asking
    /// again (taken once, while it is fresh).
    private static var reads: [String: (story: AroundYouStoryDetailDTO, at: Date)] = [:]
    /// How long a check's read stands in for the reader's own.
    private static let freshFor: TimeInterval = 60
    /// The longest a link waits on the check (one try, coordinator 2026-12-03): past it the link opens as a post page,
    /// as it always did, so a slow network never holds up an ordinary post's link.
    private static let budget: Duration = .seconds(1)

    static func isStory(postId: String, api: APIClient = .shared) async -> Bool {
        if let known = answers[postId] { return known }
        let check = Task { @MainActor in await ask(postId: postId, api: api) }
        let deadline = Task { @MainActor in
            try? await Task.sleep(for: budget)
            check.cancel()
        }
        let answer = await check.value
        deadline.cancel()
        return answer
    }

    /// One read of the story by its post's id: a story's read is kept for the reader that opens next.
    private static func ask(postId: String, api: APIClient) async -> Bool {
        do {
            let story = try await api.request(
                AroundYouEndpoints.storyCheck(postId: postId, seconds: 1),
                as: AroundYouStoryDetailDTO.self
            )
            answers[postId] = true
            reads[postId] = (story, Date())
            return true
        } catch APIError.notFound {
            answers[postId] = false
            return false
        } catch let APIError.clientError(status, _) where status == 404 {
            answers[postId] = false
            return false
        } catch {
            // Offline, a server error or past the budget: the post page, which says what went wrong. Not remembered,
            // so the next tap asks again.
            return false
        }
    }

    /// The story a check just read for `key` (a post's id), once, while it is fresh.
    static func read(_ key: String) -> AroundYouStoryDetailDTO? {
        guard let entry = reads.removeValue(forKey: key), Date().timeIntervalSince(entry.at) < freshFor else { return nil }
        return entry.story
    }
}

extension EnvironmentValues {
    /// The Story Reader was opened from a chat: its Back is the chat, not the edition.
    @Entry var storyFromChat = false
}

struct TodayStoryLinkRequest: Hashable, Identifiable {
    let key: String
    let count: Int
    var fromChat = false

    var id: Int {
        count
    }
}

/// A story opened from a link where Today has no magazine to open it in: the reader pushed over Today, with Prev and
/// Next from the server.
struct LinkedStoryReader: View {
    let key: String
    let onBack: () -> Void
    @State private var magazine = AroundYouMagazineModel()
    @Environment(AuthManager.self) private var auth

    var body: some View {
        StoryReaderScreen(magazine: magazine, showsBack: true, onBack: onBack)
            .task {
                guard magazine.openedStoryId == nil else { return }
                if case let .signedIn(user) = auth.state { magazine.show(nil, place: nil, viewerId: user.id) }
                magazine.open(storyId: key, in: [])
            }
    }
}
