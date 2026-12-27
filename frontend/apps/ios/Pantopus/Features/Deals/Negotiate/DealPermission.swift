//
//  DealPermission.swift
//  Pantopus
//
//  How someone lets Pantopus do more for them (`docs/product/deal-agent/06-six-screens.html`, 23 and 24): the ways to be helped,
//  and what it may do and never does, whole, above the button that allows it. The lists are the server's, for what is on the
//  screen, and only the reading that was shown can be turned on.
//

import SwiftUI

/// What was read back for the terms on the screen.
struct DealPermission: Equatable {
    let allowed: [String]
    let never: [String]
    let othersSee: String?
    let endsLine: String?
    /// Three check marks: a summary for the person, no part of the permission.
    let gets: [String]
    /// What the closed row for the rest says.
    let adjustLine: String?

    init(_ seen: DealPreviewResponse<some Decodable & Sendable & Hashable>) {
        allowed = seen.allowed ?? []
        never = seen.never ?? []
        othersSee = seen.othersSee
        endsLine = seen.endsLine
        gets = seen.get ?? []
        adjustLine = seen.adjustLine
    }

    var read: DealReadPermission {
        DealReadPermission(allowed: allowed, never: never, othersSee: othersSee)
    }

    /// Nothing else would be allowed than what was read.
    func isSame(as other: DealPermission) -> Bool {
        read == other.read
    }
}

/// The three lists somebody said yes to, word for word. Kept with a draft's private instructions, on this phone alone.
public struct DealReadPermission: Codable, Sendable, Hashable {
    let allowed: [String]
    let never: [String]
    let othersSee: String?
}

/// One of the ways to be helped, as the sheet shows it.
struct DealLevelChoice: Identifiable, Equatable {
    let id: DealLevel
    let title: String
    let line: String
    /// One that can't be chosen says why, in gray.
    let isOffered: Bool
    /// What has to be allowed on a page of its own after the sheet.
    var then: String?
    /// It takes a verified home and a verified identity: a card with the way there stands in its place.
    var needsVerified: NeedsVerified?

    /// As the server words it for a poster, for a sheet that opens with it chosen and has no answer yet.
    static let negotiate = DealLevelChoice(
        id: .negotiate,
        title: "Negotiate for me",
        line: "I ask and send proposals. You approve the hire.",
        isOffered: true
    )

    /// A poster's third, for the same.
    static let reserve = DealLevelChoice(
        id: .handle,
        title: "Handle everything",
        line: "I reserve one helper within your rules. You pay to book.",
        isOffered: true
    )

    /// A seller's third, where the server offers it in its older place beside the levels.
    static let handle = DealLevelChoice(
        id: .handle,
        title: "Handle everything",
        line: "I automatically accept one offer within your rules. The buyer still pays.",
        isOffered: true
    )

    /// The server's; one that isn't offered and has no reason isn't shown at all. `handles`: this sheet has the rows for the third.
    static func from(_ levels: [DealLevelDTO]?, handles: Bool = false) -> [DealLevelChoice] {
        (levels ?? []).compactMap { level in
            guard let id = DealLevel(rawValue: level.id), level.offered || level.why != nil, id != .handle || handles else { return nil }
            let line = [level.line, level.also].compactMap(\.self).joined(separator: " ")
            return DealLevelChoice(
                id: id,
                title: level.title,
                line: level.offered ? line : level.why ?? "",
                isOffered: level.offered,
                then: level.asksForHold ? level.then?.line : nil,
                needsVerified: level.offered ? nil : level.blocked
            )
        }
    }
}

struct DealLevels: View {
    let choices: [DealLevelChoice]
    let chosen: DealLevel
    let identifier: String
    /// Where the notice of a check that is decided leads back to.
    var verifyBack: IdentityCheckBack?
    /// Something may be verified now.
    var onVerified: @MainActor () async -> Void = {}
    let onChoose: (DealLevel) -> Void

    var body: some View {
        VStack(spacing: Spacing.s3) {
            ForEach(choices) { choice in
                if let blocked = choice.needsVerified {
                    NeedsVerifiedCard(title: choice.title, blocked: blocked, back: verifyBack, onChange: onVerified)
                } else {
                    DealCard(
                        title: choice.title,
                        line: choice.line,
                        isChosen: choice.id == chosen,
                        identifier: "\(identifier).level.\(choice.id.rawValue)",
                        action: choice.isOffered ? { onChoose(choice.id) } : nil
                    )
                    .opacity(choice.isOffered ? 1 : 0.55)
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("\(identifier).levels")
    }
}

/// "What you allow", what never happens, and what the others see.
struct DealPermissionLists: View {
    let words: DealPermission

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            DealOverline(text: "What you allow")
            DealMarkedList(lines: words.allowed, isNo: false)
            DealOverline(text: "Never")
            DealMarkedList(lines: words.never, isNo: true)
            if let line = words.othersSee {
                DealOverline(text: "What others see")
                DealNote(text: line).accessibilityIdentifier("permission.others")
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("permission")
    }
}

/// Lines with a check, or a cross for what never happens.
struct DealMarkedList: View {
    let lines: [String]
    let isNo: Bool
    /// Without a box: a summary beside the lists that count.
    var isPlain = false

    var body: some View {
        if isPlain { list.padding(.horizontal, 2) } else { list.dealBox() }
    }

    private var list: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            ForEach(lines, id: \.self) { line in
                HStack(alignment: .firstTextBaseline, spacing: Spacing.s3) {
                    Icon(isNo ? .x : .check, size: 15, strokeWidth: 2.6, color: isNo ? Theme.Color.appTextSecondary : Theme.Color.success)
                        .alignmentGuide(.firstTextBaseline) { $0[.bottom] - 2 }
                        .accessibilityHidden(true)
                    Text(line)
                        .scaledFont(15)
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                .accessibilityElement(children: .combine)
            }
        }
    }
}
