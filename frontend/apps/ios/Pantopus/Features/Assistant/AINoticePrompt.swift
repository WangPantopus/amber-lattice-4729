//
//  AINoticePrompt.swift
//  Pantopus
//
//  The notice before the first use of Pantopus AI (`AINotice`): who runs it, what is sent, "Continue" or "Not now".
//  In a window of its own, as the password step-up is (`StepUpPasswordPrompter`): it comes from whatever screen or
//  sheet the person uses the AI from.
//

import SwiftUI
import UIKit

@MainActor
final class AINoticePrompter {
    static let shared = AINoticePrompter()

    private var window: UIWindow?
    private var continuation: CheckedContinuation<Bool, Never>?

    /// True for "Continue"; false for "Not now", or with no window to show it in. `why` leads where it comes by itself.
    func ask(why: String?) async -> Bool {
        guard continuation == nil, let scene = AppScenes.current else { return false }
        return await withCheckedContinuation { (continuation: CheckedContinuation<Bool, Never>) in
            self.continuation = continuation
            let host = UIHostingController(rootView: AINoticeCard(why: why) { [weak self] agreed in self?.finish(agreed) })
            host.view.backgroundColor = .clear
            host.view.accessibilityViewIsModal = true
            let notice = UIWindow(windowScene: scene)
            // Above the app's own sheets, below the app-lock seal.
            notice.windowLevel = .alert
            notice.rootViewController = host
            notice.isHidden = false
            notice.makeKey()
            window = notice
        }
    }

    private func finish(_ agreed: Bool) {
        let pending = continuation
        continuation = nil
        window?.isHidden = true
        window?.rootViewController = nil
        window = nil
        pending?.resume(returning: agreed)
    }
}

/// The notice itself, a card over whatever is on screen.
struct AINoticeCard: View {
    var why: String?
    let onAnswer: @MainActor (Bool) -> Void

    @Environment(\.openURL) private var openURL
    /// The card's widest, at the default text size: a phone card's width. It grows with larger text.
    @ScaledMetric(relativeTo: .body) private var cardWidth: CGFloat = 420

    var body: some View {
        ZStack {
            Theme.Color.appText.opacity(0.45)
                .ignoresSafeArea()
                .accessibilityHidden(true)
            // The largest text sizes are taller than the screen: the card scrolls then.
            ViewThatFits(in: .vertical) {
                card
                ScrollView { card }
            }
            .frame(maxWidth: cardWidth)
            .padding(.horizontal, Spacing.s5)
            .padding(.vertical, Spacing.s4)
            .centeredClearOfFold()
        }
        .mailClosesOnEscape("Not now", dropsWords: false) { onAnswer(false) }
        .accessibilityIdentifier("aiNotice")
    }

    private var card: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            HStack(spacing: Spacing.s2) {
                AskPantopusGlyph(size: 20)
                Text(AINoticeCopy.title)
                    .pantopusTextStyle(.h3)
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityAddTraits(.isHeader)
            }
            VStack(alignment: .leading, spacing: Spacing.s3) {
                ForEach([why, AINoticeCopy.runsOn, AINoticeCopy.sends, AINoticeCopy.training].compactMap(\.self), id: \.self) { line in
                    Text(line)
                        .pantopusTextStyle(.body)
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            if let privacy = AINoticeCopy.privacy {
                Button { openURL(privacy) } label: {
                    Text("Privacy policy")
                        .pantopusTextStyle(.body)
                        .underline()
                        .foregroundStyle(Theme.Color.primaryInk)
                        .frame(minHeight: 44)
                }
                .accessibilityIdentifier("aiNotice.privacy")
            }
            VStack(spacing: Spacing.s2) {
                PrimaryButton(title: "Continue") { onAnswer(true) }
                    .accessibilityIdentifier("aiNotice.continue")
                GhostButton(title: "Not now") { onAnswer(false) }
                    .accessibilityIdentifier("aiNotice.notNow")
            }
        }
        .padding(Spacing.s5)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .pantopusShadow(.lg)
    }
}

#Preview("Before the first use") {
    AINoticeCard { _ in }
}

#Preview("Suggestions wait") {
    AINoticeCard(why: AINoticeCopy.suggestionsWait) { _ in }
}
