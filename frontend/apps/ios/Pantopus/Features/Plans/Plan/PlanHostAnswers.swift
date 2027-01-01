//
//  PlanHostAnswers.swift
//  Pantopus
//
//  Plans for the holidays, board 4: on the host's page of a plan that takes
//  answers, the three counts and, under them, the people line with each
//  person's numbers ("Dana + 2 kids, Sam, Priya + 1 and 2 more"). Tapping
//  either opens "Who's coming" (board 17), which holds every row and Remove.
//

import SwiftUI

struct PlanHostAnswers: View {
    let card: PlanCardDTO
    let answers: PlanAnswerCountsDTO
    let people: [PlanPersonDTO]
    let onOpenGuests: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Button(action: onOpenGuests) {
                PlanAnswerCounts(answers: answers, headcount: card.headcount, kidsWelcome: card.kidsWelcome)
                    .pointerCardHover(cornerRadius: Radii.lg)
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .combine)
            .accessibilityHint("Opens who's coming")
            .accessibilityIdentifier("planHostCounts")
            let guests = people.filter { !$0.isHost }
            if !guests.isEmpty {
                Button(action: onOpenGuests) {
                    HStack(spacing: Spacing.s2) {
                        PlanPeopleLine(people: guests, myPartySize: 1, kidsWelcome: card.kidsWelcome)
                        Icon(.chevronRight, size: 16, color: Theme.Color.appTextMuted)
                    }
                    .contentShape(Rectangle())
                    .planRowInCard()
                }
                .buttonStyle(.plain)
                .accessibilityElement(children: .combine)
                .accessibilityHint("Opens who's coming")
                .accessibilityIdentifier("planHostPeopleLine")
            }
        }
    }
}

/// The host's invitation summary (the same on Android).
enum PlanInviteHostLines {
    /// "3 waiting · 1 said yes", or what inviting does before anyone is invited.
    static func summary(_ invites: PlanHostInvitesDTO, atHome: Bool) -> String {
        var parts: [String] = []
        if invites.invited > 0 { parts.append("\(invites.invited) waiting") }
        if invites.saidYes > 0 { parts.append("\(invites.saidYes) said yes") }
        if invites.cantMakeIt > 0 { parts.append("\(invites.cantMakeIt) can't make it") }
        if !parts.isEmpty { return parts.joined(separator: " · ") }
        return atHome
            ? "People on Pantopus, by email or text. They see your address once they say they're in."
            : "People on Pantopus, by email or text. They're in as soon as they say yes."
    }
}
