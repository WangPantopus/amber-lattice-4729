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

@MainActor
struct LocalOfferDetailView: View {
    @State private var viewModel: LocalOfferDetailViewModel
    @State private var showsSettings = false
    @State private var confirmsStop = false
    @State private var showsFinePrint = false
    @State private var isVisible = false
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase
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
        .onChange(of: showsSettings) { _, _ in syncForeground() }
        .onChange(of: isOrdering) { _, ordering in
            syncForeground()
            onOrdering?(ordering)
        }
        .onChange(of: viewModel.closed) { _, closed in if closed { dismiss() } }
        // Paid, or the coupon used elsewhere: the offer says so however the sheet was closed.
        .sheet(item: $viewModel.checkout, onDismiss: { Task { await viewModel.reread() } }, content: { target in
            CounterPaySheet(target: target)
        })
        .sheet(item: $viewModel.booking) { start in
            // The business's own booking flow; the coupon rides along (`BookingCoupon`) and comes off at payment.
            ServiceBookingFlow(start: start) { viewModel.bookingClosed() }
                // Its steps (a calendar, times, details, payment) in a page-sized sheet on an iPad, not a tall narrow
                // card; phones keep their sheet.
                .presentationSizingPageOnIPad()
        }
        .onChange(of: DeepLinkRouter.shared.pending) { _, link in
            // What a link opens would be under the storefront: it makes way.
            if link != nil { viewModel.storefront = nil }
        }
        .fullScreenCover(item: $viewModel.storefront, onDismiss: { Task { await viewModel.reread() } }, content: { shop in
            MomentsProfilePage(profile: shop) { viewModel.storefront = nil }
        })
        .sheet(isPresented: $showsSettings) {
            if let homeId = viewModel.homeId {
                HomeOfferSettingsSheet(homeId: homeId)
            }
        }
        .confirmationDialog(
            "Stop offers from \(viewModel.offer?.business.name ?? "this business")?",
            isPresented: $confirmsStop,
            titleVisibility: .visible
        ) {
            Button("Stop offers", role: .destructive) { Task { await viewModel.stopBusiness() } }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text(viewModel.homeId == nil
                ? "You won't get mail from this business again."
                : "Your household won't get offers from this business again. Unopened ones leave now.")
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("localOfferDetail")
    }

    /// Reading time counts only with this screen on top of an active app.
    private func syncForeground() {
        viewModel.setForeground(isVisible && scenePhase == .active && !showsSettings && !isOrdering)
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

    @ViewBuilder private var content: some View {
        switch viewModel.state {
        case .loading:
            VStack(spacing: Spacing.s4) {
                Shimmer(height: 230, cornerRadius: 18)
                Shimmer(height: 48, cornerRadius: Radii.lg)
                Shimmer(height: 64, cornerRadius: Radii.lg)
                Spacer()
            }
            .padding(Spacing.s4)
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
                        .mailPadFormWidth()
                }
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
    func loaded(_ offer: LocalOfferDTO) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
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
            if offer.creative.isCoupon, !offer.isRedeemed, !offer.isExpired {
                actionBar(offer)
                if viewModel.showsQR, let qr = viewModel.qr {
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
                }
                .accessibilityIdentifier("localOfferDetail.cta")
            }
            secondaryRow(offer)
            if let finePrint = offer.creative.finePrint, !finePrint.isEmpty {
                finePrintCard(finePrint)
            }
            footer(offer)
        }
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
            code: creative.isCoupon ? viewModel.qr?.manualCode : nil,
            stubLabel: stubLabel(offer),
            state: offer.isRedeemed ? .redeemed : offer.isExpired ? .expired : .live
        )
    }

    func stubLabel(_ offer: LocalOfferDTO) -> String {
        if offer.isRedeemed { return "Redeemed" }
        if offer.isExpired { return "Expired" }
        return offer.creative.isCoupon ? "Single use" : "Local mail"
    }

    /// "Redeemed at Brass Owl Bakery · Saved $6.13".
    func redeemedLine(_ offer: LocalOfferDTO) -> String {
        var line = "Redeemed at \(offer.business.name)"
        if let cents = offer.redemption?.discountAppliedCents, cents > 0 {
            line += " \u{00B7} Saved \(CounterPayViewModel.dollars(cents))"
        }
        return line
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

    /// "25% OFF" on a button reads "25% off".
    static func spoken(_ pill: String) -> String {
        pill.lowercased()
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
            quietAction(icon: .navigation, title: "Directions", identifier: "localOfferDetail.directions") {
                LocalOfferDirections.open(businessName: offer.business.name, place: offer.place)
            }
            if offer.creative.isCoupon, !offer.isExpired, !offer.isRedeemed, viewModel.homeId != nil {
                quietAction(
                    icon: .users,
                    title: "Share with household",
                    identifier: "localOfferDetail.share",
                    enabled: !viewModel.isClipping
                ) { Task { await viewModel.shareWithHousehold() } }
            }
        }
    }

    func quietAction(
        icon: PantopusIcon,
        title: String,
        identifier: String,
        enabled: Bool = true,
        action: @escaping @MainActor () -> Void
    ) -> some View {
        Button { action() } label: {
            VStack(spacing: Spacing.s1) {
                Icon(icon, size: 18, color: enabled ? Theme.Color.primaryInk : Theme.Color.success)
                Text(title)
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(enabled ? Theme.Color.appText : Theme.Color.appTextSecondary)
                    .multilineTextAlignment(.center)
                    .lineLimit(2)
                    .minimumScaleFactor(0.85)
            }
            .frame(maxWidth: .infinity, minHeight: 60)
            .padding(.horizontal, Spacing.s1)
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(!enabled)
        .accessibilityIdentifier(identifier)
    }

    func finePrintCard(_ text: String) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Button {
                showsFinePrint.toggle()
            } label: {
                HStack {
                    Text("Fine print")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                    Spacer()
                    Icon(showsFinePrint ? .chevronUp : .chevronDown, size: 16, color: Theme.Color.appTextMuted)
                }
                .frame(minHeight: 44)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("localOfferDetail.finePrint")
            if showsFinePrint {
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
                confirmsStop = true
            } label: {
                Text("\(viewModel.homeId == nil ? "Stop mail" : "Stop offers") from \(offer.business.name)")
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .disabled(viewModel.isStopping)
            .accessibilityIdentifier("localOfferDetail.stop")
            if viewModel.homeId != nil {
                Button {
                    showsSettings = true
                } label: {
                    Text("Household offer settings")
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(Theme.Color.primaryInk)
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("localOfferDetail.settings")
            }
        }
        .padding(.top, Spacing.s2)
    }

    func banner(icon: PantopusIcon, text: String, ink: Color, fill: Color) -> some View {
        HStack(spacing: Spacing.s2) {
            Icon(icon, size: 18, color: ink)
            Text(text)
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(ink)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: Spacing.s0)
        }
        .padding(Spacing.s3)
        .background(fill)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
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
