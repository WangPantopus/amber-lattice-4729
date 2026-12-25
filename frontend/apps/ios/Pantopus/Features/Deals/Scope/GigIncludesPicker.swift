//
//  GigIncludesPicker.swift
//  Pantopus
//
//  "What must the job include?" (`docs/product/deal-agent/03-seven-screens.html`, 11): the poster taps what the job needs,
//  and says which things to bring are their own. Every helper answers the same rows. In both composers and in an edit.
//

import SwiftUI

struct GigIncludesPicker: View {
    let list: GigRequirementList
    @Binding var chosen: [GigRequirementChoice]
    var onRetry: () async -> Void

    var body: some View {
        if list.answer != nil {
            rows
        } else if list.couldNotRead {
            DealUnread(retry: onRetry)
        } else {
            DealSkeleton()
        }
    }

    private var rows: some View {
        VStack(alignment: .leading, spacing: 10) {
            ForEach(list.items) { item in
                GigIncludesRow(
                    item: item,
                    choice: chosen.first { $0.key == item.key },
                    isFull: chosen.count >= list.most,
                    onTap: { toggle(item) },
                    onProvider: { provider in provide(item, by: provider) }
                )
            }
            if chosen.count >= list.most {
                DealNote(text: "Choose up to \(list.most).")
            }
            DealCard(
                title: "Helpers answer each one",
                line: "They say included, not included or unsure. Notes don\u{2019}t count as a yes.",
                tone: .info,
                identifier: "gigIncludes.note"
            )
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("gigIncludes")
    }

    private func toggle(_ item: GigRequirementOption) {
        if chosen.contains(where: { $0.key == item.key }) {
            chosen.removeAll { $0.key == item.key }
        } else if chosen.count < list.most {
            chosen.append(GigRequirementChoice(key: item.key))
            sort()
        }
    }

    private func provide(_ item: GigRequirementOption, by provider: GigRequirementChoice.Provider) {
        guard let index = chosen.firstIndex(where: { $0.key == item.key }) else { return }
        chosen[index].by = provider
    }

    /// In the list's own order, whatever was tapped first.
    private func sort() {
        let order = Dictionary(uniqueKeysWithValues: list.items.enumerated().map { ($1.key, $0) })
        chosen.sort { (order[$0.key] ?? 0) < (order[$1.key] ?? 0) }
    }
}

/// One thing the job can include. Chosen, something to bring also says whose it is.
private struct GigIncludesRow: View {
    let item: GigRequirementOption
    let choice: GigRequirementChoice?
    let isFull: Bool
    let onTap: () -> Void
    let onProvider: (GigRequirementChoice.Provider) -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    private var isMine: Bool {
        choice?.by == .poster
    }

    /// "them" for a rake and bags, "it" for a mower.
    private var pronoun: String {
        item.posterLabel?.hasSuffix("s") == true ? "them" : "it"
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Button(action: onTap) {
                HStack(spacing: Spacing.s3) {
                    Text(isMine ? item.posterLabel ?? item.label : item.label)
                        .scaledFont(16, weight: .semibold)
                        .foregroundStyle(choice == nil ? Theme.Color.appText : Theme.Color.primaryInkStrong)
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    if choice != nil {
                        Icon(.check, size: 18, strokeWidth: 2.6, color: Theme.Color.primaryInk)
                            .accessibilityHidden(true)
                    }
                }
                .contentShape(Rectangle())
                .pointerTextRowHover()
            }
            .buttonStyle(.plain)
            .disabled(choice == nil && isFull)
            .opacity(choice == nil && isFull ? 0.5 : 1)
            .accessibilityAddTraits(choice == nil ? .isButton : [.isButton, .isSelected])
            .accessibilityIdentifier("gigIncludes.\(item.key)")
            if choice != nil, item.isSupply { whose }
        }
        .dealBox(isChosen: choice != nil)
    }

    private var whose: some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 0))
            : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 5))
        return layout {
            Text(isMine ? "Helpers see that you have \(pronoun)." : "The helper brings \(pronoun).")
                .scaledFont(14)
                .foregroundStyle(Theme.Color.appTextStrong)
                .fixedSize(horizontal: false, vertical: true)
            Button { onProvider(isMine ? .helper : .poster) } label: {
                Text("\(isMine ? "The helper brings \(pronoun)" : "I have \(pronoun)")  \u{203A}")
                    .scaledFont(14, weight: .semibold)
                    .foregroundStyle(Theme.Color.primaryInk)
                    .frame(minHeight: 32)
                    .contentShape(Rectangle())
                    .pointerHighlightsWords()
            }
            .buttonStyle(.plain)
            .accessibilityLabel(isMine ? "The helper brings \(pronoun)" : "I have \(pronoun)")
            .accessibilityHint(item.label)
            .accessibilityIdentifier("gigIncludes.\(item.key).whose")
        }
    }
}
