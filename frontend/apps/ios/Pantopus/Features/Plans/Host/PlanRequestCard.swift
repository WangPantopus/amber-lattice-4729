//
//  PlanRequestCard.swift
//  Pantopus
//
//  One person asking to join, on the host's Requests (board H10). Moved out of
//  PlanRequestsScreen.swift.
//

import SwiftUI

/// One request: who, how far, their party and hello, Decline and Accept.
struct PlanRequestCard: View {
    let request: PlanRequestViewDTO
    let kind: PlanKind
    let isWorking: Bool
    let onDecline: () -> Void
    let onAccept: () -> Void
    /// The requester's profile, from their photo and name; nil leaves them plain.
    var onOpenProfile: ((String) -> Void)?
    /// A business's plan: the team sees what the server sends and nothing derived from it.
    var isBusiness = false
    /// Their profile is open beside the requests (`PlanListBesideProfile`).
    @Environment(\.planPersonBeside) private var personBeside
    @Environment(\.planPersonOnKeys) private var personOnKeys

    private var isOpenBeside: Bool {
        let person = personBeside ?? personOnKeys
        return person != nil && person == request.user.userId
    }

    var body: some View {
        PlanCardBox(padding: Spacing.s4) {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                // Beside a taller card, the buttons are at the bottom of both.
                asking
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxHeight: .infinity, alignment: .top)
                HStack(spacing: 10) {
                    Button("Decline", action: onDecline)
                        .planButton(.secondary, size: .small)
                        .accessibilityLabel("Decline \(PlanCardLines.firstName(request.user.displayName))")
                    Button(action: onAccept) {
                        PlanButtonLabel(title: "Accept", kind: .primary, isLoading: isWorking)
                    }
                    .planButton(.primary, size: .small)
                    .accessibilityLabel("Accept \(PlanCardLines.firstName(request.user.displayName))")
                    .accessibilityIdentifier("planAccept.\(request.id)")
                }
                .disabled(isWorking)
            }
        }
        .overlay {
            if isOpenBeside {
                RoundedRectangle(cornerRadius: Radii.xl2, style: .continuous).stroke(Theme.Color.primary600, lineWidth: 1.5)
            }
        }
    }

    /// Who is asking, how they were invited and their hello.
    private var asking: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if let userId = request.user.userId, let onOpenProfile {
                Button { onOpenProfile(userId) } label: {
                    who
                        .contentShape(Rectangle())
                        // A little round the words, which stay where they are.
                        .padding(Spacing.s1)
                        .pointerRowHover(cornerRadius: Radii.lg)
                        .padding(-Spacing.s1)
                }
                .buttonStyle(.plain)
                .accessibilityHint("Opens their profile")
                .accessibilityAddTraits(isOpenBeside && personBeside != nil ? .isSelected : [])
                .accessibilityIdentifier("planRequestPerson")
            } else {
                who
            }
            // A forwarded email invitation: the host sees whose address it went to before saying yes.
            if let address = request.openedInviteTo {
                PlanFactRow(icon: .mail, text: "Opened your invitation to \(address)", strong: false)
                    .accessibilityIdentifier("planRequestInvite")
            } else if request.invited {
                PlanFactRow(icon: .userPlus, text: "You invited them", strong: false)
                    .accessibilityIdentifier("planRequestInvite")
            }
            if let note = request.note, !note.isEmpty {
                Text("\u{201C}\(note)\u{201D}")
                    .planFont(.body)
                    .italic()
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    /// Who is asking: photo, name, verified, the facts and their party. In a narrow column of a big screen the party goes
    /// under the facts, and "Verified" under a name it has no room beside: no name breaks inside a word.
    private var who: some View {
        Group {
            if WideLayout.isBigScreen {
                ViewThatFits(in: .horizontal) {
                    row(factsRoom: 160)
                    row(partyUnderFacts: true)
                }
            } else {
                row()
            }
        }
        .accessibilityElement(children: .combine)
    }

    private func row(factsRoom: CGFloat? = nil, partyUnderFacts: Bool = false) -> some View {
        HStack(alignment: partyUnderFacts ? .top : .center, spacing: Spacing.s3) {
            PlanAvatar(name: request.user.displayName, url: request.user.avatarUrl)
            VStack(alignment: .leading, spacing: 2) {
                if partyUnderFacts {
                    ViewThatFits(in: .horizontal) {
                        HStack(spacing: Spacing.s2) { nameAndVerified }
                        VStack(alignment: .leading, spacing: 2) { nameAndVerified }
                    }
                } else {
                    HStack(spacing: Spacing.s2) { nameAndVerified }
                }
                Text(facts)
                    .planFont(.small)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(idealWidth: factsRoom, alignment: .leading)
                if partyUnderFacts { partyChip.padding(.top, Spacing.s1) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if !partyUnderFacts { partyChip }
        }
    }

    @ViewBuilder private var nameAndVerified: some View {
        Text(request.user.displayName).planFont(.bodyStrong).foregroundStyle(Theme.Color.appText)
        if request.user.verifiedAddress { PlanVerifiedLabel(text: "Verified") }
    }

    /// The word carries the state (board P2); VoiceOver hears just the word.
    private var partyChip: some View {
        StatusChip(party, variant: .neutral).accessibilityLabel(party)
    }

    /// "About 1 mi away · joined 2 plans · 1 mutual connection".
    private var facts: String {
        var parts: [String] = []
        if let distance = PlanFormat.distance(request.user.distanceBand) {
            parts.append(distance.prefix(1).uppercased() + distance.dropFirst() + " away")
        }
        if request.user.hostedBefore { parts.append("you hosted them before") }
        if let joined = request.user.plansJoined, joined > 0 {
            parts.append("joined \(joined) plan\(joined == 1 ? "" : "s")")
        }
        if let mutual = request.user.mutualConnections, mutual > 0 {
            parts.append("\(mutual) mutual connection\(mutual == 1 ? "" : "s")")
        }
        // Only when nothing else speaks for them (as on Android); never to a business's team.
        if !isBusiness, (request.user.plansJoined ?? 0) == 0, (request.user.mutualConnections ?? 0) == 0, !request.user.hostedBefore {
            parts.append("new to Pantopus")
        }
        return parts.joined(separator: " · ")
    }

    /// "Just Priya", "Priya + 1" (as the host's push says it); for a playdate "2 kids · ages 2–5".
    private var party: String {
        if kind == .playdate {
            let kids = request.kidsCount ?? 1
            let ages = PlanRowModel.ages(request.kidsAgeBands).map { " · \($0)" } ?? ""
            return "\(kids) kid\(kids == 1 ? "" : "s")\(ages)"
        }
        let name = PlanCardLines.firstName(request.user.displayName)
        return request.partySize <= 1 ? "Just \(name)" : "\(name) + \(request.partySize - 1)"
    }
}
