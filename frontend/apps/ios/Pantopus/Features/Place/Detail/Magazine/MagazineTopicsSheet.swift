//
//  MagazineTopicsSheet.swift
//  Pantopus
//
//  The Topics sheet (Around you Magazine): every local topic is on by
//  default, and the ones the server lets a person mute (politics, crime,
//  sports) can be muted with one tap. A mute takes the topic out of Around
//  you, its chip and the Morning and Evening Briefings, and is kept for the
//  account (`PUT /api/around-you/preferences`).
//

import SwiftUI

struct MagazineTopicsSheet: View {
    let model: AroundYouMagazineModel
    @Environment(\.dismiss) private var dismiss
    /// How tall the note and the topics are, for the card on an iPad.
    @State private var contentHeight: CGFloat = 0

    private var isReading: Bool {
        guard model.mutableTopics.isEmpty else { return false }
        switch model.preferencesState {
        case .idle, .loading: return true
        case .loaded, .failed: return false
        }
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    Text(Self.note)
                        .scaledFont(13, relativeTo: .footnote)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                    if model.mutableTopics.isEmpty {
                        switch model.preferencesState {
                        case .failed:
                            // Never a spinner without end: say so, with Try again.
                            VStack(spacing: Spacing.s2) {
                                Text("Couldn't load your topics.")
                                    .scaledFont(14, weight: .semibold, relativeTo: .subheadline)
                                    .foregroundStyle(Theme.Color.appText)
                                Button("Try again") { Task { await model.loadPreferences() } }
                                    .scaledFont(14, weight: .semibold, relativeTo: .subheadline)
                                    .frame(minHeight: 44)
                                    .accessibilityIdentifier("aroundYouTopicsRetry")
                            }
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, Spacing.s4)
                        case .loaded:
                            Text("There are no topics to mute right now.")
                                .scaledFont(14, relativeTo: .subheadline)
                                .foregroundStyle(Theme.Color.appTextSecondary)
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, Spacing.s4)
                        case .idle, .loading:
                            ProgressView()
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, Spacing.s6)
                                .accessibilityLabel("Loading topics")
                        }
                    } else {
                        VStack(spacing: Spacing.s2) {
                            ForEach(model.mutableTopics) { topic in
                                row(topic)
                            }
                        }
                    }
                }
                .padding(Spacing.s4)
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { contentHeight = $0 }
            }
            .background(Theme.Color.appBg)
            .navigationTitle("Around you topics")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                        .accessibilityIdentifier("aroundYouTopicsDone")
                }
            }
        }
        .task { await model.loadPreferences() }
        .dismissesOnEscape()
        .modifier(MagazineTopicsCardHeight(contentHeight: contentHeight, isReading: isReading))
        .presentationDetentsFittingContentOnIPad([.medium, .large], dragIndicator: .visible)
        .accessibilityIdentifier("aroundYouTopicsSheet")
    }

    private static let note = "All local topics are on by default. Mute any of these anytime. "
        + "Mutes also apply to your Morning & Evening Briefings."

    private func row(_ topic: AroundYouTopicDTO) -> some View {
        let muted = model.mutedTopics.contains(topic.id)
        return Button {
            model.setMuted(topic.id, muted: !muted)
        } label: {
            HStack {
                Text(topic.label)
                    .scaledFont(14, weight: .semibold, relativeTo: .subheadline)
                    .foregroundStyle(Theme.Color.appText)
                Spacer(minLength: Spacing.s2)
                Text(muted ? "Muted" : "On")
                    .scaledFont(11, weight: .bold, relativeTo: .caption2)
                    .foregroundStyle(muted ? Theme.Color.error : Theme.Color.success)
                    .padding(.horizontal, Spacing.s2)
                    .padding(.vertical, 2)
                    .background(muted ? Theme.Color.errorBg : Theme.Color.successBg, in: Capsule())
            }
            .padding(.horizontal, Spacing.s3)
            .padding(.vertical, Spacing.s3)
            .frame(minHeight: 48)
            .background(
                muted ? Theme.Color.appSurfaceSunken : Theme.Color.appSurface,
                in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
            )
            .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).strokeBorder(Theme.Color.appBorder, lineWidth: 1))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(topic.label)
        .accessibilityValue(muted ? "Muted" : "On")
        .accessibilityHint(muted ? "Shows \(topic.label) again." : "Mutes \(topic.label).")
        .accessibilityAddTraits(.isToggle)
        .accessibilityIdentifier("aroundYouTopic_\(topic.id)")
    }
}

/// A navigation stack doesn't size itself to what it shows, so the card in the middle of an iPad window
/// (`presentationDetentsFittingContentOnIPad`) is given the height of the note and the topics; it scrolls past that.
/// Phones keep their detents.
private struct MagazineTopicsCardHeight: ViewModifier {
    let contentHeight: CGFloat
    /// The topics aren't in yet: the card keeps about their room, so it doesn't open small and then grow.
    let isReading: Bool
    @Environment(\.sheetIsFittedCard) private var isFittedCard

    /// The navigation bar over the topics, and a little room under them.
    private static let barRoom: CGFloat = 72
    /// A town's usual topics under their note.
    private static let topicsRoom: CGFloat = 480

    func body(content: Content) -> some View {
        content.frame(idealHeight: isFittedCard ? max(320, (isReading ? Self.topicsRoom : contentHeight) + Self.barRoom) : nil)
    }
}
