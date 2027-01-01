//
//  NeedsYouNowCard.swift
//  Pantopus
//
//  "Needs you" on Today while `taken_care_of` is on (`docs/product/autopilot-v2/07-ui-design-spec.md`, section 4): the
//  one thing that leads, large, and the rest behind one line. "You're all set." is said only when every source has
//  answered; when one couldn't be read the card says that instead. Where Today has two columns there is room for a few
//  of the others under it, so less waits behind the line.
//

import SwiftUI

struct NeedsYouNowCard: View {
    let model: NeedsYouNowModel
    /// The space above: none where it starts its column.
    var topSpace: CGFloat = Spacing.s5
    /// "You're all set." where nothing needs them. Not on a first visit: nobody asked yet.
    var saysAllSet = true
    let onOpen: (NeedsYouThing) -> Void
    let onAct: (NeedsYouThing, NeedsYouAct) -> Void
    let onShowAll: () -> Void
    @Environment(\.placeColumnsSplit) private var twoColumns
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// The one whose buttons stand under its row.
    @State private var unfolded: String?

    /// How many of the others stand under the one that leads where Today has two columns.
    private static let besideRows = 3

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            if let lead = model.lead {
                heading
                waiting(lead)
            } else if let idea = model.idea {
                TodayIdeaCard(idea: idea) { model.notToday() }
            } else if let quiet = model.quiet {
                if saysAllSet { NeedsYouQuietCard(words: quiet) }
            } else if let problem = model.problem {
                heading
                NeedsYouUnreadCard(words: problem, isTrying: model.isReading) { Task { await model.load(.shown) } }
            } else if let elsewhere = model.elsewhere {
                heading
                NeedsYouElsewhereCard(words: elsewhere)
            } else if model.isWaitingForAnswer {
                NeedsYouSkeleton()
            }
        }
        .padding(.top, topSpace)
        .animation(reduceMotion ? nil : .snappy(duration: 0.28), value: model.lead?.id)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("needsYou.card")
    }

    private var heading: some View {
        Text(NeedsYouSentences.title)
            .scaledFont(17, weight: .semibold)
            .foregroundStyle(Theme.Color.appText)
            .accessibilityAddTraits(.isHeader)
            .padding(.horizontal, 2)
            .padding(.bottom, 10)
    }

    private func waiting(_ lead: NeedsYouThing) -> some View {
        let beside = twoColumns ? Array(model.others.prefix(Self.besideRows)) : []
        return PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            NeedsYouLead(
                thing: lead,
                busyAct: model.busyAct(of: lead),
                canSend: NetworkMonitor.shared.isOnline,
                onOpen: { onOpen(lead) },
                onAct: { onAct(lead, $0) }
            )
            .id(lead.id)
            .transition(.opacity)
            ForEach(beside) { thing in
                if thing.id == beside.first?.id { PlaceRowDivider() } else { TakenCareDivider() }
                NeedsYouRow(thing: thing, unfolding: model.unfolding(thing, in: $unfolded, onAct: onAct)) { onOpen(thing) }
            }
            if let line = model.moreLine(shownBelow: beside.count) {
                PlaceRowDivider()
                moreLine(line)
            }
            if model.isMissingSome {
                PlaceRowDivider()
                NeedsYouMissingSome(model: model)
            }
        }
    }

    /// "2 more, next by 7:40", in the server's words.
    private func moreLine(_ words: String) -> some View {
        Button(action: onShowAll) {
            HStack(spacing: Spacing.s3) {
                Text(words)
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Icon(.chevronRight, size: 16, strokeWidth: 2.25, color: Theme.Color.appTextMuted)
                    .accessibilityHidden(true)
            }
            .padding(.vertical, Spacing.s3)
            .frame(minHeight: 48)
            .contentShape(Rectangle())
            .pointerTextRowHover()
        }
        .buttonStyle(.plain)
        .accessibilityHint("Shows everything that needs you.")
        .accessibilityIdentifier("needsYou.more")
    }
}

/// What waits can't be opened in this app: one line says where it can.
struct NeedsYouElsewhereCard: View {
    let words: String

    var body: some View {
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            Text(words)
                .scaledFont(16)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.vertical, Spacing.s4)
        }
        .accessibilityIdentifier("needsYou.elsewhere")
    }
}

/// Nothing waits, and everything has answered.
struct NeedsYouQuietCard: View {
    let words: NeedsYouAnswer.Words
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            HStack(spacing: 14) {
                if !typeSize.isAccessibilitySize {
                    Circle()
                        .fill(Theme.Color.successBg)
                        .overlay(Circle().strokeBorder(Theme.Color.successLight, lineWidth: 1))
                        .frame(width: 46, height: 46)
                        .overlay(Icon(.check, size: 21, strokeWidth: 2.4, color: Theme.Color.success))
                        .accessibilityHidden(true)
                }
                VStack(alignment: .leading, spacing: 3) {
                    Text(words.title)
                        .scaledFont(19, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                    if let line = words.line {
                        Text(line)
                            .scaledFont(15)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                }
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(.vertical, Spacing.s4)
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("needsYou.quiet")
    }
}

/// "We couldn't check everything.", small, with "Try again": under what could be read, on Today and on the page.
struct NeedsYouMissingSome: View {
    let model: NeedsYouNowModel

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
            Text(NeedsYouSentences.notEverything)
                .scaledFont(14)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
            Button { Task { await model.load(.shown) } } label: {
                Text(NeedsYouSentences.tryAgain)
                    .scaledFont(14, weight: .semibold)
                    .foregroundStyle(Theme.Color.primaryInk)
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                    .pointerHighlightsWords()
            }
            .buttonStyle(.plain)
            .disabled(model.isReading)
            .accessibilityIdentifier("needsYou.tryAgain")
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("needsYou.partial")
    }
}

/// Something couldn't be read: never "You're all set".
struct NeedsYouUnreadCard: View {
    let words: NeedsYouAnswer.Words
    let isTrying: Bool
    let onTryAgain: () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 14))
            : AnyLayout(HStackLayout(alignment: .center, spacing: 14))
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            layout {
                VStack(alignment: .leading, spacing: 4) {
                    Text(words.title)
                        .scaledFont(17, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                    if let line = words.line {
                        Text(line)
                            .scaledFont(14)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                }
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                Button(action: onTryAgain) {
                    Text(NeedsYouSentences.tryAgain)
                        .scaledFont(15, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                        .opacity(isTrying ? 0 : 1)
                        .overlay { if isTrying { ProgressView().controlSize(.small) } }
                        .padding(.horizontal, Spacing.s4)
                        .padding(.vertical, 10)
                        .frame(maxWidth: typeSize.isAccessibilitySize ? .infinity : nil, minHeight: 44)
                        .background(Theme.Color.appHover, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                        .pointerLift(cornerRadius: Radii.lg)
                }
                .buttonStyle(.plain)
                .disabled(isTrying)
                .accessibilityIdentifier("needsYou.tryAgain")
            }
            .padding(.vertical, Spacing.s4)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("needsYou.unread")
    }
}

/// The card's shape before the first answer.
struct NeedsYouSkeleton: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Shimmer(width: 92, height: 17, cornerRadius: Radii.sm)
                .padding(.horizontal, 2)
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                VStack(spacing: 14) {
                    HStack(spacing: 14) {
                        Shimmer(width: 46, height: 46, cornerRadius: 13)
                        VStack(alignment: .leading, spacing: Spacing.s2) {
                            Shimmer(height: 17, cornerRadius: Radii.sm).frame(maxWidth: 200)
                            Shimmer(height: 13, cornerRadius: Radii.sm).frame(maxWidth: 140)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    HStack(spacing: 10) {
                        Shimmer(height: 48, cornerRadius: Radii.lg)
                        Shimmer(height: 48, cornerRadius: Radii.lg)
                    }
                }
                .padding(.vertical, Spacing.s4)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Loading what needs you")
        .accessibilityIdentifier("needsYou.loading")
    }
}

/// "Pantopus is taking care of 3 things": one line under "Needs you", there only while there is something.
struct TakingCareLine: View {
    let words: String
    let isPaused: Bool
    let onOpen: () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        Button(action: onOpen) {
            HStack(spacing: Spacing.s3) {
                if !typeSize.isAccessibilitySize {
                    Icon(isPaused ? .pause : .sparkles, size: 18, color: isPaused ? Theme.Color.appTextSecondary : Theme.Color.magicInk)
                        .accessibilityHidden(true)
                }
                Text(words)
                    .scaledFont(15, weight: .medium)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Icon(.chevronRight, size: 16, strokeWidth: 2.25, color: Theme.Color.appTextMuted)
                    .accessibilityHidden(true)
            }
            .padding(.horizontal, Spacing.s1)
            .frame(minHeight: 48)
            .contentShape(Rectangle())
            .pointerTextRowHover()
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("today.takingCare")
    }
}
