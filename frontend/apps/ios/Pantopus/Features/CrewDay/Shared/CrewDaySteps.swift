//
//  CrewDaySteps.swift
//  Pantopus
//
//  A visit in steps, and when a card is used: what is done, what is now and what comes, all in the server's words. And who
//  sees the address, from when.
//

import SwiftUI

/// Steps under each other on one line, each with a mark that also says without color where it stands.
struct CrewDayStepList: View {
    let steps: [CrewDayStepDTO]
    /// Whether they say what happened, or only what will: before reserving nothing has.
    var saysState = true

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            ForEach(Array(steps.enumerated()), id: \.offset) { index, step in
                row(step, isLast: index == steps.count - 1)
            }
        }
        .accessibilityElement(children: .contain)
    }

    private func row(_ step: CrewDayStepDTO, isLast: Bool) -> some View {
        HStack(alignment: .top, spacing: Spacing.s3) {
            CrewDayStepMark(state: saysState ? step.state : "next")
            VStack(alignment: .leading, spacing: 2) {
                Text(step.title)
                    .scaledFont(15, weight: saysState && step.state == "now" ? .semibold : .medium)
                    .foregroundStyle(Theme.Color.appText)
                if let text = step.text, !text.isEmpty { CrewDayWords(text: text, isQuiet: true) }
            }
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.bottom, isLast ? Spacing.s0 : Spacing.s4)
        }
        // The line runs from this mark to the next one, however tall the words grow.
        .background(alignment: .topLeading) {
            if !isLast {
                Rectangle()
                    .fill(saysState && step.state == "done" ? Theme.Color.success : Theme.Color.appBorderStrong)
                    .frame(width: 2)
                    .frame(maxHeight: .infinity)
                    .padding(.top, CrewDayStepMark.side)
                    .padding(.leading, CrewDayStepMark.side / 2 - 1)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityValue(saysState ? step.spoken : "")
    }
}

private struct CrewDayStepMark: View {
    static let side: CGFloat = 22
    let state: String

    var body: some View {
        ZStack {
            Circle().fill(state == "done" ? Theme.Color.success : Theme.Color.appSurface)
            Circle().strokeBorder(ring, lineWidth: 2)
            switch state {
            case "done": Icon(.check, size: 13, strokeWidth: 3, color: Theme.Color.appTextInverse)
            case "now": Circle().fill(Theme.Color.primary600).frame(width: 8, height: 8)
            case "failed": Icon(.x, size: 12, strokeWidth: 3, color: Theme.Color.error)
            default: EmptyView()
            }
        }
        .frame(width: Self.side, height: Self.side)
        .accessibilityHidden(true)
    }

    private var ring: Color {
        switch state {
        case "done": Theme.Color.success
        case "now": Theme.Color.primary600
        case "failed": Theme.Color.error
        default: Theme.Color.appBorderStrong
        }
    }
}

/// Who sees the address, how to get in and the visit, and from when.
struct CrewDayWhoSees: View {
    let lines: [CrewDayLineOfWordsDTO]
    private static let icons: [String: PantopusIcon] = [
        "address": .mapPin, "access": .keyRound, "after": .lock, "neighbors": .eyeOff
    ]

    var body: some View {
        CrewDayPanel(title: "Who sees your address", identifier: "crewDay.whoSees") {
            ForEach(Array(lines.enumerated()), id: \.offset) { _, line in
                CrewDayQuietLine(icon: Self.icons[line.key] ?? .info, text: line.text)
            }
        }
    }
}
