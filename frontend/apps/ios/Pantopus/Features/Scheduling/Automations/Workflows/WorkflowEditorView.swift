//
//  WorkflowEditorView.swift
//  Pantopus
//
//  Stream I16 — H3 Workflow Editor (full screen). Build / Activity tabs. The
//  Build tab is a scroll of sections: an optional name, a Trigger summary row
//  (opens the H4 Trigger Picker), an Action channel picker (SMS disabled "coming
//  soon") with the channel-implied audience, a Message body with an "Insert
//  variable" bar (opens H6), a live counter and a Preview button (opens H7), and
//  an active toggle. Activity is a friendly empty until a run-log endpoint
//  exists. Save POSTs (new) or PUTs (existing). Matches the design suite's H3.
//

import SwiftUI

struct WorkflowEditorView: View {
    @State private var model: WorkflowEditorViewModel
    @Environment(\.dismiss) private var dismiss

    init(
        owner: SchedulingOwner,
        workflowId: String?,
        client: SchedulingClient = .shared
    ) {
        _model = State(wrappedValue: WorkflowEditorViewModel(owner: owner, workflowId: workflowId, client: client))
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            AutoTopBar(
                title: model.navTitle,
                leading: .close,
                onLeading: { dismiss() },
                trailing: AnyView(
                    AutoTopBarTextButton(title: "Save", isEnabled: model.canSave) { saveAndDismiss() }
                )
            )
            AutoUnderlineTabs(
                tabs: ["Build", "Activity"],
                selectedIndex: model.tab.rawValue,
                accent: model.accent
            ) { model.tab = WorkflowEditorViewModel.Tab(rawValue: $0) ?? .build }
            content
        }
        // The tabs and the loading frame have the window's width from the start, as the page does.
        .wideColumnsScreen()
        .background(Theme.Color.appBg)
        .navigationBarBackButtonHidden(true)
        .task { await model.load() }
        .sheet(isPresented: $model.showTriggerPicker) {
            TriggerPickerSheet(
                trigger: model.trigger,
                offsetMinutes: model.offsetMinutes,
                accent: model.accent,
                onApply: { trigger, offset in model.applyTrigger(trigger, offsetMinutes: offset) },
                onClose: { model.showTriggerPicker = false }
            )
        }
        .sheet(isPresented: $model.showVariablePicker) {
            VariablePickerSheet(
                accent: model.accent,
                onInsert: { model.insert(variable: $0) },
                onClose: { model.showVariablePicker = false }
            )
        }
        .sheet(isPresented: $model.showPreview) {
            MessagePreviewView(
                owner: model.owner,
                subject: model.previewDraft.subject,
                body: model.previewDraft.body,
                channel: model.previewDraft.channel
            ) { model.showPreview = false }
                .presentationDetents([.large])
                .presentationSizingPageOnIPad()
                .presentationDragIndicator(.visible)
        }
        .asks(deleteQuestion, from: .page)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .accessibilityIdentifier("scheduling.workflows.editor")
    }

    private var deleteQuestion: SchedulingQuestion {
        SchedulingQuestion(
            title: "Delete \"\(model.name.isEmpty ? "this workflow" : model.name)\"?",
            message: "This workflow will be permanently removed and can't be undone.",
            yes: "Delete workflow",
            no: "Keep",
            isAsked: $model.showDeleteConfirm
        ) { Task { if await model.delete() { dismiss() } } }
    }

    private func saveAndDismiss() {
        Task { if await model.save() { dismiss() } }
    }

    @ViewBuilder
    private var content: some View {
        switch model.phase {
        case .loading:
            loadingBody
        case .loaded:
            switch model.tab {
            case .build: buildBody
            case .activity: activityBody
            }
        case let .error(message):
            AutoErrorView(headline: "Couldn't load workflow", message: message) {
                Task { await model.load() }
            }
        }
    }

    // MARK: Build tab

    private var buildBody: some View {
        VStack(spacing: Spacing.s0) {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    // Where the screen holds two phone-wide columns: the name, trigger and action on the left, the
                    // message, how it arrives and its switch on the right; elsewhere one column in this order, without
                    // how it arrives (Preview shows it).
                    WideColumns {
                        nameSection.schedulingSection(.leading, order: 0, spacing: 16)
                        triggerSection.schedulingSection(.leading, order: 1, spacing: 16)
                        actionSection.schedulingSection(.leading, order: 2, spacing: 16)
                        messageSection.schedulingSection(.trailing, order: 3, spacing: 16)
                        SchedulingSplitOnly {
                            MessageAsItArrives(
                                channel: model.channel,
                                message: model.message,
                                accent: model.accent,
                                accentBg: model.accentBg
                            )
                        }
                        .schedulingSection(.trailing, order: 4, spacing: 16)
                        enableSection.schedulingSection(.trailing, order: 5, spacing: 16)
                        if let saveError = model.saveError {
                            AutoNote(tone: .error, icon: .alertTriangle, text: saveError)
                                .schedulingSection(.trailing, order: 6, spacing: 16)
                        }
                        if let deleteError = model.deleteError {
                            AutoNote(tone: .error, icon: .alertTriangle, text: deleteError)
                                .schedulingSection(.trailing, order: 7, spacing: 16)
                        }
                        if !model.isNew {
                            deleteWorkflowButton.schedulingSection(.leading, order: 8, spacing: 16)
                        }
                    }
                    Color.clear.frame(height: Spacing.s4)
                }
                .wideColumnsMargins(Spacing.s3)
                .padding(.top, Spacing.s3)
            }
            AutoSheetFooter(underTrailingColumn: true) {
                AutoPrimaryButton(
                    title: model.isSaving ? "Saving" : "Save workflow",
                    icon: .check,
                    isSaving: model.isSaving,
                    isDisabled: !model.canSave,
                    action: saveAndDismiss
                )
            }
        }
    }

    private func sectionHeader(_ text: String) -> some View {
        AutoOverline(text: text).padding(.horizontal, 2)
    }

    private var nameSection: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            sectionHeader("Name · optional")
            AutoTextField(placeholder: model.channel.actionSummary, text: $model.name, accent: model.accent)
        }
    }

    private var triggerSection: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            sectionHeader("Trigger")
            AutoCard(padding: EdgeInsets(top: 4, leading: 13, bottom: 4, trailing: 13)) {
                Button { model.showTriggerPicker = true } label: {
                    HStack(spacing: 11) {
                        autoIconTile(model.trigger.icon, bg: model.accentBg, fg: model.accent)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(model.trigger.summary(offsetMinutes: model.offsetMinutes))
                                .font(.system(size: 14, weight: .semibold)).foregroundStyle(Theme.Color.appText)
                            Text("Tap to choose when this runs").font(.system(size: 11)).foregroundStyle(Theme.Color.appTextSecondary)
                        }
                        Spacer(minLength: Spacing.s2)
                        Icon(.chevronRight, size: 16, color: Theme.Color.appTextMuted)
                    }
                    .padding(.vertical, 11)
                    .contentShape(Rectangle())
                    .marginRowPointer()
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("workflowEditor.triggerRow")
            }
        }
    }

    private var actionSection: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            sectionHeader("Action")
            AutoCard(padding: EdgeInsets(top: 12, leading: 13, bottom: 12, trailing: 13)) {
                VStack(alignment: .leading, spacing: 10) {
                    HStack(spacing: 7) {
                        ForEach(WorkflowChannel.allCases, id: \.self) { channel in
                            AutoChannelChip(
                                label: channel.label,
                                icon: channel.icon,
                                isOn: model.channel == channel,
                                isComingSoon: channel.isComingSoon,
                                accent: model.accent,
                                accentBg: model.accentBg
                            ) { model.setChannel(channel) }
                        }
                        Spacer(minLength: Spacing.s0)
                    }
                    Text(model.recipientCaption).font(.system(size: 11)).foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
        }
    }

    private var messageSection: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            sectionHeader("Message")
            VStack(alignment: .leading, spacing: 8) {
                insertVariableBar
                AutoTextEditor(
                    placeholder: "Write what this sends…",
                    text: $model.message,
                    isError: model.didAttemptSave && model.messageIsEmpty
                )
                HStack(alignment: .top, spacing: Spacing.s2) {
                    messageHint
                    Spacer(minLength: Spacing.s2)
                    Text("\(model.messageCount) / \(model.counterLimit)")
                        .font(.system(size: 11, design: .monospaced))
                        .foregroundStyle(model.isOverLimit ? Theme.Color.error : Theme.Color.appTextMuted)
                }
                HStack {
                    Spacer()
                    Button { model.showPreview = true } label: {
                        HStack(spacing: 4) {
                            Icon(.eye, size: 13, color: model.canPreview ? Theme.Color.primary600 : Theme.Color.appTextMuted)
                            Text("Preview").font(.system(size: 12, weight: .bold))
                                .foregroundStyle(model.canPreview ? Theme.Color.primaryInk : Theme.Color.appTextMuted)
                        }
                        .pointerHighlight(outset: Spacing.s2)
                        .hitAreaOnBigScreens(horizontal: Spacing.s2, vertical: 15)
                    }
                    .disabled(!model.canPreview)
                    .accessibilityIdentifier("workflowEditor.preview")
                }
            }
        }
    }

    @ViewBuilder
    private var messageHint: some View {
        if model.didAttemptSave, model.messageIsEmpty {
            Text("Add a message before saving.").font(.system(size: 11, weight: .semibold)).foregroundStyle(Theme.Color.error)
        } else if model.channel == .sms {
            Text("Messages over 160 characters send as more than one.").font(.system(size: 11))
                .foregroundStyle(Theme.Color.appTextSecondary)
        } else {
            Text("Variables fill in per booking.").font(.system(size: 11)).foregroundStyle(Theme.Color.appTextSecondary)
        }
    }

    private var insertVariableBar: some View {
        Button { model.showVariablePicker = true } label: {
            HStack(spacing: 5) {
                Icon(.hash, size: 12, strokeWidth: 2.4, color: model.accent)
                Text("Insert variable").font(.system(size: 11.5, weight: .semibold)).foregroundStyle(Theme.Color.appTextStrong)
            }
            .padding(.horizontal, 12)
            .frame(height: 30)
            .background(Theme.Color.appSurface)
            .clipShape(Capsule())
            .overlay(Capsule().stroke(style: StrokeStyle(lineWidth: 1.5, dash: [4, 3])).foregroundStyle(Theme.Color.appBorderStrong))
            .pointerLift(cornerRadius: Radii.pill)
            .hitAreaOnBigScreens(vertical: 7)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("workflowEditor.insertVariable")
    }

    private var enableSection: some View {
        AutoCard(padding: EdgeInsets(top: 12, leading: 14, bottom: 12, trailing: 14)) {
            HStack(spacing: Spacing.s3) {
                VStack(alignment: .leading, spacing: 1) {
                    Text("Workflow active").font(.system(size: 13, weight: .semibold)).foregroundStyle(Theme.Color.appText)
                    Text("Turn off to pause without deleting.").font(.system(size: 11)).foregroundStyle(Theme.Color.appTextSecondary)
                }
                Spacer(minLength: Spacing.s2)
                Toggle("", isOn: $model.isActive)
                    .labelsHidden()
                    .tint(model.accent)
                    .accessibilityLabel("Workflow active")
            }
        }
    }

    /// Destructive delete row — visible only when editing an existing workflow
    /// (mirrors the template editor's delete pattern).
    private var deleteWorkflowButton: some View {
        Button(role: .destructive) {
            model.showDeleteConfirm = true
        } label: {
            HStack(spacing: Spacing.s2) {
                Icon(.trash2, size: 14, color: Theme.Color.error)
                Text("Delete workflow")
                    .font(.system(size: 13, weight: .bold))
                    .foregroundStyle(Theme.Color.error)
            }
            .frame(maxWidth: .infinity, minHeight: 38)
            .clickTakesAll()
            .pointerHighlight()
            .hitAreaOnBigScreens(vertical: 3)
        }
        .buttonStyle(.plain)
        .asks(deleteQuestion, from: .button)
        .padding(.horizontal, Spacing.s2)
        .accessibilityIdentifier("workflowEditor.delete")
    }
}

private extension WorkflowEditorView {
    // MARK: Activity tab

    var activityBody: some View {
        ScrollView {
            AutoInlineEmpty(
                icon: .clock,
                headline: "No activity yet",
                subcopy: "Once this workflow runs, delivered and failed sends will show up here.",
                accent: model.accent,
                accentBg: model.accentBg
            )
            .padding(.top, Spacing.s12)
            .besideFold()
        }
    }

    // MARK: Loading

    var loadingBody: some View {
        ScrollView {
            // In the page's columns: the name, trigger and action, then the message.
            WideColumns {
                ForEach(0..<4, id: \.self) { order in
                    VStack(alignment: .leading, spacing: Spacing.s4) {
                        Shimmer(width: 90, height: 9, cornerRadius: Radii.xs)
                        Shimmer(height: 70, cornerRadius: Radii.xl)
                    }
                    .schedulingSection(order < 3 ? .leading : .trailing, order: order)
                }
            }
            .wideColumnsMargins(Spacing.s3)
            .padding(.top, Spacing.s4)
        }
    }
}

#if DEBUG
#Preview {
    NavigationStack {
        WorkflowEditorView(owner: .personal, workflowId: nil)
    }
}
#endif
