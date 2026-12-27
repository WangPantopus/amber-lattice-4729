//
//  SellingView.swift
//  Pantopus
//
//  Everything you sell, in one place (`docs/product/deal-agent/14-private-and-home-screens.html`, 40 and 41): public listings and private
//  matches in one list, what waits for an answer first. A public offer opens its own page; a private one opens over the list, without
//  a name. On a big screen what waits for an answer stands beside everything else.
//

import SwiftUI

struct SellingView: View {
    let onSell: @MainActor () -> Void
    let onBack: @MainActor () -> Void
    @State private var model = SellingModel()
    @State private var place: ItemPlace?
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        VStack(spacing: Spacing.s0) {
            DealTopBar(title: "Selling", onBack: onBack)
            ScrollView {
                content
                    .wideColumnsMargins()
                    .padding(.top, Spacing.s1)
                    .padding(.bottom, Spacing.s8)
            }
            .refreshable { await model.read() }
            .overlay(alignment: .bottom) { toast }
        }
        .background(Theme.Color.appBg)
        .wideColumnsScreen()
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .task { await model.follow() }
        .onChange(of: scenePhase) { _, phase in if phase == .active { Task { await model.read() } } }
        .onChange(of: place) { _, now in if now == nil { Task { await model.read() } } }
        .sheet(isPresented: Binding(get: { model.opened != nil }, set: { if !$0 { model.opened = nil } })) {
            PrivateOfferSheet(model: model) { id in
                model.opened = nil
                place = .privately(id)
            }
        }
        .navigationDestination(item: $place) { place in
            ItemPlaceView(place: place) { self.place = nil }
                .readableColumn()
                .toolbar(.hidden, for: .navigationBar)
                .pushedPage(place)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("selling")
    }

    @ViewBuilder private var content: some View {
        switch model.stage {
        case .reading:
            DealSkeleton(rows: 5)
        case let .unread(words):
            DealUnread(words: words) { await model.read() }
                .padding(.top, Spacing.s16)
        case .ready:
            if let page = model.page { items(page) }
        }
    }

    @ViewBuilder
    private func items(_ page: SellingPage) -> some View {
        if let empty = page.empty {
            EmptyState(
                icon: .tag,
                headline: empty.title,
                subcopy: empty.line ?? "",
                cta: EmptyState.CTA(title: "Sell something") { onSell() }
            )
            .padding(.top, Spacing.s10)
            .frame(maxWidth: .infinity)
            .accessibilityIdentifier("selling.empty")
        } else {
            WideColumns {
                DealHeading(text: page.countLine ?? "What you sell")
                    .padding(.bottom, Spacing.s5)
                    .placeColumn(.leading, order: 0)
                ForEach(Array(page.items.enumerated()), id: \.element.id) { index, item in
                    SellingCard(item: item, onOpen: { open(item) }, onOffer: { open($0, of: item) })
                        .padding(.bottom, Spacing.s5)
                        .placeColumn(stands(item, at: index, in: page) ? .leading : .trailing, order: index + 1)
                }
                DecisionButton(act: Decision.Act(id: "sell", title: "Sell something")) { onSell() }
                    .padding(.top, Spacing.s2)
                    .accessibilityIdentifier("selling.sell")
                    .placeColumn(page.items.count > 1 ? .trailing : .leading, order: page.items.count + 1)
            }
        }
    }

    /// What waits for an answer first, in the first column. Where all of them wait, or none, they take turns.
    private func stands(_ item: SellingItem, at index: Int, in page: SellingPage) -> Bool {
        let waiting = page.items.filter { $0.state == "offers" }.count
        return waiting == 0 || waiting == page.items.count ? index.isMultiple(of: 2) : item.state == "offers"
    }

    private func open(_ item: SellingItem) {
        place = item.ref.isPrivate ? .privately(item.ref.id) : .listing(item.ref.id)
    }

    private func open(_ offer: ItemInboxOffer, of item: SellingItem) {
        if item.ref.isPrivate {
            model.forget()
            model.opened = offer.id
        } else {
            place = .offers(listingId: item.ref.id, offer: offer.id)
        }
    }

    @ViewBuilder private var toast: some View {
        if let message = model.toast {
            ToastView(message: message)
                .padding(.bottom, Spacing.s3)
                .transition(.move(edge: .bottom).combined(with: .opacity))
                .dismissToast(after: message) { model.toast = nil }
                .accessibilityIdentifier("selling.toast")
        }
    }
}

/// One thing: which kind it is, what is asked, where it stands, and its offers in the server's order. No list has a yes in it.
private struct SellingCard: View {
    let item: SellingItem
    let onOpen: () -> Void
    let onOffer: (ItemInboxOffer) -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button(action: onOpen) {
                HStack(alignment: .center, spacing: Spacing.s3) {
                    picture
                    VStack(alignment: .leading, spacing: 2) {
                        Text(item.audienceLine)
                            .scaledFont(12, weight: .semibold)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                        Text(item.title)
                            .scaledFont(17, weight: .semibold)
                            .foregroundStyle(Theme.Color.appText)
                        Text([item.askingLine, item.statusLine].compactMap(\.self).joined(separator: " · ").dotsStay)
                            .scaledFont(14)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                        DealBadgeLabel(badge: item.badge).padding(.top, 2)
                    }
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    Icon(.chevronRight, size: 16, strokeWidth: 2.25, color: Theme.Color.appTextMuted)
                        .accessibilityHidden(true)
                }
                .padding(.vertical, Spacing.s3)
                .contentShape(Rectangle())
                .pointerTextRowHover()
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits([.isButton, .isHeader])
            .accessibilityIdentifier("selling.item.\(item.ref.id)")
            if let words = item.noPick { DealNote(text: words).padding(.bottom, Spacing.s2) }
            ForEach(item.offers) { offer in
                PlaceRowDivider()
                row(offer)
                if item.recommendation?.offerId == offer.id, let line = item.recommendation?.line {
                    DealWhy(line: line, identifier: "selling.why.\(offer.id)")
                }
            }
        }
        .padding(.horizontal, Spacing.s4)
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).strokeBorder(Theme.Color.appBorder, lineWidth: 1))
        .accessibilityElement(children: .contain)
    }

    private func row(_ offer: ItemInboxOffer) -> some View {
        Button { onOffer(offer) } label: {
            HStack(alignment: .center, spacing: Spacing.s3) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(offer.view.title.dotsStay)
                        .scaledFont(16, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                    Text((offer.whoLine ?? offer.name).dotsStay)
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                    if offer.status == "accepted", let note = offer.view.note {
                        Text(note).scaledFont(14).foregroundStyle(Theme.Color.appTextStrong)
                    }
                }
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                Text(offer.isLive ? "Review" : "Look")
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(Theme.Color.primaryInk)
                Icon(.chevronRight, size: 14, strokeWidth: 2.4, color: Theme.Color.primaryInk)
                    .accessibilityHidden(true)
            }
            .padding(.vertical, Spacing.s3)
            .contentShape(Rectangle())
            .pointerTextRowHover()
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("selling.offer.\(offer.id)")
    }

    @ViewBuilder private var picture: some View {
        if !typeSize.isAccessibilitySize {
            if let url = item.photo.flatMap(URL.init(string:)) {
                AsyncImage(url: url) { image in
                    image.resizable().scaledToFill()
                } placeholder: {
                    Theme.Color.appSurfaceSunken
                }
                .frame(width: 64, height: 64)
                .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .accessibilityHidden(true)
            } else {
                // Its kind as a drawing, never an empty box.
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .fill(Theme.Color.primary50)
                    .frame(width: 64, height: 64)
                    .overlay(Icon(.shoppingBag, size: 24, color: Theme.Color.primaryInk))
                    .accessibilityHidden(true)
            }
        }
    }
}

/// One offer on a private match, over the list: no face, no name, no message and no other price. Its buttons are the server's.
private struct PrivateOfferSheet: View {
    @Bindable var model: SellingModel
    /// The thing's own page, where a note for the pickup is added.
    let onOpenThing: (String) -> Void

    var body: some View {
        VStack(spacing: Spacing.s0) {
            DealSheetBar(title: "An offer", isBusy: model.busy != nil) { model.opened = nil }
            ScrollView {
                Group {
                    if let (item, offer) = model.offer(model.opened) {
                        said(item, offer)
                    } else {
                        DealCard(title: "This offer isn\u{2019}t here any more.", identifier: "privateOffer.gone")
                    }
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.top, Spacing.s2)
                .padding(.bottom, Spacing.s6)
            }
            .bringsRefusalIntoSight(model.problem)
            if let (_, offer) = model.offer(model.opened) { buttons(offer) }
        }
        .background(Theme.Color.appBg)
        .alert(
            model.asking?.title ?? "",
            isPresented: Binding(get: { model.asking != nil }, set: { if !$0 { model.asking = nil } }),
            presenting: model.asking
        ) { question in
            Button(question.yes, role: question.control.style == "destructive" ? .destructive : nil) { Task { await model.run(question) } }
            Button(question.no, role: .cancel) {}
        } message: { Text($0.body) }
        .keepsTypedWords(false, isBusy: model.busy != nil)
        .closesOnEscape(enabled: model.busy == nil) { model.opened = nil }
        .cardIdealHeight(780)
        .presentationDetentsFittingContentOnIPad([.large])
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("privateOffer")
    }

    private func said(_ item: SellingItem, _ offer: ItemInboxOffer) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            VStack(alignment: .leading, spacing: Spacing.s1) {
                PrivateLabel(words: item.audienceLine)
                DealPrice(text: offer.view.title)
                DealBadgeLabel(badge: offer.badge)
                DealNote(text: [item.title, offer.whoLine].compactMap(\.self).joined(separator: " · "))
            }
            DealRowGroup(rows: offer.view.rows, identifier: "privateOffer.rows")
            if let money = offer.view.money {
                DealOverline(text: "Only you see this")
                DealRowGroup(rows: money.rows, identifier: "privateOffer.money")
            }
            if let why = offer.why { DealWhy(line: why, identifier: "privateOffer.why") }
            if let line = offer.noteLine { DealCard(title: line, tone: .warning, identifier: "privateOffer.falls") }
            if let note = offer.view.note { DealNote(text: note).accessibilityIdentifier("privateOffer.note") }
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                DealRow(label: "A note for the pickup", value: "On its own page", opens: true, identifier: "privateOffer.thing") {
                    onOpenThing(item.ref.id)
                }
            }
            if let problem = model.problem {
                DealCard(title: problem, tone: .warning, identifier: "privateOffer.problem").id(RefusalInSight.place)
            }
        }
    }

    @ViewBuilder
    private func buttons(_ offer: ItemInboxOffer) -> some View {
        let controls = offer.view.controls.filter { $0.send?.endpoint != nil }
        if !controls.isEmpty {
            let main = controls.first { $0.style == "filled" }
            let other = controls.first { $0.style != "filled" }
            DealBottomBar(
                primary: main.map { act($0, offer) },
                quiet: other.map { act($0, offer) },
                why: NetworkMonitor.shared.isOnline ? main?.why : DealWords.offline
            )
        }
    }

    private func act(_ control: ItemOfferView.Control, _ offer: ItemInboxOffer) -> DealAct {
        DealAct(
            title: control.label,
            isEnabled: control.enabled && NetworkMonitor.shared.isOnline && model.busy == nil,
            isBusy: model.busy == control.kind,
            isDestructive: control.style == "destructive",
            identifier: "privateOffer.\(control.kind)"
        ) { model.ask(control, about: offer) }
    }
}
