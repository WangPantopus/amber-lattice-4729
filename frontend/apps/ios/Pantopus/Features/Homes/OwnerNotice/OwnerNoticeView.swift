//
//  OwnerNoticeView.swift
//  Pantopus
//
//  The page a `home_owner_waiting` notice opens (VERIFY2): the notice's words,
//  "That's fine" and "This isn't right", the reasons, and the thanks.
//

import SwiftUI

struct OwnerNoticeView: View {
    @State private var viewModel: OwnerNoticeViewModel
    @FocusState private var isWriting: Bool
    private let onClose: () -> Void

    init(viewModel: OwnerNoticeViewModel, onClose: @escaping () -> Void) {
        _viewModel = State(initialValue: viewModel)
        self.onClose = onClose
    }

    var body: some View {
        VStack(spacing: 0) {
            FastCheckTopBar(title: "Your home") {
                if viewModel.state == .reasons { viewModel.keep() } else { onClose() }
            }
            content
        }
        .background(Theme.Color.appBg)
        .navigationBarBackButtonHidden(true)
        .toolbar(.hidden, for: .navigationBar)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .task { await viewModel.load() }
        .accessibilityIdentifier("ownerNotice")
    }

    @ViewBuilder
    private var content: some View {
        switch viewModel.state {
        case .loading:
            loading
        case let .waiting(opensAt):
            page {
                heading(
                    "Someone confirmed they own your home",
                    text: Self.words(address: viewModel.address, opensAt: opensAt)
                )
                .placeColumn(.leading, order: 0)
            } dock: {
                // Neither answer is the pushed one: this page is where someone stops a claim that is wrong.
                GhostButton(title: "That's fine") { onClose() }
                    .accessibilityIdentifier("ownerNotice.fine")
                GhostButton(title: "This isn't right") { viewModel.object() }
                    .accessibilityIdentifier("ownerNotice.object")
            }
        case .reasons:
            page {
                heading("This isn't right", text: "Tell us why. We stop it, and a person at Pantopus looks.")
                    .placeColumn(.leading, order: 0)
                reasons.placeSection(.trailing, order: 1, gapAbove: Spacing.s5)
                note.placeSection(.trailing, order: 2, gapAbove: Spacing.s5)
                if let problem = viewModel.problem {
                    Text(problem)
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.error)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("ownerNotice.problem")
                        .placeSection(.trailing, order: 3)
                }
            } dock: {
                PrimaryButton(title: "Send", isLoading: viewModel.isSending, isEnabled: viewModel.reason != nil) {
                    isWriting = false
                    await viewModel.send()
                }
                .accessibilityIdentifier("ownerNotice.send")
            }
        case .sent:
            ending("Thank you. We stopped it, and a person at Pantopus will look.", icon: .checkCircle2, identifier: "ownerNotice.sent")
        case .objected:
            // The same for everyone, and it never says that someone objected.
            ending("A person at Pantopus is looking at this.", icon: .hourglass, identifier: "ownerNotice.objected")
        case .closed:
            ending("This is settled. There's nothing for you to do.", icon: .circleCheck, identifier: "ownerNotice.closed")
        case .unavailable:
            ending("This notice isn't available any more.", icon: .info, identifier: "ownerNotice.unavailable")
        case let .error(message):
            ErrorState(message: message) { await viewModel.retry() }
                .centeredClearOfFold()
        }
    }

    static func words(address: String, opensAt: String?) -> String {
        let opens = HomeVerifyWords.day(opensAt).map { "Their owner tools open on \($0)." } ?? "Their owner tools open in a few days."
        return "Their ID matches the county's owner of record for \(address). \(opens) Tell us if that isn't right."
    }

    // MARK: Pieces

    private func page(@ViewBuilder _ sections: () -> some View, @ViewBuilder dock: () -> some View) -> some View {
        // Made here: the columns keep their closure, and this one can't be kept.
        let content = sections()
        return VStack(spacing: 0) {
            ScrollView {
                WideColumns { content }
                    .placeWideSections()
                    .padding(.top, Spacing.s3)
                    .padding(.bottom, Spacing.s5)
            }
            .scrollDismissesKeyboard(.interactively)
            FastCheckDock { dock() }
        }
    }

    private func heading(_ title: String, text: String) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            Text(title)
                .scaledFont(28, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
            Text(text)
                .scaledFont(16)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private var reasons: some View {
        VStack(spacing: 0) {
            ForEach(Array(OwnerNoticeViewModel.Reason.allCases.enumerated()), id: \.element) { index, reason in
                let isPicked = viewModel.reason == reason
                Button { viewModel.reason = reason } label: {
                    HStack(spacing: Spacing.s3) {
                        Text(reason.label)
                            .scaledFont(16)
                            .foregroundStyle(Theme.Color.appText)
                            .multilineTextAlignment(.leading)
                            .fixedSize(horizontal: false, vertical: true)
                        Spacer(minLength: Spacing.s2)
                        ZStack {
                            Circle()
                                .strokeBorder(isPicked ? Theme.Color.primaryInk : Theme.Color.appTextSecondary, lineWidth: 2)
                                .frame(width: 22, height: 22)
                            if isPicked { Circle().fill(Theme.Color.primaryInk).frame(width: 12, height: 12) }
                        }
                    }
                    .padding(14)
                    .frame(minHeight: 52)
                    .contentShape(Rectangle())
                    .pointerRowHover()
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(isPicked ? [.isButton, .isSelected] : .isButton)
                .accessibilityIdentifier("ownerNotice.reason.\(reason.rawValue)")
                if index < OwnerNoticeViewModel.Reason.allCases.count - 1 {
                    Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1).padding(.leading, 14)
                }
            }
        }
        .placeCard()
        .disabled(viewModel.isSending)
    }

    private var note: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("Anything else we should know? (optional)")
                .scaledFont(14, weight: .medium)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
            TextField("Your note", text: $viewModel.note, axis: .vertical)
                .scaledFont(16)
                .lineLimit(3...8)
                .focused($isWriting)
                .padding(Spacing.s3)
                .typesInFieldOnTap($isWriting)
                .background(Theme.Color.appSurface)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                        .stroke(isWriting ? Theme.Color.primary600 : Theme.Color.appBorder, lineWidth: isWriting ? 1.5 : 1)
                )
                .disabled(viewModel.isSending)
                // The placeholder is read as the box's value, and only while it is empty.
                .accessibilityLabel("Anything else we should know? (optional)")
                .accessibilityIdentifier("ownerNotice.note")
        }
    }

    private func ending(_ text: String, icon: PantopusIcon, identifier: String) -> some View {
        VStack(spacing: 0) {
            ScrollView {
                VStack(spacing: Spacing.s5) {
                    ZStack {
                        Circle().fill(Theme.Color.infoBg).frame(width: 76, height: 76)
                        Icon(icon, size: 34, strokeWidth: 2, color: Theme.Color.primaryInkStrong)
                    }
                    .accessibilityHidden(true)
                    Text(text)
                        .scaledFont(20, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                        .multilineTextAlignment(.center)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier(identifier)
                }
                .padding(.horizontal, Spacing.s5)
                .padding(.top, Spacing.s12)
                .frame(maxWidth: .infinity)
                .readableColumnBesideFold()
            }
            FastCheckDock {
                PrimaryButton(title: "Done") { onClose() }
                    .accessibilityIdentifier("ownerNotice.done")
            }
        }
    }

    private var loading: some View {
        ScrollView {
            WideColumns {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    Shimmer(height: 64, cornerRadius: Radii.sm)
                    Shimmer(height: 72, cornerRadius: Radii.sm)
                }
                .placeColumn(.leading, order: 0)
            }
            .placeWideSections()
            .padding(.top, Spacing.s3)
        }
        .accessibilityIdentifier("ownerNotice.loading")
    }
}
