//
//  HandoverView.swift
//  Pantopus
//
//  The page on which an item changes hands with its buyer's card held (`docs/product/deal-agent/15-promise-screens.html`, 59 and 62,
//  `17-review-screens.html`, 82, and `13-spending-design.html`, 3 of 5). One for both people; the one who sells reads other words.
//  What can't be done yet is there, quiet, with when it can. "Paid" is only said once the server says so.
//

import SwiftUI

extension HandoverModel {
    /// How often its page is read again, and when a button's time comes.
    struct Rhythm: Hashable {
        let seconds: Double
        let next: Date?
    }

    /// The state, and what was said in it. "We're looking at it" can be there before the buyer says what is wrong, or the seller that
    /// they have it, and "Checking payment" before one of them says who has it: both keep their names then.
    static func standing(_ now: HandoverNow?) -> String? {
        now.map { now in
            let told = [now.problem == nil, now.handedOver?.done == true, now.dontHave == nil, now.stillHave == nil]
            return "\(now.state)|\(told)"
        }
    }

    /// The step went, so this is always true. Under another title the page says so by itself, under the same one it is said here.
    func arrived(_ step: Step, under title: String?) -> Bool {
        let told: String? = switch step {
        case .problem: "You\u{2019}ve told us what\u{2019}s wrong."
        case .handedOver: "You\u{2019}ve told us that they have it."
        default: nil
        }
        if let told, now?.title == title { said = Said(step: step, words: told) }
        return true
    }
}

/// Where the page leads, given by whoever opened it.
struct HandoverPlaces {
    let onBack: @MainActor () -> Void
    /// The chat with the other one.
    let onMessage: @MainActor (ListingOfferUserDTO) -> Void
    /// The buyer's own offer, to look at what the seller corrected.
    let onLookAgain: @MainActor () -> Void
    /// The seller's own page of this offer, where the sale can be ended by hand.
    var onSeeOffer: (@MainActor (String) -> Void)?
    /// It stands somewhere else now: a list beside this page says so too.
    var onChanged: @MainActor () -> Void = {}
}

struct HandoverView: View {
    @State private var model: HandoverModel
    private let places: HandoverPlaces
    @Environment(\.scenePhase) private var phase
    /// Under another page it doesn't read.
    @State private var screen = ScreenOnTop()
    /// "Change hours", where Pantopus waits for them.
    @State private var changing: HoursOfDeal?

    init(model: HandoverModel, places: HandoverPlaces) {
        _model = State(initialValue: model)
        self.places = places
    }

    private var heading: String {
        if model.isSeller { return "Handover to \(model.partnerName ?? "the buyer")" }
        return model.title ?? "Handover"
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            DealTopBar(title: heading, onBack: places.onBack)
            ScrollViewReader { proxy in
                ScrollView {
                    content
                        .wideColumnsMargins()
                        .padding(.top, Spacing.s1)
                        .padding(.bottom, Spacing.s8)
                }
                .scrollDismissesKeyboard(.interactively)
                .refreshable { await model.read() }
                // Another state is read from its top. So is the same one, once somebody said something in it.
                .onChange(of: HandoverModel.standing(model.now)) { before, _ in
                    if before != nil { withAnimation(.easeInOut(duration: 0.25)) { proxy.scrollTo(HandoverStanding.place, anchor: .top) } }
                }
                // So is another time that was suggested, or answered.
                .onChange(of: model.now?.time?.open?.id) {
                    withAnimation(.easeInOut(duration: 0.25)) { proxy.scrollTo(first, anchor: .top) }
                }
                .onChange(of: model.said) { _, said in
                    guard let said else { return }
                    // What is said about a time belongs to what stands above it.
                    let (place, anchor) = said.step == .time ? (first, UnitPoint.top) : (HandoverSaid.place, .center)
                    withAnimation(.easeInOut(duration: 0.25)) { proxy.scrollTo(place, anchor: anchor) }
                    AccessibilityNotification.Announcement(said.words).post()
                }
            }
        }
        .background(Theme.Color.appBg)
        .toolbar(.hidden, for: .navigationBar)
        .onChange(of: model.offer?.badge) { before, _ in if before != nil { places.onChanged() } }
        .wideColumnsScreen()
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .task { await model.read() }
        .task { await GigRoom.hearItemOffers { if model.busy == nil { await model.read() } } }
        .watched(by: screen)
        .task(id: phase == .active ? model.rhythm : nil) {
            if phase == .active { await model.follow(model.rhythm) { screen.isOnTop } }
        }
        .onChange(of: phase) { _, now in if now == .active, screen.isOnTop { Task { await model.read() } } }
        .sheet(item: $model.sheet) { HandoverSheet(sheet: $0, model: model) }
        .modifier(AsksAtHandover(model: model))
        .changesHoldHours($changing) { words, kind in
            if kind == .error { model.said = .init(step: .hold, words: words) }
            Task { await model.read() }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("handover")
    }

    /// The first thing on the page.
    private var first: String {
        model.now?.time?.open == nil ? HandoverStanding.place : HandoverTimeOpen.place
    }

    @ViewBuilder private var content: some View {
        switch model.stage {
        case .reading:
            DealSkeleton(rows: 4)
        case let .unread(words):
            VStack(alignment: .leading, spacing: Spacing.s4) {
                DealUnread(words: words) { await model.read() }
                    .padding(.top, Spacing.s10)
                // At a door without a connection the code is all that is needed.
                if model.code != nil {
                    DecisionButton(act: Decision.Act(id: "code", title: "Show the code", style: .outlined)) { model.openCode() }
                        .accessibilityIdentifier("handover.code")
                }
            }
        case .ready:
            if let offer = model.offer, let now = model.now {
                WideColumns {
                    top(offer, now)
                        .padding(.bottom, Spacing.s4)
                        .placeColumn(.leading, order: 0)
                    HandoverActions(model: model, offer: offer, now: now, places: places) { changing = $0 }
                        .placeColumn(.trailing, order: 1)
                }
            } else if let offer = model.offer, offer.status == "accepted", let kept = offer.reservation {
                HandoverKept(model: model, offer: offer, kept: kept, places: places) { changing = $0 }
            } else {
                HandoverIsOver(model: model, onLookAgain: places.onLookAgain)
            }
        }
    }

    private func top(_ offer: ListingOfferDTO, _ now: HandoverNow) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            // It waits for an answer: above everything else.
            if let open = now.time?.open { HandoverTimeOpen(model: model, open: open).id(HandoverTimeOpen.place) }
            HandoverStanding(now: now, badge: offer.badge, isSeller: model.isSeller).id(HandoverStanding.place)
            if !model.isSeller { HoldFreeUntil(offer: offer) }
            if let warning = now.warning { DealCard(title: warning, tone: .warning, identifier: "handover.warning") }
            // A wrong code is said at its field.
            if let said = model.said, !(said.step == .code && now.code?.enabled == true) { HandoverSaid(words: said.words) }
            if model.isSeller, let title = model.title { DealOverline(text: title) }
            DealRowGroup(rows: rows(offer), identifier: "handover.rows")
            if let words = DealTimes.note(zone: offer.view?.terms?.window?.zone, place: "the item") { DealNote(text: words) }
        }
    }

    private func rows(_ offer: ListingOfferDTO) -> [DealRowDTO] {
        guard let rows = offer.view?.rows, !rows.isEmpty else { return [DealRowDTO(label: "Payment total", value: model.price)] }
        // What Pantopus held by itself says how much of the month it takes.
        guard let month = offer.receipt?.month, offer.reservation?.now?.state == "held" else { return rows }
        return rows + [DealRowDTO(label: month.line, value: month.text)]
    }
}

/// Where it stands: the largest words of the page.
struct HandoverStanding: View {
    static let place = "handover.standing"

    let now: HandoverNow
    let badge: DealBadge?
    let isSeller: Bool

    /// Green only for what is paid. Somebody who is asked something has to answer.
    static func tone(_ now: HandoverNow, isSeller: Bool) -> DealCard.Tone {
        switch now.state {
        case "paid": .good
        case "problem", "hold_ended": .warning
        case "asked": isSeller ? .warning : .info
        case "canceled": .plain
        default: .info
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            Text(now.title)
                .scaledFont(21, weight: .bold)
                .accessibilityAddTraits(.isHeader)
            // "Paid $38" needs no "Paid" under it.
            if badge.map({ $0.line != nil || !now.title.hasPrefix($0.label) }) == true {
                DealBadgeLabel(badge: badge, on: Self.tone(now, isSeller: isSeller))
            }
            Text(now.line).scaledFont(16)
            if let note = now.note {
                Text(note)
                    .scaledFont(15)
                    .foregroundStyle(Theme.Color.appTextStrong)
            }
        }
        .foregroundStyle(Theme.Color.appText)
        .fixedSize(horizontal: false, vertical: true)
        .dealBox(tone: Self.tone(now, isSeller: isSeller))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("handover.standing")
    }
}

/// Why a step didn't happen, or that it arrived. Being second is no failure, so it stands in the page's own place.
struct HandoverSaid: View {
    static let place = "handover.said"

    let words: String

    var body: some View {
        DealCard(title: words, identifier: "handover.said").id(Self.place)
    }
}

/// The way to the page: on the listing, on the buyer's own offer and on the seller's.
struct HandoverCard: View {
    let now: HandoverNow
    let kept: ItemReservation?
    /// Nil where it stands on the page already.
    var badge: DealBadge?
    let isSeller: Bool
    let onOpen: () -> Void

    /// A seller reads that it isn't paid, and in bold not to hand it over, wherever this card stands.
    private var words: (line: String, strong: String?) {
        guard isSeller else { return (now.line, nil) }
        guard now.state == "held", let line = kept?.line else { return (now.line, now.warning) }
        guard let warning = now.warning, line.hasSuffix(warning) else { return (line, nil) }
        return (line.dropLast(warning.count).trimmingCharacters(in: .whitespaces), warning)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            // Its notice opens the listing: another time that waits for an answer stands over everything else there, too.
            if let open = now.time?.open, !open.mine {
                DealCard(
                    title: open.title,
                    line: "\(open.when). \(open.line)".dotsStay,
                    tone: .info,
                    opens: true,
                    identifier: "handover.card.time",
                    action: onOpen
                )
            }
            DealCard(
                title: now.title,
                line: words.line,
                strong: words.strong,
                tone: HandoverStanding.tone(now, isSeller: isSeller),
                badge: badge,
                opens: true,
                identifier: "handover.card",
                action: onOpen
            )
        }
    }
}

/// No card is held, or not any more. It never reads as if anything was paid.
private struct HandoverIsOver: View {
    let model: HandoverModel
    let onLookAgain: @MainActor () -> Void

    private var words: (title: String, line: String?) {
        guard let offer = model.offer else {
            return ("There\u{2019}s nothing to hand over here.", "It may be someone else\u{2019}s, or it\u{2019}s gone.")
        }
        // The switch may have gone off under it; the hold hasn't.
        if offer.isCardHeld {
            return model.isSeller
                ? ("Their card is held for this.", "You haven\u{2019}t been paid yet. Don\u{2019}t hand it over until it says Paid.")
                : ("Your card is held for this.", "You\u{2019}re charged only when you confirm that you have it: on the listing.")
        }
        switch offer.status {
        case "accepted":
            let line = model.isSeller
                ? "You haven\u{2019}t been paid in Pantopus. Don\u{2019}t hand it over unless you were paid another way."
                : "Nothing was charged. Agree with the seller on how you pay before you take it."
            return ("No card is held for this right now.", line)
        case "completed":
            let isDone = offer.badge.map { ["paid", "completed"].contains($0.key) } ?? true
            return (isDone ? "This sale is done." : "This sale is over.", nil)
        default:
            return ("This was let go.", model.isSeller ? "Don\u{2019}t hand it over." : "Your card isn\u{2019}t charged for it.")
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if let said = model.said { HandoverSaid(words: said.words) }
            DealCard(
                title: words.title,
                line: words.line,
                tone: model.offer?.status == "accepted" ? .warning : .plain,
                badge: model.offer?.badge,
                identifier: "handover.none"
            )
            // What Pantopus did by itself can be read afterwards, too.
            if !model.isSeller, let offer = model.offer, offer.receipt != nil {
                PlaceGroupSurface(horizontalPadding: Spacing.s4) { HoldReceiptRow(offer: offer) }
            }
            DealQuietButton(act: DealAct(title: "See the listing", identifier: "handover.listing", run: onLookAgain))
        }
        .padding(.top, Spacing.s4)
        // One column: on a half folded Duo it keeps to one page.
        .readableColumnBesideFold()
    }
}

/// The question before a step that can't be undone.
private struct AsksAtHandover: ViewModifier {
    @Bindable var model: HandoverModel

    func body(content: Content) -> some View {
        content.alert(
            model.asking?.title ?? "",
            isPresented: Binding(get: { model.asking != nil }, set: { if !$0 { model.asking = nil } }),
            presenting: model.asking
        ) { question in
            Button(question.yes, role: question.step == .cancel ? .destructive : nil) { Task { await model.run(question.step) } }
            Button(question.no, role: .cancel) {}
        } message: { Text($0.body) }
    }
}
