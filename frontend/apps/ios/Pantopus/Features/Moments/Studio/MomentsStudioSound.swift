//
//  MomentsStudioSound.swift
//  Pantopus
//
//  The Studio's Sound ("Pulse, reinvented" phase 2: Voice Spark and place sound; CONTRACT 7e). On a photo or video
//  Moment under the person's own name (a voice tells who someone is: never under a made-up name). Voice Spark is the
//  person's own voice, up to a minute, with their exact words lit as they are said; place sound is three seconds of
//  where they are. A Moment carries one of the two; a whisper dot (Illuminate) carries its own three seconds. They go
//  up after the Moment is made, as its media do.
//

import SwiftUI

extension MomentsComposerModel {
    /// Sound goes on a photo or a video under the person's own name.
    var offersSound: Bool {
        // A Moment's own: a Post's first photo (`onPostPhoto`) carries no voice, place sound or whisper, and neither does
        // a picture posted as a kind (Ask, Event…), so Sound isn't offered while one is picked.
        offersDots && !postsUnderMadeUpName && marking.studio?.onPostPhoto != true && studioPostKind == nil
    }

    var studioVoice: MomentsStudioRecording? {
        offersSound ? marking.studio?.voice : nil
    }

    var studioPlace: MomentsStudioRecording? {
        offersSound ? marking.studio?.place : nil
    }

    /// A voice recorded (or taken off): its words fill in; a voice replaces place sound.
    func setStudioVoice(_ recording: MomentsStudioRecording?) {
        if marking.studio == nil { marking.studio = MomentsStudioTools() }
        let before = marking.studio?.voice
        MomentsStudioTakes.drop(before, keeping: recording)
        if recording != nil { MomentsStudioTakes.drop(marking.studio?.place) }
        marking.studio?.voice = recording
        // The same take with the wind cleaned (or put back) keeps the words already typed for it.
        let sameTake = recording.map { new in before.map { new.original == $0.file || $0.original == new.file } ?? false } ?? false
        if !sameTake { marking.studio?.voiceWords = recording?.words?.map(\.w).joined(separator: " ") ?? "" }
        if recording != nil { marking.studio?.place = nil }
    }

    func setStudioPlace(_ recording: MomentsStudioRecording?) {
        if marking.studio == nil { marking.studio = MomentsStudioTools() }
        MomentsStudioTakes.drop(marking.studio?.place, keeping: recording)
        if recording != nil { MomentsStudioTakes.drop(marking.studio?.voice) }
        marking.studio?.place = recording
        if recording != nil {
            marking.studio?.voice = nil
            marking.studio?.voiceWords = ""
        }
    }

    func setWhisper(_ recording: MomentsStudioRecording?, dot: String) {
        MomentsStudioTakes.drop(marking.studio?.whispers[dot], keeping: recording)
        marking.studio?.whispers[dot] = recording
    }

    /// The composer closed without posting, or the Studio handed the draft back to today's composer: the sounds and the
    /// Live Photo's clip it held go with it (I-H4). What is going up now is left to its send.
    func dropStudioFiles() {
        guard let tools = marking.studio else { return }
        MomentsStudioTakes.drop(tools.voice)
        MomentsStudioTakes.drop(tools.place)
        tools.whispers.values.forEach { MomentsStudioTakes.drop($0) }
        if let clip = tools.motion { try? FileManager.default.removeItem(at: clip.file) }
        marking.studio?.motion = nil
    }

    /// The voice's words as they go out: as heard, or, once the person changed them, spread over the voice.
    private var voiceWordsOut: [MomentSoundWord]? {
        guard let voice = studioVoice else { return nil }
        let typed = (marking.studio?.voiceWords ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if let heard = voice.words, heard.map(\.w).joined(separator: " ") == typed { return heard }
        return MomentsSoundRecorder.spread(typed, over: voice.durationMs)
    }

    /// Whether a voice, a place's sound or a whisper goes with this Moment (`uploadStudioSounds`).
    var hasStudioSound: Bool {
        offersSound && (studioVoice != nil || studioPlace != nil || marking.studio?.whispers.isEmpty == false)
    }

    /// After Post: the Moment's voice or place sound, and its whispers, go up (switch on only; under one's own name).
    func uploadStudioSounds(to moment: MomentDTO?) {
        guard let moment, offersSound else { return }
        var sends: [MomentsSoundSend] = []
        if let voice = studioVoice { sends.append(MomentsSoundSend(kind: "voice", recording: voice, words: voiceWordsOut)) }
        if let place = studioPlace { sends.append(MomentsSoundSend(kind: "place", recording: place)) }
        let sentDots = Set((studioDots ?? []).filter { $0.kind == .whisper }.map(\.id))
        for (dot, whisper) in marking.studio?.whispers ?? [:] where sentDots.contains(dot) {
            sends.append(MomentsSoundSend(kind: "whisper", recording: whisper, dot: dot))
        }
        guard !sends.isEmpty else { return }
        // Theirs until they are up: the draft may let these takes go meanwhile (the next picture of several, the Studio
        // closing), and that never removes a file a send has yet to read.
        let files = sends.flatMap { [$0.recording.file, $0.recording.original].compactMap { $0 } }
        MomentsStudioTakes.sending.formUnion(files)
        Task { @MainActor in
            let hold = MomentsStudioTakes.hold("Moment sound")
            defer {
                hold.end()
                MomentsStudioTakes.sending.subtract(files)
            }
            var refused: [(what: String, why: String)] = []
            for send in sends {
                if let why = await send.upload(momentId: moment.id) { refused.append((send.what, why)) }
            }
            // The Studio has usually closed by now: one alert tells the author what isn't on their Moment, and why.
            if let first = refused.first {
                let title = refused.count == 1 ? "\(first.what) wasn't added" : "Some of your sound wasn't added"
                await MomentsSoundRefusalAlert.show(title, refused.count == 1 ? first.why : refused.map(\.why).joined(separator: "\n"))
            }
        }
    }
}

/// The files of the Studio's sound takes (I-H4). A take that leaves the draft (recorded again, taken off, its dot
/// removed, its picture let go) takes its file with it; before, each stayed in the temporary folder for good.
@MainActor
enum MomentsStudioTakes {
    /// Files a send is still to read; the send removes them itself.
    static var sending: Set<URL> = []
    /// The seconds before each try of a send, five in all over about a minute. A lost connection or a server fault is
    /// tried again; two quick tries gave up while the Moment's own picture was still going up on the same weak signal.
    static let waits: [Double] = [0, 2, 6, 14, 30]

    /// The short time the system gives to finish once the app is left, for a send: without it a try in flight stopped
    /// there. Handed back by `end()`, or by the system when the time is up (the tries go on when the app is back).
    static func hold(_ name: String) -> MomentsBackgroundHold {
        let hold = MomentsBackgroundHold()
        hold.id = UIApplication.shared.beginBackgroundTask(withName: name) { hold.end() }
        return hold
    }

    /// Removes `old`'s files, but for those `new` still uses (the same take with its wind cleaned, or put back).
    static func drop(_ old: MomentsStudioRecording?, keeping new: MomentsStudioRecording? = nil) {
        guard let old else { return }
        let kept = Set([new?.file, new?.original].compactMap { $0 }).union(sending)
        for file in [old.file, old.original].compactMap({ $0 }) where !kept.contains(file) {
            try? FileManager.default.removeItem(at: file)
        }
    }
}

/// One sound going up for a Moment just made.
struct MomentsSoundSend {
    let kind: String
    let recording: MomentsStudioRecording
    var dot: String?
    var words: [MomentSoundWord]?

    /// "Your voice", for the words that tell its author it wasn't added.
    var what: String {
        switch kind {
        case "voice": "Your voice"
        case "place": "Your place sound"
        default: "Your whisper"
        }
    }

    /// Sends it; nil when it went on, else what to tell its author: the server's own sentence where it gave one. A
    /// server fault or a lost connection is tried again (`MomentsStudioTakes.waits`), and the take is kept for it: it
    /// goes once it is up or the server has said no. `403 PULSE_REINVENTED_OFF` reads the switch again at once (CONTRACT 7e).
    @MainActor
    func upload(momentId: String) async -> String? {
        var kept = false
        defer {
            if !kept {
                try? FileManager.default.removeItem(at: recording.file)
                if let original = recording.original { try? FileManager.default.removeItem(at: original) }
            }
        }
        guard let data = try? Data(contentsOf: recording.file) else { return "It couldn't be read on your iPhone." }
        var fields = ["kind": kind, "duration_ms": String(recording.durationMs)]
        if let dot { fields["dot"] = dot }
        if recording.cleaned { fields["cleaned"] = "true" }
        if let words, let json = try? JSONEncoder().encode(words) { fields["words"] = String(data: json, encoding: .utf8) }
        let file = MultipartFile(fieldName: "file", filename: "\(kind).m4a", mimeType: "audio/mp4", data: data)
        var failure = StudioPlayFailure(status: 0, code: nil, words: nil)
        kept = true
        for wait in MomentsStudioTakes.waits {
            if wait > 0 { try? await Task.sleep(for: .seconds(wait)) }
            guard let answer = try? await MultipartUploader.shared.uploadMomentSound(momentId: momentId, file: file, fields: fields) else {
                // A lost connection: again.
                continue
            }
            // A server fault: again; any other answer stands, and the take goes with it.
            kept = answer.status >= 500
            if (200..<300).contains(answer.status) { return nil }
            let json = (try? JSONSerialization.jsonObject(with: answer.body)) as? [String: Any]
            failure = StudioPlayFailure(status: answer.status, code: json?["code"] as? String, words: json?["error"] as? String)
            if failure.code == "PULSE_REINVENTED_OFF" { await PulseReinventedFlags.shared.recheck() }
            guard kept else { break }
        }
        // All retries are exhausted: remove the temporary audio files before exiting.
        kept = false
        return failure.message("It couldn't be sent. Try again on a new Moment.")
    }
}

/// The one alert that tells a Moment's author its sound wasn't added, over whatever is on screen once the Studio closed.
@MainActor
enum MomentsSoundRefusalAlert {
    static func show(_ title: String, _ message: String) async {
        // Let the Studio's own cover finish closing first.
        try? await Task.sleep(for: .milliseconds(700))
        guard let top = topViewController() else { return }
        let alert = UIAlertController(title: title, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default))
        top.present(alert, animated: true)
    }

    private static func topViewController() -> UIViewController? {
        var top = AppScenes.currentWindow?.rootViewController
        while let presented = top?.presentedViewController, !presented.isBeingDismissed {
            top = presented
        }
        return top
    }
}

/// The Studio's Sound sheet: your voice (with your words) or place sound, one of the two.
struct MomentsStudioSoundSheet: View {
    let model: MomentsComposerModel
    let onDone: () -> Void

    /// Held outside this view (`MomentsStudioBegun`), so a fold in the middle of a recording keeps it going.
    private var recorder: MomentsSoundRecorder {
        model.marking.begun.recorder
    }

    private var recordingKind: Binding<MomentsSoundRecorder.Kind?> {
        Bindable(model.marking).begun.recordingKind
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                Text("A Moment carries your voice or its place sound, one of the two.")
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                head("Your voice", "Up to a minute, with your words lit as you say them")
                MomentsSoundRecordRow(
                    recorder: recorder, kind: .voice, kept: model.studioVoice, recordingKind: recordingKind
                ) { [picture = model.draft] take in
                    // Hearing the words takes a while: a take that arrives once the Studio holds another picture isn't
                    // that picture's voice, and goes.
                    guard model.draft == picture else { return MomentsStudioTakes.drop(take) }
                    model.setStudioVoice(take)
                }
                if model.studioVoice != nil {
                    words
                }
                head("Place sound", "Three seconds of where you are")
                MomentsSoundRecordRow(recorder: recorder, kind: .place, kept: model.studioPlace, recordingKind: recordingKind) {
                    model.setStudioPlace($0)
                }
                if case let .failed(words) = recorder.state {
                    Text(words)
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, Spacing.s4)
            .padding(.top, Spacing.s5)
            .padding(.bottom, Spacing.s4)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("moments.studio.sound")
        // What is inside scrolls at every rest; the sheet moves only by its grabber (PHASE-6 G).
        .presentationContentInteraction(.scrolls)
        // While the voice's words are being heard (up to 30 seconds) the sheet stays, and so Post, under it, waits:
        // closed then, the Moment went without its voice.
        .interactiveDismissDisabled(recorder.state == .hearing)
        // Beside the canvas on a big screen, the panel's X waits the same way (`MomentsStudioToolPanel`).
        .studioPanelClosable(recorder.state != .hearing)
        .studioToolHolds(recorder.state == .recording)
        // Closed: what was playing stops. A recording in progress is let go by `studioToolClosed`.
        .onDisappear { MomentSoundPlayer.shared.stop() }
    }

    private var words: some View {
        VStack(alignment: .leading, spacing: 4) {
            TextField(
                "",
                text: Binding(
                    get: { model.marking.studio?.voiceWords ?? "" },
                    set: { model.marking.studio?.voiceWords = String($0.prefix(1200)) }
                ),
                prompt: Text("Your words, as you said them").foregroundColor(Theme.Color.appTextSecondary),
                axis: .vertical
            )
            .font(.system(size: 15))
            .foregroundStyle(Theme.Color.appText)
            .lineLimit(2...5)
            .padding(12)
            .typesInFieldOnTap()
            .background(RoundedRectangle(cornerRadius: Radii.md).fill(Theme.Color.appSurfaceRaised))
            .accessibilityLabel("Your words, as you said them")
            .accessibilityIdentifier("moments.studio.sound.words")
            Text(model.studioVoice?.words == nil
                ? "Your phone couldn't turn this into words. Type what you said; it shows as you speak."
                : "Your phone heard these words. Fix anything it got wrong.")
                .font(.system(size: 12.5))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private func head(_ title: String, _ line: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title)
                .font(.system(size: 15, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            Text(line)
                .font(.system(size: 13))
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
    }
}

/// Record (tap to start, tap to stop; it stops by itself at the kind's length), hear it back, take it off.
struct MomentsSoundRecordRow: View {
    let recorder: MomentsSoundRecorder
    let kind: MomentsSoundRecorder.Kind
    let kept: MomentsStudioRecording?
    @Binding var recordingKind: MomentsSoundRecorder.Kind?
    let onChange: (MomentsStudioRecording?) -> Void
    private let player = MomentSoundPlayer.shared

    private var mine: Bool {
        recordingKind == kind && (recorder.recording || recorder.state == .hearing || recorder.state == .asking)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            controls
            if let kept, !mine { MomentsSoundWindChip(kept: kept, onChange: onChange) }
            // A whisper's row stands by itself in Illuminate, with nothing beside it to say why no recording began (the
            // microphone is off for Pantopus): the button looked as if it did nothing.
            if kind == .whisper, recordingKind == kind, case let .failed(words) = recorder.state {
                Text(words)
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private var controls: some View {
        HStack(spacing: Spacing.s2) {
            // A take that came to nothing (stopped at once, or cut off as it began) leaves the one kept: passed on as
            // "none", it took the kept take off, and a voice's corrected words with it.
            if mine, recorder.recording {
                chip("Stop · \(Self.time(recorder.elapsed)) / \(Self.time(kind.seconds))", icon: .square, on: true) {
                    Task { if let made = await recorder.stop() { onChange(made) } }
                }
            } else if mine, recorder.state == .hearing {
                chip("Hearing your words…", icon: .mic, on: false) {}
            } else {
                chip(kept == nil ? (kind == .voice ? "Record your voice" : "Record 3 seconds") : "Record again", icon: .mic, on: false) {
                    recordingKind = kind
                    Task {
                        await recorder.start(kind) { made in if let made { onChange(made) } }
                    }
                }
                .disabled(recorder.recording || recorder.state == .hearing)
            }
            if let kept, !mine {
                // Not while another row records: playing takes the phone's sound from the recording.
                chip("Hear it", icon: .play, on: false) { player.play(kept.file, on: "studio") }
                    .disabled(recorder.recording)
                Button { onChange(nil) } label: {
                    Icon(.trash, size: 16, strokeWidth: 2.2, color: Theme.Color.appTextSecondary)
                        .frame(width: 38, height: 38)
                        .contentShape(Rectangle())
                        .pointerHighlight(cornerRadius: Radii.md)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Take the sound off")
                .accessibilityIdentifier("moments.studio.sound.\(kind.rawValue).off")
            }
        }
    }

    static func time(_ seconds: Double) -> String {
        let whole = Int(seconds.rounded(.down))
        return "\(whole / 60):\(String(format: "%02d", whole % 60))"
    }

    private func chip(_ words: String, icon: PantopusIcon, on: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 6) {
                Icon(icon, size: 15, strokeWidth: 2.2, color: on ? .white : Theme.Color.primaryTint)
                Text(words)
                    .font(.system(size: 14.5, weight: .semibold))
                    .foregroundStyle(on ? Color.white : Theme.Color.appText)
                    .monospacedDigit()
            }
            .padding(.horizontal, 12)
            .frame(height: 38)
            .background(Capsule().fill(on ? Theme.Color.primarySolid : Theme.Color.appSurfaceRaised))
            .overlay(Capsule().stroke(Theme.Color.appBorder, lineWidth: on ? 0 : 1))
            .contentShape(Capsule())
            .pointerLift(cornerRadius: Radii.pill)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("moments.studio.sound.\(kind.rawValue)")
    }
}

/// "Clean the wind": a cleaned copy made on the phone, marked as cleaned; a second tap puts the original back.
struct MomentsSoundWindChip: View {
    let kept: MomentsStudioRecording
    let onChange: (MomentsStudioRecording?) -> Void
    @State private var cleaning = false

    var body: some View {
        Button {
            Task { await toggle() }
        } label: {
            HStack(spacing: 6) {
                if cleaning {
                    ProgressView().controlSize(.small)
                } else {
                    Icon(kept.cleaned ? .check : .wind, size: 15, strokeWidth: 2.2, color: Theme.Color.primaryTint)
                }
                Text(cleaning ? "Cleaning the wind…" : kept.cleaned ? "Wind cleaned · your sound says so" : "Clean the wind")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
            }
            .padding(.horizontal, 12)
            .frame(height: 34)
            .background(Capsule().fill(Theme.Color.appSurfaceRaised))
            .overlay(Capsule().stroke(Theme.Color.appBorder, lineWidth: 1))
            .contentShape(Capsule())
            .pointerLift(cornerRadius: Radii.pill)
        }
        .buttonStyle(.plain)
        .disabled(cleaning)
        .accessibilityLabel(kept
            .cleaned ? "Wind cleaned. Tap to put the sound back as it was." : "Clean the wind from this sound, on your iPhone")
        .accessibilityIdentifier("moments.studio.sound.wind")
    }

    private func toggle() async {
        if kept.cleaned, let original = kept.original {
            try? FileManager.default.removeItem(at: kept.file)
            return onChange(MomentsStudioRecording(file: original, durationMs: kept.durationMs, words: kept.words))
        }
        cleaning = true
        defer { cleaning = false }
        guard let made = await MomentsSoundCleaner.clean(kept.file) else { return }
        let cleaned = MomentsStudioRecording(file: made, durationMs: kept.durationMs, words: kept.words, cleaned: true, original: kept.file)
        onChange(cleaned)
    }
}
