//
//  TaskAlertsView.swift
//  Pantopus
//
//  "Task alerts", from the links over the tasks (`TaskAlertsModel`): the kinds of work, the center and distance, whether the
//  phone says so, and the alerts there are already. On a wide window what is picked stands on the left, how it is told and
//  the button on the right. Mirrors Android `TaskAlertsScreen`.
//

import SwiftUI
import UserNotifications

struct TaskAlertsView: View {
    /// Back to the tasks, with what to say there once an alert was saved.
    let onClose: @MainActor (ToastMessage?) -> Void
    @State private var model = TaskAlertsModel()
    /// The phone itself shows nothing from Pantopus.
    @State private var isSilenced = false
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.openURL) private var openURL

    private static let top = "top"

    var body: some View {
        VStack(spacing: Spacing.s0) {
            SettingsTopBar(title: "Task alerts") { if !model.isBusy { onClose(nil) } }
            switch model.phase {
            case .failed:
                EmptyState(
                    icon: .cloudOff,
                    headline: "Couldn\u{2019}t load this",
                    subcopy: "We couldn\u{2019}t load your alerts.",
                    cta: .init(title: "Try again") { await model.load() }
                )
                .centeredClearOfFold()
            case .loading, .loaded:
                page
            }
        }
        .background(Theme.Color.appBg)
        .navigationBarBackButtonHidden(true)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .swipeBackDisabled(model.isBusy)
        .task { await model.load() }
        .task(id: scenePhase) { await readPermission() }
        .alert(
            model.question?.title ?? "",
            isPresented: Binding(get: { model.question != nil }, set: { if !$0 { model.question = nil } }),
            presenting: model.question
        ) { question in
            Button("Change and save") { Task { await finish(model.changeAndSave(question)) } }
            Button("Cancel", role: .cancel) {}
        } message: { question in
            Text(question.words)
        }
        .overlay(alignment: .bottom) { toast }
        .accessibilityIdentifier("taskAlerts")
    }

    private func finish(_ saved: ToastMessage?) {
        if let saved { onClose(saved) }
    }

    private func readPermission() async {
        isSilenced = await UNUserNotificationCenter.current().notificationSettings().authorizationStatus == .denied
    }

    private var page: some View {
        ScrollViewReader { scroll in
            ScrollView {
                WideColumns {
                    if model.phase == .loading {
                        Shimmer(height: 320, cornerRadius: Radii.lg)
                            .accessibilityLabel("Loading your alerts")
                            .schedulingSection(.leading, order: 0)
                    } else {
                        sections(scroll)
                    }
                }
                .id(Self.top)
                .padding(.vertical, Spacing.s4)
                .wideColumnsMargins()
            }
            .refreshable { if !model.isBusy { await Task { await model.load() }.value } }
            .safeAreaInset(edge: .bottom, spacing: 0) { if model.phase == .loaded { footer } }
            .wideColumnsScreen()
        }
    }

    @ViewBuilder private func sections(_ scroll: ScrollViewProxy) -> some View {
        kinds
            .disabled(model.isBusy)
            .schedulingSection(.leading, order: 0)
        area
            .disabled(model.isBusy)
            .schedulingSection(.leading, order: 1)
        telling
            .disabled(model.isBusy)
            .schedulingSection(.trailing, order: 2)
        if !model.others.isEmpty {
            others(scroll)
                .disabled(model.isBusy)
                .schedulingSection(.leading, order: 3)
        }
        Text("Saving an alert never makes an offer for you. You can save one with notifications off.")
            .scaledFont(14)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
            .schedulingSection(.trailing, order: 4)
    }

    // MARK: - The alert

    private var kinds: some View {
        DispatchPanel(identifier: "taskAlerts.kinds") {
            VStack(alignment: .leading, spacing: 2) {
                TaskAlertHeading(text: "Pick the work you want")
                line("Up to \(TaskAlertsModel.most) kinds, or any task. We\u{2019}ll let you know when something matches.")
            }
            ClaimChipFlow(spacing: Spacing.s2) {
                TaskAlertChip(title: "Any task", isChosen: model.isAny) { model.toggleAny() }
                ForEach(model.offered, id: \.self) { kind in
                    let isChosen = model.kinds.contains(kind)
                    TaskAlertChip(title: TaskAlertKind.label(kind), isChosen: isChosen) { model.toggle(kind) }
                        .disabled(!isChosen && model.kinds.count >= TaskAlertsModel.most)
                }
            }
            if model.kinds.count >= TaskAlertsModel.most {
                line("That\u{2019}s \(TaskAlertsModel.most). Take one out to add another.")
            }
        }
    }

    private var area: some View {
        DispatchPanel(identifier: "taskAlerts.area") {
            HStack(spacing: Spacing.s3) {
                TaskAlertTile(icon: .mapPin, tint: Theme.Color.primary600, ground: Theme.Color.primary50)
                VStack(alignment: .leading, spacing: 2) {
                    TaskAlertHeading(text: model.center?.name ?? "Choose an area", isHeader: false)
                    line("The center of your search")
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityElement(children: .combine)
                ShopAreaButton(title: model.center == nil ? "Choose" : "Change") { Task { await model.findCenter() } }
                    .accessibilityLabel("\(model.center == nil ? "Choose" : "Change") the center of your search")
            }
            TaskAlertHeading(text: "Within")
            ClaimChipFlow(spacing: Spacing.s2) {
                ForEach(model.offeredMiles, id: \.self) { miles in
                    TaskAlertChip(title: TaskAlertsModel.distance(miles), isChosen: model.miles == miles) { model.choose(miles: miles) }
                }
            }
        }
    }

    private var telling: some View {
        DispatchPanel(identifier: "taskAlerts.telling") {
            TaskAlertHeading(text: "How we tell you")
            Toggle(isOn: Binding(get: { model.tells }, set: { model.setTells($0) })) {
                VStack(alignment: .leading, spacing: 2) {
                    TaskAlertHeading(text: "Notifications", isHeader: false)
                    line("In Pantopus and on your \(DeviceWords.plainName)")
                }
            }
            .tint(Theme.Color.primary600)
            .accessibilityIdentifier("taskAlerts.notify")
            if model.tells, isSilenced {
                DispatchNote(
                    text: "Notifications are off for Pantopus in your \(DeviceWords.plainName)\u{2019}s settings. "
                        + "You\u{2019}ll find matches in Pantopus.",
                    icon: .bellOff,
                    tint: Theme.Color.warning
                )
                TaskAlertLink(title: "Open Settings") {
                    if let url = URL(string: UIApplication.openNotificationSettingsURLString) { openURL(url) }
                }
            }
        }
    }

    // MARK: - The alerts there are

    private func others(_ scroll: ScrollViewProxy) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            TaskAlertHeading(text: model.isNew ? "Your alerts" : "Your other alerts")
            ForEach(model.others) { alert in
                TaskAlertRow(
                    alert: alert,
                    onEdit: {
                        model.edit(alert)
                        withAnimation { scroll.scrollTo(Self.top, anchor: .top) }
                    },
                    onNotify: { on in Task { await model.setNotify(alert, to: on) } }
                )
            }
        }
    }

    // MARK: - The button

    private var footer: some View {
        ConfirmFooter(underTrailingColumn: true, pageMargin: Spacing.s4) {
            if let problem = model.problem {
                DispatchNote(text: problem, icon: .alertCircle, tint: Theme.Color.error)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityIdentifier("taskAlerts.problem")
            }
            PrimaryButton(title: "Save alert", isEnabled: model.canSave) { await finish(model.save()) }
                .accessibilityIdentifier("taskAlerts.save")
        }
    }

    @ViewBuilder private var toast: some View {
        if let toast = model.toast {
            ToastView(message: toast)
                .padding(.bottom, Spacing.s16)
                .dismissToast(after: toast) { model.toast = nil }
                .besideFold()
        }
    }

    private func line(_ text: String) -> some View {
        Text(text)
            .scaledFont(14)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
    }
}

// MARK: - Parts

private struct TaskAlertHeading: View {
    let text: String
    var isHeader = true

    var body: some View {
        Text(text)
            .scaledFont(15, weight: .semibold)
            .foregroundStyle(Theme.Color.appText)
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityAddTraits(isHeader ? .isHeader : [])
    }
}

private struct TaskAlertTile: View {
    let icon: PantopusIcon
    let tint: Color
    let ground: Color

    var body: some View {
        Icon(icon, size: 18, color: tint)
            .frame(width: 36, height: 36)
            .background(ground, in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .accessibilityHidden(true)
    }
}

private struct TaskAlertChip: View {
    let title: String
    let isChosen: Bool
    let action: () -> Void
    @Environment(\.isEnabled) private var isEnabled

    var body: some View {
        Button(action: action) {
            HStack(spacing: 6) {
                if isChosen { Icon(.check, size: 14, strokeWidth: 2.6, color: Theme.Color.primary700) }
                Text(title)
                    .scaledFont(14, weight: isChosen ? .semibold : .medium)
                    .foregroundStyle(isChosen ? Theme.Color.primary700 : Theme.Color.appTextStrong)
            }
            .padding(.horizontal, 15)
            .frame(minHeight: 44)
            .background(isChosen ? Theme.Color.primary50 : Theme.Color.appSurface, in: Capsule())
            .overlay(Capsule().stroke(isChosen ? Theme.Color.primary600 : Theme.Color.appBorderStrong, lineWidth: 1))
            .contentShape(Capsule())
            .pointerLift(cornerRadius: Radii.pill)
        }
        .buttonStyle(.plain)
        .opacity(isEnabled || isChosen ? 1 : 0.5)
        .accessibilityAddTraits(isChosen ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("taskAlerts.chip.\(title)")
    }
}

private struct TaskAlertLink: View {
    let title: String
    let action: () -> Void
    @Environment(\.isEnabled) private var isEnabled

    var body: some View {
        Button(action: action) {
            Text(title)
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(isEnabled ? Theme.Color.primaryInk : Theme.Color.appTextMuted)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
                .pointerHighlightsWords()
        }
        .buttonStyle(.plain)
    }
}

/// One alert as a whole: "Handyman and Moving", "25 mi · Paused".
private struct TaskAlertRow: View {
    let alert: TaskAlert
    let onEdit: () -> Void
    let onNotify: (Bool) -> Void

    var body: some View {
        let isOn = alert.searches[0].tells
        DispatchPanel {
            HStack(alignment: .top, spacing: Spacing.s3) {
                TaskAlertTile(
                    icon: isOn ? .bell : .bellOff,
                    tint: Theme.Color.appTextSecondary,
                    ground: Theme.Color.appSurfaceSunken
                )
                VStack(alignment: .leading, spacing: 2) {
                    TaskAlertHeading(text: alert.title, isHeader: false)
                    Text(alert.line)
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                    HStack(spacing: Spacing.s4) {
                        // More kinds than one alert can hold, saved one by one: they are changed in Saved.
                        if alert.searches.count <= TaskAlertsModel.most {
                            TaskAlertLink(title: "Edit", action: onEdit)
                                .accessibilityLabel("Edit \(alert.title)")
                        }
                        TaskAlertLink(title: isOn ? "Pause" : "Resume") { onNotify(!isOn) }
                            .accessibilityLabel("\(isOn ? "Pause" : "Resume") \(alert.title)")
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
    }
}
