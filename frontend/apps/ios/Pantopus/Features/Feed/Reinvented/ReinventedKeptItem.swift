//
//  ReinventedKeptItem.swift
//  Pantopus
//
//  "Pulse, reinvented": a kept Moment that has ended for everyone, opened from its row in the list or its pin on the map
//  (LEAD-9, 11-28 13:3x: a kept Moment's tap never lands on an ended-Moment screen). The viewer plays only what is live and
//  the single-Moment read answers 410 once a Moment ends, kept or not; a kept one is a post that stays, so it opens as its
//  row shows it, bigger: its picture or card, who and where, when it was posted, its words, "Kept · stays".
//

import SwiftUI

struct ReinventedKeptItem: View {
    let moment: MomentDTO
    let onClose: () -> Void
    /// Who posted it opens their profile; nil leaves it plain.
    var onAuthor: (() -> Void)?
    /// In the window over the map on an iPad (`ReinventedPostWindowHost.keptLayout`), where the picture stands beside the
    /// rest, or over it; nil in one scrolling column.
    var laid: ReinventedPostWindowHost.Layout?

    var body: some View {
        Group {
            if let laid { window(laid) } else { page }
        }
        .background(Theme.Color.appBg)
        .accessibilityIdentifier("reinventedPulse.keptItem")
    }

    private var page: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                tag
                ReinventedAtlasPicture(moment: moment, large: true)
                    .frame(maxWidth: .infinity)
                    .frame(height: 420)
                    .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                    .accessibilityHidden(true)
                who
                words
                close
            }
            .padding(Spacing.s4)
        }
    }

    /// The picture where a Moment that is still up has its card, the rest where that has its column.
    private func window(_ laid: ReinventedPostWindowHost.Layout) -> some View {
        let stack = laid.beside ? AnyLayout(HStackLayout(spacing: 0)) : AnyLayout(VStackLayout(spacing: 0))
        return stack {
            picture
                .frame(width: laid.card.width, height: laid.card.height)
                // A card's words are only on it.
                .accessibilityHidden(moment.kind != .text)
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    tag
                    who
                    words
                    Spacer(minLength: 0)
                    close
                }
                .padding(Spacing.s4)
                .frame(maxWidth: .infinity, minHeight: laid.beside ? laid.card.height : laid.column, alignment: .leading)
            }
            .scrollBounceBehavior(.basedOnSize)
        }
    }

    /// As it was while it was up: the card of words, or the photo whole (one wider than tall is never cut to fill).
    @ViewBuilder private var picture: some View {
        if moment.kind == .text {
            MomentsTextCard(text: moment.text ?? "", background: moment.background)
        } else {
            Color.black.overlay {
                AsyncImage(url: moment.kind == .video ? moment.poster ?? moment.media : moment.media) { phase in
                    if let image = phase.image {
                        image.resizable().scaledToFit()
                    } else if phase.error == nil {
                        ProgressView().tint(Color.white)
                    } else {
                        Icon(.alertCircle, size: 32, color: Theme.Color.appTextMuted)
                    }
                }
            }
        }
    }

    private var tag: some View {
        Text(moment.together.retake?.tag ?? moment.together.convergence?.tag ?? moment.together.pinboard?.tag ?? "Kept · stays")
            .pulseFont(12.5, weight: .bold)
            .foregroundStyle(Theme.Color.primaryTint)
    }

    private var who: some View {
        ReinventedMomentAuthor(moment: moment, onAuthor: onAuthor) {
            HStack(spacing: Spacing.s2) {
                MomentAvatar(author: moment.author, size: 28)
                VStack(alignment: .leading, spacing: 1) {
                    Text(moment.author.name)
                        .pulseFont(15, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                        .lineLimit(1)
                    Text(when)
                        .pulseFont(12)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .lineLimit(1)
                }
            }
        }
    }

    @ViewBuilder private var words: some View {
        if let caption = moment.caption, !caption.isEmpty {
            Text(caption)
                .pulseFont(15)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private var close: some View {
        Button("Close", action: onClose)
            .buttonStyle(.bordered)
            .frame(minHeight: 44)
            .accessibilityIdentifier("reinventedPulse.keptItem.close")
    }

    /// "Thursday · 3:10 PM · Camas": the day and time it was posted, and where.
    private var when: String {
        [
            ReinventedAtlasModel.dayWords(moment.createdAtDate),
            ReinventedAtlasModel.timeWords(moment.createdAtDate),
            moment.placeLabel
        ]
        .filter { !$0.isEmpty }
        .joined(separator: " · ")
    }
}
