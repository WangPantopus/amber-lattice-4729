//
//  PlanBringListScreen.swift
//  Pantopus
//
//  Plans for the holidays, board 19 (Bring): the bring list, for the host.
//  Pushed from the host form's "Bring list" row and from the plan's bring
//  card. The items with who is bringing each; an X that removes one; "Add
//  something"; tap a name to change it, add a short note, or bring it
//  yourself; "Guests can add their own"; "Done". On a big screen the list is
//  on one side and "Add something" stays beside it, with the tapped thing's
//  name and note over it, where a phone opens a sheet.
//

import SwiftUI

struct PlanBringListScreen: View {
    @Bindable var editor: PlanBringEditor
    /// After "Done" went through (on a posted plan, once the list is saved).
    let onDone: () -> Void
    let onBack: () -> Void

    @State private var confirmRemove: PlanBringEditor.Item?
    @FocusState private var addFocused: Bool
    /// The row just added, to bring into view on a big screen.
    @State private var added: PlanBringEditor.Item.ID?
    /// Two: a tapped thing is changed beside the list.
    @State private var columns = 1
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        VStack(spacing: 0) {
            PlanNavBar(title: "Bring list", plan: editor.planTitle, leading: .back, onLeading: onBack)
            ScrollViewReader { proxy in
                list.onChange(of: added) { _, added in
                    if let added { show(added, with: proxy) }
                }
            }
            footer
        }
        .readsPlanPageColumns($columns)
        .background(Theme.Color.appBg)
        .toolbar(.hidden, for: .navigationBar)
        .sheet(item: inSheet) { item in
            PlanBringItemEditor(item: item, listed: listed(item), onChange: type) { editor.keepChanging() }
        }
        // Left without Save (Back, a swipe): what was typed beside the list is in it.
        .onDisappear { if columns > 1 { editor.keepChanging() } }
        .alert(
            "Remove \(confirmRemove?.label ?? "")?",
            isPresented: Binding(get: { confirmRemove != nil }, set: { if !$0 { confirmRemove = nil } }),
            presenting: confirmRemove
        ) { item in
            Button("Remove", role: .destructive) { editor.remove(item) }
            Button("Keep it", role: .cancel) {}
        } message: { item in
            Text("\(item.claimName ?? "Someone") was bringing it.")
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("planBringList")
    }

    private var list: some View {
        ScrollView {
            PlanPageSections {
                Group {
                    Text("List what's needed. Guests pick what they'll bring, in the app or in a browser.")
                        .planFont(.small)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                    if !editor.items.isEmpty { items } else if columns > 1, editor.isRead { nothingYet }
                }
                .planPageSection(.leading, order: 0)
                Group {
                    if columns > 1, let changing = editor.changing { changeBeside(changing) }
                    addField
                    PlanSwitchRow(
                        title: "Guests can add their own",
                        subtitle: "\u{201C}I'll bring something else\u{201D}",
                        isOn: $editor.guestsCanAdd
                    )
                    .accessibilityIdentifier("planBringGuestsCanAdd")
                    if let error = editor.error {
                        Text(error)
                            .planFont(.small)
                            .foregroundStyle(Theme.Color.error)
                            .fixedSize(horizontal: false, vertical: true)
                            .accessibilityIdentifier("planBringError")
                    }
                }
                // Beside a longer list the field stays where it is, so one thing after another can be added. Under a
                // thing being changed it is at the end: while it is typed in, that end stays over the keyboard.
                .planPageSection(.trailing, order: 1, staysInView: true, showsItsEnd: addFocused)
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.top, Spacing.s2)
            .padding(.bottom, Spacing.s6)
        }
        .scrollDismissesKeyboard(.interactively)
    }

    /// One column: the thing being changed is in a sheet. It keeps what is typed when the page gets wider or narrower.
    private var inSheet: Binding<PlanBringEditor.Item?> {
        Binding(get: { columns > 1 ? nil : editor.changing }, set: { if columns == 1 { editor.changing = $0 } })
    }

    /// Typed in the thing being changed. A field that ends after it was saved or closed changes nothing.
    private func type(_ item: PlanBringEditor.Item) {
        if editor.changing?.id == item.id { editor.changing = item }
    }

    /// The thing as the list has it, before what is typed now.
    private func listed(_ item: PlanBringEditor.Item) -> PlanBringEditor.Item? {
        editor.items.first { $0.id == item.id }
    }

    private func change(_ item: PlanBringEditor.Item) {
        guard editor.changing?.id != item.id else { return }
        // Another one open beside the list: what was typed there stays.
        editor.keepChanging()
        editor.changing = listed(item)
    }

    private func changeBeside(_ item: PlanBringEditor.Item) -> some View {
        PlanCardBox(padding: Spacing.s4) {
            PlanBringItemFields(
                // A field that ends once another thing is open still reads its own.
                item: Binding(get: { editor.changing.flatMap { $0.id == item.id ? $0 : nil } ?? item }, set: { type($0) }),
                listed: listed(item),
                onClose: { editor.changing = nil },
                onSave: { editor.keepChanging() }
            )
        }
        .id(item.id)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("planBringItemBeside")
    }

    private var nothingYet: some View {
        Text("Nothing on the list yet. What you add shows here.")
            .planFont(.body)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .multilineTextAlignment(.center)
            .padding(Spacing.s4)
            .frame(maxWidth: .infinity, minHeight: 120)
            .background(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).fill(Theme.Color.appSurfaceSunken))
            .accessibilityIdentifier("planBringNothingYet")
    }

    private func add() {
        let count = editor.items.count
        editor.add()
        if editor.items.count > count { added = editor.items.last?.id }
    }

    /// On a phone the new row is right over the field. Beside the field it can be under the visible part: bring it up,
    /// once it is laid out. Already in view, nothing moves.
    private func show(_ item: PlanBringEditor.Item.ID, with proxy: ScrollViewProxy) {
        guard WideLayout.isBigScreen else { return }
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(50))
            withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.25)) { proxy.scrollTo(item) }
        }
    }

    private var items: some View {
        PlanFormCard {
            ForEach(Array(editor.items.enumerated()), id: \.element.id) { index, item in
                if index > 0 { Divider().overlay(Theme.Color.appBorder) }
                HStack(spacing: Spacing.s3) {
                    Button { change(item) } label: {
                        VStack(alignment: .leading, spacing: 0) {
                            Text(item.label).planFont(.bodyStrong).foregroundStyle(Theme.Color.appText)
                            Text(item.line)
                                .planFont(.small)
                                .foregroundStyle(Theme.Color.appTextSecondary)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.vertical, 10)
                        .contentShape(Rectangle())
                        .planRowInCard(isOpen: columns > 1 && editor.changing?.id == item.id)
                    }
                    .buttonStyle(.plain)
                    .accessibilityElement(children: .combine)
                    .accessibilityAddTraits(columns > 1 && editor.changing?.id == item.id ? .isSelected : [])
                    .accessibilityHint("Change it or add a note")
                    .accessibilityIdentifier("planBringItem")
                    Button {
                        if item.claimName != nil { confirmRemove = item } else { editor.remove(item) }
                    } label: {
                        Icon(.x, size: 18, color: Theme.Color.appText)
                            .frame(width: 44, height: 44)
                            .contentShape(Rectangle())
                            .pointerHighlight()
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Remove \(item.label)")
                    .accessibilityIdentifier("planBringRemove")
                }
                .id(item.id)
            }
        }
    }

    private var addField: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text.planOverline("Add something")
            HStack(spacing: Spacing.s2) {
                TextField("Cranberry sauce", text: $editor.newLabel)
                    .planFont(.body)
                    .submitLabel(.done)
                    .focused($addFocused)
                    .onSubmit { add() }
                    .onChange(of: editor.newLabel) { _, new in
                        if new.count > PlanBringEditor.labelLimit { editor.newLabel = String(new.prefix(PlanBringEditor.labelLimit)) }
                    }
                    .padding(.horizontal, 14)
                    .frame(minHeight: 48)
                    .typesInFieldOnTap($addFocused)
                    .background(RoundedRectangle(cornerRadius: Radii.md, style: .continuous).fill(Theme.Color.appSurface))
                    .overlay(RoundedRectangle(cornerRadius: Radii.md, style: .continuous).stroke(Theme.Color.appBorderStrong, lineWidth: 1))
                    .accessibilityLabel("Add something")
                    .accessibilityIdentifier("planBringNew")
                Button { add() } label: {
                    Icon(.plus, size: 20, color: Theme.Color.appTextInverse)
                        .frame(width: 48, height: 48)
                        .background(RoundedRectangle(cornerRadius: Radii.md, style: .continuous).fill(Theme.Color.primarySolid))
                        .pointerLift(cornerRadius: Radii.md)
                }
                .buttonStyle(.plain)
                .disabled(!editor.canAdd)
                .opacity(editor.canAdd ? 1 : 0.5)
                .accessibilityLabel("Add to the list")
                .accessibilityIdentifier("planBringAdd")
            }
            Text("Tap a name to change it or add a short note, like \u{201C}Two, please\u{201D}.")
                .planFont(.small)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private var footer: some View {
        VStack(spacing: Spacing.s2) {
            Button {
                Task { if await editor.save() { onDone() } }
            } label: {
                PlanButtonLabel(title: "Done", kind: .primary, isLoading: editor.isSaving)
            }
            .planButton(.primary)
            .disabled(editor.isSaving)
            .accessibilityIdentifier("planBringDone")
            .padBottomActionWidth()
            Text("\(editor.items.count == 1 ? "1 thing" : "\(editor.items.count) things") · up to \(PlanBringEditor.maxItems)")
                .planFont(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
        .besideFold()
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, Spacing.s3)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .top) { Divider().overlay(Theme.Color.appBorder) }
    }
}

/// Tapping an item in one column: its fields in a sheet.
struct PlanBringItemEditor: View {
    @State var item: PlanBringEditor.Item
    let listed: PlanBringEditor.Item?
    /// Told all that is typed, so it goes on beside the list when the page gets wide enough.
    let onChange: (PlanBringEditor.Item) -> Void
    let onSave: () -> Void
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        // Scrolls, and opens full height at the largest text sizes, so the title and the switch's words fit.
        ScrollView {
            PlanBringItemFields(item: $item, listed: listed, onClose: { dismiss() }, onSave: {
                // The words in this sheet: the list, read again meanwhile, may have put its own in their place.
                onChange(item)
                onSave()
                dismiss()
            })
            .padding(Spacing.s4)
            .padding(.top, Spacing.s2)
        }
        .onChange(of: item) { _, item in onChange(item) }
        .keepsTypedWords(item != listed)
        .presentationDetentsFittingContentOnIPad(
            typeSize.isAccessibilitySize ? [.large] : [.medium, .large],
            dragIndicator: .visible
        )
        .presentationBackground(Theme.Color.appSurface)
    }
}

/// An item's name and a short note to change, and "I'm bringing this".
struct PlanBringItemFields: View {
    @Binding var item: PlanBringEditor.Item
    /// The thing as the list has it: while something else is typed here, Esc doesn't drop it.
    let listed: PlanBringEditor.Item?
    let onClose: () -> Void
    let onSave: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            HStack {
                Text("Change it")
                    .planFont(.h3)
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityAddTraits(.isHeader)
                Spacer()
                Button(action: onClose) {
                    Icon(.x, size: 16, color: Theme.Color.appText)
                        .frame(width: 36, height: 36)
                        .background(Circle().fill(Theme.Color.appSurfaceSunken))
                        .pointerLift(cornerRadius: Radii.pill)
                        .frame(width: 44, height: 44)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Close")
                .closesOnEscape(enabled: item == listed, perform: onClose)
            }
            PlanFormField(label: "Name") {
                PlanTextInput(
                    placeholder: "Rolls",
                    text: $item.label,
                    limit: PlanBringEditor.labelLimit,
                    identifier: "planBringItemName",
                    label: "Name"
                )
            }
            PlanFormField(label: "Note") {
                PlanTextInput(
                    placeholder: "Two, please",
                    text: $item.note,
                    limit: PlanBringEditor.noteLimit,
                    identifier: "planBringItemNote",
                    label: "Note"
                )
            }
            PlanSwitchRow(
                title: "I'm bringing this",
                subtitle: item.claimName.map { "\($0) is bringing it now" } ?? "Guests see it's taken",
                isOn: $item.mine
            )
            .accessibilityIdentifier("planBringItemMine")
            Button(action: onSave) {
                PlanButtonLabel(title: "Save", kind: .primary)
            }
            .planButton(.primary)
            .disabled(item.label.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            .accessibilityIdentifier("planBringItemSave")
            .sendsOnCommandReturn("Save", enabled: !item.label.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, perform: onSave)
        }
    }
}

/// The bring list of a posted plan (from its bring card): read fresh, saved on "Done".
struct PlanBringListRoute: View {
    let onClose: () -> Void
    @State private var editor: PlanBringEditor

    init(planId: String, onClose: @escaping () -> Void) {
        _editor = State(initialValue: PlanBringEditor(planId: planId))
        self.onClose = onClose
    }

    var body: some View {
        PlanBringListScreen(editor: editor, onDone: onClose, onBack: onClose)
            .tellsPlanPages(unsaved: editor.hasChanges)
            .task { await editor.reloadUnlessChanged() }
    }
}
