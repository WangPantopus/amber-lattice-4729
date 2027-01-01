//
//  InsightsViewModel.swift
//  Pantopus
//
//  One page of a person's own insights, by the path the server knows it by. A tab is another page of the same screen: the
//  one shown stays, dimmed, while the next is read.
//

import Foundation

@Observable
@MainActor
final class InsightsViewModel {
    enum State {
        case loading
        case loaded(InsightPageDTO)
        /// It was deleted, or it is someone else's.
        case gone
        case failed
    }

    private(set) var state: State = .loading
    private(set) var path: String
    /// Another tab is being read: its page isn't shown yet.
    private(set) var isTurning = false
    /// The button waiting for the server, by its kind.
    private(set) var busy: String?
    /// The page shown couldn't be read again: the time it is from.
    private(set) var staleSince: Date?
    var message: String?

    private let client: APIClient
    private var readAt = Date()

    init(path: String, client: APIClient = .shared) {
        self.path = path
        self.client = client
    }

    var page: InsightPageDTO? {
        if case let .loaded(page) = state { page } else { nil }
    }

    /// The tabs, with the one just pressed marked at once.
    var tabs: [InsightTabDTO] {
        page?.tabs ?? []
    }

    func isSelected(_ tab: InsightTabDTO) -> Bool {
        isTurning ? tab.path == path : tab.selected
    }

    func load() async {
        let asked = path
        do {
            let answer: InsightPageResponse = try await client.request(InsightsEndpoints.page(asked))
            guard asked == path else { return }
            show(answer.page)
        } catch {
            guard asked == path, !Task.isCancelled else { return }
            if case APIError.notFound = error {
                state = .gone
            } else if page != nil, !isTurning {
                staleSince = readAt
            } else {
                state = .failed
            }
            isTurning = false
        }
    }

    func open(_ tab: InsightTabDTO) async {
        guard tab.path != path else { return }
        path = tab.path
        isTurning = true
        await load()
    }

    /// The buttons that do their work here. True when this was one of them.
    func perform(_ action: InsightActionDTO) async -> Bool {
        guard ["came", "came_skip", "mark_solved"].contains(action.kind) else { return false }
        guard let id = action.id, busy == nil else { return true }
        busy = action.kind
        defer { busy = nil }
        do {
            if action.kind == "mark_solved" {
                _ = try await client.request(FeedActionsEndpoints.solve(id: id), as: EmptyResponse.self)
                await load()
            } else {
                let endpoint = InsightsEndpoints.cameToPlan(id: id, count: action.kind == "came" ? action.count : nil)
                let answer: InsightPageResponse = try await client.request(endpoint)
                show(answer.page)
            }
        } catch {
            message = (error as? APIError)?.errorDescription ?? "That didn't work. Please try again."
        }
        return true
    }

    private func show(_ page: InsightPageDTO) {
        state = .loaded(page)
        isTurning = false
        staleSince = nil
        readAt = Date()
    }
}
