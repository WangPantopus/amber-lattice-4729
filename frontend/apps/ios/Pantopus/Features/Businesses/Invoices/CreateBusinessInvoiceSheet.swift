//
//  CreateBusinessInvoiceSheet.swift
//  Pantopus
//
//  The "Send" sheet for the owner Invoices surface and the Money hub, in
//  three tabs:
//    · Named customer — a person the crew already knows (picked from
//      `GET …/invoice-recipients`), then `POST /api/businesses/:id/invoices`.
//    · Pay-link — a single-use link, optionally emailed once
//      (`POST …/pay-links`), shown with Copy link / Share / its QR.
//    · Counter QR — the business's standing QR (`GET`/`PATCH …/counter-qr`).
//  Line items, an optional sales tax, "Accept tips", a native due date and a
//  memo. The client never computes a total — the server derives subtotal /
//  fee / total from the line items (`backend/routes/businessMoney.js:417`).
//  On a wide sheet (page-sized on an iPad) the form keeps the left side; what
//  the customer gets, the fees and Send are on the right.
//
//  Mirrors RN `InvoicesTab.tsx`'s create modal and Android
//  `CreateInvoiceSheet` in `BusinessInvoicesScreen.kt`.
//

import SwiftUI

@MainActor
struct CreateBusinessInvoiceSheet: View {
    @Bindable var viewModel: BusinessSendViewModel
    /// The invoice or link went out; the host closes the sheet and says so.
    let onSent: @MainActor (String) -> Void
    let onDismiss: @MainActor () -> Void
    /// "Set up payouts first" opens the Payouts (Stripe Connect) screen.
    var onOpenPayouts: (@MainActor () -> Void)?

    @State private var toast: ToastMessage?
    /// What has nothing left to lose: the form as it opened (a booking's pay-link comes with its lines and who it is
    /// for), then what was typed for a link that is made.
    @State private var asOpened: [String]?

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    if viewModel.tabs.count > 1 {
                        tabPicker
                    }
                    if let error = viewModel.accessError {
                        Text(error)
                            .font(.system(size: 13))
                            .foregroundStyle(Theme.Color.error)
                    }
                    if viewModel.tabs.contains(viewModel.tab) {
                        if !viewModel.payoutsReady, viewModel.tab != .counterQR {
                            payoutsBanner
                        }
                        tabContent
                    } else if viewModel.access != nil {
                        // Without finance.manage (and no counter QR) there is nothing to send here.
                        Text("Your role on this team doesn't include sending invoices or pay-links.")
                            .font(.system(size: 14))
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .accessibilityIdentifier("createInvoice.notAllowed")
                    } else if viewModel.accessError == nil {
                        Shimmer(height: 240, cornerRadius: Radii.lg)
                    }
                }
                .padding(Spacing.s4)
            }
            .background(Theme.Color.appBg)
            .navigationTitle(viewModel.tab == .named ? "New invoice" : viewModel.tab.label)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button(closeTitle, action: close)
                        // A send in flight finishes before the sheet can close.
                        .disabled(viewModel.isSending)
                        .accessibilityIdentifier("createInvoice.cancel")
                }
            }
            .overlay(alignment: .bottom) { toastOverlay }
        }
        .interactiveDismissDisabled(viewModel.isSending)
        // A long form: a page-sized sheet on an iPad, whoever opens it; phones keep their sheet.
        .presentationSizingPageOnIPad()
        .accessibilityIdentifier("createInvoice.sheet")
        // Cancel drops what was typed without asking, so Esc is Cancel only while nothing was.
        .closesOnEscape(
            closeTitle,
            enabled: !viewModel.isSending && viewModel.typed == asOpened,
            perform: close
        )
        .sendsOnCommandReturn(
            viewModel.tab == .payLink ? "Make pay-link" : "Send invoice",
            enabled: viewModel.canSendTab,
            isSending: viewModel.isSending
        ) { Task { await send() } }
        .onAppear { if asOpened == nil { asOpened = viewModel.typed } }
        .onChange(of: viewModel.madePayLink == nil) { _, _ in asOpened = viewModel.typed }
        .task { await viewModel.load() }
        .onChange(of: viewModel.recipientQuery) { _, _ in viewModel.searchRecipients() }
    }

    private var closeTitle: String {
        viewModel.tab == .counterQR || viewModel.madePayLink != nil ? "Done" : "Cancel"
    }

    private func close() {
        if viewModel.madePayLink != nil {
            onSent("Pay-link made.")
        } else {
            onDismiss()
        }
    }

    /// What the open tab's own button does.
    private func send() async {
        if viewModel.tab == .payLink {
            await viewModel.makePayLink()
        } else if await viewModel.sendInvoice() {
            onSent("Invoice sent.")
        }
    }

    @ViewBuilder private var tabContent: some View {
        switch viewModel.tab {
        case .named:
            namedTab
        case .payLink:
            SendPayLinkTab(
                viewModel: viewModel,
                onDone: { onSent("Pay-link made.") },
                onCopied: { toast = ToastMessage(text: "Link copied.", kind: .success) }
            )
        case .counterQR:
            CounterQRPanel(viewModel: viewModel) { toast = ToastMessage(text: "Link copied.", kind: .success) }
        }
    }

    private var tabPicker: some View {
        Picker("How to get paid", selection: Binding(
            get: { viewModel.tab },
            set: { next in Task { await viewModel.select(next) } }
        )) {
            ForEach(viewModel.tabs) { tab in
                Text(tab.label).tag(tab)
            }
        }
        .pickerStyle(.segmented)
        .accessibilityIdentifier("createInvoice.tabs")
    }

    private var payoutsBanner: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("Set up payouts first")
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
            Text("Money is paid only into your business's own payout account, so connect it before you send.")
                .font(.system(size: 13))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
            if let onOpenPayouts {
                Button { onOpenPayouts() } label: {
                    Text("Set up payouts")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Theme.Color.business)
                        .pointerHighlight(outset: Spacing.s2)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("createInvoice.setUpPayouts")
            }
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.warningBg)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("createInvoice.payoutsNotReady")
    }

    // MARK: - Named customer

    private var namedTab: some View {
        SendColumns {
            recipientSection
            SendDraftFields(viewModel: viewModel)
        } result: {
            SendPreview(viewModel: viewModel)
            SendDraftMoney(viewModel: viewModel)
            if let error = viewModel.sendError {
                Text(error)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.Color.error)
                    .accessibilityIdentifier("createInvoice.error")
            }
            PrimaryButton(
                title: "Send invoice",
                isLoading: viewModel.isSending,
                isEnabled: viewModel.canSendTab
            ) { await send() }
                .accessibilityIdentifier("createInvoice.submit")
        }
    }

    /// Picked from the people this crew already knows; their id is what's sent.
    @ViewBuilder private var recipientSection: some View {
        if let person = viewModel.recipient {
            VStack(alignment: .leading, spacing: Spacing.s1) {
                HStack(spacing: 2) {
                    Text("Recipient")
                        .pantopusTextStyle(.caption)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                    Text("*")
                        .pantopusTextStyle(.caption)
                        .foregroundStyle(Theme.Color.error)
                        .accessibilityHidden(true)
                }
                HStack(spacing: Spacing.s2) {
                    recipientInitials(person.name)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(person.name)
                            .font(.system(size: 13.5, weight: .semibold))
                            .foregroundStyle(Theme.Color.appText)
                            .lineLimit(1)
                        if let handle = MadeUpUsername.handle(person.username) {
                            Text(handle)
                                .font(.system(size: 11.5))
                                .foregroundStyle(Theme.Color.appTextSecondary)
                                .lineLimit(1)
                        }
                    }
                    Spacer(minLength: Spacing.s0)
                    Button { viewModel.clearRecipient() } label: {
                        Icon(.x, size: 16, color: Theme.Color.appTextSecondary)
                            .frame(width: 32, height: 32)
                            .pointerHighlight()
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Change recipient")
                    .accessibilityIdentifier("createInvoice.recipient.change")
                }
                .padding(Spacing.s3)
                .background(Theme.Color.appSurface)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                        .stroke(Theme.Color.appBorder, lineWidth: 1)
                )
            }
            .accessibilityIdentifier("createInvoice.recipient.chosen")
        } else {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                PantopusTextField(
                    "Recipient",
                    text: $viewModel.recipientQuery,
                    placeholder: "Search people you know",
                    isRequired: true,
                    identifier: "createInvoice.recipient"
                )
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()

                recipientOptionsList
            }
        }
    }

    private var recipientOptionsList: some View {
        VStack(spacing: Spacing.s0) {
            if let error = viewModel.recipientSearchError {
                VStack(alignment: .leading, spacing: Spacing.s2) {
                    Text(error).foregroundStyle(Theme.Color.error)
                    Button { viewModel.searchRecipients(immediately: true) } label: {
                        Text("Try again").pointerHighlight(outset: Spacing.s2)
                    }
                    .accessibilityIdentifier("createInvoice.recipient.retry")
                }
                .font(.system(size: 13))
                .padding(Spacing.s3)
                .accessibilityIdentifier("createInvoice.recipient.error")
            } else if viewModel.recipientOptions.isEmpty {
                Text(
                    viewModel.isSearchingRecipients
                        ? "Searching…"
                        : "No one found. You can invoice your customers, people you’ve invoiced, booked or worked "
                        + "for, people who messaged your business, and your connections."
                )
                .font(.system(size: 12))
                .foregroundStyle(Theme.Color.appTextMuted)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(Spacing.s3)
                .accessibilityIdentifier("createInvoice.recipient.empty")
            } else {
                ForEach(viewModel.recipientOptions) { person in
                    Button { viewModel.selectRecipient(person) } label: {
                        HStack(spacing: Spacing.s2) {
                            recipientInitials(person.name)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(person.name)
                                    .font(.system(size: 13.5, weight: .semibold))
                                    .foregroundStyle(Theme.Color.appText)
                                    .lineLimit(1)
                                Text([MadeUpUsername.handle(person.username), person.relationLabel]
                                    .compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · "))
                                    .font(.system(size: 11.5))
                                    .foregroundStyle(Theme.Color.appTextSecondary)
                                    .lineLimit(1)
                            }
                            Spacer(minLength: Spacing.s0)
                        }
                        .padding(.horizontal, Spacing.s3)
                        .padding(.vertical, Spacing.s2)
                        .contentShape(Rectangle())
                        .pointerRowHover()
                    }
                    .buttonStyle(.plain)
                    .accessibilityElement(children: .combine)
                    .accessibilityAddTraits(.isButton)
                    .accessibilityIdentifier("createInvoice.recipient.option")
                    if person.id != viewModel.recipientOptions.last?.id {
                        Divider()
                    }
                }
            }
        }
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                .stroke(Theme.Color.appBorderSubtle, lineWidth: 1)
        )
    }

    private func recipientInitials(_ name: String) -> some View {
        ZStack {
            Circle().fill(Theme.Color.business)
            Text(String(name.prefix(1)).uppercased())
                .font(.system(size: 12, weight: .bold))
                .foregroundStyle(Theme.Color.appTextInverse)
        }
        .frame(width: 32, height: 32)
        .accessibilityHidden(true)
    }

    @ViewBuilder private var toastOverlay: some View {
        if let toast {
            ToastView(message: toast)
                .padding(.bottom, Spacing.s8)
                .transition(.opacity)
                .dismissToast(after: toast, minimum: 2) { self.toast = nil }
        }
    }
}

// MARK: - What its keys go by

extension BusinessSendViewModel {
    /// Everything typed in its tabs: a form as it opened has nothing to lose.
    var typed: [String] {
        // Every line starts at a quantity of 1.
        let lines = lineItems.flatMap { [$0.description, $0.amount, $0.quantity == "1" ? "" : $0.quantity] }
        return ([taxText, memo, recipientQuery, customerLabel, recipientEmail] + lines).filter { !$0.isEmpty }
    }

    /// The open tab's own button can be used.
    var canSendTab: Bool {
        guard tabs.contains(tab), payoutsReady else { return false }
        return switch tab {
        case .named: true
        case .payLink: madePayLink == nil && payLinkBlockedText == nil
        case .counterQR: false
        }
    }
}
