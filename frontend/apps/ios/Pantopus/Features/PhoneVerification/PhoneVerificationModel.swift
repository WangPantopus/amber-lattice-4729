//
//  PhoneVerificationModel.swift
//  Pantopus
//
//  Proving the account's phone number in two steps (Phase C1): the number, then the six digits that came by text or a
//  call. A verified phone lets someone without a verified home pay at pickup. What is refused, and why, is the server's
//  sentence; how long until another code can be asked for is held here.
//

import Foundation
import Observation

@Observable
@MainActor
final class PhoneVerificationModel: Identifiable {
    enum Step: Equatable {
        case number
        case code
    }

    let id = UUID()
    private(set) var step: Step = .number
    var phone = ""
    var code = ""
    /// Where the code went, as the server masks it.
    private(set) var maskedPhone: String?
    private(set) var channel: PhoneCodeChannel = .sms
    private(set) var isWorking = false
    /// Why it didn't go through, in words.
    private(set) var problem: String?
    /// The boxes are red: the code in them isn't the one sent.
    private(set) var codeIsWrong = false
    /// A code can be asked for again from then on.
    private(set) var againFrom = Date.distantPast

    private let api: APIClient
    private let onVerified: @MainActor () -> Void
    /// Between two codes the server didn't ask to wait longer for.
    private static let usualWait: TimeInterval = 30

    /// `number` is the one already on the account, when there is one to prove.
    init(number: String? = nil, api: APIClient = .shared, onVerified: @escaping @MainActor () -> Void) {
        phone = number ?? ""
        self.api = api
        self.onVerified = onVerified
    }

    /// Ten digits or more: which numbers can be reached is the server's to say.
    var canSend: Bool {
        phone.filter(\.isNumber).count >= 10 && !isWorking
    }

    func wait(now: Date) -> Int {
        max(0, Int(againFrom.timeIntervalSince(now).rounded(.up)))
    }

    // MARK: - Sending a code

    func send(by channel: PhoneCodeChannel) async {
        guard canSend, wait(now: Date()) == 0 else { return }
        isWorking = true
        problem = nil
        codeIsWrong = false
        defer { isWorking = false }
        do {
            let answer: PhoneStartResponse = try await StorefrontAPI.send(
                PhoneVerificationEndpoints.start(phone: phone, channel: channel), api: api
            )
            self.channel = channel
            maskedPhone = answer.maskedPhone
            code = ""
            againFrom = Date().addingTimeInterval(Self.usualWait)
            step = .code
        } catch let failure as StorefrontFailure {
            hold(failure)
            problem = failure.message(or: "Couldn't send a code. Please try again.")
        } catch {}
    }

    /// Back to the number, to correct it.
    func changeNumber() {
        step = .number
        code = ""
        problem = nil
        codeIsWrong = false
        // Another number waits for nothing.
        againFrom = .distantPast
    }

    // MARK: - The code

    func verify() async {
        guard code.count == 6, !isWorking else { return }
        isWorking = true
        problem = nil
        codeIsWrong = false
        defer { isWorking = false }
        do {
            let answer: PhoneVerifyResponse = try await StorefrontAPI.send(
                PhoneVerificationEndpoints.verify(phone: phone, code: code), api: api
            )
            guard answer.verified else {
                wrongCode("That code doesn't match. Try again.")
                return
            }
            // The proven number is the account's now: every screen that shows the profile reads it again.
            ScreenStore.store(for: api).markStale(topics: [ScreenTopic.profileMe])
            onVerified()
        } catch let failure as StorefrontFailure {
            if await provenAfter(failure) {
                ScreenStore.store(for: api).markStale(topics: [ScreenTopic.profileMe])
                onVerified()
                return
            }
            refused(failure)
        } catch {}
    }

    /// No answer came (it ran too long), or the code is used up (by that very check): the server may have verified
    /// the number all the same. The profile says so, by the number's last four digits.
    private func provenAfter(_ failure: StorefrontFailure) async -> Bool {
        switch failure {
        case .unanswered: break
        case let .refused(refusal) where refusal.status >= 500 || failure.code == .codeExpired: break
        default: return false
        }
        let lastFour = String(phone.filter(\.isNumber).suffix(4))
        guard lastFour.count == 4,
              let profile: ProfileResponse = try? await api.request(PhoneVerificationEndpoints.account()),
              let account = profile.phone, account.isVerified
        else { return false }
        return account.maskedPhone?.filter(\.isNumber).hasSuffix(lastFour) == true
    }

    private func refused(_ failure: StorefrontFailure) {
        hold(failure)
        let words = failure.message(or: "Couldn't check that code. Please try again.")
        problem = words
        switch failure.code {
        case .codeWrong, .validation:
            wrongCode(words)
        case .codeExpired, .codeStopped:
            // Nothing typed here can pass any more: a new code comes first.
            code = ""
        default:
            break
        }
    }

    /// The boxes empty for another try, red until something is typed in them.
    private func wrongCode(_ words: String) {
        problem = words
        codeIsWrong = true
        code = ""
    }

    /// Typing again: the last answer says nothing about this code.
    func codeChanged() {
        guard codeIsWrong, !code.isEmpty else { return }
        codeIsWrong = false
        problem = nil
    }

    private func hold(_ failure: StorefrontFailure) {
        guard let seconds = failure.refusal?.details?.retryAfterSeconds, seconds > 0 else { return }
        againFrom = Date().addingTimeInterval(TimeInterval(seconds))
    }
}
