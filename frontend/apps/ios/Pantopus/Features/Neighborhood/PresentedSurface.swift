//
//  PresentedSurface.swift
//  Pantopus
//
//  Tasks and the Marketplace (launch cuts #4/#3) have no tab of their own: a
//  link or a row opens them over the tab the person is in. On phones and the
//  closed Duo they come as a sheet, as before. An iPad and the open Duo give
//  them the whole window, so a task's page has room for its panel and the
//  lists for their columns; a sheet there is about 578 pt wide on any iPad.
//
//  Which of the two is decided as it opens and kept until it closes: folding
//  the Duo with a task open changes the room it has, never the task.
//

import SwiftUI

/// The surface up over a tab, and how it was opened.
struct PresentedSurface: Identifiable, Equatable {
    let surface: NeighborhoodDoorStore.Surface
    /// It has the whole window; a sheet otherwise.
    let fillsWindow: Bool

    var id: String {
        surface.id
    }

    /// `open`: what is up now, when this one takes its place ("Find similar" on a listing opened in Tasks): it comes the
    /// same way, since a sheet and a cover can't change places in one step.
    @MainActor
    init(_ surface: NeighborhoodDoorStore.Surface, replacing open: PresentedSurface?) {
        self.surface = surface
        fillsWindow = open?.fillsWindow ?? WideLayout.isBigScreen
    }
}

extension View {
    /// Presents Tasks or the Marketplace over this screen while `presented` says so. The presenter closes it when another
    /// tab is selected under it, so what a link opened there shows.
    func presentsSurface(_ presented: Binding<PresentedSurface?>) -> some View {
        modifier(SurfacePresentation(presented: presented))
    }
}

private struct SurfacePresentation: ViewModifier {
    @Binding var presented: PresentedSurface?

    func body(content: Content) -> some View {
        content
            .sheet(item: item(fillingWindow: false), content: root)
            .fullScreenCover(item: item(fillingWindow: true), content: root)
    }

    private func item(fillingWindow: Bool) -> Binding<PresentedSurface?> {
        Binding(
            get: { presented?.fillsWindow == fillingWindow ? presented : nil },
            // The one that isn't up has nothing to close.
            set: { if $0 == nil, presented?.fillsWindow == fillingWindow { presented = nil } }
        )
    }

    /// The launch-cut surfaces' own tab roots: each brings its own NavigationStack and consumes its own links.
    private func root(_ item: PresentedSurface) -> some View {
        Group {
            switch item.surface {
            case .tasks:
                TasksTabRoot { presented = nil }
            case .marketplace:
                MarketplaceTabRoot { presented = nil }
            case .pulse:
                EmptyView()
            }
        }
        // Not in the column of the screen under it, nor beside a list there.
        .sheetLeavesScreenColumn()
        .environment(\.openBeside, nil)
    }
}
