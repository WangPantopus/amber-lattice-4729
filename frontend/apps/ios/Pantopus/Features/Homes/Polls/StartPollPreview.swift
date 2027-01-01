//
//  StartPollPreview.swift
//  Pantopus
//
//  The poll being started, as the household will see it before anyone votes, beside the form on a big screen
//  (`FormShell.livePreview`). Drawn by the poll page's own parts from the form's answers.
//

import SwiftUI

struct StartPollPreview: View {
    let viewModel: StartPollFormViewModel

    var body: some View {
        let poll = viewModel.previewPoll
        let projection = PollsListViewModel.project(poll: poll, now: Date())
        HomeFormPreview(
            caption: "How your household sees the poll before anyone votes. It updates as you fill it in.",
            identifier: "startPollPreview"
        ) {
            PollHeader(poll: poll, projection: projection)
            VStack(spacing: Spacing.s2) {
                ForEach(poll.options) { option in
                    PollResultBar(
                        label: option.label,
                        votes: 0,
                        totalVotes: 0,
                        isMyVote: false,
                        isWinner: false,
                        isLoading: false,
                        onTap: nil
                    )
                }
            }
            PollMetaGrid(poll: poll, projection: projection)
        }
    }
}

extension StartPollFormViewModel {
    /// The poll as the form stands, with stand-in words where nothing is typed yet: the question, and options up to the
    /// two every poll needs. A blank option isn't posted, so it doesn't show otherwise.
    var previewPoll: PollDTO {
        let title = question.value.trimmingCharacters(in: .whitespacesAndNewlines)
        let labels = options.map { $0.label.trimmingCharacters(in: .whitespacesAndNewlines) }
        let needsStandIns = labels.filter { !$0.isEmpty }.count < StartPollBounds.minOptions
        let shown = zip(options, labels).enumerated().compactMap { index, entry -> PollOptionDTO? in
            let (option, label) = entry
            if !label.isEmpty { return PollOptionDTO(id: option.id, label: label) }
            guard needsStandIns, index < StartPollBounds.minOptions else { return nil }
            return PollOptionDTO(id: option.id, label: "Option \(index + 1)")
        }
        return PollDTO(
            id: "preview",
            homeId: "preview",
            title: title.isEmpty ? "Your question" : title,
            pollType: kind.wirePollType,
            options: shown,
            closesAt: closesAt.map(StartPollFormViewModel.formatIso)
        )
    }
}
