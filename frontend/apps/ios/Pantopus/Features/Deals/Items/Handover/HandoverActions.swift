//
//  HandoverActions.swift
//  Pantopus
//
//  What each of the two can do while an item changes hands (`docs/product/deal-agent/09-commitment-contract.md`, section 5.1). A button
//  the server doesn't name isn't drawn; one that has to wait is there with its reason.
//

import SwiftUI

struct HandoverActions: View {
    let model: HandoverModel
    let offer: ListingOfferDTO
    let now: HandoverNow
    let places: HandoverPlaces
    let onHours: (HoldHoursLink) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            if model.isSeller { seller } else { buyer }
            if let note = now.time?.note { DealNote(text: note).accessibilityIdentifier("handover.time.note") }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("handover.actions")
    }

    // MARK: The buyer

    @ViewBuilder private var buyer: some View {
        if let outdated = offer.view?.outdated {
            DealCard(
                title: "Look at your offer again",
                line: outdated.line,
                tone: .warning,
                opens: true,
                identifier: "handover.outdated",
                action: places.onLookAgain
            )
        }
        if let confirm = model.confirm { HandoverConfirm(model: model, confirm: confirm) }
        // The hold ended: the card once more.
        if let pay = offer.reservation?.pay, now.state == "hold_ended" {
            HandoverHold(
                model: model,
                pay: pay,
                beforeHold: offer.reservation?.beforeHold,
                change: offer.reservation?.changeHours,
                onHours: onHours
            )
        }
        if let ask = now.dontHave { wayOut(ask, .dontHave) }
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            if let code = now.code {
                // Its time comes without a connection, too.
                TimelineView(.periodic(from: .now, by: 10)) { moment in
                    let isTime = code.enabled || model.showsCode(at: moment.date)
                    HandoverRow(title: code.label, why: isTime ? nil : why(code.why), rests: !isTime, identifier: "handover.code") {
                        model.openCode()
                    }
                }
                PlaceRowDivider()
            }
            if let problem = now.problem {
                HandoverRow(
                    title: problem.label,
                    why: why(problem.why),
                    isBusy: model.busy == .problem,
                    rests: problem.enabled == false || model.rests,
                    identifier: "handover.problem"
                ) { model.sheet = .problem }
                PlaceRowDivider()
            }
            last(message: "Message the seller")
            // Under "Cancel for free" (drawing 06B).
            if offer.receipt != nil {
                PlaceRowDivider()
                HoldReceiptRow(offer: offer)
            }
        }
    }

    /// "From Saturday at 9:30 AM.", once: under the button that waits for it, or under the first row.
    private func why(_ words: String?) -> String? {
        model.confirm?.enabled == false && words == model.opens ? nil : words
    }

    // MARK: The seller

    @ViewBuilder private var seller: some View {
        // What they corrected waits for the buyer, who can't confirm before.
        if let outdated = offer.view?.outdated {
            DealCard(title: outdated.line, tone: .warning, identifier: "handover.corrected")
        }
        if let ask = now.stillHave {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                if let line = now.wayOut { DealNote(text: line).accessibilityIdentifier("handover.wayOut") }
                // While the bank hasn't answered it is only the way out, as "I don't have it" is for the buyer.
                HandoverButton(model: model, title: ask.label, step: .stillHave, isWayOut: now.wayOut != nil) {
                    Task { await model.asks(.stillHave) }
                }
            }
        }
        if let code = now.code, code.enabled { HandoverCodeField(model: model, code: code) }
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            if let ask = now.handedOver {
                HandoverRow(
                    title: ask.label,
                    why: ask.why,
                    isBusy: model.busy == .handedOver,
                    rests: ask.enabled == false || model.rests,
                    identifier: "handover.handedOver"
                ) { Task { await model.asks(.handedOver) } }
                PlaceRowDivider()
            }
            if let code = now.code, !code.enabled {
                let why = code.why == now.handedOver?.why ? nil : code.why
                HandoverRow(title: code.label, why: why, rests: true, identifier: "handover.enterCode") {}
                PlaceRowDivider()
            }
            last(message: "Message \(model.partnerName ?? "the buyer")")
        }
    }

    // MARK: Both

    /// The clock where the item is.
    private var zone: TimeZone {
        offer.view?.terms?.window?.zone.flatMap(TimeZone.init(identifier:)) ?? .current
    }

    @ViewBuilder
    private func last(message: String) -> some View {
        if let suggest = now.time?.suggest {
            HandoverTimeRow(model: model, suggest: suggest, zone: zone)
            PlaceRowDivider()
        }
        if let partner = model.partner {
            HandoverRow(title: message, rests: false, identifier: "handover.message") { places.onMessage(partner) }
        }
        if let cancel = now.cancel {
            if model.partner != nil { PlaceRowDivider() }
            HandoverRow(
                title: cancel.label,
                why: cancel.freeLine,
                isDestructive: true,
                isBusy: model.busy == .cancel,
                rests: model.rests,
                identifier: "handover.cancel"
            ) { model.asksToCancel() }
        } else if !model.isSeller, now.state == "hold_ended", let release = offer.reservation?.cancel {
            if model.partner != nil { PlaceRowDivider() }
            HandoverRow(
                title: release.label,
                isDestructive: true,
                isBusy: model.busy == .cancel,
                rests: model.rests,
                identifier: "handover.release"
            ) { model.asksToRelease() }
        }
    }

    /// While the bank hasn't answered: somebody who goes home without it says so.
    private func wayOut(_ ask: HandoverNow.Asks, _ step: HandoverModel.Step) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if let line = now.wayOut { DealNote(text: line).accessibilityIdentifier("handover.wayOut") }
            DecisionButton(
                act: Decision.Act(id: "wayOut", title: ask.label, style: .outlined, isBusy: model.busy == step, isEnabled: !model.rests)
            ) { Task { await model.asks(step) } }
                .disabled(model.rests)
                .accessibilityIdentifier("handover.\(step)")
        }
    }
}

/// The one filled button there is at a time.
private struct HandoverButton: View {
    let model: HandoverModel
    let title: String
    let step: HandoverModel.Step
    var isWayOut = false
    let action: () -> Void

    var body: some View {
        DecisionButton(
            act: Decision.Act(
                id: "\(step)",
                title: title,
                style: isWayOut ? .outlined : .filled,
                isBusy: model.busy == step,
                isEnabled: !model.rests || model.busy == step
            ),
            action: action
        )
        .disabled(model.rests)
        .accessibilityIdentifier("handover.\(step)")
    }
}

/// No card is held, or not any more: "Hold $230 on my card".
struct HandoverHold: View {
    let model: HandoverModel
    let pay: ItemReservation.Pay
    /// "No time is agreed yet. If you cancel, we first ask the seller ..."
    var beforeHold: String?
    /// Pantopus waits for their hours.
    let change: HoldHoursLink?
    let onHours: (HoldHoursLink) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            // What a cancellation would take is read before the hold.
            if let beforeHold { DealNote(text: beforeHold) }
            if let change { ChangeHoursButton(link: change, onHours: onHours) }
            HandoverButton(model: model, title: pay.button, step: .hold) { Task { await model.run(.hold) } }
            DealNote(text: pay.note)
        }
    }
}

/// "Have you received and looked at it?": the only thing on any screen that charges the card.
private struct HandoverConfirm: View {
    let model: HandoverModel
    let confirm: ListingConfirm

    private var isOpen: Bool {
        confirm.enabled != false
    }

    private var isReady: Bool {
        isOpen && model.hasTickedAll && !model.rests
    }

    private var why: String? {
        if !isOpen { return model.opens }
        return model.hasTickedAll ? nil : "Look at each of these first."
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text(confirm.title)
                .scaledFont(18, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
            ForEach(confirm.checks ?? []) { check in
                DealTickRow(
                    title: check.label,
                    isOn: model.ticked.contains(check.key),
                    rests: !isOpen,
                    identifier: "handover.check.\(check.key)"
                ) { model.toggle(check) }
            }
            Text("\(confirm.body) Nobody else can confirm it for you.")
                .scaledFont(15)
                .foregroundStyle(Theme.Color.appTextStrong)
                .fixedSize(horizontal: false, vertical: true)
            DecisionButton(act: Decision.Act(
                id: "yes",
                title: model.busy == .yes ? "Checking payment\u{2026}" : confirm.yes,
                isBusy: model.busy == .yes,
                isEnabled: isReady || model.busy == .yes
            )) { Task { await model.run(.yes) } }
                .disabled(!isReady)
                .accessibilityIdentifier("handover.yes")
            if let why {
                Text(why)
                    .scaledFont(14, weight: .medium)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity)
                    .accessibilityIdentifier("handover.yes.why")
            }
        }
        .dealBox()
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("handover.confirm")
    }
}

/// The seller's way beside the buyer's own confirmation: six digits from their phone.
private struct HandoverCodeField: View {
    let model: HandoverModel
    let code: HandoverNow.Code
    @State private var isOpen = false
    @State private var digits = ""

    private var isWrong: Bool {
        model.said?.step == .code
    }

    private var note: String {
        if let said = model.said, isWrong { return said.words }
        let left = code.triesLeft ?? 5
        return "It charges their card. \(left == 1 ? "One try is" : "\(DealWords.capital(DealWords.number(left))) tries are") left."
    }

    var body: some View {
        if isOpen {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                Text("The buyer\u{2019}s six digits")
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                TextField("", text: $digits)
                    .scaledFont(26, weight: .bold)
                    .monospacedDigit()
                    .multilineTextAlignment(.center)
                    .keyboardType(.numberPad)
                    .autocorrectionDisabled()
                    .onChange(of: digits) { _, now in
                        let clean = String(now.filter(\.isWholeNumber).prefix(6))
                        if clean != now { digits = clean }
                        // The number pad has no Done, and lies over the button.
                        if clean.count == 6 { Keyboard.close() }
                    }
                    .accessibilityLabel("The buyer\u{2019}s six digits")
                    .accessibilityIdentifier("handover.code.field")
                    .padding(.vertical, Spacing.s2)
                    .frame(maxWidth: .infinity, minHeight: 56)
                    .typesInFieldOnTap()
                    .background(Theme.Color.appSurfaceSunken, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                Text(note)
                    .scaledFont(14)
                    .foregroundStyle(isWrong ? Theme.Color.warning : Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("handover.code.note")
                DecisionButton(act: Decision.Act(
                    id: "enter",
                    title: model.busy == .code ? "Checking payment\u{2026}" : "Confirm with this code",
                    isBusy: model.busy == .code,
                    isEnabled: digits.count == 6 && !model.rests || model.busy == .code
                )) {
                    Keyboard.close()
                    Task {
                        await model.enter(digits)
                        digits = ""
                    }
                }
                .disabled(digits.count != 6 || model.rests)
                .accessibilityIdentifier("handover.code.send")
            }
            .dealBox()
            .sensitiveScreen()
        } else {
            DealCard(
                title: code.label,
                line: "For a door without a connection: it\u{2019}s on the buyer\u{2019}s phone.",
                opens: true,
                identifier: "handover.enterCode"
            ) { withAnimation(.easeInOut(duration: 0.2)) { isOpen = true } }
        }
    }
}

/// A quiet way on. One that has to wait says until when.
struct HandoverRow: View {
    let title: String
    var why: String?
    var isDestructive = false
    var isBusy = false
    /// It opens in place: whether it is open now.
    var isOpen: Bool?
    let rests: Bool
    let identifier: String
    let action: @MainActor () -> Void

    var body: some View {
        Button { action() } label: {
            HStack(spacing: Spacing.s3) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(title)
                        .scaledFont(16, weight: .semibold)
                        .foregroundStyle(ink)
                    if let why {
                        Text(why)
                            .scaledFont(14)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                }
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                if isBusy {
                    ProgressView().controlSize(.small)
                } else if !isDestructive, !rests {
                    Icon(chevron, size: 16, strokeWidth: 2.25, color: Theme.Color.appTextMuted).accessibilityHidden(true)
                }
            }
            .padding(.vertical, why == nil ? Spacing.s2 : Spacing.s3)
            .frame(minHeight: 52)
            .contentShape(Rectangle())
            .pointerTextRowHover()
        }
        .buttonStyle(DealRestingStyle())
        .disabled(rests || isBusy)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier(identifier)
    }

    private var chevron: PantopusIcon {
        isOpen.map { $0 ? .chevronUp : .chevronDown } ?? .chevronRight
    }

    private var ink: Color {
        if rests, !isBusy { return Theme.Color.appTextSecondary }
        return isDestructive ? Theme.Color.error : Theme.Color.appText
    }
}
