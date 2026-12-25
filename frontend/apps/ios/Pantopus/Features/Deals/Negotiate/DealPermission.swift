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

    init(_ seen: DealPreviewResponse<some Decodable & Sendable & Hashable>) {
        allowed = seen.allowed ?? []
        never = seen.never ?? []
        othersSee = seen.othersSee
        endsLine = seen.endsLine
    }

    /// Nothing else would be allowed than what was read.
    func isSame(as other: DealPermission) -> Bool {
        (allowed, never, othersSee) == (other.allowed, other.never, other.othersSee)
    }
}

/// One of the ways to be helped, as the sheet shows it.
struct DealLevelChoice: Identifiable, Equatable {
    let id: DealLevel
    let title: String
    let line: String
    /// One that can't be chosen says why, in gray.
    let isOffered: Bool

    /// As the server words it for a poster, for a sheet that opens with it chosen and has no answer yet.
    static let negotiate = DealLevelChoice(
        id: .negotiate,
        title: "Negotiate for me",
        line: "Ask about supplies and send proposals. You approve the hire.",
        isOffered: true
    )

    /// The server's; one that isn't offered and has no reason isn't shown at all.
    static func from(_ levels: [DealLevelDTO]?) -> [DealLevelChoice] {
        (levels ?? []).compactMap { level in
            guard let id = DealLevel(rawValue: level.id), level.offered || level.why != nil else { return nil }
            return DealLevelChoice(id: id, title: level.title, line: level.offered ? level.line : level.why ?? "", isOffered: level.offered)
        }
    }
}

struct DealLevels: View {
    let choices: [DealLevelChoice]
    let chosen: DealLevel
    let identifier: String
    let onChoose: (DealLevel) -> Void

    var body: some View {
        VStack(spacing: Spacing.s3) {
            ForEach(choices) { choice in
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
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("\(identifier).levels")
    }
}

/// "What I may do", "What I never do", and what the others see.
struct DealPermissionLists: View {
    let words: DealPermission
    /// "What helpers see", "What posters see".
    let others: String

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            DealOverline(text: "What I may do")
            DealMarkedList(lines: words.allowed, isNo: false)
            DealOverline(text: "What I never do")
            DealMarkedList(lines: words.never, isNo: true)
            if let line = words.othersSee {
                DealOverline(text: others)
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

    var body: some View {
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
        .dealBox()
    }
}
