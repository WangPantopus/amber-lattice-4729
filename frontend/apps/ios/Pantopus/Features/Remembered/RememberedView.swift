//
//  RememberedView.swift
//  Pantopus
//
//  "What Pantopus remembers", as the simpler Today draws it (`docs/product/autopilot-v2/08-ui-sketches-all-devices.html`):
//  one list of what the person said, and a page for the one tapped with where it helps, Change and Forget this. On a big
//  screen the two stand side by side. The words are plain values: where they come from is the caller's.
//

import SwiftUI

/// Something the person told Pantopus.
struct RememberedThing: Identifiable, Equatable {
    let id: String
    /// "No shellfish".
    let title: String
    /// "You told us February 12".
    let since: String
    /// "Lunch and dinner ideas leave out places that can't avoid it."
    var helps: String?
}

enum RememberedTap: Equatable {
    case change(String)
    case forget(String)
    case forgetEverything
}

struct RememberedView: View {
    let things: [RememberedThing]
    let onBack: () -> Void
    let onTap: (RememberedTap) -> Void
    @State private var opened: String?
    @State private var asksToForget = false

    var body: some View {
        ListBesideDetail(
            opened: Binding(get: { things.contains { $0.id == opened } ? opened : nil }, set: { opened = $0 }),
            hasRows: !things.isEmpty,
            list: { beside in list(isBeside: beside) },
            detail: { id in
                if let thing = things.first(where: { $0.id == id }) {
                    RememberedThingView(thing: thing, onBack: { opened = nil }, onTap: onTap)
                }
            },
            placeholder: {
                BesideListNote(
                    icon: .bookmark,
                    title: "What Pantopus remembers",
                    line: "Tap one to change it or forget it.",
                    identifier: "remembered.besidePlaceholder"
                )
            }
        )
        .background(Theme.Color.appBg)
        .alert("Forget everything?", isPresented: $asksToForget) {
            Button("Cancel", role: .cancel) {}
            Button("Forget everything", role: .destructive) { onTap(.forgetEverything) }
        } message: {
            Text("This can\u{2019}t be undone.")
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("remembered.screen")
    }

    private func list(isBeside: Bool) -> some View {
        VStack(spacing: Spacing.s0) {
            TakenCareTopBar(title: "What Pantopus remembers", onBack: onBack)
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    if things.isEmpty {
                        EmptyState(
                            icon: .bookmark,
                            headline: "Nothing yet",
                            subcopy: "Ask Pantopus to remember something, like your furnace filter size."
                        )
                        .padding(.top, Spacing.s16)
                    } else {
                        rows(isBeside: isBeside)
                    }
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.bottom, Spacing.s10)
            }
        }
        // On a wide screen the page beside the list is never empty.
        .onChange(of: isBeside, initial: true) { _, isBeside in
            if isBeside, opened == nil { opened = things.first?.id }
        }
    }

    @ViewBuilder
    private func rows(isBeside: Bool) -> some View {
        Text("Tap one to change it or forget it.")
            .scaledFont(15)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, 2)
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            ForEach(things) { thing in
                if thing.id != things.first?.id { PlaceRowDivider() }
                row(thing, isOpen: isBeside && opened == thing.id)
            }
        }
        Button { asksToForget = true } label: {
            Text("Forget everything")
                .scaledFont(16, weight: .semibold)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .frame(maxWidth: .infinity, minHeight: 48)
                .contentShape(Rectangle())
                .pointerHighlightsWords()
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("remembered.forgetEverything")
    }

    private func row(_ thing: RememberedThing, isOpen: Bool) -> some View {
        Button { opened = thing.id } label: {
            HStack(spacing: Spacing.s3) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(thing.title)
                        .scaledFont(16, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                    Text(thing.since)
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                Icon(.chevronRight, size: 16, strokeWidth: 2.25, color: Theme.Color.appTextMuted)
                    .accessibilityHidden(true)
            }
            .padding(.vertical, 14)
            .openedBesideMark(isOpen)
            .contentShape(Rectangle())
            .pointerTextRowHover()
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(isOpen ? .isSelected : [])
        .accessibilityIdentifier("remembered.row")
    }
}

/// One thing: where it helps, Change and Forget this.
struct RememberedThingView: View {
    let thing: RememberedThing
    let onBack: () -> Void
    let onTap: (RememberedTap) -> Void

    var body: some View {
        VStack(spacing: Spacing.s0) {
            TakenCareTopBar(title: thing.title, subtitle: thing.since, onBack: onBack)
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    if let helps = thing.helps {
                        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                            VStack(alignment: .leading, spacing: Spacing.s1) {
                                Text("Where it helps")
                                    .scaledFont(16, weight: .semibold)
                                    .foregroundStyle(Theme.Color.appText)
                                Text(helps)
                                    .scaledFont(16)
                                    .foregroundStyle(Theme.Color.appTextSecondary)
                            }
                            .fixedSize(horizontal: false, vertical: true)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.vertical, Spacing.s4)
                        }
                    }
                    ViewThatFits(in: .horizontal) {
                        HStack(spacing: 10) { buttons(minimum: 150) }
                        VStack(spacing: 10) { buttons(minimum: nil) }
                    }
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.top, Spacing.s1)
                .padding(.bottom, Spacing.s10)
            }
        }
        .background(Theme.Color.appBg)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("remembered.thing")
    }

    @ViewBuilder
    private func buttons(minimum: CGFloat?) -> some View {
        TakenCareWideButton(title: "Change", identifier: "remembered.change") { onTap(.change(thing.id)) }
            .frame(minWidth: minimum)
        TakenCareWideButton(title: "Forget this", identifier: "remembered.forget") { onTap(.forget(thing.id)) }
            .frame(minWidth: minimum)
    }
}
