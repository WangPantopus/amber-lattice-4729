//
//  MessageMock.swift
//  Pantopus
//
//  One message as a channel shows it (push, email, in-app, SMS) on a soft stage: the Message Preview's, and, on a big
//  screen, the one beside what is typed in the workflow and template editors (the big screens build, 2026-12-20).
//

import SwiftUI

/// The message of an editor as it arrives, under what is typed, where the page is in two columns. It follows every key,
/// with an example booking's details in place of the variables; Preview shows the other channels.
struct MessageAsItArrives: View {
    let channel: WorkflowChannel
    var subject: String?
    let message: String
    let accent: Color
    let accentBg: Color

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            AutoOverline(text: "As it arrives").padding(.horizontal, 2)
            if message.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                Text("Your message shows here as you write it.")
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .frame(maxWidth: .infinity)
                    .padding(.horizontal, Spacing.s4)
                    .padding(.vertical, Spacing.s8)
                    .background(Theme.Color.appSurfaceSunken)
                    .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
            } else {
                MessageMock(channel: channel, subject: filled(subject), message: filled(message), accent: accent, accentBg: accentBg)
                Text("With an example booking's details.")
                    .font(.system(size: 11))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .padding(.horizontal, 2)
            }
        }
        .accessibilityIdentifier("messageAsItArrives")
    }

    private func filled(_ text: String) -> String {
        MessagePreviewViewModel.interpolate(text, with: TemplateVariableCatalog.sampleValues)
    }

    private func filled(_ text: String?) -> String? {
        text.map { filled($0) }
    }
}

/// What a channel shows of a message whose variables are filled in.
struct MessageMock: View {
    let channel: WorkflowChannel
    let subject: String?
    let message: String
    let accent: Color
    let accentBg: Color

    var body: some View {
        VStack {
            switch channel {
            case .push: pushMock
            case .email: emailMock
            case .inApp: inAppMock
            case .sms: smsMock
            }
        }
        .frame(maxWidth: .infinity)
        .padding(Spacing.s4)
        .background(Theme.Color.appSurfaceSunken)
        .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
    }

    private var pushMock: some View {
        HStack(alignment: .top, spacing: 10) {
            autoIconTile(.bell, bg: accent, fg: Theme.Color.appTextInverse, size: 34, glyph: 17)
            VStack(alignment: .leading, spacing: 2) {
                HStack {
                    Text("Pantopus").font(.system(size: 12.5, weight: .bold)).foregroundStyle(Theme.Color.appText)
                    Spacer()
                    Text("now").font(.system(size: 10.5)).foregroundStyle(Theme.Color.appTextMuted)
                }
                Text(message).pantopusTextStyle(.caption).foregroundStyle(Theme.Color.appTextStrong).lineLimit(3)
            }
        }
        .padding(12)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .pantopusShadow(.sm)
    }

    private var emailMock: some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            HStack(spacing: Spacing.s2) {
                autoIconTile(.mail, bg: accent, fg: Theme.Color.appTextInverse, size: 30, glyph: 14)
                VStack(alignment: .leading, spacing: 1) {
                    Text("Pantopus").font(.system(size: 12, weight: .bold)).foregroundStyle(Theme.Color.appText)
                    Text("hi@pantopus.co").font(.system(size: 10.5)).foregroundStyle(Theme.Color.appTextMuted)
                }
                Spacer()
            }
            .padding(.bottom, Spacing.s2)
            if let subject, !subject.isEmpty {
                Text(subject).font(.system(size: 14, weight: .bold)).foregroundStyle(Theme.Color.appText).padding(.bottom, Spacing.s1)
            }
            AutoRowDivider().padding(.vertical, Spacing.s2)
            Text(message).font(.system(size: 12.5)).foregroundStyle(Theme.Color.appTextStrong).fixedSize(
                horizontal: false,
                vertical: true
            )
            AutoRowDivider().padding(.vertical, Spacing.s2)
            Text("Sent by Pantopus scheduling").font(.system(size: 10)).foregroundStyle(Theme.Color.appTextMuted)
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .pantopusShadow(.sm)
    }

    private var inAppMock: some View {
        HStack(alignment: .bottom, spacing: Spacing.s2) {
            autoIconTile(.messageSquare, bg: accentBg, fg: accent, size: 28, glyph: 14)
            Text(message)
                .font(.system(size: 12.5))
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.horizontal, 12)
                .padding(.vertical, 9)
                .background(Theme.Color.appSurface)
                .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                .pantopusShadow(.sm)
            Spacer(minLength: Spacing.s6)
        }
    }

    private var smsMock: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            HStack(alignment: .bottom, spacing: Spacing.s2) {
                Text(message)
                    .font(.system(size: 12.5))
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 9)
                    .background(Theme.Color.appSurfaceSunken)
                    .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                Spacer(minLength: Spacing.s6)
            }
            let msgCount = message.count > WorkflowChannel.smsSegmentLimit ? "2 messages" : "1 message"
            Text("\(message.count) characters · \(msgCount)")
                .font(.system(size: 10.5))
                .foregroundStyle(Theme.Color.appTextMuted)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
