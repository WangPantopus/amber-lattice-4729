//
//  MomentMailIt.swift
//  Pantopus
//
//  "Mail it" ("Pulse, reinvented" phase 3, PHASE-3 piece 9; board B11; CONTRACT 8j): the author sends their own
//  Moment's picture as an ordinary letter in today's Mail tab. The server first keeps the picture as one of the
//  sender's own mail enclosures (`POST /api/reinvented/moments/:id/enclosure`); the letter then goes through today's
//  `POST /api/mailbox/send`, so every rule of today's letters applies: writing to someone else is today's `mail_extras`,
//  and blocks, the stamp and the recipient's own mail settings all hold. It reads like the morning postcards: "A
//  postcard from Ivy", the words, "<place> · <day>". Offered in the viewer's options on one's own Moment with a
//  picture; the viewer closes and the form opens over Pulse. Only while the switch is on and the Mailbox is.
//  Words as the web's `mailit/MailIt.tsx`.
//

import Observation
import SwiftUI

/// `POST /api/reinvented/moments/:id/enclosure`: the picture kept as one of the sender's own mail enclosures.
private struct MailItEnclosed: Decodable {
    struct Enclosure: Decodable {
        let ref: String
    }

    let enclosure: Enclosure
    let place: String?
}

/// Today's `POST /api/mailbox/send` with a letter and its enclosure (the structured form the web sends).
private struct MailItLetter: Encodable {
    struct Recipient: Encodable {
        let mode = "user"
        let userId: String
    }

    struct Envelope: Encodable {
        let type = "letter"
        let subject: String
    }

    struct Body: Encodable {
        struct Payload: Encodable {
            let bodyFormat = "plain_text"
        }

        let format = "mailjson_v1"
        let mimeType = "application/json"
        let title: String
        let content: String
        let attachments: [String]
        let payload = Payload()
    }

    struct Tracking: Encodable {
        let source = "pulse_mail_it_ios"
    }

    let recipient: Recipient
    let envelope: Envelope
    let object: Body
    let tracking = Tracking()
}

enum MomentMailIt {
    /// Offered on one's own Moment with a picture, under one's own name, not a live guess spot, not an unopened relic.
    @MainActor
    static func offers(_ moment: MomentDTO?, mine: Bool) -> Bool {
        guard PulseReinventedFlags.shared.isOn, LaunchFeatures.mailbox, mine, let moment else { return false }
        guard moment.kind == .photo || moment.kind == .video, !moment.together.underPenName else { return false }
        if moment.guess != nil, moment.state == .live { return false }
        return moment.together.seal?.open != false
    }

    /// From the viewer's options: the viewer closes, then the form opens over Pulse.
    @MainActor
    static func open(_ moment: MomentDTO, from viewer: MomentsViewerModel) {
        viewer.close()
        Task {
            try? await Task.sleep(for: .milliseconds(600))
            let prompt = MomentMailItPrompt.shared
            prompt.shown = false
            prompt.moment = moment
            // The app's root presents the form: if it couldn't (another sheet is up), the Moment must not surface later.
            try? await Task.sleep(for: .seconds(3))
            if !prompt.shown, prompt.moment?.id == moment.id { prompt.moment = nil }
        }
    }

    /// The letter's own words, as the morning postcards are written (CONTRACT 8j): "A postcard from <first name>".
    fileprivate static func subject(_ moment: MomentDTO) -> String {
        let first = (moment.author.firstName ?? moment.author.name).split(separator: " ").first.map(String.init) ?? "me"
        return "A postcard from \(first)"
    }

    /// Its last line: "<place> · <day>".
    fileprivate static func footer(_ moment: MomentDTO, place: String?) -> String {
        let day = moment.createdAtDate?.formatted(.dateTime.month(.abbreviated).day())
        return [place, day].compactMap { $0 }.joined(separator: " · ")
    }

    fileprivate static func enclosure(_ id: String) -> Endpoint {
        Endpoint(
            method: .post,
            path: "/api/reinvented/moments/\(id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id)/enclosure",
            body: [String: String]()
        )
    }

    fileprivate static func send(_ letter: MailItLetter) -> Endpoint {
        Endpoint(method: .post, path: "/api/mailbox/send", body: letter)
    }
}

@Observable
@MainActor
final class MomentMailItPrompt {
    static let shared = MomentMailItPrompt()
    var moment: MomentDTO?
    /// The form appeared for `moment` (set by the form itself).
    @ObservationIgnored var shown = false
}

/// The new Pulse hosts the form (`ReinventedPulseView`).
struct MomentMailItHost: ViewModifier {
    @State private var prompt = MomentMailItPrompt.shared
    @Environment(\.appSceneID) private var sceneID

    func body(content: Content) -> some View {
        content.sheet(item: AppScenes.shared.oneWindow($prompt.moment, "moments.mailIt", in: sceneID)) { moment in
            // Closes its own form only: "Mailed" closes it a moment later, and by then another Moment's form may be open.
            MomentMailItForm(moment: moment) { if prompt.moment?.id == moment.id { prompt.moment = nil } }
                // Page-wide on an iPad, where the letter as it will read stands beside the form.
                .presentationSizingPageFittedOnIPad([.medium, .large], dragIndicator: .visible)
        }
    }
}

/// "Mail it": to whom (yourself; others while today's `mail_extras` is on), the words, and the send.
struct MomentMailItForm: View {
    let moment: MomentDTO
    let onDone: () -> Void
    @State private var to: String?
    @State private var words: String
    @State private var busy = false
    @State private var error: String?
    @State private var sent: String?
    @State private var people = MomentsStudioConnections.shared
    /// The sheet's own width, read on a big screen (an iPad window, the open Duo) only.
    @State private var width: CGFloat = 0
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    init(moment: MomentDTO, onDone: @escaping () -> Void) {
        self.moment = moment
        self.onDone = onDone
        _words = State(initialValue: Self.firstWords(of: moment))
    }

    /// The words the form opens with: the Moment's own.
    private static func firstWords(of moment: MomentDTO) -> String {
        (moment.caption ?? moment.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// Something was written, or someone chosen, that isn't mailed yet.
    private var holdsWords: Bool {
        sent == nil && (to != nil || words != Self.firstWords(of: moment))
    }

    /// The postcard's width beside the form: what a phone-wide column for the form leaves of the sheet. nil on phones, in
    /// a sheet without that room, and at accessibility text sizes.
    private var postcardWidth: CGFloat? {
        guard WideLayout.isBigScreen, !dynamicTypeSize.isAccessibilitySize else { return nil }
        let room = width - 2 * Spacing.s4 - WideLayout.gap - WideLayout.minimumColumn
        return room >= MomentMailItPostcard.narrowest ? min(room, MomentMailItPostcard.widest) : nil
    }

    var body: some View {
        // On a big screen the letter as it will read stands beside the form, its words following what is typed.
        HStack(alignment: .top, spacing: WideLayout.gap) {
            if let postcardWidth {
                MomentMailItPostcard(moment: moment, words: words, width: postcardWidth)
            }
            letter
        }
        .frame(minWidth: 0, maxWidth: WideLayout.isBigScreen ? .infinity : nil, alignment: .leading)
        .padding(Spacing.s4)
        .background(Theme.Color.appBg)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .task { if LaunchFeatures.mailExtras { await people.readIfNeeded() } }
        // On a big screen a tap beside the sheet doesn't drop changed words; Cancel does. While the letter is being mailed the
        // sheet stays, on a phone too: only it says when that failed.
        .keepsTypedWords(sent == nil && words != Self.firstWords(of: moment), isBusy: busy)
        .onAppear { MomentMailItPrompt.shared.shown = true }
        .mailClosesOnEscape("Cancel", dropsWords: busy || holdsWords, perform: onDone)
        .accessibilityIdentifier("together.mailIt")
    }

    private var letter: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Label { Text("Mail it") } icon: { Icon(.mail, size: 16, strokeWidth: 2.2, color: Theme.Color.primaryTint) }
                .font(.system(size: 18, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            if let sent {
                Text(sent)
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityIdentifier("together.mailIt.sent")
            } else {
                form
            }
            Spacer(minLength: 0)
        }
    }

    @ViewBuilder
    private var form: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("To")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Theme.Color.appTextSecondary)
            Picker("To", selection: $to) {
                Text("Yourself, in your Mail").tag(String?.none)
                if LaunchFeatures.mailExtras {
                    ForEach(people.people, id: \.id) { person in
                        Text(person.name).tag(String?.some(person.id))
                    }
                }
            }
            .pickerStyle(.menu)
            .disabled(busy)
            .accessibilityIdentifier("together.mailIt.to")
        }
        VStack(alignment: .leading, spacing: 4) {
            Text("Words")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Theme.Color.appTextSecondary)
            TextField("A few words to go with it", text: $words, axis: .vertical)
                .lineLimit(3...6)
                .textFieldStyle(.roundedBorder)
                .disabled(busy)
                .onChange(of: words) { _, new in if new.count > 2000 { words = String(new.prefix(2000)) } }
                .accessibilityIdentifier("together.mailIt.words")
        }
        Text("It goes as a letter with this photo, by today’s mail rules.")
            .font(.system(size: 12.5))
            .foregroundStyle(Theme.Color.appTextSecondary)
        if let error {
            Text(error)
                .font(.system(size: 13.5))
                .foregroundStyle(Theme.Color.error)
                .fixedSize(horizontal: false, vertical: true)
        }
        HStack(spacing: Spacing.s2) {
            Button("Cancel") { onDone() }
                .buttonStyle(.bordered)
                .disabled(busy)
            Button { Task { await send() } } label: {
                Text(busy ? "Mailing…" : "Mail it").frame(minWidth: 96)
            }
            .buttonStyle(.borderedProminent)
            .tint(Theme.Color.primarySolid)
            .disabled(busy)
            .accessibilityIdentifier("together.mailIt.send")
        }
    }

    private func send() async {
        guard !busy, case let .signedIn(user) = AuthManager.shared.state else { return }
        let account = user.id
        busy = true
        error = nil
        defer { busy = false }
        do {
            let kept: MailItEnclosed = try await MomentsAPI.send(MomentMailIt.enclosure(moment.id))
            // Written as the morning postcards are (CONTRACT 8j): the subject, the words, the place and day.
            let subject = MomentMailIt.subject(moment)
            let footer = MomentMailIt.footer(moment, place: kept.place)
            let trimmed = words.trimmingCharacters(in: .whitespacesAndNewlines)
            let content = [trimmed.isEmpty ? nil : trimmed, footer.isEmpty ? nil : footer].compactMap { $0 }.joined(separator: "\n\n")
            let letter = MailItLetter(
                recipient: .init(userId: to ?? account),
                envelope: .init(subject: subject),
                object: .init(title: subject, content: content, attachments: [kept.enclosure.ref])
            )
            try await MomentsAPI.send(MomentMailIt.send(letter))
            let name = to.flatMap { id in people.people.first { $0.id == id }?.name }
            sent = name.map { "Mailed. It’s in \($0)’s Mail." } ?? "Mailed. It’s in your Mail."
            try? await Task.sleep(for: .milliseconds(1600))
            onDone()
        } catch let failure as MomentsFailure {
            // The server's own words (a letter to someone else while `mail_extras` is off says so).
            error = failure.message
            await PulseReinventedFlags.shared.recheck()
        } catch {
            self.error = "Couldn’t mail it. Try again."
        }
    }
}

/// The letter as it will read: the Moment's picture, "A postcard from Ivy", the words as they are typed, and
/// "<place> · <day>".
private struct MomentMailItPostcard: View {
    /// Narrower than this the picture says too little; wider, it stops growing.
    static let narrowest: CGFloat = 160
    static let widest: CGFloat = 320

    let moment: MomentDTO
    let words: String
    let width: CGFloat

    /// The picture's own shape, so none of it is cut; 3:4 for one that doesn't say.
    private var shape: CGFloat {
        guard let across = moment.width, let down = moment.height, across > 0, down > 0 else { return 3 / 4 }
        return across / down
    }

    /// As tall as its shape makes it at the postcard's width; a tall one stops where the form beside it would look short.
    private var pictureHeight: CGFloat {
        min((width - 2 * Spacing.s3) / shape, 320)
    }

    private var typed: String {
        words.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            ReinventedAtlasPicture(moment: moment)
                .aspectRatio(shape, contentMode: .fit)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                // Shorter where the sheet is: at half height on the open Duo, the picture gives way to the words.
                .frame(maxWidth: .infinity, idealHeight: pictureHeight, maxHeight: pictureHeight)
                .accessibilityHidden(true)
            Text(MomentMailIt.subject(moment))
                .font(.system(size: 15, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
            if !typed.isEmpty {
                Text(typed)
                    .font(.system(size: 13.5))
                    .foregroundStyle(Theme.Color.appText)
                    .lineLimit(5)
            }
            Text(MomentMailIt.footer(moment, place: moment.placeLabel.isEmpty ? nil : moment.placeLabel))
                .font(.system(size: 12.5))
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
        .padding(Spacing.s3)
        .frame(width: width, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).fill(Theme.Color.appSurface))
        .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("together.mailIt.postcard")
    }
}
