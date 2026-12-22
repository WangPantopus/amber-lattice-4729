//
//  HomeSheet.swift
//  Pantopus
//
//  A long page in two parts that opens over a Home screen: a task's or a claim's files beside the open one, a report beside
//  what was read in it, the residency requests beside the one being decided, a form beside what it makes. Phones have it in
//  a sheet, an iPad in Apple's page-sized one. On the open Duo a sheet is about 651 pt wide, too narrow for the two parts,
//  so the page has the whole window there, as the Home calendar's own pages do.
//
//  Which of the two is decided as the page opens and kept until it closes: folding the Duo changes the room it has, never
//  the page, so what is open or typed in it stays.
//

import SwiftUI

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
                opened = id.map { Opened(id: $0, fillsWindow: Self.fillsWindowNow) }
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
        return Self.fillsWindowNow
    }

    /// The open Duo. An iPad's page sheet has room for the two parts.
    private static var fillsWindowNow: Bool {
        WideLayout.isBigScreen && !WideLayout.isPad
    }
}
