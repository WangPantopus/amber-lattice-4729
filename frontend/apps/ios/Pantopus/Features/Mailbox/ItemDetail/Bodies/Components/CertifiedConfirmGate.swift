//
//  CertifiedConfirmGate.swift
//  Pantopus
//
//  Delivery-signing sheet for certified mail not yet signed. The sheet appears
//  before the first signature action and requires the user to explicitly
//  confirm recipient intent before Pantopus records the receipt.
//

import SwiftUI

@MainActor
public struct CertifiedConfirmGate: View {
    private let senderName: String
    private let referenceNumber: String
    private let deadlineLabel: String?
    private let isSigning: Bool
    private let onReviewFirst: @MainActor () -> Void
    private let onSign: @MainActor () -> Void
    @State private var didConfirm = false
    /// What the sheet holds, for the height it opens at on the open Duo.
    @State private var contentHeight: CGFloat = 0

    public init(
        senderName: String,
        referenceNumber: String,
        deadlineLabel: String? = nil,
        isSigning: Bool = false,
        onReviewFirst: @escaping @MainActor () -> Void,
        onSign: @escaping @MainActor () -> Void
    ) {
        self.senderName = senderName
        self.referenceNumber = referenceNumber
        self.deadlineLabel = deadlineLabel
        self.isSigning = isSigning
        self.onReviewFirst = onReviewFirst
        self.onSign = onSign
    }

    public var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                // On the open Duo the system's handle is enough, and a card in the middle of an iPad has none.
                if !WideLayout.isBigScreen {
                    Capsule()
                        .fill(Theme.Color.appBorderStrong)
                        .frame(width: 42, height: 4)
                        .frame(maxWidth: .infinity)
                        .accessibilityHidden(true)
                }

                HStack(alignment: .top, spacing: Spacing.s3) {
                    Icon(.badgeCheck, size: 22, color: Theme.Color.warning)
                        .frame(width: 44, height: 44)
                        .background(Theme.Color.warningBg)
                        .clipShape(RoundedRectangle(cornerRadius: Radii.lg))
                        .accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: Spacing.s1) {
                        Text("Sign for delivery")
                            .pantopusTextStyle(.h3)
                            .foregroundStyle(Theme.Color.appText)
                            .accessibilityAddTraits(.isHeader)
                        Text("This certified item isn't signed yet. Signing records a delivery receipt in the chain of custody.")
                            .pantopusTextStyle(.small)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }

                VStack(alignment: .leading, spacing: Spacing.s0) {
                    SummaryRow(label: "From", value: senderName, icon: .landmark)
                    Divider().background(Theme.Color.appBorderSubtle)
                    SummaryRow(label: "Tracking", value: referenceNumber, icon: .hash, isCode: true)
                    if let deadlineLabel {
                        Divider().background(Theme.Color.appBorderSubtle)
                        SummaryRow(label: "Respond by", value: deadlineLabel, icon: .calendarClock)
                    }
                }
                .background(Theme.Color.appSurface)
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.lg)
                        .stroke(Theme.Color.appBorder, lineWidth: 1)
                )
                .clipShape(RoundedRectangle(cornerRadius: Radii.lg))

                PantopusCheckbox(
                    isChecked: $didConfirm,
                    label: "I am the recipient and understand this confirms delivery only.",
                    accessibilityIdentifier: "certifiedConfirmGate_confirmation"
                )
                .padding(Spacing.s3)
                .background(Theme.Color.appSurfaceRaised)
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.lg)
                        .stroke(Theme.Color.appBorder, lineWidth: 1)
                )
                .clipShape(RoundedRectangle(cornerRadius: Radii.lg))

                VStack(spacing: Spacing.s2) {
                    PrimaryButton(
                        title: "Sign for delivery",
                        isLoading: isSigning,
                        isEnabled: didConfirm && !isSigning
                    ) {
                        await MainActor.run { onSign() }
                    }
                    GhostButton(title: "Review first", isEnabled: !isSigning) {
                        await MainActor.run { onReviewFirst() }
                    }
                }

                Text("Signing does not waive your right to appeal, dispute, or pay through the issuing agency.")
                    .font(.system(size: 11))
                    .foregroundStyle(Theme.Color.appTextMuted)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: .infinity)
            }
            .mailPadFormWidth()
            .padding(Spacing.s4)
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { contentHeight = $0 }
        }
        .background(Theme.Color.appBg)
        // On an iPad, a card fitted to what it says instead of a half-empty sheet; as tall as that on the open Duo too, so
        // the button to sign with is in sight as it opens.
        .presentationDetentsFittingContentOnIPad(
            MailPadLayout.sheetDetents(contentHeight: contentHeight, phone: [.medium, .large]),
            dragIndicator: .visible
        )
        .closesOnEscape("Review first", enabled: !isSigning, perform: onReviewFirst)
        .accessibilityIdentifier("certifiedConfirmGate")
    }

    private struct SummaryRow: View {
        let label: String
        let value: String
        let icon: PantopusIcon
        var isCode = false

        var body: some View {
            HStack(alignment: .top, spacing: Spacing.s3) {
                Icon(icon, size: 14, color: Theme.Color.appTextStrong)
                    .frame(width: 28, height: 28)
                    .background(Theme.Color.appSurfaceSunken)
                    .clipShape(RoundedRectangle(cornerRadius: Radii.md))
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(label.uppercased())
                        .font(.system(size: 10, weight: .bold))
                        .tracking(0.5)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                    Text(value)
                        .font(isCode ? .system(size: 12, design: .monospaced) : .system(size: 13, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: Spacing.s0)
            }
            .padding(.horizontal, Spacing.s3)
            .padding(.vertical, Spacing.s2)
        }
    }
}

#Preview("States") {
    CertifiedConfirmGate(
        senderName: "Alameda County",
        referenceNumber: "7014 2026 0411 3344 5577",
        deadlineLabel: "Tue Jun 30, 2026",
        onReviewFirst: {},
        onSign: {}
    )
}
