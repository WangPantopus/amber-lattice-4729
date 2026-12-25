//
//  OneIdeaView.swift
//  Pantopus
//
//  The answer to one of the four choices (`docs/product/autopilot-v2/11-finding-things-contract.md`), on a page over
//  Today: one idea with where its facts come from, or, in the server's own words, why there is none. "Another idea" gives
//  the next; "Use another place" asks where, over the page. A place is in two columns where they fit: its map on the left,
//  the words and buttons on the right, nothing across the Duo's fold.
//

import MapKit
import SwiftUI

struct OneIdeaView: View {
    let model: OneIdeaModel
    /// The choice's own words, shown until the server says its heading.
    let title: String
    let onBack: () -> Void
    let onRun: (IdeaActionDTO) -> Void
    /// "Order something to pick up", where the server says a shop nearby could take an order now.
    var onOrder: (() -> Void)?

    var body: some View {
        VStack(spacing: Spacing.s0) {
            bar
            if let idea = model.idea, let point = idea.point {
                ScrollView {
                    bar.scrolling.wideColumnsMargins(Spacing.s4)
                    WideColumns {
                        if let age {
                            TodayAgeLine(words: age, isUpdating: false)
                                .placeColumn(.leading, order: 0)
                        }
                        IdeaMap(point: point, name: idea.title, isAlone: true)
                            .placeColumn(.leading, order: 1)
                        main
                            .placeColumn(.trailing, order: 2)
                    }
                    .wideColumnsMargins(Spacing.s4)
                    .padding(.bottom, Spacing.s10)
                }
                .wideColumnsScreen()
            } else {
                // Nothing for a second column: one, off the Duo's fold.
                ScrollView {
                    VStack(alignment: .leading, spacing: Spacing.s0) {
                        bar.scrolling
                        if let age { TodayAgeLine(words: age, isUpdating: false) }
                        main
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, Spacing.s4)
                    .padding(.bottom, Spacing.s10)
                }
                .readableColumnBesideFoldWhereAlone()
            }
        }
        .background(Theme.Color.appBg)
        .animation(.easeInOut(duration: 0.2), value: model.isSlow)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("oneIdea.screen")
    }

    private var bar: TakenCareTopBar {
        TakenCareTopBar(title: model.heading ?? title, subtitle: model.answer?.near?.label, onBack: onBack, titleScrolls: true)
    }

    /// Offline with an idea already there: how old it is.
    private var age: String? {
        guard model.idea != nil, !NetworkMonitor.shared.isOnline, let readAt = model.readAt else { return nil }
        return NeedsYouSentences.offline(from: readAt)
    }

    private var main: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            if let answer = model.answer {
                if let idea = answer.idea { card(idea) } else { other(answer) }
            } else if model.hasPassed {
                IdeaPassedCard(model: model, isEnabled: isOnline)
            } else if let trouble = model.trouble {
                IdeaMessageCard(message: IdeaSentences.words(for: trouble)) {
                    // Asked to wait: no button that would do nothing.
                    if trouble != .tooMany {
                        DecisionButton(act: Decision.Act(id: "again", title: IdeaSentences.tryAgain, style: .outlined)) { model.tryAgain() }
                    }
                }
            }
            orderInstead
            status
        }
    }

    /// One quiet line under the answer.
    @ViewBuilder private var orderInstead: some View {
        if let onOrder, let action = model.answer?.actions?.first(where: { $0.known == .orderInstead }) {
            DecisionButton(
                act: Decision.Act(id: action.kind, title: action.label, style: .quiet, icon: .shoppingBag, isEnabled: isOnline),
                action: onOrder
            )
        }
    }

    private var isOnline: Bool {
        NetworkMonitor.shared.isOnline
    }

    private func card(_ idea: IdeaDTO) -> some View {
        IdeaCard(idea: idea, onRun: onRun) {
            if model.canAskAnother {
                DecisionButton(act: Decision.Act(id: "another", title: IdeaSentences.another, style: .quiet, isEnabled: isOnline)) {
                    model.another()
                }
            }
            elsewhere
        }
    }

    /// "Use another place", once this answer used one.
    @ViewBuilder private var elsewhere: some View {
        if model.answer?.near != nil, model.want != .done {
            DecisionButton(act: Decision.Act(id: "place", title: IdeaSentences.anotherPlace, style: .quiet, isEnabled: isOnline)) {
                model.askWhere()
            }
        }
    }

    /// Every other state: the server's words and its buttons, and the nearest fit where there is one.
    @ViewBuilder
    private func other(_ answer: IdeaAnswerDTO) -> some View {
        IdeaMessageCard(message: answer.message ?? IdeaSentences.failed) {
            ForEach(IdeaActs.shown(answer.actions), id: \.self) { action in
                DecisionButton(act: IdeaActs.act(action)) { onRun(action) }
            }
            if answer.message == nil {
                DecisionButton(act: Decision.Act(id: "again", title: IdeaSentences.tryAgain, style: .outlined)) { model.tryAgain() }
            }
            elsewhere
        }
        if let nearest = answer.nearest { IdeaCard(idea: nearest, onRun: onRun) {} }
    }

    /// Under what shows: that it is looking, or that the last try for more got nowhere.
    @ViewBuilder private var status: some View {
        if model.isSlow, model.question == nil {
            IdeaLooking { model.stop() }
        } else if let trouble = model.trouble, model.answer != nil || model.hasPassed, model.question == nil {
            IdeaTroubleLine(trouble: trouble)
        }
    }
}

extension IdeaDTO {
    /// Where "Take me there" goes, for the small map; none for an idea without it.
    var point: CLLocationCoordinate2D? {
        guard let action = actions?.first(where: { $0.known == .directions }),
              let latitude = action.latitude, let longitude = action.longitude else { return nil }
        let point = CLLocationCoordinate2D(latitude: latitude, longitude: longitude)
        return CLLocationCoordinate2DIsValid(point) ? point : nil
    }
}

/// The server's buttons this build knows, drawn as the shared sheet draws its own.
@MainActor
enum IdeaActs {
    static func shown(_ actions: [IdeaActionDTO]?) -> [IdeaActionDTO] {
        (actions ?? []).filter { action in
            switch action.known {
            case nil: false
            case .directions: action.latitude != nil && action.longitude != nil
            case .open: action.link.map { DeepLinkRouter.shared.canResolve(path: $0) } ?? false
            case .web: action.url.flatMap(URL.init(string:))?.scheme == "https"
            case .checkout, .choose: action.link.map(StorefrontLink.isSuggestion) ?? false
            // A quiet line of its own, under the answer.
            case .orderInstead: false
            default: true
            }
        }
    }

    static func act(_ action: IdeaActionDTO, isBusy: Bool = false) -> Decision.Act {
        Decision.Act(
            id: action.kind,
            title: action.label,
            style: action.style == "filled" ? .filled : .outlined,
            icon: action.known == .useLocation ? .navigation : nil,
            isBusy: isBusy
        )
    }
}

/// The phone's own maps at the destination, and only that: where the person is never goes along.
enum IdeaDirections {
    @MainActor
    static func open(_ action: IdeaActionDTO) {
        guard let latitude = action.latitude, let longitude = action.longitude else { return }
        let item = MKMapItem(placemark: MKPlacemark(coordinate: CLLocationCoordinate2D(latitude: latitude, longitude: longitude)))
        item.name = action.name
        item.openInMaps()
    }
}
