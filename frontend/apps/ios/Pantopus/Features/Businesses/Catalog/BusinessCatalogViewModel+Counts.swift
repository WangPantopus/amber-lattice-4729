//
//  BusinessCatalogViewModel+Counts.swift
//  Pantopus
//
//  Counts made by hand over a week ago: "Still right", or the number there is now. And the one-tap sold-out switch.
//

import Foundation

public extension BusinessCatalogItemRow {
    enum CountAsk: Sendable, Hashable {
        /// Over a week old; when it was counted, where that is known.
        case old(String?)
        /// It matters only where orders are accepted right away.
        case undated
    }
}

extension BusinessCatalogViewModel {
    /// Sold out, or back in stock, in one tap (Wave D); with `option`, only that size or extra, and with `count` how many
    /// of that size there are now (`seen`: how many it showed).
    func setInStock(
        _ inStock: Bool,
        itemId: String,
        option: CatalogItemStockBody.Option? = nil,
        count: Int? = nil,
        seen: Int? = nil
    ) async {
        guard !changingStock.contains(itemId) else { return }
        changingStock.insert(itemId)
        defer { changingStock.remove(itemId) }
        do {
            let _: CatalogItemStockResponse = try await StorefrontAPI.send(
                StorefrontEndpoints.setInStock(
                    businessId: businessId, itemId: itemId, inStock: inStock, option: option, count: count, seen: seen
                ),
                api: client
            )
            await refresh()
        } catch let failure as StorefrontFailure {
            toast = ToastMessage(text: failure.message(or: "Couldn't change that. Try again."), kind: .error)
            // It moved meanwhile: the list is read again.
            if count != nil { await refresh() }
        } catch {}
    }

    /// The counts by size, asked in place of the item's switch. Nil once saved, else the server's words.
    func restock(_ row: BusinessCatalogItemRow, groupId: String, counts: [CatalogSizeCount]) async -> String? {
        do {
            let _: BusinessCatalogItemEnvelope = try await StorefrontAPI.send(
                BusinessCatalogEndpoints.setSizeCounts(businessId: businessId, itemId: row.id, groupId: groupId, counts: counts),
                api: client
            )
            await refresh()
            return nil
        } catch {
            await refresh()
            return (error as? StorefrontFailure)?.message(or: "Couldn't change that. Try again.") ?? "Couldn't change that. Try again."
        }
    }

    /// What the business is asked about, in the catalog's own order. Nothing while it takes no orders.
    var countsToAsk: [BusinessCatalogItemRow] {
        guard takesOrders else { return [] }
        return state.items.filter { row in
            guard row.status == .active, row.isOrderable, row.stockQuantity != nil else { return false }
            return switch row.countAsk {
            case .old: true
            case .undated: acceptsByItself
            case nil: false
            }
        }
    }

    /// Writes how many there are, unless something was sold since they looked. Then the list is read again and says the number it is.
    func keepCount(_ count: Int, of row: BusinessCatalogItemRow) async {
        guard let seen = row.stockQuantity else { return }
        if let problem = await sendCount(count, seen: seen, itemId: row.id) {
            toast = ToastMessage(text: problem, kind: .error)
        } else {
            let said = count == 0 ? "\(row.name) is marked sold out"
                : count == seen ? "\(row.name): \(count), still right" : "\(row.name): \(count) now"
            toast = ToastMessage(text: said, kind: .success)
        }
        await refresh()
    }

    /// All of the rows they looked at, each with the number it showed.
    func keepCounts(of rows: [BusinessCatalogItemRow]) async {
        var kept = 0
        for row in rows {
            guard let seen = row.stockQuantity else { continue }
            if await sendCount(seen, seen: seen, itemId: row.id) == nil { kept += 1 }
        }
        toast = kept == rows.count
            ? ToastMessage(text: kept == 1 ? "1 count is still right" : "\(kept) counts are still right", kind: .success)
            : ToastMessage(text: "\(rows.count - kept) didn\u{2019}t go through or changed meanwhile. Please look again.", kind: .error)
        await refresh()
    }

    /// Nil once it is written, else why it wasn't.
    private func sendCount(_ count: Int, seen: Int, itemId: String) async -> String? {
        guard !changingStock.contains(itemId) else { return "One moment, please." }
        changingStock.insert(itemId)
        defer { changingStock.remove(itemId) }
        do {
            let _: CatalogItemStockResponse = try await StorefrontAPI.send(
                StorefrontEndpoints.keepCount(businessId: businessId, itemId: itemId, count: count, seen: seen), api: client
            )
            return nil
        } catch let failure as StorefrontFailure {
            return failure.message(or: "Couldn't change that. Try again.")
        } catch {
            return "Couldn't change that. Try again."
        }
    }
}
