//
//  WaitingRoomViewModel.swift
//  Pantopus
//
//  Backs the A18.4 persistent waiting room. Loads the caller's pending
//  ownership claim for `homeId` from `GET /api/homes/my-ownership-claims`
//  and projects it into `WaitingRoomContent`. Actions surface navigation
//  intents via `pendingNav` for the host to handle.
//

// swiftlint:disable file_length

import Foundation
import Logging
import Observation

/// Which canonical frame the room opens on (seed / query param).
public enum WaitingRoomState: String, Sendable, Hashable {
    case active
    case moreInfoRequested
}

/// Navigation intents surfaced to the host.
public enum WaitingRoomNav: Sendable, Hashable {
    case notifications
    case backToHome(homeId: String)
    /// "Back to My homes": the claim gives no way into this Home yet.
    case myHomes(homeId: String)
    /// The back arrow while the claim gives no way into this Home yet: the
    /// screen the room was opened from, past that Home's own screen (a link
    /// puts it underneath, and they can't open it).
    case leave(homeId: String)
    case viewClaim(claimId: String)
    case updateEvidence(homeId: String, claimId: String)
    case cancelClaim(homeId: String)

    // MARK: Verification Center intents

    /// A12.7 postcard screen — "Enter verification code" / "Verify with
    /// a mailed code".
    case verifyPostcard(homeId: String)
    /// Residency-evidence wizard — "Upload proof".
    case uploadProof(homeId: String)
    /// A12 landlord-verification wizard.
    case landlordVerification(homeId: String)
    /// Where a declined request stands: Pantopus's review, or what the person can do next.
    case residencyStatus(homeId: String)
    /// "This isn't my home" — the existing Leave home confirm, which
    /// owns `POST /api/homes/:id/move-out`.
    case leaveHome(homeId: String)
    /// "Request help" — Help Center.
    case requestHelp
}

@Observable
@MainActor
public final class WaitingRoomViewModel {
    public let homeId: String
    public private(set) var content: WaitingRoomContent
    public private(set) var phase: WaitingRoomPhase = .loading
    public private(set) var leavesToMyHomes = false
    public private(set) var pendingNav: WaitingRoomNav?
    /// The approval checklist action in flight (its button reads "Opening…").
    public private(set) var approvalBusyKey: String?
    /// Why the last identity check action couldn't go ahead, shown on the checklist.
    public private(set) var approvalNotice: String?
    /// VERIFY2: where the person stands as the owner; nil while the newer screens are off, and for a renter's document.
    private(set) var owner: HomeOwnerProgress?
    /// The room asked for half a minute and the check still ran: "Check again" asks once more.
    private var stoppedAsking = false
    /// Stripe or the county record is being read: the room looks again by itself (`followOwnerCheck`).
    var ownerIsChecking: Bool {
        owner?.isChecking == true && content.ownerCard != nil
    }

    /// The only masked status `GET /api/homes/my-ownership-claims` returns
    /// while a claim is still in flight — every other value it can return
    /// (`approved` / `rejected` / `revoked`) is terminal.
    private static let underReviewStatus = "under_review"
    /// Terminal statuses that mean the claimant won. `maskClaimState`
    /// (`backend/routes/homeOwnership.js:2107`) emits `approved`; the extra
    /// synonyms mirror `MyClaimsListViewModel.statusText`.
    private static let approvedStatuses: Set<String> = ["approved", "verified", "complete"]
    /// Claim reference shown in the waiting room = first 8 chars of the id.
    private static let claimRefLength = 8

    private var claimId: String?
    /// The claim is a renter's residency document (`claim_type` "resident").
    private var claimIsResidency = false
    private let api: APIClient
    private let authority: HomeDashboardAccess
    /// Opens Stripe's identity check page in an in-app browser.
    private let webPresenter: ConnectWebPresenting
    private let logger = Logger(label: "app.pantopus.ios.WaitingRoom")

    init(
        homeId: String,
        state: WaitingRoomState = .active,
        content: WaitingRoomContent? = nil,
        api: APIClient = .shared,
        webPresenter: ConnectWebPresenting? = nil
    ) {
        self.homeId = homeId
        self.api = api
        self.webPresenter = webPresenter ?? ConnectWebPresenter()
        authority = HomeDashboardAccess(homeId: homeId, api: api)
        self.content = content ?? Self.content(for: state)
    }

    static func content(for state: WaitingRoomState) -> WaitingRoomContent {
        switch state {
        case .active: .active()
        case .moreInfoRequested: .moreInfoRequested()
        }
    }

    public func consumeNav() {
        pendingNav = nil
    }

    public func refresh() async {
        do {
            let claimsResponse: MyOwnershipClaimsResponse = try await api.request(
                HomesEndpoints.myOwnershipClaims()
            )
            guard let claim = claimsResponse.claims.first(where: { $0.homeId == homeId }) else {
                claimId = nil
                claimIsResidency = false
                try await applyVerificationFallback(refused: claimsResponse.refused?.first { $0.homeId == homeId })
                return
            }
            claimId = claim.id
            claimIsResidency = claim.claimType == "resident"
            guard claim.status == Self.underReviewStatus else {
                if Self.approvedStatuses.contains(claim.status) {
                    leavesToMyHomes = false
                    // A18.2 "You're the owner" (a verified resident for a
                    // residency document). Dates come straight off the
                    // claim row — never the design's sample dates.
                    let approvedAddress = await homeContext(claimed: claim.home).address
                    let approvedContent = StatusWaitingContent.claimSubmitted(
                        homeName: approvedAddress,
                        approved: true,
                        submittedOn: Self.dayCaption(claim.createdAt),
                        decidedOn: Self.dayCaption(claim.updatedAt),
                        residency: claimIsResidency
                    )
                    phase = .approved(approvedContent)
                    return
                }
                let canOpen = await opensHomeScreen()
                leavesToMyHomes = !canOpen
                let notice: WaitingRoomNotice = claimIsResidency ? .residencyClaimDecided : .claimDecided
                phase = .notice(leavesToMyHomes ? notice.leavingToMyHomes() : notice)
                return
            }
            let ref = String(claim.id.prefix(Self.claimRefLength)).uppercased()

            async let ownerRead = ownerCheck(of: claim)
            let home = await homeContext(claimed: claim.home)
            let canOpenHome = await opensHomeScreen()
            leavesToMyHomes = !canOpenHome

            if await showOwner(ownerRead, of: claim, address: home.address, claimRef: ref, canOpenHome: canOpenHome) { return }

            // A Pantopus reviewer's open request (Request info) shows with their note; the
            // seeded frame only fills the room until the claim loads.
            content =
                if let request = claim.openInfoRequest {
                    .moreInfoRequested(
                        address: home.address,
                        claimRef: ref,
                        submittedOn: Self.dayCaption(claim.createdAt),
                        note: request.note,
                        askedOn: Self.dayCaption(request.requestedAt),
                        residency: claimIsResidency,
                        approval: claim.approval,
                        canOpenHome: canOpenHome
                    )
                } else {
                    await .active(
                        address: home.address,
                        claimRef: ref,
                        submittedOn: Self.dayCaption(claim.createdAt),
                        reviewCaption: nil,
                        needsDocuments: claim.approval.map { $0.proof == "missing" } ?? (claim.hasEvidence == false),
                        addressVerified: home.addressVerified,
                        mailAvailable: verificationOptions()?.mailAvailable == true,
                        residency: claimIsResidency,
                        approval: claim.approval,
                        canOpenHome: canOpenHome
                    )
                }
            phase = .loaded
        } catch {
            logger.warning("waitingRoom.load failed: \(error.localizedDescription)")
            // The room re-checks on return, on foreground and on the claim's change signal; a failed re-check
            // (coming back offline) keeps the status it showed rather than swapping it for an error.
            guard !showsStatus else { return }
            leavesToMyHomes = false
            phase = .notice(.loadFailed)
        }
    }

    /// Whether the room shows a claim status that a failed re-check leaves in place.
    private var showsStatus: Bool {
        switch phase {
        case .loading: false
        case let .notice(notice): notice != .loadFailed
        case .loaded, .verification, .approved: true
        }
    }

    /// Pending residents have denied Home access with a safe verification context.
    private func applyVerificationFallback(refused: RefusedClaimDTO?) async throws {
        let access = try await authority.read()
        leavesToMyHomes = access.verificationKind == nil && access.access == nil
        if leavesToMyHomes || access.verificationKind == "residency",
           let progress = await PersonalHomeResidencyProgress.turnedDown(homeId: homeId, api: api) {
            phase = .verification(.turnedDown(progress))
            return
        }
        guard access.verificationKind != nil else {
            let notice = leavesToMyHomes ? refused.map(WaitingRoomNotice.refused) ?? .noClaim.leavingToMyHomes() : .noClaim
            phase = .notice(notice)
            return
        }
        let options = await verificationOptions()
        phase = .verification(
            HomeVerificationContent.make(
                status: HomeVerificationStatus.from(raw: access.verificationStatus),
                offersLandlord: options?.offersLandlordConfirmation == true,
                mailAvailable: options?.mailAvailable == true
            )
        )
    }

    /// Whether the Home's own screen has something for this person: shared
    /// access, or their own verification step there (the server's answer for
    /// that screen). A claim on a Home someone else added gives neither until
    /// it's approved. An unreadable answer keeps "Back to home".
    private func opensHomeScreen() async -> Bool {
        guard let access = try? await authority.read() else { return true }
        return access.access != nil || access.verificationKind != nil
    }

    private func verificationOptions() async -> TenantHomeStatusResponse? {
        guard let status: TenantHomeStatusResponse = try? await api.request(
            TenantEndpoints.homeStatus(homeId: homeId)
        ), status.matches(homeId: homeId) else { return nil }
        return status
    }

    /// Route one Verification Center action card. Keys are declared on
    /// `HomeVerificationContent.ActionKey`.
    public func handleVerificationAction(_ action: HomeVerificationAction) {
        switch action.actionKey {
        case HomeVerificationContent.ActionKey.enterCode,
             HomeVerificationContent.ActionKey.requestMailedCode:
            pendingNav = .verifyPostcard(homeId: homeId)
        case HomeVerificationContent.ActionKey.uploadProof:
            pendingNav = .uploadProof(homeId: homeId)
        case HomeVerificationContent.ActionKey.landlordVerification:
            pendingNav = .landlordVerification(homeId: homeId)
        case HomeVerificationContent.ActionKey.residencyStatus:
            pendingNav = .residencyStatus(homeId: homeId)
        case HomeVerificationContent.ActionKey.moveOut:
            pendingNav = .leaveHome(homeId: homeId)
        case HomeVerificationContent.ActionKey.requestHelp:
            pendingNav = .requestHelp
        default:
            log("verification.\(action.actionKey)")
        }
    }

    /// Best-effort street address for this home, and whether the person has
    /// verified their address there. A pending claimant can't read the Home
    /// yet, so their own claim's address comes next; the generic "Your home"
    /// label is the last resort, never an invented one.
    private func homeContext(claimed: OwnershipClaimDTO.ClaimedHome? = nil) async -> (address: String, addressVerified: Bool) {
        guard let detail: HomeDetailResponse = try? await api.request(HomesEndpoints.detail(homeId: homeId)) else {
            let claimedLine = [claimed?.address, claimed?.city, claimed?.state]
                .compactMap { $0 }
                .joined(separator: " · ")
            return (claimedLine.isEmpty ? "Your home" : claimedLine, false)
        }
        let home = detail.home.base
        let joined = [home.address, home.city, home.state]
            .compactMap { $0 }
            .joined(separator: " · ")
        // Household-verified members (an invitation) and claims can still verify the address by mail.
        let verified = detail.home.residencyStatus == "verified"
            && !["household", "claim"].contains(detail.home.residencySource ?? "")
        return (joined.isEmpty ? "Your home" : joined, verified)
    }

    /// "Oct 14"-style caption for an ISO-8601 backend timestamp. Returns nil
    /// when the string doesn't parse so the caller omits the caption instead
    /// of printing a placeholder.
    static func dayCaption(_ iso: String) -> String? {
        let fractional = ISO8601DateFormatter()
        fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        guard let date = fractional.date(from: iso) ?? ISO8601DateFormatter().date(from: iso) else {
            return nil
        }
        let formatter = DateFormatter()
        formatter.dateFormat = "MMM d"
        return formatter.string(from: date)
    }

    public func openNotifications() {
        pendingNav = .notifications
    }

    public func leaveToMyHomes() {
        pendingNav = .myHomes(homeId: homeId)
    }

    /// The back arrow while the claim gives no way into this Home: back to
    /// where the room was opened from, never onto the Home's own screen.
    public func leaveWithoutHome() {
        pendingNav = .leave(homeId: homeId)
    }

    /// A checklist button: confirm identity (Stripe's page in an in-app browser) or upload a document.
    public func handleApprovalAction(_ key: String) async {
        switch key {
        case WaitingRoomApproval.uploadDocumentKey:
            handleInlineAction(WaitingRoomInlineAction(
                id: "updateEvidence", label: "", icon: .filePlus2, tone: .primary, actionKey: "update_evidence"
            ))
        case WaitingRoomApproval.confirmIdentityKey:
            await confirmIdentity()
        case WaitingRoomOwnerCard.checkAgainKey:
            guard approvalBusyKey == nil else { return }
            approvalBusyKey = key
            stoppedAsking = false
            await refresh()
            approvalBusyKey = nil
            await followOwnerCheck()
        default:
            log("approval.\(key)")
        }
    }

    public func handleInlineAction(_ action: WaitingRoomInlineAction) {
        switch action.actionKey {
        case "update_evidence":
            // A residency document is updated in the residency document flow, never the ownership one.
            if claimIsResidency {
                pendingNav = .uploadProof(homeId: homeId)
            } else if let claimId {
                pendingNav = .updateEvidence(homeId: homeId, claimId: claimId)
            }
        case "cancel_claim":
            pendingNav = .cancelClaim(homeId: homeId)
        case "verify_postcard":
            pendingNav = .verifyPostcard(homeId: homeId)
        default:
            log("inline.\(action.actionKey)")
        }
    }

    public func handlePrimary(_ cta: StatusCTA) {
        switch cta.actionKey {
        case "view_claim":
            if let claimId {
                pendingNav = .viewClaim(claimId: claimId)
            }
        // A18.2 approved frame's primary CTA ("Open your home").
        case "open_home":
            pendingNav = .backToHome(homeId: homeId)
        default:
            log("dock.\(cta.actionKey)")
        }
    }

    func openMyHomes() {
        pendingNav = .myHomes(homeId: homeId)
    }

    public func handleSecondary(_ cta: StatusCTA) {
        switch cta.actionKey {
        case "back_to_home":
            pendingNav = .backToHome(homeId: homeId)
        case "my_homes":
            openMyHomes()
        // A18.2 approved frame's ghost CTA ("View claim").
        case "view_claim":
            if let claimId {
                pendingNav = .viewClaim(claimId: claimId)
            }
        default:
            log("dock.\(cta.actionKey)")
        }
    }

    private func log(_ action: String) {
        logger.info("waitingRoom.action", metadata: [
            "homeId": .string(homeId),
            "action": .string(action)
        ])
    }
}

// MARK: - The identity check

extension WaitingRoomViewModel {
    /// Starts (or continues) the Stripe Identity check approval needs, opens Stripe's page, and
    /// reads the result when the person comes back. While Stripe is still checking, it looks
    /// again a few times so the answer shows without leaving the room.
    private func confirmIdentity() async {
        guard let claimId, approvalBusyKey == nil else { return }
        approvalBusyKey = WaitingRoomApproval.confirmIdentityKey
        approvalNotice = nil
        do {
            let started: ClaimIdentityCheckStartResponse = try await api.request(
                HomesEndpoints.startClaimIdentityCheck(homeId: homeId, claimId: claimId)
            )
            if let url = StripeIdentityPage.url(started.verificationUrl) {
                approvalBusyKey = nil
                await webPresenter.present(url: url)
            }
        } catch {
            approvalNotice = Self.identityFailureMessage(error)
        }
        approvalBusyKey = nil
        // An owner confirming with their ID (VERIFY2): the room follows the check itself.
        if content.ownerCard != nil {
            await refresh()
            return
        }
        for round in 0..<7 {
            if round > 0 { try? await Task.sleep(for: .seconds(10)) }
            let checked: ClaimIdentityCheckResponse? = try? await api.request(
                HomesEndpoints.claimIdentityCheck(homeId: homeId, claimId: claimId)
            )
            await refresh()
            guard checked?.approval?.identity == "processing", self.claimId == claimId else { break }
        }
    }

    /// The server's own words for a refused identity check (it never names another person).
    static func identityFailureMessage(_ error: Error) -> String {
        switch error {
        case let APIError.clientError(_, message?) where !message.isEmpty:
            return message
        case let APIError.server(_, body):
            if let data = body.data(using: .utf8),
               let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
               let message = json["error"] as? String, !message.isEmpty {
                return message
            }
        default:
            break
        }
        return "Your identity check couldn\u{2019}t start. Please try again."
    }
}

// MARK: - An owner confirming with their ID (VERIFY2)

extension WaitingRoomViewModel {
    private struct OwnerCheck {
        let owner: HomeOwnerProgress
        let approval: ClaimApprovalProgressDTO?
    }

    /// Where an ownership claim stands (VERIFY2). While the ID or the county record is still open, the claim's own check
    /// is read too: it asks Stripe again. Nil while the newer screens are off, which leaves the room as it was.
    private func ownerCheck(of claim: OwnershipClaimDTO) async -> OwnerCheck? {
        guard let owner = claim.owner, await HomeVerifyOptionsStore.shared.load(homeId: homeId)?.isV2 == true else { return nil }
        guard owner.isChecking || owner.state == .idNeeded else { return OwnerCheck(owner: owner, approval: nil) }
        let checked: ClaimIdentityCheckResponse? = try? await api.request(
            HomesEndpoints.claimIdentityCheck(homeId: homeId, claimId: claim.id)
        )
        return OwnerCheck(owner: checked?.owner ?? owner, approval: checked?.approval)
    }

    /// While Stripe or the county record is being read, asks again every three seconds for up to half a minute, then
    /// reads the room once the answer is in.
    func followOwnerCheck() async {
        guard let claimId, ownerIsChecking else { return }
        for _ in 0..<10 {
            try? await Task.sleep(for: .seconds(3))
            guard !Task.isCancelled, self.claimId == claimId else { return }
            let checked: ClaimIdentityCheckResponse? = try? await api.request(
                HomesEndpoints.claimIdentityCheck(homeId: homeId, claimId: claimId)
            )
            guard let answer = checked?.owner, !answer.isChecking else { continue }
            await refresh()
            return
        }
        stoppedAsking = true
        await refresh()
    }

    /// Draws the owner's room, unless a reviewer asked for something: that comes first. False keeps the claim's room.
    private func showOwner(
        _ answer: OwnerCheck?,
        of claim: OwnershipClaimDTO,
        address: String,
        claimRef: String,
        canOpenHome: Bool
    ) -> Bool {
        owner = answer?.owner
        if owner?.isChecking != true { stoppedAsking = false }
        guard claim.openInfoRequest == nil, let answer, let room = WaitingRoomContent.owner(
            answer.owner,
            approval: answer.approval ?? claim.approval,
            address: address,
            claimRef: claimRef,
            canOpenHome: canOpenHome,
            stoppedAsking: stoppedAsking
        ) else { return false }
        content = room
        phase = .loaded
        return true
    }
}
