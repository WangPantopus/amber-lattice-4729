//
//  BusinessCatalogRights.swift
//  Pantopus
//
//  What the person may do with a business's catalog, as the server answers (`backend/routes/businesses.js`,
//  `businessCatalogImport.js`, `businessPosSync.js`, `businessOrders.js`): items are added, changed, put in order and
//  imported with `catalog.edit`; categories, archiving and connecting a register take `catalog.manage`; sold out and
//  back in stock also work for whoever runs the orders. What they may not do isn't drawn (NAV-5).
//

import Foundation

struct BusinessCatalogRights: Equatable {
    var edits = true
    var manages = true
    var changesStock = true
}

extension BusinessCatalogRights {
    init(_ access: NavigationDrawerAccess?) {
        edits = access?.business("catalog.edit") == true
        manages = access?.business("catalog.manage") == true
        changesStock = edits || access?.business("orders.manage") == true
    }
}

extension BusinessCatalogRights {
    /// May this person change the services and packages of `owner`? Everyone on a business's team sees them; changing
    /// them takes `catalog.edit` (`schedulingShared.js`; lead, L50). Asked beside the list, which never waits for it.
    /// Nil closes nothing: a person's or a home's own list, a read that failed, or one that was refused (a business
    /// signed in with its own account is, and may change everything).
    static func mayEditServices(of owner: SchedulingOwner, client: SchedulingClient) async -> Bool? {
        guard case let .business(id) = owner,
              let access = try? await client.request(BusinessTeamEndpoints.access(businessId: id), as: BusinessTeamAccessDTO.self)
        else { return nil }
        return access.isOwner == true || access.permissions.contains("catalog.edit")
    }

    /// May this person change the items of the business? For a screen that isn't told (Orders). A read that failed is a no:
    /// the words then say whom to ask.
    static func mayEditItems(of businessId: String, client: APIClient = .shared) async -> Bool {
        let access: BusinessTeamAccessDTO? = try? await client.request(BusinessTeamEndpoints.access(businessId: businessId))
        return access?.isOwner == true || access?.permissions.contains("catalog.edit") == true
    }

    /// What a form of `owner`'s says when the server refused its save for the person's role (L45): "services" or
    /// "packages". Nil for every other answer, which keeps its own words.
    static func refusal(_ error: SchedulingError, of owner: SchedulingOwner, what: String) -> String? {
        guard case .business = owner, case let .forbidden(code, _) = error, code != "SCHEDULING_UNAVAILABLE" else { return nil }
        return "Your role can't change \(what). Ask the owner."
    }
}
