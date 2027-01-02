//
//  CrewDayPastSheet.swift
//  Pantopus
//
//  Which past customers hear about a day. Only homes that said yes are here, each by its street and the last visit, and each
//  hears once about one day.
//

import SwiftUI

struct CrewDayPastSheet: View {
    let day: CrewDayDetailDTO
    let model: CrewDayPageModel
    @State private var phase = CrewDayPhase<CrewDayPastDTO>.loading
    @State private var picked: Set<String> = []
    @State private var pressed = false

    private var homes: [CrewDayPastDTO.Home] {
        phase.value?.homes ?? []
    }

    var body: some View {
        CrewDaySheet(
            title: "Past customers nearby",
            holdsWork: !picked.isEmpty,
            isBusy: model.busy != nil,
            detents: [.large],
            hasDock: !homes.isEmpty,
            onClose: { model.sheet = nil },
            content: { list },
            dock: {
                CrewDayProblemNote(text: model.problem ?? (pressed && picked.isEmpty ? "Choose at least one home." : nil))
                PrimaryButton(
                    title: picked.isEmpty ? "Invite" : "Invite \(CrewDayCount.homes(picked.count))",
                    isLoading: model.busy == "past"
                ) {
                    pressed = true
                    guard !picked.isEmpty, model.sheet == .past, model.day == day, day.canEdit else { return }
                    await model
                        .run("past", CrewDayCrewEndpoints.invite(day: day.id, chosen: picked.sorted())) {
                            $0?.text.map { $0.hasSuffix(".") ? $0 : "\($0)." }
                        }
                }
                .accessibilityIdentifier("crewDay.past.send")
            }
        )
        .readsAgain(every: .seconds(30)) { if model.busy == nil { await load() } }
    }

    @ViewBuilder private var list: some View {
        switch phase {
        case .loading:
            ForEach(0..<2, id: \.self) { _ in Shimmer(height: 60, cornerRadius: Radii.lg) }
        case let .loaded(past) where past.homes.isEmpty:
            CrewDayStateCard(tone: "neutral", title: past.emptyTitle ?? "Nobody to invite now", words: past.emptyText) { EmptyView() }
        case .loaded:
            CrewDayWords(
                text: "\(CrewDayCount.homes(homes.count)) you've worked for asked to hear from you and "
                    + "\(homes.count == 1 ? "is" : "are") close enough. Each hears once about this day.",
                isQuiet: true
            )
            ForEach(homes) { home in
                CrewDayChoice(
                    title: home.streetText,
                    detail: "\(home.serviceText). \(home.lastText)",
                    isBox: true,
                    isOn: picked.contains(home.id)
                ) {
                    if picked.contains(home.id) { picked.remove(home.id) } else { picked.insert(home.id) }
                }
                .accessibilityIdentifier("crewDay.past.home")
            }
            if homes.count > 1 {
                let isAll = picked.count == homes.count
                CrewDayQuietButton(title: isAll ? "Choose nobody" : "Choose all \(homes.count)") {
                    picked = isAll ? [] : Set(homes.map(\.id))
                }
                .accessibilityIdentifier("crewDay.past.all")
            }
        case .gone:
            // A server from before the homes' yes would write to every past customer: then nobody is offered here.
            CrewDayWords(text: "Choosing who hears isn't ready yet. Please try again in a little while.")
        case let .kept(message), let .failed(message):
            CrewDayProblemNote(text: message)
            GhostButton(title: "Try again") { await load() }
        }
    }

    private func load() async {
        do {
            phase = try await .loaded(model.past(for: day))
            picked.formIntersection(homes.map(\.id))
        } catch is CancellationError {
            return
        } catch {
            phase = .after(error, showing: phase)
        }
    }
}
