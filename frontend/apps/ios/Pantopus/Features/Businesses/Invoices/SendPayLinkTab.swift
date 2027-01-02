//
//  SendPayLinkTab.swift
//  Pantopus
//
//  The Send sheet's Pay-link and Counter QR tabs. A pay-link is single use:
//  who it's for (a note only the team sees), an optional email to send it to
//  once, the shared draft fields, then the link the server made with Copy
//  link / Share / its QR and, when it wasn't emailed, the server's reason.
//  The counter QR is the business's standing link: a big QR to print or
//  share, and whether it asks for a tip. On a wide sheet a QR is bigger still,
//  beside what can be done with it, so it scans from across the counter.
//

import SwiftUI

@MainActor
struct SendPayLinkTab: View {
    @Bindable var viewModel: BusinessSendViewModel
    let onDone: @MainActor () -> Void
    let onCopied: @MainActor () -> Void

    var body: some View {
        if let made = viewModel.madePayLink {
            madeLink(made)
        } else {
            form
        }
    }

    private var form: some View {
        SendColumns {
            Text(viewModel.payLinkWords)
                .font(.system(size: 13))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
            PantopusTextField(
                "Who it's for (optional)",
                text: $viewModel.customerLabel,
                placeholder: "Only your team sees this",
                identifier: "createPayLink.label"
            )
            if !viewModel.isAtShop { emailField }
            SendDraftFields(viewModel: viewModel)
        } result: {
            SendPreview(viewModel: viewModel)
            SendDraftMoney(viewModel: viewModel)
            if let blocked = viewModel.payLinkBlockedText {
                Text(blocked)
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.Color.warningDeep)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("createPayLink.notVerified")
            } else if let error = viewModel.sendError {
                Text(error)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.Color.error)
                    .accessibilityIdentifier("createPayLink.error")
            }
            PrimaryButton(
                title: viewModel.makeTitle,
                isLoading: viewModel.isSending,
                isEnabled: viewModel.canSendTab
            ) {
                await viewModel.makePayLink()
            }
            .accessibilityIdentifier("createPayLink.submit")
        }
    }

    private var emailField: some View {
        PantopusTextField(
            "Email it to (optional)",
            text: $viewModel.recipientEmail,
            placeholder: "name@example.com",
            keyboardType: .emailAddress,
            contentType: .emailAddress,
            identifier: "createPayLink.email"
        )
        .textInputAutocapitalization(.never)
        .autocorrectionDisabled()
    }

    private func madeLink(_ made: MadePayLink) -> some View {
        VStack(spacing: Spacing.s4) {
            VStack(spacing: Spacing.s1) {
                Text(viewModel.isAtShop ? "Scan to pay" : made.emailed ? "Pay-link made and emailed" : "Pay-link made")
                    .font(.system(size: 17, weight: .bold))
                    .foregroundStyle(Theme.Color.appText)
                Text("\(made.totalText) · paid once, then it closes")
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            SendQRColumns(url: made.url, side: 220) {
                if !viewModel.isAtShop { sending(made) }
                PrimaryButton(title: "Done") { onDone() }
                    .accessibilityIdentifier("createPayLink.done")
                if viewModel.bookingId == nil {
                    GhostButton(title: "Make another") { viewModel.startAnotherPayLink() }
                        .accessibilityIdentifier("createPayLink.another")
                }
            }
        }
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("createPayLink.made")
    }

    /// The link itself, and the ways to send it.
    @ViewBuilder private func sending(_ made: MadePayLink) -> some View {
        Text(made.url)
            .font(.system(size: 12, design: .monospaced))
            .foregroundStyle(Theme.Color.appTextSecondary)
            .multilineTextAlignment(.center)
            .textSelection(.enabled)
            .accessibilityIdentifier("createPayLink.url")
        MoneyLinkActions(url: made.url, onCopied: onCopied)
        if let note = made.emailNote {
            Text(note)
                .font(.system(size: 13))
                .foregroundStyle(Theme.Color.warningDeep)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("createPayLink.emailNote")
        }
    }
}

/// The counter QR: customers scan it at the counter and pay what they owe.
@MainActor
struct CounterQRPanel: View {
    @Bindable var viewModel: BusinessSendViewModel
    let onCopied: @MainActor () -> Void

    var body: some View {
        VStack(spacing: Spacing.s4) {
            if let error = viewModel.counterQRError, viewModel.counterQR == nil {
                EmptyState(
                    icon: .alertCircle,
                    headline: "Couldn't load the counter QR",
                    subcopy: error,
                    cta: EmptyState.CTA(title: "Try again") { await viewModel.loadCounterQR() },
                    tint: Theme.Color.businessBg,
                    accent: Theme.Color.business
                )
            } else if let counter = viewModel.counterQR, !counter.ready {
                // Without payouts the sheet's own card says so, with the way there.
                if viewModel.payoutsReady {
                    Text(counter.notReadyText ?? "The counter QR isn't ready for this business yet.")
                        .font(.system(size: 14))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .multilineTextAlignment(.center)
                        .padding(Spacing.s4)
                        .accessibilityIdentifier("counterQR.notReady")
                }
            } else if let url = viewModel.counterURL {
                ready(url)
            } else if WideLayout.isBigScreen {
                SendQRColumns(url: nil, side: 260) {
                    ForEach(0..<3, id: \.self) { _ in Shimmer(height: 44, cornerRadius: Radii.lg) }
                }
            } else {
                Shimmer(width: 260, height: 260, cornerRadius: Radii.md)
            }
        }
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("counterQR.panel")
    }

    private func ready(_ url: String) -> some View {
        VStack(spacing: Spacing.s4) {
            Text("Customers scan it and pay what they owe. Print it for your counter.")
                .font(.system(size: 13))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
            SendQRColumns(url: url, side: 260) {
                Text(url)
                    .font(.system(size: 12, design: .monospaced))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .textSelection(.enabled)
                    .accessibilityIdentifier("counterQR.url")
                MoneyLinkActions(
                    url: url,
                    showsPrint: true,
                    printTitle: "Counter QR",
                    onCopied: onCopied
                )
                if let counter = viewModel.counterQR, counter.tipsAvailable, viewModel.canManage {
                    Toggle(isOn: Binding(
                        get: { counter.tipsOn },
                        set: { isOn in Task { await viewModel.setCounterTips(isOn) } }
                    )) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Ask for a tip")
                                .font(.system(size: 14, weight: .semibold))
                                .foregroundStyle(Theme.Color.appText)
                            Text("Customers who scan it can add a tip or choose no tip.")
                                .font(.system(size: 12))
                                .foregroundStyle(Theme.Color.appTextSecondary)
                        }
                    }
                    .tint(Theme.Color.business)
                    .disabled(viewModel.isSavingCounterTips)
                    .padding(Spacing.s3)
                    .background(Theme.Color.appSurface)
                    .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                            .stroke(Theme.Color.appBorder, lineWidth: 1)
                    )
                    .accessibilityIdentifier("counterQR.tips")
                }
                if let error = viewModel.counterQRError {
                    Text(error)
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.Color.error)
                }
            }
        }
    }
}
