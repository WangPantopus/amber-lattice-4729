//
//  CrewDayPageParts.swift
//  Pantopus
//
//  The parts of a crew's day: the next stop, the route in its order, homes by what they need, the money, and the steps
//  about the whole day.
//

import SwiftUI

/// The home to go to next: how to get there and in, and the one step it is waiting for.
struct CrewDayNextStop: View {
    let home: CrewDayHomeDTO
    var title = "Next stop"
    let model: CrewDayPageModel
    /// Opens the home, for one of its steps or on its own.
    let onOpen: @MainActor (CrewDayHomeOpening?) -> Void
    @State private var minutes = 20

    /// One large step that changes as the visit goes: on our way, start, report.
    private var next: CrewDayActionDTO? {
        home.steps.first { $0.style == "primary" && CrewDayPageModel.steps.contains($0.key) }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            CrewDayBeside {
                Text(title)
                    .scaledFont(14, weight: .semibold)
                    .foregroundStyle(Theme.Color.business)
                    .frame(maxWidth: .infinity, alignment: .leading)
                CrewDayChip(text: home.state.label, tone: home.state.tone)
            }
            VStack(alignment: .leading, spacing: 2) {
                Text(home.shownName)
                    .scaledFont(22, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                if let details = home.details { CrewDayWords(text: details, isQuiet: true) }
            }
            CrewDayDue(home: home)
            CrewDayBeforePhoto(home: home)
            if let note = home.accessNote, !note.isEmpty { CrewDayAccessNote(text: note) }
            if let note = home.note, !note.isEmpty { CrewDayWords(text: "\u{201C}\(note)\u{201D}") }
            if next?.key == "on_the_way" {
                CrewDayArrivalPicker(minutes: $minutes, agreed: home.agreedUntilText)
            }
            if model.sheet == nil {
                CrewDayStepProblem(
                    text: model.problemAt == home.id ? model.problem : nil,
                    home: home,
                    code: model.problemCode,
                    next: model.problemNext
                ) {
                    onOpen($0 == "release" ? .release : .newTime)
                }
            }
            if let next {
                PrimaryButton(title: next.label, isLoading: model.busy == next.key, isEnabled: model.busy == nil) { await go(next) }
                    .controlSize(.large)
                    .accessibilityIdentifier("crewDay.next.\(next.key)")
            }
            if let here = home.actions.first(where: { $0.key == "here" }) {
                CrewDayIconButton(title: here.label, icon: .mapPin, isBusy: model.busy == here.key) {
                    Task { await model.tap(here.key, home: home.id) }
                }
                .disabled(model.busy != nil)
                .accessibilityIdentifier("crewDay.next.here")
            }
            CrewDayBeside(alignment: .center) {
                if let address = home.openAddress {
                    MapsAsk { ask in
                        CrewDayIconButton(title: "Directions", icon: .navigation) {
                            if model.nextStop == home { ask(.words(address.whole, byCar: true)) }
                        }
                        .accessibilityIdentifier("crewDay.next.directions")
                    }
                    .id(address)
                }
                CrewDayIconButton(title: "Open this home", icon: .home) { onOpen(nil) }
                    .accessibilityIdentifier("crewDay.next.open")
            }
            CrewDayProblemButton(home: home) {
                if model.nextStop == home { model.problemHome = home }
            }
        }
        .padding(Spacing.s4)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).stroke(Theme.Color.business, lineWidth: 2))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("crewDay.next")
    }

    private func go(_ next: CrewDayActionDTO) async {
        guard model.nextStop == home, self.next == next else { return }
        switch next.key {
        case "on_the_way": await model.atStop(next.key, CrewDayHomeModel.onTheWay(home: home.id, minutes: minutes), home: home.id)
        case "start": await model.startWork(home)
        case "access_restored": await model.tap(next.key, home: home.id)
        default: onOpen(.report)
        }
    }
}

/// When the work was started and by when its report is due, once the server names either.
struct CrewDayDue: View {
    let home: CrewDayHomeDTO

    var body: some View {
        if let started = home.startedText { CrewDayQuietLine(icon: .hammer, text: started) }
        if let due = home.reportByText {
            if home.reportLate {
                CrewDayQuietLine(icon: .alertCircle, text: due)
            } else {
                CrewDayQuietLine(icon: .clock, text: due)
            }
        }
    }
}

/// The stops of one date in their order, and the homes kept off it.
struct CrewDayRouteSection: View {
    let day: CrewDayDetailDTO
    let route: CrewDayDetailDTO.Route
    let model: CrewDayPageModel
    let chosen: String?
    let onOpen: @MainActor (CrewDayHomeDTO) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            CrewDayHeading(text: "Route")
            CrewDayWords(text: "\(route.done) of \(route.total) reported done", isQuiet: true)
            if day.routes.count > 1 {
                CrewDayPills(
                    choices: day.routes.map { ($0.date, "\($0.dateText) (\($0.total))") },
                    isOn: { $0 == route.date },
                    pick: { model.routeDate = $0 }
                )
            }
            ForEach(Array(route.stops.enumerated()), id: \.element.id) { index, home in
                CrewDayHomeRow(
                    home: home,
                    isChosen: home.id == chosen,
                    number: index + 1,
                    up: index > 0 ? mover(of: home, by: -1) : nil,
                    down: index < route.stops.count - 1 ? mover(of: home, by: 1) : nil
                ) { onOpen(home) }
            }
            if !route.offRoute.isEmpty {
                CrewDayWords(text: "Not on the route yet", isQuiet: true).padding(.top, Spacing.s2)
                ForEach(route.offRoute) { home in CrewDayHomeRow(home: home, isChosen: home.id == chosen) { onOpen(home) } }
            }
            if route.done < route.total {
                CrewDayIconButton(title: "Running late", icon: .clock) { model.open(.late) }
                    .accessibilityIdentifier("crewDay.day.late")
                CrewDayLateUnheard(model: model)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("crewDay.route")
    }

    private func mover(of home: CrewDayHomeDTO, by steps: Int) -> @MainActor () -> Void {
        { Task { @MainActor in await model.move(home, by: steps) } }
    }
}

struct CrewDayGroupSection: View {
    let group: CrewDayDetailDTO.Group
    /// The day's own date: a home that moved to another one says its own.
    let date: String
    let chosen: String?
    let onOpen: @MainActor (CrewDayHomeDTO) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            CrewDayHeading(text: "\(group.label) (\(group.homes.count))")
            ForEach(group.homes) { home in
                CrewDayHomeRow(home: home, isChosen: home.id == chosen, movedText: home.dateLine(than: date)) {
                    onOpen(home)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("crewDay.group.\(group.key)")
    }
}

/// One home in a list; a stop of the route has its number and can be moved.
struct CrewDayHomeRow: View {
    let home: CrewDayHomeDTO
    var isChosen = false
    var number: Int?
    /// For somebody who works the route and doesn't run it.
    var hidesMoney = false
    /// Its own date, where the day it belongs to has another.
    var movedText: String?
    var up: (@MainActor () -> Void)?
    var down: (@MainActor () -> Void)?
    let onOpen: @MainActor () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    /// Its price, unless the line under it already says it.
    private var facts: String {
        let price = hidesMoney ? nil : home.priceCents.map(CrewDayMoney.text).flatMap { home.state.line?.contains($0) == true ? nil : $0 }
        return [home.details, price].compactMap { $0 }.joined(separator: ", ")
    }

    var body: some View {
        HStack(spacing: Spacing.s1) {
            Button(action: onOpen) {
                HStack(alignment: .center, spacing: Spacing.s3) {
                    if let number, !typeSize.isAccessibilitySize {
                        Text("\(number)")
                            .font(.system(size: 14, weight: .bold))
                            .foregroundStyle(Theme.Color.business)
                            .frame(width: 28, height: 28)
                            .background(Circle().fill(Theme.Color.businessBg))
                            .accessibilityLabel("Stop \(number)")
                    }
                    VStack(alignment: .leading, spacing: 3) {
                        ViewThatFits(in: .horizontal) {
                            HStack(spacing: Spacing.s2) { names }
                            VStack(alignment: .leading, spacing: Spacing.s1) { names }
                        }
                        if !facts.isEmpty { Text(facts).scaledFont(13.5).foregroundStyle(Theme.Color.appTextSecondary) }
                        if let movedText { Text(movedText).scaledFont(13.5).foregroundStyle(Theme.Color.appTextStrong) }
                        if let about = home.aboutWhen { Text(about).scaledFont(13.5).foregroundStyle(Theme.Color.appTextSecondary) }
                        if let line = hidesMoney ? home.state.line?.forWorker : home.state.line {
                            Text(line).scaledFont(13.5).foregroundStyle(Theme.Color.appTextStrong)
                        }
                    }
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    if up == nil, down == nil {
                        Icon(.chevronRight, size: 18, color: Theme.Color.appTextMuted).accessibilityHidden(true)
                    }
                }
                .padding(Spacing.s3)
                .frame(minHeight: 56)
                .contentShape(Rectangle())
                .pointerRowHover()
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(isChosen ? [.isButton, .isSelected] : .isButton)
            .accessibilityIdentifier("crewDay.homeRow")
            if up != nil || down != nil {
                VStack(spacing: Spacing.s0) {
                    mover(.arrowUp, "up", up)
                    mover(.arrowDown, "down", down)
                }
                .padding(.trailing, Spacing.s1)
            }
        }
        .background(
            isChosen ? Theme.Color.businessBg : Theme.Color.appSurface,
            in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
        )
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(isChosen ? Theme.Color.business : Theme.Color.appBorder, lineWidth: 1)
        )
    }

    @ViewBuilder private var names: some View {
        Text(home.shownName).scaledFont(15.5, weight: .semibold).foregroundStyle(Theme.Color.appText)
        // The server still says "Working": what is finished and waits on this device is said first.
        if [.waiting, .needsYou].contains(CrewDayReports.shared.report(of: home.id)?.stage)
            || CrewDayReports.shared.stops.isUnconfirmed(home.id) {
            CrewDayChip(text: "Not sent", tone: "warn")
        } else {
            CrewDayChip(text: home.state.label, tone: home.state.tone)
        }
        if home.unread {
            Circle().fill(Theme.Color.businessSolid).frame(width: 9, height: 9).accessibilityLabel("New message")
        }
    }

    private func mover(_ icon: PantopusIcon, _ way: String, _ perform: (@MainActor () -> Void)?) -> some View {
        Button { perform?() } label: {
            Icon(icon, size: 17, color: perform == nil ? Theme.Color.appTextMuted.opacity(0.4) : Theme.Color.appTextSecondary)
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
                .pointerHighlight()
        }
        .buttonStyle(.plain)
        .disabled(perform == nil)
        .accessibilityLabel("Move \(home.shownName) \(way)")
    }
}

/// Red words on white, for what can't wait.
struct CrewDayProblemButton: View {
    let title: String
    var icon = PantopusIcon.alertTriangle
    let perform: @MainActor () -> Void

    init(title: String, icon: PantopusIcon = .alertTriangle, perform: @escaping @MainActor () -> Void) {
        self.title = title
        self.icon = icon
        self.perform = perform
    }

    /// "Stop work" once it has begun, in the server's words.
    init(home: CrewDayHomeDTO, perform: @escaping @MainActor () -> Void) {
        self.init(title: home.actions.first { $0.key == "stop" }?.label ?? "Problem", perform: perform)
    }

    var body: some View {
        Button(action: perform) {
            HStack(spacing: Spacing.s2) {
                Icon(icon, size: 17, color: Theme.Color.error)
                Text(title)
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(Theme.Color.error)
            }
            .padding(.horizontal, Spacing.s3)
            .padding(.vertical, 10)
            .frame(maxWidth: .infinity, minHeight: 46)
            .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.error, lineWidth: 1))
            .contentShape(Rectangle())
            .pointerLift(cornerRadius: Radii.lg)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("crewDay.next.problem")
    }
}

/// Projected, collected and paid out are three different things, and are never shown as one.
struct CrewDayMoneyCard: View {
    let money: CrewDayMoneyDTO
    let isOn: Bool
    let onStatement: @MainActor () -> Void

    private var real: [CrewDayRows.Row] {
        [
            ("Collected from homes", money.collectedCents), ("On its way to you", money.awaitingPayoutCents),
            ("Paid out to you", money.paidOutCents), ("In review", money.inReviewCents),
            ("Paused with support", money.pausedCents), ("Not on the route yet", money.offRouteCents),
            ("Refunded", money.refundedCents)
        ]
        .filter { $0.1 > 0 }
        .map { .init(label: $0.0, value: CrewDayMoney.text($0.1)) }
    }

    var body: some View {
        CrewDayPanel(title: "Projected for you", identifier: "crewDay.money") {
            if money.isWithoutSums {
                ForEach(unsaid, id: \.self) { CrewDayWords(text: $0) }
                if let moved = money.moved?.text { CrewDayWords(text: moved, isQuiet: true) }
                // What came in from the other homes is known all the same.
                if !real.isEmpty { CrewDayRows(rows: real) }
            } else {
                sums
            }
            CrewDayQuietButton(title: "See every dollar", perform: onStatement).accessibilityIdentifier("crewDay.money.statement")
        }
    }

    /// The homes that are in no sum, in the server's words.
    private var unsaid: [String] {
        [money.working?.text, money.waiting?.text].compactMap { $0 }
    }

    @ViewBuilder private var sums: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(CrewDayMoney.text(money.projectedNetCents))
                .scaledFont(32, weight: .bold)
                .monospacedDigit()
                .foregroundStyle(Theme.Color.appText)
                .wholePrice()
            // Counted as homes, and in no sum.
            let priced = CrewDayCount.homes(money.countedHomes)
            CrewDayWords(text: "\(priced) at agreed prices\(isOn ? "" : ", if the day goes ahead")", isQuiet: true)
            if money.stoppedHomes > 0 {
                CrewDayWords(
                    text: "Without \(CrewDayCount.homes(money.stoppedHomes)) where work stopped, until a price is agreed.",
                    isQuiet: true
                )
            }
        }
        .accessibilityElement(children: .combine)
        CrewDayRows(
            rows: [.init(label: "Homes pay", value: CrewDayMoney.text(money.customerTotalCents))]
                + CrewDayFees.rows(money) + CrewDayRows.Row.collectedTax(money.taxWithheldCents)
        )
        // Each rate in the server's words: who pays the card's fee goes with it.
        ForEach(money.rates, id: \.self) { CrewDayWords(text: $0.text, isQuiet: true) }
        ForEach([money.moved?.text].compactMap { $0 } + unsaid, id: \.self) { CrewDayWords(text: $0, isQuiet: true) }
        // Money that is being worked out, or waits for a bank, was paid: nothing says then that homes still have to.
        if !real.isEmpty || unsaid.isEmpty {
            Divider().overlay(Theme.Color.appBorder)
            if real.isEmpty {
                CrewDayWords(text: "Homes pay after the work is done and reviewed.", isQuiet: true)
            } else {
                CrewDayRows(rows: real)
            }
        }
    }
}

extension CrewDayMoneyDTO {
    /// A called-off day still shows what was paid, paused or given back on it.
    var hasMoved: Bool {
        if projectedNetCents != 0 || working != nil || waiting != nil { return true }
        return [collectedCents, awaitingPayoutCents, paidOutCents, inReviewCents, pausedCents, refundedCents].contains { $0 > 0 }
    }
}

/// What isn't the crew's, never the card's fee under Pantopus's name.
private enum CrewDayFees {
    static func rows(_ money: CrewDayMoneyDTO) -> [CrewDayRows.Row] {
        // One percent isn't true for homes that pay different rates, and before the first home nobody knows which it will be.
        let rate = money.homes > 0 && money.feePct > 0 && !money.feeMixed ? " (\(money.feePct.formatted())% before tax)" : ""
        if let commission = money.commissionCents, let card = money.cardFeeCents {
            let own = CrewDayRows.Row(label: "Pantopus fee\(rate)", value: CrewDayMoney.text(-commission))
            return card > 0 ? [own, .init(label: "Card fees", value: CrewDayMoney.text(-card))] : [own]
        }
        // Added up by the server. Only from homes that Pantopus brought is all of it Pantopus's, which pays for the card there.
        let isPantopusOnly = !money.rates.isEmpty && money.rates.allSatisfy { $0.basis == "pantopus" }
        let label = isPantopusOnly || money.feeCents == 0 ? "Pantopus fee\(rate)" : "Pantopus fee and card fees"
        return [.init(label: label, value: CrewDayMoney.text(-money.feeCents))]
    }
}

extension CrewDayDetailDTO {
    /// Only a server from before `confirm_with` used the spots taken. A null or unreadable count is never consent.
    var confirmHomes: Int? {
        guard !hasTripConditions, canEdit, can.confirmEarly, status == "open", !offer.confirmed else { return nil }
        guard !usesLegacyCount || !editableFields.contains("worth") else { return nil }
        guard let count = usesLegacyCount ? card.committed : confirmWith?.homes, count > 0 else { return nil }
        return count
    }

    /// Homes that asked to hear again can be invited, while the day takes new ones and a spot is free.
    var takesPastCustomers: Bool {
        pastCustomers > 0 && status == "open" && card.committed < capacity && paidRoutes?.closedText == nil
    }
}

/// What the crew can do about the whole day.
struct CrewDayDaySteps: View {
    let day: CrewDayDetailDTO
    let model: CrewDayPageModel
    let open: CrewDayOpen

    var body: some View {
        VStack(spacing: Spacing.s2) {
            if day.can.messageAll { button("Message every home", .messageSquare, "message") { model.open(.message) } }
            if day.can.move || day.lacksRainDate {
                button(day.onlyRainDate.map { "Move to \($0.dateText)" } ?? "Move for rain", .cloudRain, "move") { model.open(.move) }
            }
            if day.canEdit {
                button("Who works this route", .users, "team") {
                    model.open(.team)
                    Task { await model.readTeam() }
                }
            }
            if day.canEdit, day.takesPastCustomers {
                button("Invite past customers nearby", .userPlus, "past") { model.open(.past) }
            }
            if day.can.repeat {
                button("Repeat this route", .repeat2, "repeat") {
                    open(.crewDay(.newDay(businessId: model.businessId, start: .repeating(dayId: day.id))))
                }
            }
            if day.can.cancel {
                CrewDayQuietButton(title: "Call off this day") { model.open(.cancel) }
                    .accessibilityIdentifier("crewDay.day.cancel")
            }
        }
    }

    private func button(_ title: String, _ icon: PantopusIcon, _ name: String, _ perform: @escaping @MainActor () -> Void) -> some View {
        CrewDayIconButton(title: title, icon: icon, perform: perform).accessibilityIdentifier("crewDay.day.\(name)")
    }
}
