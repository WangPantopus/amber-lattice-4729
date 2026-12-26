//
//  HomeSearchPage.swift
//  Pantopus
//
//  A search of the home, for somebody who joined it (`docs/product/deal-agent/14-private-and-home-screens.html`, 49 to 51): whose it is,
//  what is looked for, and what was found with each thing's own asking price. Whatever ends it reads the same, and nothing of what was
//  loaded stays. On a big screen what fits stands beside what is looked for.
//

import Observation
import SwiftUI

@Observable
@MainActor
final class HomeSearchModel {
    enum Stage: Equatable {
        case reading, ready, unread(String), gone
    }

    let id: String
    private(set) var stage = Stage.reading
    private(set) var search: HomeSearch?
    private(set) var isLeaving = false
    var asking: AITakenCareRowDTO.Control?
    var toast: ToastMessage?
    @ObservationIgnored private let api: APIClient
    @ObservationIgnored private var number = 0

    init(id: String, api: APIClient = .shared) {
        self.id = id
        self.api = api
    }

    func read() async {
        number += 1
        let read = number
        do {
            let fresh: HomeSearch = try await api.request(DealEndpoints.homeSearch(id: id))
            guard read == number else { return }
            (search, stage) = (fresh, .ready)
        } catch APIError.notFound {
            guard read == number else { return }
            // Not theirs to see any more: what was loaded goes with it.
            (search, stage) = (nil, .gone)
        } catch {
            guard read == number, !Task.isCancelled else { return }
            if search == nil { stage = .unread(DealWords.reading(error)) }
        }
    }

    func follow() async {
        await read()
        while !Task.isCancelled, stage != .gone {
            try? await Task.sleep(for: .seconds(60))
            guard !Task.isCancelled else { return }
            await read()
        }
    }

    var leave: AITakenCareRowDTO.Control? {
        search?.controls.first { $0.known == .homeLeave }
    }

    /// True once it is off their page.
    func leaveNow() async -> Bool {
        guard !isLeaving else { return false }
        isLeaving = true
        defer { isLeaving = false }
        do {
            try await api.request(DealEndpoints.leaveHomeSearch(id: id))
            return true
        } catch APIError.notFound {
            return true
        } catch {
            toast = ToastMessage(text: DealWords.words(for: error), kind: .error)
            return false
        }
    }
}

struct HomeSearchPage: View {
    @State private var model: HomeSearchModel
    @State private var place: ItemPlace?
    private let onBack: @MainActor () -> Void
    /// Left, or changed: the list beside it reads again.
    private let onChanged: @MainActor () -> Void
    @Environment(\.isOpenedBesideList) private var isBeside
    @Environment(\.scenePhase) private var scenePhase

    init(id: String, onBack: @escaping @MainActor () -> Void, onChanged: @escaping @MainActor () -> Void = {}) {
        _model = State(initialValue: HomeSearchModel(id: id))
        self.onBack = onBack
        self.onChanged = onChanged
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            if !isBeside { DealTopBar(title: model.search?.title ?? "A search of your home", onBack: onBack) }
            ScrollView {
                content
                    .wideColumnsMargins()
                    .padding(.top, isBeside ? Spacing.s5 : Spacing.s1)
                    .padding(.bottom, Spacing.s8)
            }
            .refreshable { await model.read() }
            .overlay(alignment: .bottom) { toast }
        }
        .background(Theme.Color.appBg)
        .wideColumnsScreen()
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .task { await model.follow() }
        .onChange(of: scenePhase) { _, phase in if phase == .active { Task { await model.read() } } }
        .alert(
            model.asking?.confirm?.title ?? "",
            isPresented: Binding(get: { model.asking != nil }, set: { if !$0 { model.asking = nil } }),
            presenting: model.asking
        ) { control in
            Button(control.confirm?.yes ?? control.label, role: .destructive) { leave() }
            Button(control.confirm?.no ?? "Not now", role: .cancel) {}
        } message: { control in
            if let body = control.confirm?.body, !body.isEmpty { Text(body) }
        }
        .navigationDestination(item: $place) { place in
            ItemPlaceView(place: place) { self.place = nil }
                .readableColumn()
                .toolbar(.hidden, for: .navigationBar)
                .pushedPage(place)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("homeSearch")
    }

    @ViewBuilder private var content: some View {
        switch model.stage {
        case .reading:
            DealSkeleton(rows: 4)
        case let .unread(words):
            DealUnread(words: words) { await model.read() }
                .padding(.top, Spacing.s16)
        case .gone:
            EmptyState(icon: .home, headline: DealWords.gone, subcopy: "")
                .padding(.top, Spacing.s16)
                .frame(maxWidth: .infinity)
                .accessibilityIdentifier("homeSearch.gone")
        case .ready:
            if let search = model.search {
                WideColumns {
                    found(search).placeColumn(.leading, order: 0)
                    wanted(search).placeColumn(.trailing, order: 1)
                }
            }
        }
    }

    private func found(_ search: HomeSearch) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            VStack(alignment: .leading, spacing: Spacing.s1) {
                if let status = search.statusLine {
                    DealOverline(text: status, isHeader: false).accessibilityIdentifier("homeSearch.status")
                }
                if isBeside { DealHeading(text: search.title) }
                if let line = search.line {
                    Text(line)
                        .scaledFont(search.reserved == true ? 19 : 16, weight: search.reserved == true ? .bold : .regular)
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .accessibilityIdentifier("homeSearch.line")
                }
            }
            if let shared = search.sharedLine { DealCard(title: shared, line: search.note, tone: .info, identifier: "homeSearch.whose") }
            if !search.found.isEmpty {
                DealOverline(text: "What fits")
                ForEach(search.found) { one in
                    VStack(alignment: .leading, spacing: Spacing.s1) {
                        PrivateLabel(words: one.audienceLine)
                        DealCard(
                            title: one.title,
                            line: [one.priceLine, one.condition].compactMap(\.self).joined(separator: " \u{00B7} ").dotsStay,
                            opens: true,
                            identifier: "homeSearch.found"
                        ) { place = one.ref.isPrivate ? .privately(one.ref.id) : .listing(one.ref.id) }
                    }
                }
            }
        }
        .padding(.bottom, Spacing.s3)
    }

    private func wanted(_ search: HomeSearch) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if !search.lookingFor.isEmpty {
                DealOverline(text: "What is looked for")
                DealRowGroup(rows: search.lookingFor, identifier: "homeSearch.lookingFor")
            }
            if let control = model.leave {
                DealQuietButton(act: DealAct(
                    title: control.label,
                    isEnabled: NetworkMonitor.shared.isOnline,
                    isBusy: model.isLeaving,
                    isDestructive: control.style == "destructive",
                    identifier: "homeSearch.leave"
                ) { if control.confirm == nil { leave() } else { model.asking = control } })
            }
        }
    }

    private func leave() {
        Task {
            guard await model.leaveNow() else { return }
            onChanged()
            onBack()
        }
    }

    @ViewBuilder private var toast: some View {
        if let message = model.toast {
            ToastView(message: message)
                .padding(.bottom, Spacing.s3)
                .transition(.move(edge: .bottom).combined(with: .opacity))
                .dismissToast(after: message) { model.toast = nil }
                .accessibilityIdentifier("homeSearch.toast")
        }
    }
}
