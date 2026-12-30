//
//  OrderCarSide.swift
//  Pantopus
//
//  An order the shop brings out to the car, on its buyer's page: where to park, and "I'm here" once it is ready, with what they should look
//  for. Nobody's location is asked for.
//

import SwiftUI

@MainActor
struct OrderCarSide: View {
    let order: StorefrontOrderDTO
    let side: OrderCarSideDTO
    @Bindable var model: OrderTrackerModel
    @State private var word = ""
    @State private var isChanging = false
    /// Where a screen reader goes once the button that was pressed is gone: to what is so now.
    @AccessibilityFocusState private var readsTitle: Bool
    @AccessibilityFocusState private var readsField: Bool

    private var isHere: Bool {
        side.isHere
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
                Icon(.car, size: 18, color: isHere ? Theme.Color.success : Theme.Color.business)
                    .accessibilityHidden(true)
                Text(isHere ? "\(order.business.name) knows you\u{2019}re here" : "Pickup at your car")
                    .scaledFont(16, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityFocused($readsTitle)
                    .accessibilityIdentifier("orderTracker.car.title")
            }
            if let parkAt = side.instructions {
                line(Self.said("Where to park:", parkAt))
            }
            if isHere, !isChanging {
                there
            } else if side.canSayHere {
                asks
            } else {
                quiet(order.status == .ready ? "From your pickup day, tap \u{201C}I\u{2019}m here\u{201D} on this page."
                    : "Once it\u{2019}s ready, tap \u{201C}I\u{2019}m here\u{201D} on this page.")
            }
            if let problem = model.hereProblem {
                Text(problem)
                    .scaledFont(13.5, weight: .semibold)
                    .foregroundStyle(Theme.Color.error)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("orderTracker.car.problem")
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(
            isHere ? Theme.Color.successBg : Theme.Color.appSurface,
            in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
        )
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(isHere ? Theme.Color.success.opacity(0.4) : Theme.Color.appBorder, lineWidth: 1)
        )
        .sensoryFeedback(.success, trigger: isHere) { _, now in now }
        .onChange(of: isHere) { _, _ in readsTitle = true }
        // A later read brought what is so now: what went wrong before it isn't any more.
        .onChange(of: side) { _, _ in if !model.isSayingHere { model.hereProblem = nil } }
        .onChange(of: model.hereProblem) { _, new in
            if let new { AccessibilityNotification.Announcement(new).post() }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("orderTracker.car")
    }

    // MARK: - They are there

    private var there: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            line(Self.said("They\u{2019}re looking for:", side.word ?? ""))
                .accessibilityIdentifier("orderTracker.car.word")
            quiet(waiting)
            ViewThatFits(in: .horizontal) {
                HStack(spacing: Spacing.s5) { links }
                VStack(alignment: .leading, spacing: Spacing.s0) { links }
            }
        }
    }

    private var waiting: String {
        let shows = order.needsPickupCode ? "They\u{2019}ll ask for your pickup code." : "Show them order \(order.orderNumber)."
        let pays = order.paymentMode == .payAtPickup && order.paymentState != .collectedAtPickup
            ? " You pay \(order.totalText) when they bring it." : ""
        return "Stay with your car. \(shows)\(pays)"
    }

    @ViewBuilder private var links: some View {
        link("Change it", identifier: "orderTracker.car.change") {
            word = side.word ?? ""
            model.hereProblem = nil
            isChanging = true
            readsField = true
        }
        link("I\u{2019}m not there yet", identifier: "orderTracker.car.notHere") {
            Task { await model.sayHere(nil) }
        }
    }

    // MARK: - Saying it

    private var asks: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            PantopusTextField(
                "What should they look for?",
                text: $word,
                placeholder: "Blue Subaru, by the door",
                identifier: "orderTracker.car.field"
            )
            .accessibilityFocused($readsField)
            .submitLabel(.send)
            .onSubmit(send)
            .onChange(of: word) { _, new in
                if new.count > CarSideWordBody.longest { word = String(new.prefix(CarSideWordBody.longest)) }
                if !new.isEmpty { model.hereProblem = nil }
            }
            .disabled(model.isSayingHere)
            PantopusButton(title: isChanging ? "Save" : "I\u{2019}m here", kind: .business, isLoading: model.isSayingHere) { send() }
                .accessibilityIdentifier("orderTracker.car.here")
            if isChanging {
                GhostButton(title: "Keep it") {
                    model.hereProblem = nil
                    isChanging = false
                    readsTitle = true
                }
                .accessibilityIdentifier("orderTracker.car.keep")
            }
            quiet("Only the people at \(order.business.name) who handle orders see this. It\u{2019}s erased once the order is closed.")
        }
    }

    private func send() {
        let said = word.trimmingCharacters(in: .whitespacesAndNewlines)
        guard said.count >= 2 else {
            model.hereProblem = "Say what they should look for, like \u{201C}Blue Subaru, by the door\u{201D}."
            return
        }
        Keyboard.close()
        Task {
            guard await model.sayHere(said) else { return }
            isChanging = false
            word = ""
            readsTitle = true
        }
    }

    // MARK: - Words

    /// A label in bold and what somebody typed, as it is: never read as formatting or a link.
    static func said(_ label: String, _ typed: String) -> AttributedString {
        var words = AttributedString(label)
        words.inlinePresentationIntent = .stronglyEmphasized
        return words + AttributedString(" \(typed)")
    }

    private func line(_ words: AttributedString) -> some View {
        Text(words)
            .scaledFont(14)
            .foregroundStyle(Theme.Color.appText)
            .fixedSize(horizontal: false, vertical: true)
    }

    private func quiet(_ words: String) -> some View {
        Text(words)
            .scaledFont(13)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
    }

    private func link(_ title: String, identifier: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(Theme.Color.business)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
                .pointerHighlightsWords()
        }
        .buttonStyle(.plain)
        .disabled(model.isSayingHere)
        .accessibilityIdentifier(identifier)
    }
}
