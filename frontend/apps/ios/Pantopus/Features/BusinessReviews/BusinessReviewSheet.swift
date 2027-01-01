//
//  BusinessReviewSheet.swift
//  Pantopus
//
//  "How was it?" (business Wave C): five stars, a few words if they like, and
//  Post. Opened from a star under a paid card in the chat, from the business's
//  page, or from the notice a day after paying.
//

import SwiftUI

struct BusinessReviewSheet: View {
    @Bindable var model: BusinessReviewModel
    let onPosted: @MainActor (BusinessReviewPostedResponse) -> Void
    /// Closed without posting; a sentence when it can't be posted.
    let onClose: @MainActor (String?) -> Void

    /// How tall the form and the button's bar are, for a card sized to them on an iPad: it grows with the photos.
    @State private var height: CGFloat = 0
    @State private var barHeight: CGFloat = 0
    /// Photos dropped on it are still on their way.
    @State private var isLoadingDrop = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    VStack(alignment: .leading, spacing: Spacing.s1) {
                        Text(model.title)
                            .scaledFont(22, weight: .bold)
                            .foregroundStyle(Theme.Color.appText)
                            .fixedSize(horizontal: false, vertical: true)
                            .accessibilityAddTraits(.isHeader)
                        if let detail = model.ask.detailText {
                            Text(detail)
                                .scaledFont(14)
                                .foregroundStyle(Theme.Color.appTextSecondary)
                        }
                    }
                    ReviewStarPicker(rating: $model.rating, size: 36)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, Spacing.s2)
                        .disabled(model.posted != nil)
                    PantopusTextField(
                        "Anything to add? (optional)",
                        text: $model.comment,
                        placeholder: "What went well, what to know…",
                        identifier: "reviewSheet.comment",
                        axis: .vertical
                    )
                    .disabled(model.posted != nil)
                    ReviewPhotoPicker(model: model)
                    if model.ask.paidCustomer {
                        paidCustomerLine
                    }
                }
                .padding(Spacing.s4)
                .frame(maxWidth: 640)
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
                .frame(maxWidth: .infinity)
            }
            .scrollDismissesKeyboard(.interactively)
            .background(Theme.Color.appBg)
            .navigationTitle("Your review")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button(model.posted == nil ? "Cancel" : "Done", action: leave)
                        .disabled(model.isPosting)
                        .accessibilityIdentifier("reviewSheet.cancel")
                }
            }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                QuoteSendBar(
                    title: model.posted == nil ? "Post review" : model.photos.isEmpty ? "Done" : "Send the photos again",
                    error: model.error,
                    isSending: model.isPosting,
                    isEnabled: model.rating > 0 && !model.isReadingPhotos && !isLoadingDrop,
                    identifier: "reviewSheet"
                ) {
                    Keyboard.close()
                    switch await model.post() {
                    case let .posted(answer): onPosted(answer)
                    case let .closed(message): onClose(message)
                    case .stay: break
                    }
                }
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { barHeight = $0 }
            }
        }
        .interactiveDismissDisabled(model.isPosting || model.posted != nil)
        .acceptsDroppedPhotos(
            limit: max(1, model.photoRoom),
            enabled: model.photoRoom > 0 && !model.isReadingPhotos && !model.isPosting,
            isLoading: $isLoadingDrop
        ) { dropped in
            Task {
                await model.addPhotos(of: dropped.count) {
                    var photos: [ReviewPhoto] = []
                    for photo in dropped {
                        if let photo = await ReviewPhoto(picked: photo.data) { photos.append(photo) }
                    }
                    return photos
                }
            }
        }
        .quoteCardHeight(height + barHeight)
        .presentationDetentsFittingContentOnIPad([.large], dragIndicator: .visible)
        .accessibilityIdentifier("reviewSheet")
        .closesOnEscape(model.posted == nil ? "Cancel" : "Done", enabled: leavesByKey, perform: leave)
    }

    /// A review not posted yet is kept for the next time. Once it is, photos that didn't go with it are kept nowhere else.
    private var leavesByKey: Bool {
        guard !model.isPosting else { return false }
        return model.posted == nil || (model.photos.isEmpty && !model.isReadingPhotos)
    }

    private func leave() {
        if let posted = model.posted { onPosted(posted) } else { onClose(nil) }
    }
}

/// Five stars to tap; VoiceOver swipes up and down to change them.
struct ReviewStarPicker: View {
    @Binding var rating: Int
    var size: CGFloat = 28

    var body: some View {
        HStack(spacing: Spacing.s1) {
            ForEach(1...5, id: \.self) { value in
                Button { rating = value } label: {
                    Icon(
                        value <= rating ? .starFill : .star,
                        size: size,
                        color: value <= rating ? Theme.Color.star : Theme.Color.appBorderStrong
                    )
                    .frame(minWidth: 44, minHeight: 44)
                    .contentShape(Rectangle())
                    .pointerHighlight()
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("reviewSheet.star.\(value)")
            }
        }
        .sensoryFeedback(.selection, trigger: rating)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Stars")
        .accessibilityValue(rating == 0 ? "None yet" : "\(rating) of 5")
        .accessibilityAdjustableAction { direction in
            switch direction {
            case .increment: rating = min(5, rating + 1)
            case .decrement: rating = max(1, rating - 1)
            @unknown default: break
            }
        }
        .accessibilityIdentifier("reviewSheet.stars")
    }
}

private extension BusinessReviewSheet {
    /// On one line, or on two where the text is too big for it.
    var paidCustomerLine: some View {
        let words = Text("shows on your review.")
            .scaledFont(13)
            .foregroundStyle(Theme.Color.appTextSecondary)
        return ViewThatFits(in: .horizontal) {
            HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
                PaidCustomerPill()
                words.fixedSize()
            }
            VStack(alignment: .leading, spacing: Spacing.s1) {
                PaidCustomerPill()
                words.fixedSize(horizontal: false, vertical: true)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Paid customer shows on your review.")
    }
}

/// The green mark on a review from someone who paid the business through Pantopus.
struct PaidCustomerPill: View {
    var text = "Paid customer"

    var body: some View {
        HStack(spacing: Spacing.s1) {
            Icon(.check, size: 11, strokeWidth: 2.6, color: Theme.Color.success)
                .accessibilityHidden(true)
            Text(text)
                .scaledFont(11.5, weight: .semibold)
                .foregroundStyle(Theme.Color.success)
        }
        .padding(.horizontal, Spacing.s2)
        .padding(.vertical, 3)
        .background(Theme.Color.successBg, in: Capsule())
        .fixedSize()
    }
}
