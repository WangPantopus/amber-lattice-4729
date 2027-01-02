//
//  OrderReturnSection.swift
//  Pantopus
//
//  Returns on the item's page, in the bag and on the buyer's order: the shop's rule, the button while something can go back, and
//  the card "Your return". Every sentence is the server's.
//

import SwiftUI

/// "Returns", the rule in bold and what goes with it: on an item's page and on an order.
struct ReturnRuleCard: View {
    var heading = "Returns"
    let rule: ReturnRuleDTO?
    /// What this order says besides.
    var line: String?
    let identifier: String

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            Text(verbatim: heading)
                .scaledFont(15, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            if let rule {
                Text(verbatim: rule.title)
                    .scaledFont(14, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
            }
            ForEach([rule?.line, rule?.cantLine, line].compactMap(\.self), id: \.self) { words in
                Text(verbatim: words)
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
        }
        .fixedSize(horizontal: false, vertical: true)
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier(identifier)
    }
}

/// The same rule as one quiet row of the bag, above its total.
struct ReturnRuleRow: View {
    let rule: ReturnRuleDTO
    let identifier: String

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(verbatim: rule.title)
                .scaledFont(13, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
            ForEach([rule.line, rule.cantLine].compactMap(\.self), id: \.self) { words in
                Text(verbatim: words)
                    .scaledFont(12.5)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
        }
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier(identifier)
    }
}

/// "Send something back", under "Something was wrong".
@MainActor
struct OrderReturnStart: View {
    let returns: OrderReturnsDTO
    let model: OrderReturnModel

    var body: some View {
        if returns.choose != nil, let action = returns.action(.start) {
            VStack(spacing: Spacing.s1) {
                GhostButton(title: action.label) { model.openAsk(returns) }
                    .accessibilityIdentifier("orderReturn.open")
                if let line = action.line {
                    Text(verbatim: line)
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .multilineTextAlignment(.center)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity)
                }
            }
        }
    }
}

// MARK: - Your return

@MainActor
struct OrderReturnCard: View {
    let order: StorefrontOrderDTO
    let returns: OrderReturnsDTO
    let model: OrderReturnModel
    /// "Something was wrong"'s letter to the team is reused.
    let onWrite: @MainActor (_ about: String?) -> Void
    let onCopied: @MainActor () -> Void
    @State private var asksToKeep = false
    @State private var showsPhoto = false

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            head
            if !returns.progress.isEmpty { ReturnSteps(steps: returns.progress) }
            if !returns.items.isEmpty { items }
            if let place = returns.sendTo { sendTo(place) }
            ForEach(returns.facts, id: \.self) { fact in
                quiet(fact, ink: Theme.Color.appText)
            }
            if let sent = returns.sent { ReturnParcel(sent: sent, identifier: "orderReturn.tracking") }
            if let words = returns.refund?.words { reason(words) }
            if returns.hasPhoto { photo }
            if let problem = model.cardProblem {
                StorefrontNotice(icon: .alertCircle, text: problem, tone: .warning)
                    .accessibilityIdentifier("orderReturn.problem")
            }
            if !returns.actions.isEmpty { actions }
        }
        .padding(Spacing.s4)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("orderReturn.card.\(returns.state.rawValue)")
    }

    private var head: some View {
        VStack(alignment: .leading, spacing: 3) {
            quiet("Your return")
            if let title = returns.title {
                Text(verbatim: title)
                    .scaledFont(19, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityAddTraits([.isHeader, .updatesFrequently])
            }
            if let line = returns.line { quiet(line) }
        }
        .fixedSize(horizontal: false, vertical: true)
    }

    private var items: some View {
        VStack(alignment: .leading, spacing: 2) {
            ForEach(Array(returns.items.enumerated()), id: \.offset) { _, item in
                Text(verbatim: "\(item.quantity) \u{00D7} \(item.name)")
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    @ViewBuilder
    private func sendTo(_ place: OrderReturnsDTO.SendTo) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(returns.way == "in_person" ? "Bring it to" : returns.state == .sent ? "Sent to" : "Send it to")
                .scaledFont(15, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            if let name = place.name {
                VStack(alignment: .leading, spacing: 3) {
                    Text(verbatim: name)
                        .scaledFont(15, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                    ForEach([place.line1, place.line2].compactMap(\.self), id: \.self) { quiet($0) }
                }
                .textSelection(.enabled)
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("orderReturn.sendTo")
            } else if let words = place.words {
                quiet(words)
            }
        }
        .fixedSize(horizontal: false, vertical: true)
        if place.name != nil, returns.state != .sent, let text = place.text {
            GhostButton(title: "Copy address") {
                SensitivePasteboard.copy(text)
                onCopied()
            }
            .accessibilityIdentifier("orderReturn.copy")
        }
    }

    private func reason(_ words: String) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            if returns.state == .declined || returns.refund?.ofText != nil {
                Text(returns.state == .declined ? "Why \(order.business.name) said no" : "Why not all of it")
                    .scaledFont(15, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityAddTraits(.isHeader)
            }
            quiet("\u{201C}\(words)\u{201D}", ink: Theme.Color.appText)
        }
    }

    private var photo: some View {
        GhostButton(title: "Photo from \(order.business.name)") { showsPhoto = true }
            .accessibilityIdentifier("orderReturn.photo")
            .sheet(isPresented: $showsPhoto) {
                ReturnPhotoSheet(label: "The shop\u{2019}s photo of what came back") {
                    let answer: ReturnPhotoDTO = try await StorefrontAPI.send(StorefrontEndpoints.ownReturnPhoto(orderId: order.id))
                    return answer.url
                }
                .sheetLeavesScreenColumn()
            }
    }

    private var actions: some View {
        ForEach(Array(returns.actions.enumerated()), id: \.offset) { _, action in
            switch action.known {
            case .sent?:
                button(action) { model.openSent(returns) }
            case .keep?:
                button(action, isLoading: model.busy == "keep") { asksToKeep = true }
                    .confirmationDialog("Keep it?", isPresented: $asksToKeep, titleVisibility: .visible) {
                        Button("I\u{2019}m keeping it") { model.keep(order) }
                            .accessibilityIdentifier("orderReturn.keep.yes")
                        Button("Back", role: .cancel) {}
                    } message: {
                        Text(returns.state == .sent
                            ? "You said you sent it. If you end the return, nothing is refunded."
                            : "Your return ends, and nothing is refunded.")
                    }
            case .write?:
                button(action) { onWrite(action.about) }
            case .start?:
                if returns.choose != nil { button(action) { model.openAsk(returns) } }
            case .accept?, .decline?, .cameBack?, nil:
                EmptyView()
            }
        }
    }

    private func button(_ action: ReturnActionDTO, isLoading: Bool = false, tap: @escaping @MainActor () -> Void) -> some View {
        VStack(spacing: Spacing.s1) {
            PantopusButton(
                title: action.label,
                kind: action.style == "filled" ? .business : .ghost,
                isLoading: isLoading,
                isEnabled: model.busy == nil && (action.known == .write || NetworkMonitor.shared.isOnline)
            ) { tap() }
                .accessibilityIdentifier("orderReturn.\(action.kind)")
            if let line = action.line {
                quiet(line)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: .infinity)
            }
        }
    }

    private func quiet(_ words: String, ink: Color = Theme.Color.appTextSecondary) -> some View {
        Text(verbatim: words)
            .scaledFont(14)
            .foregroundStyle(ink)
            .fixedSize(horizontal: false, vertical: true)
    }
}

/// Asked, Accepted, Sent back, Refunded: what is behind it filled, the one it is on lit.
private struct ReturnSteps: View {
    let steps: [OrderReturnsDTO.Step]

    private var current: Int? {
        steps.lastIndex(where: \.done)
    }

    var body: some View {
        HStack(alignment: .top, spacing: Spacing.s2) {
            ForEach(Array(steps.enumerated()), id: \.offset) { index, step in
                VStack(spacing: 5) {
                    Capsule()
                        .fill(fill(index, done: step.done))
                        .frame(height: 6)
                    Text(verbatim: step.label)
                        .scaledFont(12, weight: index == current ? .bold : .medium)
                        .foregroundStyle(step.done ? Theme.Color.appText : Theme.Color.appTextMuted)
                        .multilineTextAlignment(.center)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .frame(maxWidth: .infinity)
            }
        }
        // Four names side by side, as the order's own steps.
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(current.map { "Step \($0 + 1) of \(steps.count): \(steps[$0].label)" } ?? "Not started")
        .accessibilityIdentifier("orderReturn.steps")
    }

    private func fill(_ index: Int, done: Bool) -> Color {
        // The last step is an end, as on the order's own steps.
        if index == current, index < steps.count - 1 { return Theme.Color.businessSolid }
        return done ? Theme.Color.successSolid : Theme.Color.appSurfaceSunken
    }
}

/// Who carries what was sent back, its number and the carrier's own page for it; for both sides.
@MainActor
struct ReturnParcel: View {
    let sent: ReturnSentDTO
    let identifier: String
    @Environment(\.openURL) private var openURL

    var body: some View {
        if let number = sent.number {
            VStack(alignment: .leading, spacing: 3) {
                Text(verbatim: sent.carrierName ?? "Tracking number")
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                Text(verbatim: number)
                    .scaledFont(15, weight: .bold)
                    .monospacedDigit()
                    .foregroundStyle(Theme.Color.appText)
                    .textSelection(.enabled)
            }
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityElement(children: .combine)
        }
        if let link = sent.trackingLink {
            GhostButton(title: "Track it") { openURL(link) }
                .accessibilityHint("Opens in your browser")
                .accessibilityIdentifier(identifier)
        }
    }
}

/// The photo of what came back. Its link ends after ten minutes, so each opening asks for a new one.
@MainActor
struct ReturnPhotoSheet: View {
    let label: String
    let load: @MainActor () async throws -> URL
    @State private var url: URL?
    @State private var problem: String?
    @Environment(\.dismiss) private var dismiss
    @ScaledMetric(relativeTo: .body) private var cardHeight: CGFloat = 560

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    if let url {
                        DeliveryPhotoImage(url: url, label: label, identifier: "returnPhoto.image")
                    } else if let problem {
                        StorefrontNotice(icon: .alertCircle, text: problem, tone: .error)
                        GhostButton(title: "Try again") { await read() }
                    } else {
                        Shimmer(height: 320, cornerRadius: Radii.lg)
                    }
                }
                .padding(Spacing.s4)
            }
            .background(Theme.Color.appBg)
            .navigationTitle("Photo")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } }
            }
        }
        .task { await read() }
        .hiddenInAppSwitcher()
        .frame(idealHeight: cardHeight)
        .presentationDetentsFittingContentOnIPad([.large])
        .closesOnEscape { dismiss() }
        .accessibilityIdentifier("returnPhoto")
    }

    private func read() async {
        problem = nil
        do {
            url = try await load()
        } catch let failure as StorefrontFailure {
            problem = failure.message(or: "The photo couldn\u{2019}t be shown. Try again.")
        } catch {}
    }
}
