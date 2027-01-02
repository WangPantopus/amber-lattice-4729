//
//  ResourceRefusal.swift
//  Pantopus
//
//  Why a change to a business's rooms, or to what a service needs, was refused:
//  the server's sentence, and the visits in its way to open. They open in the
//  sheet's own stack, so Back finds the change as it was.
//

import SwiftUI

struct ResourceRefusal: Equatable {
    let message: String
    var visits: [VisitInTheWayDTO] = []

    /// The visits a refusal named, if it named any.
    static func visits(in error: any Error) -> [VisitInTheWayDTO] {
        struct Body: Decodable { let visits: [VisitInTheWayDTO]? }
        guard let raw = MoneyErrorBody.rawBody(of: error) else { return [] }
        return (try? JSONDecoder().decode(Body.self, from: Data(raw.utf8)))?.visits ?? []
    }
}

extension ResourceRefusal {
    /// From a route under `/api/scheduling`, whose sentence is its `message`.
    init(_ error: any Error) {
        message = if case .notFound? = error as? APIError {
            "That isn't on your list any more."
        } else {
            SchedulingErrorWords.message(for: error)
        }
        visits = Self.visits(in: error)
    }
}

/// The button that saves, always in reach, with why it was refused just above it.
struct RefusableSendBar: View {
    let title: String
    let refusal: ResourceRefusal?
    let isSending: Bool
    let isEnabled: Bool
    let identifier: String
    let onVisit: @MainActor (String) -> Void
    let action: () async -> Void

    private var named: ResourceRefusal? {
        refusal.flatMap { $0.visits.isEmpty ? nil : $0 }
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            if let named {
                note(named)
            }
            QuoteSendBar(
                title: title,
                error: named == nil ? refusal?.message : nil,
                isSending: isSending,
                isEnabled: isEnabled,
                identifier: identifier,
                action: action
            )
        }
        .onChange(of: named) { _, named in
            if let named { AccessibilityNotification.Announcement(named.message).post() }
        }
    }

    private func note(_ refusal: ResourceRefusal) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            Text(refusal.message)
                .scaledFont(13, weight: .semibold)
                .foregroundStyle(Theme.Color.error)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("\(identifier).error")
            // As tall as its visits, up to a few lines; more of them scroll.
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s0) {
                    ForEach(refusal.visits) { visit in
                        Button { onVisit(visit.id) } label: {
                            Text(visit.words)
                                .scaledFont(14, weight: .semibold)
                                .foregroundStyle(Theme.Color.primaryInk)
                                .multilineTextAlignment(.leading)
                                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                                .contentShape(Rectangle())
                                .pointerRowHover(outset: Spacing.s2)
                        }
                        .buttonStyle(.plain)
                        .accessibilityHint("Opens the booking")
                        .accessibilityIdentifier("\(identifier).visit.\(visit.id)")
                    }
                }
            }
            .frame(maxHeight: 160)
            .fixedSize(horizontal: false, vertical: true)
        }
        .padBottomActionWidth()
        .padding(.horizontal, Spacing.s4)
        .padding(.top, Spacing.s3)
        .background(Theme.Color.appSurface)
    }
}

/// A sheet's own stack: a booking, a service or the list opened from the sheet goes over it, and Back finds it as it was.
struct BusinessSheetStack<Content: View>: View {
    @Binding var path: [SchedulingRoute]
    let businessId: String
    /// What was opened may have changed what the sheet shows.
    let onReturn: @MainActor () async -> Void
    @ViewBuilder let content: () -> Content

    var body: some View {
        NavigationStack(path: $path) {
            content()
                .navigationDestination(for: SchedulingRoute.self) { route in
                    SchedulingRouter.destination(for: route, owner: .business(id: businessId)) { path.append($0) }
                        .readableColumn()
                        .pushedPage(route)
                }
        }
        // The sheet may be over a page that is open beside a list; what it opens isn't.
        .notBesideList()
        .onChange(of: path.isEmpty) { _, isBack in
            if isBack { Task { await onReturn() } }
        }
    }
}
