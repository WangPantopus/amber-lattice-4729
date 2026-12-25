//
//  ProfileKnownForWrite.swift
//  Pantopus
//
//  Known for on the page and writing a line (CONTRACT P3.2): the first tab's two lines with "All 6 lines", the
//  writer's own "Take it back" and "Write a line about Maria" where the server offers it; "Lines for you" on the
//  person's own page; and the write form, pushed inside the Known-for sheet: why you may, which thing you did
//  together it is tied to, one sentence, your name on pages opened by a link or not, and the lines left this year.
//

import SwiftUI

// MARK: - Known for on the first tab

/// Known for on the first tab (board 1): two lines (the person's "on top" ones, else the newest), "All 6 lines"
/// opening board 14, the writer's own "Take it back", and "Write a line" for a viewer the server lets write.
struct ProfileKnownForBlock: View {
    let title: String
    let lines: [ProfileKnownForLineDTO]
    let more: ProfilePageMoreDTO?
    var write: ProfileKnownForWriteDTO?
    let context: ProfileBlockContext

    @State private var takingBack: String?
    @State private var problem: String?

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            HStack(alignment: .firstTextBaseline) {
                ProfileBlockTitle(title: title)
                Spacer(minLength: Spacing.s2)
                ProfileMoreLink(more: more, context: context)
            }
            ForEach(Array(lines.enumerated()), id: \.offset) { index, line in
                ProfileWrittenLineView(line: line.line, position: index, context: context, knownFor: line)
                if line.canTakeBack {
                    ProfileTakeBackRow(firstName: context.firstName, working: takingBack == line.lineId) {
                        await takeBack(line)
                    }
                }
            }
            if let problem {
                Text(problem).scaledFont(13).foregroundStyle(Theme.Color.error)
            }
            if let write {
                ProfileWriteLineButton(write: write, context: context)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func takeBack(_ line: ProfileKnownForLineDTO) async {
        guard let id = line.lineId else { return }
        takingBack = id
        problem = nil
        defer { takingBack = nil }
        do {
            _ = try await APIClient.shared.request(ProfilePageEndpoints.takeBackLine(id: id), as: EmptyResponse.self)
            ProfilePageChange.post()
        } catch {
            problem = ProfilePieceEditorModel.sentence(error, otherwise: "Couldn't take it back. Try again.")
        }
    }
}

/// Your own page with every line about you hidden (`known_for_hidden`): Known for's card with the server's note, and
/// "Show or hide lines" at the top right, opening the list (board 14) where a line can be shown again. Only the person
/// gets it; a preview never draws it.
struct ProfileKnownForHiddenBlock: View {
    let title: String
    let text: String
    let more: ProfilePageMoreDTO?
    let context: ProfileBlockContext

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            HStack(alignment: .firstTextBaseline) {
                ProfileBlockTitle(title: title)
                Spacer(minLength: Spacing.s2)
                ProfileMoreLink(more: more, context: context)
            }
            Text(text)
                .scaledFont(15)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("profileKnownForHidden")
    }
}

extension ProfilePageBlockDTO {
    /// Known for, with lines, only "Write a line", or (your own page) every line hidden: it shares Says's card (board 1).
    var isKnownFor: Bool {
        switch content {
        case .knownFor, .knownForWrite, .knownForHidden: true
        default: false
        }
    }
}

// MARK: - Writing a line

@Observable
@MainActor
final class ProfileWriteLineModel {
    enum State: Equatable {
        case loading
        case ready(ProfileKnownForSheetDTO)
        /// The server's own sentence ("You can't write a line here."), or a failed read.
        case refused(String, retry: Bool)
    }

    private(set) var state: State = .loading
    var reasonId: String?
    var text = ""
    var nameOnLinks = false
    private(set) var sending = false
    var problem: String?

    func load(username: String?) async {
        guard let username else {
            state = .refused("You can't write a line here.", retry: false)
            return
        }
        state = .loading
        do {
            let sheet: ProfileKnownForSheetDTO = try await APIClient.shared.request(ProfilePageEndpoints.knownForSheet(username: username))
            if reasonId == nil { reasonId = sheet.reasons.first?.id }
            state = .ready(sheet)
        } catch is CancellationError {
            return
        } catch let error as APIError {
            if case .notFound = error {
                state = .refused("You can't write a line here.", retry: false)
            } else if case .clientError = error {
                state = .refused(ProfilePieceEditorModel.sentence(error, otherwise: "You can't write a line here."), retry: false)
            } else {
                state = .refused("Couldn't open this. Try again.", retry: true)
            }
        } catch {
            state = .refused("Couldn't open this. Try again.", retry: true)
        }
    }

    /// Signs and adds the line; true once it is written.
    func send(username: String, firstName: String) async -> Bool {
        guard case let .ready(sheet) = state else { return false }
        let words = text.replacingOccurrences(of: "\n", with: " ").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !words.isEmpty else {
            problem = "Write one sentence about what \(firstName) did."
            return false
        }
        guard let reason = sheet.reasons.first(where: { $0.id == reasonId }) ?? sheet.reasons.first else { return false }
        sending = true
        problem = nil
        defer { sending = false }
        do {
            _ = try await APIClient.shared.request(
                ProfilePageEndpoints.writeKnownFor(
                    username: username,
                    ProfileKnownForWriteBody(
                        text: words,
                        reason: .init(kind: reason.kind, id: reason.reasonId),
                        showNameOnLinks: nameOnLinks
                    )
                ),
                as: EmptyResponse.self
            )
            return true
        } catch {
            problem = ProfilePieceEditorModel.sentence(error, otherwise: "Couldn't add your line. Try again.")
            return false
        }
    }
}

/// "Write a line about Maria": why you may, which thing you did together it is tied to, one sentence, your name on
/// pages opened by a link or not, how many lines you have left this year, then "Sign and add".
struct ProfileWriteLineView: View {
    let model: ProfileKnownForModel

    @State private var writer = ProfileWriteLineModel()
    @FocusState private var focused: Bool
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                switch writer.state {
                case .loading:
                    Shimmer(height: 52, cornerRadius: Radii.md)
                    Shimmer(height: 120, cornerRadius: Radii.md)
                case let .refused(sentence, retry):
                    Text(sentence)
                        .scaledFont(15)
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                    if retry {
                        GhostButton(title: "Try again") { await writer.load(username: model.username) }
                    }
                case let .ready(sheet):
                    form(sheet)
                }
            }
            .padding(Spacing.s4)
        }
        .background(Theme.Color.appBg)
        .scrollDismissesKeyboard(.interactively)
        // Half folded like a book, the form keeps to one page of the iPhone Duo instead of the crease.
        .readableColumnBesideFold()
        .profileColumn()
        .navigationTitle(model.write?.text ?? "Write a line about \(model.firstName)")
        .navigationBarTitleDisplayMode(.inline)
        .task { await writer.load(username: model.username) }
        // While it is being sent the page stays, on a phone too: only it says when that failed.
        .navigationBarBackButtonHidden(writer.sending)
        .keepsTypedWords(!writer.text.isEmpty, isBusy: writer.sending)
        .accessibilityIdentifier("profileWriteLine")
    }

    @ViewBuilder
    private func form(_ sheet: ProfileKnownForSheetDTO) -> some View {
        reasons(sheet)
        sentenceBox(sheet)
        nameOnLinks
        Text("\(sheet.leftThisYear) of your \(sheet.of) lines left this year")
            .scaledFont(13)
            .foregroundStyle(Theme.Color.appTextSecondary)
        if let problem = writer.problem {
            Text(problem).scaledFont(14).foregroundStyle(Theme.Color.error).fixedSize(horizontal: false, vertical: true)
        }
        PrimaryButton(title: writer.sending ? "Adding…" : "Sign and add", isLoading: writer.sending) { await sign() }
            .sendsOnCommandReturn("Sign and add", isSending: writer.sending) { Task { await sign() } }
            .accessibilityIdentifier("profileWriteLineSign")
    }

    private func sign() async {
        guard let username = model.username else { return }
        focused = false
        if await writer.send(username: username, firstName: model.firstName) {
            model.didWrite()
            dismiss()
        }
    }

    /// Why this viewer may write; with more than one reason, which thing done together the line is tied to.
    @ViewBuilder
    private func reasons(_ sheet: ProfileKnownForSheetDTO) -> some View {
        if sheet.reasons.count > 1 {
            VStack(alignment: .leading, spacing: Spacing.s1) {
                Text("Which thing you did together is your line tied to?")
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                ForEach(sheet.reasons) { reason in
                    let on = writer.reasonId == reason.id
                    Button { writer.reasonId = reason.id } label: {
                        HStack(alignment: .top, spacing: Spacing.s3) {
                            Icon(on ? .checkCircle : .circle, size: 20, color: on ? Theme.Color.primary600 : Theme.Color.appTextMuted)
                            Text(reason.text)
                                .scaledFont(15)
                                .foregroundStyle(Theme.Color.appText)
                                .fixedSize(horizontal: false, vertical: true)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .pointerRowHoverPastEdges()
                    .accessibilityAddTraits(on ? [.isSelected, .isButton] : .isButton)
                }
            }
        } else if let reason = sheet.reasons.first {
            Text(reason.text)
                .scaledFont(15)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    /// One sentence, at most `max_chars`, one line of words.
    private func sentenceBox(_ sheet: ProfileKnownForSheetDTO) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            HStack(alignment: .firstTextBaseline) {
                Text("One sentence about what \(model.firstName) did")
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: Spacing.s2)
                Text("\(writer.text.count) of \(sheet.maxChars)")
                    .scaledFont(12)
                    .foregroundStyle(Theme.Color.appTextMuted)
                    .accessibilityLabel("\(writer.text.count) of \(sheet.maxChars) characters")
            }
            TextField(
                "What did you see \(model.firstName) do?",
                text: Binding(
                    get: { writer.text },
                    set: { writer.text = String($0.replacingOccurrences(of: "\n", with: " ").prefix(sheet.maxChars)) }
                ),
                axis: .vertical
            )
            .lineLimit(3...6)
            .scaledFont(17)
            .focused($focused)
            .padding(.horizontal, 14)
            .padding(.vertical, 12)
            .typesInFieldOnTap($focused)
            .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(Theme.Color.appBorderStrong, lineWidth: 1))
            .accessibilityIdentifier("profileWriteLineText")
        }
    }

    private var nameOnLinks: some View {
        Toggle(isOn: $writer.nameOnLinks) {
            VStack(alignment: .leading, spacing: 2) {
                Text("Show my name on pages opened by a link")
                    .scaledFont(15)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                Text("Off: those pages say what you did, not who you are.")
                    .scaledFont(12)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .tint(Theme.Color.primarySolid)
        .frame(minHeight: 44)
        .accessibilityIdentifier("profileWriteLineNameOnLinks")
    }
}

// MARK: - On the page

/// No shown lines yet, but this viewer may write one (`known_for_write`): the card with only the button.
struct ProfileKnownForWriteBlock: View {
    let title: String
    let write: ProfileKnownForWriteDTO
    let context: ProfileBlockContext

    var body: some View {
        ProfileBlockCard {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                ProfileBlockTitle(title: title)
                Text("One sentence about what \(context.firstName) did, tied to something you did together.")
                    .scaledFont(15)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                ProfileWriteLineButton(write: write, context: context)
            }
        }
    }
}

/// "Write a line about Maria", only where the server says this viewer may.
struct ProfileWriteLineButton: View {
    let write: ProfileKnownForWriteDTO
    let context: ProfileBlockContext

    var body: some View {
        GhostButton(title: write.text) { context.openLink(.knownForWrite) }
            .accessibilityIdentifier("profileWriteLineOpen")
    }
}

/// "Lines for you": the person's own page while lines wait, each with "Show it" or "Keep it hidden". Nobody else
/// sees them.
struct ProfileLinesForYouBlock: View {
    let title: String
    let lines: [ProfileKnownForLineDTO]
    let context: ProfileBlockContext

    @State private var working: String?
    @State private var problem: String?

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            ProfileBlockTitle(title: title)
                .padding(.horizontal, Spacing.s1)
            ForEach(lines) { line in
                ProfileKnownForLineCard(line: line, onOpenTied: line.tiedLink.map { link in { context.openLink(link) } }) {
                    ProfileLineChoices(
                        status: "waiting",
                        onTop: false,
                        canPutOnTop: false,
                        working: working == line.lineId,
                        onShow: { await choose(line, shown: true) },
                        onHide: { await choose(line, shown: false) },
                        setTop: { _ in }
                    )
                }
            }
            if let problem {
                Text(problem).scaledFont(13).foregroundStyle(Theme.Color.error).padding(.horizontal, Spacing.s1)
            }
        }
    }

    private func choose(_ line: ProfileKnownForLineDTO, shown: Bool) async {
        guard let id = line.lineId else { return }
        working = id
        problem = nil
        defer { working = nil }
        do {
            _ = try await APIClient.shared.request(ProfilePageEndpoints.setLineShown(id: id, shown: shown), as: EmptyResponse.self)
            ProfilePageChange.post()
        } catch {
            problem = ProfilePieceEditorModel.sentence(error, otherwise: "Couldn't change that. Try again.")
        }
    }
}
