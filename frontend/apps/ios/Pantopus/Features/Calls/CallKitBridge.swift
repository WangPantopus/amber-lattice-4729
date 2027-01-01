//
//  CallKitBridge.swift
//  Pantopus
//
//  The phone's own call screens (CallKit): an incoming call rings like a
//  phone call, on a locked phone too, and a real call and this one know of
//  each other. It only passes things on; `CallCenter` decides.
//
//  The simulator has no call screens, so there `CallCenter` rings by itself.
//

import AVFAudio
import CallKit
import Foundation

@MainActor
final class CallKitBridge: NSObject {
    static var isAvailable: Bool {
        #if targetEnvironment(simulator)
        false
        #else
        true
        #endif
    }

    private let provider: CXProvider
    private let controller = CXCallController()

    override init() {
        let configuration = CXProviderConfiguration()
        configuration.supportsVideo = false
        configuration.maximumCallGroups = 1
        configuration.maximumCallsPerCallGroup = 1
        configuration.supportedHandleTypes = [.generic]
        // Calls stay in their chat, not in the Phone app's list, which other devices of the Apple Account share.
        configuration.includesCallsInRecents = false
        provider = CXProvider(configuration: configuration)
        super.init()
        provider.setDelegate(self, queue: .main)
    }

    private static func update(name: String) -> CXCallUpdate {
        let update = CXCallUpdate()
        update.remoteHandle = CXHandle(type: .generic, value: name)
        update.localizedCallerName = name
        update.hasVideo = false
        // One call at a time: a phone call taken meanwhile ends this one rather than holding it in silence.
        update.supportsHolding = false
        update.supportsGrouping = false
        update.supportsUngrouping = false
        update.supportsDTMF = false
        return update
    }

    /// Rings. `done` hears whether it does: a Focus or a blocked number keeps it silent.
    func ring(_ id: UUID, name: String, done: @escaping @MainActor @Sendable (Bool) -> Void) {
        provider.reportNewIncomingCall(with: id, update: Self.update(name: name)) { error in
            let isRinging = error == nil || (error as? CXErrorCodeIncomingCallError)?.code == .callUUIDAlreadyExists
            DispatchQueue.main.async { MainActor.assumeIsolated { done(isRinging) } }
        }
    }

    /// Every call push must report a call, or iOS stops delivering them: one that has nothing to ring for says so and ends.
    func ringForNothing(done: @escaping @MainActor @Sendable () -> Void) {
        let id = UUID()
        ring(id, name: "Pantopus") { [weak self] _ in
            self?.ended(id, .failed)
            done()
        }
    }

    func start(_ id: UUID, name: String, done: @escaping @MainActor @Sendable (Bool) -> Void) {
        let action = CXStartCallAction(call: id, handle: CXHandle(type: .generic, value: name))
        controller.request(CXTransaction(action: action)) { [weak self] error in
            DispatchQueue.main.async { [weak self] in
                MainActor.assumeIsolated {
                    if error == nil { self?.provider.reportCall(with: id, updated: Self.update(name: name)) }
                    done(error == nil)
                }
            }
        }
    }

    func connecting(_ id: UUID) {
        provider.reportOutgoingCall(with: id, startedConnectingAt: nil)
    }

    func connected(_ id: UUID) {
        provider.reportOutgoingCall(with: id, connectedAt: nil)
    }

    func ended(_ id: UUID, _ reason: CXCallEndedReason) {
        provider.reportCall(with: id, endedAt: nil, reason: reason)
    }

    /// Other words where the phone's own screen shows the name.
    func say(_ id: UUID, _ words: String) {
        provider.reportCall(with: id, updated: Self.update(name: words))
    }

    func mute(_ id: UUID, _ isMuted: Bool) {
        controller.request(CXTransaction(action: CXSetMutedCallAction(call: id, muted: isMuted))) { _ in }
    }
}

/// The delegate's queue is the main one.
extension CallKitBridge: CXProviderDelegate {
    nonisolated func providerDidReset(_: CXProvider) {
        MainActor.assumeIsolated { CallCenter.shared.systemEnded(nil) }
    }

    nonisolated func provider(_: CXProvider, perform action: CXStartCallAction) {
        MainActor.assumeIsolated { CallCenter.shared.audio.prepare() }
        action.fulfill()
    }

    nonisolated func provider(_: CXProvider, perform action: CXAnswerCallAction) {
        nonisolated(unsafe) let action = action
        MainActor.assumeIsolated {
            let center = CallCenter.shared
            center.audio.prepare()
            Task {
                if await center.systemAnswered(action.callUUID) { action.fulfill() } else { action.fail() }
            }
        }
    }

    nonisolated func provider(_: CXProvider, perform action: CXEndCallAction) {
        let id = action.callUUID
        MainActor.assumeIsolated { CallCenter.shared.systemEnded(id) }
        action.fulfill()
    }

    nonisolated func provider(_: CXProvider, perform action: CXSetMutedCallAction) {
        let isMuted = action.isMuted
        MainActor.assumeIsolated { CallCenter.shared.systemMuted(isMuted) }
        action.fulfill()
    }

    /// An answer or a start that took too long: the phone has given the call up.
    nonisolated func provider(_: CXProvider, timedOutPerforming action: CXAction) {
        guard let id = (action as? CXCallAction)?.callUUID else { return }
        MainActor.assumeIsolated { CallCenter.shared.systemEnded(id) }
    }

    nonisolated func provider(_: CXProvider, didActivate audioSession: AVAudioSession) {
        MainActor.assumeIsolated { CallCenter.shared.audio.systemStarted(audioSession) }
    }

    nonisolated func provider(_: CXProvider, didDeactivate audioSession: AVAudioSession) {
        MainActor.assumeIsolated { CallCenter.shared.audio.systemStopped(audioSession) }
    }
}
