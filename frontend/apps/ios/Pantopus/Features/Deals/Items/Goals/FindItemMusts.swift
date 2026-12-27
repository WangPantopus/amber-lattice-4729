//
//  FindItemMusts.swift
//  Pantopus
//
//  What a search must have, as it is typed (`docs/product/deal-agent/07-items-contract.md`, section 7), and what its rows say.
//

import Foundation

extension FindItemModel {
    static func typed(_ musts: [ItemMust]) -> [String: String] {
        var typed: [String: String] = [:]
        for must in musts {
            if let value = must.value { typed[must.key] = value }
            if let min = must.min { typed[must.key] = "\(min)" }
            guard let max = must.max else { continue }
            for (side, value) in zip(ListingItemModel.Side.allCases, [max.wide, max.deep, max.tall]) {
                if let value { typed["\(must.key).\(side.rawValue)"] = value.formatted(.number.grouping(.never)) }
            }
        }
        return typed
    }

    /// 5 PM so many days from now, at their home.
    func evening(_ days: Int) -> Date {
        let calendar = DealTimes.calendar(zone)
        let day = calendar.date(byAdding: .day, value: days, to: Date()) ?? Date()
        return calendar.date(bySettingHour: 17, minute: 0, second: 0, of: day) ?? day
    }

    /// "Within 10 miles, by Sat · 5 PM".
    var goalLine: String {
        let by = DealTimes.date(terms.by).map { "by \(DealTimes.moment($0, zone: zone))" }
        return ["Within \(FindWorkModel.miles(terms.radiusMiles ?? 10))", by].compactMap(\.self).joined(separator: ", ")
    }

    /// Whether sellers are asked, as the server read it.
    var asks: Bool {
        get { terms.ask ?? reader.seen?.terms.ask ?? false }
        set { terms.ask = newValue }
    }

    var kindText: String {
        list?.kinds.first { $0.kind == kind }?.label ?? category.flatMap(ListingCategory.init(rawValue:))?.label ?? "Any"
    }

    /// The category and kind whose list is needed.
    var neededList: String? {
        category.map { "\($0)|\(kind ?? "")" }
    }
}
