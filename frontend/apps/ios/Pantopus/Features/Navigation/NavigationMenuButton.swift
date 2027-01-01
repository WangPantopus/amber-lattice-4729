//
//  NavigationMenuButton.swift
//  Pantopus
//
//  The side menu on every tab (founder decision 2026-10-20): the top screen
//  of each tab carries this menu button, and `RootTabView` hosts the one
//  navigation drawer it opens, above the whole tab view. The drawer's rows
//  open their screens in the Place tab's stack (`NavigationMenuAction`), as
//  the account links (`/connections`, `/wallet` …) already did.
//

import SwiftUI

/// What the side menu asks the Place tab's stack to open.
enum NavigationMenuAction: Equatable {
    /// A drawer row's screen, pushed on the Place stack, for the Home or
    /// Business the menu is switched to.
    case open(NavigationDrawerDestination, context: NavigationDrawerContext = .personal(name: ""))
    /// "Back to Place": the Place stack's root.
    case backToPlace
    /// The Identity Center (launch cut #2, Personas).
    case identityCenter
    /// The notices, from the bell on Today; Back returns there.
    case notifications
    /// One of the four links under Today's Ask bar ("Buy something"); Back returns there.
    case start(HubRoute)
    /// "Send a Christmas card" from a chat, a person's page, Today or the menu; with an id, to that person, and with a draft,
    /// the one the assistant wrote. Back returns there.
    case christmasCard(toUserId: String?, toName: String?, draft: AIChristmasCardDraft? = nil)
}

/// The menu button that opens the side menu. Outside the tab view (a
/// preview, a cover without the tab model) it draws nothing.
struct NavigationMenuButton: View {
    @Environment(RootTabModel.self) private var rootTabs: RootTabModel?
    let accessibilityIdentifier: String
    /// A round material button for chrome floating over a map (Plans).
    var floating = false
    /// A round glass button over a picture (the sky at the top of your profile), white on a dark veil.
    var onPicture = false

    var body: some View {
        if let rootTabs {
            Button {
                rootTabs.showsNavigationMenu = true
            } label: {
                if onPicture {
                    PictureBarButtonFace(icon: .menu)
                } else if floating {
                    Icon(.menu, size: 20, color: Theme.Color.appText)
                        .frame(width: Spacing.s12, height: Spacing.s12)
                        .background(Circle().fill(.regularMaterial))
                        .shadow(color: .black.opacity(0.12), radius: 5, x: 0, y: 2)
                        .contentShape(Circle())
                        .pointerLift(cornerRadius: Radii.pill)
                } else {
                    Icon(.menu, size: 20, color: Theme.Color.appText)
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                        .pointerHighlight()
                }
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Menu")
            .accessibilityHint(rootTabs.menuHint)
            .accessibilityIdentifier(accessibilityIdentifier)
            // Every tab's first screen carries this button: the guidance pointer "Menu" rings it.
            .guidanceAnchor(.tipMenu)
        }
    }
}

extension View {
    /// What ☰ does where the menu is a sidebar, on a menu button a screen draws itself. Before sign-in there's no menu.
    func menuButtonHint() -> some View {
        modifier(MenuButtonHint())
    }
}

private struct MenuButtonHint: ViewModifier {
    @Environment(RootTabModel.self) private var rootTabs: RootTabModel?

    func body(content: Content) -> some View {
        content.accessibilityHint(rootTabs?.menuHint ?? "")
    }
}

/// The chat button at the top right of every tab's first screen but Mail's
/// (founder decision 2026-11-08, as Facebook shows Messenger): it carries the
/// unread count the Messages tab had and opens Messages over the tab you're
/// on. Outside the tab view it draws nothing.
struct MessagesButton: View {
    @Environment(RootTabModel.self) private var rootTabs: RootTabModel?
    let accessibilityIdentifier: String
    /// A round material button for chrome floating over a map (Plans).
    var floating = false

    var body: some View {
        if let rootTabs {
            Button {
                rootTabs.openMessages()
            } label: {
                Group {
                    if floating {
                        MessagesGlyph(unread: rootTabs.messagesBadge > 0)
                            .frame(width: Spacing.s12, height: Spacing.s12)
                            .background(Circle().fill(.regularMaterial))
                            .shadow(color: .black.opacity(0.12), radius: 5, x: 0, y: 2)
                            .contentShape(Circle())
                            .pointerLift(cornerRadius: Radii.pill)
                    } else {
                        MessagesGlyph(unread: rootTabs.messagesBadge > 0)
                            .frame(width: 44, height: 44)
                            .contentShape(Rectangle())
                            .pointerHighlight()
                    }
                }
                .overlay(alignment: .topLeading) {
                    if rootTabs.messagesBadge > 0 {
                        RootTabBadge(count: rootTabs.messagesBadge, ring: true)
                            .offset(x: floating ? 27 : 25, y: floating ? 3 : 4)
                    }
                }
            }
            .buttonStyle(.plain)
            .accessibilityLabel(rootTabs.messagesBadge > 0 ? "Messages, \(rootTabs.messagesBadge) unread" : "Messages")
            .accessibilityIdentifier(accessibilityIdentifier)
            // The guidance pointer "Messages" rings it.
            .guidanceAnchor(.tipMessages)
        }
    }
}

/// The bell on Today, between + and the chat button, with the number of unread notices: the same notices as the bell on
/// Place opens (founder, 2026-12-26). Outside the tab view it draws nothing.
struct NotificationsBellButton: View {
    @Environment(RootTabModel.self) private var rootTabs: RootTabModel?
    let accessibilityIdentifier: String
    @State private var unread = 0

    var body: some View {
        if let rootTabs {
            Button {
                rootTabs.openNotifications()
            } label: {
                Icon(.bell, size: 20, color: Theme.Color.appText)
                    .frame(width: 40, height: 44)
                    .contentShape(Rectangle())
                    .pointerHighlight()
                    .overlay(alignment: .topLeading) {
                        if unread > 0 { RootTabBadge(count: unread, ring: true).offset(x: 22, y: 4) }
                    }
            }
            .buttonStyle(.plain)
            .accessibilityLabel(unread > 0 ? "Notifications, \(unread) unread" : "Notifications")
            .accessibilityIdentifier(accessibilityIdentifier)
            .task { await read() }
            .refreshesOnStoreChange { await read() }
            .onChange(of: rootTabs.selected) { _, tab in if tab == .today { Task { await read() } } }
        }
    }

    private func read() async {
        guard let count = try? await ScreenStore.shared.load(
            NotificationsEndpoints.unreadCount,
            as: NotificationUnreadCountResponse.self,
            kind: .notifications,
            topics: [ScreenTopic.notifications]
        ).value else { return }
        unread = count.personalBellCount
    }
}

/// The face of a top-bar button over a picture (the sky at the top of a profile): a 36 pt dark veil with a white icon
/// in a 44 pt target. A picture looks the same in light and dark, so the veil does too.
struct PictureBarButtonFace: View {
    let icon: PantopusIcon
    var iconSize: CGFloat = 18

    var body: some View {
        Icon(icon, size: iconSize, strokeWidth: 2.1, color: SkyPalette.white.color)
            .frame(width: 36, height: 36)
            .background(SkyPalette.black.color(opacity: 0.34), in: Circle())
            .overlay(Circle().stroke(SkyPalette.white.color(opacity: 0.22), lineWidth: 1))
            .frame(width: 44, height: 44)
            .contentShape(Rectangle())
    }
}
