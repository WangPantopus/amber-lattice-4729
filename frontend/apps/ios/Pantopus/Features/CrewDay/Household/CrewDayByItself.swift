//
//  CrewDayByItself.swift
//  Pantopus
//
//  The same work without the street, for a home: both totals in the server's own line, and the crew's booking page or a
//  message to it that is written and not sent. It books nothing and changes no visit.
//

import SwiftUI

/// Both ways' totals. Nothing where there is nothing to compare: a home isn't told why.
struct CrewDayBothWays: View {
    let compare: CrewDayCompareDTO?
    /// Which price it is, where there are several.
    var of: String?

    var body: some View {
        if let text = compare?.text, !text.isEmpty {
            CrewDayWords(text: (of.map { "\($0): " } ?? "") + text)
                .accessibilityIdentifier("crewDay.bothWays")
        }
    }
}

/// A quiet second way while the day takes homes, the main one once it doesn't.
struct CrewDayByItself: View {
    let way: CrewDayByItselfDTO?
    var isMain = false
    @State private var isOpening = false
    @State private var problem: String?
    @Environment(PagesOver.self) private var pages: PagesOver?
    @Environment(RootTabModel.self) private var rootTabs: RootTabModel?
    @Environment(\.appSceneID) private var sceneID

    var body: some View {
        if let way, !way.businessUserId.isEmpty {
            let page = bookingPage(way)
            // Where this build has no booking, the question stands in for it, in the server's words for nothing booked.
            let asksInstead = way.kind == "book" && page == nil
            let title = asksInstead ? "Ask about a visit by itself" : way.label
            VStack(spacing: Spacing.s1) {
                if isMain {
                    PrimaryButton(title: title, isLoading: isOpening) { await open(way, page) }
                        .accessibilityIdentifier("crewDay.byItself")
                } else {
                    CrewDayQuietButton(title: title, isBusy: isOpening) { Task { await open(way, page) } }
                        .disabled(isOpening)
                        .accessibilityIdentifier("crewDay.byItself")
                }
                Text(asksInstead ? "You write to the crew. Nothing is booked yet." : way.text)
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                CrewDayProblemNote(text: problem)
            }
            .frame(maxWidth: .infinity)
        }
    }

    /// Only the crew's own booking page: any other address is no way to a visit.
    private func bookingPage(_ way: CrewDayByItselfDTO) -> DeepLinkRouter.Destination? {
        guard way.kind == "book", LaunchFeatures.publicScheduling, let path = way.path, path.hasPrefix("/book/"),
              let url = URL(string: DeepLinkRouter.normalizeIncoming(path)) else { return nil }
        let destination = DeepLinkRouter.shared.resolve(url: url)
        if case .bookService = destination { return destination }
        return nil
    }

    private func open(_ way: CrewDayByItselfDTO, _ page: DeepLinkRouter.Destination?) async {
        problem = nil
        if let page { return CheckoutLinks.present(page, in: sceneID) }
        guard !isOpening else { return }
        isOpening = true
        defer { isOpening = false }
        do {
            let answer: StartBusinessInquiryResponse = try await APIClient.shared.request(
                BusinessesEndpoints.startInquiry(businessId: way.businessUserId)
            )
            ChatComposerStart.request(way.words, for: answer.roomId, or: way.businessUserId)
            PagesOver.open("/chat/\(answer.roomId)", over: pages, tabs: rootTabs)
        } catch {
            problem = CrewDayErrors.message(error)
        }
    }
}

extension CrewDayVisitDTO {
    var canGoByItself: Bool {
        byItself != nil || quote?.compare != nil
    }
}

/// On a home's own page: both totals beside a price it hasn't accepted yet, and the way by itself. Always the quiet one there.
struct CrewDayVisitByItself: View {
    let visit: CrewDayVisitDTO

    var body: some View {
        VStack(spacing: Spacing.s2) {
            CrewDayBothWays(compare: visit.quote?.compare)
            CrewDayByItself(way: visit.byItself)
        }
    }
}
