//
//  HomeSheet.swift
//  Pantopus
//
//  A long page in two parts that opens over a Home screen: a task's or a claim's files beside the open one, a report beside
//  what was read in it, the residency requests beside the one being decided, a form beside what it makes. Phones have it in
//  a sheet, an iPad in Apple's page-sized one. On the open Duo a sheet is about 651 pt wide, too narrow for the two parts,
//  so the page has the whole window there: files and requests cover it, as the Home calendar's own pages do, and a form
//  is a page of the stack, as a task's form is.
//
//  Which of the two is decided as the page opens and kept until it closes: folding the Duo changes the room it has, never
//  the page, so what is open or typed in it stays.
//

import SwiftUI

@MainActor
enum HomeSheetWay {
    /// A page that opens now has the whole window: on the open Duo. An iPad's page sheet has room for the two parts. Read it
    /// once, as the page opens, and keep it: a fold must not move an open page.
    static var fillsWindow: Bool {
        WideLayout.isBigScreen && !WideLayout.isPad
    }
}

extension View {
    /// Shows `page` over this screen while there is an item, as `.sheet(item:)` does. The page has its own way to close
    /// (nothing swipes it away once it fills the window) and `readableColumn()` on its first screen, inside its
    /// NavigationStack where it brings one.
    func homeSheet<Item: Identifiable>(
        item: Binding<Item?>,
        onDismiss: (() -> Void)? = nil,
        @ViewBuilder page: @escaping (Item) -> some View
    ) -> some View {
        modifier(HomeSheet(item: item, onDismiss: onDismiss, page: page))
    }

    /// The same for a page that opens without an item.
    func homeSheet(
        isPresented: Binding<Bool>,
        onDismiss: (() -> Void)? = nil,
        @ViewBuilder page: @escaping () -> some View
    ) -> some View {
        let item = Binding<OnlyPage?>(
            get: { isPresented.wrappedValue ? OnlyPage() : nil },
            set: { if $0 == nil { isPresented.wrappedValue = false } }
        )
        return homeSheet(item: item, onDismiss: onDismiss) { _ in page() }
    }

    /// A form as a page of this screen's stack, for the open Duo (`HomeSheetWay.fillsWindow`), beside the sheet the same
    /// screen has for phones and iPads: the one that opens it sets either's state. The form draws its own bar and closes
    /// itself.
    func homeFormPage<Item: Identifiable & Sendable>(
        item: Binding<Item?>,
        @ViewBuilder form: @escaping (Item) -> some View
    ) -> some View {
        navigationDestination(item: item.asFormPage) { page in
            form(page.item).homeFormPageLook().pushedPage(page)
        }
    }

    private func homeFormPageLook() -> some View {
        readableColumn()
            .toolbar(.hidden, for: .navigationBar)
    }
}

/// The item of a form that is about its screen's own Home and nothing else. Pages open by an item: one that opens by a
/// flag can hang a busy device for seconds.
struct HomeFormOpening: Identifiable {
    let id = UUID()
}

private extension Optional where Wrapped: Identifiable {
    var asFormPage: FormPage<Wrapped>? {
        get { map { FormPage(item: $0) } }
        set { if newValue == nil { self = nil } }
    }
}

/// What a form's page is for: one page as long as it is about the same item.
private struct FormPage<Item: Identifiable>: Hashable {
    let item: Item

    static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.item.id == rhs.item.id
    }

    func hash(into hasher: inout Hasher) {
        hasher.combine(item.id)
    }
}

private struct OnlyPage: Identifiable {
    let id = "page"
}

private struct HomeSheet<Item: Identifiable, Page: View>: ViewModifier {
    @Binding var item: Item?
    let onDismiss: (() -> Void)?
    let page: (Item) -> Page
    /// How the page that is open came, for as long as it is.
    @State private var opened: Opened?

    private struct Opened {
        let id: Item.ID
        let fillsWindow: Bool
    }

    func body(content: Content) -> some View {
        content
            .sheet(item: shown(fillingWindow: false), onDismiss: onDismiss) { item in
                // Apple's page-sized sheet on an iPad, so more of the page shows; phones as before.
                page(item).presentationSizingPageOnIPad()
            }
            .fullScreenCover(item: shown(fillingWindow: true), onDismiss: onDismiss) { item in
                page(item).sheetLeavesScreenColumn()
            }
            .onChange(of: item?.id, initial: true) { _, id in
                opened = id.map { Opened(id: $0, fillsWindow: HomeSheetWay.fillsWindow) }
            }
    }

    private func shown(fillingWindow: Bool) -> Binding<Item?> {
        Binding(
            get: { fillsWindow == fillingWindow ? item : nil },
            // The one that isn't up has nothing to close.
            set: { if $0 == nil, fillsWindow == fillingWindow { item = nil } }
        )
    }

    private var fillsWindow: Bool {
        if let opened, opened.id == item?.id { return opened.fillsWindow }
        return HomeSheetWay.fillsWindow
    }
}
