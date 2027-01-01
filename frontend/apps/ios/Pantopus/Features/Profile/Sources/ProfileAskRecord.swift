//
//  ProfileAskRecord.swift
//  Pantopus
//
//  Ask the record (board 16, CONTRACT P5.3, rule 4.9): Pantopus AI answers a signed-in viewer's question about a
//  person only from the Seen and Signed lines that viewer's page shows (Said ones only when asked for, and then marked
//  Said), and shows every line it used. The answer's words and lines are the server's; this screen only asks and
//  draws. Nothing is kept: closing the screen forgets the questions, and the server keeps none either.
//

import Observation
import SwiftUI

// swiftlint:disable file_length

@Observable
@MainActor
final class ProfileAskModel {
    enum BoxState: Equatable {
        case loading
        case failed
        /// Who may not ask: the server's one sentence, with no reason in it.
        case cannot(String)
        case ready(ProfileAskBoxDTO)
    }

    enum TurnState: Equatable {
        case asking
        case answered(ProfileAskAnswerDTO)
        /// The server's sentence; `retry` only when Pantopus AI or the connection was the trouble.
        case failed(String, retry: Bool)
    }

    struct Turn: Identifiable, Equatable {
        let id: Int
        let question: String
        let includeSaid: Bool
        var state: TurnState
    }

    let identifier: String
    let firstName: String
    private(set) var box: BoxState = .loading
    private(set) var turns: [Turn] = []
    /// Questions left today, of how many, from the box and then each answer.
    private(set) var left: (left: Int, of: Int)?
    var text = ""

    @ObservationIgnored private var nextId = 1
    @ObservationIgnored private let client: APIClient

    init(identifier: String, firstName: String, client: APIClient = .shared) {
        self.identifier = identifier
        self.firstName = firstName
        self.client = client
    }

    var ready: ProfileAskBoxDTO? {
        if case let .ready(box) = box { return box }
        return nil
    }

    var asking: Bool {
        turns.contains { $0.state == .asking }
    }

    var outOfQuestions: Bool {
        (left?.left ?? 1) <= 0
    }

    var maxChars: Int {
        ready?.maxChars ?? 200
    }

    /// The box's suggestions not asked yet, at most three.
    var suggestions: [String] {
        let asked = Set(turns.map { $0.question.lowercased() })
        let left = (ready?.suggestions ?? [])
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty && !asked.contains($0.lowercased()) }
        return Array(left.prefix(3))
    }

    func load() async {
        box = .loading
        do {
            let read: ProfileAskBoxDTO = try await client.request(ProfilePageEndpoints.askBox(identifier: identifier))
            box = .ready(read)
            left = (read.leftToday, read.of)
        } catch let error as APIError {
            switch error {
            // The server's ASK_CANNOT sentence (404), or the page's own refusal (403).
            case .notFound: box = .cannot(Self.cannotWords)
            case let .forbidden(message): box = .cannot(message ?? Self.cannotWords)
            default: box = .failed
            }
        } catch {
            box = .failed
        }
    }

    static let cannotWords = "You can't ask about this record."

    /// Asks `question` (the box's text when nil); `includeSaid` asks again with the person's own words.
    func send(_ question: String? = nil, includeSaid: Bool = false) {
        let words = (question ?? text).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !words.isEmpty, !asking, ready != nil else { return }
        let id = nextId
        nextId += 1
        turns.append(Turn(id: id, question: words, includeSaid: includeSaid, state: .asking))
        if question == nil { text = "" }
        Task { await ask(id: id, question: words, includeSaid: includeSaid) }
    }

    /// Asks a failed question again in its place.
    func retry(_ turn: Turn) {
        turns.removeAll { $0.id == turn.id }
        send(turn.question, includeSaid: turn.includeSaid)
    }

    private func ask(id: Int, question: String, includeSaid: Bool) async {
        let state: TurnState
        do {
            let answer: ProfileAskAnswerDTO = try await client.request(
                ProfilePageEndpoints.ask(identifier: identifier, question: question, includeSaid: includeSaid)
            )
            state = .answered(answer)
            left = (answer.leftToday, answer.of)
        } catch {
            state = Self.failure(error)
        }
        guard let index = turns.firstIndex(where: { $0.id == id }) else { return }
        turns[index].state = state
        // VoiceOver hears the answer or the refusal as it comes, as the web's live region reads it.
        AccessibilityNotification.Announcement(Self.spoken(state)).post()
    }

    private static func spoken(_ state: TurnState) -> String {
        switch state {
        case .asking: ""
        case let .answered(answer): (answer.sections.map(\.text) + [answer.note ?? ""]).filter { !$0.isEmpty }.joined(separator: " ")
        case let .failed(words, _): words
        }
    }

    static let unavailableWords = "Pantopus AI can't answer right now. Try again later."

    /// The server's own words for a refusal or a limit ("You can ask twenty questions a day. Try again tomorrow.");
    /// as on the web, "Try again" only for a 503 (Pantopus AI can't answer) or an answer that never came.
    private static func failure(_ error: any Error) -> TurnState {
        guard let error = error as? APIError else { return .failed(unavailableWords, retry: true) }
        switch error {
        case .notFound:
            return .failed(cannotWords, retry: false)
        case let .forbidden(message):
            return .failed(message ?? cannotWords, retry: false)
        case .unauthorized:
            return .failed(error.localizedDescription, retry: false)
        case let .clientError(_, message):
            return .failed(APIError.friendlyClientMessage(message) ?? error.localizedDescription, retry: false)
        case let .server(status, body):
            return .failed(APIError.friendlyClientMessage(body) ?? unavailableWords, retry: status == 503)
        default: // No answer from the server at all (the connection, a garbled reply).
            return .failed(unavailableWords, retry: true)
        }
    }
}

/// Ask the record, a screen of its own over the page (board 16).
struct ProfileAskRecordScreen: View {
    @State var model: ProfileAskModel
    let onClose: () -> Void

    @FocusState private var focused: Bool
    @ScaledMetric(relativeTo: .body) private var tile: CGFloat = 40
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        NavigationStack {
            ScrollViewReader { proxy in
                ScrollView {
                    VStack(alignment: .leading, spacing: Spacing.s4) {
                        content
                        Color.clear.frame(height: 1).id("end")
                    }
                    .padding(Spacing.s4)
                    .readableWidth()
                    .frame(maxWidth: .infinity)
                    .closesKeyboardFirst(focused)
                }
                .scrollDismissesKeyboard(.interactively)
                .onChange(of: model.turns) { _, _ in
                    withAnimation { proxy.scrollTo("end", anchor: .bottom) }
                }
            }
            .safeAreaInset(edge: .bottom) {
                if let box = model.ready { composer(box) }
            }
            // A page-sized sheet on an iPad: the answers and the composer in the profile's column.
            .profileColumn()
            .background(Theme.Color.appBg)
            .navigationTitle("Ask the record")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(action: onClose) {
                        Icon(.x, size: 20, color: Theme.Color.appText)
                    }
                    .accessibilityLabel("Close")
                }
            }
            .mailClosesOnEscape(dropsWords: !model.text.isEmpty, perform: onClose)
        }
        .keepsTypedWords(!model.text.isEmpty)
        .task { await model.load() }
        .accessibilityIdentifier("profileAskRecord")
    }

    @ViewBuilder private var content: some View {
        switch model.box {
        case .loading:
            Shimmer(height: 64, cornerRadius: Radii.xl)
            Shimmer(height: 44, cornerRadius: 22)
            Shimmer(height: 44, cornerRadius: 22)
        case .failed:
            VStack(spacing: Spacing.s3) {
                Text("Couldn't open this. Check your connection and try again.")
                    .scaledFont(15)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                Button { Task { await model.load() } } label: {
                    Text("Try again")
                        .scaledFont(15, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                        .padding(.horizontal, Spacing.s4)
                        .frame(minHeight: 44)
                        .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorderStrong))
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .pointerHighlight(cornerRadius: Radii.lg)
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, Spacing.s10)
        case let .cannot(words):
            Text(words)
                .scaledFont(15)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity)
                .padding(.vertical, Spacing.s10)
                .accessibilityIdentifier("profileAskCannot")
        case let .ready(box):
            intro(box)
            ForEach(model.turns) { turn in
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    bubble(turn)
                    switch turn.state {
                    case .asking:
                        Text("Reading \(model.firstName)'s record…")
                            .scaledFont(13)
                            .foregroundStyle(Theme.Color.appTextMuted)
                    case let .answered(answer):
                        ProfileAskAnswerCard(
                            answer: answer,
                            firstName: model.firstName,
                            busy: model.asking || model.outOfQuestions,
                            onAskSaid: turn.includeSaid ? nil : { model.send(turn.question, includeSaid: true) }
                        )
                    case let .failed(words, retry):
                        failure(words, retry: retry ? { model.retry(turn) } : nil)
                    }
                }
            }
            if !model.suggestions.isEmpty, !model.outOfQuestions {
                suggestions
            }
        }
    }

    /// The server's intro beside its tile; the tile goes above the words at the accessibility sizes.
    private func intro(_ box: ProfileAskBoxDTO) -> some View {
        let side = min(tile, 52)
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.s3))
            : AnyLayout(HStackLayout(alignment: .top, spacing: Spacing.s3))
        return layout {
            Icon(.sparkles, size: side * 0.5, color: Theme.Color.magic)
                .frame(width: side, height: side)
                .background(Theme.Color.magicBg, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .accessibilityHidden(true)
            Text(box.intro)
                .scaledFont(14)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    /// The question, on the right as a sent message.
    private func bubble(_ turn: ProfileAskModel.Turn) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(turn.question)
                .scaledFont(15, weight: .semibold)
            if turn.includeSaid {
                Text("With Said lines")
                    .scaledFont(12)
                    .opacity(0.9)
            }
        }
        .foregroundStyle(Theme.Color.appTextInverse)
        .fixedSize(horizontal: false, vertical: true)
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, 10)
        .background(Theme.Color.primarySolid, in: UnevenRoundedRectangle(
            topLeadingRadius: Radii.xl2, bottomLeadingRadius: Radii.xl2, bottomTrailingRadius: Radii.sm, topTrailingRadius: Radii.xl2
        ))
        .frame(maxWidth: .infinity, alignment: .trailing)
        .padding(.leading, Spacing.s10)
        .accessibilityElement(children: .combine)
    }

    /// The refusal in the server's words, with "Try again" after it (the web's inline link).
    private func failure(_ words: String, retry: (() -> Void)?) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
            Text(words)
                .scaledFont(14)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
            if let retry {
                Button("Try again", action: retry)
                    .scaledFont(14, weight: .semibold)
                    .foregroundStyle(Theme.Color.primaryInk)
                    .pointerHighlightsWords()
                    .accessibilityIdentifier("profileAskTryAgain")
            }
            Spacer(minLength: Spacing.s0)
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
        .accessibilityIdentifier("profileAskRefusal")
    }

    private static let chip = RoundedRectangle(cornerRadius: 22, style: .continuous)

    private var suggestions: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            ForEach(model.suggestions, id: \.self) { question in
                Button { model.send(question) } label: {
                    Text(question)
                        .scaledFont(14, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.horizontal, Spacing.s4)
                        .padding(.vertical, 10)
                        .frame(minHeight: 44)
                        // Rounded like a pill on one line, and still holds the words when they wrap.
                        .background(Theme.Color.appSurface, in: Self.chip)
                        .overlay(Self.chip.strokeBorder(Theme.Color.appBorderStrong, lineWidth: 1))
                        .contentShape(Self.chip)
                }
                .buttonStyle(.plain)
                .pointerLift(cornerRadius: 22)
                .disabled(model.asking)
                .opacity(model.asking ? 0.6 : 1)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Questions to ask")
        .accessibilityIdentifier("profileAskSuggestions")
    }

    // MARK: - The box

    private func composer(_ box: ProfileAskBoxDTO) -> some View {
        let placeholder = box.placeholder.isEmpty ? "Ask about \(model.firstName)" : box.placeholder
        let canSend = !model.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !model.asking && !model.outOfQuestions
        return VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: Spacing.s2) {
                // One line, as on the web; Return asks and the box keeps the keyboard for the next question.
                TextField(
                    placeholder,
                    text: Binding(get: { model.text }, set: { model.text = String($0.prefix(model.maxChars)) })
                )
                .scaledFont(16)
                .foregroundStyle(Theme.Color.appText)
                .submitLabel(.send)
                .onSubmit {
                    model.send()
                    focused = true
                }
                .focused($focused)
                .disabled(model.outOfQuestions)
                .padding(.horizontal, 14)
                .padding(.vertical, Spacing.s3)
                .typesInFieldOnTap($focused)
                .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorderStrong, lineWidth: 1))
                .opacity(model.outOfQuestions ? 0.6 : 1)
                .accessibilityLabel(placeholder)
                .accessibilityIdentifier("profileAskField")
                Button { model.send() } label: {
                    Icon(.arrowUp, size: 20, strokeWidth: 2.5, color: Theme.Color.appTextInverse)
                        .frame(width: 48, height: 48)
                        .background(Theme.Color.primarySolid, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                        .opacity(canSend ? 1 : 0.5)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .pointerLift(cornerRadius: Radii.lg)
                .disabled(!canSend)
                .sendsOnCommandReturn("Ask", enabled: canSend) { model.send() }
                .accessibilityLabel("Ask")
                .accessibilityIdentifier("profileAskSend")
            }
            if let left = model.left, left.left <= 5 {
                Text(left.left <= 0
                    ? "You can ask \(left.of) questions a day. Try again tomorrow."
                    : "\(left.left) of \(left.of) questions left today.")
                    .scaledFont(12)
                    .foregroundStyle(Theme.Color.appTextMuted)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.top, Spacing.s2)
        .padding(.bottom, Spacing.s2)
        .readableWidth()
        .frame(maxWidth: .infinity)
        .background(Theme.Color.appBg)
        .keepsKeyboardOnTap()
    }
}

/// One answer (board 16): "From Maria's record", each section with the lines it used, drawn as lines are; the note
/// and the day; "Ask again with Said lines" when Said lines were left out.
struct ProfileAskAnswerCard: View {
    let answer: ProfileAskAnswerDTO
    let firstName: String
    let busy: Bool
    let onAskSaid: (() -> Void)?

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            HStack(spacing: 6) {
                Icon(.sparkles, size: 14, color: Theme.Color.magic)
                Text("From \(firstName)'s record")
                    .scaledFont(12, weight: .semibold)
                    .foregroundStyle(Theme.Color.magic)
            }
            .padding(.horizontal, 10)
            .padding(.vertical, Spacing.s1)
            .background(Theme.Color.magicBg, in: Capsule())
            .accessibilityElement(children: .combine)
            ForEach(Array(sections.enumerated()), id: \.offset) { index, section in
                if index > 0 { ProfileRowDivider(inset: 0) }
                VStack(alignment: .leading, spacing: 10) {
                    Text(section.text)
                        .scaledFont(15, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                    ForEach(Array(section.lines.enumerated()), id: \.offset) { position, line in
                        ProfileInkLineView(line: line.sourceLine(at: position))
                    }
                }
            }
            if let footnote {
                Text(footnote)
                    .scaledFont(12)
                    .foregroundStyle(Theme.Color.appTextMuted)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if answer.note != nil, let onAskSaid {
                Button(action: onAskSaid) {
                    Text("Ask again with Said lines").multilineTextAlignment(.leading)
                }
                .scaledFont(13, weight: .semibold)
                .foregroundStyle(Theme.Color.primaryInk)
                .frame(minHeight: 44)
                .pointerHighlightsWords()
                .disabled(busy)
                .accessibilityIdentifier("profileAskWithSaid")
            }
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.top, 14)
        .padding(.bottom, Spacing.s4)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.xl2, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.xl2, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("profileAskAnswer")
    }

    private var sections: [ProfileAskAnswerDTO.Section] {
        answer.sections.filter { !$0.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    }

    /// The server's note and "Answered December 10."
    private var footnote: String? {
        let note = answer.note?.trimmingCharacters(in: .whitespacesAndNewlines)
        let day = ProfileDayText.text(answer.answeredOn).map { "Answered \($0)." }
        let parts = [note, day].compactMap(\.self).filter { !$0.isEmpty }
        return parts.isEmpty ? nil : parts.joined(separator: " ")
    }
}
