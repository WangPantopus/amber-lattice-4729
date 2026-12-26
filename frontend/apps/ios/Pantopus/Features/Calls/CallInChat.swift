//
//  CallInChat.swift
//  Pantopus
//
//  A voice call's two places in a one-to-one chat: the phone button in the
//  header, and the line a call leaves. The server decides whether these two
//  may call each other, and says no while it has no relay for the sound.
//

import SwiftUI

/// Whether this pair may call each other, asked once per chat and kept for a minute.
@MainActor
enum CallAvailability {
    private static var kept: [String: (person: CallPersonDTO?, until: Date)] = [:]

    static func person(userId: String) async -> CallPersonDTO? {
        guard CallsInBuild.isOn else { return nil }
        let key = "\(CallCenter.shared.signedInUserId ?? "")|\(userId)"
        if let known = kept[key], known.until > Date() { return known.person }
        guard let answer = try? await APIClient.shared.request(
            CallsEndpoints.availability(userId: userId),
            as: CallAvailabilityResponse.self
        ) else {
            return nil
        }
        let person = answer.canCall ? answer.person : nil
        kept[key] = (person, Date().addingTimeInterval(60))
        return person
    }
}

/// The phone button in the header, for someone this person may call.
struct ChatCallButton: View {
    let person: CallPersonDTO

    var body: some View {
        Button { CallCenter.shared.startCall(to: person) } label: {
            Icon(.phone, size: 20, color: Theme.Color.appTextStrong)
                .frame(width: 34, height: 34)
                .hitArea(horizontal: 5, vertical: 5)
        }
        .buttonStyle(.plain)
        .pointerHighlight(cornerRadius: Radii.pill)
        .accessibilityLabel("Call \(person.name)")
        .accessibilityIdentifier("chatCallButton")
    }
}

/// A call's part of a chat message's metadata, which only the server writes (`metadata.kind == "voice_call"`).
struct ChatCallLine: Hashable {
    let state: String
    let outcome: String?
    let seconds: Int
    let callerId: String?
    let calleeId: String?

    /// Nil for any other message. A socket copy's keys may arrive camel-cased.
    init?(_ message: ChatMessageDTO) {
        guard message.messageType == "system", let meta = message.metadata?.dictValue, meta["kind"]?.stringValue == "voice_call" else {
            return nil
        }
        state = meta["state"]?.stringValue ?? "ended"
        outcome = meta["outcome"]?.stringValue
        seconds = Int(meta["seconds"]?.numberValue ?? 0)
        callerId = meta["caller_id"]?.stringValue ?? meta["callerId"]?.stringValue
        calleeId = meta["callee_id"]?.stringValue ?? meta["calleeId"]?.stringValue
    }

    /// The same words as on the web (`CallLine.tsx`) and Android.
    func words(isMine: Bool) -> String {
        switch (state, outcome) {
        case ("ringing", _): isMine ? "Calling…" : "Calling you…"
        case ("active", _): "Voice call, going on now"
        case (_, "answered"): seconds < 1 ? "Voice call" : "Voice call, \(Self.length(seconds))"
        case (_, "failed"): "Voice call, couldn't connect"
        case (_, "declined"): isMine ? "Voice call, declined" : "You declined a voice call"
        case (_, "busy"): isMine ? "Voice call, they were on another call" : "Missed voice call"
        case (_, "cancelled"): isMine ? "Voice call, cancelled" : "Missed voice call"
        default: isMine ? "Voice call, no answer" : "Missed voice call"
        }
    }

    func isMissed(isMine: Bool) -> Bool {
        state == "ended" && !isMine && !["answered", "declined", "failed"].contains(outcome ?? "")
    }

    static func length(_ seconds: Int) -> String {
        if seconds < 60 { return "\(seconds) sec" }
        let minutes = seconds / 60
        if minutes < 60 { return "\(minutes) min" }
        return "\(minutes / 60) hr" + (minutes % 60 > 0 ? " \(minutes % 60) min" : "")
    }
}

/// A call's line in the chat. "Call back" calls them, where the two may still call each other; the rest of it does nothing, so
/// a stray tap rings nobody.
struct ChatCallLineView: View {
    let id: String
    let line: ChatCallLine
    let isMine: Bool
    let time: String?
    @State private var person: CallPersonDTO?

    var body: some View {
        VStack(alignment: isMine ? .trailing : .leading, spacing: Spacing.s1) {
            card.accessibilityElement(children: .contain).accessibilityIdentifier("chatCallLine")
            if let time {
                Text(time)
                    .font(.system(size: 11))
                    .foregroundStyle(Theme.Color.appTextMuted)
                    .padding(.horizontal, Spacing.s1)
            }
        }
        .frame(maxWidth: .infinity, alignment: isMine ? .trailing : .leading)
        .task(id: line) {
            guard line.state == "ended", let other = isMine ? line.calleeId : line.callerId else { return person = nil }
            person = await CallAvailability.person(userId: other)
        }
    }

    /// This device is on it, or rings.
    private var isHere: Bool {
        CallCenter.shared.showing != nil && CallCenter.shared.call?.id == id
    }

    /// What can be done about it, in words.
    private var next: String? {
        if line.state != "ended", !isHere { return nil }
        if isHere { return line.state == "ringing" && !isMine ? "Open call" : "Return to call" }
        return person == nil ? nil : isMine ? "Call again" : "Call back"
    }

    private func act() {
        if isHere { CallCenter.shared.isSmall = false } else if let person { CallCenter.shared.startCall(to: person) }
    }

    private var card: some View {
        let isMissed = line.isMissed(isMine: isMine)
        return HStack(spacing: Spacing.s3) {
            Icon(icon(isMissed: isMissed), size: 16, color: isMissed ? Theme.Color.error : Theme.Color.appTextSecondary)
                .frame(width: 36, height: 36)
                .background(isMissed ? Theme.Color.errorBg : Theme.Color.appSurfaceSunken)
                .clipShape(Circle())
            VStack(alignment: .leading, spacing: 2) {
                Text(line.words(isMine: isMine))
                    .font(.system(size: 15, weight: .medium))
                    .foregroundStyle(isMissed ? Theme.Color.error : Theme.Color.appText)
                if let next {
                    Button(action: act) {
                        Text(next)
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(Theme.Color.primary600)
                            .hitArea(horizontal: 10, vertical: 12)
                    }
                    .buttonStyle(.plain)
                    .pointerHighlightsWords()
                    .accessibilityIdentifier("chatCallBack")
                }
            }
        }
        .padding(.vertical, Spacing.s2)
        .padding(.leading, Spacing.s3)
        .padding(.trailing, Spacing.s4)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg))
        .overlay(RoundedRectangle(cornerRadius: Radii.lg).stroke(Theme.Color.appBorder, lineWidth: 1))
    }

    private func icon(isMissed: Bool) -> PantopusIcon {
        if isMissed { return .phoneMissed }
        if line.state != "ended" { return .phoneCall }
        if ["declined", "failed"].contains(line.outcome ?? "") { return .phoneOff }
        return isMine ? .phoneOutgoing : .phoneIncoming
    }
}
