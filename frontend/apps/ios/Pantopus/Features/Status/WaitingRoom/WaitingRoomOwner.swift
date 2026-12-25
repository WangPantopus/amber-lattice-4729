//
//  WaitingRoomOwner.swift
//  Pantopus
//
//  The waiting room for someone who confirms they own the home with their ID
//  (VERIFY2, contract sections 3.4 and 4): the ID is needed, being read, the
//  7 quiet days, a document is needed, or a person is looking. The room's own
//  frame with one card in place of the checklist and the timeline. Drawn only
//  while `verify-options` answers `version: 2`; any other state keeps the room.
//

import SwiftUI

/// What was checked so far, and the one thing the person can do now.
public struct WaitingRoomOwnerCard: Sendable, Hashable {
    public struct Check: Sendable, Hashable, Identifiable {
        public let id: String
        public let title: String
        /// False for what is still ahead ("Opens December 31").
        public let isDone: Bool
    }

    public let checks: [Check]
    /// What is sent and kept, said before "Continue to Stripe".
    public let consent: String?
    /// Stripe couldn't read the ID.
    public let notice: String?
    public let actionLabel: String?
    /// `WaitingRoomApproval.confirmIdentityKey`, `.uploadDocumentKey` or `checkAgainKey`.
    public let actionKey: String?

    /// The room stopped asking by itself while the check still ran.
    static let checkAgainKey = "check_again"

    init(checks: [Check] = [], consent: String? = nil, notice: String? = nil, actionLabel: String? = nil, actionKey: String? = nil) {
        self.checks = checks
        self.consent = consent
        self.notice = notice
        self.actionLabel = actionLabel
        self.actionKey = actionKey
    }

    var isEmpty: Bool {
        checks.isEmpty && consent == nil && notice == nil && actionLabel == nil
    }
}

extension WaitingRoomContent {
    static let ownerRoomTitle = "Your ownership claim"

    /// The room for where the owner stands, or nil where today's room says it (a state this app doesn't know, an ID
    /// check that isn't set up, a claim that is already approved).
    static func owner(
        _ owner: HomeOwnerProgress,
        approval: ClaimApprovalProgressDTO?,
        address: String,
        claimRef: String,
        canOpenHome: Bool,
        stoppedAsking: Bool = false
    ) -> WaitingRoomContent? {
        let idDone = WaitingRoomOwnerCard.Check(id: "id", title: "ID confirmed", isDone: true)
        let documentWaits = WaitingRoomOwnerCard.Check(id: "document", title: "Document waiting for review", isDone: false)
        let proof = approval?.proof ?? "missing"
        let halo: StatusHalo
        let headline: String
        let subcopy: String
        let card: WaitingRoomOwnerCard
        switch owner.state {
        case .canStart, .idNeeded:
            guard owner.idCheckAvailable else { return nil }
            halo = StatusHalo(tone: .info, icon: .idCard)
            headline = HomeVerifyWords.idTitle
            subcopy = HomeVerifyWords.ownerIDRow
            card = WaitingRoomOwnerCard(
                checks: proof == "pending" ? [documentWaits] : [],
                consent: HomeVerifyWords.ownerConsent,
                notice: approval?.identity == "requires_input" ? HomeVerifyWords.idTryAgain : nil,
                actionLabel: HomeVerifyWords.continueToStripe,
                actionKey: WaitingRoomApproval.confirmIdentityKey
            )
        case .idProcessing, .checkingTitle:
            let readsRecord = owner.state == .checkingTitle
            halo = StatusHalo(tone: .info, icon: readsRecord ? .hourglass : .idCard, isPulsing: !stoppedAsking)
            headline = readsRecord ? "Checking the county record" : "Checking your ID"
            subcopy = "This usually takes under a minute."
            card = WaitingRoomOwnerCard(
                checks: readsRecord ? [idDone] : [],
                actionLabel: stoppedAsking ? "Check again" : nil,
                actionKey: stoppedAsking ? WaitingRoomOwnerCard.checkAgainKey : nil
            )
        case .waiting:
            let day = HomeVerifyWords.day(owner.opensAt)
            halo = StatusHalo(tone: .success, icon: .badgeCheck)
            headline = HomeVerifyWords.ownerWaitingTitle
            subcopy = HomeVerifyWords.ownerWaiting(opens: day)
            card = WaitingRoomOwnerCard(checks: [
                idDone,
                .init(id: "title", title: "Name matches the county record", isDone: true),
                .init(id: "opens", title: day.map { "Opens \($0)" } ?? "Opens in 7 days", isDone: false)
            ])
        case .personReview where owner.needsDocument:
            halo = StatusHalo(tone: .info, icon: .filePlus2)
            headline = HomeVerifyWords.noMatchTitle
            subcopy = HomeVerifyWords.ownerNoMatch
            card = WaitingRoomOwnerCard(
                checks: [idDone],
                actionLabel: HomeVerifyWords.addDocument,
                actionKey: WaitingRoomApproval.uploadDocumentKey
            )
        case .personReview:
            halo = StatusHalo(tone: .info, icon: .hourglass, isPulsing: true)
            headline = "Under review"
            subcopy = HomeVerifyWords.withAPerson
            card = WaitingRoomOwnerCard(checks: approval?.identity == "verified" || owner.title != nil ? [idDone] : [])
        case .confirmed, nil:
            return nil
        }
        // The card has the document's button where one is asked for; elsewhere it stays in the grid.
        let addsDocument = card.actionKey != WaitingRoomApproval.uploadDocumentKey && owner.state != .waiting && !owner.isChecking
        return WaitingRoomContent(
            title: ownerRoomTitle,
            halo: halo,
            headline: headline,
            subcopy: subcopy,
            address: address,
            claimRef: claimRef,
            timeline: [],
            etaPill: StatusWaitingPill(text: "We'll notify you when it's decided", icon: .bell, tone: .primary),
            manageSectionTitle: manageTitle,
            inlineActions: ownerActions(addsDocument: addsDocument, hasDocument: proof != "missing"),
            primaryCta: StatusCTA(label: "View claim", actionKey: "view_claim", icon: .fileText),
            secondaryCta: canOpenHome
                ? StatusCTA(label: "Back to home", actionKey: "back_to_home")
                : StatusCTA(label: "Back to My homes", actionKey: "my_homes"),
            ownerCard: card
        )
    }

    private static func ownerActions(addsDocument: Bool, hasDocument: Bool) -> [WaitingRoomInlineAction] {
        let cancel = WaitingRoomInlineAction(
            id: "cancelClaim", label: "Cancel claim", icon: .xCircle, tone: .danger, actionKey: "cancel_claim"
        )
        guard addsDocument else { return [cancel] }
        let document = WaitingRoomInlineAction(
            id: "updateEvidence",
            label: hasDocument ? "Update evidence" : "Upload documents",
            icon: .filePlus2,
            tone: .standard,
            actionKey: "update_evidence"
        )
        return [document, cancel]
    }
}

/// The owner's checks, what is sent and kept, and the button.
struct WaitingRoomOwnerCardView: View {
    let card: WaitingRoomOwnerCard
    /// The action whose request is in flight.
    let busyKey: String?
    let problem: String?
    let onAction: (String) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            if !card.checks.isEmpty {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    ForEach(card.checks) { check in row(check) }
                }
            }
            if let consent = card.consent {
                HStack(alignment: .top, spacing: Spacing.s3) {
                    Icon(.lock, size: 16, color: Theme.Color.appTextSecondary)
                        .accessibilityHidden(true)
                    Text(consent)
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("waitingRoomOwner_consent")
            }
            if let words = problem ?? card.notice {
                Text(words)
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.warning)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("waitingRoomOwner_notice")
            }
            if let label = card.actionLabel, let key = card.actionKey {
                PrimaryButton(title: label, isLoading: busyKey == key, isEnabled: busyKey == nil) { onAction(key) }
                    .accessibilityIdentifier("waitingRoomOwner_\(key)")
            }
        }
        .padding(Spacing.s4)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurface)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("waitingRoomOwner")
    }

    private func row(_ check: WaitingRoomOwnerCard.Check) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: Spacing.s3) {
            Icon(
                check.isDone ? .checkCircle2 : .clock,
                size: 18,
                color: check.isDone ? Theme.Color.success : Theme.Color.appTextSecondary
            )
            .accessibilityHidden(true)
            Text(check.title)
                .scaledFont(16, weight: .medium)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel(check.isDone ? "\(check.title), done" : check.title)
        .accessibilityIdentifier("waitingRoomOwner_check_\(check.id)")
    }
}

extension OwnershipClaimDTO {
    /// My homes' few words for an owner's claim (VERIFY2), or nil where the usual ones stand.
    var ownerWaitingLabel: String? {
        guard openInfoRequest == nil, let owner else { return nil }
        switch owner.state {
        case .waiting: return HomeVerifyWords.day(owner.opensAt).map { "Owner tools open \($0)" } ?? "Owner tools open in 7 days"
        case .idProcessing: return "Checking your ID"
        case .checkingTitle: return "Checking the county record"
        case .canStart, .idNeeded: return owner.idCheckAvailable ? "ID needed" : nil
        case .personReview: return owner.needsDocument ? "Document needed" : "With a person at Pantopus"
        case .confirmed, nil: return nil
        }
    }

    /// The banner over a Home whose claim is in review.
    var reviewSentence: String {
        if let owner, owner.state == .waiting, openInfoRequest == nil { return owner.waitingSentence }
        return "Your claim is in review. \(waitingLabel)."
    }
}

extension HomeOwnerProgress {
    /// "You're confirmed as the owner of record. Your owner tools open on December 31."
    var waitingSentence: String {
        "\(HomeVerifyWords.ownerWaitingTitle). \(HomeVerifyWords.ownerOpens(HomeVerifyWords.day(opensAt)))"
    }
}
