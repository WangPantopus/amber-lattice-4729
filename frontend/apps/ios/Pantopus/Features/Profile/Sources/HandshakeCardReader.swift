//
//  HandshakeCardReader.swift
//  Pantopus
//
//  An iPhone held to an Android phone (board 18). The Android phone answers as an NFC card (HandshakeCard.kt) and this one
//  reads it; an iPhone can't answer as one. iOS shows its own "Ready to Scan" panel while it reads, so the person starts it.
//  It needs Apple's "NFC Tag Reading" capability in the profile the app is signed with: the release build adds it when the
//  profile has it (`add_nfc_reading` in the Fastfile), and without it none of this is offered.
//

import CoreNFC
import Foundation

/// Something that takes a command and gives the card's answer, its two status bytes last.
protocol HandshakeCardChannel {
    func send(_ command: Data) async throws -> Data
}

/// The two phones' words, the same on Android (`HandshakeCard`).
enum HandshakeCardCommands {
    /// F0 "PANTOPUSH1". Also what Info.plist lets this app look for.
    static let card = Data([0xF0]) + Data("PANTOPUSH1".utf8)
    private static let ok = Data([0x90, 0x00])

    /// The other phone's code, or nil when it isn't offering one.
    static func read(_ channel: some HandshakeCardChannel) async throws -> String? {
        let select = Data([0x00, 0xA4, 0x04, 0x00, UInt8(card.count)]) + card + Data([0x00])
        guard try await channel.send(select) == ok else { return nil }
        let answer = try await channel.send(Data([0x80, 0xCA, 0x00, 0x00, 0x00]))
        guard answer.count > ok.count, answer.suffix(ok.count) == ok,
              let code = String(data: answer.dropLast(ok.count), encoding: .ascii), code.hasPrefix("PH1.") else { return nil }
        return code
    }
}

@MainActor
final class HandshakeCardReader: NSObject {
    /// The phone reads NFC, and this build is signed for it.
    static var isPossible: Bool {
        Bundle.main.object(forInfoDictionaryKey: "PantopusHandshakeNFC") as? Bool == true && NFCTagReaderSession.readingAvailable
    }

    private var session: NFCTagReaderSession?
    private var waiting: CheckedContinuation<String?, Never>?

    /// Shows iOS's panel until the other phone's code is read; nil when the person closed it or it ran out.
    func read() async -> String? {
        guard waiting == nil else { return nil }
        return await withCheckedContinuation { continuation in
            guard let session = NFCTagReaderSession(pollingOption: .iso14443, delegate: self, queue: .main) else {
                continuation.resume(returning: nil)
                return
            }
            waiting = continuation
            self.session = session
            session.alertMessage = "Hold the top of your iPhone against the back of their phone."
            session.begin()
        }
    }

    func stop() {
        session?.invalidate()
        finish(nil)
    }

    private func finish(_ code: String?) {
        session = nil
        waiting?.resume(returning: code)
        waiting = nil
    }

    private func met(_ tag: NFCTag) async {
        guard let session else { return }
        guard case let .iso7816(card) = tag else { return session.restartPolling() }
        do {
            try await session.connect(to: tag)
            if let code = try await HandshakeCardCommands.read(HandshakeTagChannel(card: card)) {
                session.alertMessage = "Done. Say yes on both phones."
                session.invalidate()
                finish(code)
                return
            }
        } catch {
            // Moved apart too soon, or it was the other phone's turn to read: look again.
        }
        self.session?.restartPolling()
    }
}

extension HandshakeCardReader: NFCTagReaderSessionDelegate {
    nonisolated func tagReaderSessionDidBecomeActive(_: NFCTagReaderSession) {}

    nonisolated func tagReaderSession(_: NFCTagReaderSession, didDetect tags: [NFCTag]) {
        guard let tag = tags.first else { return }
        nonisolated(unsafe) let first = tag
        Task { @MainActor in await self.met(first) }
    }

    nonisolated func tagReaderSession(_ session: NFCTagReaderSession, didInvalidateWithError _: any Error) {
        let ended = ObjectIdentifier(session)
        Task { @MainActor in
            if let session = self.session, ObjectIdentifier(session) == ended { self.finish(nil) }
        }
    }
}

private struct HandshakeTagChannel: HandshakeCardChannel {
    let card: any NFCISO7816Tag

    func send(_ command: Data) async throws -> Data {
        guard let apdu = NFCISO7816APDU(data: command) else { return Data() }
        let (body, first, second) = try await card.sendCommand(apdu: apdu)
        return body + Data([first, second])
    }
}
