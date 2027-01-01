//
//  ReinventedPulseAnswerCard.swift
//  Pantopus
//
//  Grounded neighborhood answer card for Pulse "Ask the map" and grouped 5-type autocomplete rows
//  for `ReinventedLensField`.
//

import CoreLocation
import SwiftUI

struct PulseAskCitation: Decodable, Identifiable, Equatable {
    let kind: String
    let id: String
    let title: String
    let subtitle: String?
    let lat: Double?
    let lng: Double?
    let username: String?
    let businessUserId: String?
    let listingId: String?

    private enum CodingKeys: String, CodingKey {
        case kind, id, title, subtitle, lat, lng, username
        case businessUserId = "business_user_id"
        case listingId = "listing_id"
    }
}

struct PulseAskAnswer: Decodable, Equatable {
    let headline: String
    let summary: String
    let aiGenerated: Bool
    let citations: [PulseAskCitation]

    private enum CodingKeys: String, CodingKey {
        case headline, summary, citations
        case aiGenerated = "ai_generated"
    }

    init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        headline = (try? c.decodeIfPresent(String.self, forKey: .headline)) ?? ""
        summary = (try? c.decodeIfPresent(String.self, forKey: .summary)) ?? ""
        aiGenerated = (try? c.decodeIfPresent(Bool.self, forKey: .aiGenerated)) ?? false
        citations = (try? c.decodeIfPresent(LossyList<PulseAskCitation>.self, forKey: .citations))?.items ?? []
    }
}

/// Grounded answer card rendered at the top of the Pulse sheet when Ask the Map answers a question.
struct ReinventedPulseAnswerCard: View {
    let answer: PulseAskAnswer
    let fallbackTime: String?
    let fallbackCount: Int
    let onCitation: (PulseAskCitation) -> Void
    let onSwitchAllTime: (() -> Void)?
    let onClear: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            HStack(spacing: Spacing.s2) {
                HStack(spacing: 4) {
                    Icon(.sparkles, size: 12, strokeWidth: 2.2, color: Theme.Color.primaryTint)
                    Text(answer.aiGenerated ? "Pantopus AI" : "In view")
                        .pulseFont(sized: 11, weight: .bold)
                        .foregroundStyle(Theme.Color.primaryTint)
                }
                .padding(.horizontal, 8)
                .padding(.vertical, 3)
                .background(Theme.Color.primaryTint.opacity(0.14), in: Capsule())
                Spacer(minLength: 0)
                Button(action: onClear) {
                    Icon(.x, size: 14, strokeWidth: 2.4, color: Theme.Color.appTextSecondary)
                        .frame(width: 28, height: 28)
                        .contentShape(Rectangle())
                        .pointerHighlight(cornerRadius: Radii.md)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Clear map answer")
                .accessibilityIdentifier("reinventedPulse.answer.clear")
            }

            Text(answer.headline)
                .pulseFont(sized: 15, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)

            Text(answer.summary)
                .pulseFont(sized: 13.5)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)

            if !answer.citations.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        ForEach(answer.citations) { citation in
                            citationChip(citation)
                        }
                    }
                }
            }

            if fallbackTime == "all", fallbackCount > 0, let onSwitchAllTime {
                Button(action: onSwitchAllTime) {
                    Text("Show \(fallbackCount) earlier \(fallbackCount == 1 ? "match" : "matches") in All time")
                        .pulseFont(sized: 12.5, weight: .bold)
                        .foregroundStyle(Theme.Color.primaryTint)
                        .padding(.horizontal, 12)
                        .frame(minHeight: 32)
                        .overlay(Capsule().stroke(Theme.Color.primaryTint, lineWidth: 1))
                        .pointerHighlight(cornerRadius: Radii.pill)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("reinventedPulse.answer.allTime")
            }
        }
        .padding(Spacing.s3)
        .background(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .fill(Theme.Color.primaryTint.opacity(0.07))
        )
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.primaryTint.opacity(0.25), lineWidth: 1)
        )
        .padding(.horizontal, Spacing.s4)
        .padding(.bottom, Spacing.s2)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("reinventedPulse.answerCard")
    }

    private func citationChip(_ citation: PulseAskCitation) -> some View {
        Button { onCitation(citation) } label: {
            HStack(spacing: 5) {
                Icon(citationIcon(citation.kind), size: 12, strokeWidth: 2.2, color: Theme.Color.primaryTint)
                Text(citation.title)
                    .pulseFont(sized: 12, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .lineLimit(1)
            }
            .padding(.horizontal, 10)
            .frame(minHeight: 30)
            .background(Theme.Color.appSurface, in: Capsule())
            .overlay(Capsule().stroke(Theme.Color.appBorder, lineWidth: 1))
            .pointerLift(cornerRadius: Radii.pill)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("reinventedPulse.answer.citation.\(citation.id)")
    }

    private func citationIcon(_ kind: String) -> PantopusIcon {
        switch kind {
        case "plan": .calendar
        case "business", "listing": .store
        case "moment": .mapPin
        default: .fileText
        }
    }
}

/// Starter chips + recent asks shown when the Pulse lens is focused and empty.
struct ReinventedPulseStarterChips: View {
    let recents: [String]
    let onPickQuery: (String) -> Void
    let onClearRecents: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    ForEach(ReinventedPulseSuggestModel.defaultStarters) { starter in
                        Button { onPickQuery(starter.query) } label: {
                            HStack(spacing: 5) {
                                Icon(starterIcon(starter.icon), size: 13, strokeWidth: 2.2, color: Theme.Color.primaryTint)
                                Text(starter.label)
                                    .pulseFont(sized: 12.5, weight: .semibold)
                                    .foregroundStyle(Theme.Color.appText)
                            }
                            .padding(.horizontal, 11)
                            .frame(minHeight: 34)
                            .background(Capsule().fill(.regularMaterial))
                            .overlay(Capsule().stroke(Theme.Color.appBorder, lineWidth: 0.75))
                            .pointerLift(cornerRadius: Radii.pill)
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("reinventedPulse.starter.\(starter.id)")
                    }
                }
            }
            if !recents.isEmpty {
                VStack(alignment: .leading, spacing: 0) {
                    HStack {
                        Text("RECENT")
                            .font(.system(size: 10.5, weight: .bold))
                            .kerning(0.7)
                            .foregroundStyle(Theme.Color.appTextMuted)
                        Spacer()
                        Button("Clear", action: onClearRecents)
                            .pulseFont(sized: 12, weight: .semibold)
                            .foregroundStyle(Theme.Color.primaryTint)
                    }
                    .padding(.horizontal, Spacing.s3)
                    .padding(.top, Spacing.s2)
                    .padding(.bottom, 4)
                    ForEach(recents, id: \.self) { recent in
                        Button { onPickQuery(recent) } label: {
                            HStack(spacing: Spacing.s2) {
                                Icon(.clock, size: 14, strokeWidth: 2, color: Theme.Color.appTextMuted)
                                Text(recent)
                                    .pulseFont(sized: 14)
                                    .foregroundStyle(Theme.Color.appText)
                                    .lineLimit(1)
                                Spacer(minLength: 0)
                            }
                            .padding(.horizontal, Spacing.s3)
                            .frame(minHeight: 40)
                            .contentShape(Rectangle())
                            .pointerRowHover()
                        }
                        .buttonStyle(.plain)
                    }
                }
                .background(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).fill(.regularMaterial))
            }
        }
    }

    private func starterIcon(_ name: String) -> PantopusIcon {
        switch name {
        case "calendar": .calendar
        case "coffee": .coffee
        case "search": .search
        default: .sparkles
        }
    }
}

/// Grouped live autocomplete rows (Businesses, Plans, Posts & Moments, People) inside `ReinventedLensField`.
struct ReinventedPulseSuggestRows: View {
    let response: PulseSuggestResponse
    let pickers: ReinventedPulseLensPickers

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if !response.businesses.isEmpty {
                sectionLabel("BUSINESSES NEARBY")
                ForEach(response.businesses) { biz in
                    row(SuggestRowData(
                        icon: .store,
                        title: biz.title,
                        subtitle: [biz.subtitle ?? biz.category, biz.openNow == true ? "Open" : nil]
                            .compactMap { $0 }.joined(separator: " \u{00B7} "),
                        trailing: biz.distanceM.map { BusinessMapWords.distance(meters: $0) },
                        id: "biz.\(biz.id)"
                    )) { pickers.onPickBusiness?(biz) }
                }
                Divider()
            }
            if !response.plans.isEmpty {
                sectionLabel("PLANS & EVENTS")
                ForEach(response.plans) { plan in
                    row(SuggestRowData(
                        icon: .calendar,
                        title: plan.title,
                        subtitle: plan.subtitle ?? "Upcoming plan",
                        trailing: nil,
                        id: "plan.\(plan.id)"
                    )) { pickers.onPickPlan?(plan) }
                }
                Divider()
            }
            if !response.posts.isEmpty {
                sectionLabel("POSTS & MOMENTS")
                ForEach(response.posts) { post in
                    row(SuggestRowData(
                        icon: post.kind == "moment" ? .mapPin : .fileText,
                        title: post.title,
                        subtitle: post.subtitle ?? "In view",
                        trailing: nil,
                        id: "post.\(post.id)"
                    )) { pickers.onPickPost?(post) }
                }
                Divider()
            }
            if !response.people.isEmpty {
                sectionLabel("PEOPLE")
                ForEach(response.people) { person in
                    row(SuggestRowData(
                        icon: .user,
                        title: person.title,
                        subtitle: person.subtitle ?? "@\(person.username)",
                        trailing: nil,
                        id: "person.\(person.id)"
                    )) { pickers.onPickPerson?(person) }
                }
                Divider()
            }
        }
    }

    private func sectionLabel(_ title: String) -> some View {
        Text(title)
            .font(.system(size: 10.5, weight: .bold))
            .kerning(0.7)
            .foregroundStyle(Theme.Color.appTextMuted)
            .padding(.horizontal, Spacing.s3)
            .padding(.top, 8)
            .padding(.bottom, 2)
    }

    private struct SuggestRowData {
        let icon: PantopusIcon
        let title: String
        let subtitle: String
        let trailing: String?
        let id: String
    }

    private func row(_ data: SuggestRowData, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: Spacing.s2) {
                Icon(data.icon, size: 15, strokeWidth: 2.1, color: Theme.Color.primaryTint)
                VStack(alignment: .leading, spacing: 1) {
                    Text(data.title)
                        .pulseFont(sized: 14, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                        .lineLimit(1)
                    if !data.subtitle.isEmpty {
                        Text(data.subtitle)
                            .pulseFont(sized: 12)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .lineLimit(1)
                    }
                }
                Spacer(minLength: 4)
                if let trailing = data.trailing {
                    Text(trailing)
                        .pulseFont(sized: 11.5, weight: .semibold)
                        .foregroundStyle(Theme.Color.appTextMuted)
                }
            }
            .padding(.horizontal, Spacing.s3)
            .padding(.vertical, 6)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
            .pointerRowHover()
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("reinventedPulse.lens.\(data.id)")
    }
}
