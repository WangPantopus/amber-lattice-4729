//
//  CafeTablesView.swift
//  Pantopus
//
//  "Table requests" in Business Mode, for whoever may answer them (contract 15, section 6.4): what waits for the café first,
//  then what has nothing to answer. A request opens beside the list where both fit. `pantopus://business/:id/tables`.
//

import SwiftUI

struct CafeTablesView: View {
    @State private var model: CafeTablesModel
    @State private var opened: String?
    private let onBack: () -> Void
    @Environment(\.scenePhase) private var scenePhase

    init(businessId: String, onBack: @escaping () -> Void) {
        _model = State(initialValue: CafeTablesModel(businessId: businessId))
        self.onBack = onBack
    }

    var body: some View {
        ListBesideDetail(
            opened: $opened,
            hasRows: !(model.requests ?? []).isEmpty,
            isNew: model.requests == nil,
            onItemChanged: { Task { await model.load() } },
            list: { isBeside in
                VStack(spacing: Spacing.s0) {
                    TakenCareTopBar(title: "Table requests", onBack: onBack)
                    ScrollView {
                        content(isBeside: isBeside)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.horizontal, Spacing.s4)
                            .padding(.bottom, Spacing.s10)
                    }
                    .refreshable { await model.load() }
                }
            },
            detail: { id in CafeTablePage(model: model, id: id) { opened = nil } },
            placeholder: { Color.clear }
        )
        .background(Theme.Color.appBg)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .task { await model.follow() }
        .refreshesOnStoreChange { await model.load() }
        .onChange(of: scenePhase) { _, phase in if phase == .active { Task { await model.load() } } }
        .toolbar(.hidden, for: .navigationBar)
        .accessibilityIdentifier("cafeTables.screen")
    }

    @ViewBuilder
    private func content(isBeside: Bool) -> some View {
        if let requests = model.requests {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                if requests.isEmpty {
                    Text("Nobody has asked for a table right now.")
                        .scaledFont(16)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .padding(.top, Spacing.s2)
                        .accessibilityIdentifier("cafeTables.empty")
                }
                section("Waiting for you", requests.filter(\.isAsked), isBeside: isBeside)
                section("Nothing to answer", requests.filter { !$0.isAsked }, isBeside: isBeside)
            }
        } else {
            CafeTablesUnread(model: model)
        }
    }

    @ViewBuilder
    private func section(_ title: String, _ rows: [CafeTableDTO], isBeside: Bool) -> some View {
        if !rows.isEmpty {
            VStack(alignment: .leading, spacing: Spacing.s0) {
                TakenCareHeading(title: title)
                PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                    ForEach(Array(rows.enumerated()), id: \.element.id) { index, row in
                        if index > 0 { TakenCareDivider() }
                        TakenCareRow(
                            look: .cafeTable,
                            title: row.title,
                            line: [row.line, row.isAsked ? row.answerLine ?? row.from : row.note ?? row.from].joined(separator: "\n"),
                            isOpen: isBeside && opened == row.id,
                            identifier: "cafeTables.row.\(row.state)"
                        ) { opened = row.id }
                    }
                }
            }
        }
    }
}

/// One request, opened by its own link.
struct CafeTableScreen: View {
    @State private var model: CafeTablesModel
    private let id: String
    private let onBack: () -> Void
    @Environment(\.scenePhase) private var scenePhase

    init(businessId: String, id: String, onBack: @escaping () -> Void) {
        _model = State(initialValue: CafeTablesModel(businessId: businessId))
        self.id = id
        self.onBack = onBack
    }

    var body: some View {
        CafeTablePage(model: model, id: id, onBack: onBack)
            .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
            .task { await model.follow() }
            .refreshesOnStoreChange { await model.load() }
            .onChange(of: scenePhase) { _, phase in if phase == .active { Task { await model.load() } } }
            .toolbar(.hidden, for: .navigationBar)
    }
}

/// Not read: loading, not allowed, or it couldn't be.
struct CafeTablesUnread: View {
    let model: CafeTablesModel

    var body: some View {
        if model.isClosed {
            Text("Your role can\u{2019}t open table requests. Ask the business owner for access.")
                .scaledFont(16)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.top, Spacing.s2)
                .accessibilityIdentifier("cafeTables.closed")
        } else if model.couldNotRead {
            IdeaMessageCard(message: .init(
                title: "Couldn\u{2019}t load table requests",
                line: "It may be your connection, or it may be us.",
                note: nil
            )) {
                DecisionButton(act: Decision.Act(id: "again", title: "Try again", style: .outlined)) { Task { await model.load() } }
            }
        } else {
            Shimmer(height: 180, cornerRadius: Radii.xl)
                .accessibilityLabel("Loading table requests")
        }
    }
}

extension NeedsYouLook {
    @MainActor static var cafeTable: NeedsYouLook {
        NeedsYouLook(.store, Theme.Color.business, Theme.Color.businessBg)
    }
}
