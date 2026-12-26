//
//  NavigationDrawerAccess.swift
//  Pantopus
//
//  What the person may open in the Home or Business the side menu is on,
//  read each time the menu opens, so its rows follow the web sidebar's rules
//  (`HomeSidebarNavigation`: a verified member's permissions; the business
//  workspace tabs: role, permission, Money and `business_file`). Mirrors
//  Android `NavigationDrawerAccess`.
//

import Foundation

struct NavigationDrawerAccess: Equatable {
    /// The read granted access to the Home or Business.
    var hasAccess = false
    var isOwner = false
    var permissions: Set<String> = []
    /// Home: the membership is verified (the web offers a Home's sections only then).
    var isVerified = false
    /// Business: the Money hub is on for this member (the web's `moneyHubOn`).
    var moneyHubOn = false
    /// Business: pay links and the counter QR are on for it.
    var payLinksOn = false
    /// Business: the `business_file` server switch is on for the person.
    var businessFileOn = false
    /// Business: the `business_insights_v2` server switch is on for the person.
    var insightsOn = false
    /// Business: this server keeps punch cards and lets this member read the business's (Phase C1).
    var punchCardOn = false

    /// A Home section the web sidebar shows: a verified member who may see
    /// the Home (`home.view`) and holds `permission`.
    func home(_ permission: String) -> Bool {
        hasAccess && isVerified && permissions.contains("home.view") && HomeAccessDTO.holds(permission, in: permissions)
    }

    /// A business permission as the web reads it: the owner holds every one.
    func business(_ permission: String) -> Bool {
        hasAccess && (isOwner || permissions.contains(permission))
    }

    /// Nothing may be opened: the server refused the read.
    static let refused = NavigationDrawerAccess()

    init(
        hasAccess: Bool = false,
        isOwner: Bool = false,
        permissions: Set<String> = [],
        isVerified: Bool = false,
        moneyHubOn: Bool = false,
        payLinksOn: Bool = false,
        businessFileOn: Bool = false,
        insightsOn: Bool = false,
        punchCardOn: Bool = false
    ) {
        self.hasAccess = hasAccess
        self.isOwner = isOwner
        self.permissions = permissions
        self.isVerified = isVerified
        self.moneyHubOn = moneyHubOn
        self.payLinksOn = payLinksOn
        self.businessFileOn = businessFileOn
        self.insightsOn = insightsOn
        self.punchCardOn = punchCardOn
    }

    init(home dto: HomeAccessDTO) {
        self.init(
            hasAccess: dto.hasAccess,
            isOwner: dto.isOwner,
            permissions: Set(dto.permissions),
            isVerified: dto.verificationStatus == "verified"
        )
    }

    // MARK: Reads

    /// The person's access in `context`'s Home or Business; nil for Personal,
    /// or when the read failed for a reason other than a refusal (keep what
    /// the menu showed).
    @MainActor
    static func read(for context: NavigationDrawerContext, api: APIClient = .shared) async -> NavigationDrawerAccess? {
        switch context {
        case .personal:
            return nil
        case let .home(id, _, _):
            do {
                let dto: HomeAccessDTO = try await api.request(HomeAdminEndpoints.myAccess(homeId: id))
                return NavigationDrawerAccess(home: dto)
            } catch {
                return refusal(error)
            }
        case let .business(id, _, _):
            async let money = BusinessMoneyViewModel.canView(businessId: id, client: api)
            async let insightsFlag = try? api.request(PlansEndpoints.flag("business_insights_v2"), as: FeatureFlagDTO.self)
            async let punchCard = try? api.request(LoyaltyEndpoints.program(businessId: id), as: LoyaltyOverviewDTO.self)
            // `business_file` (reused for 30 seconds, so usually at once).
            await BusinessClaimFlags.shared.refreshCurrent()
            let dto: BusinessTeamAccessDTO
            do {
                dto = try await api.request(BusinessTeamEndpoints.access(businessId: id))
            } catch {
                return refusal(error)
            }
            let moneyRead = await money
            let insights = await insightsFlag
            let punchCardRead = await punchCard
            return NavigationDrawerAccess(
                hasAccess: dto.hasAccess,
                isOwner: dto.isOwner == true,
                permissions: Set(dto.permissions),
                // A failed Money read leaves Invoices and Payments, as the web does.
                moneyHubOn: moneyRead.canView == true,
                payLinksOn: moneyRead.payLinks,
                businessFileOn: BusinessClaimFlags.shared.file,
                insightsOn: insights?.enabled == true,
                punchCardOn: punchCardRead != nil
            )
        }
    }

    /// A refused read (`403`, `404`) opens nothing; any other failure is unknown.
    private static func refusal(_ error: any Error) -> NavigationDrawerAccess? {
        switch error as? APIError {
        case .forbidden, .notFound: .refused
        default: nil
        }
    }
}
