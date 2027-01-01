//
//  OrderReminderCard.swift
//  Pantopus
//
//  "Remind me to order this again" under the order's buttons, on an order that was picked up: how often, which day and
//  until when; then skip once, pause, change or end. The words and the states are docs/product/order-again-reminder/api.md,
//  the same as on the web.
//

import SwiftUI

struct OrderReminderCard: View {
    @Bindable var model: OrderReminderModel
    @State private var asksToEnd = false
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        if let answer = model.shown {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                heading(hasReminder: answer.reminder != nil)
                if model.isChoosing {
                    form
                } else {
                    if let reminder = answer.reminder {
                        standing(reminder, everythingPaused: answer.everythingPaused)
                    } else if model.ended {
                        words("That was the last one.", color: Theme.Color.appTextSecondary)
                    }
                    refusal
                    fiveList
                }
            }
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
            .confirmationDialog("End this reminder?", isPresented: $asksToEnd, titleVisibility: .visible) {
                Button("End it", role: .destructive) { Task { await model.end() } }
                Button("Keep it", role: .cancel) {}
            } message: {
                Text("Pantopus won\u{2019}t remind you to order this again.")
            }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("orderTracker.reminder")
        }
    }

    private func heading(hasReminder: Bool) -> some View {
        // At the largest text sizes "Choose" goes under the title.
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.s2))
            : AnyLayout(HStackLayout(alignment: .center, spacing: Spacing.s3))
        return layout {
            HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
                Icon(.bell, size: 18, color: Theme.Color.business)
                    .accessibilityHidden(true)
                Text("Remind me to order this again")
                    .scaledFont(16, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if !hasReminder, !model.isChoosing {
                outlined("Choose", id: "choose") { model.choose() }
            }
        }
    }

    // MARK: - A reminder that is there

    @ViewBuilder
    private func standing(_ reminder: OrderReminder, everythingPaused: Bool) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            words(reminder.line, color: Theme.Color.appText)
            words(
                reminder.nextLine,
                color: reminder.isPaused || everythingPaused ? Theme.Color.appText : Theme.Color.appTextSecondary,
                weight: reminder.isPaused || everythingPaused ? .semibold : .regular
            )
        }
        .accessibilityElement(children: .combine)
        if everythingPaused {
            link("Open Taken care of", id: "takenCare") { DeepLinkRouter.shared.handle(path: "/settings/rules") }
        }
        ViewThatFits(in: .horizontal) {
            HStack(spacing: Spacing.s2) { changes(reminder) }
            VStack(spacing: Spacing.s2) { changes(reminder, fills: true) }
        }
        .disabled(model.isBusy)
    }

    @ViewBuilder
    private func changes(_ reminder: OrderReminder, fills: Bool = false) -> some View {
        if reminder.isPaused {
            outlined("Resume", id: "resume", fills: fills) { Task { await model.resume() } }
        } else {
            outlined("Skip once", id: "skip", fills: fills) { Task { await model.skip() } }
            outlined("Pause", id: "pause", fills: fills) { Task { await model.pause() } }
        }
        outlined("Change", id: "change", fills: fills) { model.choose() }
        outlined("End", id: "end", fills: fills, color: Theme.Color.error) { asksToEnd = true }
    }

    // MARK: - Choosing

    private var form: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
            VStack(alignment: .leading, spacing: Spacing.s2) {
                label("How often")
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: Spacing.s2) { oftenChips }
                    VStack(alignment: .leading, spacing: Spacing.s2) { oftenChips }
                }
            }
            day
            until
            VStack(alignment: .leading, spacing: 2) {
                words(model.firstLine, color: Theme.Color.appText, weight: .semibold)
                words("One notice each time. Nothing is ordered by itself.", color: Theme.Color.appTextSecondary)
            }
            .accessibilityElement(children: .combine)
            refusal
            PrimaryButton(title: saveTitle, isLoading: model.isBusy) { await model.remind() }
                .accessibilityIdentifier("orderTracker.reminder.remind")
            link("Cancel", id: "cancel", fills: true) { model.cancel() }
            fiveList
        }
    }

    private var saveTitle: String {
        guard model.problem?.code == "REMINDER_CHANGED" else { return "Remind me" }
        return model.reminder == nil ? "Restart reminder" : "Apply my changes"
    }

    private var oftenChips: some View {
        ForEach(OrderReminderModel.often) { choice in
            let isOn = model.every == choice.days
            Button { model.every = choice.days } label: {
                Text(choice.words)
                    .scaledFont(14, weight: isOn ? .bold : .regular)
                    .foregroundStyle(isOn ? Theme.Color.business : Theme.Color.appText)
                    .fixedSize()
                    .padding(.horizontal, Spacing.s3)
                    .frame(minHeight: 44)
                    .background(
                        isOn ? Theme.Color.businessBg : Theme.Color.appSurface,
                        in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    )
                    .overlay(
                        RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                            .stroke(isOn ? Theme.Color.business : Theme.Color.appBorder, lineWidth: 1)
                    )
                    .contentShape(Rectangle())
                    .pointerCardHover(cornerRadius: Radii.lg)
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(isOn ? .isSelected : [])
            .accessibilityIdentifier("orderTracker.reminder.every.\(choice.days)")
        }
    }

    private var day: some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.s1))
            : AnyLayout(HStackLayout(alignment: .center, spacing: Spacing.s2))
        return layout {
            label("Day")
                .accessibilityHidden(true)
                .frame(maxWidth: .infinity, alignment: .leading)
            Picker("Day", selection: $model.weekday) {
                ForEach(Array(OrderReminderModel.dayNames.enumerated()), id: \.offset) { index, name in
                    Text(name).tag(index + 1)
                }
            }
            .pickerStyle(.menu)
            .tint(Theme.Color.business)
            .frame(minHeight: 44)
            .accessibilityIdentifier("orderTracker.reminder.day")
        }
    }

    private var until: some View {
        let chosen = model.chosenEnd
        // The range holds what is chosen, so the field never shows another date than the one that is sent; an end that is
        // too early or too late is the server's to refuse.
        let first = min(model.earliestEnd ?? chosen, chosen)
        let last = max(model.latestEnd, chosen)
        let range = (OrderReminderDay.date(first) ?? Date())...(OrderReminderDay.date(last) ?? Date())
        return DatePicker(
            selection: Binding(
                get: { OrderReminderDay.date(model.chosenEnd) ?? Date() },
                set: { model.endsOn = OrderReminderDay.day($0) }
            ),
            in: range,
            displayedComponents: .date
        ) {
            label("Until")
        }
        .environment(\.calendar, OrderReminderDay.calendar)
        .environment(\.timeZone, OrderReminderDay.zone)
        .tint(Theme.Color.business)
        .frame(minHeight: 44)
        .padding(.horizontal, model.problem?.isAboutEnd == true ? Spacing.s2 : 0)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(model.problem?.isAboutEnd == true ? Theme.Color.error : .clear, lineWidth: 1)
        )
        .accessibilityIdentifier("orderTracker.reminder.until")
    }

    // MARK: - Refusals

    @ViewBuilder private var refusal: some View {
        if let problem = model.problem {
            VStack(alignment: .leading, spacing: 0) {
                words(problem.words, color: Theme.Color.error)
                    .accessibilityIdentifier("orderTracker.reminder.problem")
                // Over the form, "this is how it stands now" needs the lines themselves.
                if problem.code == "REMINDER_CHANGED", model.isChoosing {
                    if let reminder = model.reminder {
                        words(reminder.line, color: Theme.Color.appText)
                        words(reminder.nextLine, color: Theme.Color.appText)
                    } else {
                        words("This reminder has ended.", color: Theme.Color.appText)
                    }
                }
                if problem.canRetry {
                    link("Try again", id: "retry") { Task { await model.tryAgain() } }
                        .disabled(model.isBusy)
                }
            }
        }
    }

    /// The five there are, with the refusal at five: each leads to its order.
    @ViewBuilder private var fiveList: some View {
        if !model.five.isEmpty {
            VStack(spacing: Spacing.s0) {
                ForEach(model.five) { one in
                    Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
                    Button { DeepLinkRouter.shared.handle(path: "/order/\(one.orderId)") } label: {
                        HStack(spacing: Spacing.s3) {
                            VStack(alignment: .leading, spacing: 2) {
                                words(one.shopName ?? "a shop", color: Theme.Color.business, weight: .semibold)
                                if let what = one.what { words(what, color: Theme.Color.appText) }
                                words(one.line, color: Theme.Color.appTextSecondary)
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                            Icon(.chevronRight, size: 16, color: Theme.Color.appTextSecondary)
                                .accessibilityHidden(true)
                        }
                        .padding(.vertical, Spacing.s2)
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                        .pointerRowHover(cornerRadius: Radii.md)
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }

    // MARK: - Pieces

    private func words(_ text: String, color: Color, weight: Font.Weight = .regular) -> some View {
        Text(text)
            .scaledFont(14, weight: weight)
            .foregroundStyle(color)
            .multilineTextAlignment(.leading)
            .fixedSize(horizontal: false, vertical: true)
    }

    private func label(_ text: String) -> some View {
        Text(text)
            .scaledFont(14, weight: .semibold)
            .foregroundStyle(Theme.Color.appText)
    }

    private func outlined(
        _ title: String,
        id: String,
        fills: Bool = false,
        color: Color = Theme.Color.appText,
        action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            Text(title)
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(color)
                .fixedSize()
                .padding(.horizontal, Spacing.s3)
                .frame(maxWidth: fills ? .infinity : nil, minHeight: 44)
                .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
                .contentShape(Rectangle())
                .pointerCardHover(cornerRadius: Radii.lg)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("orderTracker.reminder.\(id)")
    }

    private func link(_ title: String, id: String, fills: Bool = false, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(Theme.Color.business)
                .frame(maxWidth: fills ? .infinity : nil, minHeight: 44)
                .contentShape(Rectangle())
                .pointerHighlightsWords()
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("orderTracker.reminder.\(id)")
    }
}
