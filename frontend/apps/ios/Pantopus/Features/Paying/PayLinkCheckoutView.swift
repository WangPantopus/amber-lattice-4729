//
//  PayLinkCheckoutView.swift
//  Pantopus
//
//  A business's payment link, in the app (the web's `/pay/<token>` page): who asks, for what, the tip where the
//  business takes tips, Pay, and the green paid screen to show the staff.
//

import SwiftUI

@MainActor
struct PayLinkCheckoutView: View {
    @State private var viewModel: PayLinkCheckoutViewModel
    @FocusState private var customFocused: Bool
    private let onClose: @MainActor () -> Void

    init(
        token: String,
        coupon: DeepLinkRouter.LinkCoupon? = nil,
        stopsEmails: Bool = false,
        onClose: @escaping @MainActor () -> Void
    ) {
        _viewModel = State(initialValue: PayLinkCheckoutViewModel(token: token, coupon: coupon, stopsEmails: stopsEmails))
        self.onClose = onClose
    }

    var body: some View {
        NavigationStack {
            PayingPage(hasTwoSides: hasTwoSides) { content }
                .navigationTitle("Payment")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button(isPaid ? "Done" : "Close") { close() }
                            .disabled(viewModel.isPaying)
                            .accessibilityIdentifier("payLink.close")
                    }
                }
        }
        .task { await viewModel.load() }
        .dismissesKeyboardOnTapOutside()
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("payLink")
        // No key pays: only the button does.
        .closesOnEscape(
            isPaid ? "Done" : "Close",
            enabled: !viewModel.isPaying && (isPaid || viewModel.customTipText.isEmpty),
            perform: close
        )
    }

    @ViewBuilder private var content: some View {
        switch viewModel.phase {
        case .loading:
            PayingSides {
                stopped
                PayingBlocks(alone: [64, 160], beside: [52, 126])
            } due: {
                PayingBlocks(beside: [150, 84, 44])
            }
        case let .failed(message):
            stopped
            PayingSign(icon: .alertCircle, text: message, ink: Theme.Color.appTextSecondary) {
                GhostButton(title: "Try again") { await viewModel.retry() }
            }
        case let .unsettled(message):
            stopped
            PayingSign(icon: .clock, text: message, ink: Theme.Color.warningStrong, identifier: "payLink.unsettled") {
                PrimaryButton(title: "Check again") { await viewModel.retry() }
            }
        case let .ready(preview):
            asked(preview)
        case let .paid(screen):
            stopped
            // On a big screen the receipt shown to the staff is one centred card, its button as wide under it.
            PaidScreenView(paid: screen) { problem in
                close()
                PaymentProblemChat.open(problem)
            }
            .padBottomActionWidth()
            PrimaryButton(title: "Done") { close() }
                .accessibilityIdentifier("payLink.done")
                .padBottomActionWidth()
        case .confirming:
            stopped
            confirming
        }
    }

    /// What is asked stands beside paying it. Anything else is one thing to read.
    private var hasTwoSides: Bool {
        switch viewModel.phase {
        case .loading, .ready: true
        case .failed, .unsettled, .paid, .confirming: false
        }
    }

    private var isPaid: Bool {
        if case .paid = viewModel.phase { return true }
        return false
    }

    // MARK: - What is asked

    private func asked(_ preview: PayLinkPreviewDTO) -> some View {
        PayingSides {
            stopped
            business(preview.business)
            MoneyLinesCard(lines: preview.lineItems.enumerated().map { index, item in
                MoneyLineDTO(
                    key: "item-\(index)",
                    label: item.quantity > 1 ? "\(item.description) \u{00D7} \(item.quantity)" : item.description,
                    cents: 0,
                    text: item.amountText
                )
            })
            if let memo = preview.memo, !memo.isEmpty { quiet(memo) }
            if let due = preview.dueDate.flatMap(Self.day), preview.status == "open" { quiet("Due \(due)") }
        } due: {
            answer(preview)
        }
    }

    /// Paying it, or why it can't be.
    @ViewBuilder
    private func answer(_ preview: PayLinkPreviewDTO) -> some View {
        switch preview.status {
        case "paid":
            PayingNotice(icon: .circleCheck, text: "This has already been paid.", ink: Theme.Color.appText)
        case "void":
            PayingNotice(
                icon: .alertCircle,
                text: "The business cancelled this payment request.",
                ink: Theme.Color.warningStrong
            )
        case "open":
            if PayLinkCheckoutViewModel.canPay(preview) {
                paying
            } else {
                PayingNotice(
                    icon: .alertCircle,
                    text: preview.checkout?.text ?? "This can't be paid right now.",
                    ink: Theme.Color.warningStrong
                )
                if preview.checkout?.state == "held_by_someone_else" {
                    GhostButton(title: "Try again") { await viewModel.retry() }
                }
            }
        default:
            PayingNotice(icon: .alertCircle, text: "This payment link isn't available.", ink: Theme.Color.warningStrong)
        }
    }

    private func business(_ business: PayLinkPreviewDTO.Business) -> some View {
        HStack(spacing: Spacing.s3) {
            AsyncImage(url: business.logoUrl.flatMap(URL.init(string:))) { phase in
                if let image = phase.image {
                    image.resizable().scaledToFill()
                } else {
                    Icon(.store, size: 24, color: Theme.Color.business)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .background(Theme.Color.businessBg)
                }
            }
            .frame(width: 52, height: 52)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: Spacing.s1) {
                    Text(business.name)
                        .scaledFont(17, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                    if business.verified == true {
                        Icon(.badgeCheck, size: 16, color: Theme.Color.primary600)
                            .accessibilityLabel("Verified business")
                    }
                }
                if let place = business.place { quiet(place) }
            }
            Spacer(minLength: Spacing.s0)
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("payLink.business")
    }

    // MARK: - Paying it

    @ViewBuilder private var paying: some View {
        if let quote = viewModel.quote {
            if quote.tipsOn { tips(quote) }
            OfferQuoteLines(lines: viewModel.lines)
            if let note = quote.noFeeText, !quote.tipsOn { quiet(note) }
        }
        if let message = viewModel.message {
            PayingNotice(icon: .alertTriangle, text: message, ink: Theme.Color.warningStrong)
                .accessibilityIdentifier("payLink.message")
        }
        PrimaryButton(
            title: viewModel.chosen.map { "Pay \($0.totalText)" } ?? "Choose a tip to continue",
            isLoading: viewModel.isPaying,
            isEnabled: viewModel.chosen != nil && !viewModel.isPricingTip
        ) {
            customFocused = false
            await viewModel.pay()
        }
        .accessibilityIdentifier("payLink.pay")
        quiet("Pantopus takes the payment for the business and keeps your receipt.")
    }

    private func tips(_ quote: InvoicePayQuoteDTO) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("Add a tip")
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(Theme.Color.appTextSecondary)
            if WideLayout.isBigScreen {
                // All the choices in one row where each keeps a phone button's width, else the business's own in one row
                // over the other two, else two across as on a phone.
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: Spacing.s2) {
                        offeredTips(quote, minWidth: 110)
                        ownTips(quote, minWidth: 110)
                    }
                    VStack(spacing: Spacing.s2) {
                        HStack(spacing: Spacing.s2) { offeredTips(quote, minWidth: 104) }
                        HStack(spacing: Spacing.s2) { ownTips(quote, minWidth: 104) }
                    }
                    tipGrid(quote)
                }
            } else {
                tipGrid(quote)
            }
            if viewModel.showsCustomTip { customTip }
            if let note = quote.tipNote { quiet(note) }
        }
        .disabled(viewModel.isPaying)
    }

    private func tipGrid(_ quote: InvoicePayQuoteDTO) -> some View {
        LazyVGrid(columns: [GridItem(.flexible(), spacing: Spacing.s2), GridItem(.flexible())], spacing: Spacing.s2) {
            offeredTips(quote)
            ownTips(quote)
        }
    }

    /// The tips the business offers.
    private func offeredTips(_ quote: InvoicePayQuoteDTO, minWidth: CGFloat? = nil) -> some View {
        ForEach(quote.tipChoices) { choice in
            tipButton(choice.label, detail: choice.tipText, selection: .preset(key: choice.key), minWidth: minWidth)
        }
    }

    /// The payer's own amount, or none.
    @ViewBuilder
    private func ownTips(_ quote: InvoicePayQuoteDTO, minWidth: CGFloat? = nil) -> some View {
        tipButton("Custom", detail: "Your amount", selection: .custom, minWidth: minWidth)
        if quote.noTip != nil { tipButton("No tip", detail: " ", selection: .noTip, minWidth: minWidth) }
    }

    private func tipButton(_ title: String, detail: String, selection: InvoiceTipSelection, minWidth: CGFloat?) -> some View {
        // Custom stays lit while its field is open, priced or not; Pay waits for the price.
        let isOn = selection == .custom ? viewModel.showsCustomTip : viewModel.tip == selection
        return Button {
            viewModel.pick(selection)
            if selection == .custom { customFocused = true }
        } label: {
            VStack(spacing: 2) {
                Text(title)
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                Text(detail)
                    .font(.system(size: 13))
                    .monospacedDigit()
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            .frame(minWidth: minWidth, maxWidth: .infinity, minHeight: 60)
            .background(isOn ? Theme.Color.primary50 : Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .stroke(isOn ? Theme.Color.primary600 : Theme.Color.appBorder, lineWidth: isOn ? 2 : 1)
            )
            .pointerLift(cornerRadius: Radii.md)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isOn ? .isSelected : [])
        .accessibilityIdentifier("payLink.tip.\(Self.tipId(selection))")
    }

    private var customTip: some View {
        HStack(spacing: Spacing.s2) {
            HStack(spacing: Spacing.s1) {
                Text("$")
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .allowsHitTesting(false)
                TextField("0.00", text: $viewModel.customTipText)
                    .keyboardType(.decimalPad)
                    .focused($customFocused)
                    .accessibilityLabel("Custom tip in dollars")
                    .accessibilityIdentifier("payLink.tip.amount")
            }
            .font(.system(size: 16))
            .padding(.horizontal, Spacing.s3)
            .frame(height: 44)
            .typesInFieldOnTap($customFocused)
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            Button {
                Keyboard.close()
                Task { await viewModel.applyCustomTip() }
            } label: {
                Group {
                    if viewModel.isPricingTip {
                        ProgressView()
                    } else {
                        Text("Apply")
                            .font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(Theme.Color.primaryInk)
                    }
                }
                .frame(minWidth: 64, minHeight: 44)
                .contentShape(Rectangle())
                .pointerHighlight(cornerRadius: Radii.md)
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("payLink.tip.apply")
        }
    }

    private static func tipId(_ selection: InvoiceTipSelection) -> String {
        switch selection {
        case let .preset(key): key
        case .custom: "custom"
        case .noTip: "none"
        }
    }
}

// MARK: - Pieces

extension PayLinkCheckoutView {
    /// What "Don't send me payment requests" answered, over whatever the link shows.
    @ViewBuilder private var stopped: some View {
        if let text = viewModel.stoppedText {
            PayingNotice(icon: .circleCheck, text: text, ink: Theme.Color.success)
                .accessibilityIdentifier("payLink.stopped")
        }
    }

    private var confirming: some View {
        VStack(spacing: Spacing.s3) {
            Icon(.clock, size: 44, color: Theme.Color.warningStrong)
            Text("Confirming your payment")
                .font(.system(size: 22, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
            Text("Your receipt comes when it goes through. If it can't, your card isn't charged.")
                .font(.system(size: 14))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
            PrimaryButton(title: "Check again") { await viewModel.retry() }
                .padding(.top, Spacing.s2)
        }
        .frame(maxWidth: .infinity)
        .padding(.top, WideLayout.isBigScreen ? Spacing.s0 : Spacing.s8)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("payLink.confirming")
        // The page's own margins above and below it (`PayingPage`).
        .shortPageCard(padding: Spacing.s5, pageInsets: 2 * Spacing.s4)
    }

    private func close() {
        viewModel.closed()
        onClose()
    }

    private func quiet(_ text: String) -> some View {
        Text(text)
            .font(.system(size: 12.5))
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
    }

    /// "2026-12-24" as "Dec 24, 2026": a due day is a date, in no time zone.
    private static func day(_ raw: String) -> String? {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .gmt
        return BusinessHolidayRow.date(raw, calendar: calendar).map { BusinessHolidayRow.words($0, "MMM d, yyyy", calendar: calendar) }
    }
}
