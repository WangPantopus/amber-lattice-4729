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
    /// The number the form opened with: the account's own, or none.
    private let numberAtFirst: String
    private let onVerified: @MainActor () -> Void
    /// When the first code for this number was asked for; nil until one goes out.
    private var firstSentAt: ContinuousClock.Instant?
    /// Between two codes the server didn't ask to wait longer for.
    private static let usualWait: TimeInterval = 30
    /// Slack between the server's HTTP `Date` header and Postgres's `phone_verified_at` clock.
    private static let clockSkew: TimeInterval = 5

    /// `number` is the one already on the account, when there is one to prove.
    init(number: String? = nil, api: APIClient = .shared, onVerified: @escaping @MainActor () -> Void) {
        phone = number ?? ""
        numberAtFirst = number ?? ""
        self.api = api
        self.onVerified = onVerified
    }

    /// Ten digits or more: which numbers can be reached is the server's to say.
    var canSend: Bool {
        phone.filter(\.isNumber).count >= 10 && !isWorking
    }

    /// Closing would drop something: a number typed here, or a code already on its way.
    var holdsWork: Bool {
        step == .code || (!phone.isEmpty && phone != numberAtFirst)
    }

    func wait(now: Date) -> Int {
        max(0, Int(againFrom.timeIntervalSince(now).rounded(.up)))
    }

    // MARK: - Sending a code

    func send(by channel: PhoneCodeChannel) async {
        guard canSend, wait(now: Date()) == 0 else { return }
        let askedAt = ContinuousClock.now
        isWorking = true
        problem = nil
        codeIsWrong = false
        defer { isWorking = false }
        do {
            let answer: PhoneStartResponse = try await StorefrontAPI.send(
                PhoneVerificationEndpoints.start(phone: phone, channel: channel), api: api
            )
            if step == .number || firstSentAt == nil {
                firstSentAt = askedAt
            }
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
        firstSentAt = nil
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
    /// the number all the same. The profile says so, by the number's last four digits and when it was proven.
    private func provenAfter(_ failure: StorefrontFailure) async -> Bool {
        switch failure {
        case .unanswered: break
        case let .refused(refusal) where refusal.status >= 500 || failure.code == .codeExpired: break
        default: return false
        }
        let lastFour = String(phone.filter(\.isNumber).suffix(4))
        guard lastFour.count == 4,
              let sentAt = firstSentAt,
              let reply = try? await api.requestDataResponse(PhoneVerificationEndpoints.account()),
              let envelope = try? JSONDecoder().decode(AccountPhoneEnvelope.self, from: reply.data),
              let account = envelope.phone,
              let verifiedAt = StorefrontTime.date(account.verifiedAt),
              account.maskedPhone?.filter(\.isNumber).hasSuffix(lastFour) == true
        else { return false }
        let serverNow = Self.httpDate(reply.response.value(forHTTPHeaderField: "Date")) ?? Date()
        let elapsed = max(0, Self.seconds(sentAt.duration(to: .now)))
        return verifiedAt >= serverNow.addingTimeInterval(-(elapsed + Self.clockSkew))
    }

    private static func seconds(_ duration: Duration) -> TimeInterval {
        let parts = duration.components
        return TimeInterval(parts.seconds) + TimeInterval(parts.attoseconds) / 1e18
    }

    /// Parses the HTTP `Date` header (RFC 9110 IMF-fixdate, e.g. `"Sun, 20 Dec 2026 08:28:15 GMT"`).
    private static func httpDate(_ raw: String?) -> Date? {
        guard let raw else { return nil }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(secondsFromGMT: 0)
        formatter.dateFormat = "EEE, dd MMM yyyy HH:mm:ss zzz"
        return formatter.date(from: raw)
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

/// Reads only the phone fields of `GET /api/users/profile` so an unrelated profile change can't fail this check.
private struct AccountPhoneEnvelope: Decodable {
    let phone: AccountPhoneDTO?

    init(from decoder: any Decoder) throws {
        phone = try AccountPhoneDTO(in: decoder.container(keyedBy: AccountPhoneDTO.ProfileKey.self))
    }
}
