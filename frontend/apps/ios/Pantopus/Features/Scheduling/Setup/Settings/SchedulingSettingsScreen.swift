//
//  SchedulingSettingsScreen.swift
//  Pantopus
//
//  A3 "Booking settings" grouped settings index. 52pt top bar; pillar-accent
//  overlines; grouped cards for Automation · Scheduling defaults · Payments
//  (gated on `SchedulingFeatureFlags.paidEnabled`) · Team (Business) · Danger
//  zone, plus the mono footer. Danger actions confirm before hitting the
//  backend. Matches `scheduling-settings-frames.jsx` + `settings-archetype.jsx`.
//

import SwiftUI

// swiftlint:disable file_length

struct SchedulingSettingsScreen: View {
    @State private var model: SchedulingSettingsModel
    @State private var confirmReset = false
    @State private var confirmDisable = false
    @Environment(\.dismiss) private var dismiss

    init(owner: SchedulingOwner, push: @escaping @MainActor (SchedulingRoute) -> Void) {
        _model = State(wrappedValue: SchedulingSettingsModel(owner: owner, push: push))
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            SettingsTopBar52(title: "Booking settings") { dismiss() }
            content
        }
        .wideColumnsScreen()
        .background(Theme.Color.appBg)
        .navigationBarBackButtonHidden(true)
        .overlay(alignment: .top) { savedToast.besideFold() }
        .task { await model.load() }
        .asks(resetQuestion, from: .page)
        .asks(disableQuestion, from: .page)
    }

    private var resetQuestion: SchedulingQuestion {
        SchedulingQuestion(
            title: "Reset booking link?",
            message: "Your current link will stop working and a new one will be generated.",
            yes: "Reset link",
            no: "Cancel",
            isAsked: $confirmReset
        ) { Task { await model.resetSlug() } }
    }

    private var disableQuestion: SchedulingQuestion {
        SchedulingQuestion(
            title: "Disable scheduling?",
            message: "Your booking page goes offline. Existing bookings stay on your calendar.",
            yes: "Disable scheduling",
            no: "Cancel",
            isAsked: $confirmDisable
        ) { Task { await model.disableScheduling() } }
    }

    @ViewBuilder
    private var content: some View {
        switch model.phase {
        case .loading:
            SettingsSkeleton()
        case .loaded:
            loadedBody
        case let .error(message):
            SettingsErrorView(message: message) { Task { await model.load() } }
        }
    }

    private var loadedBody: some View {
        ScrollView {
            VStack(spacing: Spacing.s0) {
                // Where the screen holds two phone-wide columns, the groups sit in two; elsewhere one column.
                WideColumns {
                    if model.isBusiness { teamGroup.schedulingSection(.leading, order: 0, spacing: Spacing.s0, alignment: .center) }
                    automationGroup.schedulingSection(.leading, order: 1, spacing: Spacing.s0, alignment: .center)
                    defaultsGroup.schedulingSection(.trailing, order: 2, spacing: Spacing.s0, alignment: .center)
                    if model.paidEnabled {
                        paymentsGroup.schedulingSection(.trailing, order: 3, spacing: Spacing.s0, alignment: .center)
                    }
                    dangerZone.schedulingSection(.leading, order: 4, spacing: Spacing.s0, alignment: .center)
                }
                Color.clear.frame(height: Spacing.s8)
            }
            .wideColumnsMargins(Spacing.s3)
        }
        .background(Theme.Color.appBg)
    }

    private var accent: Color {
        model.theme.accent
    }

    // MARK: Automation

    private var automationGroup: some View {
        SettingsGroup(title: "Automation", accent: accent, helper: "Reminders go out automatically before each booking.") {
            // Subtitles describe each row, as web does; this screen loads no
            // channel data, so it states no counts.
            SettingsRow(
                label: "Default reminders",
                sub: model.remindersValue,
                trailing: model.remindersValue == nil ? .chipChevron(SettingsChip(text: "Off", tone: .warning)) : .chevron
            ) { model.openReminders() }
            // Workflows and Message templates stay hidden until something sends
            // them: nothing runs a saved workflow or sends a template yet.
            SettingsDivider()
            SettingsRow(
                label: "Booking notifications",
                sub: "Choose your channels",
                trailing: .chevron
            ) { model.openNotifications() }
            SettingsDivider()
            SettingsRow(
                label: "Notification channels",
                sub: "Make sure reminders reach you",
                trailing: .chevron
            ) { model.openChannels() }
        }
    }

    // MARK: Scheduling defaults

    private var defaultsGroup: some View {
        SettingsGroup(title: "Scheduling defaults", accent: accent) {
            SettingsRow(
                label: "Default timezone",
                sub: model.savingRow == .defaultTimezone ? nil : model.timezoneValue,
                trailing: timezoneTrailing
            ) { model.openAvailability() }
            SettingsDivider()
            SettingsRow(
                label: "Default availability",
                sub: "Your weekly hours",
                trailing: .chevron
            ) { model.openAvailability() }
            // The policy editor is a paid surface; with paid scheduling off it only
            // says "coming soon", so the row is gated like the Payments group.
            // A business's customers get what each of its services says.
            if model.paidEnabled, model.owner.businessIdValue == nil {
                SettingsDivider()
                SettingsRow(
                    label: "Cancellation policy",
                    sub: nil,
                    trailing: cancellationTrailing
                ) { model.openCancellationPolicy() }
            }
        }
    }

    private var timezoneTrailing: SettingsRowTrailing {
        if model.savingRow == .defaultTimezone { return .savingShimmer(width: 70) }
        return .tzLock(locked: !model.isFresh, accent: accent)
    }

    private var cancellationTrailing: SettingsRowTrailing {
        if model.savingRow == .cancellationPolicy { return .savingShimmer(width: 84) }
        if model.justSavedRow == .cancellationPolicy { return .savedChip }
        if !model.hasCancellationPolicy { return .chipChevron(SettingsChip(text: "Set up", icon: .plus, tone: .warning)) }
        return .chevron
    }

    // MARK: Payments (gated)

    private var paymentsGroup: some View {
        SettingsGroup(title: "Payments", accent: accent, helper: "Required only for paid event types.") {
            SettingsRow(
                label: "Payments & payouts",
                sub: model.paymentsConnected ? "Stripe · connected" : "Take payment at booking",
                trailing: model.paymentsConnected
                    ? .chipChevron(SettingsChip(text: "Connected", icon: .check, tone: .success))
                    : .connectPill(accent: accent)
            ) { model.openPayments() }
        }
    }

    // MARK: Team (Business)

    private var teamGroup: some View {
        SettingsGroup(title: "Team", accent: accent) {
            SettingsRow(
                label: "Team & seats",
                // No team data is loaded here, so no member/seat counts (web parity).
                sub: "Manage who can take bookings",
                trailing: .chevron
            ) { model.openTeam() }
            SettingsDivider()
            VStack(alignment: .leading, spacing: Spacing.s0) {
                Text("New bookings")
                    .font(.system(size: 15, weight: .medium))
                    .foregroundStyle(Theme.Color.appText)
                Text("Choose how incoming bookings are handled.")
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .padding(.top, 2)
                SettingsSegmented(options: ["Auto-confirm", "Approve first"], selected: 1, accent: accent)
                    .padding(.top, 10)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, 14)
        }
    }

    // MARK: Danger zone

    private var dangerZone: some View {
        VStack(spacing: Spacing.s0) {
            HStack {
                Text("DANGER ZONE").font(.system(size: 11, weight: .bold)).tracking(0.88).foregroundStyle(Theme.Color.error)
                Spacer()
            }
            .padding(.horizontal, Spacing.s1).padding(.top, 18).padding(.bottom, Spacing.s2)

            VStack(spacing: Spacing.s0) {
                dangerRow(icon: .rotateCcw, label: "Reset booking link", busy: model.isResetting) { confirmReset = true }
                    .asks(resetQuestion, from: .button)
                Rectangle().fill(Theme.Color.errorLight).frame(height: 1)
                dangerRow(icon: .calendarX, label: "Disable scheduling", busy: model.isDisabling) { confirmDisable = true }
                    .asks(disableQuestion, from: .button)
            }
            .background(Theme.Color.errorBg)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.errorLight, lineWidth: 1))

            Text(model.monoFooter)
                .font(.system(size: 11, design: .monospaced))
                .foregroundStyle(Theme.Color.appTextMuted)
                .frame(maxWidth: .infinity)
                .multilineTextAlignment(.center)
                .padding(.horizontal, Spacing.s1)
                .padding(.top, 18)
        }
    }

    private func dangerRow(icon: PantopusIcon, label: String, busy: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: Spacing.s3) {
                Icon(icon, size: 17, color: Theme.Color.error)
                Text(label)
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(Theme.Color.error)
                Spacer(minLength: Spacing.s2)
                if busy { ProgressView().tint(Theme.Color.error) }
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, 14)
            .contentShape(Rectangle())
            .pointerRowHover()
        }
        .buttonStyle(.plain)
        .disabled(busy)
        .accessibilityIdentifier("settingsDanger_\(label)")
    }

    private var savedToast: some View {
        Group {
            if let dangerError = model.dangerError {
                HStack(spacing: Spacing.s2) {
                    Icon(.alertCircle, size: 15, color: Theme.Color.error)
                    Text(dangerError)
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Theme.Color.appTextInverse)
                        .lineLimit(2)
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.vertical, 10)
                .background(Theme.Color.appText)
                .clipShape(Capsule())
                // Dark under white words in dark mode too (appText is near white there).
                .environment(\.colorScheme, .light)
                .pantopusShadow(.lg)
                .padding(.top, Spacing.s3)
                .transition(.move(edge: .top).combined(with: .opacity))
            } else if model.showSavedToast {
                HStack(spacing: Spacing.s2) {
                    Icon(.check, size: 15, strokeWidth: 3, color: Theme.Color.success)
                    Text("Changes saved")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Theme.Color.appTextInverse)
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.vertical, 10)
                .background(Theme.Color.appText)
                .clipShape(Capsule())
                // Dark under white words in dark mode too (appText is near white there).
                .environment(\.colorScheme, .light)
                .pantopusShadow(.lg)
                .padding(.top, Spacing.s3)
                .transition(.move(edge: .top).combined(with: .opacity))
            }
        }
        .animation(.easeInOut(duration: 0.2), value: model.showSavedToast)
        .animation(.easeInOut(duration: 0.2), value: model.dangerError)
    }
}

// MARK: - 52pt top bar

struct SettingsTopBar52: View {
    let title: String
    let onBack: () -> Void

    var body: some View {
        HStack(spacing: Spacing.s0) {
            Button(action: onBack) {
                Icon(.chevronLeft, size: 22, color: Theme.Color.appText)
                    .frame(width: 36, height: 36)
                    .pointerClickArea()
                    .pointerHighlight(cornerRadius: Radii.md)
            }
            .accessibilityIdentifier("settingsTopBarBack")
            .accessibilityLabel("Back")
            Text(title)
                .font(.system(size: 16, weight: .semibold))
                .tracking(-0.1)
                .foregroundStyle(Theme.Color.appText)
                .frame(maxWidth: .infinity)
                .lineLimit(1)
                .accessibilityAddTraits(.isHeader)
            Color.clear.frame(width: 36, height: 36)
        }
        .padding(.horizontal, Spacing.s3)
        .frame(height: 52)
        .background(Theme.Color.appBg)
        .overlay(alignment: .bottom) { Rectangle().fill(Theme.Color.appBorder).frame(height: 1) }
        // On an iPad the bar runs the window's width, Back in its top-left corner.
        .topBarSpansWindow()
    }
}

// MARK: - Grouped list primitives

struct SettingsGroup<Content: View>: View {
    let title: String
    let accent: Color
    var helper: String?
    @ViewBuilder let content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            Text(title.uppercased())
                .font(.system(size: 11, weight: .bold))
                .tracking(0.88)
                .foregroundStyle(accent)
                .padding(.horizontal, Spacing.s1)
                .padding(.top, 18)
                .padding(.bottom, Spacing.s2)
            VStack(spacing: Spacing.s0) { content }
                .background(Theme.Color.appSurface)
                .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
            if let helper {
                Text(helper)
                    .font(.system(size: 11.5))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .padding(.horizontal, Spacing.s1)
                    .padding(.top, Spacing.s2)
            }
        }
    }
}

struct SettingsDivider: View {
    var body: some View {
        Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1).padding(.leading, Spacing.s4)
    }
}

enum SettingsRowTrailing {
    case chevron
    case chipChevron(SettingsChip)
    case connectPill(accent: Color)
    case tzLock(locked: Bool, accent: Color)
    /// In-flight write: a Shimmer placeholder in the trailing slot (JSX 'saving').
    case savingShimmer(width: CGFloat)
    /// Write succeeded: a green "Saved" chip + chevron (JSX 'saved').
    case savedChip
}

struct SettingsRow: View {
    let label: String
    var sub: String?
    let trailing: SettingsRowTrailing
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: Spacing.s3) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(label)
                        .font(.system(size: 15, weight: .medium))
                        .foregroundStyle(Theme.Color.appText)
                    if let sub {
                        Text(sub)
                            .pantopusTextStyle(.caption)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .lineLimit(1)
                    }
                }
                Spacer(minLength: Spacing.s2)
                trailingView
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, 14)
            .frame(minHeight: 48)
            .contentShape(Rectangle())
            .pointerRowHover()
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("settingsRow_\(label)")
    }

    @ViewBuilder
    private var trailingView: some View {
        switch trailing {
        case .chevron:
            Icon(.chevronRight, size: 16, color: Theme.Color.appTextSecondary)
        case let .chipChevron(chip):
            HStack(spacing: Spacing.s2) {
                chip
                Icon(.chevronRight, size: 16, color: Theme.Color.appTextSecondary)
            }
        case let .connectPill(accent):
            Text("Connect")
                .font(.system(size: 12.5, weight: .bold))
                .foregroundStyle(Theme.Color.appTextInverse)
                .padding(.horizontal, 14)
                .padding(.vertical, 7)
                .background(accent)
                .clipShape(Capsule())
                .pantopusShadow(PantopusShadow(color: accent, opacity: 0.27, radius: 3, x: 0, y: 2))
        case let .savingShimmer(width):
            Shimmer(width: width, height: 14, cornerRadius: 7)
        case .savedChip:
            HStack(spacing: Spacing.s2) {
                SettingsSavedChip()
                Icon(.chevronRight, size: 16, color: Theme.Color.appTextSecondary)
            }
        case let .tzLock(locked, accent):
            HStack(spacing: 6) {
                ZStack {
                    RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                        .fill(locked ? Theme.Color.personalBg : Theme.Color.appSurfaceSunken)
                    Icon(locked ? .lock : .keyRound, size: 14, strokeWidth: 2.2, color: locked ? accent : Theme.Color.appTextMuted)
                }
                .frame(width: 30, height: 30)
                .overlay(RoundedRectangle(cornerRadius: Radii.md, style: .continuous).stroke(
                    locked ? accent.opacity(0.2) : Theme.Color.appBorder,
                    lineWidth: 1
                ))
                Icon(.chevronRight, size: 16, color: Theme.Color.appTextSecondary)
            }
        }
    }
}

struct SettingsChip: View {
    let text: String
    var icon: PantopusIcon?
    let tone: SetupChipTone

    var body: some View {
        HStack(spacing: Spacing.s1) {
            if let icon { Icon(icon, size: 10, strokeWidth: 3, color: tone.fg) }
            Text(text.uppercased())
                .font(.system(size: 10.5, weight: .bold))
                .tracking(0.4)
                .foregroundStyle(tone.fg)
        }
        .padding(.horizontal, Spacing.s2)
        .padding(.vertical, 3)
        .background(tone.bg)
        .clipShape(Capsule())
    }
}

/// Green "Saved" confirmation chip shown in a row's trailing slot right after a
/// successful write (JSX SavedChip).
struct SettingsSavedChip: View {
    var body: some View {
        HStack(spacing: Spacing.s1) {
            Icon(.check, size: 12, strokeWidth: 3, color: Theme.Color.success)
            Text("Saved")
                .font(.system(size: 11, weight: .bold))
                .foregroundStyle(Theme.Color.success)
        }
        .padding(.horizontal, 9)
        .padding(.vertical, Spacing.s1)
        .background(Theme.Color.successLight)
        .clipShape(Capsule())
    }
}

struct SettingsSegmented: View {
    let options: [String]
    let selected: Int
    let accent: Color

    var body: some View {
        HStack(spacing: Spacing.s1) {
            ForEach(Array(options.enumerated()), id: \.offset) { idx, opt in
                let on = idx == selected
                Text(opt)
                    .font(.system(size: 12.5, weight: on ? .bold : .semibold))
                    .foregroundStyle(on ? accent : Theme.Color.appTextSecondary)
                    .frame(maxWidth: .infinity)
                    .frame(height: 32)
                    .background(on ? Theme.Color.appSurface : Color.clear)
                    .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                    .pantopusShadow(on ? .sm : .init(color: .clear, opacity: 0, radius: 0, x: 0, y: 0))
            }
        }
        .padding(3)
        .background(Theme.Color.appSurfaceSunken)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
    }
}

// MARK: - Skeleton + error

private struct SettingsSkeleton: View {
    var body: some View {
        ScrollView {
            // In the settings' two columns where the screen holds them; elsewhere one column in this order.
            WideColumns {
                ForEach(0..<3, id: \.self) { index in
                    VStack(alignment: .leading, spacing: Spacing.s0) {
                        Shimmer(width: 110, height: 11, cornerRadius: Radii.xs)
                            .padding(.horizontal, Spacing.s1).padding(.top, 18).padding(.bottom, Spacing.s2)
                        Shimmer(height: 140, cornerRadius: Radii.lg)
                    }
                    .schedulingSection(index == 1 ? .trailing : .leading, order: index, spacing: Spacing.s0)
                }
            }
            .wideColumnsMargins(Spacing.s3)
        }
        .background(Theme.Color.appBg)
    }
}

private struct SettingsErrorView: View {
    let message: String
    let onRetry: () -> Void

    var body: some View {
        VStack(spacing: Spacing.s4) {
            Spacer()
            ZStack {
                Circle().fill(Theme.Color.appSurfaceSunken).frame(width: 64, height: 64)
                Icon(.cloudOff, size: 28, strokeWidth: 1.8, color: Theme.Color.appTextSecondary)
            }
            Text("Couldn't load settings")
                .font(.system(size: 18, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
            Text(message)
                .font(.system(size: 13.5))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
                .frame(maxWidth: 260)
            Button(action: onRetry) {
                HStack(spacing: 6) {
                    Icon(.refreshCw, size: 14, color: Theme.Color.appTextStrong)
                    Text("Try again")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Theme.Color.appTextStrong)
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.vertical, 10)
                .overlay(Capsule().stroke(Theme.Color.appBorder, lineWidth: 1))
                .pointerClickArea()
                .pointerHighlight(cornerRadius: Radii.pill)
            }
            Spacer()
        }
        .centeredClearOfFold()
        .padding(.horizontal, Spacing.s8)
        .background(Theme.Color.appBg)
    }
}
