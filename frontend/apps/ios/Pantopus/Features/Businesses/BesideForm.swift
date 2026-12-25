//
//  BesideForm.swift
//  Pantopus
//
//  A form open beside its list on a big screen (a location, a catalog item).
//  In a sheet the form asks before its X or a swipe down throws away what was
//  typed (`FormShell`). Beside the list there are more ways out: another row,
//  the Add button, the list's own Back. They ask the same question.
//

import SwiftUI

/// What is open in the form beside a list, and where a tap was going while the form held changes that aren't saved.
struct BesideForm<Item: Hashable> {
    /// What the form shows; nil while nothing is open.
    private(set) var item: Item?
    /// The form holds changes that aren't saved (`hasUnsavedChanges(_:)` on it says so).
    fileprivate(set) var hasChanges = false
    fileprivate var asked: Way?

    fileprivate enum Way: Hashable {
        case show(Item?)
        case leave
    }

    /// For `ListBesideDetail(opened:)`.
    var opened: Item? {
        get { item }
        set { show(newValue) }
    }

    /// A row's tap or the Add button: opens it now, or first asks about the changes. Nil closes the form the same way.
    mutating func show(_ next: Item?) {
        guard next != item else { return }
        if hasChanges {
            asked = .show(next)
        } else {
            item = next
        }
    }

    /// For a Back the list draws itself: true to leave now, false while it asks about the changes first.
    mutating func canLeave() -> Bool {
        guard hasChanges else { return true }
        asked = .leave
        return false
    }

    /// The form is done (saved, removed, or closed with its own X, which asks by itself): nothing to ask.
    mutating func close() {
        item = nil
        hasChanges = false
        asked = nil
    }

    /// The changes go. True when the list itself was to be left.
    fileprivate mutating func discard() -> Bool {
        let way = asked
        asked = nil
        hasChanges = false
        if case let .show(next)? = way { item = next }
        return way == .leave
    }
}

private struct UnsavedChangesKey: PreferenceKey {
    static let defaultValue = false

    static func reduce(value: inout Bool, nextValue: () -> Bool) {
        value = value || nextValue()
    }
}

extension View {
    /// Tells the list this form is open beside whether it holds changes that aren't saved. Nothing listens elsewhere.
    func hasUnsavedChanges(_ hasChanges: Bool) -> some View {
        preference(key: UnsavedChangesKey.self, value: hasChanges)
    }

    /// Keeps `hasChanges` as the form in here says (`hasUnsavedChanges(_:)`), for a sheet whose own Done doesn't ask.
    func followsUnsavedChanges(_ hasChanges: Binding<Bool>) -> some View {
        onPreferenceChange(UnsavedChangesKey.self) { hasChanges.wrappedValue = $0 }
    }

    /// On the `ListBesideDetail` a form is open in: another row, the Add button and Back ask before they throw away what
    /// was typed in it. `leave` goes back from the list, for the navigation bar's Back; a list that draws its own asks
    /// `canLeave()`, and passes `replacesBack: false` when that Back is in the navigation bar. (The swipe from the left
    /// edge is already off then: `FormShell` keeps it so.)
    func asksBeforeDiscarding(
        _ form: Binding<BesideForm<some Hashable>>,
        replacesBack: Bool = true,
        leave: @escaping @MainActor () -> Void
    ) -> some View {
        modifier(AsksBeforeDiscarding(form: form, replacesBack: replacesBack, leave: leave))
    }

    /// On the `ListBesideDetail` of a shared list or search, whose open item is `open`: words typed in that item and not sent
    /// yet, like a question to who posted a task, are asked about before another row, "Back to the list", the list's own Back
    /// or a pick in the side menu throws them away. The item says that it holds some with `hasUnsavedChanges(_:)`. On an iPad
    /// or a Duo only: on other iPhones nothing opens beside a list. `leave` goes back from a list that draws its own Back,
    /// which asks `open.canLeave()` first; nil for one with the navigation bar's.
    ///
    /// In this file because the compiler makes each file its own helper for copying a `Binding<BesideForm<some Hashable>>`:
    /// another file, which can't see `Way`, made a different one under the same name, and every shared list crashed.
    func asksBeforeTypedWordsGo(
        from open: Binding<BesideForm<some Hashable>>,
        leave: (@MainActor () -> Void)? = nil
    ) -> some View {
        modifier(AsksBeforeTypedWordsGo(open: open, leave: leave))
    }
}

private struct AsksBeforeDiscarding<Item: Hashable>: ViewModifier {
    @Binding var form: BesideForm<Item>
    let replacesBack: Bool
    let leave: @MainActor () -> Void

    func body(content: Content) -> some View {
        guarded(content)
            .onPreferenceChange(UnsavedChangesKey.self) { form.hasChanges = $0 }
            // An alert keeps "Keep editing"; iOS 27 shows a confirmation dialog as a popover with only the destructive
            // choice.
            .alert("Discard changes?", isPresented: asks) {
                Button("Discard", role: .destructive) { if form.discard() { leave() } }
                Button("Keep editing", role: .cancel) { form.asked = nil }
            } message: {
                Text("You'll lose any unsaved edits.")
            }
    }

    /// The system's Back gives way to one that asks while there are changes. `replacesBack` never changes in a list.
    @ViewBuilder private func guarded(_ content: Content) -> some View {
        if replacesBack {
            content
                .navigationBarBackButtonHidden(form.hasChanges)
                .toolbar {
                    if form.hasChanges {
                        ToolbarItem(placement: .topBarLeading) {
                            Button { form.asked = .leave } label: {
                                Icon(.chevronLeft, size: 20, color: Theme.Color.appText)
                            }
                            .accessibilityLabel("Back")
                            .accessibilityIdentifier("besideForm.back")
                        }
                    }
                }
        } else {
            content
        }
    }

    private var asks: Binding<Bool> {
        Binding(get: { form.asked != nil }, set: { if !$0 { form.asked = nil } })
    }
}

private struct AsksBeforeTypedWordsGo<Item: Hashable>: ViewModifier {
    @Binding var open: BesideForm<Item>
    let leave: (@MainActor () -> Void)?
    @Environment(\.dismiss) private var dismiss

    func body(content: Content) -> some View {
        if WideLayout.mayBeBigScreen {
            content
                .asksBeforeDiscarding($open, replacesBack: leave == nil) {
                    if let leave { leave() } else { dismiss() }
                }
                .swipeBackDisabled(open.hasChanges)
        } else {
            content
        }
    }
}
