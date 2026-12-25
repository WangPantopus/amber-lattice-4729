//
//  MailboxSearchView.swift
//  Pantopus
//
//  P4.2 — Mailbox Search surface. Hosts the shared `SearchListShell`
//  (P4.1); each match is drawn as the piece it is, as in the Mailbox. The
//  server searches all of this person's mail.
//

import SwiftUI

struct MailboxSearchView: View {
    @State private var viewModel: MailboxSearchViewModel
    @State private var width: CGFloat = 0
    /// The open Duo's fold where it runs down the search: a match on each side of it.
    @State private var hinge: PlaceHinge?

    init(viewModel: MailboxSearchViewModel) {
        _viewModel = State(initialValue: viewModel)
    }

    var body: some View {
        if WideLayout.mayBeBigScreen {
            // From an iPad's keyboard: ↑ ↓ ← → ↩ go through the matches once the search box is left (↩ in it, too).
            ScrollViewReader { proxy in
                search.modifier(MailListKeys(
                    proxy: proxy,
                    lines: { viewModel.results.inLines(of: $0) },
                    across: MailPadLayout.cardColumnCount(in: width, hinge: hinge, minimum: Self.resultWidth, spacing: 0),
                    pieceId: { $0.id },
                    open: viewModel.open
                ))
            }
        } else {
            search
        }
    }

    /// The narrowest a match gets, its margins included.
    private static let resultWidth = MailPadLayout.pieceWidth + 2 * Spacing.s4

    private var search: some View {
        SearchListShell(
            placeholder: "Search mail",
            query: Binding(
                get: { viewModel.query },
                set: { viewModel.query = $0 }
            ),
            results: viewModel.results,
            isLoading: viewModel.isLoading,
            emptyState: viewModel.emptyState,
            tryAgain: viewModel.tryAgain,
            // Two pieces of mail across where a big screen has the room, as in the Mailbox.
            resultColumns: MailPadLayout.cardColumns(in: width, hinge: hinge, minimum: Self.resultWidth, spacing: 0),
            resultsFooter: viewModel.hasMore ? AnyView(showMore) : nil,
            row: { mail in
                let piece = viewModel.piece(for: mail)
                Button { viewModel.open(mail) } label: {
                    VStack(alignment: .leading, spacing: 6) {
                        MailPieceView(model: piece)
                            .mailOpenOutline(id: mail.id)
                        Text(piece.meta.line)
                            .font(.system(size: 13))
                            .foregroundStyle(Theme.Color.appTextMuted)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(piece.spokenWithArrival)
                .accessibilityAddTraits(.isButton)
                .mailOpenSelection(id: mail.id)
                .accessibilityIdentifier("mailboxSearchResult.\(mail.id)")
                .mailRowEffects(id: mail.id)
                .padding(.horizontal, Spacing.s4)
                .padding(.vertical, Spacing.s2)
            },
            onCancel: { viewModel.onCancel() }
        )
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .readsPlaceHinge($hinge)
        .mailWidensAtFold()
        // The shell paints its own header (back chevron + field); hide the
        // system bar so there's no double chrome.
        .toolbar(.hidden, for: .navigationBar)
        .accessibilityIdentifier("mailboxSearch")
        .task { await viewModel.load() }
    }

    private var showMore: some View {
        MailSearchPageControls(
            isLoading: viewModel.isLoadingMore,
            hasMore: viewModel.hasMore,
            failure: viewModel.failureMessage,
            action: viewModel.loadMore
        )
        .accessibilityIdentifier("mailboxSearchMore")
        .padding(.horizontal, Spacing.s4)
    }
}

/// The next search page, with a retry that keeps the matches already on screen.
struct MailSearchPageControls: View {
    let isLoading: Bool
    let hasMore: Bool
    let failure: String?
    let action: () -> Void

    var body: some View {
        if hasMore || failure != nil {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                if let failure {
                    Text(failure)
                        .font(.system(size: 14))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Button(isLoading ? "Loading…" : failure == nil ? "Show more" : "Try again", action: action)
                    .font(.system(size: 14, weight: .semibold))
                    .frame(minHeight: 44)
                    .mailWordHighlight()
                    .disabled(isLoading)
            }
        }
    }
}

#Preview {
    NavigationStack {
        MailboxSearchView(viewModel: MailboxSearchViewModel())
    }
}
