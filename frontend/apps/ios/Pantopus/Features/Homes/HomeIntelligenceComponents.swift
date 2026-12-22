//
//  HomeIntelligenceComponents.swift
//  Pantopus
//
//  The Home Intelligence stack rendered under the dashboard's Overview
//  tab: health-score ring, seasonal checklist, property value, and bill
//  trends. Mirrors RN's `components/home/{HealthScoreRing,
//  SeasonalChecklist,PropertyValueCard,BillTrendChart}.tsx`.
//
//  Every card owns its four states (loading / loaded / empty / error) so
//  a single failing read never blanks the dashboard.
//
// swiftlint:disable file_length large_tuple

import SwiftUI

// MARK: - Health score ring

/// `GET /api/homes/:id/health-score` — 0-100 composite with the single
/// highest-leverage next action.
struct HealthScoreRingCard: View {
    let state: HomeIntelligenceCardState<HomeHealthScoreDTO>
    /// Receives a dashboard action id ("view_bills", "view_emergency", …).
    let onAction: (String) -> Void
    let onRetry: () -> Void

    private static let ringSize: CGFloat = 120
    private static let ringWidth: CGFloat = 8

    var body: some View {
        DashboardCard(title: "Home health", accent: Theme.Color.home) {
            switch state {
            case .loading:
                loadingBody
            case .forbidden:
                unavailableBody(message: "You don't have access to this home's health score.")
            case let .failed(message):
                errorBody(message: message)
            case let .loaded(score):
                if score.isBrandNewHome {
                    onboardingBody
                } else {
                    scoreBody(score)
                }
            }
        }
        .accessibilityIdentifier("homeDashboard_healthScoreCard")
    }

    // MARK: States

    private var loadingBody: some View {
        VStack(spacing: Spacing.s3) {
            Shimmer(width: Self.ringSize, height: Self.ringSize, cornerRadius: Self.ringSize / 2)
            Shimmer(width: 180, height: 12)
            Shimmer(width: 120, height: 12)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, Spacing.s2)
    }

    private func errorBody(message: String) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("Couldn't load home health")
                .pantopusTextStyle(.small)
                .fontWeight(.semibold)
                .foregroundStyle(Theme.Color.appText)
            Text(message)
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .frame(maxWidth: .infinity, alignment: .leading)
            Button(action: onRetry) {
                Text("Retry")
                    .pantopusTextStyle(.caption)
                    .fontWeight(.semibold)
                    .foregroundStyle(Theme.Color.primaryInk)
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                    .pointerHighlightsWords()
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("homeDashboard_healthScoreRetry")
        }
        .padding(.vertical, Spacing.s2)
    }

    private func unavailableBody(message: String) -> some View {
        Text(message)
            .pantopusTextStyle(.caption)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.vertical, Spacing.s2)
    }

    private var onboardingBody: some View {
        VStack(spacing: Spacing.s3) {
            ZStack {
                Circle().fill(Theme.Color.homeBg).frame(width: 64, height: 64)
                Icon(.home, size: 28, color: Theme.Color.home)
            }
            Text("Let's set up your home")
                .pantopusTextStyle(.body)
                .fontWeight(.semibold)
                .foregroundStyle(Theme.Color.appText)
            Text("Complete these steps to see your Home Health Score")
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)

            VStack(spacing: Spacing.s2) {
                quickWin(icon: .siren, label: "Add an emergency contact", actionId: "view_emergency")
                quickWin(icon: .fileText, label: "Upload a home document", actionId: "view_docs")
                quickWin(icon: .users, label: "Invite a household member", actionId: "add_member")
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, Spacing.s2)
    }

    private func quickWin(icon: PantopusIcon, label: String, actionId: String) -> some View {
        Button { onAction(actionId) } label: {
            HStack(spacing: Spacing.s3) {
                Icon(icon, size: 18, color: Theme.Color.primaryInk)
                Text(label)
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appText)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Icon(.chevronRight, size: 14, color: Theme.Color.appTextMuted)
            }
            .padding(.horizontal, Spacing.s3)
            .frame(minHeight: 44)
            .overlay(
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .contentShape(Rectangle())
            .pointerHighlight(cornerRadius: Radii.md)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("homeDashboard_healthQuickWin_\(actionId)")
    }

    private func scoreBody(_ score: HomeHealthScoreDTO) -> some View {
        let tint = Self.tint(for: score.score)
        return VStack(spacing: Spacing.s3) {
            ZStack {
                Circle()
                    .stroke(Theme.Color.appSurfaceSunken, lineWidth: Self.ringWidth)
                Circle()
                    .trim(from: 0, to: min(max(Double(score.score) / 100, 0), 1))
                    .stroke(tint, style: StrokeStyle(lineWidth: Self.ringWidth, lineCap: .round))
                    .rotationEffect(.degrees(-90))
                VStack(spacing: Spacing.s0) {
                    Text("\(score.score)")
                        .font(.system(size: 34, weight: .bold))
                        .foregroundStyle(tint)
                    Text("/100")
                        .pantopusTextStyle(.caption)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
            .frame(width: Self.ringSize, height: Self.ringSize)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Home health score \(score.score) out of 100")

            if let issue = score.topIssue {
                Text(issue)
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .multilineTextAlignment(.center)
                    .lineLimit(2)
            }

            if let action = score.topAction, let actionId = Self.actionId(for: action.route) {
                Button { onAction(actionId) } label: {
                    HStack(spacing: Spacing.s1) {
                        Text(action.label)
                            .pantopusTextStyle(.caption)
                            .fontWeight(.semibold)
                            .foregroundStyle(tint)
                        Icon(.arrowRight, size: 12, color: tint)
                    }
                    .padding(.horizontal, Spacing.s4)
                    .frame(minHeight: 44)
                    .overlay(Capsule().stroke(tint.opacity(0.4), lineWidth: 1))
                    .contentShape(Rectangle())
                    .pointerHighlight(cornerRadius: Radii.pill)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("homeDashboard_healthTopAction")
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, Spacing.s2)
    }

    private static func tint(for score: Int) -> Color {
        if score >= 75 { return Theme.Color.success }
        if score >= 40 { return Theme.Color.warning }
        return Theme.Color.error
    }

    /// Map the backend's `topAction.route` (`homeHealthService.js:129`)
    /// onto a dashboard action id. `/dashboard` targets the checklist card
    /// directly below, so it renders no chip. The maintenance score counts
    /// open Home issues, so its chip opens the Issues list.
    static func actionId(for route: String) -> String? {
        let path = route.split(separator: "/").last.map(String.init) ?? ""
        switch path {
        case "maintenance": return "view_issues"
        // Launch cut #7 (Household extras): no chip into the hidden Bills section.
        case "bills": return LaunchFeatures.householdExtras ? "view_bills" : nil
        case "emergency": return "view_emergency"
        case "members": return "add_member"
        case "documents", "docs": return "view_docs"
        default: return nil
        }
    }
}

// MARK: - Seasonal checklist

/// `GET /api/homes/:id/seasonal-checklist` +
/// `PATCH …/seasonal-checklist/:itemId`.
struct SeasonalChecklistCard: View {
    let state: HomeIntelligenceCardState<SeasonalChecklistDTO>
    let pendingItemIds: Set<String>
    var canEdit = true
    /// The failure is a change the server didn't confirm; the checklist
    /// itself loaded.
    var changeFailed = false
    let onComplete: (String) -> Void
    let onSkip: (String) -> Void
    let onHireHelp: (SeasonalChecklistItemDTO) -> Void
    let onGenerate: () -> Void
    let onRetry: () -> Void

    @State private var carryoverExpanded = false

    var body: some View {
        DashboardCard(title: "Seasonal checklist", accent: Theme.Color.success) {
            switch state {
            case .loading:
                loadingBody
            case .forbidden:
                Text("You don't have access to this home's checklist.")
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.vertical, Spacing.s2)
            case let .failed(message):
                errorBody(message: message)
            case let .loaded(checklist):
                if checklist.items.isEmpty {
                    emptyBody(noCampaign: checklist.season.key == "none")
                } else {
                    loadedBody(checklist)
                }
            }
        }
        .accessibilityIdentifier("homeDashboard_seasonalChecklistCard")
    }

    private var loadingBody: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Shimmer(width: 160, height: 14)
            Shimmer(height: 4, cornerRadius: Radii.xs)
            ForEach(0..<3, id: \.self) { _ in
                Shimmer(height: 20)
            }
        }
        .padding(.vertical, Spacing.s2)
    }

    private func errorBody(message: String) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            // A lost reply may have committed the change, so the headline
            // doesn't claim it failed; the message and Retry settle it.
            Text(changeFailed ? "Your change may not have been saved" : "Couldn't load the seasonal checklist")
                .pantopusTextStyle(.small)
                .fontWeight(.semibold)
                .foregroundStyle(Theme.Color.appText)
            Text(message)
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .frame(maxWidth: .infinity, alignment: .leading)
            Button(action: onRetry) {
                Text("Retry")
                    .pantopusTextStyle(.caption)
                    .fontWeight(.semibold)
                    .foregroundStyle(Theme.Color.primaryInk)
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                    .pointerHighlightsWords()
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("homeDashboard_seasonalChecklistRetry")
        }
        .padding(.vertical, Spacing.s2)
    }

    private func emptyBody(noCampaign: Bool) -> some View {
        VStack(spacing: Spacing.s2) {
            Icon(.leaf, size: 28, color: Theme.Color.primaryInk)
            Text(noCampaign ? "No seasonal tasks right now" : "Your seasonal checklist is ready")
                .pantopusTextStyle(.small)
                .fontWeight(.semibold)
                .foregroundStyle(Theme.Color.appText)
            Text(noCampaign ? "There is no active seasonal campaign for your home’s region." :
                "Get personalized seasonal tasks for your home")
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
            if !noCampaign {
                Button(action: onGenerate) {
                    HStack(spacing: Spacing.s2) {
                        Icon(.sparkles, size: 14, color: Theme.Color.appTextInverse)
                        Text("Generate checklist")
                            .pantopusTextStyle(.small)
                            .fontWeight(.semibold)
                            .foregroundStyle(Theme.Color.appTextInverse)
                    }
                    .padding(.horizontal, Spacing.s4)
                    .frame(minHeight: 44)
                    .background(Theme.Color.primarySolid)
                    .clipShape(Capsule())
                    .pointerLift(cornerRadius: Radii.pill)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("homeDashboard_seasonalGenerateCTA")
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, Spacing.s3)
    }

    private func loadedBody(_ checklist: SeasonalChecklistDTO) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            HStack(spacing: Spacing.s2) {
                Icon(Self.seasonIcon(checklist.season.key), size: 18, color: Theme.Color.primary600)
                Text(checklist.season.label)
                    .pantopusTextStyle(.small)
                    .fontWeight(.semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .lineLimit(1)
                Spacer(minLength: Spacing.s2)
                Text("\(checklist.progress.completed)/\(checklist.progress.total) reviewed")
                    .pantopusTextStyle(.caption)
                    .fontWeight(.semibold)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }

            ProgressTrack(percentage: checklist.progress.percentage)

            // Checking items off needs home.edit; say so instead of showing dead checkboxes.
            if !canEdit, checklist.items.contains(where: { $0.status == "pending" }) {
                Text("Only people who can edit this Home can check these off.")
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("homeDashboard_seasonalChecklistReadOnly")
            }

            VStack(spacing: Spacing.s0) {
                ForEach(checklist.items) { item in
                    row(item)
                }
            }

            if let carryover = checklist.carryover, !carryover.items.isEmpty {
                Button { carryoverExpanded.toggle() } label: {
                    HStack(spacing: Spacing.s2) {
                        Icon(
                            carryoverExpanded ? .chevronDown : .chevronRight,
                            size: 14,
                            color: Theme.Color.appTextSecondary
                        )
                        Text("From last season (\(carryover.season.label))")
                            .pantopusTextStyle(.caption)
                            .fontWeight(.semibold)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .frame(maxWidth: .infinity, alignment: .leading)
                        // Only items still to do; a skip or completion updates the row in place.
                        Text("\(carryover.items.filter { $0.status == "pending" }.count) remaining")
                            .pantopusTextStyle(.caption)
                            .foregroundStyle(Theme.Color.appTextMuted)
                    }
                    .frame(minHeight: 44)
                    .pointerRowHover(outset: Spacing.s2)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("homeDashboard_seasonalCarryoverToggle")

                if carryoverExpanded {
                    VStack(spacing: Spacing.s0) {
                        ForEach(carryover.items) { item in
                            row(item)
                        }
                    }
                }
            }
        }
        .padding(.vertical, Spacing.s1)
    }

    private func row(_ item: SeasonalChecklistItemDTO) -> some View {
        let pending = pendingItemIds.contains(item.id)
        let done = item.isResolved
        return HStack(spacing: Spacing.s2) {
            Button { if !done { onComplete(item.id) } } label: {
                Icon(Self.statusIcon(item.status), size: 22, color: Self.statusTint(item.status))
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
                    .pointerHighlight()
            }
            .buttonStyle(.plain)
            .disabled(done || pending || !canEdit)
            .accessibilityIdentifier("homeDashboard_seasonalItemToggle_\(item.id)")
            .accessibilityLabel(done ? "\(item.title), \(item.status)" : "Mark \(item.title) complete")

            VStack(alignment: .leading, spacing: Spacing.s0) {
                Text(item.title)
                    .pantopusTextStyle(.small)
                    .foregroundStyle(done ? Theme.Color.appTextSecondary : Theme.Color.appText)
                    .strikethrough(done)
                    .fixedSize(horizontal: false, vertical: true)
                if let description = item.description, !done, !description.isEmpty {
                    Text(description)
                        .pantopusTextStyle(.caption)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)

            if item.status == "pending", canEdit {
                Button { onSkip(item.id) } label: {
                    Icon(.x, size: 16, color: Theme.Color.appTextSecondary)
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                        .pointerHighlight()
                }
                .buttonStyle(.plain)
                .disabled(pending)
                .accessibilityIdentifier("homeDashboard_seasonalItemSkip_\(item.id)")
                .accessibilityLabel("Skip \(item.title)")

                // Launch cut #4 (Open gigs): the checklist's "Hire" path posts an
                // open task; Skip stays.
                if item.gigCategory != nil, LaunchFeatures.openGigs {
                    Button { onHireHelp(item) } label: {
                        Text("Hire")
                            .pantopusTextStyle(.caption)
                            .fontWeight(.bold)
                            .foregroundStyle(Theme.Color.appTextInverse)
                            .padding(.horizontal, Spacing.s3)
                            .frame(minHeight: 32)
                            .background(Theme.Color.primarySolid)
                            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                            .pointerLift(cornerRadius: Radii.md)
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("homeDashboard_seasonalItemHire_\(item.id)")
                    .accessibilityLabel("Hire help for \(item.title)")
                }
            }
        }
        .opacity(pending ? 0.5 : 1)
    }

    static func seasonIcon(_ key: String) -> PantopusIcon {
        if key.contains("winter") || key.contains("ice") { return .snowflake }
        if key.contains("summer") || key.contains("dry") { return .sun }
        if key.contains("smoke") { return .cloud }
        if key.contains("holiday") { return .gift }
        return .leaf
    }

    private static func statusIcon(_ status: String) -> PantopusIcon {
        switch status {
        case "completed": .checkCircle
        case "skipped": .xCircle
        case "hired": .briefcase
        default: .circle
        }
    }

    private static func statusTint(_ status: String) -> Color {
        switch status {
        case "completed": Theme.Color.success
        case "skipped": Theme.Color.appTextSecondary
        case "hired": Theme.Color.business
        default: Theme.Color.appTextMuted
        }
    }
}

private struct ProgressTrack: View {
    let percentage: Int

    var body: some View {
        GeometryReader { geo in
            ZStack(alignment: .leading) {
                Capsule().fill(Theme.Color.appSurfaceSunken)
                Capsule()
                    .fill(tint)
                    .frame(width: geo.size.width * min(max(Double(percentage) / 100, 0), 1))
            }
        }
        .frame(height: 4)
    }

    private var tint: Color {
        if percentage >= 100 { return Theme.Color.success }
        if percentage >= 50 { return Theme.Color.warning }
        return Theme.Color.primary600
    }
}

// MARK: - Property value

/// `GET /api/homes/:id/property-value`.
struct PropertyValueCard: View {
    let state: HomeIntelligenceCardState<HomePropertyValueDTO>
    let onRetry: () -> Void

    var body: some View {
        DashboardCard(title: title, accent: Theme.Color.primary600) {
            switch state {
            case .loading:
                VStack(alignment: .leading, spacing: Spacing.s2) {
                    Shimmer(width: 140, height: 28)
                    Shimmer(width: 120, height: 12)
                    Shimmer(width: 180, height: 12)
                }
                .padding(.vertical, Spacing.s2)
            case .forbidden:
                note("You don't have access to this home's valuation.")
            case let .failed(message):
                VStack(alignment: .leading, spacing: Spacing.s2) {
                    Text("Couldn't load the property value")
                        .pantopusTextStyle(.small)
                        .fontWeight(.semibold)
                        .foregroundStyle(Theme.Color.appText)
                    Text(message)
                        .pantopusTextStyle(.caption)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    Button(action: onRetry) {
                        Text("Retry")
                            .pantopusTextStyle(.caption)
                            .fontWeight(.semibold)
                            .foregroundStyle(Theme.Color.primaryInk)
                            .frame(minHeight: 44)
                            .contentShape(Rectangle())
                            .pointerHighlightsWords()
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("homeDashboard_propertyValueRetry")
                }
                .padding(.vertical, Spacing.s2)
            case let .loaded(value):
                if let card = value.valueCard {
                    recordBody(value, card: card)
                } else if let estimate = value.estimatedValue {
                    loadedBody(value, estimate: estimate)
                } else {
                    unavailableBody
                }
            }
        }
        .accessibilityIdentifier("homeDashboard_propertyValueCard")
    }

    /// The record may say what the number is ("County market value").
    private var title: String {
        if case let .loaded(value) = state, let title = value.valueCard?.title ?? value.valueTitle { return title }
        return "Estimated home value"
    }

    private func note(_ text: String) -> some View {
        Text(text)
            .pantopusTextStyle(.caption)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.vertical, Spacing.s2)
    }

    private var unavailableBody: some View {
        VStack(spacing: Spacing.s2) {
            Icon(.trendingUp, size: 26, color: Theme.Color.primaryInk)
            Text("No estimate available")
                .pantopusTextStyle(.small)
                .fontWeight(.semibold)
                .foregroundStyle(Theme.Color.appText)
            Text("No property estimate is available for this Home right now.")
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, Spacing.s3)
    }

    /// The server's card: what the county says, the last sale and the area's price change, each labeled.
    private func recordBody(_ value: HomePropertyValueDTO, card: HomeValueCardDTO) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if let number = card.value {
                Text(number)
                    .font(.system(size: 28, weight: .bold))
                    .foregroundStyle(Theme.Color.appText)
            } else if let message = card.emptyMessage {
                Text(message)
                    .pantopusTextStyle(.small)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }

            HomeValueCardDetails(card: card)

            if !details(value).isEmpty {
                Text(details(value).joined(separator: " - "))
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }

            if let source = card.source {
                Text(source)
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextMuted)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.vertical, Spacing.s1)
    }

    private func loadedBody(_ value: HomePropertyValueDTO, estimate: Double) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text(HomeDashboardProjection.fullCurrency(estimate))
                .font(.system(size: 28, weight: .bold))
                .foregroundStyle(Theme.Color.appText)

            if let low = value.valueRangeLow, let high = value.valueRangeHigh {
                Text(
                    "\(HomeDashboardProjection.compactCurrency(low)) - "
                        + HomeDashboardProjection.compactCurrency(high)
                )
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
            }

            if let trend = trendMeta(value.zipMedianSalePriceTrend) {
                HStack(spacing: Spacing.s1) {
                    Icon(trend.icon, size: 14, color: trend.color)
                    Text(trend.label)
                        .pantopusTextStyle(.caption)
                        .fontWeight(.semibold)
                        .foregroundStyle(trend.color)
                }
            }

            if !details(value).isEmpty {
                Text(details(value).joined(separator: " - "))
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }

            if let label = value.provenance?.label {
                Text(label)
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextMuted)
                    .fixedSize(horizontal: false, vertical: true)
            } else if let updated = HomeDashboardProjection.monthYear(value.lastUpdated) {
                Text("Updated \(updated)")
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextMuted)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.vertical, Spacing.s1)
    }

    private func details(_ value: HomePropertyValueDTO) -> [String] {
        var chips: [String] = []
        if let year = value.yearBuilt { chips.append("Built \(year)") }
        if let sqft = value.sqft { chips.append("\(sqft) sqft") }
        return chips
    }

    private func trendMeta(_ trend: String?) -> (icon: PantopusIcon, color: Color, label: String)? {
        switch trend {
        case "up": (.arrowUp, Theme.Color.success, "Trending up in your ZIP")
        case "down": (.arrowDown, Theme.Color.error, "Trending down in your ZIP")
        case "flat": (.arrowRight, Theme.Color.appTextSecondary, "Flat trend in your ZIP")
        default: nil
        }
    }
}

/// The value card's rows, notes and the area's price change, as the server wrote
/// them. The Home page and Place's Value block both draw these.
struct HomeValueCardDetails: View {
    let card: HomeValueCardDTO

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            ForEach(card.rows, id: \.id) { row in
                HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
                    Text(row.label)
                        .pantopusTextStyle(.caption)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                    Spacer(minLength: 0)
                    Text(row.value)
                        .pantopusTextStyle(.caption)
                        .fontWeight(.semibold)
                        .foregroundStyle(Theme.Color.appText)
                        .multilineTextAlignment(.trailing)
                }
            }
            ForEach(card.notes, id: \.self) { note in
                Text(note)
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if let trend = card.areaTrend {
                HStack(alignment: .firstTextBaseline, spacing: Spacing.s1) {
                    Icon(icon(trend.direction), size: 14, color: color(trend.direction))
                    VStack(alignment: .leading, spacing: 2) {
                        Text(trend.label)
                            .pantopusTextStyle(.caption)
                            .fontWeight(.semibold)
                            .foregroundStyle(color(trend.direction))
                            .fixedSize(horizontal: false, vertical: true)
                        if let note = trend.note {
                            Text(note)
                                .pantopusTextStyle(.caption)
                                .foregroundStyle(Theme.Color.appTextMuted)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                }
            }
        }
    }

    private func icon(_ direction: String) -> PantopusIcon {
        switch direction {
        case "up": .arrowUp
        case "down": .arrowDown
        default: .arrowRight
        }
    }

    private func color(_ direction: String) -> Color {
        switch direction {
        case "up": Theme.Color.success
        case "down": Theme.Color.error
        default: Theme.Color.appTextSecondary
        }
    }
}

// MARK: - Bill trends

/// `GET /api/homes/:id/bill-trends`. 403s for members without finance
/// permission — the card hides itself in that case.
/// Who may change the Home's anonymous bill sharing, and the save in flight.
struct BillSharingState: Equatable {
    var canChange = false
    var isSaving = false
    var failed = false
}

struct BillTrendsCard: View {
    let state: HomeIntelligenceCardState<HomeBillTrendsDTO>
    var currency = "USD"
    var currencies = ["USD"]
    var sharing = BillSharingState()
    var onCurrencyChange: (String) -> Void = { _ in }
    var onSharingChange: (Bool) -> Void = { _ in }
    let onRetry: () -> Void

    var body: some View {
        Group {
            switch state {
            case .forbidden:
                EmptyView()
            default:
                DashboardCard(title: "Bill trends", accent: Theme.Color.warning) {
                    HStack {
                        Text("Currency").pantopusTextStyle(.small)
                        Spacer()
                        Picker("Currency", selection: Binding(get: { currency }, set: onCurrencyChange)) {
                            ForEach(currencies, id: \.self) { Text($0).tag($0) }
                        }
                        .pickerStyle(.menu)
                        .labelsHidden()
                        .fixedSize(horizontal: true, vertical: false)
                        .frame(minHeight: 44)
                        .accessibilityIdentifier("homeDashboard_billCurrency")
                    }
                    content
                }
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("homeDashboard_billTrendsCard")
            }
        }
    }

    @ViewBuilder
    private var content: some View {
        switch state {
        case .loading:
            VStack(alignment: .leading, spacing: Spacing.s2) {
                Shimmer(height: 16)
                Shimmer(height: 16)
            }
            .padding(.vertical, Spacing.s2)
        case .forbidden:
            EmptyView()
        case let .failed(message):
            VStack(alignment: .leading, spacing: Spacing.s2) {
                Text("Couldn't load bill trends")
                    .pantopusTextStyle(.small)
                    .fontWeight(.semibold)
                    .foregroundStyle(Theme.Color.appText)
                Text(message)
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Button(action: onRetry) {
                    Text("Retry")
                        .pantopusTextStyle(.caption)
                        .fontWeight(.semibold)
                        .foregroundStyle(Theme.Color.primaryInk)
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                        .pointerHighlightsWords()
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("homeDashboard_billTrendsRetry")
            }
            .padding(.vertical, Spacing.s2)
        case let .loaded(trends):
            if !HomeBillPresentation.isCurrent(trends, currency: currency) {
                VStack(alignment: .leading, spacing: Spacing.s2) {
                    Text("Current bill information is unavailable. Retry to check the current format and amounts.")
                        .pantopusTextStyle(.caption)
                    Button(action: onRetry) {
                        Text("Retry").frame(minHeight: 44).contentShape(Rectangle()).pointerHighlightsWords()
                    }
                    .accessibilityIdentifier("homeDashboard_billTrendsRetry")
                }
            } else {
                if trends.billsByType.isEmpty {
                    Text("No paid \(currency) bills with a period start in the last 24 months.")
                        .pantopusTextStyle(.caption)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.vertical, Spacing.s2)
                } else {
                    VStack(spacing: Spacing.s0) {
                        ForEach(trends.billsByType.keys.sorted(), id: \.self) { key in
                            if let series = trends.billsByType[key] {
                                BillTrendRow(
                                    billType: key,
                                    series: series,
                                    benchmark: trends.benchmarks[key],
                                    currency: trends.currency ?? "USD"
                                )
                            }
                        }
                    }
                }
                BillSharingRow(optedIn: trends.billBenchmarkOptIn, state: sharing, onChange: onSharingChange)
            }
        }
    }
}

/// The anonymous neighborhood comparison is opt-in per Home (as on the web).
private struct BillSharingRow: View {
    let optedIn: Bool
    let state: BillSharingState
    let onChange: (Bool) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            if state.canChange {
                Toggle(isOn: Binding(get: { optedIn }, set: onChange)) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Share bill data anonymously")
                            .pantopusTextStyle(.small)
                            .fontWeight(.semibold)
                            .foregroundStyle(Theme.Color.appText)
                        Text("Help homes near you compare costs. Only averages are shared — never individual amounts.")
                            .pantopusTextStyle(.caption)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                }
                .tint(Theme.Color.home)
                .disabled(state.isSaving)
                .frame(minHeight: 44)
                .accessibilityIdentifier("homeDashboard_billSharing")
            } else {
                Text("Bill sharing is \(optedIn ? "on" : "off").")
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            if state.failed {
                Text("Couldn't change bill sharing. Try again.")
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.error)
            }
        }
        .padding(.top, Spacing.s2)
    }
}

private struct BillTrendRow: View {
    let billType: String
    let series: HomeBillTrendSeriesDTO
    let benchmark: HomeBillBenchmarkDTO?
    let currency: String

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            summary
            DisclosureGroup("Monthly totals") {
                HStack {
                    Text("Month")
                    Spacer()
                    Text("Your home")
                }
                .font(Theme.Font.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
                ForEach(series.months.indices, id: \.self) { index in
                    VStack(alignment: .leading, spacing: Spacing.s1) {
                        HStack {
                            Text(HomeBillPresentation.month(series.months[index]))
                            Spacer()
                            Text(HomeBillPresentation.amount(series.amounts[index], currency: currency))
                                .fontWeight(.semibold)
                        }
                        Text(monthlyComparison(index))
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                    .font(Theme.Font.caption)
                    .padding(.vertical, Spacing.s2)
                    .accessibilityElement(children: .combine)
                    .accessibilityLabel(monthlyLabel(index))
                }
            }
            .font(Theme.Font.caption)
            .accessibilityIdentifier("homeDashboard_billMonths_\(billType)")
        }
    }

    private var summary: some View {
        HStack(spacing: Spacing.s3) {
            VStack(alignment: .leading, spacing: Spacing.s0) {
                Text(HomeDashboardProjection.humanized(billType) ?? billType)
                    .pantopusTextStyle(.small)
                    .fontWeight(.semibold)
                    .foregroundStyle(Theme.Color.appText)
                if let note = benchmarkNote {
                    Text(note)
                        .pantopusTextStyle(.caption)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)

            if let latest = series.amounts.last {
                Text(HomeBillPresentation.amount(latest, currency: currency))
                    .pantopusTextStyle(.small)
                    .fontWeight(.semibold)
                    .foregroundStyle(Theme.Color.appText)
            }
        }
        .padding(.vertical, Spacing.s3)
        .accessibilityElement(children: .combine)
    }

    private var benchmarkNote: String? {
        HomeBillPresentation.note(series: series, benchmark: benchmark, currency: currency)
    }

    private func monthlyComparison(_ index: Int) -> String {
        let month = series.months[index]
        guard let benchmark, !benchmark.insufficientData,
              let peerIndex = benchmark.months.firstIndex(of: month),
              benchmark.avgAmounts.indices.contains(peerIndex) else { return "No comparison for this month" }
        return "Nearby average: \(HomeBillPresentation.amount(benchmark.avgAmounts[peerIndex], currency: currency))"
    }

    private func monthlyLabel(_ index: Int) -> String {
        let amount = HomeBillPresentation.amount(series.amounts[index], currency: currency)
        let month = HomeBillPresentation.month(series.months[index], spoken: true)
        return "Monthly total for \(month). Your home: \(amount). \(monthlyComparison(index))"
    }
}
