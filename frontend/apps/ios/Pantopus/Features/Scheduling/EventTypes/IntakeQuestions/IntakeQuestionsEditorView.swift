//
//  IntakeQuestionsEditorView.swift
//  Pantopus
//
//  Stream I2 — B3 Intake Questions Editor (routed full-screen FormShell port of
//  the design's bottom-sheet `intake-frames.jsx`). Name + email render as locked
//  "always asked" rows inside one white ListBlock card; custom questions are flat
//  rows inside a second ListBlock card, each carrying a trash-2 + a grip-vertical
//  drag handle. Tapping a row replaces it with the inline blue `EditGroup` field
//  group (label, 3-column segmented type selector, options list, bordered
//  required-toggle row, "Save question" + red Delete). A pillar-accent overline
//  ("Personal · Intro call") sits above the title. On a big screen that holds two
//  columns the list keeps every row and the question being edited opens beside it.
//

import SwiftUI

struct IntakeQuestionsEditorView: View {
    @State private var viewModel: IntakeQuestionsEditorViewModel
    /// How far down the columns the open question's row is, so its editor opens level with it.
    @State private var openRowTop: CGFloat = 0
    @Environment(\.dismiss) private var dismiss

    init(viewModel: IntakeQuestionsEditorViewModel) {
        _viewModel = State(wrappedValue: viewModel)
    }

    private var isReady: Bool {
        if case .ready = viewModel.phase { return true }
        return false
    }

    var body: some View {
        content
            .wideColumnsScreen()
            .background(Theme.Color.appBg)
            .navigationTitle("Intake questions")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar(isReady ? .hidden : .visible, for: .navigationBar)
            .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
            .task { await viewModel.load() }
            .accessibilityIdentifier("scheduling.intakeQuestions")
            .alert("Couldn't save", isPresented: saveErrorPresented) {
                Button("OK", role: .cancel) {}
            } message: {
                Text(viewModel.saveError ?? "")
            }
    }

    @ViewBuilder
    private var content: some View {
        switch viewModel.phase {
        case .loading:
            loadingSkeleton
        case let .error(message):
            ErrorState(headline: "Couldn't load these questions", message: message) {
                await viewModel.reload()
            }
        case .ready:
            editor
        }
    }

    private var editor: some View {
        FormShell(
            title: "Intake questions",
            subtitle: viewModel.eventName.isEmpty ? nil : viewModel.eventName,
            leading: .back,
            rightActionLabel: "Done",
            isValid: viewModel.isValid,
            isDirty: viewModel.isDirty,
            isSaving: viewModel.isSaving,
            onClose: { dismiss() },
            onCommit: { Task { if await viewModel.save() { dismiss() } } },
            content: {
                overline.wideColumnsMargins()
                helper.overColumnsReadingWidth().wideColumnsMargins()
                // The questions on the left and the one being edited on the right where the form holds two phone-wide
                // columns; elsewhere one under another, the editor in its row's place.
                WideColumns {
                    lockedDefaults.schedulingSection(.leading, order: 0)
                    questionList.schedulingSection(.leading, order: 1, spacing: Spacing.s5)
                    addButton.schedulingSection(.leading, order: 2, spacing: Spacing.s5)
                    IntakeQuestionBeside(viewModel: viewModel, rowTop: openRowTop)
                        .schedulingSection(.trailing, order: 3, isFirst: true)
                }
                .coordinateSpace(.named(IntakeQuestionsCard.columnsSpace))
                .wideColumnsMargins()
            }
        )
    }

    /// Pillar-accent overline ("Personal · Intro call") above the title — the
    /// design sheet's identity line (FormShell already prints the subtitle).
    private var overline: some View {
        Text(viewModel.pillarOverline.uppercased())
            .font(.system(size: 9.5, weight: .bold))
            .tracking(0.7)
            .foregroundStyle(viewModel.owner.theme.accent)
            .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var helper: some View {
        Text("Ask people a few things when they book. Name and email are always asked.")
            .font(.system(size: 11))
            .foregroundStyle(Theme.Color.appTextSecondary)
            .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// Locked defaults — bare white ListBlock card (no overline), each row a
    /// sunken icon tile + label + "Always asked" caption + lock glyph.
    private var lockedDefaults: some View {
        VStack(spacing: 0) {
            IntakeLockedRow(icon: .user, title: "Name", isLast: false)
            IntakeLockedRow(icon: .mail, title: "Email", isLast: true)
        }
        .padding(.horizontal, Spacing.s4)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.xl).stroke(Theme.Color.appBorder, lineWidth: 1))
    }

    private var questionList: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            Text("Your questions".uppercased())
                .font(.system(size: 9.5, weight: .bold))
                .tracking(0.7)
                .foregroundStyle(Theme.Color.appTextMuted)
                .padding(.top, Spacing.s2)
                .accessibilityAddTraits(.isHeader)
            if viewModel.questions.isEmpty {
                Text("You haven't added any yet.")
                    .font(.system(size: 11))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
            } else {
                IntakeQuestionsCard(viewModel: viewModel, openRowTop: $openRowTop)
            }
        }
    }

    private var addButton: some View {
        Button(
            action: { viewModel.startAdd() },
            label: {
                HStack(spacing: 7) {
                    Icon(.plus, size: 17, strokeWidth: 2.4, color: Theme.Color.appTextInverse)
                    Text("Add a question")
                        .font(.system(size: 13.5, weight: .bold))
                        .foregroundStyle(Theme.Color.appTextInverse)
                }
                .frame(maxWidth: .infinity)
                .frame(height: 44)
                .background(Theme.Color.primarySolid)
                .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .pantopusShadow(.primary)
                .pointerLift(cornerRadius: Radii.lg)
            }
        )
        .buttonStyle(.plain)
        .padBottomActionWidth()
        .padding(.top, Spacing.s2)
        .accessibilityIdentifier("scheduling.intake.addQuestion")
    }

    /// In the editor's columns: the questions on the left, the place of the one being edited on the right.
    private var loadingSkeleton: some View {
        ScrollView {
            WideColumns {
                ForEach(0..<3, id: \.self) { index in
                    Shimmer(height: 64, cornerRadius: Radii.lg)
                        .schedulingSection(.leading, order: index, spacing: Spacing.s3)
                }
                SchedulingSplitOnly {
                    Shimmer(height: 140, cornerRadius: Radii.lg)
                }
                .schedulingSection(.trailing, order: 3, isFirst: true)
            }
            .wideColumnsMargins()
            .padding(.vertical, Spacing.s4)
        }
    }

    private var saveErrorPresented: Binding<Bool> {
        Binding(get: { viewModel.saveError != nil }, set: { if !$0 { viewModel.saveError = nil } })
    }
}

// MARK: - The questions, and the one being edited

/// One white ListBlock card; flat rows separated by 1px dividers. The row
/// being edited is replaced in place by the blue EditGroup field group; where
/// the editor opens beside the list, the row stays and is marked instead.
private struct IntakeQuestionsCard: View {
    static let columnsSpace = "scheduling.intake.columns"

    @Bindable var viewModel: IntakeQuestionsEditorViewModel
    @Binding var openRowTop: CGFloat
    @Environment(\.wideColumnsSplit) private var opensBeside

    var body: some View {
        VStack(spacing: 0) {
            ForEach($viewModel.questions) { $question in
                let id = question.id
                let index = viewModel.questions.firstIndex { $0.id == id } ?? 0
                let isEditing = viewModel.isEditing(id)
                if isEditing, !opensBeside {
                    IntakeQuestionEditGroup(
                        question: $question,
                        onSave: { viewModel.saveEditing() },
                        onDelete: { viewModel.deleteQuestion(id) },
                        onTypeChange: { viewModel.didChangeType(id) },
                        onAddOption: { viewModel.addOption(to: id) },
                        onRemoveOption: { viewModel.removeOption(from: id, at: $0) }
                    )
                    .padding(.vertical, Spacing.s1)
                } else {
                    IntakeQuestionRow(
                        question: question,
                        isLast: index == viewModel.questions.count - 1,
                        canMoveUp: index > 0,
                        canMoveDown: index < viewModel.questions.count - 1,
                        isOpenBeside: isEditing,
                        onEdit: { viewModel.edit(id) },
                        onDelete: { viewModel.deleteQuestion(id) },
                        onMoveUp: { viewModel.move(id, by: -1) },
                        onMoveDown: { viewModel.move(id, by: 1) }
                    )
                    .background {
                        if isEditing { openRowMark }
                    }
                }
            }
        }
        .padding(.horizontal, Spacing.s4)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.xl).stroke(Theme.Color.appBorder, lineWidth: 1))
    }

    /// The open row's tint, across the card. It also says how far down the row is.
    private var openRowMark: some View {
        Theme.Color.primary50
            .padding(.horizontal, -Spacing.s4)
            .onGeometryChange(for: CGFloat.self) { $0.frame(in: .named(Self.columnsSpace)).minY } action: { openRowTop = $0 }
    }
}

/// Beside the questions on a big screen: the one being edited, level with its row, or a note while none is. Nothing in
/// one column, where the editor takes the row's place in the list.
private struct IntakeQuestionBeside: View {
    let viewModel: IntakeQuestionsEditorViewModel
    let rowTop: CGFloat
    @Environment(\.wideColumnsSplit) private var opensBeside

    var body: some View {
        if opensBeside {
            if let question = viewModel.questions.first(where: { viewModel.isEditing($0.id) }) {
                let id = question.id
                IntakeQuestionEditGroup(
                    question: binding(to: question),
                    onSave: { viewModel.saveEditing() },
                    onDelete: { viewModel.deleteQuestion(id) },
                    onTypeChange: { viewModel.didChangeType(id) },
                    onAddOption: { viewModel.addOption(to: id) },
                    onRemoveOption: { viewModel.removeOption(from: id, at: $0) }
                )
                .id(id)
                .padding(.top, rowTop)
            } else {
                note
            }
        }
    }

    /// The question by its id, so typing goes to the right one after a move, and nowhere once it is deleted.
    private func binding(to question: EditableQuestion) -> Binding<EditableQuestion> {
        Binding(
            get: { viewModel.questions.first { $0.id == question.id } ?? question },
            set: { changed in
                guard let index = viewModel.questions.firstIndex(where: { $0.id == question.id }) else { return }
                viewModel.questions[index] = changed
            }
        )
    }

    private var note: some View {
        VStack(spacing: Spacing.s2) {
            Icon(.pencil, size: 24, color: Theme.Color.appTextMuted)
            Text(viewModel.questions.isEmpty ? "Add a question to write it here" : "Pick a question to edit it here")
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
        }
        .padding(.vertical, Spacing.s8)
        .padding(.horizontal, Spacing.s4)
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .combine)
    }
}

// MARK: - Locked default row

/// Design `LockedRow` — 32pt sunken icon tile · label + "Always asked" caption ·
/// lock glyph. No toggle, no drag. Divider below unless `isLast`.
private struct IntakeLockedRow: View {
    let icon: PantopusIcon
    let title: String
    let isLast: Bool

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 11) {
                Icon(icon, size: 15, strokeWidth: 2, color: Theme.Color.appTextSecondary)
                    .frame(width: 32, height: 32)
                    .background(Theme.Color.appSurfaceSunken)
                    .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                VStack(alignment: .leading, spacing: 1) {
                    Text(title)
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                    Text("Always asked")
                        .font(.system(size: 10.5))
                        .foregroundStyle(Theme.Color.appTextMuted)
                }
                Spacer()
                Icon(.lock, size: 14, strokeWidth: 2, color: Theme.Color.appTextMuted)
                    .accessibilityLabel("Always asked")
            }
            .padding(.vertical, 10)
            if !isLast {
                Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
            }
        }
    }
}
