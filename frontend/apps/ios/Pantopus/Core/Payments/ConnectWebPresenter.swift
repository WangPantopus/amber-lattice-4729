//
//  ConnectWebPresenter.swift
//  Pantopus
//
//  Block 3C — presents Stripe-hosted Connect pages (the Account Link
//  onboarding flow and the Express dashboard) in an in-app
//  `SFSafariViewController`. Onboarding is entirely Stripe-hosted (bank /
//  identity / KYC); we only open the URL and, when the seller returns
//  (dismisses the browser), the caller re-reads `/connect/account` to reflect
//  the new payouts-enabled state. Abstracted behind a protocol so the wallet
//  view-model stays unit-testable with a stub.
//

import SafariServices
import UIKit

@MainActor
public protocol ConnectWebPresenting: Sendable {
    /// Present `url` in an in-app browser and resolve when the seller
    /// dismisses it (returns to the app). For onboarding the caller then
    /// refreshes Connect status; for the dashboard there's nothing to refresh.
    func present(url: URL) async
}

@MainActor
public final class ConnectWebPresenter: NSObject, ConnectWebPresenting, SFSafariViewControllerDelegate {
    private var continuation: CheckedContinuation<Void, Never>?

    override public init() {
        super.init()
    }

    public func present(url: URL) async {
        // The in-app browser shows web pages only; any other address is not opened.
        guard ExternalLink.isWeb(url), let host = AppWindow.topViewController else { return }
        await withCheckedContinuation { continuation in
            self.continuation = continuation
            let safari = SFSafariViewController(url: url)
            // Page-sized on an iPad: iPadOS 27 shows it as a small card by itself.
            if UIDevice.current.userInterfaceIdiom == .pad { safari.modalPresentationStyle = .pageSheet }
            safari.delegate = self
            host.present(safari, animated: true)
        }
    }

    public func safariViewControllerDidFinish(_: SFSafariViewController) {
        continuation?.resume()
        continuation = nil
    }
}
