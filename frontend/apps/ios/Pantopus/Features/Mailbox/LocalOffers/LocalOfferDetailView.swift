//
//  LocalOfferDetailView.swift
//  Pantopus
//
//  The interactive A17.5 coupon (Wave E, Surface 2; `docs/designs/A17/coupon.jsx`
//  as the Wave E prototype evolves it): the perforated ticket, "Order with 25%
//  off" and the in-store QR, the calm row of Save to Vault · Directions ·
//  Share with household, the fine print, and an always-visible footer to stop
//  a business or open the household's offer settings. A postcard or a
//  customer note shows its words in place of the coupon's actions.
//
//  Nothing here says "earn" unless the server said this read can be paid
//  (`earn_eligible`, tier E3): then one small ring fills as the read is timed.
//

import SwiftUI

/// What is open on an offer's page. Its model keeps it: the Mail tab draws the page anew when the Duo is turned or folded.
struct LocalOfferOpenParts {
    var settings = false
    var confirmsStop = false
    var finePrint = false
}

@MainActor
struct LocalOfferDetailView: View {
    @State var viewModel: LocalOfferDetailViewModel
    @State private var isVisible = false
    /// The page's width: the ticket goes beside its actions where it holds two columns.
    @State private var pageWidth: CGFloat = 0
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.appSceneID) private var sceneID
    /// The saved copy in the Vault, for an offer that is no longer there to open.
    private let onOpenSavedCopy: (@MainActor () -> Void)?
    /// Told when paying or booking with the coupon starts and ends.
    private let onOrdering: (@MainActor (Bool) -> Void)?

    init(
        deliveryId: String,
        homeId: String?,
        onOpenSavedCopy: (@MainActor () -> Void)? = nil,
        onOrdering: (@MainActor (Bool) -> Void)? = nil
    ) {
        _viewModel = State(initialValue: LocalOfferDetailViewModel(deliveryId: deliveryId, homeId: homeId))
        self.onOpenSavedCopy = onOpenSavedCopy
        self.onOrdering = onOrdering
    }

    private var isOrdering: Bool {
        viewModel.checkout != nil || viewModel.booking != nil || viewModel.storefront != nil
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            topBar
            content
        }
        // Measured in every state, so the loaded offer is laid out at its width from the start.
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { pageWidth = $0 }
        .background(Theme.Color.appBg)
        .toolbar(.hidden, for: .navigationBar)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .overlay(alignment: .bottom) { toast }
        .task { await viewModel.load() }
        .onAppear {
            isVisible = true
            syncForeground()
        }
        .onDisappear {
            isVisible = false
            viewModel.leave()
        }
        .onChange(of: scenePhase) { _, phase in
            syncForeground()
            // Staff may have scanned it while the app was away.
            if phase == .active, isVisible { Task { await viewModel.reread() } }
        }
        .onChange(of: viewModel.open.settings) { _, _ in syncForeground() }
        .onChange(of: isOrdering) { _, ordering in
            syncForeground()
            onOrdering?(ordering)
        }
        .onChange(of: viewModel.closed) { _, closed in if closed { dismiss() } }
        // Paid, or the coupon used elsewhere: the offer says so however the sheet was closed.
        .sheet(item: $viewModel.checkout, onDismiss: { Task { await viewModel.reread() } }, content: { target in
            CounterPaySheet(target: target)
        })
        .sheet(item: $viewModel.booking, onDismiss: { viewModel.bookingClosed() }, content: { start in
            // The business's own booking flow; the coupon rides along (`BookingCoupon`) and comes off at payment.
            ServiceBookingFlow(start: start) { viewModel.booking = nil }
                // Its steps (a calendar, times, details, payment) in a page-sized sheet on an iPad, not a tall narrow
                // card; phones keep their sheet.
                .presentationSizingPageOnIPad()
        })
        .onChange(of: DeepLinkRouter.shared.pending(in: sceneID)) { _, link in
            // What a link opens here would be under the storefront: it makes way.
            if link != nil { viewModel.storefront = nil }
        }
        .fullScreenCover(item: $viewModel.storefront, onDismiss: { Task { await viewModel.reread() } }, content: { shop in
            MomentsProfilePage(profile: shop) { viewModel.storefront = nil }
        })
        .sheet(isPresented: $viewModel.open.settings) {
            if let homeId = viewModel.homeId {
                HomeOfferSettingsSheet(homeId: homeId)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("localOfferDetail")
    }

    /// Reading time counts only with this screen on top of an active app.
    private func syncForeground() {
        viewModel.setForeground(isVisible && scenePhase == .active && !viewModel.open.settings && !isOrdering)
    }

    // MARK: - Chrome

    private var topBar: some View {
        HStack(spacing: Spacing.s1) {
            Button { dismiss() } label: {
                HStack(spacing: 2) {
                    Icon(.chevronLeft, size: 22, color: Theme.Color.primaryInk)
                    Text("Mailbox")
                        .font(.system(size: 15, weight: .medium))
                        .foregroundStyle(Theme.Color.primaryInk)
                }
                .frame(minHeight: 44)
                .contentShape(Rectangle())
                .mailWordHighlight()
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Back to Mailbox")
            .accessibilityIdentifier("localOfferDetail.back")
            Spacer(minLength: Spacing.s1)
            HStack(spacing: 6) {
                Circle().fill(Theme.Color.warningSolid).frame(width: 8, height: 8)
                Text(kindLabel.uppercased())
                    .font(.system(size: 12, weight: .bold))
                    .tracking(0.5)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            .accessibilityElement(children: .combine)
            Spacer(minLength: Spacing.s1)
            // Tier E3 only: the server said this read can be paid.
            if viewModel.earnEligible {
                LocalOfferReadRing(progress: viewModel.readProgress, outcome: viewModel.readOutcome)
            } else {
                Color.clear.frame(width: 84, height: 44)
            }
        }
        .padding(.horizontal, Spacing.s2)
        .padding(.vertical, Spacing.s1)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .bottom) {
            Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
        }
        .topBarSpansWindow()
    }

    private static let qrAnchor = "localOfferDetail.qrPanel"

    private var kindLabel: String {
        switch viewModel.offer?.creative.format {
        case "postcard": "Postcard"
        case "customer_note": "Note"
        default: "Coupon"
        }
    }

    /// A form's width in one column; wider where the ticket sits beside its actions.
    private var contentWidth: CGFloat {
        WideLayout.splits(width: pageWidth, dynamicTypeSize: dynamicTypeSize) ? MailPadLayout.twoColumnsWidth : MailPadLayout.formWidth
    }

    @ViewBuilder private var content: some View {
        switch viewModel.state {
        case .loading:
            MailLoadingColumns {
                Shimmer(height: 230, cornerRadius: 18)
                Shimmer(height: 48, cornerRadius: Radii.lg)
            } trailing: {
                Shimmer(height: 64, cornerRadius: Radii.lg)
            }
            .padding(Spacing.s4)
            .mailPadFormWidth(contentWidth)
            .frame(maxHeight: .infinity, alignment: .top)
            .wideColumnsScreen()
            .accessibilityLabel("Loading this offer")
        case .gone:
            VStack(spacing: Spacing.s4) {
                EmptyState(
                    icon: .ticket,
                    headline: "This offer isn't available any more",
                    subcopy: "The business ended it, or your household stopped these offers."
                )
                if let onOpenSavedCopy {
                    GhostButton(title: "Open the saved copy") { onOpenSavedCopy() }
                        .padding(.horizontal, Spacing.s8)
                        .accessibilityIdentifier("localOfferDetail.savedCopy")
                }
                Spacer()
            }
            .padding(.top, Spacing.s8)
            .padding(.horizontal, Spacing.s4)
        case let .error(message):
            VStack {
                ErrorState(headline: "Couldn't load this offer", message: message) { await viewModel.load() }
                Spacer()
            }
            .padding(.top, Spacing.s8)
            .padding(.horizontal, Spacing.s4)
        case let .loaded(offer):
            ScrollViewReader { proxy in
                ScrollView {
                    loaded(offer)
                        .padding(Spacing.s4)
                        .mailPadFormWidth(contentWidth)
                }
                // The ticket beside its actions across an iPad window wide enough; the other states keep the reading
                // column.
                .wideColumnsScreen()
                // The code opens under the ticket, below the fold when the offer has a photo: bring it into view.
                .onChange(of: viewModel.showsQR) { _, shows in
                    guard shows else { return }
                    withAnimation { proxy.scrollTo(Self.qrAnchor, anchor: .center) }
                }
            }
        }
    }
}

// MARK: - The offer

private extension LocalOfferDetailView {
    /// The ticket, its facts and words in one column, and what to do with it (order, the code, links, the fine print,
    /// stopping offers) in the other where the page holds two (`WideColumns`); one column in this order elsewhere.
    func loaded(_ offer: LocalOfferDTO) -> some View {
        WideColumns {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                offerFace(offer)
            }
            .placeColumn(.leading, order: 0)
            VStack(alignment: .leading, spacing: Spacing.s4) {
                offerActions(offer)
            }
            .padding(.top, Spacing.s4)
            .placeColumn(.trailing, order: 1, trimsTop: Spacing.s4)
        }
    }

    @ViewBuilder
    func offerFace(_ offer: LocalOfferDTO) -> some View {
        LocalOfferTicket(model: ticket(for: offer))
        LocalOfferFacts(offer: offer)
        if offer.isRedeemed {
            banner(icon: .circleCheck, text: redeemedLine(offer), ink: Theme.Color.successDk, fill: Theme.Color.successBg)
                .accessibilityIdentifier("localOfferDetail.redeemed")
        } else if offer.isExpired {
            banner(icon: .clock, text: "This offer has expired.", ink: Theme.Color.error, fill: Theme.Color.errorBg)
                .accessibilityIdentifier("localOfferDetail.expired")
        }
        if let body = offer.creative.body, !body.isEmpty {
            Text(body)
                .font(.system(size: 15))
                .foregroundStyle(Theme.Color.appTextStrong)
                .lineSpacing(4)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    @ViewBuilder
    func offerActions(_ offer: LocalOfferDTO) -> some View {
        if offer.creative.isCoupon, !offer.isRedeemed, !offer.isExpired {
            if let held = offer.redemption, held.isHeld { heldLine(held) }
            actionBar(offer)
                .disabled(offer.redemption?.isHeld == true)
                .opacity(offer.redemption?.isHeld == true ? 0.5 : 1)
            if viewModel.showsQR, let qr = viewModel.shownQR {
                LocalOfferQRPanel(qr: qr, isLive: viewModel.qrIsLive, businessName: offer.business.name)
                    .id(Self.qrAnchor)
            }
        }
        if let label = offer.creative.ctaLabel, let link = offer.creative.ctaUrl.flatMap(URL.init(string:)) {
            Link(destination: link) {
                Text(label)
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(Theme.Color.primaryInk)
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .overlay(
                        RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                            .stroke(Theme.Color.appBorder, lineWidth: 1)
                    )
                    .pointerHighlight()
            }
            // The link opens as it would without this; the tap is noted beside it.
            .simultaneousGesture(TapGesture().onEnded { viewModel.tapped(.website) })
            .accessibilityIdentifier("localOfferDetail.cta")
        }
        businessCard(offer)
        secondaryRow(offer)
        if let finePrint = offer.creative.finePrint, !finePrint.isEmpty {
            finePrintCard(finePrint)
        }
        whyCard(offer)
        usefulCard(offer)
        footer(offer)
    }

    func ticket(for offer: LocalOfferDTO) -> LocalOfferTicketModel {
        let creative = offer.creative
        var foot: [String] = []
        if creative.isCoupon {
            foot.append(creative.minPurchaseCents > 0
                ? "\(CounterPayViewModel.dollars(creative.minPurchaseCents)) minimum"
                : "No minimum")
            foot.append(viewModel.homeId == nil ? "Single use" : "1 per home")
        }
        return LocalOfferTicketModel(
            businessName: offer.business.name,
            monogram: offer.business.monogram,
            logoURL: offer.business.logoUrl.flatMap(URL.init(string:)),
            heroURL: creative.heroImageUrl.flatMap(URL.init(string:)),
            verified: offer.business.verified,
            daysLeftText: offer.isRedeemed ? nil : LocalOfferTicketModel.daysLeftText(offer.daysLeft),
            daysLeft: offer.daysLeft,
            metaLine: LocalOfferTicketModel.metaLine(rating: offer.business.rating, distanceMiles: offer.distanceMiles)
                ?? (offer.business.verified ? "Verified business" : "Local business"),
            amount: creative.discountLabel ?? creative.headline ?? offer.business.name,
            subline: creative.discountLabel == nil ? creative.subline : [creative.headline, creative.subline]
                .compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " \u{00B7} "),
            footLine: foot.joined(separator: " \u{00B7} "),
            code: creative.isCoupon ? viewModel.shownQR?.manualCode : nil,
            stubLabel: stubLabel(offer),
            state: offer.isRedeemed ? .redeemed : offer.isExpired ? .expired : .live
        )
    }

    @ViewBuilder
    func actionBar(_ offer: LocalOfferDTO) -> some View {
        let label = offer.creative.discountLabel ?? "your coupon"
        VStack(spacing: Spacing.s2) {
            if offer.creative.canOrderOnline {
                PrimaryButton(title: "Order with \(Self.spoken(label))", isLoading: viewModel.isClipping) {
                    await viewModel.order()
                }
                .accessibilityIdentifier("localOfferDetail.order")
                if offer.creative.canShowQR {
                    GhostButton(
                        title: viewModel.showsQR ? "Hide QR" : "Show QR in store",
                        isLoading: viewModel.isLoadingQR
                    ) { await viewModel.toggleQR() }
                        .accessibilityIdentifier("localOfferDetail.qr")
                }
            } else if offer.creative.canShowQR {
                PrimaryButton(
                    title: viewModel.showsQR ? "Hide QR" : "Show QR at checkout",
                    isLoading: viewModel.isLoadingQR
                ) { await viewModel.toggleQR() }
                    .accessibilityIdentifier("localOfferDetail.qr")
            }
        }
    }

    func secondaryRow(_ offer: LocalOfferDTO) -> some View {
        HStack(spacing: Spacing.s2) {
            if offer.creative.isCoupon, !offer.isExpired {
                quietAction(
                    icon: viewModel.isInVault ? .check : .bookmark,
                    title: viewModel.isInVault ? "In your Vault" : "Save to Vault",
                    identifier: "localOfferDetail.save",
                    enabled: !viewModel.isInVault && !viewModel.isClipping
                ) { Task { await viewModel.clip(saveToVault: true) } }
            }
            MapsAsk { ask in
                quietAction(icon: .navigation, title: "Directions", identifier: "localOfferDetail.directions") {
                    viewModel.tapped(.directions)
                    ask(LocalOfferDirections.place(businessName: offer.business.name, place: offer.place))
                }
            }
            if offer.creative.format != "customer_note", !offer.isExpired, !offer.isRedeemed, viewModel.homeId != nil {
                quietAction(
                    icon: .users,
                    title: "Share with household",
                    identifier: "localOfferDetail.share",
                    enabled: !viewModel.isSharing
                ) { Task { await viewModel.shareWithHousehold() } }
            }
        }
    }

    func finePrintCard(_ text: String) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Button {
                viewModel.open.finePrint.toggle()
            } label: {
                HStack {
                    Text("Fine print")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                    Spacer()
                    Icon(viewModel.open.finePrint ? .chevronUp : .chevronDown, size: 16, color: Theme.Color.appTextMuted)
                }
                .frame(minHeight: 44)
                .contentShape(Rectangle())
                .mailRowHover()
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("localOfferDetail.finePrint")
            if viewModel.open.finePrint {
                Text(text)
                    .font(.system(size: 12.5))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .lineSpacing(3)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.bottom, Spacing.s3)
            }
        }
        .padding(.horizontal, 14)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
    }

    /// Always there: one tap to stop this business, and the household's settings.
    func footer(_ offer: LocalOfferDTO) -> some View {
        VStack(spacing: Spacing.s0) {
            Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
            Button {
                viewModel.open.confirmsStop = true
            } label: {
                Text("\(viewModel.homeId == nil ? "Stop mail" : "Stop offers") from \(offer.business.name)")
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .contentShape(Rectangle())
                    .pointerRowHover(cornerRadius: Radii.md)
            }
            .buttonStyle(.plain)
            .disabled(viewModel.isStopping)
            .accessibilityIdentifier("localOfferDetail.stop")
            // On its button: where it opens as a card (an iPad, the open Duo) it points at it.
            .confirmationDialog(
                "Stop offers from \(viewModel.offer?.business.name ?? "this business")?",
                isPresented: $viewModel.open.confirmsStop,
                titleVisibility: .visible
            ) {
                Button("Stop offers", role: .destructive) { Task { await viewModel.stopBusiness() } }
                Button("Cancel", role: .cancel) {}
            } message: {
                Text(viewModel.homeId == nil
                    ? "You won't get mail from this business again."
                    : "Your household won't get offers from this business again. Unopened ones leave now.")
            }
            if viewModel.homeId != nil {
                Button {
                    viewModel.open.settings = true
                } label: {
                    Text("Household offer settings")
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(Theme.Color.primaryInk)
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .contentShape(Rectangle())
                        .pointerRowHover(cornerRadius: Radii.md)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("localOfferDetail.settings")
            }
        }
        .padding(.top, Spacing.s2)
    }

    @ViewBuilder var toast: some View {
        if let message = viewModel.toast {
            ToastView(message: message)
                .padding(.bottom, Spacing.s10)
                .transition(.move(edge: .bottom).combined(with: .opacity))
                .dismissToast(after: message) { viewModel.toast = nil }
                .accessibilityIdentifier("localOfferDetail.toast")
        }
    }
}
