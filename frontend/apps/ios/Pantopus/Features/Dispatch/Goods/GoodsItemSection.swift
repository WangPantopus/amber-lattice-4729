//
//  GoodsItemSection.swift
//  Pantopus
//
//  An item on the request page (Track A Sub-Wave 2C): what it is, then by role. The owner: the offers (each from a
//  verified resident about so far away, never a name before it is booked) with one-tap Approve and a quiet Decline,
//  and once booked "Handed off" or "Returned fine", refund, call off or relist. A prospect: ask a question (answered
//  from the item's own facts), pick a pickup window, offer, pay the card holds once approved, "Picked up" / "Returned"
//  (rentals with photos), ask a helper to bring it. A want: matches, or Demand Watch. The address shows only where
//  the server unlocks it.
//

import SwiftUI

struct GoodsItemSection: View {
    let dispatch: DispatchDTO
    /// Where it is drawn: beside the panel that holds the item, its steps alone.
    let room: DispatchRoom
    @State private var actions: GoodsItemActions
    @State private var offerText = ""
    @State private var window: DispatchWindowDTO?
    @State private var days = 1
    @State private var question = ""
    @State private var asksToEnd = false
    /// The amount and the question as they were last sent. They stay in their boxes after that, with nothing left to send.
    @State private var sentOffer = ""
    @State private var sentQuestion = ""
    @State private var noteFor: GoodsOfferDTO?
    @State private var note = ""
    @State private var photos = DispatchPhotoTray()
    /// An offer's narrowest card on a big screen; it grows with the text.
    @ScaledMetric private var narrowestOffer: CGFloat = 260

    init(dispatch: DispatchDTO, model: DispatchDetailModel, room: DispatchRoom = .phone) {
        self.dispatch = dispatch
        self.room = room
        _actions = State(initialValue: GoodsItemActions(
            dispatchId: dispatch.id,
            reload: { await model.load() },
            toast: { model.toast = $0 }
        ))
    }

    private var goods: DispatchGoodsExtras? {
        dispatch.goods
    }

    /// Under what they ask, offers are turned away from an amount of their own.
    private var hasMinimum: Bool {
        guard let floor = goods?.floorCents, let ask = goods?.item?.terms?.askCents else { return false }
        return floor < ask
    }

    private var can: GoodsActionsDTO? {
        goods?.actions
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            if !room.isBeside, let specs = goods?.item?.itemSpecs {
                GoodsItemPanel(dispatch: dispatch, specs: specs, room: room.width)
            }
            if goods?.item?.side != "want", goods?.item != nil, DealPrivateFlags.shared.isOn {
                PrivateFacts(dispatchId: dispatch.id, isMine: dispatch.role == "requester", category: goods?.item?.itemSpecs?.category)
                if dispatch.role == "requester", !DispatchStatusLook.isClosed(dispatch.status ?? "") {
                    PrivateSell(id: dispatch.id, hasMinimum: hasMinimum)
                }
            }
            if goods?.item?.side == "want" { wantPanel }
            if dispatch.role == "requester", !(goods?.offers ?? []).isEmpty { offersPanel }
            if dispatch.role != "requester", goods?.item?.side != "want" { prospectPanel }
            if dispatch.status == "scheduled" || dispatch.status == "in_motion" || dispatch.status == "reported_done" { handoffPanel }
            if DispatchStatusLook.isClosed(dispatch.status ?? ""), goods?.item?.side != "want" { recordPanel }
            if GoodsEndingsPanel.shows(dispatch) { GoodsEndingsPanel(dispatch: dispatch, actions: actions) }
            if dispatch.actions.cancel { endButton }
            if let problem = actions.problem {
                DispatchNote(text: problem, icon: .alertCircle, tint: Theme.Color.error)
                    .accessibilityIdentifier("goods.problem")
            }
        }
        .alert("Approve this offer?", isPresented: Binding(get: { noteFor != nil }, set: { if !$0 { noteFor = nil } })) {
            TextField("Where it will be (optional, shown only at pickup)", text: $note)
            Button("Approve") {
                if let offer = noteFor { Task { await actions.approve(offer, note: note) } }
                noteFor = nil
            }
            Button("Not yet", role: .cancel) { noteFor = nil }
        } message: {
            Text("Their card is held first. Your street and note unlock for them only around pickup.")
        }
    }

    /// The owner's offers: one tap to approve (their card is held first), a quiet decline. On a big screen they are
    /// cards next to each other, to compare.
    @ViewBuilder private var offersPanel: some View {
        let offers = goods?.offers ?? []
        if let width = room.width {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                Text("Offers")
                    .scaledFont(16, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityAddTraits(.isHeader)
                DispatchCardRows(items: offers, room: width, narrowest: narrowestOffer, most: 2) { offer in
                    VStack(alignment: .leading, spacing: Spacing.s2) {
                        offerFacts(offer)
                        Spacer(minLength: 0)
                        offerButtons(offer)
                    }
                    .padding(Spacing.s3)
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                    .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                            .stroke(Theme.Color.appBorder, lineWidth: 1)
                    )
                    .accessibilityElement(children: .contain)
                }
            }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("goods.offers")
        } else {
            DispatchPanel(identifier: "goods.offers") {
                DispatchHeading(text: "Offers")
                ForEach(offers) { offer in
                    VStack(alignment: .leading, spacing: Spacing.s2) {
                        offerFacts(offer)
                        offerButtons(offer)
                    }
                    Divider()
                }
            }
        }
    }

    @ViewBuilder
    private func offerFacts(_ offer: GoodsOfferDTO) -> some View {
        HStack {
            Text(offer.amountText ?? (dispatch.routeMode == "item_sale" ? "" : "Wants it"))
                .scaledFont(17, weight: .bold)
            Spacer()
            Text([offer.fromName, offer.fromDistance].compactMap { $0 }.joined(separator: " \u{00B7} "))
                .scaledFont(12.5)
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
        if let when = offer.window?.shown { QuoteAmountRow(label: "Pickup", text: when) }
        if offer.state == "approved_pay_now" {
            DispatchNote(text: "Approved. Waiting for their card.", icon: .clock)
        }
    }

    private func offerButtons(_ offer: GoodsOfferDTO) -> some View {
        HStack(spacing: Spacing.s2) {
            if offer.can?.approve == true {
                PrimaryButton(title: "Approve", isLoading: actions.working == "approve.\(offer.id)") {
                    note = ""
                    noteFor = offer
                }
                .accessibilityIdentifier("goods.offer.approve.\(offer.id)")
            }
            if offer.can?.decline == true {
                GhostButton(title: "Decline", isLoading: actions.working == "decline.\(offer.id)") {
                    await actions.decline(offer)
                }
                .accessibilityIdentifier("goods.offer.decline.\(offer.id)")
            }
        }
    }

    /// A prospect or the accepted person: their offer, the holds, the questions.
    private var prospectPanel: some View {
        DispatchPanel(identifier: "goods.prospect") {
            if let mine = goods?.myOffer {
                DispatchHeading(text: "Your offer")
                if let amount = mine.amountText, (mine.amountCents ?? 0) > 0 { QuoteAmountRow(label: "Amount", text: amount) }
                if let when = mine.window?.shown { QuoteAmountRow(label: "Pickup", text: when) }
                if let message = mine.message { DispatchNote(text: message, icon: .info) }
                if mine.state == "approved_pay_now" || can?.pay == true, let digest = mine.termsDigest {
                    PrimaryButton(title: "Hold the amount on your card", isLoading: actions.working == "pay") {
                        await actions.pay(digest: digest)
                    }
                    .accessibilityIdentifier("goods.pay")
                }
                if mine.can?.withdraw == true {
                    GhostButton(title: isKept ? "Withdraw offer" : "Take my offer back", isLoading: actions.working == "withdraw") {
                        await actions.withdraw()
                    }
                    .accessibilityIdentifier("goods.withdraw")
                }
            } else if can?.offer == true {
                offerForm
            }
            if canAsk {
                HStack {
                    TextField("Ask about it", text: $question).textFieldStyle(.roundedBorder).accessibilityIdentifier("goods.question")
                    GhostButton(title: "Ask", isLoading: actions.working == "ask") {
                        let words = question
                        if await actions.ask(words) { sentQuestion = words }
                    }
                    .frame(width: 80)
                }
                if let answer = actions.answer { DispatchNote(text: answer, icon: .sparkles, tint: Theme.Color.magic) }
            }
            if can?.pickupRun == true {
                GhostButton(title: "Ask a verified helper to bring it", isLoading: actions.working == "pickupRun") {
                    await actions.pickupRun()
                }
                .accessibilityIdentifier("goods.pickupRun")
            }
        }
        .hasUnsavedChanges(hasMoreToSend)
        .onAppear(perform: startOffer)
    }

    private var offerForm: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            DispatchHeading(text: dispatch.routeMode == "item_sale" ? "Make an offer" : "Ask for it")
            if dispatch.routeMode == "item_sale" {
                HStack {
                    Text("Your offer").scaledFont(14.5)
                    Spacer()
                    Text("$").foregroundStyle(Theme.Color.appTextSecondary)
                    TextField("0", text: $offerText)
                        .keyboardType(.decimalPad)
                        .multilineTextAlignment(.trailing)
                        .frame(width: 90)
                        .textFieldStyle(.roundedBorder)
                        .accessibilityIdentifier("goods.offer.amount")
                }
            }
            if dispatch.routeMode == "item_rent" || dispatch.routeMode == "item_borrow" {
                Stepper(value: $days, in: 1...max(1, goods?.item?.terms?.maxDays ?? 1)) {
                    Text(days == 1 ? "For 1 day" : "For \(days) days").scaledFont(14.5)
                }
                .accessibilityIdentifier("goods.offer.days")
            }
            if let slots = goods?.slots, !slots.isEmpty {
                Picker("Pickup", selection: $window) {
                    Text("Pick a time").tag(DispatchWindowDTO?.none)
                    ForEach(Array(slots.enumerated()), id: \.offset) { _, slot in Text(slot.shown ?? "").tag(Optional(slot)) }
                }
                .accessibilityIdentifier("goods.offer.window")
            }
            PrimaryButton(title: "Send offer", isLoading: actions.working == "offer", isEnabled: window != nil) {
                guard let window else { return }
                let renting = dispatch.routeMode == "item_rent" || dispatch.routeMode == "item_borrow"
                let amount = offerText
                let isSent = await actions.offer(
                    amountCents: BusinessMoneyFormat.cents(fromDollars: amount),
                    window: window,
                    days: renting ? days : nil
                )
                if isSent { sentOffer = amount }
            }
            .accessibilityIdentifier("goods.offer.send")
            DispatchNote(
                text: dispatch.routeMode == "item_sale" || dispatch.routeMode == "item_rent"
                    ? "The owner never sees your name until a pickup is booked. Your card is held only after they say yes."
                    : "The owner never sees your name until a pickup is booked.",
                icon: .lock
            )
        }
    }

    /// Handing it over: who taps what depends on the mode; rentals take photos both ways.
    private var handoffPanel: some View {
        DispatchPanel(identifier: "goods.handoff") {
            if let name = goods?.otherPartyName {
                QuoteAmountRow(label: goodsPartyLabel(routeMode: dispatch.routeMode, owner: dispatch.role == "requester"), text: name)
            }
            if let proof = goods?.proof { GoodsConditionPhotos(proof: proof) }
            if let when = goods?.pickup?.window?.shown { QuoteAmountRow(label: "Pickup", text: when) }
            if let due = goods?.rental?.returnDueAt.flatMap({ DispatchWindowDTO(startAt: $0).shown }) {
                QuoteAmountRow(label: "Back by", text: due)
            }
            // The street and how to get it, only while the server opens them (around pickup, to the two people).
            if let address = dispatch.address?.shown, dispatch.role != "requester" {
                VStack(alignment: .leading, spacing: 4) {
                    DispatchHeading(text: "Where")
                    Text(address).scaledFont(14.5).foregroundStyle(Theme.Color.appText).textSelection(.enabled)
                }
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("goods.address")
            }
            if let note = dispatch.access?.instructions, !note.isEmpty {
                QuoteAmountRow(label: "Note", text: note)
            } else if let kind = dispatch.access?.kind, dispatch.address != nil {
                QuoteAmountRow(label: "Handoff", text: DispatchAccessKind(rawValue: kind)?.label ?? kind)
            }
            if takesPhotos {
                DispatchPhotoTrayView(tray: photos, label: can?.pickedUp == true ? "Photos before (required)" : "Photos after (required)")
            }
            if can?.handedOff == true {
                PrimaryButton(title: "Handed off", isLoading: actions.working == "handed_off") { await actions.handoff("handed_off") }
                    .accessibilityIdentifier("goods.handedOff")
            }
            if can?.pickedUp == true {
                PrimaryButton(title: "Picked up", isLoading: actions.working == "picked_up", isEnabled: !photos.isSending) {
                    await pickedUp()
                }
                .accessibilityIdentifier("goods.pickedUp")
            }
            if can?.returned == true {
                PrimaryButton(title: "Returned", isLoading: actions.working == "returned", isEnabled: !photos.isSending) {
                    await returned()
                }
                .accessibilityIdentifier("goods.returned")
            }
            if can?.confirmReturn == true {
                PrimaryButton(title: "Returned fine", isLoading: actions.working == "return_confirmed") {
                    await actions.handoff("return_confirmed")
                }
                .accessibilityIdentifier("goods.confirmReturn")
            }
            if can?.refund == true {
                GhostButton(title: "Refund in full", isLoading: actions.working == "refund") { await actions.refund() }
                    .accessibilityIdentifier("goods.refund")
            }
            GhostButton(title: "There's a problem", isLoading: actions.working == "attention") { await actions.attention(kind: "other") }
                .accessibilityIdentifier("goods.attention")
        }
        .takesDroppedPhotos(into: photos, enabled: takesPhotos && actions.working == nil)
        .hasUnsavedChanges(takesPhotos && !photos.photos.isEmpty)
    }

    /// Each step's photos are its own: the tray starts empty again once a step went through, so none may still be going up.
    private func pickedUp() async {
        await actions.handoff("picked_up", photos: photos.fileIds)
        if actions.problem == nil { photos = DispatchPhotoTray() }
    }

    private func returned() async {
        await actions.handoff("returned", photos: photos.fileIds)
        if actions.problem == nil { photos = DispatchPhotoTray() }
    }
}

private extension GoodsItemSection {
    /// Something to keep, not to borrow or rent.
    var isKept: Bool {
        ["item_sale", "item_free"].contains(dispatch.routeMode)
    }

    /// A want: Demand Watch (D2-INV-4: a quiet heads-up, never an empty list).
    var wantPanel: some View {
        DispatchPanel(identifier: "goods.want") {
            let watching = goods?.watch?.state == "watching"
            DispatchNote(
                text: watching ? "We'll tell you quietly when one comes up near you." :
                    "Nothing like that nearby right now. Want a quiet heads-up when one comes up?",
                icon: .bellRing
            )
            if can?.watch == true || goods?.watch != nil {
                GhostButton(title: watching ? "Stop watching" : "Watch for one", isLoading: actions.working == "watch") {
                    await actions.watch(!watching)
                }
                .accessibilityIdentifier("goods.watch")
            }
            if watching, goods?.item?.itemWant?.isToKeep == true { WatchHandled(watchId: dispatch.id) }
        }
    }

    /// The price and the hour the search that found it showed, where the owner still has that hour.
    func startOffer() {
        guard can?.offer == true, goods?.myOffer == nil, offerText.isEmpty,
              let start = PrivateOfferHandover.take(for: dispatch.id) else { return }
        offerText = DealMoney.typed(cents: start.amountCents)
        let from = DealTimes.date(start.window?.startAt)
        window = from.flatMap { from in goods?.slots.first { DealTimes.date($0.startAt) == from } }
    }
}

extension GoodsItemSection {
    private var canAsk: Bool {
        can?.offer == true || goods?.myOffer == nil
    }

    /// Typed and not sent yet: the list this is open beside asks before another row takes its place.
    private var hasMoreToSend: Bool {
        let asks = canAsk && !question.isEmpty && question != sentQuestion
        let offers = goods?.myOffer == nil && can?.offer == true && !offerText.isEmpty && offerText != sentOffer
        return asks || offers
    }

    /// A rental's photos, as it is picked up and as it comes back.
    private var takesPhotos: Bool {
        dispatch.routeMode == "item_rent" && (can?.pickedUp == true || can?.returned == true)
    }

    /// There is more than the item to show: offers, a next step or the record of how it went. The owner's own item that
    /// nobody has asked for yet is a page of its own.
    static func hasSteps(_ dispatch: DispatchDTO) -> Bool {
        let goods = dispatch.goods
        if goods?.item?.side == "want" { return goods?.item?.itemSpecs != nil }
        if dispatch.role != "requester" { return true }
        if !(goods?.offers ?? []).isEmpty || GoodsEndingsPanel.shows(dispatch) { return true }
        if DispatchStatusLook.isClosed(dispatch.status ?? "") {
            return goods?.otherPartyName != nil || !(dispatch.help?.payments ?? []).isEmpty
        }
        return ["scheduled", "in_motion", "reported_done"].contains(dispatch.status ?? "")
    }

    /// The record once it is over: with whom, and the money as it ended (the owner reads what they get and when).
    @ViewBuilder private var recordPanel: some View {
        let payments = dispatch.help?.payments ?? []
        if goods?.otherPartyName != nil || !payments.isEmpty {
            DispatchPanel(identifier: "goods.record") {
                if let name = goods?.otherPartyName { QuoteAmountRow(label: dispatch.role == "requester" ? "With" : "From", text: name) }
                if let proof = goods?.proof { GoodsConditionPhotos(proof: proof) }
                ForEach(Array(payments.enumerated()), id: \.offset) { _, payment in
                    if dispatch.role == "requester", payment.role != "deposit", let gets = payment.payeeGetsText {
                        QuoteAmountRow(label: "You get", text: gets, isTotal: true)
                    }
                    if payment.role == "deposit", let kept = goods?.rental?.keptCents, kept > 0 {
                        DispatchNote(
                            text: "\(BusinessMoneyFormat.money(kept)) of the \(payment.amountText ?? "") deposit kept; the rest went back.",
                            icon: .creditCard
                        )
                    } else if let words = payment.sentence {
                        DispatchNote(text: words, icon: .creditCard)
                    }
                }
            }
        }
    }

    /// The goods routes end an item: the owner takes it down while it is up, either side calls off a booking.
    @ViewBuilder private var endButton: some View {
        let up = dispatch.role == "requester" && ["drafting", "routing", "offers_ready"].contains(dispatch.status ?? "")
        let title = up ? (goods?.item?.side == "want" ? "Stop looking" : "Take it down") : "Call it off"
        let isBusy = actions.working == "unpublish" || actions.working == "cancel"
        if dispatch.isPrivateMatch {
            DealQuietButton(
                act: DealAct(title: title, isBusy: isBusy, isDestructive: true, identifier: "goods.end") { end(up) },
                rests: isBusy
            )
            .dialogsOpenHere { endDialog($0) }
        } else {
            GhostButton(title: title, isLoading: isBusy) { end(up) }
                .accessibilityIdentifier("goods.end")
                .dialogsOpenHere { endDialog($0) }
        }
    }

    /// Taking it down is undone with a tap; a booking that was called off isn't, so that is asked first.
    private func end(_ isUp: Bool) {
        if isUp { Task { await actions.unpublish() } } else { asksToEnd = true }
    }

    private func endDialog(_ content: some View) -> some View {
        content.confirmationDialog("Call it off?", isPresented: $asksToEnd, titleVisibility: .visible) {
            Button("Call it off", role: .destructive) { Task { await actions.cancel(relist: nil) } }
            Button("Keep it", role: .cancel) {}
        } message: {
            if let note = dispatch.cancelNote { Text(note) }
        }
    }
}
