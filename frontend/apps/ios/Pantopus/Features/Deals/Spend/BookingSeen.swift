//
//  BookingSeen.swift
//  Pantopus
//
//  Tells the server once that the poster has had "I booked Alex for you" on their screen
//  (`docs/product/deal-agent/21-hiring-hold-contract.md`, section 7.3): from then on three days of silence can count as a yes and
//  charge their card. So it takes more than a page that was loaded: the title and the line whole in sight for one second, the app
//  in front and unlocked, and nothing over them.
//

import SwiftUI
import UIKit

extension EnvironmentValues {
    /// Where the bar that lies over the page's foot begins, in the window: what is under it isn't in sight.
    @Entry var pageBarTop: CGFloat = .infinity
}

struct SaysBookingSeen: ViewModifier {
    let gigId: String
    let isAsked: Bool
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.pageBarTop) private var barTop
    @Environment(RootTabModel.self) private var tabs: RootTabModel?
    @State private var isInSight = false
    @State private var isShown = false
    @State private var isSaid = false
    @State private var probe = CoverProbe()

    private var counts: Bool {
        // The side menu is a layer over the page, not a sheet that `CoverProbe` finds.
        guard tabs?.showsNavigationMenu != true else { return false }
        return isAsked && !isSaid && isInSight && isShown && scenePhase == .active && !AppLockManager.shared.isLocked
    }

    func body(content: Content) -> some View {
        content
            .background(CoverProbeView(probe: probe).accessibilityHidden(true))
            .onGeometryChange(for: Bool.self) { [barTop] proxy in
                guard var sight = proxy.bounds(of: .scrollView), proxy.size.height > 0 else { return false }
                sight.size.height = min(sight.height, barTop - proxy.frame(in: .global).minY - sight.minY)
                guard sight.height > 0 else { return false }
                let seen = sight.intersection(CGRect(origin: .zero, size: proxy.size)).height
                // At the largest text they can be taller than the page: then they fill it.
                return seen >= min(proxy.size.height, sight.height) - 1
            } action: { isInSight = $0 }
            .onAppear { isShown = true }
            .onDisappear { isShown = false }
            .task(id: counts) {
                // Something can lie over it without the page knowing: that is looked at for as long as it stands here.
                while counts, !Task.isCancelled {
                    if await staysUncovered() {
                        await say()
                        if isSaid { return }
                    }
                    try? await Task.sleep(for: .seconds(2))
                }
            }
    }

    /// Nothing over it for one whole second.
    private func staysUncovered() async -> Bool {
        for _ in 0..<5 {
            if probe.isCovered { return false }
            try? await Task.sleep(for: .milliseconds(200))
            if Task.isCancelled { return false }
        }
        return !probe.isCovered
    }

    private func say() async {
        isSaid = await (try? APIClient.shared.request(GigTaskStepsEndpoints.bookingSeen(gigId: gigId), as: EmptyResponse.self)) != nil
    }
}

/// Whether a sheet, a dialog or another page lies over the view this one is in.
@MainActor
private final class CoverProbe {
    weak var view: UIView?

    var isCovered: Bool {
        guard let view, let window = view.window, window.isKeyWindow || window.windowScene?.keyWindow == window else { return true }
        var own: [UIViewController] = []
        var next: UIResponder? = view
        while let responder = next {
            if let page = responder as? UIViewController { own.append(page) }
            next = responder.next
        }
        return own.contains { page in
            guard let over = page.presentedViewController, !over.isBeingDismissed else { return false }
            return !own.contains(over)
        }
    }
}

private struct CoverProbeView: UIViewRepresentable {
    let probe: CoverProbe

    func makeUIView(context _: Context) -> UIView {
        let view = UIView()
        view.isUserInteractionEnabled = false
        probe.view = view
        return view
    }

    func updateUIView(_ view: UIView, context _: Context) {
        probe.view = view
    }
}
