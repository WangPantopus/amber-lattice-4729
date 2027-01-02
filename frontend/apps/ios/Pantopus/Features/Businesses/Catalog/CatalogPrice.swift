//
//  CatalogPrice.swift
//  Pantopus
//
//  A catalog price as it is typed and saved.
//

import Foundation

/// A catalog price as the owner types it: dollars, saved as cents. Shared by the catalog editor and the
/// claim flow's starter services, so both read "15" or "15.50" the same way.
public enum CatalogPrice {
    /// The most a price may be: the `price_cents` column is a PostgreSQL integer.
    static let maxCents = Int(Int32.max)

    /// `1500` → `"15"`, `1550` → `"15.50"`: what the owner sees in the box.
    public static func dollarsText(_ cents: Int) -> String {
        cents % 100 == 0
            ? String(cents / 100)
            : String(format: "%d.%02d", cents / 100, cents % 100)
    }

    /// `"15"`, `"$15.50"` or `"1,200"` → cents; nil when empty or not an amount.
    public static func cents(_ typed: String) -> Int? {
        var cleaned = typed.trimmingCharacters(in: .whitespacesAndNewlines)
        if cleaned.hasPrefix("$") { cleaned = String(cleaned.dropFirst()).trimmingCharacters(in: .whitespaces) }
        let pattern = #"^(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)?(?:\.[0-9]{1,2})?$"#
        guard !cleaned.isEmpty, cleaned != ".", cleaned.range(of: pattern, options: .regularExpression) != nil
        else { return nil }
        let parts = cleaned.replacingOccurrences(of: ",", with: "").split(separator: ".", omittingEmptySubsequences: false)
        let wholeText = parts.first.map(String.init) ?? ""
        guard wholeText.count <= 8 else { return nil }
        let dollars = Int(wholeText.isEmpty ? "0" : wholeText) ?? 0
        let fraction = parts.count == 2 ? String(parts[1]) : ""
        let cents = dollars * 100 + (Int(fraction.padding(toLength: 2, withPad: "0", startingAt: 0)) ?? 0)
        return cents <= maxCents ? cents : nil
    }

    /// The sentence a price box shows when what's typed isn't an amount; nil when it's empty or fine.
    static func error(_ typed: String, label: String) -> String? {
        guard !typed.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        guard cents(typed) == nil else { return nil }
        return label == "price"
            ? "Enter the price in dollars, like 15 or 15.50."
            : "Enter the \(label) in dollars, like 20 or 20.50."
    }
}
