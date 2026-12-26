//
//  OpensInsights.swift
//  Pantopus
//
//  How a page of insights opens from a screen: on the tab's own stack, as every other page of the tab.
//
//  Not with `navigationDestination(item:)` where a tab has a stack to put it on. Each time the stack puts its pages in
//  place again, the page that asked is drawn again and asks again, and the stack puts its pages in place once more: opened
//  soon after the app started, that went on for ten seconds or without an end, and the app stood still (2026-12-26).
//

import SwiftUI

/// Which page: the path the server knows it by ("post/<id>", "money?period=month").
public struct InsightsPath: Identifiable, Hashable {
    let path: String
    /// What the screen it was opened from does itself with its buttons. Not part of which page it is.
    var own: InsightDoers = [:]

    public var id: String {
        path
    }

    public static func == (one: InsightsPath, two: InsightsPath) -> Bool {
        one.path == two.path
    }

    public func hash(into hasher: inout Hasher) {
        hasher.combine(path)
    }
}

/// Puts a page of insights on a tab's stack.
struct InsightsStack: Equatable {
    let push: @MainActor (InsightsPath) -> Void

    /// Always the same tab for the screens in it, so its own redraws don't draw them again.
    nonisolated static func == (_: InsightsStack, _: InsightsStack) -> Bool {
        true
    }
}

extension EnvironmentValues {
    /// Set by a tab on each of its pages. Nil in a sheet with a stack of its own, where the page opens over the screen that
    /// asks: put `.environment(\.insightsStack, nil)` on that stack, or the page lands under the sheet.
    @Entry var insightsStack: InsightsStack?
}

/// The page on a stack. The screen's own buttons close it first, so Back from there is that screen.
struct InsightsPage: View {
    let asked: InsightsPath
    let onBack: @MainActor () -> Void

    var body: some View {
        InsightsView(
            path: asked.path,
            onBack: onBack,
            own: asked.own.mapValues { act in
                { action in
                    onBack()
                    act(action)
                }
            }
        )
    }
}

extension View {
    /// "View insights" and its like: the page over this screen, in the same tab. `own`: what this screen does with a button
    /// itself.
    @MainActor
    func opensInsights(_ path: Binding<InsightsPath?>, own: InsightDoers = [:]) -> some View {
        modifier(OpensInsights(path: path, own: own))
    }

    /// A listing's, for its seller: the page's buttons open its form and its offers, as the listing's own screen does.
    @MainActor
    func opensListingInsights(
        _ path: Binding<InsightsPath?>,
        of listing: @escaping @MainActor () -> ListingDTO?,
        onEdit: (@MainActor (ListingDTO) -> Void)?,
        onOffers: (@MainActor (ListingDTO) -> Void)?
    ) -> some View {
        var own: InsightDoers = [:]
        if let onEdit { own["edit_listing"] = { _ in if let listing = listing() { onEdit(listing) } } }
        if let onOffers { own["see_offers"] = { _ in if let listing = listing() { onOffers(listing) } } }
        return opensInsights(path, own: own)
    }

    /// The page in a sheet of its own, over a Moment playing or kept, which has no stack.
    @MainActor
    func insightsSheet(_ path: Binding<InsightsPath?>) -> some View {
        sheet(item: path) { asked in
            NavigationStack {
                InsightsView(path: asked.path) { path.wrappedValue = nil }.readableColumn()
            }
            .environment(\.insightsStack, nil)
            .sheetLeavesScreenColumn()
            .presentationSizingPageOnIPad()
        }
    }
}

private struct OpensInsights: ViewModifier {
    @Binding var path: InsightsPath?
    let own: InsightDoers
    @Environment(\.insightsStack) private var stack

    func body(content: Content) -> some View {
        content
            .onChange(of: path) { _, asked in
                guard let stack, let asked else { return }
                path = nil
                stack.push(InsightsPath(path: asked.path, own: own))
            }
            .background {
                if stack == nil {
                    Color.clear
                        .navigationDestination(item: $path) { asked in
                            InsightsPage(asked: InsightsPath(path: asked.path, own: own)) { path = nil }
                                .readableColumn()
                        }
                        .accessibilityHidden(true)
                }
            }
    }
}
