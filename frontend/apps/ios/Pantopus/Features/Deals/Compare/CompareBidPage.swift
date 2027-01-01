//
//  CompareBidPage.swift
//  Pantopus
//
//  One bid on Compare bids (`docs/product/deal-agent/design-revision-2.html`, page 30): each thing the poster asked for, the
//  price with its parts, the helper's own words, and the way into the booking step.
//

import SwiftUI

/// One bid's own page: every row the poster asked for, the price, the helper's words, and the way on.
struct CompareBidPage: View {
    let model: CompareBidsModel
    let bidId: String
    let onOpenProfile: @MainActor (String) -> Void
    let onBack: @MainActor () -> Void
    let onAsk: (GigCompareBid) -> Void
    let onBegin: (GigTalkBeginning?) -> Void
    let onOpenTalk: (String) -> Void
    @Environment(\.isOpenedBesideList) private var isBeside
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var asksToRelease: GigReservation?
    @State private var asksToHold: GigCompareBid?

    /// This is the one Pantopus reserved: paid for or released, nothing else. A change would end that on the way.
    private var reserved: GigReservation? {
        model.page?.reservation.flatMap { $0.bidId == bidId ? $0 : nil }
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            if !isBeside { DealTopBar(title: model.bid(bidId)?.person.name ?? model.title, onBack: onBack) }
            ScrollView {
                if let bid = model.bid(bidId) {
                    content(bid)
                        .padding(.horizontal, Spacing.s4)
                        .padding(.top, isBeside ? Spacing.s5 : Spacing.s1)
                        .padding(.bottom, Spacing.s8)
                } else if model.hired == nil {
                    DealSkeleton().padding(.horizontal, Spacing.s4)
                }
            }
            .refreshable { await model.read() }
            // Beside the list, the list says it.
            .overlay(alignment: .bottom) { if !isBeside { CompareBidsToast(model: model) } }
            if let bid = model.bid(bidId), model.hired == nil { buttons(bid) }
        }
        .background(Theme.Color.appBg)
        .modifier(AsksToRelease(model: model, asked: $asksToRelease))
        .asksToHold($asksToHold, title: \.holdTitle) { bid in Task { await model.book(bid) } }
        // Withdrawn while it was open, or booked: back to the list, which says what there is.
        .onChange(of: model.bid(bidId) == nil || model.hired != nil) { _, gone in if gone { onBack() } }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("compareBid")
    }

    private func content(_ bid: GigCompareBid) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            head(bid)
            DealBadgeLabel(badge: bid.badge)
            if let time = bid.timeLine {
                Text(time)
                    .scaledFont(16)
                    .foregroundStyle(Theme.Color.appTextStrong)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("compareBid.time")
            }
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                ForEach(bid.rows ?? []) { row in
                    CompareBidRow(row: row)
                    PlaceRowDivider()
                }
                ForEach(Array((bid.extras ?? []).enumerated()), id: \.offset) { _, extra in
                    DealRow(label: extra.label, value: extra.value)
                    PlaceRowDivider()
                }
                if let fee = bid.feeLine {
                    DealRow(label: fee.label, value: fee.value, isStrong: true, identifier: "compareBid.total")
                } else {
                    DealRow(label: "Total", value: bid.totalShort ?? bid.totalLine, isStrong: true, identifier: "compareBid.total")
                }
            }
            if let line = bid.counterLine { DealNote(text: line).accessibilityIdentifier("compareBid.counterLine") }
            if let talk = bid.talk {
                GigTalkCard(isLive: talk.isLive, line: talk.line, badge: talk.badge, identifier: "compareBid.talk") { onOpenTalk(talk.id) }
            } else if let points = bid.propose?.canAsk, !points.isEmpty {
                TakenCareWideButton(
                    title: "Ask what\u{2019}s missing",
                    isEnabled: NetworkMonitor.shared.isOnline && model.busy == nil,
                    identifier: "compareBid.question"
                ) { onBegin(.question(bid, gigId: model.gigId)) }
            }
            if let message = bid.message, !message.isEmpty {
                DealOverline(text: "In their words")
                Text("\u{201C}\(message)\u{201D}")
                    .scaledFont(15)
                    .foregroundStyle(Theme.Color.appTextStrong)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .dealBox()
                    .accessibilityIdentifier("compareBid.message")
            }
            // Only where Pantopus was told something for this task could it have been reserved.
            if model.page?.deal != nil, reserved == nil {
                ReservationReceiptRow(gigId: model.gigId, bidId: bidId, about: bid.inTwo, asksFirst: true).id(bidId)
            }
        }
    }

    private func head(_ bid: GigCompareBid) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            if let badges = bid.person.badges, !badges.isEmpty {
                DealOverline(text: badges.joined(separator: " · "), isHeader: false)
            }
            let layout = typeSize.isAccessibilitySize
                ? AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.s1))
                : AnyLayout(HStackLayout(alignment: .center, spacing: Spacing.s3))
            layout {
                if !typeSize.isAccessibilitySize { BidderFace(person: bid.person, size: 46) }
                VStack(alignment: .leading, spacing: 1) {
                    if isBeside { DealHeading(text: bid.person.name) }
                    WrittenByPantopus(line: bid.byLine)
                    if let rating = bid.person.ratingLine {
                        Text(rating)
                            .scaledFont(14)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .accessibilityLabel(DealWords.spoken(rating: rating))
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                if let userId = bid.userId {
                    Button { onOpenProfile(userId) } label: {
                        Text("View profile")
                            .scaledFont(15, weight: .semibold)
                            .foregroundStyle(Theme.Color.primaryInk)
                            .frame(minHeight: 44)
                            .contentShape(Rectangle())
                            .pointerHighlightsWords()
                    }
                    .buttonStyle(.plain)
                    .accessibilityHint(bid.person.name)
                    .accessibilityIdentifier("compareBid.profile")
                }
            }
        }
    }

    private func buttons(_ bid: GigCompareBid) -> some View {
        let isBusy = model.busy == bid.id
        let mayTap = NetworkMonitor.shared.isOnline && model.busy == nil && !model.isSettling
        var quiet: DealAct?
        if model.page?.isAsked(bid) == true {
            quiet = nil
        } else if bid.isBeingPaid {
            quiet = DealAct(title: "Cancel payment setup", isEnabled: mayTap, identifier: "compareBid.letGo") {
                Task { await model.letGo(bid) }
            }
        } else if let reserved {
            quiet = reserved.cancel.map { cancel in
                DealAct(title: cancel.label, isEnabled: mayTap, identifier: "compareBid.release") { asksToRelease = reserved }
            }
        } else if let takeBack = bid.takeBack {
            quiet = DealAct(title: takeBack.label, isEnabled: mayTap, identifier: "compareBid.takeBack") {
                Task { await model.takeBack(bid) }
            }
        } else if let propose = bid.propose, propose.form != nil {
            // An offer for discussion takes the place of a change by message.
            quiet = DealAct(title: propose.label, isEnabled: mayTap, identifier: "compareBid.propose") {
                onBegin(.change(bid, gigId: model.gigId))
            }
        } else if let counter = bid.counter, bid.talk?.isLive != true {
            quiet = DealAct(title: counter.label, isEnabled: mayTap, identifier: "compareBid.ask") { onAsk(bid) }
        }
        return DealBottomBar(
            primary: DealAct(
                title: bid.isBeingPaid ? bid.review.label : reserved?.pay.label ?? bid.review.label,
                isEnabled: bid.review.enabled && mayTap && model.page?.isAsked(bid) != true,
                isBusy: isBusy,
                identifier: "compareBid.review"
            ) { asksToHold = bid },
            quiet: quiet,
            why: NetworkMonitor.shared.isOnline ? bid.review.why ?? model.unfinished(bid) : DealWords.offline
        )
    }
}

/// "✓ Haul away all bags", "✕ Haul away all bags: not included", "? …: not said".
struct CompareBidRow: View {
    let row: GigCompareBid.Row
    /// Closer together, inside an offer's card.
    var isTight = false
    /// The mark grows with the words beside it.
    @ScaledMetric(relativeTo: .body) private var mark: CGFloat = 16

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: Spacing.s3) {
            Icon(icon, size: mark, strokeWidth: 2.6, color: tint)
                .alignmentGuide(.firstTextBaseline) { $0[.bottom] - 2 }
                .accessibilityHidden(true)
            Text(row.text)
                .scaledFont(15)
                .foregroundStyle(row.known == .yes ? Theme.Color.appText : Theme.Color.appTextStrong)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.vertical, isTight ? 7 : 13)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(row.known == .yes ? "\(row.text): included" : row.text)
        .accessibilityIdentifier("compareBid.row.\(row.key)")
    }

    private var icon: PantopusIcon {
        switch row.known {
        case .yes: .check
        case .no: .x
        case .unknown: .helpCircle
        }
    }

    private var tint: Color {
        switch row.known {
        case .yes: Theme.Color.success
        case .no: Theme.Color.error
        case .unknown: Theme.Color.warning
        }
    }
}

/// What came of a tap, above the buttons.
struct CompareBidsToast: View {
    let model: CompareBidsModel

    var body: some View {
        if let message = model.toast {
            ToastView(message: message)
                .padding(.bottom, Spacing.s3)
                .transition(.move(edge: .bottom).combined(with: .opacity))
                .dismissToast(after: message) { model.toast = nil }
                .accessibilityIdentifier("compareBids.toast")
        }
    }
}

/// The photo the person shows, else their initials.
struct BidderFace: View {
    let person: GigCompareBid.Person
    let size: CGFloat

    var body: some View {
        Circle()
            .fill(Theme.Color.primary100)
            .frame(width: size, height: size)
            .overlay {
                Text(person.initials ?? GigDetailViewModel.initialsFromName(person.name))
                    .font(.system(size: size * 0.36, weight: .bold))
                    .foregroundStyle(Theme.Color.primaryInkStrong)
            }
            .overlay { AvatarPhoto(url: person.photoUrl.flatMap(URL.init(string:))) }
            .accessibilityHidden(true)
    }
}
