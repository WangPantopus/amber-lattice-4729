//
//  ContentDetailWide.swift
//  Pantopus
//
//  A detail page on a big screen (the big screens build, 2026-12-20): the
//  widths of its header panel beside the body (`ContentDetailShell.headerBeside()`),
//  what the page's parts are told there, and its bottom button kept to a
//  button's width and off the half-folded iPhone Duo's fold.
//

import SwiftUI

/// The widths of a detail page's panel beside its body.
enum ContentDetailBeside {
    /// The narrowest page that holds the panel beside a body a phone wide: the width that holds two columns anywhere.
    @MainActor static var minimumWidth: CGFloat {
        WideLayout.minimumScreenWidth
    }

    /// The body's widest beside the panel: Apple's reading width, centred in the rest of a wide window.
    static let bodyReadingWidth: CGFloat = 672

    /// The panel: a phone's width, up to the Duo's fold where it runs down the page and leaves the body room.
    static func panel(in width: CGFloat, hinge: PlaceHinge?) -> CGFloat {
        if let hinge, hinge.minX >= 320, width - hinge.maxX >= 360 {
            return hinge.minX
        }
        return width >= 1100 ? 400 : 360
    }

    /// The room between a panel that ends at the Duo's fold and the body: the fold itself; none elsewhere.
    static func foldGap(in width: CGFloat, hinge: PlaceHinge?) -> CGFloat {
        guard let hinge, panel(in: width, hinge: hinge) == hinge.minX else { return 0 }
        return hinge.maxX - hinge.minX
    }
}

/// A detail page's bottom button: a bar (one that takes the width offered) is no wider than 560 pt on a big screen and
/// keeps to one side of the half-folded Duo's fold; a round button keeps its own size, in its corner. On phones a
/// bar keeps the whole width, as before.
struct ContentDetailCTADock<Content: View>: View {
    @ViewBuilder let content: () -> Content
    @State private var fold: CGRect?

    var body: some View {
        ContentDetailCTADockLayout(capsBar: WideLayout.isBigScreen, fold: fold) { content() }
            .readsActiveFold($fold)
    }
}

private struct ContentDetailCTADockLayout: Layout {
    let capsBar: Bool
    let fold: CGRect?

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache _: inout ()) -> CGSize {
        guard let content = subviews.first else { return .zero }
        let natural = content.sizeThatFits(proposal)
        guard let width = proposal.width, isBar(natural, in: width) else { return natural }
        let area = barArea(in: CGRect(x: 0, y: 0, width: width, height: natural.height))
        return CGSize(width: width, height: content.sizeThatFits(ProposedViewSize(width: area.width, height: proposal.height)).height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache _: inout ()) {
        guard let content = subviews.first else { return }
        let natural = content.sizeThatFits(proposal)
        guard isBar(natural, in: bounds.width) else {
            content.place(at: CGPoint(x: bounds.maxX, y: bounds.midY), anchor: .trailing, proposal: proposal)
            return
        }
        let area = barArea(in: bounds)
        content.place(
            at: CGPoint(x: area.midX, y: bounds.midY),
            anchor: .center,
            proposal: ProposedViewSize(width: area.width, height: bounds.height)
        )
    }

    /// A bar takes the whole width it is offered.
    private func isBar(_ natural: CGSize, in width: CGFloat) -> Bool {
        natural.width >= width - 0.5
    }

    /// Where a bar goes: the larger side of a fold down through it, else the width, capped on a big screen.
    private func barArea(in bounds: CGRect) -> CGRect {
        var area = bounds
        if let fold {
            let crease = fold.offsetBy(dx: bounds.minX, dy: bounds.minY)
            if crease.height > crease.width, crease.minX > bounds.minX, crease.maxX < bounds.maxX {
                let leading = CGRect(x: bounds.minX, y: bounds.minY, width: crease.minX - bounds.minX, height: bounds.height)
                let trailing = CGRect(x: crease.maxX, y: bounds.minY, width: bounds.maxX - crease.maxX, height: bounds.height)
                area = leading.width >= trailing.width ? leading : trailing
            }
        }
        if capsBar, area.width > 560 {
            area = area.insetBy(dx: (area.width - 560) / 2, dy: 0)
        }
        return area
    }
}

public extension EnvironmentValues {
    /// The detail page's header is in the side panel beside its body (`ContentDetailShell.headerBeside()` on a big
    /// screen wide enough): a page can move parts between its header and body by it (keep each part's view in one
    /// slot, shown in one place or the other, so a turn keeps what is typed).
    @Entry var contentDetailIsBeside = false
}
