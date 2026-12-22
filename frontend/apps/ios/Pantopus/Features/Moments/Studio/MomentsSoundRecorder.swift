//
//  MomentsSoundRecorder.swift
//  Pantopus
//
//  Recording a Moment's sound in the Studio ("Pulse, reinvented" phase 2; CONTRACT 7e): Voice Spark (the person's own
//  voice, up to a minute), place sound and a dot's whisper (three seconds each), as AAC in an .m4a file on the phone.
//  A voice's words come from the phone's own speech recognition, on the device only (no service, no key); where the
//  phone can't, the person types them. Nothing is changed in the sound.
//

import AVFoundation
import Observation
import Speech

/// A sound recorded in the Studio, waiting for its Moment.
struct MomentsStudioRecording: Equatable {
    let file: URL
    let durationMs: Int
    /// A voice's words with their times (from speech, or spread over the voice when typed).
    var words: [MomentSoundWord]?
    /// Wind cleaned from it on the phone (`MomentsSoundCleaner`), and the recording as it was, to undo that.
    var cleaned = false
    var original: URL?
}

@Observable
@MainActor
final class MomentsSoundRecorder {
    enum Kind: String {
        case voice, place, whisper

        /// How long it may be: a minute for a voice, three seconds for place sound and a whisper.
        var seconds: Double {
            self == .voice ? 60 : 3
        }
    }

    enum State: Equatable {
        case idle, asking, recording, hearing, failed(String)
    }

    private(set) var state = State.idle
    private(set) var elapsed: Double = 0
    private var recorder: AVAudioRecorder?
    /// The app window it records in.
    private var window: String?
    private var ticker: Task<Void, Never>?
    private var kind = Kind.voice
    private var category: AVAudioSession.Category?

    var recording: Bool {
        state == .recording
    }

    /// Starts recording (asking for the microphone the first time); it stops by itself at the kind's length.
    func start(_ kind: Kind, finished: @escaping @MainActor (MomentsStudioRecording?) -> Void) async {
        guard state != .recording, state != .asking else { return }
        self.kind = kind
        window = AppScenes.current?.session.persistentIdentifier
        state = .asking
        guard await AVAudioApplication.requestRecordPermission() else {
            state = .failed("Pantopus can't use the microphone. Turn it on in Settings.")
            return
        }
        // Let go while the question was up (`cancel`): nobody would be there to stop it.
        guard state == .asking else { return }
        let session = AVAudioSession.sharedInstance()
        category = session.category
        // A take still being heard ("Hear it") stops first, and the hand-back of the phone's sound that its end leaves
        // pending is called off. Left playing, it was recorded into the new take through the speaker, and half a second
        // after it ended the sound was switched off under the recording, which cut the new take short.
        MomentSoundPlayer.shared.stop()
        MomentsVoiceAudio.begin()
        do {
            try session.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker])
            try session.setActive(true)
        } catch {
            state = .failed("Couldn't start recording. Try again.")
            return
        }
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("moment-sound-\(UUID().uuidString).m4a")
        let settings: [String: Any] = [
            AVFormatIDKey: kAudioFormatMPEG4AAC,
            AVSampleRateKey: 44100,
            AVNumberOfChannelsKey: 1,
            AVEncoderBitRateKey: kind == .voice ? 64000 : 96000
        ]
        guard let made = try? AVAudioRecorder(url: file, settings: settings), made.record(forDuration: kind.seconds) else {
            restoreSession()
            #if targetEnvironment(simulator)
            // A Mac with no sound input gives the simulator no microphone (its input reads no channels): a stand-in
            // tone, so the upload, playback and refusals can be tried there. Never on a phone.
            if let tone = Self.simulatorTone(at: file, seconds: min(kind.seconds, 2.5)) {
                state = .hearing
                let words = kind == .voice ? await Self.words(of: tone) : nil
                state = .idle
                return finished(MomentsStudioRecording(file: tone, durationMs: 2500, words: words))
            }
            #endif
            state = .failed("Couldn't start recording. Try again.")
            return
        }
        recorder = made
        MomentsVoiceAudio.recorder = made
        elapsed = 0
        state = .recording
        ticker = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .milliseconds(100))
                guard let self, let recorder else { return }
                if recorder.isRecording, !windowIsAway {
                    elapsed = recorder.currentTime
                } else {
                    // The kind's length reached: it stopped by itself. Or its window was put away.
                    await finished(finish())
                    return
                }
            }
        }
    }

    /// Its window was put away or closed, and another of the app's is still on screen: the app goes on then, and the
    /// microphone would too, for up to a minute. Never with one window.
    private var windowIsAway: Bool {
        let onScreen = AppScenes.windowScenes.filter(\.isOnScreen)
        guard let window, !onScreen.isEmpty else { return false }
        return !onScreen.contains { $0.session.persistentIdentifier == window }
    }

    /// Stops now; the recording (with a voice's words), or nil when nothing was kept.
    func stop() async -> MomentsStudioRecording? {
        guard state == .recording else { return nil }
        return await finish()
    }

    /// Lets go of a recording in progress without keeping it: the microphone and the sound session go back, and the
    /// half-made file is deleted. For a sheet that closes mid-recording (a swipe down), which used to leave the
    /// microphone on, the session set for recording and the file behind.
    func cancel() {
        ticker?.cancel()
        ticker = nil
        if state == .asking { state = .idle }
        guard let recorder else { return }
        recorder.stop()
        self.recorder = nil
        restoreSession()
        try? FileManager.default.removeItem(at: recorder.url)
        state = .idle
    }

    private func finish() async -> MomentsStudioRecording? {
        ticker?.cancel()
        ticker = nil
        guard let recorder else { return nil }
        let seconds = max(recorder.currentTime, elapsed)
        recorder.stop()
        self.recorder = nil
        restoreSession()
        let file = recorder.url
        let duration = await Self.duration(of: file) ?? seconds
        guard duration >= 0.4 else {
            state = .idle
            try? FileManager.default.removeItem(at: file)
            return nil
        }
        var made = MomentsStudioRecording(file: file, durationMs: Int((min(duration, kind.seconds + 0.4) * 1000).rounded()))
        if kind == .voice {
            state = .hearing
            made.words = await Self.words(of: file)
        }
        state = .idle
        return made
    }

    private func restoreSession() {
        // With two windows, what still plays (a Moment, a voice, Listen on the map) keeps the phone's sound and gives it back.
        if AppScenes.windowScenes.count > 1, MomentsVoiceAudio.isPlaying { return MomentsVoiceAudio.begin() }
        let session = AVAudioSession.sharedInstance()
        try? session.setActive(false, options: .notifyOthersOnDeactivation)
        if let category { try? session.setCategory(category) }
    }

    private static func duration(of file: URL) async -> Double? {
        guard let time = try? await AVURLAsset(url: file).load(.duration), time.seconds.isFinite else { return nil }
        return time.seconds
    }

    /// The longest the phone is given to hear a voice's words (a minute of sound at most).
    private static let hearingLimit: TimeInterval = 30

    /// The words said, with their times, by the phone's own speech recognition on the device; nil where it can't.
    static func words(of file: URL) async -> [MomentSoundWord]? {
        let allowed = await withCheckedContinuation { continuation in
            SFSpeechRecognizer.requestAuthorization { continuation.resume(returning: $0 == .authorized) }
        }
        guard allowed, let recognizer = SFSpeechRecognizer(), recognizer.isAvailable, recognizer.supportsOnDeviceRecognition else {
            return nil
        }
        let request = SFSpeechURLRecognitionRequest(url: file)
        request.requiresOnDeviceRecognition = true
        request.shouldReportPartialResults = false
        return await withCheckedContinuation { continuation in
            let once = MomentsAnswerOnce()
            // Recognition that ends without a last result or an error (it happens) would leave this waiting for good,
            // with the sheet on "Hearing…": after `hearingLimit` it answers with no words, which the person can type.
            let hearing = MomentsHearingTask()
            DispatchQueue.global().asyncAfter(deadline: .now() + hearingLimit) {
                guard once.claim() else { return }
                // Out of time: the recognition itself is stopped too, not only no longer waited for.
                hearing.cancel()
                continuation.resume(returning: nil)
            }
            hearing.task = recognizer.recognitionTask(with: request) { result, error in
                if let result, result.isFinal {
                    let words = result.bestTranscription.segments.prefix(200).map { segment in
                        MomentSoundWord(
                            w: segment.substring,
                            startMs: Int((segment.timestamp * 1000).rounded()),
                            endMs: Int(((segment.timestamp + segment.duration) * 1000).rounded())
                        )
                    }
                    if once.claim() { continuation.resume(returning: words.isEmpty ? nil : Array(words)) }
                } else if error != nil, once.claim() {
                    continuation.resume(returning: nil)
                }
            }
        }
    }

    #if targetEnvironment(simulator)
    /// A quiet tone of `seconds`, written as the recorder would have (the simulator stand-in above).
    private static func simulatorTone(at file: URL, seconds: Double) -> URL? {
        let rate = 44100.0
        guard let format = AVAudioFormat(standardFormatWithSampleRate: rate, channels: 1),
              let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(rate * seconds)),
              let samples = buffer.floatChannelData?[0] else { return nil }
        buffer.frameLength = buffer.frameCapacity
        for index in 0..<Int(buffer.frameLength) {
            samples[index] = Float(sin(2 * Double.pi * 440 * Double(index) / rate) * 0.2)
        }
        let settings: [String: Any] = [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: rate, AVNumberOfChannelsKey: 1]
        do {
            let output = try AVAudioFile(forWriting: file, settings: settings)
            try output.write(from: buffer)
        } catch {
            return nil
        }
        return file
    }
    #endif

    /// Typed words spread evenly over the voice (when the phone couldn't hear them).
    static func spread(_ typed: String, over durationMs: Int) -> [MomentSoundWord]? {
        let words = typed.split(whereSeparator: \.isWhitespace).prefix(200).map(String.init)
        guard !words.isEmpty, durationMs > 0 else { return nil }
        let step = Double(durationMs) / Double(words.count)
        return words.enumerated().map { index, word in
            MomentSoundWord(w: word, startMs: Int(Double(index) * step), endMs: Int(Double(index + 1) * step))
        }
    }
}

/// Lets a callback that may come more than once answer only the first time.
private final class MomentsAnswerOnce: @unchecked Sendable {
    private let lock = NSLock()
    private var answered = false

    func claim() -> Bool {
        lock.lock()
        defer { lock.unlock() }
        guard !answered else { return false }
        answered = true
        return true
    }
}

/// Holds a speech recognition in progress so the time limit can stop it.
private final class MomentsHearingTask: @unchecked Sendable {
    private let lock = NSLock()
    private var held: SFSpeechRecognitionTask?

    var task: SFSpeechRecognitionTask? {
        get { lock.withLock { held } }
        set { lock.withLock { held = newValue } }
    }

    func cancel() {
        task?.cancel()
    }
}
