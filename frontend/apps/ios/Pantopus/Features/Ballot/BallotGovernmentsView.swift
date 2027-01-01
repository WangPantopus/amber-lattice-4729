//
//  BallotGovernmentsView.swift
//  Pantopus
//
//  The governments view (Board: The peel, with the proposed board "P0:
//  governments view"). The progress bar, the address with Skip, the
//  stack at the peel's geometry, then the story: each government lifts,
//  takes the green highlight and shows its caption for 1.2 s, ending on
//  the finished frame — "Your address" over the serif count, the names,
//  and Done over the boundary source. The middle scrolls on a short
//  screen; Done stays 24 above the bottom, as on the board.
//
//  P0 captions carry the overline and the name only: the board's third
//  line says what each government decides this year, which needs contest
//  data (P1). The story plays once and holds the finished frame; Skip
//  jumps there, and Reduce Motion starts there.
//
//  On an iPad and the open iPhone Duo the drawing stands beside its words,
//  over a list of the governments that lights up with the layers.
//

import SwiftUI

struct BallotGovernmentsView: View {
    let governments: BallotGovernments
    let address: String
    let onClose: () -> Void
    /// False shows the finished frame (the still board).
    var animate = true

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var started = Date.now
    @State private var finished = false

    /// The design system's serif ("ceremonial letter") face, 30/34 bold.
    private static let titleFont = Font.system(size: 30, weight: .bold, design: .serif)

    /// The finished frame shows scrolled to its end, so a short screen never
    /// cuts off the last sentence. Only the drawing over its words is scrolled:
    /// beside them, the title is at the top.
    private static let middleID = "ballot.governments.middle"

    /// The narrowest sheet with the drawing beside its words: twice the drawing (321 pt).
    private static let besideWidth: CGFloat = 644

    private var story: BallotStory {
        BallotStory(steps: min(governments.items.count, BallotStackGeometry.layers(for: governments.count)))
    }

    private var playing: Bool {
        animate && !reduceMotion && !finished && story.steps > 0
    }

    private var countText: String {
        governments.countIsMinimum ? "at least \(governments.count)" : "\(governments.count)"
    }

    /// "Government 2 of at least 5" — a P0 count is a minimum.
    static func overline(_ k: Int, of total: Int, minimum: Bool) -> String {
        "Government \(k) of \(minimum ? "at least " : "")\(total)"
    }

    var body: some View {
        TimelineView(.animation(paused: !playing)) { context in
            frame(at: playing ? context.date.timeIntervalSince(started) : .infinity)
        }
        .background(Theme.Color.appSurface)
        .closesOnEscape(perform: onClose)
        .onAppear { started = .now }
        .task(id: playing) {
            guard playing else { return }
            try? await Task.sleep(for: .seconds(story.duration))
            // Skip or dismissal cancels the wait.
            if !Task.isCancelled { finished = true }
        }
    }

    private func frame(at t: Double) -> some View {
        VStack(spacing: Spacing.s0) {
            header(bar: story.bar(at: t))
            ScrollViewReader { proxy in
                ScrollView {
                    if WideLayout.mayBeBigScreen {
                        ViewThatFits(in: .horizontal) {
                            if WideLayout.isBigScreen, !dynamicTypeSize.isAccessibilitySize {
                                stackBesideWords(at: t)
                            }
                            stackOverWords(at: t)
                        }
                    } else {
                        stackOverWords(at: t)
                    }
                }
                .scrollBounceBehavior(.basedOnSize)
                .modifier(CentersShortContentOnBigScreen())
                .onAppear {
                    if !playing { proxy.scrollTo(Self.middleID, anchor: .bottom) }
                }
                .onChange(of: playing) { _, isPlaying in
                    guard !isPlaying else { return }
                    withAnimation(reduceMotion ? nil : .easeOut(duration: 0.3)) {
                        proxy.scrollTo(Self.middleID, anchor: .bottom)
                    }
                }
            }
            VStack(spacing: Spacing.s2) {
                BallotPrimaryButton(label: "Done", height: 50, fontSize: 16, action: onClose)
                    .accessibilityIdentifier("ballot.governments.done")
                    .padBottomActionWidth()
                Text(governments.sourceLine)
                    .font(Theme.Font.caption)
                    .foregroundStyle(Theme.Color.appTextMuted)
                    .multilineTextAlignment(.center)
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.top, Spacing.s6)
            .padding(.bottom, Spacing.s6)
        }
    }

    private func stackOverWords(at t: Double) -> some View {
        VStack(spacing: Spacing.s0) {
            BallotStackView(count: governments.count, story: playing ? story : nil, time: t)
            captions(at: t)
        }
        .id(Self.middleID)
    }

    /// Half the sheet each, so the open Duo's fold is between them. The names take the place of the sentence that
    /// lists them.
    private func stackBesideWords(at t: Double) -> some View {
        HStack(alignment: .center, spacing: Spacing.s0) {
            BallotStackView(count: governments.count, story: playing ? story : nil, time: t)
            VStack(alignment: .leading, spacing: Spacing.s4) {
                captions(at: t, listsNames: true)
                names(at: t)
                Text(governments.caveat)
                    .font(.system(size: 15))
                    .lineSpacing(4)
                    .foregroundStyle(Theme.Color.appTextStrong)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.horizontal, Spacing.s4)
            }
            .frame(maxWidth: .infinity)
        }
        .padding(.vertical, Spacing.s4)
        // The width it asks for; it takes the sheet's.
        .frame(minWidth: Self.besideWidth, idealWidth: Self.besideWidth, maxWidth: .infinity)
    }

    /// The governments in the drawing's order, the nearest on top: each lights up while its layer lifts.
    private func names(at t: Double) -> some View {
        VStack(spacing: Spacing.s2) {
            ForEach(governments.items.indices.reversed(), id: \.self) { k in
                let lit = playing && k < story.steps ? story.presence(k, at: t) : 0
                Text(governments.items[k].name)
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.vertical, Spacing.s2)
                    .padding(.horizontal, Spacing.s3)
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    .background {
                        RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                            .fill(Theme.Color.homeBg)
                            .opacity(lit)
                    }
                    .overlay {
                        RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                            .stroke(Theme.Color.appBorder, lineWidth: 1)
                    }
                    .overlay {
                        RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                            .stroke(Theme.Color.home, lineWidth: 2)
                            .opacity(lit)
                    }
            }
        }
        .padding(.horizontal, Spacing.s4)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("ballot.governments.names")
    }

    private func header(bar: Double) -> some View {
        VStack(spacing: Spacing.s3) {
            Capsule()
                .fill(Theme.Color.appBorder)
                .overlay(alignment: .leading) {
                    Capsule()
                        .fill(Theme.Color.appText)
                        .scaleEffect(x: bar, anchor: .leading)
                }
                .clipShape(Capsule())
                .frame(height: 4)
            HStack {
                Text(address)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .lineLimit(1)
                Spacer(minLength: Spacing.s2)
                Button(action: playing ? { finished = true } : onClose) {
                    Text(playing ? "Skip" : "Close")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(Theme.Color.primaryInk)
                        .padding(.vertical, 10)
                        .padding(.leading, Spacing.s3)
                        .pointerHighlight(cornerRadius: Radii.md)
                        .mailTapReach(horizontal: Spacing.s1, vertical: Spacing.s1)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("ballot.governments.close")
            }
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.top, Spacing.s4)
    }

    /// `listsNames`: the names are listed under the caption, which then leaves out the sentence that says them.
    private func captions(at t: Double, listsNames: Bool = false) -> some View {
        ZStack(alignment: .topLeading) {
            finishedCaption(saysNames: !listsNames)
                .opacity(story.presence(story.steps, at: t))
                .offset(y: story.captionOffset(story.steps, at: t))
            if playing {
                ForEach(0..<story.steps, id: \.self) { k in
                    stepCaption(k)
                        .opacity(story.presence(k, at: t))
                        .offset(y: story.captionOffset(k, at: t))
                        .accessibilityHidden(true)
                }
            }
        }
        .padding(.horizontal, Spacing.s4)
    }

    private func stepCaption(_ k: Int) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(Self.overline(k + 1, of: governments.count, minimum: governments.countIsMinimum))
                .textCase(.uppercase)
                .font(.system(size: 11, weight: .semibold))
                .kerning(0.77)
                .foregroundStyle(Theme.Color.home)
            Text(governments.items[k].name)
                .font(.system(size: 24, weight: .bold))
                .kerning(-0.36)
                .foregroundStyle(Theme.Color.appText)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func finishedCaption(saysNames: Bool) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Your address")
                .textCase(.uppercase)
                .font(.system(size: 11, weight: .semibold))
                .kerning(0.77)
                .foregroundStyle(Theme.Color.home)
            Text("You are standing in \(countText) governments.")
                .font(Self.titleFont)
                .kerning(-0.45)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            if saysNames {
                Text("\(governments.summary) \(governments.caveat)")
                    .font(.system(size: 15))
                    .lineSpacing(4)
                    .foregroundStyle(Theme.Color.appTextStrong)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// Content shorter than its scroll view stands in the middle of it on a big screen (a page-sized sheet is taller than
/// the drawing); phones keep it at the top.
private struct CentersShortContentOnBigScreen: ViewModifier {
    func body(content: Content) -> some View {
        if #available(iOS 18.0, *) {
            content.defaultScrollAnchor(WideLayout.isBigScreen ? .center : nil, for: .alignment)
        } else {
            content
        }
    }
}
