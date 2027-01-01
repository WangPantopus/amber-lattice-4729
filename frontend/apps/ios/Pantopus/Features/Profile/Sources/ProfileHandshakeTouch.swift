//
//  ProfileHandshakeTouch.swift
//  Pantopus
//
//  "Hold your phones together" (board 18): the same handshake with its code carried by touching instead of the camera.
//  What this iPhone can do is asked of the phone itself: another iPhone with the same chip (HandshakeNearby), an Android
//  phone (HandshakeCardReader), both or neither. One that can do neither shows the code, as before. The code, what the
//  server makes of it and both people's yes are the same whichever way it came.
//

import Observation
import SwiftUI

@Observable
@MainActor
final class ProfileHandshakeTouch {
    /// Another iPhone, by how near it is.
    let meetsIPhones = HandshakeNearby.isPossible
    /// An Android phone, by NFC.
    let meetsAndroid = HandshakeCardReader.isPossible

    /// The person turned off Local Network or Nearby Interactions for Pantopus.
    private(set) var blocked = false
    /// iOS's "Ready to Scan" panel is up.
    private(set) var readingAndroid = false
    /// Counts the codes that passed between the phones, for the tap you feel.
    private(set) var passed = 0

    @ObservationIgnored private var nearby: HandshakeNearby?
    @ObservationIgnored private var reader: HandshakeCardReader?

    var isPossible: Bool {
        meetsIPhones || meetsAndroid
    }

    /// Looks for an iPhone beside this one while the sheet shows `code`. The first time, iOS asks the person.
    func look(code: String?, onCode: @escaping @MainActor (String) -> Void) {
        guard meetsIPhones else { return }
        if nearby == nil {
            nearby = HandshakeNearby(
                onCode: { [weak self] code in
                    self?.passed += 1
                    onCode(code)
                },
                onSent: { [weak self] in self?.passed += 1 },
                onBlocked: { [weak self] blocked in self?.blocked = blocked }
            )
        }
        nearby?.code = code
        nearby?.start()
    }

    func stop() {
        nearby?.stop()
        nearby = nil
        reader?.stop()
    }

    /// "Their phone is an Android": the code it answers with, or nil when the person closed the panel.
    func readAndroid() async -> String? {
        guard meetsAndroid, !readingAndroid else { return nil }
        readingAndroid = true
        defer { readingAndroid = false }
        let reader = HandshakeCardReader()
        self.reader = reader
        defer { self.reader = nil }
        let code = await reader.read()
        if code != nil { passed += 1 }
        return code
    }
}

/// The top of board 18: your face beside the place for theirs, and what to do with these two phones.
struct ProfileHoldTogether: View {
    let touch: ProfileHandshakeTouch
    let onAndroid: () async -> Void

    var body: some View {
        VStack(spacing: Spacing.s3) {
            faces
            if touch.meetsIPhones {
                Text("Looking for an iPhone beside yours")
                    .scaledFont(12)
                    .foregroundStyle(Theme.Color.appTextMuted)
            }
            Text("Hold your phones together")
                .scaledFont(22, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
                .accessibilityIdentifier("profileHandshakeTouch")
            Text(
                "Both of you open Shake hands\(how). Each of you confirms on your own phone. "
                    + "Pantopus keeps that you met, the day and the city, and nothing else."
            )
            .scaledFont(15)
            .foregroundStyle(Theme.Color.appTextSecondary)
            if touch.meetsAndroid {
                GhostButton(title: "Their phone is an Android", isLoading: touch.readingAndroid, action: onAndroid)
                    .accessibilityIdentifier("profileHandshakeAndroid")
            }
            Text(otherwise)
                .scaledFont(13)
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
        .multilineTextAlignment(.center)
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity)
    }

    private var how: String {
        touch.meetsIPhones ? ", then hold your iPhones side by side" : ""
    }

    private var otherwise: String {
        if touch.meetsIPhones {
            return touch.meetsAndroid
                ? "If their iPhone shows only a code, scan it."
                : "This works between two iPhones. With an Android phone, or if their iPhone shows only a code, use the code."
        }
        return "With another iPhone, use the code."
    }

    private var faces: some View {
        HStack(spacing: -12) {
            Group {
                if case let .signedIn(user) = AuthManager.shared.state {
                    ProfileCreditAvatar(name: user.displayName, url: user.avatarURL)
                } else {
                    ProfileCreditAvatar(name: nil, url: nil)
                }
            }
            .scaleEffect(2.4)
            .frame(width: 96, height: 96)
            .padding(4)
            .background(Theme.Color.appBg, in: Circle())
            .overlay(Circle().stroke(Theme.Color.appText, lineWidth: 2))
            Circle()
                .strokeBorder(Theme.Color.appTextMuted, style: StrokeStyle(lineWidth: 2, lineCap: .round, dash: [0.1, 5]))
                .frame(width: 104, height: 104)
                .overlay { Icon(.smartphone, size: 30, color: Theme.Color.appTextSecondary) }
        }
        .accessibilityHidden(true)
    }
}

/// Local Network or Nearby Interactions is off for Pantopus: said plainly, with the way to Settings. The code is under it.
struct ProfileTouchBlocked: View {
    @Environment(\.openURL) private var openURL

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("Pantopus can't look for the phone beside yours")
                .scaledFont(15, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
            Text(
                "To shake hands by holding your phones together, turn on Local Network and Nearby Interactions for Pantopus. "
                    + "Or use the code."
            )
            .scaledFont(13)
            .foregroundStyle(Theme.Color.appTextSecondary)
            GhostButton(title: "Open Settings") {
                if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
            }
        }
        .fixedSize(horizontal: false, vertical: true)
        .padding(Spacing.s4)
        .background(Theme.Color.appSurfaceSunken, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .accessibilityIdentifier("profileHandshakeBlocked")
    }
}

/// "Phones won't tap? Show this code": the code beside the words, as board 18 draws it; tapped, it is large.
struct ProfileCodeBeside: View {
    let code: String
    let onLarger: () -> Void

    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        Button(action: onLarger) {
            let layout = typeSize.isAccessibilitySize
                ? AnyLayout(VStackLayout(alignment: .leading, spacing: 14))
                : AnyLayout(HStackLayout(spacing: 14))
            layout {
                ProfileHandshakeCode(code: code, inset: 8, corner: 8)
                    .frame(width: 104, height: 104)
                VStack(alignment: .leading, spacing: 2) {
                    Text("Phones won't tap? Show this code")
                        .scaledFont(14, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                    Text("The other person points a camera at it. It works for two minutes, and only while you are side by side.")
                        .scaledFont(12)
                        .foregroundStyle(Theme.Color.appTextMuted)
                    Text("Make it larger")
                        .scaledFont(13, weight: .semibold)
                        .foregroundStyle(Theme.Color.primary600)
                        .padding(.top, 4)
                }
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(14)
            .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 20, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .pointerCardHover(cornerRadius: 20)
        .accessibilityIdentifier("profileHandshakeCodeLarger")
    }
}
