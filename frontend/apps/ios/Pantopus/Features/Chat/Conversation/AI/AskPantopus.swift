//
//  AskPantopus.swift
//  Pantopus
//
//  "Ask Pantopus" on a screen (contract
//  `docs/product/ai-assistant-phase1-contract-2026-10-20.md`, sections 6
//  and 7): Today, Place and its section pages, the Nearby feed, the Plans
//  tab, a plan and a post. Each opens the existing assistant thread over the
//  screen, about that screen: it sends the screen's `context`, shows
//  "About: …" above the conversation and offers the screen's starter
//  prompts. Nothing is sent until the person asks; closing it returns to
//  the screen.
//

import SwiftUI

/// What an Ask button opens the assistant about.
public struct AIAskTopic: Identifiable, Hashable, Sendable {
    public let id = UUID()
    public let context: AIChatContext
    /// Shown as "About: Pickup game".
    public let about: String
    /// The surface's starter prompts. One ending in "…" goes into the
    /// composer for the person to finish; the others ask at once.
    public let starters: [String]
    /// Words to put in the box, not sent ("What needs doing?").
    var words: String?

    var starterChips: [ChatPromptChip] {
        starters.enumerated().map { ChatPromptChip(id: "starter_\($0.offset)", label: $0.element, icon: .sparkles) }
    }

    /// The box at the top of Today, about the home Today shows (none for a saved place).
    static func today(homeId: String?) -> AIAskTopic {
        AIAskTopic(
            context: AIChatContext(surface: "today", homeId: homeId),
            about: "Today",
            starters: ["What do I need to know today?", "Is it a good day to\u{2026}", "Set my pickup days"]
        )
    }

    /// Place, or one of its section pages.
    static func place(homeId: String, section: PlaceDetailGroup? = nil) -> AIAskTopic {
        AIAskTopic(
            context: AIChatContext(surface: "place", homeId: homeId, section: section?.rawValue),
            about: section?.title ?? "Your Place",
            starters: ["What does this mean for us?", "What should we do this season?", "Remind us\u{2026}"]
        )
    }

    /// Place for an address saved without a Home: the server reads that saved place's public facts.
    static func savedPlace(id: String) -> AIAskTopic {
        AIAskTopic(
            context: AIChatContext(surface: "place", savedPlaceId: id),
            about: "Your Place",
            starters: ["What does this mean for me?", "What should I do this season?", "Remind me\u{2026}"]
        )
    }

    static func nearby() -> AIAskTopic {
        AIAskTopic(
            context: AIChatContext(surface: "nearby"),
            about: "Nearby",
            starters: ["What did I miss this week?", "Help me post something", "Who do people near me recommend\u{2026}"]
        )
    }

    static func plans() -> AIAskTopic {
        AIAskTopic(
            context: AIChatContext(surface: "plans"),
            about: "Plans",
            starters: ["Find something this weekend", "Host a plan", "What's coming up for me?"]
        )
    }

    static func plan(id: String, title: String, isHost: Bool) -> AIAskTopic {
        AIAskTopic(
            context: AIChatContext(surface: "plan", id: id),
            about: title,
            starters: isHost
                ? ["Who wants to join?", "Message everyone", "Move it"]
                : ["Ask to join", "What should I bring?"]
        )
    }

    /// A post's page. An event that hasn't ended also offers making a plan
    /// of it (`makesPlan`, for people with Plans).
    static func post(id: String, title: String, makesPlan: Bool = false) -> AIAskTopic {
        AIAskTopic(
            context: AIChatContext(surface: "post", id: id),
            about: title,
            starters: (makesPlan ? ["Make this a plan"] : []) + ["Draft a reply", "Sum up the replies"]
        )
    }
}

// MARK: - The thread over a screen

extension View {
    /// Presents the assistant thread about `topic` while it is set: where the screen has room (an iPad window, the
    /// open Duo sideways) as a panel beside the screen it is about, which stays in view and in use; elsewhere, as on
    /// every phone, as the same full-height sheet as before.
    func askPantopus(_ topic: Binding<AIAskTopic?>) -> some View {
        modifier(AskPantopusPresenter(topic: topic))
    }
}

private struct AskPantopusPresenter: ViewModifier {
    @Binding var topic: AIAskTopic?
    @Environment(RootTabModel.self) private var rootTabs: RootTabModel?
    /// The last topic shown, so its thread stays drawn while the sheet closes.
    @State private var shown: AIAskTopic?
    @State private var threads = AskPantopusThreads()
    /// The draft whose button was tapped in the sheet: its composer opens in its own tab once the sheet has closed.
    @State private var opening: AIComposerDraft?

    func body(content: Content) -> some View {
        content
            .panelBesideOrSheet(
                isPresented: Binding(get: { topic != nil }, set: { if !$0 { topic = nil } }),
                idealWidth: 400,
                onSheetDismiss: {
                    guard let draft = opening else { return }
                    opening = nil
                    rootTabs?.assistantDraft = draft
                },
                panel: { inPanel in
                    if let thread = topic ?? shown {
                        AskPantopusThread(
                            topic: thread,
                            threads: threads,
                            inPanel: inPanel,
                            openInItsTab: { draft in
                                // A panel lies over nothing, so the composer can open at once; a sheet goes first.
                                if inPanel { rootTabs?.assistantDraft = draft } else { opening = draft }
                                topic = nil
                            },
                            dismiss: { topic = nil }
                        )
                        // Ask tapped again beside the open panel is about the same screen: the thread stays.
                        .id(thread.context)
                        .onAppear {
                            threads.onScreen += 1
                            if inPanel { threads.keepListening() }
                        }
                        .onDisappear {
                            threads.onScreen -= 1
                            letGoOnceClosed()
                        }
                    }
                }
            )
            .onChange(of: topic?.id) {
                if let topic { shown = topic } else { letGoOnceClosed() }
            }
    }

    /// Closed and gone, not only covered (a composer, a page opened from the screen, another tab): the thread is let
    /// go. A swiped sheet can leave before it says that it is closed, or after.
    private func letGoOnceClosed() {
        guard topic == nil, threads.onScreen == 0 else { return }
        shown = nil
        threads.forget()
    }
}

/// The screen's thread, kept while its sheet or panel is up. A tab gives its sheets new
/// content whenever the app is interrupted (the notification shade, the Face ID
/// or passcode sheet), and a thread made by the view started over each time:
/// a reply on its way, or the answer after "Verify it's me", went to a thread
/// nobody could see. `InboxTabRoot` keeps its thread the same way.
@MainActor
private final class AskPantopusThreads {
    private struct Kept {
        let context: AIChatContext
        let userId: String
        let model: ChatConversationViewModel
    }

    private var kept: Kept?
    /// The topic whose words the box has been given.
    private var wordsGiven: UUID?
    private var listening: ChatConversationViewModel?
    /// How many views draw the thread: two for a moment while a tab gives its sheet new content.
    var onScreen = 0

    func model(for topic: AIAskTopic, userId: String) -> ChatConversationViewModel {
        let model = thread(for: topic, userId: userId)
        // Once each time it opens with some, and never over words of the person's own.
        if let words = topic.words, wordsGiven != topic.id {
            wordsGiven = topic.id
            if model.composerText.isEmpty { model.composerText = words }
        }
        return model
    }

    private func thread(for topic: AIAskTopic, userId: String) -> ChatConversationViewModel {
        if let kept, kept.context == topic.context, kept.userId == userId { return kept.model }
        let model = ChatConversationViewModel(
            mode: .ai,
            counterparty: .ai(name: "Pantopus AI"),
            currentUserId: userId,
            aiTopic: topic
        )
        kept = Kept(context: topic.context, userId: userId, model: model)
        return model
    }

    /// The screen stays in use beside a panel, so a page opened from it, or another tab, can cover the thread while an
    /// answer is on its way. The panel counts as one more screen showing it: the answer still comes in.
    func keepListening() {
        guard let model = kept?.model, model !== listening else { return }
        listening?.presentationDidDisappear()
        listening = model
        model.presentationDidAppear()
    }

    func forget() {
        listening?.presentationDidDisappear()
        listening = nil
        kept = nil
    }

    /// The screen went away with its panel open.
    deinit {
        guard let listening else { return }
        Task { @MainActor in listening.presentationDidDisappear() }
    }
}

private enum AskPantopusRoute: Hashable, Identifiable {
    case post(PulseComposeDraft)
    case supportTrain(story: String)
    /// A Moment, a letter or a Christmas card: its composer opens in its own tab, never over the thread.
    case inItsTab(AIComposerDraft)

    var id: Self {
        self
    }
}

/// The existing assistant thread in a sheet, with its own stack for the composers a draft card opens. In a panel, which
/// is part of the screen and so has no stack of its own, they open over both.
private struct AskPantopusThread: View {
    let topic: AIAskTopic
    let threads: AskPantopusThreads
    let inPanel: Bool
    /// Closes the sheet or the panel and opens the draft in the tab its composer lives in.
    let openInItsTab: @MainActor (AIComposerDraft) -> Void
    /// Closes the sheet or the panel.
    let dismiss: @MainActor () -> Void
    @State private var path: [AskPantopusRoute] = []
    /// The composer to open over the panel once the keyboard has gone.
    @State private var waiting: AskPantopusRoute?
    @State private var keyboardIsUp = false

    var body: some View {
        Group {
            if inPanel {
                conversation
                    .fullScreenCover(item: Binding(get: { path.first }, set: { if $0 == nil { path = [] } })) { route in
                        destination(route)
                            .readableColumn()
                    }
                    .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)) { _ in
                        keyboardIsUp = true
                    }
                    .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardDidHideNotification)) { _ in
                        keyboardIsUp = false
                        openWaiting()
                    }
                    .task(id: waiting) {
                        // Another text box took the keyboard over, so it doesn't go: the composer opens all the same.
                        guard waiting != nil, await (try? Task.sleep(for: .seconds(1))) != nil else { return }
                        openWaiting()
                    }
                    // A page or another tab covered the panel first: the composer doesn't open over it, nor on the way back.
                    .onDisappear { waiting = nil }
                    // The identifier below names the panel, and what is in it keeps its own, as in the sheet's stack.
                    .accessibilityElement(children: .contain)
            } else {
                NavigationStack(path: $path) {
                    conversation
                        .toolbar(.hidden, for: .navigationBar)
                        .swipesBackFromEdge()
                        .navigationDestination(for: AskPantopusRoute.self) { route in
                            destination(route)
                                .toolbar(.hidden, for: .navigationBar)
                        }
                }
            }
        }
        // A screen opens where it lives in the app, with the sheet out of the way.
        .environment(\.openPantopusLink, PantopusLinkOpener { url in
            dismiss()
            DeepLinkRouter.shared.handle(url: url)
        })
        .accessibilityIdentifier("askPantopusThread")
    }

    private var conversation: some View {
        ChatConversationView(
            viewModel: threads.model(for: topic, userId: currentUserId),
            mode: .aiAssistant,
            onUseAIDraft: { draft in
                guard let route = Self.route(for: draft) else { return }
                if inPanel, keyboardIsUp {
                    // "Use draft" has just put it away. A cover opened while it still goes down keeps its room: on an
                    // iPad held sideways the lower third of the composer stayed empty.
                    waiting = route
                } else {
                    open(route)
                }
            },
            onBack: { dismiss() }
        )
    }

    private func openWaiting() {
        guard let route = waiting else { return }
        waiting = nil
        open(route)
    }

    private func open(_ route: AskPantopusRoute) {
        if case let .inItsTab(draft) = route {
            openInItsTab(draft)
        } else if inPanel {
            path = [route]
        } else {
            path.append(route)
        }
    }

    private var currentUserId: String {
        if case let .signedIn(user) = AuthManager.shared.state { return user.id }
        return ""
    }

    @ViewBuilder
    private func destination(_ route: AskPantopusRoute) -> some View {
        switch route {
        case let .post(draft):
            PulseComposeFlowView(
                prefillFeedIntent: PulseIntent.from(postType: draft.postType),
                prefillDraft: draft,
                onCancel: { if !path.isEmpty { path.removeLast() } },
                onPosted: { _ in if !path.isEmpty { path.removeLast() } }
            )
        case let .supportTrain(story):
            StartSupportTrainWizardView(
                viewModel: StartSupportTrainWizardViewModel(prefillReason: story),
                onDismiss: { if !path.isEmpty { path.removeLast() } },
                onOpenTrain: { trainId in
                    if inPanel { path = [] }
                    dismiss()
                    DeepLinkRouter.shared.handle(path: "/support-trains/\(trainId)")
                }
            )
        case .inItsTab:
            EmptyView()
        }
    }

    /// Posts and Support Trains open their composers with the draft; a Moment, a letter and a Christmas card theirs in
    /// their own tabs; other drafts (tasks and listings are launch cuts) open nothing here.
    private static func route(for draft: ChatAIDraftCard) -> AskPantopusRoute? {
        if let composer = draft.opens { return .inItsTab(composer) }
        return switch draft.type {
        case "post": .post(draft.prefill?.postDraft ?? PulseComposeDraft(postType: "ask_local", body: ""))
        case "support_train": .supportTrain(story: draft.prefill?.body ?? "")
        default: nil
        }
    }
}

// MARK: - Ask controls

/// The icon button for a screen's header: sparkles, "Ask Pantopus" to VoiceOver.
struct AskPantopusButton<Label: View>: View {
    let accessibilityIdentifier: String
    /// Whether the label draws a disc of its own (over a map or a photo): an iPad's pointer lifts a disc and lays its
    /// platter behind a bare glyph.
    var isDisc = false
    let action: @MainActor () -> Void
    @ViewBuilder let label: () -> Label

    var body: some View {
        Button(action: action) {
            if isDisc {
                label().pointerLift(cornerRadius: Radii.pill)
            } else {
                label().pointerHighlight(cornerRadius: Radii.pill)
            }
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Ask Pantopus")
        .accessibilityIdentifier(accessibilityIdentifier)
    }
}

/// The sparkles glyph every Ask button shows, in the assistant's colour.
struct AskPantopusGlyph: View {
    var size: CGFloat = 20

    var body: some View {
        Icon(.sparkles, size: size, color: Theme.Color.magic)
    }
}

/// The Ask entry at the end of Today ("Ask Pantopus about today", as on
/// Android) and of Your Place (about the home).
struct AskPantopusBox: View {
    var title = "Ask Pantopus about today"
    var subtitle: String?
    var spokenLabel = "Ask Pantopus about today"
    var identifier = "todayAskPantopus"
    let action: @MainActor () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: Spacing.s3) {
                AskPantopusGlyph(size: 16)
                    .frame(width: 32, height: 32)
                    .background(Circle().fill(Theme.Color.magicBg))
                VStack(alignment: .leading, spacing: 1) {
                    Text(title)
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                    if let subtitle {
                        Text(subtitle)
                            .font(.system(size: 13))
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .lineLimit(1)
                    }
                }
                Spacer(minLength: Spacing.s0)
                Icon(.chevronRight, size: 16, color: Theme.Color.appTextMuted)
                    .accessibilityHidden(true)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, Spacing.s3)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(Theme.Color.appBorder, lineWidth: 1))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .pointerCardHover(cornerRadius: Radii.xl)
        .accessibilityElement(children: .combine)
        .accessibilityLabel(spokenLabel)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier(identifier)
    }
}

/// A post page's Ask, under its reactions.
struct AskPantopusRow: View {
    let action: @MainActor () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: Spacing.s2) {
                AskPantopusGlyph(size: 15)
                Text("Ask Pantopus")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                Text("Draft a reply or sum up the replies")
                    .font(.system(size: 12.5))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .lineLimit(1)
                Spacer(minLength: Spacing.s0)
                Icon(.chevronRight, size: 14, color: Theme.Color.appTextMuted)
                    .accessibilityHidden(true)
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .pointerRowHoverPastEdges()
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Ask Pantopus about this post")
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("postAskPantopus")
    }
}

/// "About: Pickup game", above a thread opened from a screen.
struct AIAboutStrip: View {
    let about: String

    var body: some View {
        HStack(spacing: Spacing.s2) {
            AskPantopusGlyph(size: 13)
            (Text("About: ").foregroundColor(Theme.Color.appTextSecondary) + Text(about).foregroundColor(Theme.Color.appText))
                .font(.system(size: 12.5, weight: .medium))
                .lineLimit(1)
            Spacer(minLength: Spacing.s0)
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, Spacing.s2)
        // It ends with its line, not under the open Duo's side strip.
        .background { Theme.Color.magicBgSoft.startsAtPanelEdge() }
        .overlay(alignment: .bottom) {
            Rectangle().fill(Theme.Color.appBorder).frame(height: 1).startsAtPanelEdge()
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("chatAIAbout")
    }
}
