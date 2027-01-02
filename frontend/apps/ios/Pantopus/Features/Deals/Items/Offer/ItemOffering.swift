//
//  ItemOffering.swift
//  Pantopus
//
//  What a buyer does about offers on a listing's page: make one, look at their own, and say that they have the item.
//

import Observation
import SwiftUI

@Observable
@MainActor
final class ItemOffering {
    /// What follows once their offer's page has closed.
    enum Next {
        case message, pay
        /// The page on which it changes hands, of this offer.
        case handover(String)
    }

    /// The form of a new one.
    var making: ItemOfferModel?
    /// "Suggest terms first", and the discussion that is open.
    var beginning: ItemTalkOfferModel?
    var talk: OpenedTalk?
    /// The page on which it changes hands, of which offer.
    var handover: String?
    /// Their own, as it was when its page opened.
    var own: ListingOfferDTO?
    /// The question asked over the listing itself: "Do you have it?".
    var confirming: MyItemOfferModel.Question?
    /// Why it couldn't be: about money, so it stays until it was read.
    var refused: String?
    @ObservationIgnored var next: Next?

    /// `words`: what was just sent, where that opened it.
    struct OpenedTalk: Hashable {
        let id: String
        var words: String?
    }

    func suggest(_ start: ItemTalkList.Start, listingId: String) {
        beginning = ItemTalkOfferModel(
            listingId: listingId, about: .first, form: start.form, heading: start.label, line: start.line, isBuyer: true
        )
    }

    func make(_ listing: ListingDTO, given: ItemTerms? = nil) {
        var known = listing.item?.said ?? [:]
        if let condition = listing.condition {
            known["condition"] = "Condition: \(condition.replacingOccurrences(of: "_", with: " "))"
        }
        making = ItemOfferModel(listingId: listing.id, title: listing.title ?? "", known: known, given: given)
    }

    func showOwn(_ offer: ListingOfferDTO?) {
        next = nil
        own = offer
    }

    func askToConfirm(_ offer: ListingOfferDTO?) {
        confirming = offer.map(MyItemOfferModel.haveIt)
    }
}

struct OffersOnItem: ViewModifier {
    @Bindable var offering: ItemOffering
    let listing: ListingDetailViewModel
    let listingId: String
    let onMessage: () -> Void
    let onPay: () -> Void
    let onSaid: (String, ToastKind) -> Void
    /// The item, where it is open to trades, and what follows one that was offered.
    var tradeFor: ListingDTO?
    var onTraded: () -> Void = {}
    @Environment(RootTabModel.self) private var rootTabs: RootTabModel?
    @State private var steps: MyItemOfferModel?
    @Environment(\.scenePhase) private var phase

    func body(content: Content) -> some View {
        content
            // The seller may have answered or corrected something meanwhile.
            .onChange(of: phase) { _, now in if now == .active { readAgain() } }
            .onChange(of: offering.own?.id) { _, id in if id != nil { readAgain() } }
            .alert(
                offering.refused ?? "",
                isPresented: Binding(get: { offering.refused != nil }, set: { if !$0 { offering.refused = nil } })
            ) { Button("OK", role: .cancel) {} }
            .sheet(item: $offering.making) { model in
                ItemOfferSheet(
                    model: model,
                    onSent: { words in ends(words, .success) },
                    onOver: { words in ends(words, .neutral) },
                    onAddHome: {
                        offering.making = nil
                        rootTabs?.openHomeToVerify()
                    },
                    onClose: { offering.making = nil },
                    tradeFor: tradeFor,
                    // swiftlint:disable:next trailing_closure
                    onTraded: { words in
                        ends(words, .success)
                        onTraded()
                    }
                )
            }
            .modifier(BeginsItemTalk(
                beginning: $offering.beginning,
                name: nil,
                onBegan: { talkId, words in
                    offering.talk = ItemOffering.OpenedTalk(id: talkId, words: words.text)
                    Task { await listing.refresh() }
                },
                onStale: { words in
                    onSaid(words, .error)
                    Task { await listing.refresh() }
                }
            ))
            .navigationDestination(item: $offering.talk) { talk in
                ItemPlaceView(place: .talk(listingId: listingId, id: talk.id), says: talk.words) { offering.talk = nil }
                    .readableColumn()
                    .toolbar(.hidden, for: .navigationBar)
                    .pushedPage(talk)
            }
            .onChange(of: offering.talk) { _, talk in if talk == nil { readAgain() } }
            .navigationDestination(item: $offering.handover) { offer in
                ItemPlaceView(place: .handover(listingId: listingId, offer: offer), onLookAgain: lookAgain) { offering.handover = nil }
                    .readableColumn()
                    .toolbar(.hidden, for: .navigationBar)
                    .pushedPage(offer)
            }
            .onChange(of: offering.handover) { _, offer in if offer == nil { readAgain() } }
            .sheet(item: $offering.own, onDismiss: goOn) { opened in own(opened) }
            .alert(
                offering.confirming?.title ?? "",
                isPresented: Binding(get: { offering.confirming != nil }, set: { if !$0 { offering.confirming = nil } }),
                presenting: offering.confirming
            ) { question in
                Button(question.yes) { Task { await confirm() } }
                Button(question.no, role: .cancel) {}
            } message: { Text($0.body) }
    }

    /// Back on the listing, their own offer opens with what the seller corrected.
    private func lookAgain() {
        offering.handover = nil
        Task {
            try? await Task.sleep(for: .milliseconds(600))
            offering.showOwn(listing.ownOffer)
        }
    }

    private func readAgain() {
        guard DealItemsFlags.shared.isOn, listing.rawListing?.item != nil else { return }
        Task { await listing.refresh() }
    }

    private func ends(_ words: String, _ kind: ToastKind) {
        offering.making = nil
        onSaid(words, kind)
        Task { await listing.refresh() }
    }

    // MARK: Their own

    private func own(_ opened: ListingOfferDTO) -> some View {
        // As it is now, while it is still theirs to look at.
        let offer = listing.ownOffer.flatMap { $0.id == opened.id ? $0 : nil } ?? opened
        let model = steps ?? MyItemOfferModel(listingId: listing.rawListing?.id ?? opened.listingId ?? "")
        return MyItemOfferSheet(
            title: listing.rawListing?.title ?? "",
            offer: offer,
            isOnSale: listing.rawListing.map { $0.status == "active" } ?? true,
            zone: offer.view?.terms?.window?.zone ?? listing.rawListing?.item?.handoff?.zone,
            model: model,
            pay: listing.canPay ? DealAct(
                title: offer.reservation?.pay?.button ?? "Continue checkout", identifier: "myOffer.pay"
            ) { leave(for: .pay) } : nil,
            onMessage: { leave(for: .message) },
            onHandover: { leave(for: .handover(offer.id)) },
            onStep: { step in Task { await run(step, offer, model) } },
            onHours: { words, kind in
                if kind == .error { model.say(words) }
                Task { await listing.refresh() }
            },
            onClose: { offering.own = nil }
        )
        .onAppear { if steps == nil { steps = model } }
        // A card that Pantopus holds a moment later is told, and nothing else on this page would say so.
        .task { await GigRoom.hearItemOffers { if model.busy == nil { await listing.refresh() } } }
    }

    private func leave(for next: ItemOffering.Next) {
        offering.next = next
        offering.own = nil
    }

    private func goOn() {
        steps = nil
        switch offering.next {
        case .message: onMessage()
        case .pay: onPay()
        case let .handover(id): offering.handover = id
        case nil: break
        }
        offering.next = nil
    }

    private func run(_ step: MyItemOfferModel.Step, _ offer: ListingOfferDTO, _ model: MyItemOfferModel) async {
        let went = await model.run(step, on: offer)
        // What the listing says now decides, whichever way it went.
        await listing.refresh()
        switch went {
        case .asksAgain:
            break
        case let .done(words):
            // After a yes the same page goes on with what comes next.
            if ![.agree, .agreeOverLimit].contains(step) { offering.own = nil }
            onSaid(words, .success)
        case .stays:
            guard listing.ownOffer?.id != offer.id else { return }
            offering.own = nil
            onSaid(model.problem ?? DealWords.gone, .error)
        }
    }

    /// Over the listing itself, also while the other new screens are off.
    private func confirm() async {
        guard let offer = listing.acceptedOffer else { return }
        let model = MyItemOfferModel(listingId: listing.rawListing?.id ?? offer.listingId ?? "")
        let went = await listing.whileConfirming { await model.run(.haveIt, on: offer) }
        await listing.refresh()
        switch went {
        case let .done(words): onSaid(words, .success)
        case .stays, .asksAgain: offering.refused = model.problem ?? DealWords.unsure
        }
    }
}
