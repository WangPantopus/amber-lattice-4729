//
//  OpensPage.swift
//  Pantopus
//
//  A page over a screen, opened by a yes or no: in place of `navigationDestination(isPresented:)`. That one hands the
//  system the page itself to compare at every pass. Until the system has worked out how to compare it, on a background
//  thread the first time a page opens after a start, a page that holds a closure or a shared object counts as a new one
//  each time, and the app lays itself out again and again. On a busy or slow device it stood still for seconds
//  (2026-12-24, measured on iPhone and iPad). `navigationDestination(item:)` compares only the item.
//

import SwiftUI

extension View {
    /// Opens `page` over this screen while `isPresented` is true, and sets it back when the page goes.
    func opensPage(isPresented: Binding<Bool>, @ViewBuilder page: @escaping () -> some View) -> some View {
        modifier(OpensPage(isPresented: isPresented, page: page))
    }
}

private struct OpensPage<Page: View>: ViewModifier {
    @Binding var isPresented: Bool
    let page: () -> Page
    @State private var opened: OpenedPage?

    func body(content: Content) -> some View {
        content
            .navigationDestination(item: $opened) { _ in page() }
            .onChange(of: isPresented, initial: true) { _, shows in opened = shows ? OpenedPage() : nil }
            .onChange(of: opened) { _, page in if page == nil { isPresented = false } }
    }
}

/// The one page there is to open: always equal to itself.
private struct OpenedPage: Hashable {}
