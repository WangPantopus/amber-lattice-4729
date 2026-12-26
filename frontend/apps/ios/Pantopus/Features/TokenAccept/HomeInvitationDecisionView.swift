import SwiftUI

@MainActor
struct HomeInvitationDecisionView: View {
    @State var model: HomeInvitationDecisionViewModel
    let onClose: () -> Void
    let onReopen: () async -> Void
    @State private var confirmation: Confirmation?
    @State private var accountSwitchLifetime: Int?
    /// The accepted answer this screen already tried to open the Home for, once.
    @State private var openedAfterAccept: String?
    private struct Confirmation: Identifiable {
        let id = UUID()
        let action: HomeInvitationAction?
        let reviewedToken: String
        let requestId: String
        let lifetime: Int
    }

    /// The visible page's height, which the two cards sit in the middle of.
    @State private var pageHeight: CGFloat = 0

    var body: some View {
        ScrollView {
            if WideLayout.isBigScreen, model.pending == nil, let context = model.context {
                decision(context)
            } else {
                page
            }
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { pageHeight = $0 }
        .background(Theme.Color.appBg)
        .accessibilityIdentifier("homeInvitationDecision")
        .task { await model.open() }
        .task(id: model.context?.decisionToken) {
            guard let expiry = model.context?.expiresAt else { return }
            let delay = max(0, expiry.timeIntervalSinceNow)
            do { try await Task.sleep(for: .seconds(delay)) } catch { return }
            confirmation = nil
            await model.open()
        }
        .onDisappear { confirmation = nil
            accountSwitchLifetime = nil
            model.suspend()
        }
        // An alert, not a confirmation dialog: the dialog's popover is dismissed by a tap outside it, and a double-tapped
        // opener's second tap landed there while it was still opening, leaving a shown dialog whose confirm did nothing.
        // An alert ignores outside taps (Android shows this confirmation as a modal dialog too).
        .alert(
            confirmation?.action == .accept ? "Accept this invitation?" : confirmation?
                .action == .decline ? "Decline this invitation?" : "Discard this attempt?",
            isPresented: Binding(get: { confirmation != nil }, set: { if !$0 { confirmation = nil } }),
            presenting: confirmation
        ) { selected in
            if let action = selected.action {
                Button(action == .accept ? "Accept" : "Decline", role: action == .decline ? .destructive : nil) {
                    Task { await model.decide(action, reviewedToken: selected.reviewedToken, lifetime: selected.lifetime) }
                }.accessibilityIdentifier("homeInvitationConfirmDecision")
            } else {
                Button("Discard", role: .destructive) {
                    Task { await model.recover(.cancel, requestId: selected.requestId, lifetime: selected.lifetime) }
                }.accessibilityIdentifier("homeInvitationConfirmCancel")
            }
            Button("Keep reviewing", role: .cancel) {}
        } message: { selected in
            Text(confirmationMessage(selected))
        }
    }

    private func switchQuestion(_ place: DialogPlace) -> SwitchAccountQuestion {
        SwitchAccountQuestion(lifetime: $accountSwitchLifetime, place: place) { lifetime in
            Task { await model.switchAccount(lifetime: lifetime) }
        }
    }

    /// Every state in one column: a phone, and on a big screen a card in the middle of the page.
    private var page: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            Text(title).scaledFont(24, weight: .semibold).accessibilityIdentifier("homeInvitationHeading")
            Text("Signed in as \(model.accountLabel)")
                .scaledFont(16)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .accessibilityIdentifier("homeInvitationAccount")
            if let error = model.error {
                Text(error).foregroundStyle(Theme.Color.error).accessibilityIdentifier("homeInvitationError")
            }
            if let draft = model.pending { recovery(draft) } else if let context = model.context { offer(context) }
            if model.isWorking { ProgressView("Checking your invitation…").accessibilityIdentifier("homeInvitationLoading") }
            if model.error != nil || model.context == nil && model.pending == nil {
                control("Reload", "homeInvitationReopen") { await onReopen() }
            }
            Button("Use another account") { accountSwitchLifetime = model.generation }
                .shortPageButton()
                .frame(minHeight: 44)
                .disabled(model.isWorking)
                .accessibilityIdentifier("homeInvitationSwitchAccount")
                .dialogsOpenHere { $0.modifier(switchQuestion(.button("account"))) }
        }
        .padding(Spacing.s5)
        .frame(maxWidth: .infinity, alignment: .leading)
        .shortPageCard()
    }

    private func confirmationMessage(_ selected: Confirmation) -> String {
        let home = model.context?.homeLabel ?? "this Home"
        switch selected.action {
        case nil: return "If your answer already went through, it stays. Discarding doesn't decline the invitation."
        case .decline: return "\(model.accountLabel) won't join the household at \(home). The sender can invite you again later."
        default: return "\(model.accountLabel) will join the household at \(home). "
            + "What you can open depends on your role and the invitation's dates."
        }
    }

    private var title: String {
        guard let draft = model.pending else { return model.context == nil ? "Invitation status" : "You're invited" }
        switch draft.outcome?.state {
        case "completed": return draft.action == .accept ? "Invitation accepted" : "Invitation declined"
        case "cancelled": return "Attempt discarded"
        case "rejected": return "Couldn't finish this"
        default: return "Check your answer"
        }
    }

    private func offer(_ context: HomeInvitationDecisionContext) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Text(context.homeLabel).scaledFont(20, weight: .semibold).accessibilityIdentifier("homeInvitationHome")
            Text(context.city).foregroundStyle(Theme.Color.appTextSecondary)
            Text("Invited by \(context.inviter)")
            if let message = context.message { Text("“\(message)”").italic().accessibilityIdentifier("homeInvitationMessage") }
            Text("Offered role: \(TokenAcceptViewModel.humanRole(context.role))")
            Text(Self.meaning)
            ForEach(Self.dates, id: \.0) { key, label in
                if let raw = context.invitation[key]?.stringValue, let date = HomeInvitationValidation.date(raw) {
                    Text("\(label) \(date.formatted(date: .abbreviated, time: .shortened)).").scaledFont(12)
                }
            }
            acceptButton(context)
            declineButton(context)
        }
    }

    private func confirm(_ action: HomeInvitationAction, _ context: HomeInvitationDecisionContext) {
        // A double tap's second tap must not replace the confirmation it just opened: the replaced one's button does nothing.
        guard confirmation == nil else { return }
        confirmation = Confirmation(action: action, reviewedToken: context.decisionToken, requestId: "", lifetime: model.generation)
    }

    private func recovery(_ draft: PendingHomeInvitationDecision) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Text(draft.homeLabel).scaledFont(20, weight: .semibold).accessibilityIdentifier("homeInvitationOriginalHome")
            Text("Your answer: \(draft.action == .accept ? "Accept" : "Decline")")
            if draft.token != model.token {
                Text("This is an earlier invitation. Finish it before answering the one you just opened.")
            }
            Text(explanation(draft)).accessibilityIdentifier("homeInvitationExplanation")
            if draft.outcome?.state == "completed", draft.action == .accept {
                // Accepting this invitation goes straight into the Home once access is
                // shared; these stay for access that starts later or a failed read.
                Color.clear.frame(height: 0).task(id: draft.requestId) { await openAfterAccept(draft) }
                control("Check Home access", "homeInvitationAccess") { await model.checkAccess() }
                if let progress = model.progress {
                    Text(progress.currentAccess == "shared" ? "You can open this Home now."
                        : "You can't open this Home yet. My Homes shows what's next.")
                        .accessibilityIdentifier("homeInvitationCurrentAccess")
                    if progress.currentAccess == "shared" {
                        control("Open Home", "homeInvitationOpenHome") {
                            if let original = await model.acknowledge(requestId: draft.requestId, openHome: true) {
                                onClose()
                                DeepLinkRouter.shared.handle(path: "/homes/\(original.homeId)/dashboard")
                            }
                        }
                    }
                }
            }
            if model.canAcknowledge {
                control(draft.outcome?.state == "completed" ? "Done" : "Review invitation again", "homeInvitationAcknowledge") {
                    guard let original = await model.acknowledge(requestId: draft.requestId) else { return }
                    if original.outcome?.state == "completed", original.token == model.token { onClose() } else { await onReopen() }
                }
            } else {
                control("Check again", "homeInvitationCheck") { await model.recover(
                    .check,
                    requestId: draft.requestId,
                    lifetime: model.generation
                )
                }
                control("Try again", "homeInvitationRetry") { await model.recover(
                    .retry,
                    requestId: draft.requestId,
                    lifetime: model.generation
                )
                }
                Button("Discard attempt") {
                    guard confirmation == nil else { return }
                    confirmation = Confirmation(action: nil, reviewedToken: "", requestId: draft.requestId, lifetime: model.generation)
                }.shortPageButton().frame(minHeight: 44).disabled(model.isWorking).accessibilityIdentifier("homeInvitationCancel")
            }
        }
    }

    /// Once per accepted answer to the invitation opened here: open the Home when
    /// its access is shared now (`acknowledge(openHome:)` re-reads it first).
    private func openAfterAccept(_ draft: PendingHomeInvitationDecision) async {
        guard draft.token == model.token, openedAfterAccept != draft.requestId else { return }
        openedAfterAccept = draft.requestId
        await model.checkAccess()
        guard model.progress?.currentAccess == "shared",
              let original = await model.acknowledge(requestId: draft.requestId, openHome: true) else { return }
        onClose()
        DeepLinkRouter.shared.handle(path: "/homes/\(original.homeId)/dashboard")
    }

    private func explanation(_ draft: PendingHomeInvitationDecision) -> String {
        switch draft.outcome?.state {
        case "completed": draft.action == .accept
            ? "You're part of this household now. What you can open depends on your role and the invitation's dates."
            : "You won't join this household. If it was shared as an open link, other people with the link can still use it."
        case "cancelled": "Nothing changed. This attempt was discarded before it took effect."
        case "rejected": HomeInvitationDecisionError.message(draft.outcome?.code)
        default: "We couldn't confirm your answer. It's saved on this device, "
            + "so you can check again or try again without answering twice."
        }
    }

    private func control(_ title: String, _ identifier: String, action: @escaping () async -> Void) -> some View {
        Button(title) { Task { await action() } }
            .shortPageButton()
            .frame(minHeight: 44)
            .disabled(model.isWorking)
            .accessibilityIdentifier(identifier)
    }
}

// MARK: - The invitation on a big screen

extension HomeInvitationDecisionView {
    /// The invitation on a big screen: what it is on the left, what it means and the answer on the right, a card each
    /// (one each side of the Duo's fold); under each other where the window is narrow.
    private func decision(_ context: HomeInvitationDecisionContext) -> some View {
        WideColumns {
            InvitationCard { facts(context) }
                .placeColumn(.leading, order: 0)
            InvitationCard { answer(context) }
                .padding(.top, Spacing.s4)
                .placeColumn(.trailing, order: 1, trimsTop: Spacing.s4)
        }
        .frame(maxWidth: 1040)
        .wideColumnsMargins()
        .padding(.vertical, Spacing.s5)
        .frame(maxWidth: .infinity, minHeight: pageHeight)
        .wideColumnsScreen()
    }

    private func facts(_ context: HomeInvitationDecisionContext) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            Text(title).scaledFont(24, weight: .semibold).accessibilityIdentifier("homeInvitationHeading")
            VStack(alignment: .leading, spacing: Spacing.s1) {
                Text(context.homeLabel).scaledFont(20, weight: .semibold).accessibilityIdentifier("homeInvitationHome")
                Text(context.city).scaledFont(16).foregroundStyle(Theme.Color.appTextSecondary)
            }
            fact("Invited by", context.inviter)
            if let message = context.message { Text("“\(message)”").scaledFont(16).italic() }
            fact("Offered role", TokenAcceptViewModel.humanRole(context.role))
            ForEach(Self.dates, id: \.0) { key, label in
                if let raw = context.invitation[key]?.stringValue, let date = HomeInvitationValidation.date(raw) {
                    fact(label, date.formatted(date: .abbreviated, time: .shortened))
                }
            }
        }
    }

    private func fact(_ label: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label).scaledFont(13).foregroundStyle(Theme.Color.appTextSecondary)
            Text(value).scaledFont(16).foregroundStyle(Theme.Color.appText)
        }
        .accessibilityElement(children: .combine)
    }

    private func answer(_ context: HomeInvitationDecisionContext) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            Text(Self.meaning).scaledFont(16)
            Text("Signed in as \(model.accountLabel)")
                .scaledFont(14)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .accessibilityIdentifier("homeInvitationAccount")
            if let error = model.error {
                Text(error).foregroundStyle(Theme.Color.error).accessibilityIdentifier("homeInvitationError")
            }
            VStack(spacing: Spacing.s3) {
                acceptButton(context)
                declineButton(context)
                if model.error != nil {
                    control("Reload", "homeInvitationReopen") { await onReopen() }
                }
            }
            if model.isWorking { ProgressView("Checking your invitation…").accessibilityIdentifier("homeInvitationLoading") }
            Button("Use another account") { accountSwitchLifetime = model.generation }
                .frame(minHeight: 44)
                .pointerHighlightsWords()
                .disabled(model.isWorking)
                .accessibilityIdentifier("homeInvitationSwitchAccount")
                .dialogsOpenHere { $0.modifier(switchQuestion(.button("account"))) }
        }
    }

    private static let dates = [
        ("access_start_at", "Access starts"), ("access_end_at", "Access ends"), ("expires_at", "Invitation expires")
    ]

    private static let meaning = """
    Household permissions determine what you can open or manage. \
    This invitation gives you household access. To send messages between homes \
    or get a residency letter, verify the address yourself.
    """

    private func acceptButton(_ context: HomeInvitationDecisionContext) -> some View {
        Button("Accept invitation") {
            confirm(.accept, context)
        }
        .shortPageButton(.primary)
        .frame(minHeight: 44)
        .disabled(!model.canDecide)
        .accessibilityIdentifier("homeInvitationAccept")
    }

    private func declineButton(_ context: HomeInvitationDecisionContext) -> some View {
        Button("Decline invitation") {
            confirm(.decline, context)
        }
        .shortPageButton()
        .frame(minHeight: 44)
        .disabled(!model.canDecide)
        .accessibilityIdentifier("homeInvitationDecline")
    }
}

private struct InvitationCard<Content: View>: View {
    @ViewBuilder let content: () -> Content
    @Environment(\.wideColumnsSplit) private var isBeside

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
        content()
            .padding(Spacing.s5)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(shape.fill(Theme.Color.appSurface))
            .overlay(shape.strokeBorder(Theme.Color.appBorder, lineWidth: 1))
            // Under each other, as wide as the page is while an answer is checked (`shortPageCard`), so it doesn't jump.
            .frame(maxWidth: isBeside ? .infinity : 520)
            .frame(maxWidth: .infinity)
    }
}

/// "Use another account?", at the button (`DialogPlace`).
private struct SwitchAccountQuestion: ViewModifier {
    @Binding var lifetime: Int?
    let place: DialogPlace
    let switchAccount: @MainActor (Int) -> Void

    func body(content: Content) -> some View {
        content.confirmationDialog(
            "Use another account?",
            isPresented: place.isPresented(lifetime == nil ? nil : "account") { lifetime = nil },
            titleVisibility: .visible,
            presenting: lifetime
        ) { lifetime in
            Button("Sign out and continue") { switchAccount(lifetime) }
                .accessibilityIdentifier("homeInvitationConfirmSwitchAccount")
        } message: { _ in
            Text("You'll be signed out. Any answer you already gave stays with this account.")
        }
    }
}
