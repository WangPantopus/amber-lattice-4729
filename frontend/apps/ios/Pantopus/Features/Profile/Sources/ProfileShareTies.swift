//
//  ProfileShareTies.swift
//  Pantopus
//
//  The person's own switches in Share your profile: "Let people name me on their work" (P2.5), "Let people write
//  lines about me" (P3.2), "Let people leave me a card" (P3.3), "Let people shake hands with me" (P4.5) and "Let
//  people ask about my record" (P5.3). Each is drawn only while the server sends it.
//  They are the person's choices, not Pantopus-wide switches. Also the main link's helpers and Show code.
//

import CoreImage.CIFilterBuiltins
import SwiftUI

extension ProfileShareSheet {
    /// The main link on this build's own web origin (the app's link builder), so a staging build shares staging.
    static func appURL(_ share: ProfileShareDTO) -> URL? {
        guard let url = share.url else { return nil }
        return URL(string: InviteLinks.publicPageURLString(path: url.path))
    }

    /// "pantopus.com/mariakovacs".
    static func shown(_ url: URL) -> String {
        (url.host ?? "") + (url.port.map { ":\($0)" } ?? "") + url.path
    }
}

/// "Your card" (board 17, P4.4): the printable card of what your main link shows, made on the web; it opens there in
/// the browser, where "Save as PDF" prints it.
struct ProfileShareCardRow: View {
    let share: ProfileShareDTO

    @Environment(\.openURL) private var openURL

    var body: some View {
        if !share.usernameIsMadeUp, let url = ProfileShareSheet.appURL(share).flatMap(Self.card) {
            ProfileBlockCard(padded: false) {
                ProfileTileRow(
                    tile: ProfileTile(icon: .idCard, tint: .plain),
                    title: "Your card",
                    detail: "Your record on one card to hand over, send or print. Only what your link shows. Opens in your browser."
                ) { openURL(url) }
            }
            .accessibilityIdentifier("profileShareYourCard")
        }
    }

    /// The main link with `?card=1`.
    static func card(_ url: URL) -> URL? {
        guard var parts = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return nil }
        let items = parts.queryItems ?? []
        parts.queryItems = items + [URLQueryItem(name: "card", value: "1")]
        return parts.url
    }
}

extension ProfileShareModel {
    /// "Let people write lines about me" (P3.2).
    func setKnownForEnabled(_ on: Bool) async {
        await saveSwitch("known_for_enabled", ProfilePageEndpoints.setKnownForEnabled(on))
    }

    /// "Let people leave me a card" (P3.3).
    func setCardsEnabled(_ on: Bool) async {
        await saveSwitch("cards_enabled", ProfilePageEndpoints.setCardsEnabled(on))
    }

    /// "Let people shake hands with me" (P4.5).
    func setHandshakesEnabled(_ on: Bool) async {
        await saveSwitch("handshakes_enabled", ProfilePageEndpoints.setHandshakesEnabled(on))
    }

    /// "Let people ask about my record" (P5.3).
    func setAskEnabled(_ on: Bool) async {
        await saveSwitch("ask_enabled", ProfilePageEndpoints.setAskEnabled(on))
    }
}

struct ProfileShareTiesRow: View {
    /// One switch: its key in `PUT /me/share`, its state, its words.
    private struct Switch {
        let key: String
        let on: Bool
        let title: String
        let detail: String
        let identifier: String
    }

    let model: ProfileShareModel
    let share: ProfileShareDTO

    var body: some View {
        if let tiesEnabled = share.tiesEnabled {
            row(Switch(
                key: "ties_enabled",
                on: tiesEnabled,
                title: "Let people name me on their work",
                detail: tiesEnabled
                    ? "People you work with can ask you to sign their pieces."
                    : "Off: nobody can ask you, and pieces you signed stop showing you.",
                identifier: "profileShareTiesEnabled"
            )) { on in await model.setTiesEnabled(on) }
        }
        if let knownForEnabled = share.knownForEnabled {
            row(Switch(
                key: "known_for_enabled",
                on: knownForEnabled,
                title: "Let people write lines about me",
                detail: knownForEnabled
                    ? "Someone you did something with on Pantopus can write one sentence about you. Nothing shows until you say so."
                    : "Off: nobody can write one, and lines you showed stop showing.",
                identifier: "profileShareKnownForEnabled"
            )) { on in await model.setKnownForEnabled(on) }
        }
        if let cardsEnabled = share.cardsEnabled {
            row(Switch(
                key: "cards_enabled",
                on: cardsEnabled,
                title: "Let people leave me a card",
                detail: cardsEnabled
                    ? "Someone signed in can leave you a plain hello. Only you see your cards."
                    : "Off: nobody can leave you a card.",
                identifier: "profileShareCardsEnabled"
            )) { on in await model.setCardsEnabled(on) }
        }
        if let handshakesEnabled = share.handshakesEnabled {
            row(Switch(
                key: "handshakes_enabled",
                on: handshakesEnabled,
                title: "Let people shake hands with me",
                detail: handshakesEnabled
                    ? "Someone with a verified home beside you can confirm you met, on both phones."
                    : "Off: nobody can shake hands with you, and your handshakes stop showing.",
                identifier: "profileShareHandshakesEnabled"
            )) { on in await model.setHandshakesEnabled(on) }
        }
        if let askEnabled = share.askEnabled {
            row(Switch(
                key: "ask_enabled",
                on: askEnabled,
                title: "Let people ask about my record",
                detail: askEnabled
                    ? "Someone signed in can ask Pantopus AI about your Seen and Signed lines they can see. You aren't told who asked."
                    : "Off: nobody can ask about your record.",
                identifier: "profileShareAskEnabled"
            )) { on in await model.setAskEnabled(on) }
        }
    }

    private func row(_ item: Switch, save: @escaping @MainActor (Bool) async -> Void) -> some View {
        ProfileBlockCard(padded: false) {
            Toggle(isOn: Binding(
                get: { item.on },
                set: { value in Task { await save(value) } }
            )) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(item.title)
                        .scaledFont(14, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                    Text(item.detail)
                        .scaledFont(12)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .tint(Theme.Color.primarySolid)
            .disabled(model.saving.contains(item.key))
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, Spacing.s3)
            .accessibilityIdentifier(item.identifier)
        }
    }
}

// MARK: - Show code

/// The link as a code to scan, full screen.
struct ProfileLinkCode: View {
    let url: URL
    let name: String
    let onDone: () -> Void

    /// The half-folded Duo's crease where it crosses this page.
    @State private var fold: CGRect?

    /// Held up across a table: larger on a big screen, but on the Duo standing half folded only as large as the half
    /// it goes in, which holds the words under it too.
    private var codeWidth: CGFloat {
        let standing = fold.map { $0.width > $0.height } ?? false
        return WideLayout.isBigScreen && !standing ? 440 : 280
    }

    var body: some View {
        VStack(spacing: Spacing.s5) {
            HStack {
                Spacer()
                Button("Done", action: onDone)
                    .scaledFont(17, weight: .semibold)
                    .foregroundStyle(Theme.Color.primaryInk)
                    .frame(minHeight: 44)
                    .pointerHighlightsWords()
            }
            .closesOnEscape("Done", perform: onDone)
            VStack(spacing: Spacing.s5) {
                if let image = Self.code(url.absoluteString) {
                    Image(decorative: image, scale: 1)
                        .interpolation(.none)
                        .resizable()
                        .scaledToFit()
                        .frame(maxWidth: codeWidth)
                        .padding(Spacing.s4)
                        .background(Color.white, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
                        .accessibilityLabel("Code for \(name)'s profile link")
                }
                Text(ProfileShareSheet.shown(url))
                    .scaledFont(17, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
            }
            // A phone's least room over the code and under the words, which large text takes from the code.
            .padding(.vertical, WideLayout.isBigScreen ? 0 : Spacing.s5 + Spacing.s2)
            // On the half-folded Duo, on one side of the fold: a code across the crease doesn't scan.
            .centeredClearOfFold()
        }
        .padding(Spacing.s5)
        .readsActiveFold($fold)
        .background(Theme.Color.appBg)
    }

    static func code(_ string: String) -> CGImage? {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(string.utf8)
        filter.correctionLevel = "M"
        guard let output = filter.outputImage?.transformed(by: CGAffineTransform(scaleX: 12, y: 12)) else { return nil }
        return CIContext().createCGImage(output, from: output.extent)
    }
}

/// A link sheet: making one (`link` nil) or looking after one.
struct ProfileShareLinkEditing: Identifiable {
    let link: ProfileShareLinkDTO?

    var id: String {
        link?.id ?? "new"
    }
}

/// "Who sees what" in Share your profile (board 15): while the server sends each part's `choices` (this app names
/// `distances`).
struct ProfileShareWhoSeesWhatRow: View {
    let onOpen: () -> Void

    var body: some View {
        ProfileBlockCard(padded: false) {
            ProfileTileRow(
                title: "Who sees what",
                detail: "Choose how far each part travels, from your connections to anyone with the link.",
                action: onOpen
            )
        }
        .accessibilityIdentifier("profileShareWhoSeesWhat")
    }
}
