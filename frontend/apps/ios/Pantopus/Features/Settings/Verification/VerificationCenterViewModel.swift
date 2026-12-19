//
//  VerificationCenterViewModel.swift
//  Pantopus
//
//  P8 / T6.2c — Settings → Verification sub-route. Read-only status
//  grid for the verification anchors: Email · Phone · Photo ID.
//  Renders today's `user.verified` flag via the Identity Center
//  endpoint and offers a Resend CTA for unverified email
//  (`POST /api/users/resend-verification`). The phone is verified
//  here with a six-digit code (Phase C1), where the server can.
//

import Foundation
import Observation

@Observable
@MainActor
public final class VerificationCenterViewModel: GroupedListDataSource {
    public var title: String {
        "Verification"
    }

    public var footerCaption: String? {
        "People with a verified home can find you in search and reach you with confidence."
    }

    public private(set) var state: GroupedListState = .loading

    private let onOpenClaims: @MainActor () -> Void
    private let api: APIClient
    private let auth: AuthManager
    private var emailVerified: Bool = false
    private var emailAddress: String?
    private var isSendingVerification: Bool = false
    private var lastResendStatus: ResendStatus = .idle
    /// The account's phone number; nil from a server that can't verify one, which draws no row for it.
    private var phone: AccountPhoneDTO?
    /// "Verify your phone", while it is open.
    var verifyingPhone: PhoneVerificationModel?

    enum ResendStatus: Equatable {
        case idle
        case sending
        case sent
        case failed(message: String)
    }

    init(api: APIClient = .shared, auth: AuthManager = .shared, onOpenClaims: @escaping @MainActor () -> Void = {}) {
        self.onOpenClaims = onOpenClaims
        self.api = api
        self.auth = auth
    }

    public func load() async {
        state = .loading
        if case let .signedIn(user) = auth.state {
            emailAddress = user.email
        }
        do {
            let response: IdentityCenterResponse = try await api.request(IdentityCenterEndpoints.overview)
            emailVerified = response.privateAccount?.verified ?? false
            rebuild()
        } catch {
            // Without identity-center, fall back to false. The user can
            // still trigger Resend.
            emailVerified = false
            rebuild()
        }
    }

    public func tapRow(_ rowId: String) async {
        switch rowId {
        case "photoid.status":
            onOpenClaims()
        case "email.resend":
            await resendVerification()
        case "phone.verify":
            // One that is proven makes way for another; one that isn't is where to start from.
            verifyingPhone = PhoneVerificationModel(number: phone?.isVerified == true ? nil : phone?.number, api: api) { [weak self] in
                self?.verifyingPhone = nil
                Task { await self?.loadPhone() }
            }
        default:
            break
        }
    }

    public func toggleRow(_: String, isOn _: Bool) async {}
    public func selectRadio(_: String) async {}
    public func setSlider(_: String, index _: Int) async {}

    /// Where the phone number stands, read apart from the rest: the screen doesn't wait for it.
    func loadPhone() async {
        let profile = try? await ScreenStore.store(for: api).load(
            UsersEndpoints.profile(), as: ProfileResponse.self, kind: .you, topics: [ScreenTopic.profileMe], force: true
        )
        guard let profile else { return }
        // A server that can't send codes now has nothing to offer here, beyond a number already proven.
        phone = profile.value.phone.flatMap { $0.canVerify || $0.isVerified ? $0 : nil }
        if case .loaded = state { rebuild() }
    }

    private func phoneGroup(_ phone: AccountPhoneDTO) -> GroupedListGroup {
        let status = GroupedListRow(
            id: "phone.status",
            label: "Phone",
            subtext: phone.maskedPhone ?? "No number on your account",
            control: .chipStatus(
                label: phone.isVerified ? "Verified" : "Unverified",
                tone: phone.isVerified ? .success : .warning,
                includesChevron: false
            )
        )
        let action = GroupedListRow(
            id: "phone.verify",
            label: phone.isVerified ? "Use another number" : "Verify your phone (30 sec)",
            control: .chevron
        )
        return GroupedListGroup(
            id: "phone",
            overline: "Phone",
            helper: "With a verified phone you can order ahead and pay at pickup.",
            rows: phone.canVerify ? [status, action] : [status]
        )
    }

    private func resendVerification() async {
        guard let email = emailAddress, !email.isEmpty, !isSendingVerification else { return }
        isSendingVerification = true
        lastResendStatus = .sending
        rebuild()
        defer {
            isSendingVerification = false
            rebuild()
        }
        do {
            _ = try await api.request(AuthMethodsEndpoints.resendVerification(.init(email: email)))
            lastResendStatus = .sent
        } catch {
            lastResendStatus = .failed(message: "Couldn't send the verification email.")
        }
    }

    private func rebuild() {
        let emailControl: RowControl
        let emailSubtext: String?
        if emailVerified {
            emailControl = .chipStatus(label: "Verified", tone: .success, includesChevron: false)
            emailSubtext = emailAddress
        } else {
            emailControl = .chipStatus(label: "Unverified", tone: .warning, includesChevron: false)
            emailSubtext = emailAddress
        }
        let emailRow = GroupedListRow(
            id: "email.status",
            label: "Email",
            subtext: emailSubtext,
            control: emailControl
        )
        let resendLabel = switch lastResendStatus {
        case .idle: "Resend verification email"
        case .sending: "Sending…"
        case .sent: "Requested — check your inbox"
        case .failed: "Try again"
        }
        let emailGroup: GroupedListGroup
        if emailVerified {
            emailGroup = GroupedListGroup(id: "email", overline: "Email", rows: [emailRow])
        } else {
            let resendRow = GroupedListRow(
                id: "email.resend",
                label: resendLabel,
                subtext: {
                    if case let .failed(message) = lastResendStatus { return message }
                    return nil
                }(),
                control: .chevron
            )
            emailGroup = GroupedListGroup(
                id: "email",
                overline: "Email",
                helper: "Verify your email to unlock posting and trust signals.",
                rows: [emailRow, resendRow]
            )
        }

        let idGroup = GroupedListGroup(
            id: "photoid",
            overline: "Photo ID",
            rows: [
                GroupedListRow(
                    id: "photoid.status",
                    label: "Government-issued ID",
                    subtext: "Open My Homes to continue identity verification for your ownership claim.",
                    control: .chevron
                )
            ]
        )
        state = .loaded([emailGroup, phone.map(phoneGroup), idGroup].compactMap { $0 })
    }
}
