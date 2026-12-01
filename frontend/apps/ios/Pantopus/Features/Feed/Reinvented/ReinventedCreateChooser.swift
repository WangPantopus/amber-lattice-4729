//
//  ReinventedCreateChooser.swift
//  Pantopus
//
//  The new Pulse's + asks first (the founder, 2026-11-29): a Moment, which disappears in 24 hours, or a Post, which
//  stays until its author deletes it. Each choice says how long it lasts before anything opens. Moment opens the Studio
//  and Post opens today's Pulse composer, exactly as the Studio's "Moment · 24h | Post · stays" switch does
//  (`ReinventedCreateSwitch`). The web's + asks the same, in the same words (`CreateChooser.tsx`).
//
//  What was picked opens only once the sheet has gone (`onDismiss`): the Studio is a full-screen cover on the Pulse
//  tab's root and the composer a push on its stack, and neither may start while the sheet is still on its way down.
//

import SwiftUI

/// The two things the new Pulse's + makes, in the words the chooser shows.
enum ReinventedCreateKind: String, CaseIterable, Identifiable {
    case moment
    case post

    var id: String {
        rawValue
    }

    var icon: PantopusIcon {
        self == .moment ? .hourglass : .pin
    }

    var title: String {
        self == .moment ? "Moment" : "Post"
    }

    /// How long it lasts: the line that tells the two apart.
    var lasts: String {
        self == .moment ? "Disappears in 24 hours" : "Stays until you delete it"
    }

    var detail: String {
        switch self {
        case .moment:
            "A quick photo, video or note. You can make it 1, 6 or 48 hours instead. "
                + "Afterwards it's kept in My Atlas, just for you."
        case .post:
            "Up to 9 photos and videos, a title and room to write. "
                + "An Ask, Heads Up, Event, Deal or Lost & Found closes once it's done."
        }
    }
}

/// The chooser's sheet, on the new Pulse (`ReinventedPulseView`), where its + is.
struct ReinventedCreateChoiceSheet: ViewModifier {
    @State private var create = ReinventedCreateSwitch.shared

    func body(content: Content) -> some View {
        content
            .sheet(
                isPresented: Binding(get: { create.choosing }, set: { create.choosing = $0 }),
                onDismiss: { create.openChosen() },
                content: { ReinventedCreateChooser { create.choose($0) } }
            )
    }
}

/// "What would you like to share?": Moment or Post, each with how long it lasts and what it holds.
struct ReinventedCreateChooser: View {
    let onChoose: (ReinventedCreateKind) -> Void

    /// The sheet is as tall as what it says.
    @State private var height: CGFloat = 400

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Text("What would you like to share?")
                .font(.system(size: 17, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            ForEach(ReinventedCreateKind.allCases) { kind in
                choice(kind)
            }
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.top, Spacing.s6)
        .padding(.bottom, Spacing.s4)
        .fixedSize(horizontal: false, vertical: true)
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
        .frame(maxHeight: .infinity, alignment: .top)
        .background(Theme.Color.appBg)
        .presentationDetentsFittingContentOnIPad([.height(height)], dragIndicator: .visible)
        .accessibilityIdentifier("reinventedCreate.chooser")
    }

    private func choice(_ kind: ReinventedCreateKind) -> some View {
        let moment = kind == .moment
        return Button { onChoose(kind) } label: {
            HStack(alignment: .top, spacing: Spacing.s3) {
                Icon(kind.icon, size: 22, color: moment ? Theme.Color.warning : Theme.Color.primaryInk)
                    .frame(width: 44, height: 44)
                    .background(moment ? Theme.Color.warningBg : Theme.Color.primary50)
                    .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                VStack(alignment: .leading, spacing: 3) {
                    Text(kind.title)
                        .font(.system(size: 17, weight: .bold))
                        .foregroundStyle(Theme.Color.appText)
                    Text(kind.lasts)
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(moment ? Theme.Color.warning : Theme.Color.primaryInk)
                    Text(kind.detail)
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                        .multilineTextAlignment(.leading)
                }
                Spacer(minLength: 0)
                Icon(.chevronRight, size: 16, color: Theme.Color.appTextMuted)
                    .frame(height: 44)
            }
            .padding(Spacing.s3)
            .background(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .fill(Theme.Color.appSurface)
            )
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .contentShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(kind.title). \(kind.lasts).")
        .accessibilityHint(kind.detail)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("reinventedCreate.choose.\(kind.rawValue)")
    }
}
