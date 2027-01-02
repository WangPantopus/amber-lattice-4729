//
//  BookAgainEntry.swift
//  Pantopus
//
//  The ways into a private request: "Book Sam again" on a finished task, the requests a poster sent at the head of My Tasks, and
//  the ones a helper was asked at the head of My bids. Each is there only when the server says so.
//

import SwiftUI

/// The form, or the request it became.
private enum VisitPage: Hashable {
    case ask(gigId: String)
    case request(id: String)
}

private struct OpensVisitPage: ViewModifier {
    @Binding var page: VisitPage?

    func body(content: Content) -> some View {
        content.navigationDestination(item: $page) { shown in
            Group {
                switch shown {
                case let .ask(gigId):
                    BookAgainView(gigId: gigId, onBack: { page = nil }, onSent: { page = .request(id: $0) })
                case let .request(id):
                    VisitRequestView(id: id) { page = nil }.id(id)
                }
            }
            .readableColumn()
            .toolbar(.hidden, for: .navigationBar)
            .pushedPage(shown)
        }
    }
}

/// On the page of a finished task, for who posted it. Nothing until the server said that it can be asked, or that it was.
struct BookAgainEntry: View {
    let gigId: String
    @State private var read: BookAgainPage?
    @State private var page: VisitPage?
    @State private var session = AuthManager.shared.requestSessionGeneration
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        // A stack, so that the read below runs while there is nothing to show.
        VStack(spacing: 0) {
            if let read, session == AuthManager.shared.requestSessionGeneration, LaunchFeatures.openGigs {
                let name = read.helper?.name ?? "your helper"
                DealCard(
                    title: read.requestId == nil ? "Book \(name) again" : "You asked \(name) again",
                    line: read.requestId == nil ? "Only \(name) sees it. Nothing is booked until they say yes." : "See where it stands",
                    opens: true,
                    identifier: "bookAgain.open"
                ) { page = read.requestId.map { .request(id: $0) } ?? .ask(gigId: gigId) }
                    .padding(.horizontal, Spacing.s5)
            }
        }
        .task(id: gigId) { await load() }
        .onChange(of: page) { _, now in if now == nil { Task { await load() } } }
        .onChange(of: scenePhase) { _, phase in if phase == .active { Task { await load() } } }
        .modifier(OpensVisitPage(page: $page))
    }

    private func load() async {
        guard LaunchFeatures.openGigs else { return }
        let now = AuthManager.shared.requestSessionGeneration
        do {
            let answer: BookAgainPage = try await APIClient.shared.request(VisitRequestEndpoints.page(gigId: gigId))
            guard now == AuthManager.shared.requestSessionGeneration else { return }
            session = now
            read = answer
        } catch {
            // Switched off, or no longer theirs to ask. After a lost signal what stood here stays.
            if case APIError.notFound = error { read = nil }
        }
    }
}

/// The requests of one side: those that wait, and those that ended lately.
struct VisitRequestCards: View {
    enum Side {
        case sent, received
    }

    let side: Side
    @State private var requests: [VisitRequest] = []
    @State private var page: VisitPage?
    @State private var showsEnded = false
    @State private var session = AuthManager.shared.requestSessionGeneration
    @Environment(\.scenePhase) private var scenePhase

    /// A step this version doesn't know may still run: it is never put with the ended ones.
    private var waiting: [VisitRequest] {
        requests.filter { $0.isWaiting || !$0.isKnown }
    }

    private var ended: [VisitRequest] {
        requests.filter { !$0.isWaiting && $0.isKnown }
    }

    var body: some View {
        // A stack, so that the read below runs while there is nothing to show.
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if !requests.isEmpty, session == AuthManager.shared.requestSessionGeneration, LaunchFeatures.openGigs {
                DealOverline(text: side == .sent ? "You asked privately" : "Asked you")
                ForEach(waiting) { card($0) }
                if !ended.isEmpty {
                    DealRow(
                        label: ended.count == 1 ? "1 that ended lately" : "\(ended.count) that ended lately",
                        value: "",
                        opens: true,
                        isOpen: showsEnded,
                        identifier: "visitRequests.ended"
                    ) { withAnimation(.easeInOut(duration: 0.2)) { showsEnded.toggle() } }
                    if showsEnded { ForEach(ended) { card($0) } }
                }
            }
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.top, requests.isEmpty ? 0 : Spacing.s3)
        .task { await load() }
        .onChange(of: page) { _, now in if now == nil { Task { await load() } } }
        .onChange(of: scenePhase) { _, phase in if phase == .active { Task { await load() } } }
        .modifier(OpensVisitPage(page: $page))
    }

    private func card(_ request: VisitRequest) -> some View {
        // A helper reads who asks first, a poster where it stands.
        let time = request.change.map { VisitTime($0.terms, zone: request.timeZone) } ?? request.askedTime
        let asks = request.isHelpers && request.state == "asked"
        return DealCard(
            title: asks ? "\(request.otherName) asks you again" : request.standing.title,
            line: "\(request.title) · \(time.when)",
            tone: request.can.contains("yes") || request.can.contains("pay") ? .info : .plain,
            opens: true,
            identifier: "visitRequests.\(request.id)"
        ) { page = .request(id: request.id) }
    }

    private func load() async {
        guard LaunchFeatures.openGigs else { return }
        let now = AuthManager.shared.requestSessionGeneration
        // An older server has no such list, and a lost signal says nothing new: what stood here stays.
        guard let answer: VisitRequestList = try? await APIClient.shared.request(VisitRequestEndpoints.list),
              now == AuthManager.shared.requestSessionGeneration else { return }
        session = now
        requests = side == .sent ? answer.sent : answer.received
    }
}
