//
//  CallView.swift
//  Pantopus
//
//  A voice call on the screen: who it is, how it stands, and what can be done
//  about it. Full, or a bar at the top while the person uses the app.
//

import AVKit
import SwiftUI

struct CallView: View {
    /// Where the bar is while the call is small, nil while it fills the window (`CallWindow`).
    let onBar: (CGRect?) -> Void
    @State private var center = CallCenter.shared

    var body: some View {
        ZStack(alignment: .top) {
            if let showing = center.showing {
                if center.isSmall {
                    CallBar(showing: showing)
                        .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { onBar($0) }
                        .transition(.move(edge: .top).combined(with: .opacity))
                } else {
                    CallScreen(showing: showing)
                        .onAppear { onBar(nil) }
                        .transition(.opacity)
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .animation(.easeInOut(duration: 0.2), value: center.isSmall)
        .onChange(of: center.showing.map(CallStatus.words)) { _, words in
            if let words, !words.isEmpty { AccessibilityNotification.Announcement(words).post() }
        }
    }
}

/// How the call stands, in words, or its length once there is sound.
private struct CallStatus: View {
    let showing: CallCenter.Showing

    var body: some View {
        if showing.phase == .connected, let since = showing.since {
            Text(since, style: .timer)
                .monospacedDigit()
                .accessibilityIdentifier("callStatus")
        } else {
            Text(Self.words(showing)).accessibilityIdentifier("callStatus")
        }
    }

    /// Also what VoiceOver says as it changes.
    static func words(_ showing: CallCenter.Showing) -> String {
        switch showing.phase {
        case .incoming: showing.isBusy ? "Connecting…" : "Incoming voice call"
        case .calling: showing.isRinging ? "Ringing…" : "Calling…"
        case .connecting: "Connecting…"
        case .connected: "Connected"
        case .reconnecting: "Reconnecting…"
        case .over: showing.note ?? ""
        }
    }
}

private struct CallAvatar: View {
    let person: CallPersonDTO
    let size: CGFloat

    var body: some View {
        ZStack {
            Circle().fill(Theme.Color.primarySolid)
            Text(initials)
                .font(.system(size: size * 0.4, weight: .bold))
                .foregroundStyle(Theme.Color.appTextInverse)
            AvatarPhoto(url: person.photoURL.flatMap { URL(string: $0) })
        }
        .frame(width: size, height: size)
        .clipShape(Circle())
        .accessibilityHidden(true)
    }

    private var initials: String {
        person.name.split(separator: " ").prefix(2).compactMap(\.first).map(String.init).joined().uppercased()
    }
}

private struct CallScreen: View {
    let showing: CallCenter.Showing
    @Environment(\.openURL) private var openURL

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                if showing.phase != .over, showing.phase != .incoming {
                    Button { CallCenter.shared.isSmall = true } label: {
                        Icon(.chevronDown, size: 24, color: Theme.Color.appText)
                            .frame(width: 44, height: 44)
                            .contentShape(Rectangle())
                            .pointerHighlight()
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Use the app during the call")
                    .accessibilityIdentifier("callMakeSmall")
                }
                Spacer()
            }
            .frame(height: 44)
            .padding(.horizontal, Spacing.s2)
            VStack(spacing: Spacing.s10) {
                VStack(spacing: Spacing.s4) {
                    CallAvatar(person: showing.person, size: 120)
                    VStack(spacing: Spacing.s2) {
                        Text(showing.person.name)
                            .font(.system(size: 28, weight: .bold))
                            .foregroundStyle(Theme.Color.appText)
                            .accessibilityAddTraits(.isHeader)
                        CallStatus(showing: showing)
                            .font(.system(size: 17))
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                    .multilineTextAlignment(.center)
                }
                // Its place stays when the buttons go, so the name doesn't jump as the call ends.
                ZStack { controls }.frame(minHeight: 100, alignment: .top)
            }
            .padding(Spacing.s6)
            .readableWidth()
            .centeredClearOfFold()
        }
        .background(Theme.Color.appSurface.ignoresSafeArea())
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("callScreen")
        .accessibilityAddTraits(.isModal)
    }

    @ViewBuilder private var controls: some View {
        switch showing.phase {
        case .incoming:
            HStack(spacing: Spacing.s16) {
                CallControl(icon: .phoneOff, label: "Decline", fill: Theme.Color.errorSolid, id: "callDecline") {
                    CallCenter.shared.hangUp()
                }
                CallControl(icon: .phone, label: "Answer", fill: Theme.Color.successSolid, id: "callAnswer") { CallCenter.shared.answer() }
                    .disabled(showing.isBusy)
            }
        case .over:
            if showing.needsMicrophone {
                VStack(spacing: Spacing.s2) {
                    PrimaryButton(title: "Open Settings") {
                        CallCenter.shared.dismiss()
                        if let settings = URL(string: UIApplication.openSettingsURLString) { openURL(settings) }
                    }
                    GhostButton(title: "Not now") { CallCenter.shared.dismiss() }
                }
            } else if showing.stays {
                GhostButton(title: "Close") { CallCenter.shared.dismiss() }
            }
        default:
            HStack(alignment: .top, spacing: Spacing.s8) {
                CallControl(
                    icon: showing.isMuted ? .micOff : .mic,
                    label: showing.isMuted ? "Unmute" : "Mute",
                    isOn: showing.isMuted,
                    id: "callMute"
                ) { CallCenter.shared.toggleMute() }
                    .disabled(showing.phase == .calling)
                CallOutput()
                CallControl(
                    icon: .phoneOff, label: showing.phase == .calling ? "Cancel" : "Hang up", fill: Theme.Color.errorSolid, id: "callEnd"
                ) { CallCenter.shared.hangUp() }
            }
        }
    }
}

private struct CallControl: View {
    let icon: PantopusIcon
    let label: String
    var fill: Color?
    var isOn = false
    let id: String
    let action: () -> Void
    @Environment(\.isEnabled) private var isEnabled

    var body: some View {
        Button(action: action) {
            VStack(spacing: Spacing.s2) {
                Icon(icon, size: 26, color: fill != nil || isOn ? Theme.Color.appTextInverse : Theme.Color.appText)
                    .frame(width: 64, height: 64)
                    .background(fill ?? (isOn ? Theme.Color.appText : Theme.Color.appSurfaceSunken))
                    .clipShape(Circle())
                    .pointerLift()
                Text(label)
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .accessibilityHidden(true)
            }
            .opacity(isEnabled ? 1 : 0.4)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityIdentifier(id)
    }
}

/// Speaker on or off; with a headset or a car connected, the system's own list.
private struct CallOutput: View {
    @State private var audio = CallCenter.shared.audio

    var body: some View {
        if audio.hasOtherRoutes {
            CallControl(icon: .volume2, label: "Sound", isOn: false, id: "callSpeaker") {}
                .accessibilityHidden(true)
                .overlay(alignment: .top) { RoutePicker().frame(width: 64, height: 64) }
        } else if audio.hasEarpiece {
            CallControl(icon: .volume2, label: "Speaker", isOn: audio.isOnSpeaker, id: "callSpeaker") { audio.toggleSpeaker() }
                .accessibilityValue(audio.isOnSpeaker ? "On" : "Off")
        }
    }
}

/// The system's button for choosing where sound goes, drawn clear over ours.
private struct RoutePicker: UIViewRepresentable {
    func makeUIView(context _: Context) -> AVRoutePickerView {
        let view = AVRoutePickerView()
        view.tintColor = .clear
        view.activeTintColor = .clear
        view.prioritizesVideoDevices = false
        view.accessibilityLabel = "Speaker or headset"
        return view
    }

    func updateUIView(_: AVRoutePickerView, context _: Context) {}
}

/// The call while the person uses the app: a tap opens it again.
private struct CallBar: View {
    let showing: CallCenter.Showing

    var body: some View {
        HStack(spacing: Spacing.s3) {
            Button { CallCenter.shared.isSmall = false } label: {
                HStack(spacing: Spacing.s3) {
                    CallAvatar(person: showing.person, size: 32)
                    VStack(alignment: .leading, spacing: 0) {
                        Text(showing.person.name).font(.system(size: 15, weight: .semibold)).lineLimit(1)
                        HStack(spacing: Spacing.s1) {
                            CallStatus(showing: showing)
                            if showing.isMuted, showing.phase != .over { Text("· Muted").accessibilityLabel("Muted") }
                        }
                        .font(.system(size: 13))
                    }
                    Spacer(minLength: 0)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityHint("Opens the call")
            .accessibilityIdentifier("callBar")
            if showing.phase != .over {
                Button { CallCenter.shared.hangUp() } label: {
                    Icon(.phoneOff, size: 18, color: Theme.Color.errorSolid)
                        .frame(width: 52, height: 36)
                        .background(Theme.Color.appSurface)
                        .clipShape(Capsule())
                        .pointerLift()
                        .hitArea(horizontal: 4, vertical: 4)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Hang up")
                .accessibilityIdentifier("callBarEnd")
            }
        }
        // As high without its button, in the moment it says how the call ended.
        .frame(minHeight: 36)
        .foregroundStyle(Theme.Color.appTextInverse)
        .padding(.vertical, Spacing.s2)
        .padding(.leading, Spacing.s2)
        .padding(.trailing, Spacing.s3)
        .background(Theme.Color.successSolid)
        .clipShape(Capsule())
        .padding(.horizontal, Spacing.s3)
        // Where nothing of the system is above it (the iPhone Duo).
        .padding(.top, Spacing.s1)
        .padBottomActionWidth()
    }
}
