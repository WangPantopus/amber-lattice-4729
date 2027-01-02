//
//  MyItemOfferSheet.swift
//  Pantopus
//
//  The buyer's own offer, over the listing (`docs/product/deal-agent/12-eight-screens.html`, 32A). After a yes the same page
//  goes on: until when it is held, what comes next, and "I have it".
//

import SwiftUI

struct MyItemOfferSheet: View {
    let title: String
    /// As the listing's page has it now: read again after every step.
    let offer: ListingOfferDTO
    /// Not while it is kept for somebody else, or off sale: a yes to another price would be refused.
    let isOnSale: Bool
    let zone: String?
    let model: MyItemOfferModel
    /// "Continue checkout", where there is something to pay and nothing in its way.
    let pay: DealAct?
    let onMessage: () -> Void
    /// The page on which it changes hands.
    let onHandover: () -> Void
    /// The step went through, or not: the page behind reads its listing again either way.
    let onStep: (MyItemOfferModel.Step) -> Void
    /// Pantopus may hold the card at other hours now, or not any more: the offer is read again.
    let onHours: @MainActor (String, ToastKind) -> Void
    let onClose: () -> Void
    @State private var changing: HoursOfDeal?
    /// "Your hours are changed.", right where they were changed.
    @State private var hoursSaid: String?

    static let notNow = "It isn\u{2019}t on sale now. If it goes back on sale, you can still agree."

    private var outdated: ItemOfferView.Outdated? {
        offer.view?.outdated
    }

    private var isAccepted: Bool {
        offer.status == "accepted"
    }

    private var isCountered: Bool {
        offer.status == "countered"
    }

    /// It is kept for them, in the server's words. What the seller corrected comes first.
    private var kept: ItemReservation? {
        isAccepted && outdated == nil ? offer.reservation : nil
    }

    private var price: String? {
        offer.view.flatMap { $0.totalCents > 0 ? DealMoney.text(cents: $0.totalCents) : nil }
    }

    private var heading: String {
        if outdated != nil { return "Look at your offer again" }
        if isAccepted { return price.map { "You agreed on \($0)" } ?? "It\u{2019}s yours if you want it" }
        return isCountered ? "They ask for \(MyItemOfferModel.asked(offer))" : "Waiting for the seller"
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            DealSheetBar(title: "Your offer", isBusy: model.busy != nil, onClose: onClose)
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    VStack(alignment: .leading, spacing: Spacing.s1) {
                        DealHeading(text: heading)
                        DealBadgeLabel(badge: offer.badge)
                        DealNote(text: title)
                    }
                    if let outdated { corrected(outdated) }
                    if isCountered { counter }
                    if isCountered, !isOnSale, outdated == nil {
                        DealNote(text: Self.notNow).accessibilityIdentifier("myOffer.notNow")
                    }
                    if kept?.now == nil { saidOfHours }
                    if let kept {
                        KeptForBuyerLead(kept: kept, canPay: pay != nil, onHandover: onHandover) { changing = $0 }
                    }
                    // A card that is held since is the larger news.
                    if kept?.now != nil { saidOfHours }
                    DealOverline(text: "Your offer")
                    DealRowGroup(rows: rows, identifier: "myOffer.rows")
                    if let words = DealTimes.note(zone: zone, place: "the item") { DealNote(text: words) }
                    if let message = offer.message, !message.isEmpty { said(message) }
                    ForEach(notes, id: \.self) { DealNote(text: $0) }
                    if let kept {
                        KeptForBuyerRows(kept: kept, model: model, offer: offer, endsByHand: endsByHand, onMessage: onMessage)
                    }
                    // Paying by card is offered below; whoever paid another way ends it here.
                    if isAccepted, outdated == nil, kept == nil, pay != nil, endsByHand {
                        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                            DealRow(label: "Paid another way?", value: "I have it", opens: true, identifier: "myOffer.haveIt") {
                                model.asking = MyItemOfferModel.haveIt(offer)
                            }
                        }
                    }
                    if let problem = model.problem {
                        DealCard(title: problem, tone: .warning, identifier: "myOffer.problem").id(RefusalInSight.place)
                    }
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.top, Spacing.s2)
                .padding(.bottom, Spacing.s6)
            }
            .bringsRefusalIntoSight(model.problem)
            buttons
        }
        .background(Theme.Color.appBg)
        .modifier(AsksAboutOffer(model: model, onYes: onStep))
        .changesHoldHours($changing) { words, kind in
            hoursSaid = kind == .success ? words : nil
            onHours(words, kind)
        }
        .keepsTypedWords(false, isBusy: model.busy != nil)
        .closesOnEscape(enabled: model.busy == nil, perform: onClose)
        .presentationDetentsFittingContentOnIPad([.large])
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("myOffer")
    }

    @ViewBuilder private var saidOfHours: some View {
        if let hoursSaid { DealCard(title: hoursSaid, identifier: "myOffer.hoursSaid") }
    }

    /// One that only names a price, from an older app, has no more to say.
    private var rows: [DealRowDTO] {
        guard let rows = offer.view?.rows, !rows.isEmpty else { return [DealRowDTO(label: "Payment total", value: price ?? "Free")] }
        return rows
    }

    private func corrected(_ outdated: ItemOfferView.Outdated) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if isAccepted {
                DealCard(title: price.map { "You agreed on \($0)" } ?? "The seller said yes", tone: .info, identifier: "myOffer.agreed")
            }
            DealCard(title: outdated.line, tone: .warning, identifier: "myOffer.outdated")
            DealOverline(text: "What changed")
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                ForEach(Array(outdated.changes.enumerated()), id: \.element.id) { index, change in
                    if index > 0 { PlaceRowDivider() }
                    Text(change.line.dotsStay)
                        .scaledFont(15, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, minHeight: 48, alignment: .leading)
                }
            }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("myOffer.changes")
        }
    }

    private var counter: some View {
        let delivery = (offer.view?.terms?.deliveryCents).flatMap { $0 > 0 ? DealMoney.text(cents: $0) : nil }
        let words = offer.counterMessage.flatMap { $0.isEmpty ? nil : "\u{201C}\($0)\u{201D}" }
        return DealCard(
            title: "The seller asks for \(MyItemOfferModel.asked(offer)), all in.",
            line: [words, delivery.map { "The delivery in it stays \($0)." }].compactMap(\.self).joined(separator: " "),
            tone: .info,
            identifier: "myOffer.counter"
        )
    }

    private func said(_ message: String) -> some View {
        Text("\u{201C}\(message)\u{201D}")
            .scaledFont(15)
            .foregroundStyle(Theme.Color.appText)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .dealBox()
    }

    private var notes: [String] {
        if outdated != nil {
            let kept = "Keep it, and you go on as agreed. Until then your card isn\u{2019}t charged."
            // With a card held the question before it says what becomes of the hold.
            let words = offer.reservation?.now?.cancel != nil ? kept : isAccepted
                ? "\(kept) Release it, and the item is on sale again."
                : "Keep it, and it stays as it is, with this day and hour. Withdraw it, and it\u{2019}s gone; you can make a new one."
            return [words]
        }
        // One that is kept says all of it above.
        guard isAccepted, kept == nil else { return [] }
        let zone = zone.flatMap(TimeZone.init(identifier:)) ?? .current
        let until = DealTimes.date(offer.acceptedUntil).map {
            "It\u{2019}s reserved for you until \(DealTimes.moment($0, zone: zone).replacingOccurrences(of: " \u{00B7} ", with: " at "))."
        }
        return [until, price == nil ? nil : Self.payment(offer.checkout?.state)].compactMap(\.self)
    }

    private static func payment(_ state: String?) -> String {
        switch state {
        case "authorized": "Your card is held. It\u{2019}s charged only when you confirm that you have it."
        case "paid": "Paid."
        case "processing": "Your payment is going through."
        case "refund_pending": "Your payment is being given back."
        case "refunded", "partially_refunded": "Your payment was given back."
        default: "Payment is a separate step. You can pay by card here, or agree on another way with the seller in Messages."
        }
    }

    // MARK: Buttons

    private func act(
        _ title: String,
        _ step: MyItemOfferModel.Step,
        isDestructive: Bool = false,
        run: @escaping @MainActor () -> Void
    ) -> DealAct {
        DealAct(
            title: title,
            isEnabled: NetworkMonitor.shared.isOnline,
            isBusy: model.busy == step,
            isDestructive: isDestructive,
            identifier: "myOffer.\(step)",
            run: run
        )
    }

    private var takeBack: DealAct {
        let title = isCountered && outdated == nil ? "Say no to \(MyItemOfferModel.asked(offer))"
            : isAccepted ? offer.reservation?.now?.cancel?.label ?? "Release reservation" : "Withdraw offer"
        return act(title, .takeBack, isDestructive: true) { model.asking = MyItemOfferModel.leaves(offer) }
    }

    private var haveIt: DealAct {
        act(offer.checkout?.confirm?.yes ?? "I have it", .haveIt) { model.asking = MyItemOfferModel.haveIt(offer) }
    }

    private var message: DealAct {
        DealAct(title: "Message the seller", identifier: "myOffer.message", run: onMessage)
    }

    private var buttons: some View {
        let why = NetworkMonitor.shared.isOnline ? nil : DealWords.offline
        return VStack(spacing: Spacing.s0) {
            if outdated != nil {
                DealBottomBar(primary: act("Keep my offer", .keep) { onStep(.keep) }, quiet: takeBack, why: why)
            } else if isCountered, !isOnSale {
                DealBottomBar(quiet: takeBack, why: why)
            } else if isCountered {
                let agree = act("Agree to \(MyItemOfferModel.asked(offer))", .agree) { onStep(.agree) }
                DealBottomBar(primary: agree, quiet: takeBack, why: why)
            } else if let kept {
                // The step that is missing, and nothing beside it.
                if kept.now != nil {
                    DealBottomBar(primary: DealAct(title: "Go to the handover", identifier: "myOffer.handover", run: onHandover))
                } else if let words = kept.pay {
                    if let pay { DealBottomBar(primary: pay, why: why ?? words.note, isNextStep: why == nil) }
                }
            } else if isAccepted {
                // Paying comes before having it; a card that is held waits for "I have it".
                if offer.checkout?.confirm != nil {
                    DealBottomBar(primary: haveIt, quiet: message, why: why)
                } else if let pay {
                    DealBottomBar(primary: pay, quiet: message, why: why)
                } else {
                    DealBottomBar(primary: message, quiet: endsByHand ? haveIt : nil, why: why)
                }
            } else {
                DealBottomBar(quiet: takeBack, why: why)
            }
        }
    }

    /// Without a card either of the two marks it done. Once a card was tried the server takes only the seller's word for another way.
    private var endsByHand: Bool {
        ["", "ready", "not_payable"].contains(offer.checkout?.state ?? "")
    }
}

/// The question before a step that can't be undone.
struct AsksAboutOffer: ViewModifier {
    @Bindable var model: MyItemOfferModel
    let onYes: (MyItemOfferModel.Step) -> Void

    func body(content: Content) -> some View {
        content.alert(
            model.asking?.title ?? "",
            isPresented: Binding(get: { model.asking != nil }, set: { if !$0 { model.asking = nil } }),
            presenting: model.asking
        ) { question in
            Button(question.yes, role: [.takeBack, .letGo].contains(question.step) ? .destructive : nil) { onYes(question.step) }
            Button(question.no, role: .cancel) {}
        } message: { Text($0.body) }
    }
}
