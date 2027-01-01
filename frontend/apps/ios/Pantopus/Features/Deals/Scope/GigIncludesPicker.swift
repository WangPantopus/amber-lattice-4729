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
    @State private var looking: LookedAt?
    @State private var said: String?

    /// A preference that is looked at over the composer.
    private struct LookedAt: Identifiable {
        let id: String
    }

    var body: some View {
        VStack(spacing: 0) {
            if list.answer != nil {
                rows
            } else if list.couldNotRead {
                DealUnread(retry: onRetry)
            } else {
                DealSkeleton()
            }
        }
        .sheet(item: $looking) { one in
            PreferenceSheet(
                memoryId: one.id,
                onChanged: { Task { await memoryChanged() } },
                onClose: { looking = nil }
            )
        }
    }

    /// What was ticked only because it was remembered comes off once that is forgotten.
    private func memoryChanged() async {
        let ticked = Set(list.items.filter { $0.fromMemory != nil }.map(\.key))
        await list.readAgain()
        let still = Set(list.picked.map(\.key))
        chosen.removeAll { ticked.contains($0.key) && !still.contains($0.key) }
    }

    private var rows: some View {
        VStack(alignment: .leading, spacing: 10) {
            ForEach(list.items) { item in
                GigIncludesRow(
                    item: item,
                    choice: chosen.first { $0.key == item.key },
                    isFull: chosen.count >= list.most,
                    onTap: { toggle(item) },
                    onMemory: { looking = LookedAt(id: $0) },
                    onProvider: { provider in provide(item, by: provider) }
                )
            }
            if chosen.count >= list.most {
                DealNote(text: "Choose up to \(list.most).")
            }
            if let suggestion = list.answer?.suggestion {
                SuggestionCard(suggestion: suggestion) { answer in
                    said = LearningWords.said(after: answer)
                    if answer != .no { tick(suggestion) }
                } onStale: {
                    Task { await list.readAgain() }
                }
            }
            if let said { DealNote(text: said).accessibilityIdentifier("learning.said") }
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

    /// The row it named, for this task: the person sees it.
    private func tick(_ suggestion: LearningSuggestion) {
        guard let key = suggestion.id.split(separator: ":").last.map(String.init), !chosen.contains(where: { $0.key == key }),
              let item = list.items.first(where: { $0.key == key }) else { return }
        toggle(item)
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
    let onMemory: (String) -> Void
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
            if choice != nil, let memory = item.fromMemory { remembered(memory) }
        }
        .dealBox(isChosen: choice != nil)
    }

    /// Where the tick came from, with a way to it. Unticked, it is their own word.
    private func remembered(_ memory: LearningTicked) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(memory.line)
                .scaledFont(14)
                .foregroundStyle(Theme.Color.appTextStrong)
                .fixedSize(horizontal: false, vertical: true)
            Button { onMemory(memory.memoryId) } label: {
                Text(LearningWords.seePreference)
                    .scaledFont(14, weight: .semibold)
                    .foregroundStyle(Theme.Color.primaryInk)
                    .frame(minHeight: 32)
                    .contentShape(Rectangle())
                    .pointerHighlightsWords()
            }
            .buttonStyle(.plain)
            .accessibilityHint(item.label)
            .accessibilityIdentifier("gigIncludes.\(item.key).memory")
        }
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
