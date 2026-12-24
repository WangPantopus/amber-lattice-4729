//
//  ReserveSlotSheet.swift
//  Pantopus
//
//  S1 — the helper sign-up flow the A10.9 detail screen was missing.
//  Mirrors RN's `components/support-trains/ReserveSheet.tsx`: pick the
//  date (skipped when the user tapped a specific slot row) → pick a
//  contribution lane → optional detail → confirm → success, then
//  `POST /api/activities/support-trains/:id/slots/:slotId/reserve`.
//

// swiftlint:disable file_length type_body_length

import SwiftUI

/// Sheet presentation payload. `slotId` is pre-filled when the user
/// tapped a specific open slot; nil starts on the date-picker step.
public struct ReserveSheetSelection: Identifiable, Hashable, Sendable {
    public let slotId: String?

    public init(slotId: String?) {
        self.slotId = slotId
    }

    public var id: String {
        slotId ?? "picker"
    }
}

@MainActor
public struct ReserveSlotSheet: View {
    public enum Step: Hashable, Sendable {
        case date
        case mode
        case details
        case confirm
        case success
    }

    private let options: [ReserveSlotOption]
    private let context: ReserveSheetContext
    private let isSubmitting: Bool
    private let recipientDetailsAvailable: Bool
    private let onRetryRecipientDetails: @MainActor () -> Void
    /// Returns nil on success, or the message to render inline.
    private let onSubmit: @MainActor (String, ReserveSlotBody) async -> String?
    private let onClose: @MainActor () -> Void

    @State private var step: Step
    @State private var slotId: String?
    @State private var mode: SupportTrainContributionMode?
    @State private var dishTitle = ""
    @State private var restaurantName = ""
    @State private var arrivalTime = Date()
    @State private var hasArrivalTime = false
    @State private var noteToRecipient = ""
    @State private var errorMessage: String?
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    public init(
        selection: ReserveSheetSelection,
        options: [ReserveSlotOption],
        context: ReserveSheetContext,
        isSubmitting: Bool,
        recipientDetailsAvailable: Bool = true,
        onRetryRecipientDetails: @escaping @MainActor () -> Void = {},
        onSubmit: @escaping @MainActor (String, ReserveSlotBody) async -> String?,
        onClose: @escaping @MainActor () -> Void
    ) {
        self.options = options
        self.context = context
        self.isSubmitting = isSubmitting
        self.recipientDetailsAvailable = recipientDetailsAvailable
        self.onRetryRecipientDetails = onRetryRecipientDetails
        self.onSubmit = onSubmit
        self.onClose = onClose
        _slotId = State(initialValue: selection.slotId)
        _step = State(initialValue: selection.slotId == nil ? .date : .mode)
    }

    private var selectedOption: ReserveSlotOption? {
        options.first { $0.id == slotId }
    }

    /// The helper has chosen how they'll help or typed something. Until the
    /// signup succeeds, a swipe-down would drop that without asking.
    private var hasEnteredInput: Bool {
        guard step != .success else { return false }
        return mode != nil || hasArrivalTime
            || !dishTitle.isEmpty || !restaurantName.isEmpty || !noteToRecipient.isEmpty
    }

    public var body: some View {
        VStack(spacing: Spacing.s0) {
            header
            if step == .date, let days = calendarDays {
                // The calendar beside the dates where the sheet holds both, else the dates alone.
                ViewThatFits(in: .horizontal) {
                    datesBesideCalendar(days)
                    stepScroll
                }
            } else {
                stepScroll
            }
            footer
        }
        .background(Theme.Color.appBg)
        .accessibilityIdentifier("supportTrainReserveSheet")
        .interactiveDismissDisabled(hasEnteredInput)
        // A keyboard's Command-Return is the button at the bottom; Esc the X, while there is nothing to lose.
        .sendsOnCommandReturn(primaryLabel, enabled: primaryEnabled) { Task { await advance() } }
        .closesOnEscape(enabled: !hasEnteredInput, perform: onClose)
    }

    private var stepScroll: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                recipientNotice
                switch step {
                case .date: dateStep
                case .mode: modeStep
                case .details: detailsStep
                case .confirm: confirmStep
                case .success: successStep
                }
                if let errorMessage {
                    errorBox(errorMessage)
                }
            }
            // On a card as wide as the calendar and the dates, the short steps stand over their buttons.
            .frame(maxWidth: WideLayout.isBigScreen ? Self.stepWidth : nil, alignment: .leading)
            .frame(maxWidth: WideLayout.isBigScreen ? .infinity : nil)
            .padding(Spacing.s5)
        }
    }

    /// As wide as the buttons under it (`padBottomActionWidth()`).
    private static let stepWidth: CGFloat = 560

    @ViewBuilder private var recipientNotice: some View {
        if !recipientDetailsAvailable {
            errorBox("Recipient details need to be checked before you sign up.")
            Button(action: onRetryRecipientDetails) {
                Text("Retry recipient details").pointerHighlight(outset: Spacing.s2).mailTapReach(vertical: Spacing.s3)
            }
            .accessibilityIdentifier("supportTrainRetryRecipientDetails")
        }
    }

    /// The train's dates for the calendar, on an iPad and a Duo (open: folded, the sheet has no room for it).
    private var calendarDays: ReserveOpenDays? {
        WideLayout.mayBeBigScreen && !dynamicTypeSize.isAccessibilitySize ? ReserveOpenDays(options, context: context) : nil
    }

    /// The first step on a big screen: the calendar stays in view while the dates beside it scroll, and a date picked
    /// in one shows in the other. Half the sheet each, so the open Duo's fold is between them.
    private func datesBesideCalendar(_ days: ReserveOpenDays) -> some View {
        HStack(alignment: .top, spacing: Spacing.s4) {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    recipientNotice
                    stepTitle("Which date can you take?")
                    ReserveDateCalendar(days: days, slotId: $slotId)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.leading, Spacing.s5)
                .padding(.vertical, Spacing.s5)
            }
            .scrollBounceBehavior(.basedOnSize)
            .frame(
                minWidth: TrainMonthCalendar.narrowest + Spacing.s5,
                idealWidth: TrainMonthCalendar.narrowest + Spacing.s5,
                maxWidth: .infinity
            )
            ScrollViewReader { proxy in
                ScrollView {
                    VStack(alignment: .leading, spacing: Spacing.s2) {
                        dateCards(keepsCheckRoom: true)
                        if let errorMessage {
                            errorBox(errorMessage)
                        }
                    }
                    .padding(.vertical, Spacing.s5)
                    .padding(.trailing, Spacing.s5)
                }
                .onAppear { if let slotId { proxy.scrollTo(slotId) } }
                .onChange(of: slotId) { _, chosen in
                    guard let chosen else { return }
                    withAnimation(reduceMotion ? nil : .easeOut(duration: 0.2)) { proxy.scrollTo(chosen) }
                }
            }
            // The narrowest a date reads well in; both fit a sheet from 540 pt.
            .frame(minWidth: 240, idealWidth: 240, maxWidth: .infinity)
        }
    }

    // MARK: - Chrome

    private var header: some View {
        HStack(spacing: Spacing.s2) {
            Button(action: onClose) {
                Icon(.x, size: 20, color: Theme.Color.appText)
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
                    .pointerHighlight(cornerRadius: Radii.pill)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Close")
            .accessibilityIdentifier("supportTrainReserveCloseButton")

            Spacer(minLength: Spacing.s0)

            Text(headerTitle)
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
                .lineLimit(1)
                .accessibilityAddTraits(.isHeader)

            Spacer(minLength: Spacing.s0)

            Color.clear.frame(width: 44, height: 44)
        }
        .padding(.horizontal, Spacing.s2)
        .frame(height: 52)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .bottom) {
            Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
        }
    }

    private var headerTitle: String {
        if step == .success { return "Signed up!" }
        guard let option = selectedOption else { return "Pick a date" }
        return "\(option.slotLabel) — \(option.dateLabel)"
    }

    // MARK: - Steps

    private var dateStep: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            stepTitle("Which date can you take?")
            dateCards()
        }
    }

    private func dateCards(keepsCheckRoom: Bool = false) -> some View {
        ForEach(options) { option in
            selectableCard(
                isSelected: option.id == slotId,
                keepsCheckRoom: keepsCheckRoom,
                identifier: "supportTrainReserveDate-\(option.id)"
            ) {
                slotId = option.id
            } label: {
                VStack(alignment: .leading, spacing: 2) {
                    Text(option.dateLabel)
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                    Text([option.slotLabel, option.windowLabel].compactMap { $0 }.joined(separator: " · "))
                        .font(.system(size: 12.5))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
            .id(option.id)
        }
    }

    /// The ways of helping the chosen date takes (the train's lanes only when the date doesn't say; an empty list
    /// stays empty, never the train's).
    private var availableModes: [SupportTrainContributionMode] {
        selectedOption?.allowedModes ?? context.enabledModes
    }

    private var modeStep: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            stepTitle("How would you like to help?")
            if availableModes.isEmpty {
                // A date with no ways of helping (groceries off on a groceries date) takes no signup here.
                Text("This date doesn't take signups right now. Pick another date.")
                    .pantopusTextStyle(.body)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .accessibilityIdentifier("supportTrainReserveNoModes")
            } else {
                // Side by side where the sheet holds two.
                FittingColumns(minimum: 220, spacing: Spacing.s2) {
                    ForEach(availableModes, id: \.self) { option in
                        selectableCard(
                            isSelected: option == mode,
                            identifier: "supportTrainReserveMode-\(option.rawValue)"
                        ) {
                            mode = option
                        } label: {
                            HStack(spacing: Spacing.s3) {
                                Icon(
                                    option.icon,
                                    size: 20,
                                    color: option == mode ? Theme.Color.primaryInk : Theme.Color.appTextSecondary
                                )
                                Text(option.label)
                                    .font(.system(size: 15, weight: option == mode ? .semibold : .regular))
                                    .foregroundStyle(Theme.Color.appText)
                            }
                        }
                    }
                }
            }
            reminders
        }
    }

    @ViewBuilder
    private var reminders: some View {
        if !context.restrictionChips.isEmpty {
            reminderBox(
                icon: .alertTriangle,
                text: "Remember: \(context.restrictionChips.joined(separator: ", "))"
            )
        }
        if context.contactlessPreferred {
            reminderBox(icon: .lock, text: "Contactless drop-off preferred")
        }
    }

    private var detailsStep: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            stepTitle("Any details? (optional)")
            if mode == .cook || mode == .takeout {
                // The dish beside the restaurant where the sheet holds both.
                FittingColumns(minimum: 220, spacing: Spacing.s2, columnSpacing: Spacing.s3) {
                    VStack(alignment: .leading, spacing: Spacing.s2) {
                        fieldLabel(mode == .cook ? "What are you making?" : "Dish name")
                        textField("e.g. Chicken soup", text: $dishTitle)
                            .accessibilityLabel(mode == .cook ? "What are you making?" : "Dish name")
                            .accessibilityIdentifier("supportTrainReserveDishField")
                    }
                    if mode == .takeout {
                        VStack(alignment: .leading, spacing: Spacing.s2) {
                            fieldLabel("Restaurant name")
                            textField("e.g. Thai Palace", text: $restaurantName)
                                .accessibilityLabel("Restaurant name")
                                .accessibilityIdentifier("supportTrainReserveRestaurantField")
                        }
                    }
                }
            }
            Toggle(isOn: $hasArrivalTime) {
                Text("Set an estimated arrival time")
                    .font(.system(size: 13.5))
                    .foregroundStyle(Theme.Color.appText)
            }
            .tint(Theme.Color.primary600)
            .accessibilityIdentifier("supportTrainReserveArrivalToggle")
            .onChange(of: hasArrivalTime) { _, isOn in
                // Start at the slot's window, not at the moment the sheet opened (8:15 AM for a dinner).
                if isOn, let start = Self.clockTime(selectedOption?.windowStart) { arrivalTime = start }
            }
            if hasArrivalTime {
                DatePicker(
                    "Estimated arrival",
                    selection: $arrivalTime,
                    displayedComponents: .hourAndMinute
                )
                .datePickerStyle(.compact)
                .accessibilityIdentifier("supportTrainReserveArrivalPicker")
            }
            fieldLabel("Note to recipient")
            TextEditor(text: $noteToRecipient)
                .frame(minHeight: 84)
                .padding(Spacing.s2)
                .typesInFieldOnTap()
                .background(Theme.Color.appSurfaceSunken)
                .clipShape(RoundedRectangle(cornerRadius: Radii.sm, style: .continuous))
                .accessibilityLabel("Note to recipient")
                .accessibilityIdentifier("supportTrainReserveNoteField")
        }
    }

    private var confirmStep: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            stepTitle("Confirm your signup")
            VStack(spacing: Spacing.s0) {
                summaryRow("Date", selectedOption?.dateLabel ?? "")
                summaryRow("Slot", selectedOption?.slotLabel ?? "")
                summaryRow("Contributing", mode?.label ?? "")
                if !dishTitle.isEmpty { summaryRow("Dish", dishTitle) }
                if !restaurantName.isEmpty { summaryRow("Restaurant", restaurantName) }
                if hasArrivalTime { summaryRow("Estimated arrival", Self.timeLabel(arrivalTime)) }
                if let window = selectedOption?.windowLabel { summaryRow("Time window", window) }
            }
            .padding(Spacing.s3)
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )

            Text("You'll get a reminder before your date. The organizer shares the exact address here when it's time to deliver.")
                .font(.system(size: 12.5))
                .foregroundStyle(Theme.Color.appTextMuted)
                .frame(maxWidth: .infinity, alignment: .center)
                .multilineTextAlignment(.center)
                .padding(.top, Spacing.s2)
        }
    }

    private var successStep: some View {
        VStack(spacing: Spacing.s3) {
            Icon(.checkCircle, size: 56, color: Theme.Color.success)
                .padding(.top, Spacing.s5)
            Text("You're signed up!")
                .font(.system(size: 20, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
            Text("Thank you for helping out. You'll get a reminder before your date.")
                .pantopusTextStyle(.small)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
            if !context.restrictionChips.isEmpty {
                reminderBox(
                    icon: .alertTriangle,
                    text: "Please remember: \(context.restrictionChips.joined(separator: ", "))"
                )
            }
        }
        .frame(maxWidth: .infinity)
        .accessibilityIdentifier("supportTrainReserveSuccess")
    }

    // MARK: - Footer

    private var footer: some View {
        VStack(spacing: Spacing.s0) {
            Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
            HStack(spacing: Spacing.s2) {
                if step != .date, step != .success {
                    secondaryButton("Back") { goBack() }
                }
                primaryButton(primaryLabel, enabled: primaryEnabled) {
                    Task { await advance() }
                }
            }
            .padBottomActionWidth()
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, Spacing.s3)
        }
        .background(Theme.Color.appBg)
    }

    private var primaryLabel: String {
        switch step {
        case .date: "Next"
        case .mode: "Next"
        case .details: "Review"
        case .confirm: isSubmitting ? "Signing up…" : "Confirm signup"
        case .success: "Done"
        }
    }

    private var primaryEnabled: Bool {
        switch step {
        case .date: slotId != nil
        case .mode: mode != nil
        case .details, .success: true
        case .confirm: !isSubmitting && recipientDetailsAvailable
        }
    }

    private func goBack() {
        switch step {
        case .mode: step = options.count > 1 ? .date : .mode
        case .details: step = .mode
        case .confirm: step = .details
        default: break
        }
    }

    private func advance() async {
        errorMessage = nil
        switch step {
        case .date:
            // A different date may take other ways of helping.
            if let mode, !availableModes.contains(mode) { self.mode = nil }
            step = .mode
        case .mode: step = .details
        case .details: step = .confirm
        case .confirm: await submit()
        case .success: onClose()
        }
    }

    private func submit() async {
        guard let slotId, let mode else { return }
        let body = ReserveSlotBody(
            contributionMode: mode.rawValue,
            dishTitle: dishTitle.isEmpty ? nil : dishTitle,
            restaurantName: restaurantName.isEmpty ? nil : restaurantName,
            estimatedArrivalAt: hasArrivalTime
                ? Self.isoTimestamp(Self.arrival(at: arrivalTime, on: selectedOption?.slotDate, zoneId: context.timeZoneId))
                : nil,
            noteToRecipient: noteToRecipient.isEmpty ? nil : noteToRecipient
        )
        if let failure = await onSubmit(slotId, body) {
            errorMessage = failure
        } else {
            step = .success
        }
    }

    // MARK: - Building blocks

    private func stepTitle(_ text: String) -> some View {
        Text(text)
            .font(.system(size: 18, weight: .bold))
            .foregroundStyle(Theme.Color.appText)
            .accessibilityAddTraits(.isHeader)
    }

    private func fieldLabel(_ text: String) -> some View {
        Text(text)
            .font(.system(size: 12.5, weight: .semibold))
            .foregroundStyle(Theme.Color.appTextSecondary)
            .padding(.top, Spacing.s2)
    }

    private func textField(_ placeholder: String, text: Binding<String>) -> some View {
        TextField(placeholder, text: text)
            .textFieldStyle(.plain)
            .padding(Spacing.s3)
            .typesInFieldOnTap()
            .background(Theme.Color.appSurfaceSunken)
            .clipShape(RoundedRectangle(cornerRadius: Radii.sm, style: .continuous))
    }

    private func summaryRow(_ label: String, _ value: String) -> some View {
        HStack {
            Text(label)
                .font(.system(size: 13.5))
                .foregroundStyle(Theme.Color.appTextSecondary)
            Spacer(minLength: Spacing.s3)
            Text(value)
                .font(.system(size: 13.5, weight: .medium))
                .foregroundStyle(Theme.Color.appText)
                .multilineTextAlignment(.trailing)
        }
        .padding(.vertical, Spacing.s2)
    }

    /// `keepsCheckRoom`: the check's room is kept while it isn't chosen, so choosing doesn't wrap the words anew.
    private func selectableCard(
        isSelected: Bool,
        keepsCheckRoom: Bool = false,
        identifier: String,
        action: @escaping @MainActor () -> Void,
        @ViewBuilder label: () -> some View
    ) -> some View {
        Button(action: action) {
            HStack(spacing: Spacing.s2) {
                label()
                Spacer(minLength: Spacing.s2)
                if isSelected || keepsCheckRoom {
                    Icon(.checkCircle, size: 20, color: Theme.Color.primaryInk)
                        .opacity(isSelected ? 1 : 0)
                }
            }
            .padding(Spacing.s3)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .stroke(
                        isSelected ? Theme.Color.primary600 : Theme.Color.appBorder,
                        lineWidth: isSelected ? 2 : 1
                    )
            )
            .pointerCardHover(cornerRadius: Radii.md)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(identifier)
        .accessibilityAddTraits(isSelected ? [.isSelected] : [])
    }

    private func reminderBox(icon: PantopusIcon, text: String) -> some View {
        HStack(alignment: .top, spacing: Spacing.s2) {
            Icon(icon, size: 15, color: Theme.Color.warning)
            Text(text)
                .font(.system(size: 12.5))
                .foregroundStyle(Theme.Color.warning)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.warningBg)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .accessibilityIdentifier("supportTrainReserveReminder")
    }

    private func errorBox(_ message: String) -> some View {
        Text(message)
            .font(.system(size: 13))
            .foregroundStyle(Theme.Color.error)
            .padding(Spacing.s3)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.Color.errorBg)
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .accessibilityIdentifier("supportTrainReserveError")
    }

    private func primaryButton(
        _ title: String,
        enabled: Bool,
        action: @escaping @MainActor () -> Void
    ) -> some View {
        Button(action: action) {
            Text(title)
                .font(.system(size: 15, weight: .bold))
                .foregroundStyle(Theme.Color.appTextInverse)
                .frame(maxWidth: .infinity)
                .frame(height: 48)
                .background(enabled ? Theme.Color.primarySolid : Theme.Color.appBorderStrong)
                .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .pointerLift(cornerRadius: Radii.lg)
        }
        .buttonStyle(.plain)
        .disabled(!enabled)
        .accessibilityIdentifier("supportTrainReservePrimaryCTA")
    }

    private func secondaryButton(
        _ title: String,
        action: @escaping @MainActor () -> Void
    ) -> some View {
        Button(action: action) {
            Text(title)
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
                .padding(.horizontal, Spacing.s5)
                .frame(height: 48)
                .background(Theme.Color.appSurface)
                .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                        .stroke(Theme.Color.appBorder, lineWidth: 1)
                )
                .pointerHighlight(cornerRadius: Radii.lg)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("supportTrainReserveBackButton")
    }

    // MARK: - Formatting

    /// "17:00:00" → today at 5:00 PM, for the picker (only its hour and minute are used).
    private static func clockTime(_ value: String?) -> Date? {
        let parts = (value ?? "").split(separator: ":").compactMap { Int($0) }
        guard parts.count >= 2 else { return nil }
        return Calendar.current.date(bySettingHour: parts[0], minute: parts[1], second: 0, of: Date())
    }

    /// The picker sets only the hour and minute (read on this phone's clock). The arrival is that
    /// clock time on the slot's day where the train is (B4), as on the web.
    static func arrival(at time: Date, on slotDate: String?, zoneId: String? = nil) -> Date {
        let day = (slotDate ?? "").prefix(10).split(separator: "-").compactMap { Int($0) }
        guard day.count == 3 else { return time }
        let clock = Calendar.current.dateComponents([.hour, .minute], from: time)
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zoneId.flatMap(TimeZone.init(identifier:)) ?? .current
        let parts = DateComponents(year: day[0], month: day[1], day: day[2], hour: clock.hour, minute: clock.minute)
        return calendar.date(from: parts) ?? time
    }

    /// Backend validates `estimated_arrival_at` with `Joi.isoDate()`.
    private static func isoTimestamp(_ date: Date) -> String {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime]
        return formatter.string(from: date)
    }

    private static func timeLabel(_ date: Date) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "h:mm a"
        return formatter.string(from: date)
    }
}

#Preview("Reserve — picker") {
    ReserveSlotSheet(
        selection: ReserveSheetSelection(slotId: nil),
        options: [
            ReserveSlotOption(
                id: "s1",
                dateLabel: "Tuesday, June 3",
                slotLabel: "Dinner",
                windowLabel: "5:00 pm – 7:00 pm"
            ),
            ReserveSlotOption(
                id: "s2",
                dateLabel: "Thursday, June 5",
                slotLabel: "Groceries",
                windowLabel: nil
            )
        ],
        context: ReserveSheetContext(
            enabledModes: SupportTrainContributionMode.allCases,
            restrictionChips: ["No peanuts", "Vegetarian"],
            contactlessPreferred: true
        ),
        isSubmitting: false,
        onSubmit: { _, _ in nil },
        onClose: {}
    )
}
