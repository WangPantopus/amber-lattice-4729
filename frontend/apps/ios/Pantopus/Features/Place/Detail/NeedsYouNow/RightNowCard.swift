//
//  RightNowCard.swift
//  Pantopus
//
//  A timely idea on Today, and the one pick at the top of Around you: titled "Right now", because it doesn't need the
//  person. It is drawn as what needs them is, with its two buttons; "Another idea" gives the next. Where its decision
//  stands beside Today the card is lit and its buttons rest: the page beside it has them.
//

import SwiftUI

struct RightNowIdea: Identifiable, Equatable {
    let id: String
    let look: NeedsYouLook
    let title: String
    /// "Ginger bowl at Pier Kitchen, $12.40", then "6-minute walk from work".
    let lines: [String]
    /// Nil where this build opens nothing for it.
    let yes: String?
    let no: String?
    /// Where its facts come from: always shown.
    var source: IdeaDTO.Source?
    /// Where its yes leads outside Pantopus: the button asks which maps app.
    var maps: MapsPlace?
}

struct RightNowCard: View {
    let idea: RightNowIdea
    var heading = "Right now"
    /// Its decision is open beside this page.
    var isOpenBeside = false
    var topSpace: CGFloat = Spacing.s5
    /// A tap on its words.
    var onOpen: (() -> Void)?
    let onYes: () -> Void
    let onNo: () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(heading)
                .scaledFont(17, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
                .padding(.horizontal, 2)
            VStack(alignment: .leading, spacing: 14) {
                HStack(alignment: .top, spacing: 14) {
                    if !typeSize.isAccessibilitySize {
                        RoundedRectangle(cornerRadius: 13, style: .continuous)
                            .fill(idea.look.background)
                            .frame(width: 46, height: 46)
                            .overlay(Icon(idea.look.icon, size: 22, strokeWidth: 2.1, color: idea.look.tint))
                            .accessibilityHidden(true)
                    }
                    VStack(alignment: .leading, spacing: 4) {
                        Text(idea.title)
                            .scaledFont(19, weight: .semibold)
                            .foregroundStyle(Theme.Color.appText)
                        ForEach(isOpenBeside ? Array(idea.lines.prefix(1)) : idea.lines, id: \.self) { line in
                            Text(line)
                                .scaledFont(15)
                                .foregroundStyle(Theme.Color.appTextSecondary)
                        }
                    }
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .contentShape(Rectangle())
                .onTapGesture { if !isOpenBeside { onOpen?() } }
                .accessibilityElement(children: .combine)
                .accessibilityAddTraits(onOpen == nil ? [] : .isButton)
                if let source = idea.source, !isOpenBeside { IdeaSource(source: source) }
                if !isOpenBeside, !acts.isEmpty { NeedsYouActs(acts: acts) }
            }
            .padding(Spacing.s4)
            .background(isOpenBeside ? Theme.Color.primary50 : Theme.Color.appSurface, in: shape)
            .overlay(shape.strokeBorder(isOpenBeside ? Theme.Color.primary600 : Theme.Color.appBorder, lineWidth: isOpenBeside ? 2 : 1))
        }
        .padding(.top, topSpace)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("rightNow.card")
    }

    private var acts: [NeedsYouActLabel] {
        [
            idea.yes.map { NeedsYouActLabel(title: $0, isMain: true, identifier: "rightNow.yes", maps: idea.maps, action: onYes) },
            idea.no.map { NeedsYouActLabel(title: $0, isMain: false, identifier: "rightNow.no", action: onNo) }
        ].compactMap(\.self)
    }

    private var shape: RoundedRectangle {
        RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
    }
}
