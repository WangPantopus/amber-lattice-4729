//
//  CrewDayRoute.swift
//  Pantopus
//
//  Crew Day's screens, and what each opens. The Place tab's stack, a Business Mode tab and a page opened over Today
//  (`PagesOver`) all show them, each with its own way to open the next one.
//

import SwiftUI

public enum CrewDayRoute: Hashable, Sendable {
    /// A street's invitation, by its code, and where the person really came from.
    case invitation(code: String, via: CrewDayVia? = nil)
    /// A household's own visit; `reviews` opens the reservation on it, right after a price was accepted.
    case visit(id: String, reviews: Bool = false)
    /// Your Crew Days.
    case mine
    /// "Ask for a day", of one crew or of any.
    case ask(businessId: String?, crewName: String?)
    /// A street's request: this person's own, one they joined, or one they could join.
    case request(id: String)
    /// The crews' offers to it, side by side.
    case offers(requestId: String)
    /// Reserving before a crew has said yes, opened on one offer or on none; and where that stands.
    case reservation(requestId: String, offerId: String? = nil)

    /// A crew's list, outside Business Mode.
    case crewList(businessId: String)
    /// One day for its crew; `homeId` opens beside it on a big screen.
    /// `opens` is what it was opened for.
    case crewDay(businessId: String, dayId: String, homeId: String? = nil, opens: CrewDayDayOpening? = nil)
    /// The coming days that still take homes, and how to fill them.
    case grow(businessId: String)
    /// One home, where a list and a home don't stand side by side. `opens` is what it was opened for; `hidesMoney` for somebody
    /// who works the route and doesn't run it.
    case crewHome(homeId: String, opens: CrewDayHomeOpening? = nil, hidesMoney: Bool = false)
    case newDay(businessId: String, start: CrewDayStart)
    case editDay(businessId: String, dayId: String)
    /// How finished days went, opened on one of them; and every dollar of one day.
    case results(businessId: String, dayId: String? = nil)
    case statement(businessId: String, dayId: String)
    /// A street chose this crew: is it really free?
    case calendarCheck(businessId: String, offerId: String)
    /// The crew's teams, vehicles and barriers, and each team's week.
    case season(businessId: String)
    case seasonMonth(businessId: String, monthId: String)
    case teams(businessId: String)
    case schedule(businessId: String)
    case calendars(businessId: String)
}

/// What a day's page is opened for: the sheet comes up with it, where it still applies.
public enum CrewDayDayOpening: Hashable, Sendable {
    case share, invite
}

/// How a household came to an invitation. It goes along with its first request, and no page says anything about it.
public enum CrewDayVia: String, Hashable, Sendable {
    /// The link or the card the crew shares, and the invitation a household passes on.
    case crew, neighbor
    /// From inside Pantopus: days near the home, a street that asked, an invitation of a crew that was here before, or the
    /// crew's own page.
    case nearby, request, invite, search

    /// The one mark of a link. Marks that contradict each other say nothing, one without a word among them included, and neither
    /// does a word we don't know.
    static func inLink(_ query: [URLQueryItem]?) -> CrewDayVia? {
        let marks = Set((query ?? []).filter { $0.name == "via" }.map { $0.value ?? "" })
        return marks.count == 1 ? marks.first.flatMap(CrewDayVia.init(rawValue:)) : nil
    }
}

/// What a home's page is opened for, from the route: the page comes up with it.
public enum CrewDayHomeOpening: String, Hashable, Sendable {
    case report, cantGetIn, newTime, release, extra, messages
    /// What was done before the work stopped, and damage that was there before.
    case stopReport, damage
}

/// What a new day starts from.
public enum CrewDayStart: Hashable, Sendable {
    case blank
    /// What is left of a day that already has a job.
    case remaining
    /// A street that asked.
    case request(id: String)
    case repeating(dayId: String)
    /// An offer to a street that asked: the same form, and no day until a home chooses it and the crew says yes.
    case offer(requestId: String)
}

/// What a Crew Day screen opens.
enum CrewDayExit: Hashable {
    case crewDay(CrewDayRoute)
    /// The same, in place of the screen that asks: the day a form just made.
    case replacing(CrewDayRoute)
    case invoice(id: String)
    /// A crew's page, by its username.
    case business(username: String)
    case addHome
    /// Business Mode's own screens a crew needs first.
    case publishPage(businessId: String)
    case payouts(businessId: String)

    /// The same place as a link, for a page that isn't in a stack of its own.
    var link: String? {
        switch self {
        case let .invoice(id): "/app/invoice/\(id)"
        case let .business(username): "/b/\(username)"
        case .addHome: "/app/homes"
        case let .publishPage(id): "/app/businesses/\(id)/page-editor"
        case let .payouts(id): "/app/businesses/\(id)/dashboard?tab=payments"
        case .crewDay, .replacing: nil
        }
    }
}

typealias CrewDayOpen = @MainActor (CrewDayExit) -> Void

extension CrewDayRoute {
    /// The screen of a person's own link; nil for a crew's, whose stack its business makes.
    init?(_ destination: DeepLinkRouter.Destination) {
        switch destination {
        case let .crewDayInvitation(code, via): self = .invitation(code: code, via: via)
        case let .crewDayVisit(id): self = .visit(id: id)
        case .crewDays: self = .mine
        case let .crewDayAsk(businessId): self = .ask(businessId: businessId, crewName: nil)
        default: return nil
        }
    }
}

extension HubRoute {
    /// Where a Crew Day screen's exit leads in a tab's own stack.
    static func crewDay(_ exit: CrewDayExit) -> HubRoute {
        switch exit {
        case let .crewDay(route), let .replacing(route): .crewDay(route)
        case let .invoice(id): .invoiceDetail(invoiceId: id)
        case let .business(username): .businessProfile(businessId: username)
        case .addHome: .addHome
        case let .publishPage(id): .editBusinessPage(businessId: id)
        case let .payouts(id): .businessPaymentsOwner(businessId: id)
        }
    }
}

extension HubTabRoot {
    /// A crew's day, at the home a notice names: beside the day on a big screen, over it on a phone.
    static func crewDayRoutes(_ businessId: String, _ dayId: String, _ homeId: String?) -> [HubRoute] {
        guard let homeId, !WideLayout.isBigScreen else {
            return [.crewDay(.crewDay(businessId: businessId, dayId: dayId, homeId: homeId))]
        }
        return [.crewDay(.crewDay(businessId: businessId, dayId: dayId)), .crewDay(.crewHome(homeId: homeId))]
    }
}

/// The screen of a route.
struct CrewDayScreen: View {
    let route: CrewDayRoute
    let onBack: @MainActor () -> Void
    let open: CrewDayOpen

    var body: some View {
        screen
            .background(Theme.Color.appBg)
            .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
            .navigationBarHiddenUnlessBesideList()
    }

    @ViewBuilder private var screen: some View {
        switch route {
        case let .invitation(code, via):
            CrewDayInvitationView(code: code, via: via, onBack: onBack, open: open)
        case let .visit(id, reviews):
            CrewDayVisitView(visitId: id, reviews: reviews, onBack: onBack, open: open)
                .id(CrewDayVisitIdentity(id))
        case .mine:
            CrewDaysMineView(onBack: onBack, open: open)
        case let .ask(businessId, crewName):
            CrewDayAskView(businessId: businessId, crewName: crewName, onBack: onBack, open: open)
        case let .request(id):
            CrewDayRequestView(requestId: id, onBack: onBack, open: open)
        case let .offers(requestId):
            CrewDayOffersView(requestId: requestId, onBack: onBack, open: open)
        case let .reservation(requestId, offerId):
            CrewDayReservationView(requestId: requestId, offerId: offerId, onBack: onBack, open: open)
        case let .crewList(businessId):
            VStack(spacing: Spacing.s0) {
                ContentDetailTopBar(title: "Crew Days", onBack: onBack, action: nil, scalesType: true)
                CrewDaysTabView(businessId: businessId, open: open)
            }
            .environment(\.mainButtonKind, .business)
        case let .crewDay(businessId, dayId, homeId, opens):
            CrewDayPageView(businessId: businessId, dayId: dayId, homeId: homeId, opens: opens, onBack: onBack, open: open)
                .environment(\.mainButtonKind, .business)
        case let .crewHome(homeId, opens, hidesMoney):
            CrewDayHomeView(homeId: homeId, opens: opens, hidesMoney: hidesMoney, onBack: onBack)
                .environment(\.mainButtonKind, .business)
        case let .newDay(businessId, start):
            CrewDayFormView(businessId: businessId, start: start, onBack: onBack, open: open)
                .environment(\.mainButtonKind, .business)
        case let .editDay(businessId, dayId):
            CrewDayFormView(businessId: businessId, editing: dayId, onBack: onBack, open: open)
                .environment(\.mainButtonKind, .business)
        case let .grow(businessId):
            CrewDayGrowView(businessId: businessId, onBack: onBack, open: open)
                .environment(\.mainButtonKind, .business)
        case let .results(businessId, dayId):
            CrewDayResultsView(businessId: businessId, dayId: dayId, onBack: onBack, open: open)
                .environment(\.mainButtonKind, .business)
        case let .statement(businessId, dayId):
            CrewDayStatementView(businessId: businessId, dayId: dayId, onBack: onBack, open: open)
                .environment(\.mainButtonKind, .business)
        case let .calendarCheck(businessId, offerId):
            CrewDayCalendarCheckView(businessId: businessId, offerId: offerId, onBack: onBack, open: open)
                .environment(\.mainButtonKind, .business)
        case let .season(businessId):
            CrewDaySeasonView(businessId: businessId, onBack: onBack, open: open)
                .id(businessId)
                .environment(\.mainButtonKind, .business)
        case let .seasonMonth(businessId, monthId):
            CrewDayMonthView(businessId: businessId, monthId: monthId, onBack: onBack)
                .id(route)
                .environment(\.mainButtonKind, .business)
        case let .teams(businessId):
            CrewDayTeamsView(businessId: businessId, onBack: onBack, open: open)
                .environment(\.mainButtonKind, .business)
        case let .calendars(businessId):
            CrewDayCalendarsView(businessId: businessId, onBack: onBack)
                .environment(\.mainButtonKind, .business)
        case let .schedule(businessId):
            CrewDayScheduleView(businessId: businessId, onBack: onBack, open: open)
                .environment(\.mainButtonKind, .business)
        }
    }
}

/// A Crew Day screen opened over a page (Today): what it opens goes over it in turn, and Back returns.
struct CrewDayOver: View {
    let route: CrewDayRoute
    let onBack: @MainActor () -> Void
    @Environment(PagesOver.self) private var pages: PagesOver?
    @Environment(RootTabModel.self) private var rootTabs: RootTabModel?
    /// What took this screen's place: a sent form gives way to the list it is on.
    @State private var replacement: CrewDayRoute?

    var body: some View {
        CrewDayScreen(route: replacement ?? route, onBack: onBack) { exit in
            switch exit {
            case let .crewDay(next): pages?.open(.crewDay(next))
            case let .replacing(next): replacement = next
            default: if let link = exit.link { PagesOver.open(link, over: pages, tabs: rootTabs) }
            }
        }
        .id(replacement ?? route)
    }
}

extension Notification.Name {
    /// A visit, a request or a day changed: the lists and Today read again.
    static let crewDaysChanged = Notification.Name("pantopus.crewDaysChanged")
}
