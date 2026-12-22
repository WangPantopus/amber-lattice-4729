//
//  PlanPinCard.swift
//  Pantopus
//
//  Board F3: a pin tapped. The plan's card in the sheet: the type tag and a
//  close button, the title (opens the plan), when, the area and the
//  distance band, the host, spots, and "Details" with the one main action.
//

import SwiftUI

struct PlanPinCard: View {
    let viewModel: PlansMapViewModel
    let planId: String
    let actions: PlansMapActions
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        Group {
            if let card = viewModel.selectedCard, card.id == planId {
                content(card)
            } else if viewModel.selectedFailed {
                failed
            } else {
                loading
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("planPinCard")
        // The plan opens out of this card and closes back into it.
        .itemZoomSource(.plan, id: planId)
    }

    private func content(_ card: PlanCardDTO) -> some View {
        PlansSheetScroll {
            VStack(alignment: .leading, spacing: 10) {
                // Pulled down, the card keeps its type, title, when and where over the map.
                VStack(alignment: .leading, spacing: 10) {
                    HStack(spacing: Spacing.s2) {
                        PlanCardTag(card: card)
                        Spacer()
                        closeButton
                    }
                    Button { actions.openPlan(card, card.id, .view) } label: {
                        Text(card.title)
                            .planFont(.h3)
                            .foregroundStyle(Theme.Color.appText)
                            .multilineTextAlignment(.leading)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .planRowInCard()
                    }
                    .buttonStyle(.plain)
                    .accessibilityHint("Opens the plan")
                    Text(PlanCardLines.whenWhere(card))
                        .planFont(.small)
                        .monospacedDigit()
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                    if let line = PlanRepeatCopy.line(card) { PlanRepeatLine(text: line, spoken: PlanRepeatCopy.spoken(card)) }
                }
                .plansSheetPeek(.card(planId))
                Group {
                    if let business = card.business {
                        PlanBusinessHostRow(business: business).accessibilityIdentifier("planBusinessHost")
                    } else {
                        PlanHostRow(host: card.host, kind: card.kind)
                    }
                }
                .hiddenUnderPlansTabBar()
                // Someone already in (or hosting) doesn't need to hear how to get in.
                PlanSpotsBlock(
                    card: card,
                    trailing: card.viewer?.isIn == true || card.viewer?.isHost == true
                        ? nil : PlanCardLines.approval(card)
                )
                .hiddenUnderPlansTabBar()
                buttons(card)
                    .padding(.top, 2)
                    .hiddenUnderPlansTabBar()
            }
            .padding(.bottom, Spacing.s4)
            // The card's sheet takes its height in the middle, up to a little over half (board F3).
            .plansSheetFit(.card(planId))
        }
    }

    private var closeButton: some View {
        Button(action: close) {
            Icon(.x, size: 16, color: Theme.Color.appText)
                .frame(width: 36, height: 36)
                .background(Circle().fill(Theme.Color.appSurfaceSunken))
                .pointerLift(cornerRadius: Radii.pill)
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Close")
        .accessibilityIdentifier("planPinCardClose")
        .closesOnEscape(perform: close)
    }

    private func close() {
        withAnimation(reduceMotion ? .easeInOut(duration: 0.15) : .spring(response: 0.35, dampingFraction: 0.86)) {
            viewModel.clearSelection()
        }
    }

    @ViewBuilder
    private func buttons(_ card: PlanCardDTO) -> some View {
        let main = PlanMainAction.for(card)
        HStack(spacing: 10) {
            Button("Details") { actions.openPlan(card, card.id, .view) }
                .planButton(.secondary, size: .small)
                .accessibilityIdentifier("planPinDetails")
            if let main {
                Button(main.title) { actions.openPlan(card, card.id, main.asks ? .ask : .view) }
                    .planButton(main.isPrimary ? .primary : .secondary, size: .small)
                    .accessibilityIdentifier("planPinMain")
            }
        }
    }

    private var loading: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Shimmer(width: 120, height: 30, cornerRadius: Radii.pill)
            Shimmer(width: 260, height: 22, cornerRadius: Radii.xs)
            Shimmer(width: 220, height: 14, cornerRadius: Radii.xs)
            Shimmer(width: nil, height: 40, cornerRadius: Radii.lg)
        }
        .padding(.bottom, Spacing.s4)
        .plansSheetPeek(.card(planId))
        .plansSheetFit(.card(planId))
        .plansSheetDragArea()
        .accessibilityElement()
        .accessibilityLabel("Loading the plan")
    }

    private var failed: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            HStack {
                Text("This plan isn't available")
                    .planFont(.h4)
                    .foregroundStyle(Theme.Color.appText)
                Spacer()
                closeButton
            }
            Text("It may have ended or been cancelled.")
                .planFont(.small)
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
        .padding(.bottom, Spacing.s4)
        .plansSheetPeek(.card(planId))
        .plansSheetFit(.card(planId))
        .plansSheetDragArea()
    }
}

/// The one main action on a plan, for this viewer right now.
struct PlanMainAction: Equatable {
    let title: String
    let isPrimary: Bool
    /// Opens "Ask to join" (J3) rather than the plan.
    var asks = false

    static func `for`(_ card: PlanCardDTO) -> PlanMainAction? {
        guard let viewer = card.viewer else { return PlanMainAction(title: "Ask to join", isPrimary: true, asks: true) }
        if viewer.isHost { return PlanMainAction(title: "Your plan", isPrimary: true) }
        switch viewer.requestStatus {
        case .accepted: return PlanMainAction(title: "You're in", isPrimary: true)
        case .pending: return PlanMainAction(title: "Requested", isPrimary: false)
        case .waitlisted: return PlanMainAction(title: "On the waitlist", isPrimary: false)
        default: break
        }
        // The host's invitation: "I'm in" (as on Android).
        if card.myInvite?.isOpen == true, viewer.canAsk || viewer.cannotAskReason == .fullUseWaitlist {
            return PlanMainAction(title: card.isFull ? "Join the waitlist" : "I'm in", isPrimary: true, asks: true)
        }
        if viewer.canAsk {
            let ask = card.isBusiness && viewer.autoRule == .open ? "Join" : "Ask to join"
            return PlanMainAction(title: card.isFull ? "Join the waitlist" : ask, isPrimary: true, asks: true)
        }
        if viewer.cannotAskReason == .fullUseWaitlist { return PlanMainAction(title: "Join the waitlist", isPrimary: true, asks: true) }
        return nil
    }
}

/// Lines several Plans screens share.
enum PlanCardLines {
    /// "Sun, Oct 18 · 1:25–4:45 PM · Near Prune Hill · about 1 mi"; a
    /// playdate before you're in: "Saturday morning · Downtown Camas · about 1 mi".
    static func whenWhere(_ card: PlanCardDTO, long: Bool = false) -> String {
        let calendar = PlanFormat.calendar(for: card.timezone)
        var parts: [String] = []
        if let picking = card.pickingText {
            parts.append(picking) // find a date, until the host picks
        } else if card.state == .live {
            parts
                .append(PlanFormat
                    .rowWhen(state: .live, start: card.startsAtDate, end: card.endsAtDate, calendar: calendar) ?? "Happening now")
        } else if let start = card.startsAtDate {
            parts.append(PlanFormat.when(start: start, end: card.endsAtDate, long: long, calendar: calendar))
        } else {
            parts.append(PlanFormat.dayPartPhrase(card.dayPart, day: card.startsOnDate, calendar: calendar))
        }
        // A business's plan is at its place, by name (board G3); a person's at its area, or "Online".
        parts.append(card.isBusiness ? businessPlaceName(card) : card.areaWord)
        if let distance = PlanFormat.distance(card.distanceBand) { parts.append(distance) }
        return parts.joined(separator: " · ")
    }

    /// How people get in: "Sam approves each person", or the rule that lets
    /// this viewer (or, for the host, anyone) in right away, in the words of
    /// board J6 and the Android app. Playdates: "Maya approves each family".
    static func approval(_ card: PlanCardDTO) -> String {
        let first = hostName(card)
        // The host's invitation: no request (or, opened from another address, the host says yes first), as Android.
        if card.viewer?.isHost != true, let invite = card.myInvite, invite.isOpen {
            return invite.needsHostOk ? "\(first) says yes first" : "Invited by \(first) · no request needed"
        }
        // A private plan lets in only the people its host invites (Plans step 1).
        if card.isPrivate, card.viewer?.isHost != true { return "Only people \(first) invites" }
        if card.kind == .playdate { return "\(first) approves each family" }
        let rule = card.viewer?.isHost == true ? card.autoRules?.first : card.viewer?.autoRule
        switch rule {
        case .anyoneNearby: return "Lets in anyone nearby automatically"
        case .verified: return "Lets in people with a verified address automatically"
        case .hostedBefore: return card.viewer?.isHost == true ? "Lets in people you've hosted automatically" : "You can get in right away"
        case .open: return card.viewer?.isHost == true ? "Lets anyone in right away" : "You can get in right away"
        case nil: return "\(first) approves each person"
        }
    }

    /// "watch party", "game", "dog walk": the plan in a sentence, as the server's notifications say it.
    static func noun(_ card: PlanCardDTO) -> String {
        switch card.kind {
        case .watchParty: "watch party"
        case .playdate: "playdate"
        case .pickupGame: "pickup game"
        case .walkCoffee:
            switch card.details?.walkKind {
            case "coffee": "coffee"
            case "dog_walk": "dog walk"
            case "stroller_walk": "stroller walk"
            default: "walk"
            }
        case .studyGroup: "study group"
        case .foodDrinks, .gameNight, .outdoors, .somethingElse: PlanKindsMore.noun(card.kind, details: card.details) ?? "plan"
        }
    }

    /// A study group's subject and style, ["Spanish", "Quiet study"], shown
    /// as "Spanish · Quiet study" on the plan page and the rows. Empty
    /// without a subject.
    static func study(_ details: PlanDetailsDTO?) -> [String] {
        guard let subject = details?.subject?.trimmingCharacters(in: .whitespacesAndNewlines), !subject.isEmpty else { return [] }
        // Quiet study unless the plan says otherwise (the server's default).
        return [subject, PlanComposerOptions.studyStyleLabel(details?.studyStyle ?? "quiet")].compactMap { $0 }
    }

    /// "Sam usually answers within an hour", when the server knows.
    static func answersWithin(_ card: PlanCardDTO) -> String? {
        guard let minutes = card.host.typicalAnswerMinutes else { return nil }
        let first = hostName(card)
        let span = switch minutes {
        case ..<20: "within minutes"
        case ..<75: "within an hour"
        case ..<180: "within a few hours"
        case ..<(24 * 60): "within a day"
        default: "in a day or two"
        }
        return "\(first) usually answers \(span)."
    }

    /// "Sam" from "Sam R.".
    static func firstName(_ displayName: String) -> String {
        displayName.split(separator: " ").first.map(String.init) ?? displayName
    }
}
