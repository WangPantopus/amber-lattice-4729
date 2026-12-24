//
//  ChatOpenings.swift
//  Pantopus
//
//  What opens out of a conversation: its cards, and a plan's or a Moment's link in its words. A Moment plays over the
//  conversation, so closing it is back in the chat; a plan opens in Plans, where Back returns to the chat
//  (`ChatReturn`).
//

import SwiftUI

struct ChatOpenings: ViewModifier {
    let handlers: ChatItemHandlers
    /// Off in the Pantopus AI thread, whose links open its own way.
    let opensLinks: Bool
    @State private var moment: String?

    func body(content: Content) -> some View {
        var handlers = handlers
        handlers.open = open
        return content
            .environment(\.chatItems, handlers)
            .environment(\.openURL, OpenURLAction { url in
                // Anyone's link opens as a web page; Pantopus's own page of a plan or a Moment opens as its card does.
                guard opensLinks, CheckoutLinks.isOurs(url), Self.isPlanOrMoment(url) else {
                    return CheckoutLinks.open(url) ? .handled : .systemAction
                }
                open(url.absoluteString)
                return .handled
            })
            // On a view of its own: two covers on one view would let only one of them show.
            .background { Color.clear.modifier(ChatMomentPlayer(asked: $moment)) }
    }

    private func open(_ path: String) {
        if let url = URL(string: DeepLinkRouter.normalizeIncoming(path)),
           case let .moment(id) = DeepLinkRouter.shared.resolve(url: url) {
            moment = id
        } else {
            handlers.open(path)
        }
    }

    private static func isPlanOrMoment(_ url: URL) -> Bool {
        switch DeepLinkRouter.shared.resolve(url: url) {
        case .plan, .moment: true
        default: false
        }
    }
}

/// Plays the Moment asked for, over the conversation.
private struct ChatMomentPlayer: ViewModifier {
    /// The Moment to play, by its id.
    @Binding var asked: String?
    @State private var watching: MomentsWatchSession?
    /// One that ended, but was kept for this person.
    @State private var kept: MomentDTO?
    @State private var note: String?
    @State private var opening = false
    @Environment(\.colorScheme) private var colorScheme

    func body(content: Content) -> some View {
        content
            .onChange(of: asked) { _, id in
                guard let id else { return }
                asked = nil
                guard !opening else { return }
                opening = true
                Task {
                    await play(id)
                    opening = false
                }
            }
            .fullScreenCover(item: $watching) { session in
                MomentsViewer(
                    session: session,
                    systemScheme: colorScheme,
                    stopsOnDisappear: true,
                    onHideAuthor: { _ in ReinventedViewerPresenter.shared.authorChanged() },
                    onShowAuthor: { _ in ReinventedViewerPresenter.shared.authorChanged() },
                    onClose: {
                        watching = nil
                        // What was watched here is no longer new elsewhere.
                        Task { await MomentsTabDot.shared.reread() }
                    }
                )
            }
            .sheet(item: $kept) { moment in
                ReinventedKeptItem(moment: moment) { kept = nil }
                    .presentationDetentsFittingContentOnIPad([.large], dragIndicator: .visible)
            }
            .alert(note ?? "", isPresented: Binding(get: { note != nil }, set: { if !$0 { note = nil } })) {
                Button("OK", role: .cancel) {}
            }
    }

    private func play(_ id: String) async {
        let (moment, words) = await ReinventedLinkedMoment.read(id)
        guard let moment else {
            note = words
            return
        }
        if let end = moment.expiresAtDate, end <= Date() {
            kept = moment
            return
        }
        var me: String?
        if case let .signedIn(user) = AuthManager.shared.state { me = user.id }
        let ring = MomentRingDTO(moment: moment, mine: moment.author.id == me)
        watching = MomentsWatchSession(request: MomentsWatchRequest(rings: [ring], start: 0, newOnly: false)) { _ in }
    }
}
