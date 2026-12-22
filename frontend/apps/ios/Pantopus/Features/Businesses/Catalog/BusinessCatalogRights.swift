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
