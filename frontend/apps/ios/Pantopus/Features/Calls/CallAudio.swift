//
//  CallAudio.swift
//  Pantopus
//
//  Where a call's sound goes: the earpiece, the speaker or a headset; and the
//  tones of a call that waits. CallKit turns the audio session on and off; a
//  call the app rings by itself does so here.
//

import AVFAudio
import AVFoundation
import Observation
import UIKit
@preconcurrency import WebRTC

@MainActor
@Observable
final class CallAudio {
    /// The sound comes out of the loudspeaker.
    private(set) var isOnSpeaker = false
    /// The phone has an earpiece to go back to (an iPad has none).
    private(set) var hasEarpiece = !WideLayout.isPad
    /// A headset, a car or another speaker is connected: the person picks from the system's list.
    private(set) var hasOtherRoutes = false

    @ObservationIgnored private var didChoose = false
    @ObservationIgnored private var isWatchingEar = false
    @ObservationIgnored private var tone: AVAudioPlayer?
    @ObservationIgnored private var observer: (any NSObjectProtocol)?

    /// Before the session is turned on: what kind of sound this is.
    func prepare() {
        didChoose = false
        let session = RTCAudioSession.sharedInstance()
        // CallKit decides when the microphone may start, so WebRTC must not turn it on by itself.
        session.useManualAudio = true
        session.isAudioEnabled = false
        let voice = RTCAudioSessionConfiguration.webRTC()
        voice.category = AVAudioSession.Category.playAndRecord.rawValue
        voice.mode = AVAudioSession.Mode.voiceChat.rawValue
        voice.categoryOptions = [.allowBluetooth]
        session.lockForConfiguration()
        try? session.setConfiguration(voice)
        session.unlockForConfiguration()
        observer = observer ?? NotificationCenter.default.addObserver(
            forName: AVAudioSession.routeChangeNotification, object: nil, queue: .main
        ) { [weak self] _ in
            MainActor.assumeIsolated { self?.readRoute() }
        }
    }

    /// CallKit turned the session on.
    func systemStarted(_ session: AVAudioSession) {
        RTCAudioSession.sharedInstance().audioSessionDidActivate(session)
        RTCAudioSession.sharedInstance().isAudioEnabled = true
        readRoute()
    }

    func systemStopped(_ session: AVAudioSession) {
        RTCAudioSession.sharedInstance().audioSessionDidDeactivate(session)
        RTCAudioSession.sharedInstance().isAudioEnabled = false
    }

    /// Without CallKit (the simulator).
    func startByItself() {
        let session = RTCAudioSession.sharedInstance()
        session.lockForConfiguration()
        try? session.setActive(true)
        session.unlockForConfiguration()
        session.isAudioEnabled = true
        readRoute()
    }

    func stop(byItself: Bool) {
        stopTone()
        watchesEar(false)
        if let observer { NotificationCenter.default.removeObserver(observer) }
        observer = nil
        guard byItself else { return }
        let session = RTCAudioSession.sharedInstance()
        session.isAudioEnabled = false
        session.lockForConfiguration()
        try? session.setActive(false)
        session.unlockForConfiguration()
    }

    func toggleSpeaker() {
        didChoose = true
        let session = RTCAudioSession.sharedInstance()
        session.lockForConfiguration()
        try? session.overrideOutputAudioPort(isOnSpeaker ? .none : .speaker)
        session.unlockForConfiguration()
        readRoute()
    }

    /// The screen goes dark against the ear, only while the sound is in the earpiece.
    func watchesEar(_ isOnCall: Bool) {
        isWatchingEar = isOnCall
        UIDevice.current.isProximityMonitoringEnabled = isOnCall && !isOnSpeaker && hasEarpiece
    }

    private func readRoute() {
        let session = AVAudioSession.sharedInstance()
        let outputs = session.currentRoute.outputs.map(\.portType)
        isOnSpeaker = outputs.contains(.builtInSpeaker)
        // Left to itself, a call's sound goes to the earpiece where there is one.
        if outputs.contains(.builtInReceiver) { hasEarpiece = true } else if isOnSpeaker, !didChoose { hasEarpiece = false }
        hasOtherRoutes = (session.availableInputs ?? []).contains { $0.portType != .builtInMic }
            || outputs.contains { $0 != .builtInSpeaker && $0 != .builtInReceiver }
        watchesEar(isWatchingEar)
    }

    // MARK: - Tones

    enum Tone { case ringback, ring }

    private struct Note {
        let hertz: [Double]
        let from: Double
        let length: Double
    }

    func play(_ kind: Tone) {
        stopTone()
        guard let player = try? AVAudioPlayer(data: Self.wave(of: kind)) else { return }
        player.numberOfLoops = -1
        player.volume = kind == .ring ? 1 : 0.35
        player.play()
        tone = player
    }

    func stopTone() {
        tone?.stop()
        tone = nil
    }

    /// Made here rather than kept as files: the tone a caller hears (440 and 480 Hz, two seconds in six), and a short chime.
    private static func wave(of kind: Tone) -> Data {
        let rate = 16000
        let notes: [Note] = switch kind {
        case .ringback: [Note(hertz: [440, 480], from: 0, length: 2)]
        case .ring: [659.0, 784, 988, 784].enumerated().map { Note(hertz: [$1], from: Double($0) * 0.22, length: 0.32) }
        }
        var samples = [Double](repeating: 0, count: Int((kind == .ringback ? 6 : 2.4) * Double(rate)))
        for note in notes {
            let first = Int(note.from * Double(rate))
            let count = Int(note.length * Double(rate))
            for index in 0..<count where first + index < samples.count {
                let time = Double(index) / Double(rate)
                let edge = min(1, min(time, note.length - time) / 0.03)
                samples[first + index] += note.hertz.map { sin(2 * .pi * $0 * time) }.reduce(0, +) * edge * 0.25
            }
        }
        var data = Data()
        func put(_ text: String) {
            data.append(contentsOf: text.utf8)
        }
        func put(_ number: some FixedWidthInteger) {
            withUnsafeBytes(of: number.littleEndian) { data.append(contentsOf: $0) }
        }
        put("RIFF")
        put(UInt32(36 + samples.count * 2))
        put("WAVEfmt ")
        put(UInt32(16))
        put(UInt16(1))
        put(UInt16(1))
        put(UInt32(rate))
        put(UInt32(rate * 2))
        put(UInt16(2))
        put(UInt16(16))
        put("data")
        put(UInt32(samples.count * 2))
        samples.forEach { put(Int16(max(-1, min(1, $0)) * 32000)) }
        return data
    }
}
