//
//  WaitingRoomContent.swift
//  Pantopus
//
//  A18.4 — the persistent "waiting for approval" room. Unlike the one-shot
//  A18.2 `claimSubmitted` screen, this surface is re-entrant: reachable from
//  the home card any time a claim is under review (`pantopus://homes/:id/
//  waiting-room`). It reuses the A18.2/A18.3 `HaloCircle` + timeline + status
//  pill primitives but adds waiting-room-only chrome the one-shot factory
//  never covered — a back-chevron + bell top bar, an info-toned pulsing halo
//  (review isn't done, so not success green), a monospace claim-ref address
//  row, a 2-column "Manage this claim" action grid, and a distinct
//  "more info requested · review paused" secondary state.
//
//  Render-only: the caller (the view-model) builds the content and the
//  `WaitingRoomView` paints every slot. Two canonical frames are exposed as
//  static factories so call sites compose by intent.
//

import Foundation

/// Warning-toned reviewer note shown only in the "more info requested" state.
public struct WaitingRoomReviewerNote: Sendable, Hashable {
    /// Uppercase eyebrow, e.g. "Note from reviewer · Maya K.".
    public let eyebrow: String
    /// The reviewer's verbatim message (already quote-wrapped).
    public let body: String

    public init(eyebrow: String, body: String) {
        self.eyebrow = eyebrow
        self.body = body
    }
}

/// Visual weight of an inline "Manage this claim" action button.
public enum WaitingRoomActionTone: String, Sendable, Hashable {
    /// Neutral outline — surface bg + standard border + secondary text.
    case standard
    /// Elevated outline — sky border + sky text + subtle shadow. The
    /// more-info state promotes "Update evidence" to this tone.
    case primary
    /// Destructive outline — red border + red text. "Cancel claim".
    case danger
}

/// One button in the 2-column "Manage this claim" grid. Carries an opaque
/// `actionKey` so tests can verify the right action fired without inspecting
/// closure identity.
public struct WaitingRoomInlineAction: Sendable, Hashable, Identifiable {
    public let id: String
    public let label: String
    public let icon: PantopusIcon
    public let tone: WaitingRoomActionTone
    public let actionKey: String

    public init(
        id: String,
        label: String,
        icon: PantopusIcon,
        tone: WaitingRoomActionTone,
        actionKey: String
    ) {
        self.id = id
        self.label = label
        self.icon = icon
        self.tone = tone
        self.actionKey = actionKey
    }
}

/// Non-content frame the room falls back to when there is nothing real to
/// show: the claims fetch failed, no claim exists for this home, or the claim
/// is no longer in review. Mirrors Android `WaitingRoomNotice`.
public struct WaitingRoomNotice: Sendable, Hashable {
    public let headline: String
    public let body: String
    public let ctaLabel: String
    /// `true` → the CTA retries the fetch; `false` → it leaves the room.
    public let isRetry: Bool
    /// The CTA opens My homes, wherever the room was opened from.
    public let opensMyHomes: Bool

    public init(headline: String, body: String, ctaLabel: String, isRetry: Bool, opensMyHomes: Bool = false) {
        self.headline = headline
        self.body = body
        self.ctaLabel = ctaLabel
        self.isRetry = isRetry
        self.opensMyHomes = opensMyHomes
    }

    public func leavingToMyHomes() -> WaitingRoomNotice {
        guard !isRetry else { return self }
        return WaitingRoomNotice(headline: headline, body: body, ctaLabel: "Back to My homes", isRetry: false, opensMyHomes: true)
    }

    /// Pantopus turned the claim down: why, and from when another document can be sent. My homes has the way to send it.
    static func refused(_ claim: RefusedClaimDTO) -> WaitingRoomNotice {
        WaitingRoomNotice(
            headline: "\(claim.home?.street ?? "Your home"): not approved",
            body: [claim.words, claim.quotedReason, claim.waits()].compactMap { $0 }.joined(separator: " "),
            ctaLabel: "Back to My homes",
            isRetry: false,
            opensMyHomes: true
        )
    }

    /// `GET /api/homes/my-ownership-claims` failed — never fall back to the
    /// seeded fixture, which would read as real claim data.
    public static let loadFailed = WaitingRoomNotice(
        headline: "Couldn't load your claim",
        body: "We couldn't reach Pantopus. Check your connection and try again.",
        ctaLabel: "Try again",
        isRetry: true
    )

    /// No claim row for this home — the manage actions would be no-ops. With
    /// no claim there is no kind to name, so the copy fits ownership and residency.
    public static let noClaim = WaitingRoomNotice(
        headline: "No claim in review",
        body: "We couldn't find a claim for this home.",
        ctaLabel: "Back to home",
        isRetry: false
    )

    /// The claim exists but the backend already returned a terminal status
    /// (`approved` / `rejected` / `revoked`).
    public static let claimDecided = WaitingRoomNotice(
        headline: "This claim isn't in review",
        body: "Your ownership claim has been decided. Check My Claims for the outcome.",
        ctaLabel: "Back to home",
        isRetry: false
    )

    /// `claimDecided` for a renter's residency document. Usually the renter
    /// withdrew it (document approval waits on identity confirmation), so it
    /// says closed rather than decided.
    public static let residencyClaimDecided = WaitingRoomNotice(
        headline: "This claim isn't in review",
        body: "Your residency claim is closed. Check My Claims for the outcome.",
        ctaLabel: "Back to home",
        isRetry: false
    )
}

/// Which frame the room is currently rendering. Mirrors Android
/// `WaitingRoomPhase`.
public enum WaitingRoomPhase: Sendable, Hashable {
    case loading
    case loaded
    case notice(WaitingRoomNotice)
    /// No ownership claim is in review but the caller's occupancy still
    /// isn't verified — render RN's Verification Center frame instead of
    /// the dead-end "No claim in review" notice
    /// (`src/app/homes/[id]/waiting-room.tsx:67-70`).
    case verification(HomeVerificationContent)
    /// The claim resolved in the claimant's favour — render the A18.2
    /// "You're the owner" frame instead of a dead-end notice. The payload is
    /// built from the real claim row, so every date it prints is API-sourced.
    case approved(StatusWaitingContent)
}

/// Snapshot the `WaitingRoomView` renders. Reuses the shared `StatusHalo`,
/// `StatusWaitingPill`, `StatusTimelineStage`, and `StatusCTA` primitives so
/// the halo / timeline / pill / dock stay identical to A18.2/A18.3.
public struct WaitingRoomContent: Sendable, Hashable {
    /// Top-bar title — constant across both states.
    public let title: String
    public let halo: StatusHalo
    public let headline: String
    public let subcopy: String
    /// Address shown in the home-pin pill, e.g. "418 Linden Ave · Apt 3B".
    public let address: String
    /// Monospace claim reference appended after a divider, e.g. "CLM-4F2A".
    public let claimRef: String
    /// Warning reviewer-note card. `nil` in the active-wait state.
    public let reviewerNote: WaitingRoomReviewerNote?
    public let timeline: [StatusTimelineStage]
    /// When `true` the timeline recolors its active node/segment to warning
    /// and swaps the pulsing current dot for an `alert-circle`.
    public let timelinePaused: Bool
    /// ETA pill under the timeline (primary "within 24–48h" / warning "paused").
    public let etaPill: StatusWaitingPill
    /// Overline above the inline action grid ("Manage this claim").
    public let manageSectionTitle: String
    public let inlineActions: [WaitingRoomInlineAction]
    public let primaryCta: StatusCTA
    public let secondaryCta: StatusCTA
    /// Why the claim isn't approved yet and what to do (identity check, document);
    /// empty when the server didn't say.
    public let approvalSteps: [WaitingRoomApprovalStep]
    /// VERIFY2: an owner confirming with their ID. Its card takes the checklist's and the timeline's place.
    public let ownerCard: WaitingRoomOwnerCard?

    public init(
        title: String,
        halo: StatusHalo,
        headline: String,
        subcopy: String,
        address: String,
        claimRef: String,
        reviewerNote: WaitingRoomReviewerNote? = nil,
        timeline: [StatusTimelineStage],
        timelinePaused: Bool = false,
        etaPill: StatusWaitingPill,
        manageSectionTitle: String,
        inlineActions: [WaitingRoomInlineAction],
        primaryCta: StatusCTA,
        secondaryCta: StatusCTA,
        approvalSteps: [WaitingRoomApprovalStep] = [],
        ownerCard: WaitingRoomOwnerCard? = nil
    ) {
        self.title = title
        self.halo = halo
        self.headline = headline
        self.subcopy = subcopy
        self.address = address
        self.claimRef = claimRef
        self.reviewerNote = reviewerNote
        self.timeline = timeline
        self.timelinePaused = timelinePaused
        self.etaPill = etaPill
        self.manageSectionTitle = manageSectionTitle
        self.inlineActions = inlineActions
        self.primaryCta = primaryCta
        self.secondaryCta = secondaryCta
        self.approvalSteps = approvalSteps
        self.ownerCard = ownerCard
    }
}

// MARK: - Presets (the design frames)

public extension WaitingRoomContent {
    /// Constant chrome shared by both frames.
    static let roomTitle = "Waiting for approval"
    static let sampleAddress = "418 Linden Ave · Apt 3B"
    static let sampleClaimRef = "CLM-4F2A"
    static let manageTitle = "Manage this claim"

    private static var viewClaim: StatusCTA {
        StatusCTA(label: "View claim", actionKey: "view_claim", icon: .fileText)
    }

    private static var backToHome: StatusCTA {
        StatusCTA(label: "Back to home", actionKey: "back_to_home")
    }

    /// A claim on a Home someone else added gives no way in until it's
    /// approved, and that Home would only say "Home access unavailable":
    /// the claim is listed on My homes.
    private static var backToMyHomes: StatusCTA {
        StatusCTA(label: "Back to My homes", actionKey: "my_homes")
    }

    private static func cancelClaimAction() -> WaitingRoomInlineAction {
        WaitingRoomInlineAction(
            id: "cancelClaim",
            label: "Cancel claim",
            icon: .xCircle,
            tone: .danger,
            actionKey: "cancel_claim"
        )
    }

    /// While an ownership claim waits, the claimant can still prove they live
    /// here by mail (founder decision, 2026-10-06); ownership stays in review.
    private static func verifyByMailAction() -> WaitingRoomInlineAction {
        WaitingRoomInlineAction(
            id: "verifyByMail",
            label: "Verify address by mail",
            icon: .mail,
            tone: .standard,
            actionKey: "verify_postcard"
        )
    }

    /// Active wait — `Under review`, info-toned pulsing halo, the Submitted →
    /// Under review → Approved timeline with "Under review" current, and the
    /// "We'll notify you when it's decided" pill (no review time is promised).
    /// A claim started from Add Home has no documents yet (`needsDocuments`),
    /// so the room asks for them instead. Mail verification is offered until
    /// the person's address is verified. `residency` marks a renter's
    /// residency document, which asks for a lease or utility bill instead.
    /// `approval` (the server's checklist) adds the identity check approval
    /// needs: until it's confirmed, the room asks for it. Without
    /// `canOpenHome` the dock leads back to My homes instead of the Home.
    static func active(
        address: String = sampleAddress,
        claimRef: String = sampleClaimRef,
        submittedOn: String? = "Oct 24",
        reviewCaption: String? = "Started 9h ago",
        needsDocuments: Bool = false,
        addressVerified: Bool = false,
        mailAvailable: Bool = true,
        residency: Bool = false,
        approval: ClaimApprovalProgressDTO? = nil,
        canOpenHome: Bool = true
    ) -> WaitingRoomContent {
        // A person reviews the documents (no county-records check), and no
        // review time is promised.
        let needsIdentity = approval.map { $0.identityCheckAvailable && !["verified", "processing"].contains($0.identity) } ?? false
        let requested = residency
            ? "Upload a lease or utility bill with your name and this address so a Pantopus reviewer can check that you live here."
            : "Upload a deed, closing disclosure or property tax bill so a Pantopus reviewer can check ownership."
        let wait = switch (needsIdentity, needsDocuments) {
        case (true, true): "Confirm your identity and \(requested.prefix(1).lowercased())\(requested.dropFirst())"
        case (true, false): "A Pantopus reviewer can approve your claim once your identity is confirmed."
        case (false, true): requested
        case (false, false): "Your documents are waiting for a Pantopus reviewer."
        }
        let meanwhile = if addressVerified {
            " Your address is verified, so you can use your Home meanwhile."
        } else if mailAvailable {
            " Meanwhile, you can verify your address by mail."
        } else {
            ""
        }
        return WaitingRoomContent(
            title: roomTitle,
            halo: needsDocuments || needsIdentity
                ? StatusHalo(tone: .info, icon: needsDocuments ? .filePlus2 : .idCard)
                : StatusHalo(tone: .info, icon: .hourglass, isPulsing: true),
            headline: needsIdentity ? (needsDocuments ? "Two steps left" : "Confirm your identity")
                : needsDocuments ? "Add your documents" : "Under review",
            subcopy: wait + meanwhile,
            address: address,
            claimRef: claimRef,
            reviewerNote: nil,
            timeline: [
                StatusTimelineStage(id: "submitted", label: "Submitted", sub: submittedOn, state: .done),
                StatusTimelineStage(
                    id: "review",
                    label: "Under review",
                    sub: needsDocuments ? "Waiting for documents" : needsIdentity ? "Waiting for your ID check" : reviewCaption,
                    state: .current
                ),
                StatusTimelineStage(id: "approved", label: "Approved", state: .pending)
            ],
            timelinePaused: false,
            etaPill: needsDocuments
                ? StatusWaitingPill(text: "The review starts after you upload documents", icon: .filePlus2, tone: .primary)
                : needsIdentity
                ? StatusWaitingPill(text: "Approval waits for your ID check", icon: .idCard, tone: .primary)
                : StatusWaitingPill(text: "We'll notify you when it's decided", icon: .bell, tone: .primary),
            manageSectionTitle: manageTitle,
            inlineActions: [
                WaitingRoomInlineAction(
                    id: "updateEvidence",
                    label: needsDocuments ? "Upload documents" : "Update evidence",
                    icon: .filePlus2,
                    tone: needsDocuments ? .primary : .standard,
                    actionKey: "update_evidence"
                )
            ] + (mailAvailable && !addressVerified ? [verifyByMailAction()] : []) + [cancelClaimAction()],
            primaryCta: viewClaim,
            secondaryCta: canOpenHome ? backToHome : backToMyHomes,
            approvalSteps: WaitingRoomApproval.steps(approval, residency: residency)
        )
    }

    /// The design's sample note, shown before the claim loads (the seeded frame).
    static let sampleNote = "Please upload a property tax bill with your name on it."

    /// More info requested · review paused: a Pantopus reviewer asked for something (Request info) and no
    /// document has answered it yet. `We need one more thing`, static warning halo, the reviewer's note
    /// (`note`, asked on `askedOn`), the timeline paused on "Under review" (current node shows
    /// `alert-circle`), the "Paused · waiting for you" pill and the upload promoted to primary. The
    /// identity checklist stays, and the dock follows `canOpenHome` as in `active`.
    static func moreInfoRequested(
        address: String = sampleAddress,
        claimRef: String = sampleClaimRef,
        submittedOn: String? = "Oct 24",
        note: String? = sampleNote,
        askedOn: String? = "Oct 26",
        residency: Bool = false,
        approval: ClaimApprovalProgressDTO? = nil,
        canOpenHome: Bool = true
    ) -> WaitingRoomContent {
        let quoted = note.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.flatMap { $0.isEmpty ? nil : $0 }
        return WaitingRoomContent(
            title: roomTitle,
            halo: StatusHalo(tone: .warning, icon: .fileWarning),
            headline: "We need one more thing",
            subcopy: "A Pantopus reviewer asked for something before they can finish your claim. " +
                "Upload it and the review continues.",
            address: address,
            claimRef: claimRef,
            reviewerNote: WaitingRoomReviewerNote(
                eyebrow: askedOn.map { "Note from Pantopus · \($0)" } ?? "Note from Pantopus",
                body: quoted.map { "\u{201C}\($0)\u{201D}" }
                    ?? "A reviewer needs another document before they can finish your claim."
            ),
            timeline: [
                StatusTimelineStage(id: "submitted", label: "Submitted", sub: submittedOn, state: .done),
                StatusTimelineStage(id: "review", label: "Under review", sub: "Action needed", state: .current),
                StatusTimelineStage(id: "approved", label: "Approved", state: .pending)
            ],
            timelinePaused: true,
            etaPill: StatusWaitingPill(
                text: "Paused · waiting for you",
                icon: .alertCircle,
                tone: .warning
            ),
            manageSectionTitle: manageTitle,
            inlineActions: [
                WaitingRoomInlineAction(
                    id: "updateEvidence",
                    label: "Upload documents",
                    icon: .filePlus2,
                    tone: .primary,
                    actionKey: "update_evidence"
                ),
                cancelClaimAction()
            ],
            primaryCta: viewClaim,
            secondaryCta: canOpenHome ? backToHome : backToMyHomes,
            approvalSteps: WaitingRoomApproval.steps(approval, residency: residency)
        )
    }
}
