//
//  KeptForBuyer.swift
//  Pantopus
//
//  What stands on the buyer's own offer once the seller said yes, while no card is held (`docs/product/deal-agent/17-review-screens.html`,
//  83A, and `15-promise-screens.html`, 58). The one step that is missing is the button; everything else is a quiet row.
//

import SwiftUI

/// Under the heading: until when the card is held, or that nothing is to be paid.
struct KeptForBuyerLead: View {
    let kept: ItemReservation
    /// The card's form can be opened now.
    let canPay: Bool
    let onHandover: () -> Void
    let onHours: (HoursOfDeal) -> Void

    var body: some View {
        if let now = kept.now {
            HandoverCard(now: now, kept: kept, isSeller: false, onOpen: onHandover)
        } else if let pay = kept.pay {
            // When Pantopus holds the card by itself, or why it doesn't. The step that is theirs fits to it, and comes after it.
            if let words = kept.beforeHold { line(words).accessibilityIdentifier("myOffer.beforeHold") }
            if let change = kept.changeHours { ChangeHoursButton(link: change, onHours: onHours) }
            line(pay.line).accessibilityIdentifier("myOffer.payStep")
            if !canPay {
                DealCard(
                    title: "We can\u{2019}t open the card form right now. Try again in a moment.",
                    tone: .warning,
                    identifier: "myOffer.cannotPay"
                )
            }
        } else if let lead = kept.lead {
            DealCard(title: lead, line: kept.line, tone: .info, identifier: "myOffer.kept")
        }
    }

    private func line(_ words: String) -> some View {
        Text(words)
            .scaledFont(16)
            .foregroundStyle(Theme.Color.appText)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, 2)
    }
}

/// Under the offer's rows: the other ways on, each as quiet as the next.
struct KeptForBuyerRows: View {
    let kept: ItemReservation
    let model: MyItemOfferModel
    let offer: ListingOfferDTO
    /// Whoever paid another way ends it here.
    let endsByHand: Bool
    let onMessage: () -> Void
    @State private var showsOther = false

    private var rests: Bool {
        model.busy != nil || !NetworkMonitor.shared.isOnline
    }

    var body: some View {
        if kept.now == nil {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                    HandoverRow(title: "Message the seller", rests: false, identifier: "myOffer.message") { onMessage() }
                    if let other = kept.pay?.other {
                        PlaceRowDivider()
                        HandoverRow(title: other.label, isOpen: showsOther, rests: false, identifier: "myOffer.other") {
                            withAnimation(.easeInOut(duration: 0.2)) { showsOther.toggle() }
                        }
                        if showsOther {
                            DealNote(text: other.line).padding(.bottom, Spacing.s2)
                            if endsByHand { haveIt }
                        }
                    } else if endsByHand {
                        PlaceRowDivider()
                        haveIt
                    }
                    if let release = kept.cancel {
                        PlaceRowDivider()
                        HandoverRow(
                            title: release.label,
                            isDestructive: true,
                            isBusy: model.busy == .letGo,
                            rests: rests,
                            identifier: "myOffer.letGo"
                        ) { model.asking = MyItemOfferModel.letsGo(release.label) }
                    }
                }
                ForEach([kept.whatHappens, kept.othersSee].compactMap(\.self), id: \.self) { words in
                    VStack(alignment: .leading, spacing: 2) {
                        DealOverline(text: words.title)
                        DealNote(text: words.line)
                    }
                }
            }
        }
    }

    private var haveIt: some View {
        HandoverRow(title: "I have it", isBusy: model.busy == .haveIt, rests: rests, identifier: "myOffer.haveIt") {
            model.asking = MyItemOfferModel.haveIt(offer)
        }
    }
}
