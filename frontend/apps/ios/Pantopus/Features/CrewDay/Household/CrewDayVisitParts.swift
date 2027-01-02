//
//  CrewDayVisitParts.swift
//  Pantopus
//
//  The parts a visit is shown with: its price, the work as the crew sent it, what was agreed, what was paid, a report, and
//  sharing the public invitation.
//

import SwiftUI

/// A price as it is shown everywhere: its lines, then the total.
enum CrewDayPriceRows {
    /// Every line holds its own tax, as the crew's list does, so a price reads the same wherever it stands; the total says how
    /// much of it is tax.
    static func rows(lines: [(label: String, cents: Int?)], total: Int, tax: Int) -> [CrewDayRows.Row] {
        let under = tax > 0 ? "Includes \(CrewDayMoney.text(tax)) sales tax" : nil
        return lines.map { .init(label: $0.label, value: $0.cents.map(CrewDayMoney.text) ?? "") }
            + [.init(label: "Total", value: CrewDayMoney.text(total), isStrong: true, under: under)]
    }

    /// What was ordered stands small under the price before tax where the tax comes on top. No amount while a part isn't known.
    static func rows(of price: some CrewDayPriced, items: [CrewDayLineDTO]) -> [CrewDayRows.Row] {
        guard price.addsTax else {
            return rows(lines: items.map { ($0.label, $0.priceCents) }, total: price.totalCents, tax: price.taxCents)
        }
        return onTop(price, work: items.map(\.label))
    }

    static func onTop(_ price: some CrewDayPriced, work: [String]) -> [CrewDayRows.Row] {
        guard price.isExact, let before = price.beforeTaxCents else { return [] }
        let work = work.filter { !$0.isEmpty }.joined(separator: ", ")
        return [
            .init(label: "Price before tax", value: CrewDayMoney.text(before, hasCents: true), under: work.isEmpty ? nil : work),
            .init(label: "Sales tax", value: CrewDayMoney.text(price.taxCents, hasCents: true)),
            .init(label: "Total", value: CrewDayMoney.text(price.totalCents, hasCents: true), isStrong: true)
        ]
    }

    /// The visit's home and price as offered or agreed, and the card once there is one.
    static func rows(of visit: CrewDayVisitDTO) -> [CrewDayRows.Row] {
        var rows: [CrewDayRows.Row] = []
        if let address = visit.address { rows.append(.init(label: "Your home", value: address.short)) }
        rows += visit.quote.map { self.rows(of: $0, items: $0.items) } ?? visit.agreement.map { self.rows(of: $0, items: $0.items) } ?? []
        if let agreement = visit.agreement {
            // The bank shows each part by itself. One line says so while they stand alike.
            let isOneState = Set(agreement.holds.map(\.stateText)).count == 1
            let amounts = agreement.holds.map { CrewDayMoney.text($0.amountCents) }.formatted(.list(type: .and))
            let apart = agreement.holds.count > 1 && isOneState ? "Your bank shows \(amounts)" : nil
            rows.append(.init(label: agreement.cardText, value: agreement.cardStatus, under: apart))
            // An extra has a hold of its own beside the first, which it never touches.
            if agreement.holds.count > 1, !isOneState {
                rows += agreement.holds.map { .init(label: $0.label, value: CrewDayMoney.text($0.amountCents), under: $0.stateText) }
            }
        }
        return rows
    }
}

/// The finished work as the crew sent it.
struct CrewDayWorkPanel: View {
    let work: CrewDayVisitDTO.Work
    let crew: String

    var body: some View {
        CrewDayPanel(title: "What \(crew) sent", identifier: "crewDay.work") {
            CrewDayPhotoGrid(photos: work.photos, label: "Photo of the work", leads: true)
            CrewDayShownProof(photos: work.photos, proof: work.proof, note: work.proofNote)
            if let summary = work.summary { CrewDayWords(text: summary) }
            if let received = work.receivedText { CrewDayQuietLine(icon: .clock, text: received) }
        }
    }
}

/// What the work is compared with: what was included, and the price agreed for it.
struct CrewDayAgreedPanel: View {
    let visit: CrewDayVisitDTO

    var body: some View {
        CrewDayPanel(title: "What you agreed", identifier: "crewDay.price") {
            CrewDayChecks(items: visit.day.included)
            if let scope = visit.agreement?.scope, !scope.isEmpty { CrewDayWords(text: scope) }
            CrewDayRows(rows: CrewDayPriceRows.rows(of: visit))
            if let credit = visit.credit { CrewDayCreditNotice(credit: credit) }
        }
    }
}

/// What was paid, to whom and for what, with its receipt.
struct CrewDayPaidPanel<Buttons: View>: View {
    let visit: CrewDayVisitDTO
    /// Which card paid, where another one was given after it: never just "Paid" then.
    let firstPaid: String?
    @ViewBuilder let buttons: () -> Buttons

    private var rows: [CrewDayRows.Row] {
        guard let agreement = visit.agreement else { return [] }
        var rows: [CrewDayRows.Row] = []
        if let address = visit.address { rows.append(.init(label: "Home", value: address.short)) }
        rows.append(.init(label: "Visit", value: visit.visit.text))
        rows += CrewDayPriceRows.rows(of: agreement, items: agreement.items)
        rows.append(.init(label: "Paid with", value: agreement.cardText))
        return rows
    }

    private var paid: String? {
        visit.agreement?.knownTotalCents.map(CrewDayMoney.text)
    }

    /// The payment's own words, while a problem's stand over the page.
    private var isProblem: Bool {
        !["paid", "refunded"].contains(visit.state.key)
    }

    var body: some View {
        let state = visit.state
        CrewDayPanel(identifier: "crewDay.paid") {
            VStack(alignment: .leading, spacing: Spacing.s1) {
                HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
                    Icon(.checkCircle, size: 20, color: isProblem ? Theme.Color.appTextSecondary : CrewDayTone.ink(state.tone))
                        .accessibilityHidden(true)
                    Text(isProblem ? ["Paid", paid].compactMap { $0 }.joined(separator: " ") : state.title)
                        .scaledFont(24, weight: .bold)
                        .foregroundStyle(Theme.Color.appText)
                        .accessibilityAddTraits(.isHeader)
                }
                Text([visit.day.title, visit.day.crew.map { "by \($0.name)" }].compactMap { $0 }.joined(separator: " "))
                    .scaledFont(15.5, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                if !isProblem { CrewDayWords(text: state.body, isQuiet: true) }
                if let firstPaid { CrewDayWords(text: firstPaid).accessibilityIdentifier("crewDay.paid.first") }
            }
            .fixedSize(horizontal: false, vertical: true)
            CrewDayRows(rows: rows)
            if let credit = visit.credit { CrewDayCreditNotice(credit: credit) }
            buttons()
        }
    }
}

/// The server's sentence beside a tap that asks the card anew: the sum, the card and what became of the earlier hold.
struct CrewDayPayWords: View {
    let pay: CrewDayPayDTO
    /// The bank has the approval already. Only what is shown changes: a yes is compared with the server's own words.
    var isApproved = false

    private var words: String {
        let asks = " Your bank will ask you to approve it."
        guard isApproved, pay.text.hasSuffix(asks) else { return pay.text }
        return "\(pay.text.dropLast(asks.count)) This may take your payment of \(CrewDayMoney.text(pay.totalCents)) now."
    }

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
            Icon(.creditCard, size: 15, color: Theme.Color.appText).accessibilityHidden(true)
            CrewDayWords(text: words)
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("crewDay.pay.text")
    }
}

extension CrewDayVisitModel {
    /// The tap isn't over, but its bank has answered for it, and nothing is charged while the report is open. Extra work may have
    /// been paid with the same tap, so this is said of the visit itself alone.
    var hasBankAnswered: Bool {
        guard let unsure, unsure.bankAnswered == true, !unsure.isOver, !unsure.needsCardStatus else { return false }
        return visit?.problem?.status == "open"
    }
}

/// Nobody knows yet whether it went through: it is looked up before anything can be pressed again.
struct CrewDayUnsurePanel: View {
    let model: CrewDayVisitModel

    var body: some View {
        if let unsure = model.unsure {
            CrewDayStateCard(
                tone: "warn",
                title: model.hasBankAnswered ? "Your bank has answered" : unsure.title,
                words: model.hasBankAnswered ? "Nothing was taken for the visit itself. Your bank may still show a hold."
                    : unsure.saying(model.pendingWords)
            ) {
                let isLooking = model.busy == "check"
                if let cents = model.finishCents {
                    CrewDayWords(text: unsure.finishLine(cents)).accessibilityIdentifier("crewDay.unsure.finishLine")
                    PrimaryButton(title: unsure.finishTitle, isLoading: isLooking, isEnabled: model.isFree) { await model.checkPayment() }
                        .accessibilityIdentifier("crewDay.unsure.finish")
                } else {
                    GhostButton(title: "Check again", isLoading: isLooking, isEnabled: model.isFree) { await model.checkPayment() }
                        .accessibilityIdentifier("crewDay.unsure.check")
                }
                if unsure.leavesOtherCard, model.visit?.mayChangeCard == true {
                    CrewDayIconButton(title: "Use another card", icon: .creditCard) { model.open(.card) }
                        .disabled(!model.isFree)
                        .accessibilityIdentifier("crewDay.unsure.anotherCard")
                }
            }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("crewDay.unsure")
        }
    }
}

/// A payment that waits for its household: the first thing on the page to do.
struct CrewDayPayPanel: View {
    let pay: CrewDayPayDTO
    let model: CrewDayVisitModel

    var body: some View {
        let isFree = model.isFree
        CrewDayPanel(identifier: "crewDay.pay") {
            CrewDayPayWords(pay: pay, isApproved: model.visit?.paymentApproved == true)
            if model.sheet == nil { CrewDayProblemNote(text: model.problem) }
            PrimaryButton(title: pay.button, isLoading: model.busy == "pay", isEnabled: isFree) { await model.pay(pay) }
                .accessibilityIdentifier("crewDay.pay.button")
            if model.visit?.mayChangeCard == true {
                CrewDayIconButton(title: "Use another card", icon: .creditCard) { model.open(.card) }
                    .disabled(!isFree)
                    .accessibilityIdentifier("crewDay.pay.anotherCard")
            }
        }
    }
}

/// What the household reported, and what came of it.
struct CrewDayReportPanel: View {
    let problem: CrewDayProblemDTO

    var body: some View {
        // One press pauses the charge, and a late report opens a case by itself: where the household said nothing, nothing
        // is put into its mouth, while it is open or after.
        let saidNothing = problem.saysNothing
        CrewDayPanel(title: saidNothing && problem.status != "open" ? "How it ended" : "Your report", identifier: "crewDay.report") {
            if saidNothing, problem.status == "open" {
                CrewDayWords(text: "Say what's wrong, so the crew can put it right.")
            } else if !saidNothing {
                Text(problem.kindLabel).scaledFont(14.5, weight: .semibold).foregroundStyle(Theme.Color.appText)
                if let note = problem.note { CrewDayWords(text: note) }
            }
            CrewDayPhotoGrid(photos: problem.photos, label: "Photo from your report")
            if let outcome = problem.outcomeText, !outcome.isEmpty {
                CrewDayWords(text: outcome)
                    .padding(Spacing.s3)
                    .background(Theme.Color.appSurfaceSunken, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                    .accessibilityIdentifier("crewDay.report.outcome")
            }
        }
    }
}

/// Only the public invitation is ever shared: never a private price, an address or who has booked.
struct CrewDayShareButton: View {
    let offer: CrewDayOfferDTO
    var isMain = false
    var title = "Share with a neighbor"
    @State private var isSharing = false

    var body: some View {
        Group {
            if isMain {
                PrimaryButton(title: title) { isSharing = true }
            } else {
                CrewDayIconButton(title: title, icon: .share) { isSharing = true }
            }
        }
        .systemShareSheet(isPresented: $isSharing) { Self.items(offer) }
        .accessibilityIdentifier("crewDay.share")
    }

    static func items(_ offer: CrewDayOfferDTO) -> [Any] {
        let words = "\(offer.title), \(offer.dateText), \(offer.windowText). See what's included and check a price for your home."
        return URL(string: offer.shareUrl).map { [words, $0] } ?? [words]
    }
}

/// The card said no to the extra alone: another one can be tried for it.
struct CrewDayExtraCardButton: View {
    let model: CrewDayVisitModel

    var body: some View {
        if model.extraNeedsCard, model.unsure == nil, let extra = model.visit?.extra {
            GhostButton(
                title: "Try another card for \(CrewDayMoney.text(extra.additionalCents ?? extra.amountCents))",
                isLoading: model.card.isWorking
            ) { await model.approveExtraWithAnotherCard() }
                .accessibilityIdentifier("crewDay.extra.card")
        }
    }
}
