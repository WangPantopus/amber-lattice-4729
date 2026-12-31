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
    /// In the window over the map (`ReinventedKeptWindow`), not in a page of its own.
    var inWindow = false
    var laid: ReinventedPostWindowHost.Layout?
    /// The page's width, read only where a big screen is possible.
    @State private var width: CGFloat = 0
    @Environment(\.dynamicTypeSize) private var textSize

    var body: some View {
        Group {
            if inWindow { ReinventedKeptWindow(moment: moment, laid: laid) { beside } } else { page }
        }
        .background(Theme.Color.appBg)
        // In the window over the map Esc is the window's.
        .closesOnEscape(enabled: !inWindow, perform: onClose)
        .accessibilityIdentifier("reinventedPulse.keptItem")
    }

    /// One column, as on a phone; the picture beside the rest where the page has the room (the open Duo upright).
    private var page: some View {
        let size = ReinventedKeptPicture.size(of: moment, inPage: width, textSize: textSize)
        return ScrollView {
            Group {
                if let size {
                    HStack(alignment: .top, spacing: WideLayout.gap) {
                        picture.frame(width: size.width, height: size.height)
                        VStack(alignment: .leading, spacing: Spacing.s3) { beside }
                            .frame(maxWidth: .infinity, minHeight: size.height, alignment: .leading)
                    }
                } else {
                    VStack(alignment: .leading, spacing: Spacing.s3) {
                        tag
                        picture
                            .frame(maxWidth: .infinity)
                            .frame(height: WideLayout.isBigScreen ? ReinventedKeptPicture.height(across: width) : 420)
                        who
                        words
                        close
                    }
                }
            }
            .padding(Spacing.s4)
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { if WideLayout.mayBeBigScreen { width = $0 } }
    }

    /// Whole on a big screen; on a phone as it was.
    private var picture: some View {
        Group {
            if WideLayout.isBigScreen {
                ReinventedKeptPicture(moment: moment).accessibilityHidden(moment.kind != .text)
            } else {
                ReinventedAtlasPicture(moment: moment, large: true).accessibilityHidden(true)
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
    }

    /// What stands beside the picture, or under it in the window.
    @ViewBuilder private var beside: some View {
        tag
        who
        words
        Spacer(minLength: 0)
        close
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

/// A kept Moment's picture on a big screen, as it was while it was up: the card of words, or the photo whole (one wider than
/// tall is never cut to fill) on the colours the viewer lays it on. A card's words are only on it.
struct ReinventedKeptPicture: View {
    let moment: MomentDTO

    var body: some View {
        if moment.kind == .text {
            MomentsTextCard(text: moment.text ?? "", background: moment.background)
        } else {
            ground.overlay {
                CachedAsyncImage(
                    url: moment.kind == .video ? moment.poster ?? moment.media : moment.media,
                    keepsOnDisk: false,
                    maxPixelSize: 1600
                ) { phase in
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

    /// Black where the Moment carries no colours.
    private var ground: LinearGradient {
        let sent = moment.layers.backdrop
        let colors = [sent?.top, sent?.bottom].map { $0.flatMap(MomentSwatchLayer.color) ?? Color.black }
        return LinearGradient(colors: colors, startPoint: .top, endPoint: .bottom)
    }

    /// At 9:16 beside its words, as large as a column of 260 pt for them leaves of a page this wide (the open Duo upright); nil
    /// on phones, in a narrower page and at accessibility text sizes: it is over them.
    static func size(of moment: MomentDTO, inPage width: CGFloat, textSize: DynamicTypeSize) -> CGSize? {
        guard WideLayout.isBigScreen, !textSize.isAccessibilitySize else { return nil }
        let room = min(width - 2 * Spacing.s4 - WideLayout.gap - 260, 360)
        // A card of words is beside them only where it is as wide as on a phone.
        guard room >= (moment.kind == .text ? 340 : 220) else { return nil }
        return CGSize(width: room, height: (room * 16 / 9).rounded(.down))
    }

    /// Over its words in a page this wide: 9:16, up to 460 pt.
    static func height(across width: CGFloat) -> CGFloat {
        min(max(width - 2 * Spacing.s4, 220) * 16 / 9, 460)
    }
}

/// A kept Moment in the window over the map: its picture where a Moment that is still up has its card, the rest where that has
/// its column (`ReinventedPostWindowHost.keptLayout`). In one half of the open Duo (no `laid`) one column, all of it in view: the
/// picture has what the rest leaves it.
struct ReinventedKeptWindow<Beside: View>: View {
    let moment: MomentDTO
    let laid: ReinventedPostWindowHost.Layout?
    @ViewBuilder let beside: Beside

    var body: some View {
        if let laid {
            let stack = laid.beside ? AnyLayout(HStackLayout(spacing: 0)) : AnyLayout(VStackLayout(spacing: 0))
            stack {
                picture.frame(width: laid.card.width, height: laid.card.height)
                ScrollView {
                    VStack(alignment: .leading, spacing: Spacing.s3) { beside }
                        .padding(Spacing.s4)
                        .frame(maxWidth: .infinity, minHeight: laid.beside ? laid.card.height : laid.column, alignment: .leading)
                }
                .scrollBounceBehavior(.basedOnSize)
            }
        } else {
            GeometryReader { window in
                ScrollView {
                    VStack(alignment: .leading, spacing: Spacing.s3) {
                        picture
                            .frame(maxWidth: .infinity, minHeight: 200, idealHeight: 200, maxHeight: .infinity)
                            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                            .layoutPriority(1)
                        beside
                    }
                    .padding(Spacing.s4)
                    .frame(minHeight: window.size.height)
                }
                .scrollBounceBehavior(.basedOnSize)
            }
        }
    }

    /// A card's words are only on it.
    private var picture: some View {
        ReinventedKeptPicture(moment: moment).accessibilityHidden(moment.kind != .text)
    }
}
