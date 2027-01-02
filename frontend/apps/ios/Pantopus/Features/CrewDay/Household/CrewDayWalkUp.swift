//
//  CrewDayWalkUp.swift
//  Pantopus
//
//  Joining a crew that is on the street today: a price that stands for minutes, a card that is held at once, and only then a
//  visit. When a visit still fits, and when the crew comes, is the server's to say.
//

import SwiftUI

extension CrewDayVisitDTO {
    var isAskingCard: Bool {
        walkUp?.state == "asking"
    }

    /// A consent covers one quote, option, location and time. No signed photo links are part of these terms.
    struct ReservationTerms: Hashable {
        let id: String
        let dayId: String
        let quote: Quote?
        let optionId: String?
        let address: CrewDayAddressDTO?
        let package: CrewDayPackageDTO?
        let when: When
        let walkConsent: String?
    }

    var reservationTerms: ReservationTerms {
        ReservationTerms(
            id: id,
            dayId: day.id,
            quote: quote,
            optionId: request?.optionId,
            address: address,
            package: package,
            when: visit,
            walkConsent: walkUp?.consentText
        )
    }

    var needsPackageReview: Bool {
        guard let quote, package != nil || day.priceOptions.contains(where: { $0.package != nil }) else { return false }
        guard let revision = quote.packageRevision, !revision.isEmpty, let package, let request, address != nil,
              quote.no > 0, quote.totalCents > 0, !quote.consentText.isEmpty else { return true }
        return !day.priceOptions.contains { $0.id == request.optionId && $0.package == package.package }
    }

    /// There is something to reserve: the usual way, or joining today while a visit still fits.
    var canReserve: Bool {
        guard let quote, quote.isExact, !needsPackageReview, paidRoutes?.closedText == nil else { return false }
        return walkUp.map { $0.state == "price" } ?? actions.contains { $0.key == "reserve" }
    }

    /// What can be done now. Joining today has a button of its own, and only while a visit fits.
    var stepsNow: [CrewDayActionDTO] {
        let others = actions.filter { $0.key != "reserve" }
        guard walkUp != nil else { return quote?.isExact == false ? others : actions }
        guard canReserve, let quote else { return others }
        let label = "Review and hold \(CrewDayMoney.text(quote.totalCents))"
        return [CrewDayActionDTO(key: "reserve", label: label, style: "primary")] + others
    }

    /// Joining today, for as long as that is what the page is about: once the crew says another time, the visit's own words hold.
    var joining: CrewDayWalkUpDTO? {
        guard let walkUp else { return nil }
        return walkUp.state == "joined" && (state.key != "ready" || (walkUp.title ?? "").isEmpty) ? nil : walkUp
    }
}

struct CrewDayWalkUpCard: View {
    let walk: CrewDayWalkUpDTO
    let visit: CrewDayVisitDTO

    private var when: String {
        guard let arrives = walk.arrivesText, !arrives.isEmpty else { return "" }
        let done = walk.doneByText.map { " and is done by \(Self.lower($0))" } ?? ""
        return "\(visit.day.crew?.name ?? "The crew") arrives \(Self.lower(arrives))\(done). "
    }

    /// "About 12:40 PM" goes on in a sentence.
    private static func lower(_ text: String) -> String {
        text.prefix(1).lowercased() + text.dropFirst()
    }

    var body: some View {
        Group {
            switch walk.state {
            case "price":
                CrewDayStateCard(
                    tone: "good",
                    title: visit.quote.flatMap { $0.isExact ? "A visit fits today for \(CrewDayMoney.text($0.totalCents))" : nil }
                        ?? visit.state.title,
                    words: "\(when)There's no visit until your card is held.",
                    deadline: visit.waitsForBank ? nil : visit.state.deadlineLine
                ) { EmptyView() }
            case "closed":
                CrewDayStateCard(
                    tone: "warn",
                    title: walk.title ?? "This visit can't be reserved any more",
                    words: "\(walk.text) You don't have a visit. Write to the crew below about another day."
                ) { EmptyView() }
            case "asking":
                CrewDayStateCard(
                    tone: "warn",
                    title: visit.state.title,
                    words: "\(visit.state.body) We stop after about 5 minutes."
                ) { EmptyView() }
            default:
                CrewDayStateCard(tone: "good", title: walk.title ?? visit.state.title, words: "\(when)\(visit.state.body)") {
                    if !walk.text.isEmpty { CrewDayWords(text: walk.text) }
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("crewDay.walkUp.\(walk.state)")
    }
}
