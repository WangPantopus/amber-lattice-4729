//
//  MoveDayRows.swift
//  Pantopus
//
//  The rows of "Move a day's visits": a visit of the day with its box and its customer's answer, and a visit with its new
//  time. And the way there from a business's Bookings.
//

import SwiftUI

extension DayVisitDTO {
    /// Who it is for.
    var customer: String {
        let typed = name?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return typed.isEmpty ? "Guest" : typed
    }

    /// "Gutters · $145"
    var what: String {
        [serviceName, priceText].compactMap(\.self).filter { !$0.isEmpty }.joined(separator: " \u{00B7} ")
    }
}

/// "Move a day's visits" over a business's bookings, for whoever runs them, once customers can answer.
struct MoveDayLink: View {
    let isOffered: Bool
    let action: () -> Void
    @State private var isOn = false

    var body: some View {
        VStack(spacing: Spacing.s0) {
            if isOffered, isOn {
                Button(action: action) {
                    HStack(spacing: Spacing.s2) {
                        Icon(.calendarClock, size: 16, color: Theme.Color.primaryInk)
                        Text("Move a day\u{2019}s visits")
                            .scaledFont(14, weight: .semibold)
                            .foregroundStyle(Theme.Color.primaryInk)
                    }
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                    .pointerHighlightsWords()
                }
                .buttonStyle(.plain)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, Spacing.s4)
                .accessibilityIdentifier("scheduling.bookingsInbox.moveDay")
            }
        }
        .task(id: isOffered) {
            guard isOffered, let answer = await MoveDayModel.isOn() else { return }
            isOn = answer
        }
    }
}

/// A card of rows with lines between them.
struct MoveDayCard<Content: View>: View {
    @ViewBuilder let content: () -> Content

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s0, content: content)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
    }
}

struct MoveDayTextButton: View {
    let title: String
    let action: () -> Void

    var body: some View {
        Button(action: action) { MoveDayButtonWords(title: title) }
            .buttonStyle(.plain)
    }
}

private struct MoveDayButtonWords: View {
    let title: String
    @Environment(\.isEnabled) private var isEnabled

    var body: some View {
        Text(title)
            .scaledFont(14, weight: .semibold)
            .foregroundStyle(isEnabled ? Theme.Color.primaryInk : Theme.Color.appTextMuted)
            .multilineTextAlignment(.leading)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
            .pointerHighlightsWords()
    }
}

// MARK: - A visit of the day

struct DayVisitRow: View {
    let visit: DayVisitDTO
    let isPicked: Bool
    /// Why its customer wasn't asked just now.
    let why: String?
    let onToggle: () -> Void
    let onSendAgain: () -> Void
    let onOpen: () -> Void

    private var words: AskedNewTimeWords? {
        visit.asked.flatMap { AskedNewTimeWords($0, startAt: visit.startAt) }
    }

    /// Something for the business to do about it: call, or open the visit.
    private var needsReaching: Bool {
        why != nil || ["asked", "not_told", "taken", "unanswered", "kept"].contains(visit.asked?.state ?? "")
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            if visit.canAsk {
                Button(action: onToggle) { facts }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(isPicked ? [.isButton, .isSelected] : .isButton)
                    .accessibilityHint(isPicked ? "Leaves this visit where it is" : "Looks for a new time for this visit")
            } else {
                facts.accessibilityElement(children: .combine)
            }
            if needsReaching { ways }
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, Spacing.s3)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("scheduling.moveDay.visit.\(visit.id)")
    }

    private var facts: some View {
        HStack(alignment: .top, spacing: Spacing.s3) {
            box
            VStack(alignment: .leading, spacing: 2) {
                ViewThatFits(in: .horizontal) {
                    HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
                        title.lineLimit(1)
                        Spacer(minLength: Spacing.s0)
                        pill
                    }
                    VStack(alignment: .leading, spacing: Spacing.s1) {
                        title.fixedSize(horizontal: false, vertical: true)
                        pill
                    }
                }
                if !visit.what.isEmpty { line(visit.what) }
                if let words {
                    line(words.line)
                } else if !visit.canAsk {
                    line(visit.status == "pending" ? "Waiting for your yes. Answer the request first." : "This visit has started.")
                }
                if let why { line(why, tint: Theme.Color.error) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .contentShape(Rectangle())
        .pointerHighlight(cornerRadius: Radii.md)
    }

    /// Checked or not; only its room where the visit can't be asked about.
    private var box: some View {
        RoundedRectangle(cornerRadius: Radii.sm, style: .continuous)
            .fill(isPicked ? Theme.Color.primary600 : Theme.Color.appSurface)
            .overlay {
                if isPicked {
                    Icon(.check, size: 14, strokeWidth: 3, color: Theme.Color.appTextInverse)
                } else {
                    RoundedRectangle(cornerRadius: Radii.sm, style: .continuous).stroke(Theme.Color.appTextMuted, lineWidth: 1.5)
                }
            }
            .frame(width: 22, height: 22)
            .opacity(visit.canAsk ? 1 : 0)
            .accessibilityHidden(true)
    }

    private var title: some View {
        Text("\(MoveDayTime.time(visit.dayStartAt)), \(visit.customer)")
            .scaledFont(15, weight: .semibold)
            .foregroundStyle(Theme.Color.appText)
            .multilineTextAlignment(.leading)
    }

    @ViewBuilder private var pill: some View {
        if let words {
            Text(words.label)
                .scaledFont(12, weight: .semibold)
                .foregroundStyle(words.tone.ink)
                .padding(.horizontal, Spacing.s2)
                .padding(.vertical, Spacing.s1)
                .background(words.tone.fill, in: Capsule())
                .fixedSize()
        }
    }

    private func line(_ text: String, tint: Color = Theme.Color.appTextSecondary) -> some View {
        Text(text)
            .scaledFont(14)
            .foregroundStyle(tint)
            .multilineTextAlignment(.leading)
            .fixedSize(horizontal: false, vertical: true)
    }

    private var ways: some View {
        ClaimChipFlow(spacing: Spacing.s4) {
            if visit.asked?.state == "not_told" {
                MoveDayTextButton(title: "Send again", action: onSendAgain)
            }
            if let number = visit.phone.flatMap(BookingPhone.dialled), let url = URL(string: "tel:\(number)") {
                Link(destination: url) { MoveDayButtonWords(title: "Call \(visit.customer)") }
            }
            MoveDayTextButton(title: "Open the visit", action: onOpen)
        }
        .padding(.leading, 22 + Spacing.s3)
    }
}

// MARK: - A visit with its new time

struct NewTimeRow: View {
    let visit: DayVisitDTO
    let time: SuggestedTimeDTO?
    /// Who has this time too.
    let clash: DayVisitDTO?
    let isAsking: Bool
    let onChange: () -> Void
    let onLeaveOut: () -> Void

    var body: some View {
        HStack(alignment: .top, spacing: Spacing.s3) {
            Icon(.calendarClock, size: 18, color: Theme.Color.primary600)
                .frame(width: 36, height: 36)
                .background(Theme.Color.primary50, in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                facts.accessibilityElement(children: .combine)
                ClaimChipFlow(spacing: Spacing.s4) {
                    if time?.canAsk == true {
                        MoveDayTextButton(title: time?.newStartAt == nil ? "Pick" : "Change", action: onChange)
                            .accessibilityLabel("Change \(visit.customer)\u{2019}s new time")
                    }
                    MoveDayTextButton(title: "Leave out", action: onLeaveOut)
                        .accessibilityLabel("Leave \(visit.customer) out")
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.top, Spacing.s3)
        .padding(.bottom, Spacing.s1)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("scheduling.moveDay.time.\(visit.id)")
    }

    private var facts: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(visit.customer)
                .scaledFont(15, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
            Group {
                if !visit.what.isEmpty { Text(visit.what) }
                Text("Now \(MoveDayTime.dayTime(visit.startAt))")
            }
            .scaledFont(14)
            .foregroundStyle(Theme.Color.appTextSecondary)
            if let start = time?.newStartAt {
                Text("New \(MoveDayTime.dayTime(start))")
                    .scaledFont(14, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
            } else if let reason = time?.reason {
                Text(reason)
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.error)
            }
            if let clash {
                Text("\(clash.customer) has this time too. Pick another for one of them.")
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.warning)
            }
            if isAsking {
                Text("Asking\u{2026}")
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
        }
        .fixedSize(horizontal: false, vertical: true)
    }
}
