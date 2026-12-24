//
//  RegularThingView.swift
//  Pantopus
//
//  The page of one regular thing: the sentence with the words to tap, the next time with "Skip tomorrow", Pause and Stop
//  for good, and what happened lately. It stands beside "Taken care of" on a big screen, over it on a phone.
//

import SwiftUI

struct RegularThingView: View {
    let thing: RegularThing
    let onBack: () -> Void
    let onTap: (RegularThingTap) -> Void

    var body: some View {
        VStack(spacing: Spacing.s0) {
            TakenCareTopBar(title: thing.title, onBack: onBack)
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    PlaceGroupSurface(horizontalPadding: 18) {
                        VStack(alignment: .leading, spacing: Spacing.s3) {
                            EditableSentence(pieces: thing.sentence) { onTap(.change($0)) }
                            Text("Tap a blue word to change it.")
                                .scaledFont(14)
                                .foregroundStyle(Theme.Color.appTextSecondary)
                        }
                        .padding(.vertical, 18)
                    }
                    next
                    buttons
                    if !thing.lately.isEmpty { lately }
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.top, Spacing.s1)
                .padding(.bottom, Spacing.s10)
            }
        }
        .background(Theme.Color.appBg)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("regularThing.screen")
    }

    private var next: some View {
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            VStack(alignment: .leading, spacing: Spacing.s1) {
                Text(thing.next)
                    .scaledFont(16, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                Text(thing.nextLine)
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                if let skip = thing.skip {
                    NeedsYouActs(acts: [NeedsYouActLabel(title: skip, isMain: false, identifier: "regularThing.skip") { onTap(.skip) }])
                        .padding(.top, Spacing.s2)
                }
            }
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.vertical, 14)
        }
    }

    private var buttons: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 10) { pauseAndStop(fixed: true) }
            VStack(spacing: 10) { pauseAndStop(fixed: false) }
        }
    }

    @ViewBuilder
    private func pauseAndStop(fixed: Bool) -> some View {
        TakenCareWideButton(title: thing.isOn ? "Pause" : "Turn on", identifier: "regularThing.pause") { onTap(.pause) }
            .frame(minWidth: fixed ? 150 : nil)
        TakenCareWideButton(title: "Stop for good", identifier: "regularThing.stop") { onTap(.stop) }
            .frame(minWidth: fixed ? 150 : nil)
    }

    private var lately: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(TakenCareSentences.lately)
                .scaledFont(18, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
                .padding(.horizontal, 2)
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                ForEach(thing.lately) { time in
                    if time.id != thing.lately.first?.id { PlaceRowDivider() }
                    Button { onTap(.open(time.id)) } label: {
                        HStack(spacing: Spacing.s3) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(time.title)
                                    .scaledFont(15, weight: .semibold)
                                    .foregroundStyle(Theme.Color.appText)
                                Text(time.line)
                                    .scaledFont(14)
                                    .foregroundStyle(Theme.Color.appTextSecondary)
                            }
                            .fixedSize(horizontal: false, vertical: true)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            if time.opens {
                                Icon(.chevronRight, size: 16, strokeWidth: 2.25, color: Theme.Color.appTextMuted)
                                    .accessibilityHidden(true)
                            }
                        }
                        .padding(.vertical, Spacing.s3)
                        .frame(minHeight: 48)
                        .contentShape(Rectangle())
                        .pointerTextRowHover()
                    }
                    .buttonStyle(.plain)
                    .disabled(!time.opens)
                    .accessibilityElement(children: .combine)
                    .accessibilityIdentifier("regularThing.time")
                }
            }
        }
        .padding(.top, Spacing.s1)
    }
}

/// A sentence whose words can be tapped. It wraps as text does, at every size, and VoiceOver finds each word as a link.
struct EditableSentence: View {
    let pieces: [RegularThing.Piece]
    let onChange: (String) -> Void

    private static let scheme = "pantopus-change"

    var body: some View {
        Text(words)
            .scaledFont(20)
            .lineSpacing(9)
            .foregroundStyle(Theme.Color.appText)
            .tint(Theme.Color.primaryInk)
            .fixedSize(horizontal: false, vertical: true)
            .environment(\.openURL, OpenURLAction { url in
                guard url.scheme == Self.scheme, let id = url.host() else { return .systemAction }
                onChange(id)
                return .handled
            })
            .accessibilityIdentifier("regularThing.sentence")
    }

    private var words: AttributedString {
        pieces.reduce(into: AttributedString()) { sentence, piece in
            var part = AttributedString(piece.words)
            if let change = piece.changes {
                part.link = URL(string: "\(Self.scheme)://\(change)")
                part.font = .system(size: scaledSize, weight: .bold)
                part.underlineStyle = .single
            }
            sentence += part
        }
    }

    @ScaledMetric(relativeTo: .title3) private var scaledSize: CGFloat = 20
}
