//
//  MomentsStudioWriteAI.swift
//  Pantopus
//
//  "Write it with AI" in the Studio ("Pulse, reinvented"; founder 2026-11-29: "make sure AI is here to help everywhere
//  in the process"). Today's composer has the card (`PulseComposeAssistCard`); with the switch on, + opens the Studio,
//  which had none. The same request as today's card (`POST /api/ai/draft/post-suggestion`), with `studio: true`: a
//  Moment gets a caption (`postType: "moment"`), a "+ Ask / Kind" post its words and details. Only while the person's
//  own Pantopus AI is on (CONTRACT 7d; the server answers `403 PANTOPUS_AI_OFF` too). The words go into the Studio's
//  own fields for the person to change; Undo puts them back; Post asks "Post this?" once when Pantopus AI wrote parts
//  of what goes out (today's composer's rule). Mirrors the web's `StudioWriteWithAI.tsx` and Android's
//  `MomentsStudioWriteAI.kt`.
//

import Observation
import SwiftUI

/// The Studio's "Write it with AI" for the composer open now (one at a time).
@Observable
@MainActor
final class MomentsStudioWriteAI {
    static let shared = MomentsStudioWriteAI()

    enum Phase: Equatable {
        case idle
        case writing
        /// The words are in; `note` is Pantopus AI's one sentence for the person.
        case suggested(note: String?)
        case failed(String)
    }

    /// What the words were before a suggestion went in.
    private struct Before {
        let caption: String
        let text: String
        let post: MomentsStudioPostDraft
    }

    private(set) var phase: Phase = .idle
    /// "Post this?" is up; Post goes on with `confirmed`.
    var asking = false
    @ObservationIgnored private weak var owner: MomentsComposerModel?
    @ObservationIgnored private var forDraft: MomentsComposerModel.Draft?
    @ObservationIgnored private var before: Before?
    /// The words Pantopus AI put in, to tell when the person has changed them.
    @ObservationIgnored private var wrote: String?
    /// Pantopus AI wrote parts of this picture's words (it stays after the person edits them).
    private var touched = false
    /// The words "Post this?" was answered for.
    @ObservationIgnored private var confirmed: String?
    @ObservationIgnored private var thenPost: (() -> Void)?

    /// The state is this picture's: another composer or another picture starts afresh.
    private func claim(_ model: MomentsComposerModel) {
        guard owner !== model || forDraft != model.draft else { return }
        owner = model
        forDraft = model.draft
        (phase, before, wrote, touched, confirmed, asking, thenPost) = (.idle, nil, nil, false, nil, false, nil)
    }

    func phase(for model: MomentsComposerModel) -> Phase {
        let phase = phase
        return owner === model && forDraft == model.draft ? phase : .idle
    }

    /// Undo stays until the person changes what Pantopus AI wrote.
    func canUndo(_ model: MomentsComposerModel) -> Bool {
        guard owner === model, forDraft == model.draft, before != nil, let wrote else { return false }
        return model.studioWriteWords == wrote
    }

    /// Asks for the words from the photo, the place and what the person wrote, and puts them in.
    func write(_ model: MomentsComposerModel) async {
        claim(model)
        guard phase != .writing, !model.isPosting else { return }
        guard NetworkMonitor.shared.isOnline else {
            phase = .failed("You're offline. Try again when you're back online.")
            return
        }
        let draft = model.draft
        // "Try again" right after a suggestion starts over from what the person wrote, not from the suggestion.
        let written = canUndo(model)
            ? (before.map { model.studioWriteWords(from: $0.caption, $0.text, $0.post) } ?? "")
            : model.studioWriteWords
        var fields = model.studioWriteRequest
        let words = written.trimmingCharacters(in: .whitespacesAndNewlines)
        if !words.isEmpty { fields["body"] = words }
        var still: Data?
        if case let .photo(picture) = draft { still = picture.jpegData(compressionQuality: 0.92) }
        let hasPhoto: Bool = if case .photo = draft { true } else { false }
        guard hasPhoto || !words.isEmpty else {
            phase = .failed("Add a photo or a few words first.")
            return
        }
        phase = .writing
        // The photo goes as a JPEG of at most 1600 px, re-encoded without its EXIF (where and when it was taken).
        let files: [MultipartFile] = await Task.detached(priority: .userInitiated) {
            guard let still, let data = ListingPhotoProcessor.uploadData(from: still) else { return [] }
            return [MultipartFile(fieldName: "photos", filename: "photo-0.jpg", mimeType: "image/jpeg", data: data)]
        }.value
        if hasPhoto, files.isEmpty, words.isEmpty {
            phase = .failed("Couldn't read that photo. Try another one, or write a few words.")
            return
        }
        do {
            let response = try await MultipartUploader.shared.suggestPost(photos: files, fields: fields)
            // The person moved on (another picture, posted, closed): the words are not theirs to fill now.
            guard owner === model, forDraft == model.draft, !model.isPosting else { return dropAnswer(for: model) }
            if before == nil || !canUndo(model) {
                before = Before(caption: model.caption, text: model.text, post: model.studioPost)
            }
            model.applyStudioWrite(response.suggestion)
            wrote = model.studioWriteWords
            touched = true
            phase = .suggested(note: response.note)
        } catch {
            guard owner === model, forDraft == model.draft else { return }
            await Self.rereadSwitchIfOff(error)
            phase = .failed(Self.message(for: error))
        }
    }

    /// An answer that is not filled in. Dropped for this same picture because a Post was going, the chip goes back to
    /// its start: should that Post be refused, it stayed on "Writing…", switched off, for as long as the picture did.
    private func dropAnswer(for model: MomentsComposerModel) {
        if owner === model, forDraft == model.draft { phase = .idle }
    }

    /// Puts the words back as they were before the suggestion.
    func undo(_ model: MomentsComposerModel) {
        guard canUndo(model), let before else { return }
        model.caption = before.caption
        model.text = before.text
        model.studioPost = before.post
        (self.before, wrote, touched, phase) = (nil, nil, false, .idle)
    }

    /// Post: when Pantopus AI wrote parts of what goes out and the person hasn't said "Post" to these words yet, asks
    /// "Post this?" and posts on yes. True when it is asking (the caller waits).
    func asksFirst(_ model: MomentsComposerModel, then post: @escaping () -> Void) -> Bool {
        guard owner === model, forDraft == model.draft, touched else { return false }
        let words = model.studioWriteWords
        guard !words.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, words != confirmed else { return false }
        thenPost = post
        asking = true
        return true
    }

    func confirm(_ model: MomentsComposerModel) {
        confirmed = model.studioWriteWords
        asking = false
        let post = thenPost
        thenPost = nil
        post?()
    }

    func keepEditing() {
        asking = false
        thenPost = nil
    }

    /// The switch is off for this person now (CONTRACT 1): read it again, so the Studio goes back to today's screens.
    private static func rereadSwitchIfOff(_ error: any Error) async {
        if case let APIError.clientError(403, body) = error, body?.contains("PULSE_REINVENTED_OFF") == true {
            await PulseReinventedFlags.shared.recheck()
        }
    }

    private static func message(for error: any Error) -> String {
        let fallback = "Couldn't write it. Try again, or write it yourself."
        switch error {
        case let APIError.clientError(status, body):
            if status == 403, body?.contains("PULSE_REINVENTED_OFF") != true {
                return "Pantopus AI is off for you. Turn it on in Settings."
            }
            return APIError.friendlyClientMessage(body) ?? fallback
        case let APIError.server(_, body):
            return APIError.friendlyClientMessage(body) ?? fallback
        case let apiError as APIError:
            return apiError.errorDescription ?? fallback
        default:
            return fallback
        }
    }
}

extension MomentsComposerModel {
    /// "Write it with AI" is offered: the switch and the person's Pantopus AI are on, and there is a photo or words.
    var offersStudioWrite: Bool {
        guard PulseReinventedFlags.shared.isOn, MomentsStudioAI.shared.on == true, let draft else { return false }
        if case .photo = draft { return true }
        return !studioWriteWords.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    /// It goes to friends only: Friends picked, or no location (a made-up name always goes to people nearby).
    var studioWriteToFriends: Bool {
        !postsUnderMadeUpName && (studioAudience == .friends || noLocationOn)
    }

    /// The words Pantopus AI writes: a post's, a text card's, or the caption.
    var studioWriteWords: String {
        studioWriteWords(from: caption, text, studioPost)
    }

    fileprivate func studioWriteWords(from caption: String, _ text: String, _ post: MomentsStudioPostDraft) -> String {
        if draft == .text { return text }
        return studioPostKind != nil ? post.words : caption
    }

    /// The request, without the words: the kind (a Moment unless one is picked), who it goes to and the place.
    fileprivate var studioWriteRequest: [String: String] {
        var fields = [
            "postType": studioPostKind?.rawValue ?? "moment",
            "studio": "true",
            "audience": studioWriteToFriends ? "connections" : "nearby"
        ]
        if studioPostKind == .event, !studioPost.venue.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            fields["eventVenue"] = studioPost.venue
        }
        if let place = studioWritePlace { fields["place"] = place }
        return fields
    }

    /// The place, for the words: a venue picked, or the name of where it was taken; at home only the town. A name with
    /// a number in it could be an address and never goes.
    private var studioWritePlace: String? {
        guard !noLocationOn, let place else { return nil }
        let picked: String? = if let pickedVenue {
            pickedVenue.name
        } else if place.atHome || showArea {
            place.areaLabel
        } else {
            place.placeLabel
        }
        let name = picked?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return name.isEmpty || name.contains(where: \.isNumber) ? nil : name
    }

    /// Puts the suggestion in the Studio's own fields: the words are replaced; a venue or a time already set stays.
    fileprivate func applyStudioWrite(_ suggestion: AIPostSuggestionResponse.Suggestion) {
        let words = suggestion.body.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !words.isEmpty else { return }
        if draft == .text {
            text = String(words.prefix(Self.textLimit))
        } else if studioPostKind == nil {
            caption = String(words.prefix(Self.captionLimit))
        }
        guard let kind = studioPostKind else { return }
        var post = studioPost
        if draft != .text { post.words = String(words.prefix(MomentsStudioPostDraft.wordsLimit)) }
        switch kind {
        case .event:
            Self.fillEvent(&post, from: suggestion)
        case .lostFound:
            if let type = suggestion.lostFoundType { post.found = type == "found" }
        case .alert:
            if let raw = suggestion.safetyAlertKind, let alertKind = PulseSafetyAlertKind(rawValue: raw) {
                post.alertKind = alertKind
            }
        default:
            break
        }
        studioPost = post
    }

    /// An event's start, end and venue, where the person hasn't set them.
    private static func fillEvent(_ post: inout MomentsStudioPostDraft, from suggestion: AIPostSuggestionResponse.Suggestion) {
        if post.eventStart == nil { post.eventStart = wallClock(suggestion.eventDate) }
        if post.eventEnd == nil, let end = wallClock(suggestion.eventEndDate), post.eventStart.map({ end > $0 }) ?? true {
            post.eventEnd = end
        }
        if post.venue.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, let venue = suggestion.eventVenue {
            post.venue = venue
        }
    }

    /// `YYYY-MM-DDTHH:MM` on this phone's clock.
    private static func wallClock(_ value: String?) -> Date? {
        guard let value else { return nil }
        let format = DateFormatter()
        format.locale = Locale(identifier: "en_US_POSIX")
        format.timeZone = .current
        format.dateFormat = "yyyy-MM-dd'T'HH:mm"
        return format.date(from: value)
    }
}

/// The chip, over the bar: "Write it with AI", then Undo and Try again, with Pantopus AI's note under it. It also
/// holds "Post this?".
struct MomentsStudioWriteChip: View {
    let model: MomentsComposerModel
    @State private var writeAI = MomentsStudioWriteAI.shared
    @Environment(\.appSceneID) private var sceneID

    var body: some View {
        // Always drawn (zero height without a chip), so "Post this?" can show and the read below runs.
        VStack(alignment: .leading, spacing: 6) {
            Color.clear.frame(height: 0)
            if model.offersStudioWrite {
                let phase = writeAI.phase(for: model)
                HStack(spacing: Spacing.s2) {
                    mainButton(phase)
                    if case .suggested = phase, writeAI.canUndo(model) {
                        divider
                        Button("Undo") { writeAI.undo(model) }
                            .buttonStyle(.plain)
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundStyle(.white)
                            .frame(minHeight: 28)
                            .pointerHighlight(cornerRadius: Radii.md)
                            .accessibilityIdentifier("moments.studio.writeAI.undo")
                    }
                }
                .padding(.horizontal, Spacing.s3)
                .padding(.vertical, 4)
                .background(Capsule().fill(Color.black.opacity(0.55)))
                .disabled(model.isPosting)
                if let line = line(phase) {
                    Text(line)
                        .font(.system(size: 13))
                        .foregroundStyle(.white)
                        .padding(.horizontal, Spacing.s3)
                        .padding(.vertical, 6)
                        .background(RoundedRectangle(cornerRadius: 10).fill(Color.black.opacity(0.55)))
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("moments.studio.writeAI.note")
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, Spacing.s4)
        .padding(.bottom, model.offersStudioWrite ? Spacing.s3 : 0)
        // The person's Pantopus AI choice, read once a run while the switch is on (nothing is sent with it off).
        .task { await MomentsStudioAI.shared.read() }
        .alert("Post this?", isPresented: AppScenes.shared.oneWindow($writeAI.asking, "moments.writeAI", in: sceneID)) {
            Button("Keep editing", role: .cancel) { writeAI.keepEditing() }
            Button("Post") { writeAI.confirm(model) }
        } message: {
            let who = model.studioWriteToFriends ? "your friends see it" : "others see it"
            let words = model.studioWriteWords.trimmingCharacters(in: .whitespacesAndNewlines)
            Text("Pantopus AI wrote parts of this. Check that it's right before \(who).\n\n“\(words)”")
        }
    }

    private func mainButton(_ phase: MomentsStudioWriteAI.Phase) -> some View {
        Button {
            Task { await writeAI.write(model) }
        } label: {
            HStack(spacing: Spacing.s2) {
                if phase == .writing {
                    ProgressView().tint(.white).controlSize(.small)
                } else {
                    Icon(.sparkles, size: 16, strokeWidth: 2.2, color: .white)
                }
                Text(title(phase))
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(.white)
            }
            .frame(minHeight: 28)
            .contentShape(Rectangle())
            .pointerHighlight(cornerRadius: Radii.md)
        }
        .buttonStyle(.plain)
        .disabled(phase == .writing)
        .accessibilityHint("Pantopus AI suggests the words from your photo and what you wrote. You check them before posting.")
        .accessibilityIdentifier("moments.studio.writeAI")
    }

    private var divider: some View {
        Rectangle().fill(Color.white.opacity(0.35)).frame(width: 1, height: 16)
    }

    private func title(_ phase: MomentsStudioWriteAI.Phase) -> String {
        switch phase {
        case .writing: "Writing…"
        case .suggested: "Try again"
        case .failed: "Try again"
        case .idle: model.studioPostKind == nil && model.draft != .text ? "Write a caption with AI" : "Write it with AI"
        }
    }

    private func line(_ phase: MomentsStudioWriteAI.Phase) -> String? {
        switch phase {
        case let .suggested(note): note
        case let .failed(message): message
        default: nil
        }
    }
}
