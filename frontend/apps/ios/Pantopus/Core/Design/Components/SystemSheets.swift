//
//  SystemSheets.swift
//  Pantopus
//
//  P6.6 — Reusable UIKit-backed system surfaces used by the placeholder
//  sweep: the share sheet (`UIActivityViewController`), the mail composer
//  (`MFMailComposeViewController`, with a `mailto:` fallback), and the
//  system contacts picker (`CNContactPickerViewController`). Centralising
//  them here keeps "Share …", "Invite …", and "Find people" on one
//  payload + one presentation path on both the Hub and You stacks.
//

import ContactsUI
import MessageUI
import SwiftUI
import UIKit

// MARK: - Invite copy / links

/// Single source of truth for the invite message and the links shared by
/// "Invite to Pantopus" and the post-contact-pick invite. An invite carries the
/// person's own link (`PersonalInviteLink`); any other share links to this
/// build's web home page.
public enum InviteLinks {
    /// This build's web home page (pantopus.com in production), for a share
    /// that isn't an invite or a page of its own.
    public static var siteURLString: String {
        publicWebOrigin
    }

    /// Use the existing public train page, with this build's web origin.
    public static func supportTrainURLString(trainId: String) -> String {
        let pathCharacters = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-_"))
        let encodedId = trainId.addingPercentEncoding(withAllowedCharacters: pathCharacters) ?? trainId
        return publicWebOrigin + "/support-trains/" + encodedId
    }

    /// A public web page such as `/terms`, with this build's web origin.
    public static func publicPageURLString(path: String) -> String {
        publicWebOrigin + path
    }

    /// A business's public page (web `/b/:username`), which the app also opens.
    public static func businessURLString(username: String) -> String {
        let pathCharacters = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-_."))
        let encoded = username.addingPercentEncoding(withAllowedCharacters: pathCharacters) ?? username
        return publicWebOrigin + "/b/" + encoded
    }

    /// A person's public profile (web `/u/:username`, the link web's own
    /// profile Share uses).
    public static func profileURLString(username: String) -> String {
        let pathCharacters = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-_."))
        let encoded = username.addingPercentEncoding(withAllowedCharacters: pathCharacters) ?? username
        return publicWebOrigin + "/u/" + encoded
    }

    /// "List your business" for a business that isn't on Pantopus, sent from the customer's own phone (founder,
    /// December 8). The name rides after the `#`, which browsers never send to a server, and the page fills it in.
    public static func businessInviteUrl(name: String) -> URL? {
        let clean = String(name.trimmingCharacters(in: .whitespacesAndNewlines).prefix(100))
        let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-_."))
        let encoded = clean.addingPercentEncoding(withAllowedCharacters: allowed) ?? ""
        return URL(string: publicWebOrigin + "/list-your-business" + (encoded.isEmpty ? "" : "#name=" + encoded))
    }

    public static let businessInviteMessage = "You should be on Pantopus. Make your free business page here:"

    /// This build's web origin (`PantopusPublicWebURL`), or production when
    /// it's missing or not an http(s) URL. No trailing slash.
    private static var publicWebOrigin: String {
        let configured = Bundle.main.object(forInfoDictionaryKey: "PantopusPublicWebURL") as? String
        let origin = configured.flatMap { URL(string: $0) }
        let base = origin.flatMap { url in
            ["https", "http"].contains(url.scheme ?? "") && url.host != nil ? url.absoluteString : nil
        } ?? "https://pantopus.com"
        return base.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
    }

    public static let inviteMessage =
        "Join me on Pantopus — everything about your home, trusted home help and your whole household in one place."

    /// Items handed to `UIActivityViewController` for an invite share: the
    /// words and the person's own invite link.
    @MainActor public static var shareItems: [Any] {
        [inviteMessage, PersonalInviteLink.shared.url]
    }
}

// MARK: - Share sheet

/// SwiftUI wrapper over `UIActivityViewController`. `items` accepts the
/// usual activity-item grab-bag (`String`, `URL`, `Data`, file URLs for a
/// PDF, …).
public struct SystemShareSheet: UIViewControllerRepresentable {
    private let items: [Any]
    private let onCompleted: (@MainActor () -> Void)?

    public init(items: [Any], onCompleted: (@MainActor () -> Void)? = nil) {
        self.items = items
        self.onCompleted = onCompleted
    }

    public func makeUIViewController(context _: Context) -> UIActivityViewController {
        let controller = UIActivityViewController(activityItems: items, applicationActivities: nil)
        controller.completionWithItemsHandler = { _, completed, _, error in
            guard completed, error == nil else { return }
            Task { @MainActor in onCompleted?() }
        }
        return controller
    }

    public func updateUIViewController(_: UIActivityViewController, context _: Context) {}
}

// MARK: - Share sheet from its button

public extension View {
    /// The system share sheet, opened from this view: put it on the Share button itself. On an iPad it is a popover
    /// pointing at the button, as Apple's apps show it (in a narrow iPad window the system makes it a sheet); on
    /// iPhones, the iPhone Duo included, it is the sheet it always was. `detents` are the phone sheet's, if it had any.
    func systemShareSheet(
        isPresented: Binding<Bool>,
        detents: Set<PresentationDetent>? = nil,
        onCompleted: (@MainActor () -> Void)? = nil,
        items: @escaping @MainActor () -> [Any]
    ) -> some View {
        modifier(ShareFromButton(isPresented: isPresented, items: items, detents: detents, onCompleted: onCompleted))
    }

    /// The same, opened while `item` is set, with the items it gives. Unlike `.sheet(item:)`, setting another item while
    /// the share is up doesn't present it again: the share shows the items it opened with.
    func systemShareSheet<Item: Identifiable>(
        item: Binding<Item?>,
        detents: Set<PresentationDetent>? = nil,
        items: @escaping @MainActor (Item) -> [Any]
    ) -> some View {
        let shown = Binding<Bool>(
            get: { item.wrappedValue != nil },
            set: { if !$0 { item.wrappedValue = nil } }
        )
        // The item is read when the sheet opens, as `.sheet(item:)` does.
        return systemShareSheet(isPresented: shown, detents: detents) { item.wrappedValue.map(items) ?? [] }
    }
}

private struct ShareFromButton: ViewModifier {
    @Binding var isPresented: Bool
    let items: @MainActor () -> [Any]
    let detents: Set<PresentationDetent>?
    let onCompleted: (@MainActor () -> Void)?

    func body(content: Content) -> some View {
        if WideLayout.isPad {
            content.background(
                SharePopoverAnchor(isPresented: $isPresented, items: items, onCompleted: onCompleted)
                    .allowsHitTesting(false)
                    .accessibilityHidden(true)
            )
        } else {
            content.sheet(isPresented: $isPresented) {
                if let detents {
                    SystemShareSheet(items: items(), onCompleted: onCompleted).presentationDetents(detents)
                } else {
                    SystemShareSheet(items: items(), onCompleted: onCompleted)
                }
            }
        }
    }
}

/// A clear view behind the button that presents the share sheet as a popover pointing at itself.
private struct SharePopoverAnchor: UIViewRepresentable {
    @Binding var isPresented: Bool
    let items: @MainActor () -> [Any]
    let onCompleted: (@MainActor () -> Void)?

    func makeUIView(context _: Context) -> UIView {
        let view = UIView()
        view.backgroundColor = .clear
        view.isUserInteractionEnabled = false
        return view
    }

    func updateUIView(_ view: UIView, context: Context) {
        context.coordinator.binding = $isPresented
        if isPresented, context.coordinator.shown == nil {
            // Out of the view update that asked for it.
            Task { @MainActor in present(from: view, coordinator: context.coordinator) }
        } else if !isPresented, let shown = context.coordinator.shown {
            context.coordinator.shown = nil
            shown.dismiss(animated: true)
        }
    }

    /// The button left the screen with its share list open: the list goes too, with whatever it opened, as a sheet does.
    static func dismantleUIView(_: UIView, coordinator: Coordinator) {
        guard let shown = coordinator.shown else { return }
        coordinator.shown = nil
        shown.presentingViewController?.dismiss(animated: false)
    }

    func makeCoordinator() -> Coordinator {
        Coordinator()
    }

    @MainActor
    final class Coordinator {
        var shown: UIActivityViewController?
        var binding: Binding<Bool>?
    }

    @MainActor
    private func present(from view: UIView, coordinator: Coordinator) {
        guard coordinator.shown == nil, coordinator.binding?.wrappedValue == true else { return }
        // From the anchor's own window (with more than one window open, the one the person is using).
        guard let window = view.window, let root = window.rootViewController else {
            coordinator.binding?.wrappedValue = false
            return
        }
        let host = AppWindow.topMost(of: root)
        let controller = UIActivityViewController(activityItems: items(), applicationActivities: nil)
        if let popover = controller.popoverPresentationController {
            popover.sourceView = view
            // A button gets the arrow, a full-width one or a card's row too, so it is told by its height; a whole screen
            // (the share put on a screen, not its button) gets the popover centred on it with no arrow, which has
            // nowhere to point.
            if view.bounds.height <= window.bounds.height / 3 {
                popover.sourceRect = view.bounds
            } else {
                popover.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 0, height: 0)
                popover.permittedArrowDirections = []
            }
        }
        controller.completionWithItemsHandler = { [weak coordinator] _, completed, _, error in
            Task { @MainActor in
                coordinator?.shown = nil
                coordinator?.binding?.wrappedValue = false
                if completed, error == nil { onCompleted?() }
            }
        }
        coordinator.shown = controller
        host.present(controller, animated: true)
    }
}

// MARK: - Email fallback

/// Shown when a `mailto:` link can't open because no mail app is set up:
/// the address with a Copy action, so "Email us" never ends in silence.
public struct EmailFallbackAlert: ViewModifier {
    let address: String
    @Binding var isPresented: Bool

    public func body(content: Content) -> some View {
        content.alert("No email app found", isPresented: $isPresented) {
            Button("Copy address") { UIPasteboard.general.string = address }
            Button("OK", role: .cancel) {}
        } message: {
            Text("Write to us at \(address).")
        }
    }
}

public extension View {
    /// Pair with `UIApplication.open(mailtoURL)` returning `false`.
    func emailFallbackAlert(address: String, isPresented: Binding<Bool>) -> some View {
        modifier(EmailFallbackAlert(address: address, isPresented: isPresented))
    }
}

// MARK: - Mail compose

/// Draft payload for the system mail composer. Carries a `mailtoURL`
/// fallback for devices with no configured Mail account.
public struct MailDraft: Identifiable, Hashable, Sendable {
    /// A file on the message.
    public struct Attachment: Hashable, Sendable {
        public let data: Data
        public let mimeType: String
        public let fileName: String

        public init(data: Data, mimeType: String, fileName: String) {
            self.data = data
            self.mimeType = mimeType
            self.fileName = fileName
        }
    }

    public let id = UUID()
    public let recipients: [String]
    public let subject: String
    public let body: String
    public let attachments: [Attachment]

    public init(recipients: [String] = [], subject: String, body: String, attachments: [Attachment] = []) {
        self.recipients = recipients
        self.subject = subject
        self.body = body
        self.attachments = attachments
    }

    /// `true` when the device has at least one Mail account configured.
    @MainActor public static var canSendMail: Bool {
        MFMailComposeViewController.canSendMail()
    }

    /// `mailto:` URL used as a fallback when `canSendMail` is false.
    public var mailtoURL: URL? {
        var comps = URLComponents()
        comps.scheme = "mailto"
        comps.path = recipients.joined(separator: ",")
        comps.queryItems = [
            URLQueryItem(name: "subject", value: subject),
            URLQueryItem(name: "body", value: body)
        ]
        return comps.url
    }
}

/// SwiftUI wrapper over `MFMailComposeViewController`. Present only when
/// `MailDraft.canSendMail` is true; otherwise open `mailtoURL`.
public struct MailComposeSheet: UIViewControllerRepresentable {
    private let draft: MailDraft
    private let onFinish: @MainActor @Sendable () -> Void

    public init(draft: MailDraft, onFinish: @escaping @MainActor @Sendable () -> Void = {}) {
        self.draft = draft
        self.onFinish = onFinish
    }

    public func makeUIViewController(context: Context) -> MFMailComposeViewController {
        let controller = MFMailComposeViewController()
        controller.mailComposeDelegate = context.coordinator
        controller.setToRecipients(draft.recipients)
        controller.setSubject(draft.subject)
        controller.setMessageBody(draft.body, isHTML: false)
        for attachment in draft.attachments {
            controller.addAttachmentData(attachment.data, mimeType: attachment.mimeType, fileName: attachment.fileName)
        }
        return controller
    }

    public func updateUIViewController(_: MFMailComposeViewController, context _: Context) {}

    public func makeCoordinator() -> Coordinator {
        Coordinator(onFinish: onFinish)
    }

    public final class Coordinator: NSObject, MFMailComposeViewControllerDelegate {
        private let onFinish: @MainActor @Sendable () -> Void

        init(onFinish: @escaping @MainActor @Sendable () -> Void) {
            self.onFinish = onFinish
        }

        public func mailComposeController(
            _ controller: MFMailComposeViewController,
            didFinishWith _: MFMailComposeResult,
            error _: (any Error)?
        ) {
            let onFinish = onFinish
            Task { @MainActor in
                controller.dismiss(animated: true)
                onFinish()
            }
        }
    }
}

// MARK: - Contacts picker

/// A contact the user selected from the system picker.
public struct PickedContact: Hashable, Sendable {
    public let name: String
    public let phone: String?
    public let email: String?
}

/// SwiftUI wrapper over `CNContactPickerViewController`. Presenting the
/// picker does not require `NSContactsUsageDescription` — selection runs
/// out-of-process and only the chosen contact is returned.
public struct ContactPickerSheet: UIViewControllerRepresentable {
    private let onPicked: (PickedContact) -> Void
    private let onCancel: () -> Void

    public init(
        onPicked: @escaping (PickedContact) -> Void,
        onCancel: @escaping () -> Void = {}
    ) {
        self.onPicked = onPicked
        self.onCancel = onCancel
    }

    public func makeUIViewController(context: Context) -> CNContactPickerViewController {
        let picker = CNContactPickerViewController()
        picker.delegate = context.coordinator
        return picker
    }

    public func updateUIViewController(_: CNContactPickerViewController, context _: Context) {}

    public func makeCoordinator() -> Coordinator {
        Coordinator(onPicked: onPicked, onCancel: onCancel)
    }

    public final class Coordinator: NSObject, CNContactPickerDelegate {
        private let onPicked: (PickedContact) -> Void
        private let onCancel: () -> Void

        init(
            onPicked: @escaping (PickedContact) -> Void,
            onCancel: @escaping () -> Void
        ) {
            self.onPicked = onPicked
            self.onCancel = onCancel
        }

        public func contactPicker(_: CNContactPickerViewController, didSelect contact: CNContact) {
            let name = CNContactFormatter.string(from: contact, style: .fullName) ?? ""
            onPicked(PickedContact(
                name: name,
                phone: contact.phoneNumbers.first?.value.stringValue,
                email: contact.emailAddresses.first.map { $0.value as String }
            ))
        }

        public func contactPickerDidCancel(_: CNContactPickerViewController) {
            onCancel()
        }
    }
}

// MARK: - Shared request enum for share / mail

/// Identifiable wrapper so a host can drive a single `.sheet(item:)` for
/// either a share or a mail-compose surface.
public enum SystemSheetRequest: Identifiable {
    case share(items: [Any])
    case mail(MailDraft)

    public var id: String {
        switch self {
        case .share: "share"
        case let .mail(draft): "mail-\(draft.id.uuidString)"
        }
    }

    @MainActor @ViewBuilder
    public func makeView() -> some View {
        switch self {
        case let .share(items):
            SystemShareSheet(items: items)
        case let .mail(draft):
            MailComposeSheet(draft: draft)
        }
    }
}

// MARK: - Find-people modifier (contacts picker → invite share)

private struct FindPeopleSheetModifier: ViewModifier {
    @Binding var isPresented: Bool
    @State private var pendingInvite = false
    @State private var showInvite = false

    func body(content: Content) -> some View {
        content
            .sheet(
                isPresented: $isPresented,
                onDismiss: {
                    if pendingInvite {
                        pendingInvite = false
                        showInvite = true
                    }
                },
                content: {
                    ContactPickerSheet(
                        onPicked: { _ in
                            pendingInvite = true
                            isPresented = false
                        },
                        onCancel: { isPresented = false }
                    )
                }
            )
            // From the view that opens Find people: a popover pointing at it on an iPad.
            .systemShareSheet(isPresented: $showInvite) { InviteLinks.shareItems }
    }
}

public extension View {
    /// Presents the system contacts picker; once the user picks someone,
    /// follows with the invite share sheet so "Find people" ends in a real
    /// invite rather than a dead-end.
    func findPeopleSheet(isPresented: Binding<Bool>) -> some View {
        modifier(FindPeopleSheetModifier(isPresented: isPresented))
    }
}
