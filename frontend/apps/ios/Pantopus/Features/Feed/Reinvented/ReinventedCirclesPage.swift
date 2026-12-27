//
//  ReinventedCirclesPage.swift
//  Pantopus
//
//  "Your circles" in the reach dial's sheet. Where the sheet is wide enough for a list and what is open from it (an iPad's
//  page-wide card) the circle tapped, or a new one, opens beside the circles (`ListBesideDetail`), and its magazine still
//  opens over both. Everywhere else, the open Duo's narrower card included, a tap opens it over the list, as ever.
//

import SwiftUI

extension ReinventedCircleRoute {
    /// The circle it opens; nil for what isn't one circle.
    var circleId: String? {
        guard case let .circle(id) = self else { return nil }
        return id
    }
}

struct ReinventedCirclesPage: View {
    @Binding var path: [ReinventedCircleRoute]
    /// What is open beside the circles. Another row, New circle and Back ask before they throw away a half-made circle, a new
    /// name or the people picked in it.
    @State private var form = BesideForm<ReinventedCircleRoute>()
    @State private var width: CGFloat = 0
    @Environment(\.dynamicTypeSize) private var typeSize
    private let model = ReinventedCirclesModel.shared

    /// The circles and what is open from them fit beside each other, whether or not anything is open yet.
    private var fits: Bool {
        WideLayout.isBigScreen && !typeSize.isAccessibilitySize && width >= ListBesideDetailWidth.minimumScreenWidth
    }

    var body: some View {
        // Before the first circle there is nothing to open: the invites and "New circle" have the whole card. A tap on it
        // brings the two sides, where a half-made circle is asked about before it goes.
        ListBesideDetail(opened: $form.opened, hasRows: !model.circles.isEmpty, isNew: model.circles.isEmpty) { beside in
            ReinventedCirclesView(opened: beside ? form.item : nil) { route in
                if beside || fits { form.show(route) } else { path.append(route) }
            }
        } detail: { route in
            switch route {
            case .new:
                ReinventedNewCircleView { made in
                    // Another circle opened while this one was being made stays open; the new one is in the list.
                    guard form.item == .new else { return }
                    form.close()
                    form.show(.circle(made))
                }
            case let .circle(id):
                ReinventedCircleDetail(circleId: id, path: $path) { if form.item == .circle(id) { form.close() } }
            case .circles, .magazine:
                EmptyView()
            }
        } placeholder: {
            BesideListNote(
                icon: .users,
                line: "Pick a circle to see who's in it and read its magazine.",
                identifier: "reinventedCircles.besidePlaceholder"
            )
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .asksBeforeDiscarding($form) { if !path.isEmpty { path.removeLast() } }
        // Nor does a swipe down throw them away.
        .interactiveDismissDisabled(form.hasChanges)
        .navigationTitle("Your circles")
        .navigationBarTitleDisplayMode(.inline)
    }
}
