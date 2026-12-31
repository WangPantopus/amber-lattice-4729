//
//  ItemOfferPage.swift
//  Pantopus
//
//  "Review buyer's offer" (`docs/product/deal-agent/design-revision-2.html`, 05B, and `12-eight-screens.html`, 31B and 32B): one offer
//  with everything it says, what it leaves the seller, and the way on. A yes is always to the offer that is on the screen.
//

import SwiftUI

struct ItemOfferPage: View {
    let model: ItemOffersModel
    let offerId: String
    let places: ItemOffersPlaces
    let onBack: @MainActor () -> Void
    let onCounter: (ItemInboxOffer) -> Void
    /// An offer for discussion, in place of another price.
    let onSuggest: (ItemInboxOffer) -> Void
    let onOpenTalk: (String) -> Void
    @Environment(\.isOpenedBesideList) private var isBeside
    @Environment(\.dynamicTypeSize) private var typeSize

    private var offer: ItemInboxOffer? {
        model.offer(offerId)
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            if !isBeside { DealTopBar(title: "Review buyer\u{2019}s offer", onBack: onBack) }
            ScrollView {
                Group {
                    if let offer { content(offer) } else if model.page != nil { gone } else { DealSkeleton() }
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.top, isBeside ? Spacing.s5 : Spacing.s1)
                .padding(.bottom, Spacing.s8)
            }
            .refreshable { await model.read() }
            .bringsRefusalIntoSight(model.problems[offerId])
            // Beside the list, the list says it.
            .overlay(alignment: .bottom) { if !isBeside { ItemOffersToast(model: model) } }
            if let offer {
                ItemOfferButtons(model: model, offer: offer, places: places, onCounter: onCounter, onSuggest: onSuggest)
            }
        }
        .background(Theme.Color.appBg)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("itemOffer.page")
    }

    /// It ran out, was withdrawn, or somebody else has the item.
    private var gone: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            DealCard(
                title: "This offer isn\u{2019}t here any more.",
                line: model.taken.map { "\($0.acceptedBy == "pantopus" ? "I" : "You") accepted \($0.firstName)\u{2019}s." }
                    ?? "It ran out, was withdrawn, or you passed on it.",
                identifier: "itemOffer.gone"
            )
            if !isBeside {
                DecisionButton(act: Decision.Act(id: "others", title: "See the others", style: .outlined), action: onBack)
                    .accessibilityIdentifier("itemOffer.others")
            }
        }
        .padding(.top, Spacing.s4)
    }

    private func content(_ offer: ItemInboxOffer) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            head(offer)
            state(offer)
            if let lead = offer.view.lead ?? offer.view.line {
                DealCard(
                    title: lead,
                    line: offer.view.lead == nil ? nil : offer.view.line,
                    tone: lead.hasPrefix("Buyer") ? .good : .plain,
                    identifier: "itemOffer.lead"
                )
            }
            if let outdated = offer.view.outdated { corrected(outdated) }
            if let message = offer.message, !message.isEmpty { words(message) }
            if offer.view.terms != nil { DealRowGroup(rows: offer.view.rows, identifier: "itemOffer.rows") }
            if let money = offer.view.money {
                DealOverline(text: "Only you see this")
                DealRowGroup(rows: money.rows, identifier: "itemOffer.money")
            }
            if let talk = offer.talk {
                GigTalkCard(isLive: talk.isLive, lead: talk.line, line: talk.statusLine, badge: talk.badge, identifier: "itemOffer.talk") {
                    onOpenTalk(talk.id)
                }
            }
            if let why = offer.why { DealWhy(line: why, identifier: "itemOffer.why") }
            decides(offer)
            if offer.hasIt { ItemOfferNext(model: model, offer: offer, places: places) }
            if let problem = model.problems[offer.id] {
                DealCard(title: problem, tone: .warning, identifier: "itemOffer.problem").id(RefusalInSight.place)
            }
        }
    }

    /// What to know before a yes, and what a change does.
    @ViewBuilder
    private func decides(_ offer: ItemInboxOffer) -> some View {
        if let line = offer.noteLine { DealCard(title: line, tone: .warning, identifier: "itemOffer.note") }
        if let note = offer.view.note { DealNote(text: note).accessibilityIdentifier("itemOffer.decide") }
        if offer.status == "pending", offer.propose?.form != nil {
            DealNote(text: "A change opens a discussion. This offer stays until you settle on something else.")
                .accessibilityIdentifier("itemOffer.change")
        }
    }

    private func head(_ offer: ItemInboxOffer) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if isBeside { DealOverline(text: "Review buyer\u{2019}s offer", isHeader: false) }
            DealPrice(text: offer.view.title)
            if let line = offer.view.receives { DealNote(text: line).accessibilityIdentifier("itemOffer.receives") }
            DealBadgeLabel(badge: offer.badge)
            let layout = typeSize.isAccessibilitySize
                ? AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.s1))
                : AnyLayout(HStackLayout(alignment: .center, spacing: Spacing.s3))
            layout {
                if !typeSize.isAccessibilitySize { BidderFace(person: offer.person, size: 36) }
                Text(offer.name)
                    .scaledFont(16, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                if offer.buyer?.id != nil {
                    Button { places.onOpenProfile(offer) } label: {
                        Text("View profile")
                            .scaledFont(15, weight: .semibold)
                            .foregroundStyle(Theme.Color.primaryInk)
                            .frame(minHeight: 44)
                            .contentShape(Rectangle())
                            .pointerHighlightsWords()
                    }
                    .buttonStyle(.plain)
                    .accessibilityHint(offer.name)
                    .accessibilityIdentifier("itemOffer.profile")
                }
            }
        }
    }

    /// What was answered, and where the payment stands.
    @ViewBuilder
    private func state(_ offer: ItemInboxOffer) -> some View {
        if !model.isBeingPaid(offer), let line = ItemOffersModel.standing(offer) {
            DealCard(title: line, tone: offer.status == "completed" ? .good : .info, identifier: "itemOffer.standing")
        }
        if let now = model.kept[offer.id]?.now {
            // With a card held it changes hands on a page of its own.
            HandoverCard(now: now, kept: model.kept[offer.id], isSeller: true) { places.onHandover(offer.id) }
        } else if offer.status == "accepted", let kept = model.kept[offer.id], let title = kept.title {
            DealCard(title: title, line: kept.line, tone: .warning, identifier: "itemOffer.reserved")
        } else if let payment = offer.view.payment {
            DealCard(
                title: payment.line,
                tone: payment.state == "authorized" ? .info : payment.confirmed == true ? .good : .warning,
                identifier: "itemOffer.payment"
            )
        }
    }

    private func corrected(_ outdated: ItemOfferView.Outdated) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            DealCard(title: outdated.line, tone: .warning, identifier: "itemOffer.outdated")
            DealOverline(text: "What you corrected")
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                ForEach(Array(outdated.changes.enumerated()), id: \.element.id) { index, change in
                    if index > 0 { PlaceRowDivider() }
                    Text(change.line.dotsStay)
                        .scaledFont(15)
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, minHeight: 48, alignment: .leading)
                }
            }
        }
    }

    private func words(_ message: String) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            DealOverline(text: "In their words")
            Text("\u{201C}\(message)\u{201D}")
                .scaledFont(15)
                .foregroundStyle(Theme.Color.appTextStrong)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                .dealBox()
                .accessibilityIdentifier("itemOffer.message")
        }
    }
}

/// After a yes: until when it is held, the address, and the end of the sale.
private struct ItemOfferNext: View {
    let model: ItemOffersModel
    let offer: ItemInboxOffer
    let places: ItemOffersPlaces

    private var isHeld: Bool {
        offer.view.payment?.state == "authorized"
    }

    private var kept: ItemReservation? {
        model.kept[offer.id]
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if offer.status == "accepted" {
                if kept == nil, let line = offer.heldLine { DealNote(text: line).accessibilityIdentifier("itemOffer.held") }
                DealOverline(text: "Next")
                PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                    DealRow(
                        label: "Share your address with \(offer.firstName)",
                        value: "Messages",
                        opens: true,
                        identifier: "itemOffer.address"
                    ) { places.onMessage(offer) }
                    if ItemOfferButtons.wait(offer) == nil, kept?.isOnItsPage != true {
                        PlaceRowDivider()
                        // With a card held, the buyer's own yes ends it; this lets the hold go.
                        DealRow(
                            label: isHeld ? "They paid you another way?" : "Handed over?",
                            value: "Mark it done",
                            opens: true,
                            identifier: "itemOffer.done"
                        ) { model.asksToFinish(offer) }
                        if kept != nil {
                            PlaceRowDivider()
                            HandoverRow(
                                title: "Withdraw acceptance",
                                isDestructive: true,
                                isBusy: model.busy?.step == .letGo,
                                rests: model.busy != nil || !NetworkMonitor.shared.isOnline,
                                identifier: "itemOffer.letGo"
                            ) { model.asksToLetGo(offer) }
                        }
                    }
                }
                DealNote(text: "You share your exact address in Messages, when you\u{2019}re ready.")
            } else if !model.isBeingPaid(offer) {
                PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                    DealRow(label: "How was \(offer.firstName)?", value: "Leave a review", opens: true, identifier: "itemOffer.review") {
                        places.onReview(offer)
                    }
                }
            }
        }
    }
}

/// Yes, another price, no; after a yes the way to the buyer.
struct ItemOfferButtons: View {
    let model: ItemOffersModel
    let offer: ItemInboxOffer
    let places: ItemOffersPlaces
    let onCounter: (ItemInboxOffer) -> Void
    let onSuggest: (ItemInboxOffer) -> Void

    private var isOnline: Bool {
        NetworkMonitor.shared.isOnline
    }

    private func isBusy(_ step: ItemOffersModel.Step) -> Bool {
        model.busy?.offer == offer.id && model.busy?.step == step
    }

    /// Why nothing can be done about the end of the sale now. A correction stops only a card: what is paid by hand is between
    /// the two of them.
    static func wait(_ offer: ItemInboxOffer) -> String? {
        let state = offer.view.payment?.state ?? ""
        if state == "authorized", offer.view.outdated != nil { return "They have to look at what you corrected first." }
        return ["processing", "unavailable"].contains(state) ? offer.view.payment?.line : nil
    }

    var body: some View {
        if let accept = offer.view.control("offer_accept") {
            DealBottomBar(
                primary: DealAct(
                    title: accept.label,
                    isEnabled: accept.enabled && isOnline && model.busy == nil,
                    isBusy: isBusy(.accept),
                    identifier: "itemOffer.accept"
                ) { model.asksToAccept(offer) },
                quiet: another ?? pass,
                last: another == nil ? nil : pass,
                why: isOnline ? accept.why : DealWords.offline
            )
        } else if offer.status == "accepted" {
            taken
        } else if offer.status == "completed" {
            DealBottomBar(primary: message)
        } else if let pass {
            // Kept for somebody else, or off sale: the server offers no yes, so no other price either.
            DealBottomBar(quiet: suggest ?? pass, last: suggest == nil ? nil : pass, why: isOnline ? nil : DealWords.offline)
        }
    }

    private var pass: DealAct? {
        offer.view.control("offer_decline").map { control in
            DealAct(
                title: control.label,
                isEnabled: control.enabled && isOnline && model.busy == nil,
                isBusy: isBusy(.pass),
                identifier: "itemOffer.pass"
            ) { model.asksToPass(offer) }
        }
    }

    /// An offer for discussion, where the server has its form.
    private var suggest: DealAct? {
        guard let propose = offer.propose, propose.form != nil else { return nil }
        return DealAct(title: propose.label, isEnabled: isOnline && model.busy == nil, identifier: "itemOffer.suggest") {
            onSuggest(offer)
        }
    }

    /// Another price for the whole; not for something free, nor while the two discuss it.
    private var another: DealAct? {
        if let suggest { return suggest }
        guard offer.view.totalCents > 0, offer.talk?.isLive != true else { return nil }
        return DealAct(
            title: "Ask for another price",
            isEnabled: isOnline && model.busy == nil,
            identifier: "itemOffer.ask"
        ) { onCounter(offer) }
    }

    private var message: DealAct {
        DealAct(title: "Message \(offer.firstName)", identifier: "itemOffer.chat") { places.onMessage(offer) }
    }

    @ViewBuilder private var taken: some View {
        if model.kept[offer.id]?.now != nil {
            DealBottomBar(
                primary: DealAct(title: "Go to the handover", identifier: "itemOffer.handover") { places.onHandover(offer.id) },
                quiet: message
            )
        } else {
            waiting
        }
    }

    private var waiting: some View {
        let isHeld = offer.view.payment?.state == "authorized"
        let wait = Self.wait(offer)
        let confirm = DealAct(
            title: "Ask \(offer.firstName) to confirm",
            isEnabled: wait == nil && isOnline && model.busy == nil,
            isBusy: isBusy(.confirm),
            identifier: "itemOffer.confirm"
        ) { Task { await model.run(.confirm, on: offer) } }
        return DealBottomBar(primary: isHeld ? confirm : message, quiet: isHeld ? message : nil, why: isOnline ? wait : DealWords.offline)
    }
}

/// "Ask for another price": the whole of it, as it is today.
struct CountersItemOffer: ViewModifier {
    let model: ItemOffersModel
    @Binding var offer: ItemInboxOffer?
    var rests = false

    func body(content: Content) -> some View {
        content.sheet(item: Binding(get: { rests ? nil : offer }, set: { offer = $0 })) { offer in
            ItemCounterSheet(model: model, offer: offer) { self.offer = nil }
        }
    }
}

private struct ItemCounterSheet: View {
    let model: ItemOffersModel
    let offer: ItemInboxOffer
    let onClose: () -> Void
    @State private var amount = ""
    @State private var asksAgain = false

    private var cents: Int? {
        DealMoney.cents(typed: amount)
    }

    private var isBusy: Bool {
        model.busy?.offer == offer.id
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            DealSheetBar(title: "Ask for another price", isBusy: isBusy, onClose: onClose)
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    DealNote(text: "\(offer.firstName) offered \(ItemOffersModel.price(offer)).")
                    PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                        DealAmountRow(
                            label: "Ask for, all in",
                            placeholder: "$0",
                            text: $amount,
                            isStrong: true,
                            identifier: "itemOffer.counter.amount"
                        )
                    }
                    YouReceive(cents: DealMoney.cents(typed: amount), identifier: "itemOffer.counter.sum")
                    if let delivery = offer.view.terms?.deliveryCents, delivery > 0 {
                        DealNote(text: "The delivery in it stays \(DealMoney.text(cents: delivery)).")
                    }
                    if let problem = model.problems[offer.id] {
                        DealCard(title: problem, tone: .warning, identifier: "itemOffer.counter.problem").id(RefusalInSight.place)
                    }
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.vertical, Spacing.s2)
            }
            .scrollBounceBehavior(.basedOnSize)
            .bringsRefusalIntoSight(model.problems[offer.id])
            .bringsSumsIntoSight()
            DealBottomBar(
                primary: DealAct(
                    title: cents.map { "Ask for \(DealMoney.text(cents: $0))" } ?? "Ask for a price",
                    isEnabled: cents != nil && NetworkMonitor.shared.isOnline,
                    isBusy: isBusy,
                    identifier: "itemOffer.counter.send",
                    run: ask
                ),
                quiet: DealAct(title: "Not now", identifier: "itemOffer.counter.notNow", run: onClose),
                why: NetworkMonitor.shared.isOnline ? nil : DealWords.offline
            )
        }
        .background(Theme.Color.appBg)
        // It goes out at once and can't be taken back: less than they offered is hardly what is meant.
        .alert(isLess ? "Ask for less than they offered?" : "Ask for the same price?", isPresented: $asksAgain) {
            Button("Ask for \(DealMoney.text(cents: cents ?? 0))") { send() }
            Button("Change it", role: .cancel) {}
        } message: {
            Text("\(offer.firstName) offered \(ItemOffersModel.price(offer)). You would ask for \(DealMoney.text(cents: cents ?? 0)).")
        }
        .keepsTypedWords(!amount.isEmpty, isBusy: isBusy)
        .closesOnEscape(enabled: amount.isEmpty && !isBusy, perform: onClose)
        .cardIdealHeight(420)
        .presentationDetentsFittingContentOnIPad([.medium, .large])
        .accessibilityIdentifier("itemOffer.counter")
    }

    private var isLess: Bool {
        (cents ?? 0) < offer.view.totalCents
    }

    private func ask() {
        Keyboard.close()
        guard let cents else { return }
        if cents <= offer.view.totalCents { asksAgain = true } else { send() }
    }

    private func send() {
        guard let cents else { return }
        Task { if await model.run(.ask(cents: cents), on: offer) { onClose() } }
    }
}

extension ItemInboxOffer {
    /// As the people in a discussion are drawn.
    var person: GigTalkPerson {
        GigTalkPerson(name: name, photoUrl: buyer?.avatarUrl)
    }

    /// As today's chat, profile and review steps take it.
    var asListingOffer: ListingOfferDTO {
        ListingOfferDTO(
            id: id,
            buyerId: buyer?.id,
            status: status,
            buyer: buyer?.id.map { ListingOfferUserDTO(id: $0, displayName: name, avatarUrl: buyer?.avatarUrl, username: buyer?.handle) }
        )
    }
}
