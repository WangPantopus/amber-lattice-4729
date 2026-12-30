//
//  ShopWatchesSheet.swift
//  Pantopus
//
//  "Your watches": every shop watch of the person, with a pause, a longer time and an end for each, and a pause for all. And the
//  row each has there and in its item's sheet. Only they ever see them.
//

import SwiftUI

@MainActor
struct ShopWatchesSheet: View {
    let watches: ShopWatches
    /// Opens the page a watch is about, once this has closed.
    let onOpen: @MainActor (String) -> Void
    @State private var height: CGFloat = 0
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView {
                content
                    .padding(Spacing.s4)
                    .frame(maxWidth: 640)
                    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
                    .frame(maxWidth: .infinity)
            }
            .background(Theme.Color.appBg)
            .navigationTitle("Your watches")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Done") { dismiss() }
                        .accessibilityIdentifier("watches.done")
                }
            }
        }
        .quoteCardHeight(height)
        .presentationDetentsFittingContentOnIPad([.medium, .large], dragIndicator: .visible)
        .closesOnEscape("Done") { dismiss() }
        .task { await watches.read() }
        .accessibilityIdentifier("watches")
    }

    private var content: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            Text("Only you see them. We don\u{2019}t send any during your quiet hours.")
                .scaledFont(13)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
            if let list = watches.list {
                if list.watches.isEmpty {
                    Text(
                        "You\u{2019}re not watching for anything. Search for something to buy, or open an item, and choose "
                            + "\u{201C}Watch\u{201D}."
                    )
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("watches.none")
                } else {
                    part("Watching", list.watches.filter { !$0.isOver }, taken: list)
                    part("Over", list.watches.filter(\.isOver))
                }
            } else if watches.isUnread {
                ErrorState(message: "We couldn\u{2019}t load your watches.") { await watches.read() }
            } else {
                ForEach(0..<3, id: \.self) { _ in Shimmer(height: 72, cornerRadius: Radii.lg) }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder private func part(_ title: String, _ some: [ShopWatchDTO], taken: ShopWatchListDTO? = nil) -> some View {
        if !some.isEmpty {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                Text(title)
                    .scaledFont(15, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityAddTraits(.isHeader)
                if let taken {
                    Text("\(taken.placesTaken) of \(taken.places) places used. A paused watch keeps its place.")
                        .scaledFont(12.5)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                    if some.count > 1 { forAll(some) }
                }
                VStack(spacing: Spacing.s0) {
                    ForEach(some) { watch in
                        if watch.id != some.first?.id { Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1) }
                        ShopWatchRow(watch: watch, watches: watches, onOpen: onOpen)
                    }
                }
                .padding(.horizontal, Spacing.s3)
                .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
            }
        }
    }

    private func forAll(_ on: [ShopWatchDTO]) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            HStack(spacing: Spacing.s5) {
                if on.contains(where: { !$0.isPaused }) {
                    ShopWatchButton(title: "Pause all", isBusy: watches.busy != nil) { await watches.pauseAll(true) }
                        .accessibilityIdentifier("watches.pauseAll")
                }
                if on.contains(where: \.isPaused) {
                    ShopWatchButton(title: "Go on with all", isBusy: watches.busy != nil) { await watches.pauseAll(false) }
                        .accessibilityIdentifier("watches.goOnAll")
                }
            }
            ShopWatchProblem(watches: watches, about: ShopWatches.all)
        }
    }
}

/// One watch and what can be done with it.
@MainActor
struct ShopWatchRow: View {
    let watch: ShopWatchDTO
    let watches: ShopWatches
    /// Opens its item; nil in that item's own sheet, where the name is said already.
    var onOpen: (@MainActor (String) -> Void)?

    private var isNamed: Bool {
        onOpen != nil
    }

    private var title: String {
        watch.kind == "words" ? "\u{201C}\(watch.title)\u{201D}" : watch.title
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            name
            Text(watch.about(named: isNamed))
                .scaledFont(isNamed ? 12.5 : 14, weight: isNamed ? .regular : .semibold)
                .foregroundStyle(isNamed ? Theme.Color.appTextSecondary : Theme.Color.appText)
            Text(watch.stateWords)
                .scaledFont(12.5)
                .foregroundStyle(Theme.Color.appTextSecondary)
            // One under the other where the words are large.
            ViewThatFits(in: .horizontal) {
                HStack(spacing: Spacing.s5) { buttons }
                VStack(alignment: .leading, spacing: Spacing.s0) { buttons }
            }
            ShopWatchProblem(watches: watches, about: watch.id)
        }
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.vertical, Spacing.s3)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("watch.\(watch.id)")
    }

    @ViewBuilder private var name: some View {
        if let onOpen, let link = watch.link, watch.kind != "words" {
            Button { onOpen(link) } label: {
                Text(title)
                    .scaledFont(14, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .multilineTextAlignment(.leading)
                    .hitArea(horizontal: 6, vertical: 12)
            }
            .buttonStyle(.plain)
            .accessibilityHint("Opens the item")
        } else if isNamed {
            Text(title)
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
        }
    }

    @ViewBuilder private var buttons: some View {
        let isBusy = watches.busy != nil
        let about = isNamed ? " \(title)" : ""
        if !watch.isOver {
            ShopWatchButton(title: watch.isPaused ? "Go on" : "Pause", about: about, isBusy: isBusy) {
                await watches.pause(watch, !watch.isPaused)
            }
        }
        if watch.canGoOnLonger {
            ShopWatchButton(
                title: watch.isOver ? "Watch again for \(ShopWatches.days) days" : "Extend to \(ShopWatches.days) days from today",
                about: about,
                isBusy: isBusy
            ) { await watches.renew(watch) }
        }
        ShopWatchButton(title: watch.isOver ? "Remove" : "Stop", about: about, isBusy: isBusy) { await watches.stop(watch) }
    }
}

/// "Pause", "Stop": words that are a button, with room for a finger.
@MainActor
struct ShopWatchButton: View {
    let title: String
    /// Which watch, for somebody who hears the button alone.
    var about = ""
    let isBusy: Bool
    let action: @MainActor () async -> Void

    var body: some View {
        Button { Task { await action() } } label: {
            Text(title)
                .scaledFont(13, weight: .semibold)
                .foregroundStyle(Theme.Color.primaryInk)
                .frame(minHeight: 40)
                .hitArea(horizontal: 8, vertical: 2)
                .opacity(isBusy ? 0.5 : 1)
        }
        .buttonStyle(.plain)
        .disabled(isBusy)
        .accessibilityLabel(title + about)
    }
}

/// Why a change to a watch didn't go through, under what was tapped.
@MainActor
struct ShopWatchProblem: View {
    let watches: ShopWatches
    let about: String

    var body: some View {
        if let problem = watches.problem, problem.about == about {
            Text(problem.text)
                .scaledFont(13, weight: .medium)
                .foregroundStyle(Theme.Color.error)
                .fixedSize(horizontal: false, vertical: true)
                .onAppear { AccessibilityNotification.Announcement(problem.text).post() }
                .accessibilityIdentifier("watch.problem")
        }
    }
}
