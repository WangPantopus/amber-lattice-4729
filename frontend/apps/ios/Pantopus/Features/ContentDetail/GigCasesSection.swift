//
//  GigCasesSection.swift
//  Pantopus
//
//  Something went wrong with a task, and support looks at it.
//

import SwiftUI

/// The support cases of this task, and "Something went wrong" to open one. The same rows as on the website.
struct GigCasesSection: View {
    let viewModel: GigDetailViewModel
    @Binding var toast: ToastMessage?

    @State private var isOpening = false
    /// What was sent last: the same words again, after an answer that was lost, are the same case.
    @State private var pressed = ""
    @State private var requestId = ""

    var body: some View {
        // Always there, so a sheet somebody types in stays when the page is read again.
        VStack(alignment: .leading, spacing: 0) {
            ForEach(viewModel.rawGig?.words?.supportCases?.items ?? []) { one in
                GigNoteCard(title: Self.title(one), text: one.line ?? "", identifier: "gigDetail.case") {
                    if one.mine == true, let said = one.said, !said.isEmpty {
                        Text("You wrote: “\(said)”")
                            .font(.system(size: 13))
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
            if viewModel.canOpenCase {
                GigNoteButton(title: "Something went wrong", isQuiet: true, identifier: "gigDetail.case.open") { isOpening = true }
                    .padding(.horizontal, Spacing.s5)
                    .padding(.top, Spacing.s4)
            }
        }
        .sheet(isPresented: $isOpening) {
            GigProblemSheet(
                kind: .anyTime(hasStops: viewModel.hasStops),
                onSubmit: { message, leg in await send(message, leg: leg) },
                onDismiss: { isOpening = false }
            )
        }
    }

    private static func title(_ one: GigCaseDTO) -> String {
        (["Support case \(one.caseNo)"] + [one.legText, one.stateText].compactMap { $0 }).joined(separator: " · ")
    }

    private func send(_ message: String, leg: String?) async -> String? {
        let press = "\(leg ?? ""):\(message)"
        if pressed != press { requestId = UUID().uuidString.lowercased() }
        pressed = press
        switch await viewModel.openCase(message, leg: leg, requestId: requestId) {
        case let .open(words, isIn):
            pressed = ""
            isOpening = false
            toast = ToastMessage(text: words, kind: isIn ? .success : .neutral)
            return nil
        case let .failed(message):
            return message
        }
    }
}
