//
//  AskForTableSheet.swift
//  Pantopus
//
//  "Ask Alder Cup for a table": what it is for, the day and time by the café's clock, and how many; then what the café sees.
//

import SwiftUI

struct AskForTableSheet: View {
    @State private var model: AskForTableModel
    /// The request was asked: its page.
    private let onAsked: (TableRequestDTO) -> Void
    @State private var height: CGFloat = 520
    @Environment(\.dismiss) private var dismiss

    init(target: TableAskTarget, given: WantedTable.Wanted? = nil, onAsked: @escaping (TableRequestDTO) -> Void) {
        _model = State(initialValue: TableAsks.model(for: target, given: given))
        self.onAsked = onAsked
    }

    var body: some View {
        ScrollView {
            Group {
                if let step = model.step {
                    DecisionView(decision: model.decision(step), choice: .constant(nil)) { model.tapped($0) }
                } else if model.isOpening {
                    VStack(alignment: .leading, spacing: Spacing.s4) {
                        Shimmer(width: 220, height: 24, cornerRadius: Radii.sm)
                        Shimmer(height: 60, cornerRadius: Radii.lg)
                        Shimmer(height: 52, cornerRadius: Radii.xl)
                    }
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel("Checking what \(model.target.businessName) would see")
                } else {
                    form
                }
            }
            .padding(.horizontal, Spacing.s5)
            .padding(.top, 60)
            .padding(.bottom, Spacing.s6)
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
        }
        .id(model.step == nil)
        .scrollBounceBehavior(.basedOnSize)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .topTrailing) { close }
        .closesOnEscape(enabled: !model.isBusy) { dismiss() }
        .keepsTypedWords(false, isBusy: model.isBusy)
        .frame(idealHeight: height)
        .presentationDetentsFittingContentOnIPad([.height(height), .large], dragIndicator: .visible)
        .task { await model.open() }
        .onChange(of: model.asked) { _, asked in
            guard let asked else { return }
            dismiss()
            onAsked(asked)
        }
        .accessibilityIdentifier("askTable")
    }

    private var close: some View {
        Button { dismiss() } label: {
            Icon(.x, size: 18, strokeWidth: 2.4, color: Theme.Color.appText)
                .frame(width: 38, height: 38)
                .background(Theme.Color.appSurfaceSunken, in: Circle())
                .frame(width: 44, height: 44)
                .contentShape(Circle())
                .pointerHighlight(cornerRadius: Radii.pill)
        }
        .buttonStyle(.plain)
        .disabled(model.isBusy)
        .padding(.top, Spacing.s2)
        .padding(.trailing, Spacing.s3)
        .accessibilityLabel("Close")
        .accessibilityIdentifier("askTable.close")
    }

    private var form: some View {
        VStack(alignment: .leading, spacing: Spacing.s5) {
            Text("Ask \(model.target.businessName) for a table")
                .scaledFont(21, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
            if !model.plans.isEmpty { plans }
            if model.target.places.count > 1 { place }
            if model.plan == nil { when }
            people
            if let words = NetworkMonitor.shared.isOnline ? model.problem : "You\u{2019}re offline. No one is asked." {
                Text(words)
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(Theme.Color.warningStrong)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("askTable.problem")
            }
            VStack(spacing: Spacing.s3) {
                DecisionButton(act: Decision.Act(
                    id: "next",
                    title: model.isBusy ? "Checking\u{2026}" : "Next",
                    isBusy: model.isBusy,
                    isEnabled: NetworkMonitor.shared.isOnline
                )) { Task { await model.look() } }
                Text("No one is asked yet.")
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .frame(maxWidth: .infinity)
            }
        }
    }

    private func label(_ words: String) -> some View {
        Text(words)
            .scaledFont(15, weight: .semibold)
            .foregroundStyle(Theme.Color.appText)
            .fixedSize(horizontal: false, vertical: true)
    }

    /// Their own plans first, then another day or time.
    private var plans: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            label("What is it for?")
            ForEach(model.plans) { plan in
                choice(plan.title, line: words(plan), isOn: model.planId == plan.id) { model.planId = plan.id }
            }
            choice("Another day or time", line: nil, isOn: model.plan == nil) { model.planId = nil }
        }
    }

    private func words(_ plan: PlanCardDTO) -> String? {
        plan.startsAtDate.map { start in
            let calendar = PlanFormat.calendar(for: plan.timezone)
            let day = PlanFormat.dayPhrase(start, calendar: calendar)
            return "\(day.prefix(1).uppercased())\(day.dropFirst()) at \(PlanFormat.time(start, calendar: calendar))"
        }
    }

    private func choice(_ title: String, line: String?, isOn: Bool, action: @escaping () -> Void) -> some View {
        let shape = RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
        return Button(action: action) {
            HStack(spacing: Spacing.s3) {
                Circle()
                    .strokeBorder(isOn ? Theme.Color.primary600 : Theme.Color.appBorderStrong, lineWidth: isOn ? 7 : 2)
                    .frame(width: 22, height: 22)
                VStack(alignment: .leading, spacing: 2) {
                    Text(title)
                        .scaledFont(16, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                    if let line {
                        Text(line)
                            .scaledFont(14)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                }
                .multilineTextAlignment(.leading)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, 10)
            .frame(minHeight: 52)
            .background(isOn ? Theme.Color.primary50 : Theme.Color.appSurface, in: shape)
            .overlay(shape.strokeBorder(isOn ? Theme.Color.primary600 : Theme.Color.appBorderStrong, lineWidth: 1))
            .contentShape(shape)
            .pointerCardHover(cornerRadius: Radii.xl)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isOn ? .isSelected : [])
        .accessibilityIdentifier("askTable.plan")
    }

    private var place: some View {
        HStack(spacing: Spacing.s3) {
            label("Which one?")
            Spacer(minLength: Spacing.s2)
            Picker("Which one?", selection: $model.placeId) {
                ForEach(model.target.places) { Text($0.name).tag($0.id) }
            }
            .tint(Theme.Color.primaryInk)
            .accessibilityIdentifier("askTable.place")
        }
    }

    private var when: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            DatePicker(selection: $model.at, in: model.days, displayedComponents: [.date, .hourAndMinute]) { label("When?") }
                .tint(Theme.Color.primaryInk)
                .environment(\.timeZone, model.calendar.timeZone)
                .environment(\.calendar, model.calendar)
                .accessibilityIdentifier("askTable.when")
            if model.hasOtherClock, let place = model.place {
                Text("The time at \(place.name).")
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
        }
    }

    private var people: some View {
        Stepper(value: $model.chosenPeople, in: AskForTableModel.fewest...AskForTableModel.most) {
            VStack(alignment: .leading, spacing: 2) {
                label("How many people, with you?")
                Text("\(model.people)")
                    .scaledFont(17, weight: .semibold)
                    .monospacedDigit()
                    .foregroundStyle(Theme.Color.appText)
            }
        }
        .accessibilityValue("\(model.people)")
        .accessibilityIdentifier("askTable.people")
    }
}
