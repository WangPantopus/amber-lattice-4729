//
//  AIActionCardLines.swift
//  Pantopus
//
//  What an action card says over its buttons: a label with its value on each line, and a warning.
//

import SwiftUI

/// Label and value rows.
struct AIActionLines: View {
    let lines: [AIActionCardDTO.Line]
    /// Beside what nobody said and Pantopus suggests: the same sheet as "Adjust preferences".
    var onChange: (() -> Void)?

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            ForEach(Array(lines.enumerated()), id: \.offset) { _, line in
                HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
                    Text(line.label)
                        .font(.system(size: 11.5))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(width: 76, alignment: .leading)
                    Text(line.value)
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    if let onChange, line.value.hasSuffix(", my suggestion") {
                        Button(action: onChange) {
                            Text("Change")
                                .font(.system(size: 12, weight: .semibold))
                                .foregroundStyle(Theme.Color.primaryInk)
                                .contentShape(Rectangle())
                                .hitArea(horizontal: 8, vertical: 10)
                                .pointerHighlightsWords()
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Change \(line.label)")
                        .accessibilityIdentifier("dealAsk.change")
                    }
                }
                .accessibilityElement(children: onChange == nil ? .combine : .contain)
            }
        }
    }
}

/// A warning in the caution style.
struct AIActionWarning: View {
    let text: String

    var body: some View {
        HStack(alignment: .top, spacing: Spacing.s2) {
            Icon(.alertTriangle, size: 13, strokeWidth: 2.4, color: Theme.Color.warning)
                .padding(.top, 1)
                .accessibilityHidden(true)
            Text(text)
                .font(.system(size: 11.5, weight: .medium))
                .foregroundStyle(Theme.Color.appTextStrong)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, Spacing.s2)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.warningBg)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("chatAIActionWarning")
    }
}
