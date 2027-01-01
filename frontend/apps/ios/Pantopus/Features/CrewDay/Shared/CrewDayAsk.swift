//
//  CrewDayAsk.swift
//  Pantopus
//
//  One quiet line that opens Ask Pantopus about this day, or about the offers of this street, with a question in our own
//  words in the box. It isn't sent, and only the id goes along: nothing a crew or a home typed. The line is there only
//  where the server's Ask can read Crew Days.
//

import SwiftUI

/// Whether the server's Ask can read Crew Days. A yes holds while the app runs; a no is asked again on the next page.
@Observable
@MainActor
final class CrewDayAskReads {
    static let shared = CrewDayAskReads()
    private(set) var isKnown = false

    func look() async {
        guard !isKnown else { return }
        let read: CrewDayAskReadsDTO? = try? await APIClient.shared.request(CrewDayEndpoints.askReads)
        isKnown = read?.crewDayReads == 1
    }
}

/// `GET /api/ai/health`: 1 when Ask can read Crew Days for whoever may see them; nil from an older server.
struct CrewDayAskReadsDTO: Decodable {
    @KeptPart var crewDayReads: Int?

    private enum CodingKeys: String, CodingKey {
        case crewDayReads = "crew_day_reads"
    }
}

/// What a page asks about.
@Observable
@MainActor
final class CrewDayAsking {
    var topic: AIAskTopic?
}

extension View {
    /// On a page's outermost view: Ask Pantopus opens over it, or beside it where there is room.
    func opensCrewDayAsk() -> some View {
        modifier(CrewDayAsks())
    }
}

private struct CrewDayAsks: ViewModifier {
    @State private var asking = CrewDayAsking()

    func body(content: Content) -> some View {
        content
            .environment(asking)
            .askPantopus($asking.topic)
            .task { await CrewDayAskReads.shared.look() }
    }
}

struct CrewDayAskLine: View {
    private let label: String
    private let question: String
    private let context: AIChatContext
    private let about: String
    @Environment(CrewDayAsking.self) private var asking: CrewDayAsking?

    /// About one day.
    init(dayId: String, question: String) {
        label = "Ask about this Crew Day"
        self.question = question
        context = AIChatContext(surface: "crew_day", id: dayId)
        about = "A Crew Day"
    }

    /// About the offers of one street that still run.
    init(requestId: String, offers: Int) {
        label = offers > 1 ? "Ask about these offers" : "Ask about this offer"
        question = offers > 1 ? "How do these offers differ?" : "What does this offer include?"
        context = AIChatContext(surface: "crew_day_request", id: requestId)
        about = "Crew Day offers"
    }

    var body: some View {
        // Never without a signed-in person, nor without something to ask about.
        if CrewDayAskReads.shared.isKnown, let asking, context.id?.isEmpty == false, isSignedIn {
            CrewDayQuietButton(title: label, icon: .sparkles) {
                asking.topic = AIAskTopic(context: context, about: about, starters: [], words: question)
            }
            .accessibilityIdentifier("crewDay.askPantopus")
        }
    }

    private var isSignedIn: Bool {
        if case .signedIn = AuthManager.shared.state { return true }
        return false
    }
}

/// On a home's own visit, while something of it is still to come.
struct CrewDayVisitAskLine: View {
    let visit: CrewDayVisitDTO

    var body: some View {
        if !["cancelled", "declined"].contains(visit.status) {
            CrewDayAskLine(dayId: visit.day.id, question: "What happens next with my visit?")
        }
    }
}
