//
//  ProfileHandshakeSheet.swift
//  Pantopus
//
//  "Shake hands" (boards 18 and 19). This phone shows a code at once; the other phone reads it when the two are held
//  together (ProfileHandshakeTouch) or with its camera, or "Scan their code" reads theirs. The one who read sees who they are about to
//  shake hands with and taps "We met"; the one
//  who showed sees them and taps "Yes". Made, it says what is kept and who sees it, with Undo for 24 hours. The code
//  is drawn exactly as the server sends it and turns over every 20 seconds; the whole offer ends after two minutes.
//

import CoreImage.CIFilterBuiltins
import SwiftUI

struct ProfileHandshakeSheet: View {
    @State var model: ProfileHandshakeModel
    let onClose: () -> Void

    @Environment(\.scenePhase) private var scenePhase
    /// The large code, asked for on a phone that can be held to another one.
    @State private var wantsLarge = false
    /// The card's height on an iPad: one for every step, so it doesn't jump while two people are shaking hands, and tall
    /// enough for "Scan their code" under the code where all of it is one column (an iPad mini held upright). It grows with
    /// the text and never gets shorter, because the code doesn't.
    @ScaledMetric(relativeTo: .body) private var cardHeight: CGFloat = 680

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    content
                }
                .padding(Spacing.s5)
            }
            .background(Theme.Color.appBg)
            .profileColumn()
            .navigationTitle("Handshake")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(model.offer?.state == .made ? "Done" : "Not now", action: onClose)
                        .accessibilityIdentifier("profileHandshakeClose")
                }
            }
            // Not while "We met" is on its way: closing ends the handshake for both phones.
            .closesOnEscape(model.offer?.state == .made ? "Done" : "Not now", enabled: !model.working, perform: onClose)
            .navigationDestination(item: $model.scanning.asPage) { opened in
                ProfileHandshakeScanner(model: model)
                    .pushedPage(opened)
            }
        }
        .frame(idealHeight: max(cardHeight, 680))
        .task { if case .starting = model.phase { await model.open() } }
        .onChange(of: shownCode, initial: true) { _, code in model.holdTogether(showing: code) }
        .onAppear { model.sheetAppeared() }
        .onDisappear { model.sheetDisappeared() }
        .sensoryFeedback(.success, trigger: model.touch.passed)
        .onChange(of: model.problem) { _, problem in
            if let problem { AccessibilityNotification.Announcement(problem).post() }
        }
        .accessibilityIdentifier("profileHandshakeSheet")
    }

    /// The code this sheet has up now, which is while this phone can be held to another: not over the camera.
    private var shownCode: String? {
        guard !model.scanning, let offer = model.offer, offer.state == .showing else { return nil }
        return offer.code
    }

    @ViewBuilder private var content: some View {
        // Over a code it comes first: two people holding their phones together look at the top of the screen.
        if model.offer?.state == .showing { problem }
        switch model.phase {
        case .starting:
            Shimmer(height: 28, cornerRadius: 6).frame(width: 200)
            Shimmer(height: 260, cornerRadius: 20)
        case let .failed(sentence, retry):
            words(sentence, size: 17)
            if retry {
                PrimaryButton(title: "Start again") { await model.start() }
            }
            scanButton
        case let .offer(offer):
            switch offer.state {
            case .showing:
                showing(offer)
            case .read:
                if offer.role == .reader {
                    confirm(offer, ask: "Is this who you're with?", yes: "We met")
                } else {
                    waiting("Someone read your code. Waiting for them to say yes.")
                }
            case .waitingForYou:
                confirm(offer, ask: "\(firstName(offer.them)) says you met. Did you?", yes: "Yes")
            case .waitingForThem:
                ProfileHalves {
                    person(offer.them)
                } trailing: {
                    waiting("Waiting for \(firstName(offer.them)) to say yes on their phone.")
                }
            case .made:
                if let met = offer.met { ProfileMetView(met: met, model: model, onDone: onClose) }
            case .ended, nil:
                words("This handshake ended. Start again.", size: 17)
                PrimaryButton(title: "Start again") { await model.start() }
            }
        }
        if model.offer?.state != .showing { problem }
    }

    @ViewBuilder private var problem: some View {
        if let problem = model.problem {
            Text(problem)
                .scaledFont(14)
                .foregroundStyle(Theme.Color.error)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("profileHandshakeProblem")
        }
    }

    // MARK: - Showing a code (board 18)

    @ViewBuilder
    private func showing(_ offer: ProfileHandshakeOfferDTO) -> some View {
        let touch = model.touch
        let holding = touch.isPossible && !touch.blocked && !wantsLarge
        // What to do or show, and beside it, where both fit, the rest.
        ProfileHalves {
            if holding {
                ProfileHoldTogether(touch: touch) { await model.readAndroid() }
            } else {
                // iOS's own question is up while the app isn't active: not yet an answer.
                if touch.blocked, scenePhase == .active { ProfileTouchBlocked() }
                largeCode(offer)
                timeLeft(offer)
            }
        } trailing: {
            if holding {
                if let code = offer.code {
                    ProfileCodeBeside(code: code) { wantsLarge = true }
                }
                timeLeft(offer)
            } else {
                words("The other person points a camera at it. It works for two minutes, and only while you are side by side.")
            }
            scanButton
            notes
        }
    }

    @ViewBuilder
    private func timeLeft(_ offer: ProfileHandshakeOfferDTO) -> some View {
        if let ends = offer.endsAt {
            TimelineView(.periodic(from: .now, by: 1)) { context in
                let left = max(0, Int(ends.timeIntervalSince(context.date)))
                Text(left > 0 ? "Works for \(left / 60):\(String(format: "%02d", left % 60)) more" : "This code has run out")
                    .scaledFont(13, weight: .semibold)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .monospacedDigit()
                    .frame(maxWidth: .infinity)
            }
        }
    }

    @ViewBuilder
    private func largeCode(_ offer: ProfileHandshakeOfferDTO) -> some View {
        Text("Show this code")
            .scaledFont(22, weight: .bold)
            .foregroundStyle(Theme.Color.appText)
            .accessibilityAddTraits(.isHeader)
        words("Each of you confirms on your own phone. Pantopus keeps that you met, the day and the city, and nothing else.")
        if let code = offer.code {
            ProfileLargeHandshakeCode(code: code)
        }
    }

    private var scanButton: some View {
        GhostButton(title: "Scan their code") { model.scanning = true }
            .accessibilityIdentifier("profileHandshakeScan")
    }

    private var notes: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            note(.shieldCheck, "A handshake is Seen: both phones were in the same place and both people said yes.")
            note(.home, "Both of you need a verified home. That is what makes it count.")
        }
        .padding(Spacing.s4)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurfaceSunken, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
    }

    private func note(_ icon: PantopusIcon, _ text: String) -> some View {
        HStack(alignment: .top, spacing: Spacing.s3) {
            Icon(icon, size: 18, color: Theme.Color.appTextSecondary)
            Text(text)
                .scaledFont(13)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .combine)
    }

    // MARK: - Saying yes

    private func confirm(_ offer: ProfileHandshakeOfferDTO, ask: String, yes: String) -> some View {
        ProfileHalves {
            person(offer.them)
        } trailing: {
            Text(ask)
                .scaledFont(17, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
            words("Only say yes if you are side by side now. Pantopus keeps that you met, the day and the city, and nothing else.")
            PrimaryButton(title: yes, isLoading: model.working) { await model.sayYes() }
                .accessibilityIdentifier("profileHandshakeYes")
            GhostButton(title: "Not now") { onClose() }
        }
    }

    private func waiting(_ text: String) -> some View {
        HStack(spacing: Spacing.s3) {
            ProgressView()
            words(text)
        }
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder
    private func person(_ them: ProfileHandshakePersonDTO?) -> some View {
        if let them {
            HStack(spacing: Spacing.s3) {
                ProfileCreditAvatar(name: them.name, url: them.portraitURL.flatMap(URL.init(string:)))
                    .scaleEffect(1.4)
                    .frame(width: 56, height: 56)
                    .profileMarkRing(of: them.userId)
                VStack(alignment: .leading, spacing: 2) {
                    Text(them.name ?? "Someone on Pantopus")
                        .scaledFont(19, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                    if let seenAs = them.seenAs {
                        Text(seenAs)
                            .scaledFont(14)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(Spacing.s4)
            .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 20, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("profileHandshakeThem")
        }
    }

    private func words(_ text: String, size: CGFloat = 15) -> some View {
        Text(text)
            .scaledFont(size)
            .foregroundStyle(size > 15 ? Theme.Color.appText : Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
    }

    private func firstName(_ them: ProfileHandshakePersonDTO?) -> String {
        them?.name?.split(separator: " ").first.map(String.init) ?? "They"
    }
}

/// The code as a QR, on white so any camera reads it, in light and dark. Drawn exactly as sent.
struct ProfileHandshakeCode: View {
    let code: String
    var inset: CGFloat = Spacing.s4
    var corner: CGFloat = 20

    @State private var image: CGImage?

    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: corner, style: .continuous).fill(.white)
            if let image {
                Image(decorative: image, scale: 1)
                    .interpolation(.none)
                    .resizable()
                    .scaledToFit()
                    .padding(inset)
            }
        }
        .aspectRatio(1, contentMode: .fit)
        .overlay(RoundedRectangle(cornerRadius: corner, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
        .task(id: code) { image = Self.render(code) }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Your handshake code. The other person points their camera at it.")
        .accessibilityIdentifier("profileHandshakeCode")
    }

    private nonisolated(unsafe) static let context = CIContext()

    private static func render(_ text: String) -> CGImage? {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(text.utf8)
        filter.correctionLevel = "M"
        guard let output = filter.outputImage, output.extent.width > 0 else { return nil }
        let scale = max(640 / output.extent.width, 1)
        let scaled = output.transformed(by: CGAffineTransform(scaleX: scale, y: scale))
        return context.createCGImage(scaled, from: scaled.extent)
    }
}

/// "You and Maria have met" (board 19): what is kept, who sees it, Undo for 24 hours, Done.
struct ProfileMetView: View {
    let met: ProfileMetDTO
    let model: ProfileHandshakeModel
    let onDone: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            if model.undone {
                Text("Undone. Nothing of it is kept, for either of you.")
                    .scaledFont(17)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                PrimaryButton(title: "Done") { onDone() }
            } else {
                made
            }
        }
        .accessibilityIdentifier("profileHandshakeMade")
    }

    private var made: some View {
        ProfileHalves {
            whatIsKept
        } trailing: {
            whoSeesIt
        }
    }

    @ViewBuilder private var whatIsKept: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            Text(met.text)
                .scaledFont(24, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
            if let detail = met.detail {
                Text(detail).scaledFont(15).foregroundStyle(Theme.Color.appTextSecondary).fixedSize(horizontal: false, vertical: true)
            }
        }
        ProfileBlockCard {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                ProfileBlockTitle(title: "What is kept")
                Text(met.city == nil ? "That you met, and the day" : "That you met, the day and the city")
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                HStack(spacing: Spacing.s2) {
                    ProfileInkGlyph(ink: .seen)
                    Text("Seen · confirmed on both phones").scaledFont(12).foregroundStyle(Theme.Color.appTextSecondary)
                }
                Text("Never the address, the time of day, or who else was there.")
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    @ViewBuilder private var whoSeesIt: some View {
        ProfileBlockCard(padded: false) {
            ProfileBlockTitle(title: "Who sees it")
                .padding(.horizontal, Spacing.s4)
                .padding(.top, 14)
            ProfileTileRow(title: "On your profile", detail: "People you're connected to see the names. Everyone else sees a count.")
            ProfileRowDivider()
            ProfileTileRow(title: "On \(theirName)'s profile", detail: "\(theirName)'s choice")
        }
        if met.canUndo {
            GhostButton(title: "Undo", isLoading: model.working) {
                await model.undo()
            }
            .accessibilityIdentifier("profileHandshakeUndo")
        }
        PrimaryButton(title: "Done") { onDone() }
        Text("You can undo for 24 hours. Either of you can remove it later.")
            .scaledFont(13)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
    }

    private var theirName: String {
        met.them?.name?.split(separator: " ").first.map(String.init) ?? "Their"
    }
}

/// The code to show the other person: larger where what to do next is beside it, a phone's size where that is under it,
/// so "Scan their code" stays in view.
private struct ProfileLargeHandshakeCode: View {
    let code: String
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.wideColumnsSplit) private var split

    var body: some View {
        ProfileHandshakeCode(code: code)
            .frame(maxWidth: typeSize.isAccessibilitySize ? .infinity : split ? 340 : 280)
            .frame(maxWidth: .infinity)
    }
}
