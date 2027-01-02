//
//  AccountDeleteSheet.swift
//  Pantopus
//
//  T1 — the confirm gate in front of `DELETE /api/users/account`
//  (`backend/routes/users.js:3945`). Port of RN's
//  `src/components/profile/AccountDeleteSheet.tsx`: warning disc, the
//  five-line "this is what goes" list, the irreversibility line, and a
//  typed `DELETE` confirmation that arms the destructive CTA.
//
//  The CTA does *not* delete on its own — the host view-model runs a
//  device-credential re-auth first (RN's `useSensitiveActionGuard`) and
//  only then fires the request. Failures come back through `errorMessage`
//  and are rendered in-sheet so a 409 ("finish your gigs first") stays
//  readable instead of flashing past in a toast.
//

import SwiftUI

public struct AccountDeleteSheet: View {
    /// The literal a user must type to arm the CTA — RN uses the same word.
    static let confirmWord = "DELETE"

    private let isDeleting: Bool
    private let errorMessage: String?
    private let organizedLiveTrainCount: Int
    /// What ends with the account today, in the server's sentences.
    private let leavingNotices: [String]
    /// "Open your wallet" under the refusal; nil when it isn't about the wallet.
    private let onOpenWallet: (@MainActor () -> Void)?
    private let onCancel: @MainActor () -> Void
    private let onConfirm: @MainActor () async -> Void

    @State private var confirmText = ""

    public init(
        isDeleting: Bool,
        errorMessage: String?,
        organizedLiveTrainCount: Int = 0,
        leavingNotices: [String] = [],
        onOpenWallet: (@MainActor () -> Void)? = nil,
        onCancel: @escaping @MainActor () -> Void,
        onConfirm: @escaping @MainActor () async -> Void
    ) {
        self.isDeleting = isDeleting
        self.errorMessage = errorMessage
        self.organizedLiveTrainCount = organizedLiveTrainCount
        self.leavingNotices = leavingNotices
        self.onOpenWallet = onOpenWallet
        self.onCancel = onCancel
        self.onConfirm = onConfirm
    }

    private var isConfirmed: Bool {
        confirmText.trimmingCharacters(in: .whitespacesAndNewlines).uppercased() == Self.confirmWord
    }

    /// Scroll target for the button row, so it can be brought above the keyboard.
    private static let buttonsID = "accountDeleteButtons"
    /// Scroll target for the refusal, which can be longer than the room above the buttons.
    private static let problemID = "accountDeleteProblem"

    public var body: some View {
        ScrollViewReader { proxy in
            scrollContent
                .scrollDismissesKeyboard(.interactively)
                // Once the word is typed, bring the armed button above the keyboard:
                // otherwise its suggestion bar covers the button and takes the tap.
                .onChange(of: isConfirmed) { _, armed in
                    guard armed else { return }
                    withAnimation { proxy.scrollTo(Self.buttonsID, anchor: .bottom) }
                }
                .onChange(of: errorMessage) { _, problem in
                    guard let problem else { return }
                    withAnimation { proxy.scrollTo(Self.problemID, anchor: .top) }
                    AccessibilityNotification.Announcement(problem).post()
                }
        }
    }

    private var scrollContent: some View {
        ScrollView {
            VStack(spacing: Spacing.s0) {
                warningDisc
                    .padding(.top, Spacing.s5)
                Text("Delete your account?")
                    .font(.system(size: 20, weight: .bold))
                    .foregroundStyle(Theme.Color.appText)
                    .multilineTextAlignment(.center)
                    .padding(.top, Spacing.s4)
                Text("This will permanently delete your account, including:")
                    .pantopusTextStyle(.small)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .multilineTextAlignment(.center)
                    .padding(.top, Spacing.s2)
                bullets
                    .padding(.top, Spacing.s3)
                Text(Self.retainedNote)
                    .pantopusTextStyle(.small)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .multilineTextAlignment(.center)
                    .padding(.top, Spacing.s3)
                Text(Self.businessNote)
                    .pantopusTextStyle(.small)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .multilineTextAlignment(.center)
                    .padding(.top, Spacing.s3)
                ForEach(Array(leavingNotices.enumerated()), id: \.offset) { _, notice in
                    Text(notice)
                        .pantopusTextStyle(.small)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .multilineTextAlignment(.center)
                        .padding(.top, Spacing.s3)
                }
                if organizedLiveTrainCount > 0 {
                    Text(Self.organizerNotice(count: organizedLiveTrainCount))
                        .pantopusTextStyle(.small)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .multilineTextAlignment(.center)
                        .padding(.top, Spacing.s3)
                }
                Text("This action cannot be undone.")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(Theme.Color.error)
                    .multilineTextAlignment(.center)
                    .padding(.top, Spacing.s3)
                if let errorMessage {
                    errorBanner(errorMessage)
                        .padding(.top, Spacing.s3)
                        .id(Self.problemID)
                }
                confirmField
                    .padding(.top, Spacing.s5)
                buttons
                    .padding(.top, Spacing.s5)
                    .padding(.bottom, Spacing.s6)
                    .id(Self.buttonsID)
            }
            .padding(.horizontal, Spacing.s6)
            .frame(maxWidth: .infinity)
        }
        .background(Theme.Color.appSurface)
        .mailClosesOnEscape("Cancel") { if !isDeleting { onCancel() } }
        .accessibilityIdentifier("accountDeleteSheet")
    }

    private var warningDisc: some View {
        Circle()
            .fill(Theme.Color.errorBg)
            .frame(width: 56, height: 56)
            .overlay(Icon(.alertTriangle, size: 28, color: Theme.Color.error))
            .accessibilityHidden(true)
    }

    private var bullets: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            ForEach(Self.bulletItems, id: \.self) { item in
                HStack(alignment: .top, spacing: Spacing.s2) {
                    Text("•")
                        .pantopusTextStyle(.small)
                        .foregroundStyle(Theme.Color.error)
                    Text(item)
                        .pantopusTextStyle(.small)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func errorBanner(_ message: String) -> some View {
        HStack(alignment: .top, spacing: Spacing.s2) {
            Icon(.alertCircle, size: 16, color: Theme.Color.error)
            VStack(alignment: .leading, spacing: Spacing.s0) {
                Text(message)
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.Color.error)
                    .fixedSize(horizontal: false, vertical: true)
                if let onOpenWallet {
                    Button(action: onOpenWallet) {
                        Text("Open your wallet")
                            .font(.system(size: 13, weight: .semibold))
                            .underline()
                            .foregroundStyle(Theme.Color.error)
                            .frame(minHeight: 44, alignment: .leading)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("accountDeleteOpenWallet")
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(Spacing.s3)
        .background(Theme.Color.errorBg)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("accountDeleteSheetError")
    }

    private var confirmField: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("Type \(Self.confirmWord) to confirm")
                .font(.system(size: 14, weight: .medium))
                .foregroundStyle(Theme.Color.appTextStrong)
            PantopusTextField(
                "Confirmation",
                text: $confirmText,
                placeholder: Self.confirmWord,
                identifier: "accountDeleteConfirmField"
            )
            .disabled(isDeleting)
            .textInputAutocapitalization(.characters)
            .autocorrectionDisabled(true)
            .submitLabel(.done)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var buttons: some View {
        HStack(spacing: Spacing.s3) {
            GhostButton(title: "Cancel", isEnabled: !isDeleting) {
                onCancel()
            }
            .accessibilityIdentifier("accountDeleteCancel")
            DestructiveButton(
                title: "Delete My Account",
                isLoading: isDeleting,
                isEnabled: isConfirmed && !isDeleting
            ) {
                await onConfirm()
            }
            .accessibilityIdentifier("accountDeleteConfirm")
        }
    }

    /// Records other people rely on stay with them, without the person's name
    /// (the deletion route and each owning table null the attribution).
    static let retainedNote =
        "Things other people rely on, like bills, tasks and documents in a shared home, stay with them without your name."

    /// The server refuses the deletion while the person owns a business; this
    /// says where the owner closes one.
    static let businessNote = "Business profiles are managed separately. Before deleting your account, "
        + "close each business you own or hand off its ownership. To close one, open it from "
        + "My businesses, tap Settings, then Close business."

    /// What happens to the Support Trains the person organizes (migration 20260930134000):
    /// each one with a co-organizer passes to them; the others are removed.
    static func organizerNotice(count: Int) -> String {
        if count == 1 {
            return "You organize an active Support Train. If it has a co-organizer, it passes to them. "
                + "If not, it's removed with your account, along with its schedule and signups. "
                + "To keep it going, add a co-organizer first."
        }
        return "You organize \(count) active Support Trains. Each one with a co-organizer passes to them. "
            + "The others are removed with your account, along with their schedules and signups. "
            + "To keep a train going, add a co-organizer first."
    }

    /// Personal data removed with the account; business ownership is handled separately.
    static let bulletItems: [String] = [
        "Your profile and all personal data",
        "Your task history and reviews",
        "Your home memberships",
        "Your messages and connections",
        "Your upcoming bookings and waitlist requests, which are canceled"
    ]
}

#Preview("Idle") {
    AccountDeleteSheet(isDeleting: false, errorMessage: nil, onCancel: {}, onConfirm: {})
}

#Preview("Blocked by active gigs") {
    AccountDeleteSheet(
        isDeleting: false,
        errorMessage: "Cannot delete account while you have gigs in progress. "
            + "Please complete or cancel them first.",
        onCancel: {},
        onConfirm: {}
    )
}
