//
//  CrewDayRoutePage.swift
//  Pantopus
//
//  "My route": the day for somebody who works it and doesn't run it. One stop at a time, what to do there and what to do when
//  it can't be done; never a price, a share or who booked. Big controls: it is used outside, with gloves on.
//

import SwiftUI

struct CrewDayRouteSections: View {
    let day: CrewDayDetailDTO
    let model: CrewDayPageModel
    let chosen: String?
    let onOpen: @MainActor (CrewDayHomeDTO, CrewDayHomeOpening?) -> Void

    private var stops: [CrewDayHomeDTO] {
        model.route?.stops ?? []
    }

    var body: some View {
        header.crewDaySection(.leading, 0)
        if CrewDayKeptReports.any(dayId: day.id) { CrewDayKeptReports(dayId: day.id).crewDaySection(.leading, 1) }
        if day.onRoute == false {
            CrewDayStateCard(
                tone: "neutral",
                title: "You're not on this route",
                words: "Addresses and access instructions are closed on your phone. There is nothing you need to do."
            )
            .crewDaySection(.leading, 2)
        } else if !model.isOnDay {
            ahead.crewDaySection(.leading, 2)
        } else if let next = model.nextStop {
            CrewDayNextStop(home: next, title: place(of: next), model: model) { onOpen(next, $0) }
                .id("\(next.id) \(next.state.label)")
                .crewDaySection(.leading, 2)
            doHere.crewDaySection(.trailing, 3)
            CrewDayCantNow(home: next, model: model) { onOpen(next, $0) }.crewDaySection(.trailing, 4)
        } else if let route = model.route, route.total > 0, route.done == route.total {
            CrewDayStateCard(
                tone: "good",
                title: route.total == 1 ? "Your stop is done" : "All \(route.total) stops are done",
                words: "The households have your reports. Thanks."
            )
            .crewDaySection(.leading, 2)
        } else {
            CrewDayStateCard(tone: day.card.state.tone, title: day.card.state.title, words: day.card.state.body).crewDaySection(.leading, 2)
        }
        if model.isOnDay, day.onRoute != false { others }
    }

    // MARK: Its parts

    private var header: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            Text(model.route?.dateText ?? day.offer.dateText)
                .scaledFont(24, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            CrewDayWords(
                text: [day.offer.title, stops.isEmpty ? nil : stops.count == 1 ? "1 stop" : "\(stops.count) stops", day.offer.windowText]
                    .compactMap { $0 }.joined(separator: ", "),
                isQuiet: true
            )
            if day.routes.count > 1 {
                CrewDayPills(
                    choices: day.routes.map { ($0.date, "\($0.dateText) (\($0.total))") },
                    isOn: { $0 == model.route?.date },
                    pick: { model.routeDate = $0 }
                )
            }
        }
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// Before the addresses open: where, what and when they do.
    private var ahead: some View {
        CrewDayPanel(title: "What's ahead", identifier: "crewDay.route.ahead") {
            CrewDayRows(rows: [
                .init(label: "Where", value: "\(day.offer.streetLabel), \(day.offer.city)"),
                .init(label: "Work", value: day.offer.serviceLabel),
                .init(label: "Homes", value: "\(day.card.committed)")
            ])
            CrewDayChecks(items: day.offer.included)
            CrewDayQuietLine(
                icon: .mapPin,
                text: stops.compactMap(\.opensText).first.map { "Addresses and access instructions: \($0)." }
                    ?? "Addresses and access instructions open at 5 PM the evening before."
            )
        }
    }

    private var doHere: some View {
        CrewDayPanel(title: "Do here", identifier: "crewDay.route.doHere") {
            CrewDayChecks(items: day.offer.included)
            if !day.offer.excluded.isEmpty {
                CrewDayLabelled(label: "Not included:", text: day.offer.excluded.joined(separator: ". ") + ".")
            }
        }
    }

    private func place(of home: CrewDayHomeDTO) -> String {
        guard let index = stops.firstIndex(where: { $0.id == home.id }) else { return "Next stop" }
        return "Stop \(index + 1) of \(stops.count)"
    }

    /// The stops after this one, then those behind.
    @ViewBuilder private var others: some View {
        let next = model.nextStop?.id
        let numbered = Array(stops.enumerated()).filter { $0.element.id != next }
        let done = numbered.filter { $0.element.state.group == "reported" }
        let open = numbered.filter { $0.element.state.group != "reported" }
        // Finished, with the report still on this phone: behind the worker, and not yet with the household.
        let unsent = open.filter { CrewDayReports.shared.report(of: $0.element.id)?.stage == .waiting }
        let left = open.filter { stop in !unsent.contains { $0.element.id == stop.element.id } }
        if !left.isEmpty { list("After this", left).crewDaySection(.trailing, 5) }
        if !unsent.isEmpty { list("Finished, not sent yet", unsent).crewDaySection(.trailing, 6) }
        if !done.isEmpty { list("Done", done).crewDaySection(.trailing, 7) }
        if let off = model.route?.offRoute, !off.isEmpty {
            list("Not today", off.map { (-1, $0) }).crewDaySection(.trailing, 8)
        }
        if let route = model.route, route.done < route.total {
            CrewDayIconButton(title: "Running late", icon: .clock) { model.open(.late) }
                .accessibilityIdentifier("crewDay.day.late")
                .crewDaySection(.trailing, 9)
        }
    }

    private func list(_ title: String, _ homes: [(offset: Int, element: CrewDayHomeDTO)]) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            CrewDayHeading(text: title)
            ForEach(homes, id: \.element.id) { index, home in
                CrewDayHomeRow(
                    home: home,
                    isChosen: home.id == chosen,
                    number: index < 0 ? nil : index + 1,
                    hidesMoney: true
                ) { onOpen(home, nil) }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("crewDay.route")
    }
}

/// When the stop can't be done as planned, or something was there before: what a worker needs then, as large as the main step.
struct CrewDayCantNow: View {
    let home: CrewDayHomeDTO
    let model: CrewDayPageModel
    let onOpen: @MainActor (CrewDayHomeOpening) -> Void

    private func action(_ key: String) -> CrewDayActionDTO? {
        home.actions.first { $0.key == key }
    }

    private var title: String {
        if action("cant_get_in") != nil { return "Can't do it right now?" }
        return home.offers("stop") ? "Something else?" : "Need them?"
    }

    var body: some View {
        CrewDayPanel(title: title, identifier: "crewDay.route.cantNow") {
            if let blocks = action("cant_get_in") {
                CrewDayIconButton(title: blocks.label, icon: .lock) { onOpen(.cantGetIn) }
                    .accessibilityIdentifier("crewDay.next.cantGetIn")
            }
            // The next home is often next door: nobody has to say first that they are on the way.
            if let start = action("start"), start.style != "primary" {
                CrewDayIconButton(title: "Already here? Start work", icon: .hammer, isBusy: model.busy == start.key) {
                    Task { await model.atStop(start.key, CrewDayCrewEndpoints.start(home: home.id)) }
                }
                .disabled(model.busy != nil)
                .accessibilityIdentifier("crewDay.next.alreadyHere")
            }
            if let skip = action("skip") {
                CrewDayIconButton(title: skip.label, icon: .skipForward, isBusy: model.busy == skip.key) {
                    Task { await model.tap(skip.key, home: home.id) }
                }
                .disabled(model.busy != nil)
                .accessibilityIdentifier("crewDay.next.skip")
            }
            CrewDayIconButton(title: "Message this home", icon: .messageCircle) { onOpen(.messages) }
                .accessibilityIdentifier("crewDay.next.message")
            if home.offers("stop") {
                CrewDayIconButton(title: "Damage that was already here", icon: .alertCircle) { onOpen(.damage) }
                    .accessibilityIdentifier("crewDay.next.damage")
            }
        }
    }
}

/// "What's the problem?": the way to each thing that can be done about it. Danger comes first, and never waits for the app.
struct CrewDayProblemSheet: View {
    let home: CrewDayHomeDTO
    let onClose: @MainActor () -> Void
    let onPick: @MainActor (CrewDayHomeOpening) -> Void
    @Environment(\.openURL) private var openURL

    private struct Way: Identifiable {
        /// The server's action it stands for; messages need none.
        let key: String
        let opening: CrewDayHomeOpening
        var title = ""
        var line: String?
        let icon: PantopusIcon

        var id: String {
            key
        }
    }

    private static let known = [
        Way(key: "cant_get_in", opening: .cantGetIn, line: "We ask the household. Only they see it.", icon: .lock),
        Way(key: "new_time", opening: .newTime, line: "They pick it, or cancel free.", icon: .calendar),
        Way(key: "extra", opening: .extra, line: "Wait for their yes before you start it.", icon: .plus),
        Way(key: "extra_note", opening: .extra, line: "Your manager sends the price.", icon: .plus)
    ]

    /// What the server offers for this home now, in its own words.
    private var ways: [Way] {
        Self.known.compactMap { way in
            guard let action = home.actions.first(where: { $0.key == way.key }) else { return nil }
            var way = way
            way.title = action.label
            return way
        } + [Way(key: "messages", opening: .messages, title: "Message this home", icon: .messageCircle)]
    }

    var body: some View {
        CrewDaySheet(title: "What's the problem?", line: home.shownName, closes: "Close", detents: [.large], onClose: onClose) {
            CrewDayPanel {
                HStack(alignment: .top, spacing: Spacing.s2) {
                    Icon(.siren, size: 20, color: Theme.Color.error).accessibilityHidden(true)
                    CrewDayWords(text: "If anyone is hurt or in danger, stop and call 911 first. Then tell your manager.")
                }
                .accessibilityElement(children: .combine)
                CrewDayIconButton(title: "Call 911", icon: .phone) {
                    if let url = URL(string: "tel:911") { openURL(url) }
                }
                .accessibilityIdentifier("crewDay.problem.911")
            }
            VStack(spacing: Spacing.s2) {
                ForEach(ways) { way in
                    CrewDayRowButton(
                        icon: way.icon,
                        identifier: "crewDay.problem.\(way.opening.rawValue)",
                        onOpen: { onPick(way.opening) },
                        content: {
                            Text(way.title).scaledFont(15.5, weight: .semibold).foregroundStyle(Theme.Color.appText)
                            if let line = way.line { Text(line).scaledFont(13.5).foregroundStyle(Theme.Color.appTextSecondary) }
                        }
                    )
                }
            }
        }
        .environment(\.mainButtonKind, .business)
    }
}
