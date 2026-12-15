//
//  BusinessStatCell.swift
//  Pantopus
//
//  One number of a business's stat strip: its rating, its jobs, its followers.
//

import Foundation

/// Tint applied to a stat cell's value (and its leading star).
public enum BusinessStatTint: Sendable, Hashable {
    /// Neutral ink — the default for counts like "Jobs done".
    case standard
    /// Amber star tint for the rating cell.
    case star
    /// Business-violet — the "New" / "On Pantopus" cell.
    case business
    /// Muted ink for an absent value ("—").
    case muted
}

/// One cell in the stat strip — rating · jobs done · followers / "New".
public struct BusinessStatCell: Sendable, Hashable, Identifiable {
    public let id: String
    public let value: String
    public let label: String
    /// Renders a leading star glyph (filled for `.star`, outline for `.muted`).
    public let leadingStar: Bool
    public let tint: BusinessStatTint

    public init(
        id: String,
        value: String,
        label: String,
        leadingStar: Bool = false,
        tint: BusinessStatTint = .standard
    ) {
        self.id = id
        self.value = value
        self.label = label
        self.leadingStar = leadingStar
        self.tint = tint
    }
}

public extension BusinessStatCell {
    /// "1.2K" over Followers.
    static func followers(_ count: Int) -> BusinessStatCell {
        let value = count >= 1000
            ? String(format: "%.1fK", Double(count) / 1000).replacingOccurrences(of: ".0K", with: "K")
            : "\(count)"
        return BusinessStatCell(id: "followers", value: value, label: "Followers")
    }
}
