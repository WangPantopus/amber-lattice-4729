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
        header.id(CrewDayPageView.top).crewDaySection(.leading, 0)
        if CrewDayKeptReports.any(dayId: day.id, homes: stops) {
            CrewDayKeptReports(dayId: day.id, homes: stops).crewDaySection(.leading, 1)
        }
        if day.onRoute != false {
            if !model.needAnotherDay.isEmpty {
                CrewDayLateHomes(words: model.late?.text, homes: model.needAnotherDay) { onOpen($0, $1) }.crewDaySection(.leading, 1)
            }
            ForEach(model.stopped) { home in
                CrewDayStoppedStop(home: home, model: model) { onOpen(home, $0) }.crewDaySection(.leading, 1)
            }
            if model.sheet == nil, let words = model.problemElsewhere { CrewDayProblemNote(text: words).crewDaySection(.leading, 1) }
        }
        if day.onRoute == false {
            CrewDayStateCard(
                tone: "neutral",
                title: "You're not on this route",
                // A stop or a report that is still on its way stands above, with what to do about it.
                words: "Addresses and access instructions are closed for you now."
                    + (CrewDayKeptReports.any(dayId: day.id, homes: stops) ? "" : " There is nothing you need to do.")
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
            finished(route.total).crewDaySection(.leading, 2)
        } else {
            CrewDayStateCard(tone: day.card.state.tone, title: day.card.state.title, words: day.card.state.body).crewDaySection(.leading, 2)
        }
        if model.isOnDay, day.onRoute != false { others }
        if let note = day.addressNoteText { CrewDayQuietLine(icon: .info, text: note).crewDaySection(.trailing, 10) }
    }

    // MARK: Its parts

    /// Every report is with its home. A visit the crew agreed to come back for is still owed, and is said here.
    private func finished(_ total: Int) -> some View {
        let back = stops.filter { ["done", "paid"].contains($0.status) && $0.state.group == "ready" }
        var title = total == 1 ? "Your stop is done" : "All \(total) stops are done"
        var words = "The households have your reports. Thanks."
        if let first = back.first {
            title = total == 1 ? "Your report is in" : "All \(total) reports are in"
            words = back.count == 1 ? "Return to \(place(of: first))." : "Return to \(back.count) homes."
        }
        return CrewDayStateCard(tone: back.isEmpty ? "good" : "warn", title: title, words: words)
    }

    /// Nobody who isn't on the route reads how many homes it has.
    private var count: String? {
        guard day.onRoute != false, !stops.isEmpty else { return nil }
        return stops.count == 1 ? "1 stop" : "\(stops.count) stops"
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            Text(model.route?.dateText ?? day.offer.dateText)
                .scaledFont(24, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            CrewDayWords(
                text: [day.offer.title, count, day.offer.windowText]
                    .compactMap { $0 }.joined(separator: ", "),
                isQuiet: true
            )
            if day.onRoute != false, day.routes.count > 1 {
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
        // Stopped ones stand above, with what they wait for.
        let numbered = Array(stops.enumerated()).filter { $0.element.id != next && !$0.element.isStopped }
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
        if let time = model.route?.timeLeft {
            CrewDayRouteTime(
                time: time,
                dateText: day.routes.count > 1 ? model.route?.dateText : nil,
                takesHomes: day.takesHomes,
                showsCards: false
            )
            .crewDaySection(.trailing, 9)
        }
        if let route = model.route, route.done < route.total {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                CrewDayIconButton(title: "Running late", icon: .clock) { model.open(.late) }
                    .accessibilityIdentifier("crewDay.day.late")
                CrewDayLateUnheard(model: model)
            }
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

    private func action(_ keys: String...) -> CrewDayActionDTO? {
        home.actions.first { keys.contains($0.key) }
    }

    /// While the work goes on "Stop work" is only for stopping, so extra work is asked for here.
    private var extra: CrewDayActionDTO? {
        home.isStarted ? action("extra", "extra_note") : nil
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
                    Task { await model.startWork(home) }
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
            CrewDayCallManager(dayId: model.dayId)
            if home.offers("stop") {
                CrewDayIconButton(title: "Damage that was already here", icon: .alertCircle) { onOpen(.damage) }
                    .accessibilityIdentifier("crewDay.next.damage")
            }
            if let extra {
                CrewDayIconButton(title: extra.label, icon: .pencil) { onOpen(.extra) }
                    .accessibilityIdentifier("crewDay.next.extra")
            }
        }
    }
}

/// A home whose work stopped, on the day's page: what it waits for, and what is still to say about it.
struct CrewDayStoppedStop: View {
    let home: CrewDayHomeDTO
    let model: CrewDayPageModel
    let onOpen: @MainActor (CrewDayHomeOpening?) -> Void

    /// After an accident nothing asks for a form as if it were the next thing to do.
    private func steps(_ stop: CrewDayStopDTO) -> [CrewDayActionDTO] {
        home.actions.filter { ["stop_report", "resume"].contains($0.key) }.map { action in
            var action = action
            if stop.waits { action.style = "secondary" }
            return action
        }
    }

    var body: some View {
        if let stop = home.stop {
            CrewDayStoppedWork(stop: stop, dayId: model.dayId, place: home.shownName) {
                ForEach(steps(stop)) { action in
                    CrewDayActionButton(action: action, busy: model.busy) {
                        if action.key == "resume" {
                            Task { await model.tap(action.key, home: home.id) }
                        } else {
                            onOpen(.stopReport)
                        }
                    }
                }
                CrewDayQuietButton(title: "Open this home") { onOpen(nil) }.accessibilityIdentifier("crewDay.stopped.open")
            }
        }
    }
}

extension String {
    /// For somebody who only works the route: never a sum, nor a sentence about a household's card. What else it says stays.
    var forWorker: String? {
        if contains("$") { return nil }
        let parts = components(separatedBy: ". ").filter { part in
            !["card hold", "their card", "its card", "its bank"].contains { part.localizedCaseInsensitiveContains($0) }
        }
        let rest = parts.joined(separator: ". ")
        if rest.isEmpty { return nil }
        return rest.hasSuffix(".") || !hasSuffix(".") ? rest : rest + "."
    }
}
