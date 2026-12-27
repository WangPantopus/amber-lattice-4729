//
//  CardPageModel.swift
//  Pantopus
//
//  The web view behind `CardPageView`: one page of the website, kept to the
//  cards. A link to anywhere else opens over it in the phone's own browser
//  sheet, a file it makes (a birthday for the calendar) opens to be kept,
//  and sharing is the phone's own.
//

import SwiftUI
import WebKit

@Observable
@MainActor
final class CardPageModel: NSObject {
    enum Phase {
        case loading, shown, failed
    }

    let page: CardPage
    private(set) var phase = Phase.loading
    /// The page's own dark, so the bar over it is one with it.
    private(set) var tint = MailPaper.tableNight
    /// A file the page made, shown to be kept.
    var file: URL?

    @ObservationIgnored var onSheet: (@MainActor () -> Void)?
    @ObservationIgnored private(set) lazy var webView = makeWebView()
    @ObservationIgnored private let account: String?
    /// "From" on a card written here, to begin with: the first name of whoever is signed in.
    @ObservationIgnored private let fromName: String
    @ObservationIgnored private var tintWatch: NSKeyValueObservation?
    @ObservationIgnored private var saving: URL?
    @ObservationIgnored private let browser = ConnectWebPresenter()

    init(page: CardPage, account: String?, fromName: String = "") {
        self.page = page
        self.account = account
        self.fromName = fromName
    }

    func load() {
        guard let url = page.url else {
            phase = .failed
            return
        }
        phase = .loading
        webView.load(URLRequest(url: url))
    }

    /// The page keeps the links of the cards made here, the keys that take them back and a card half written, and nothing
    /// else holds them. Each account on this phone has its own, until it signs out (`signedOut`).
    private static func storage(_ account: String?) -> WKWebsiteDataStore {
        account.flatMap(UUID.init(uuidString:)).map(WKWebsiteDataStore.init(forIdentifier:)) ?? .nonPersistent()
    }

    /// Signing out removes what Pantopus saved on this phone, and with it all the account's card pages kept. The question
    /// before it says what that means for cards already made (`SignOutWords`).
    static func signedOut(_ account: String?) {
        guard let account, HolidayCardDoors.shared.forgetCardPages(account: account), let id = UUID(uuidString: account) else { return }
        Task {
            // Emptied first: a page that is still closing holds on to the store itself.
            let kept = WKWebsiteDataStore(forIdentifier: id)
            await kept.removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast)
        }
    }

    private func makeWebView() -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = Self.storage(account)
        configuration.applicationNameForUserAgent = "PantopusApp"
        configuration.allowsInlineMediaPlayback = true
        let told = CardPageScript.source(for: page, fromName: fromName)
        let script = WKUserScript(source: told, injectionTime: .atDocumentStart, forMainFrameOnly: true)
        configuration.userContentController.addUserScript(script)
        configuration.userContentController.add(CardPageEar(self), name: CardPageScript.ear)
        let webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        // The table's dark shows through until the page is drawn.
        webView.isOpaque = false
        webView.backgroundColor = .clear
        webView.scrollView.backgroundColor = .clear
        tintWatch = webView.observe(\.themeColor) { [weak self] _, _ in
            MainActor.assumeIsolated { self?.takeTint() }
        }
        return webView
    }

    private func takeTint() {
        if let color = webView.themeColor { tint = Color(uiColor: color) }
    }

    /// One of the cards' own pages, on the website this build uses.
    private func isCard(_ url: URL) -> Bool {
        guard let home = page.url else { return false }
        return url.scheme == home.scheme && url.host == home.host && url.port == home.port && url.path.hasPrefix("/cards/")
    }

    /// Anywhere that isn't a card: all the cards are the app's own sheet, and the rest opens over the page.
    fileprivate func leave(to url: URL) {
        if let home = page.url, url.host == home.host, url.path == "/cards" {
            onSheet?()
        } else if ExternalLink.isWeb(url) {
            Task { await browser.present(url: url) }
        } else {
            UIApplication.shared.open(url)
        }
    }

    fileprivate func hear(_ message: [String: Any]) {
        if let made = message["made"] as? Int, let account { HolidayCardDoors.shared.noteCardsMade(made, account: account) }
        if let open = message["open"] as? String, let url = URL(string: open) { leave(to: url) }
    }
}

// MARK: - The page's own moves

extension CardPageModel: WKNavigationDelegate, WKUIDelegate {
    func webView(_: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        if action.shouldPerformDownload { return .download }
        guard action.targetFrame?.isMainFrame == true, let url = action.request.url, url.scheme != "about" else { return .allow }
        if url.scheme == "blob" { return .download }
        if isCard(url) { return .allow }
        leave(to: url)
        return .cancel
    }

    func webView(_: WKWebView, decidePolicyFor response: WKNavigationResponse) async -> WKNavigationResponsePolicy {
        if response.isForMainFrame, let answer = response.response as? HTTPURLResponse, answer.statusCode >= 400 {
            phase = .failed
            return .cancel
        }
        return response.canShowMIMEType ? .allow : .download
    }

    func webView(_: WKWebView, didCommit _: WKNavigation!) {
        phase = .shown
        takeTint()
    }

    func webView(_: WKWebView, didFailProvisionalNavigation _: WKNavigation!, withError error: any Error) {
        // Stopped by the app itself: it opened somewhere else, or came as a file.
        let code = (error as NSError).code
        guard code != NSURLErrorCancelled, code != 102, phase == .loading else { return }
        phase = .failed
    }

    /// iOS took the page's memory back while the app was away. It loads again, and says so when it can't.
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        phase = .loading
        if webView.reload() == nil { load() }
    }

    func webView(
        _: WKWebView,
        createWebViewWith _: WKWebViewConfiguration,
        for action: WKNavigationAction,
        windowFeatures _: WKWindowFeatures
    ) -> WKWebView? {
        if let url = action.request.url { leave(to: url) }
        return nil
    }
}

// MARK: - Files

extension CardPageModel: WKDownloadDelegate {
    func webView(_: WKWebView, navigationAction _: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_: WKWebView, navigationResponse _: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }

    func download(_: WKDownload, decideDestinationUsing _: URLResponse, suggestedFilename name: String) async -> URL? {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        saving = folder.appendingPathComponent(URL(fileURLWithPath: name).lastPathComponent)
        return saving
    }

    func downloadDidFinish(_: WKDownload) {
        file = saving
    }
}

/// Hears the page without holding on to its web view (WebKit keeps whoever it is given).
private final class CardPageEar: NSObject, WKScriptMessageHandler {
    private weak var model: CardPageModel?

    init(_ model: CardPageModel) {
        self.model = model
    }

    func userContentController(_: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, let said = message.body as? [String: Any] else { return }
        model?.hear(said)
    }
}

// MARK: - What the page is told

enum CardPageScript {
    static let ear = "cards"

    /// Runs before the page does. It says the app shows it (the page then puts away its own ways out to the website, the
    /// store and the prices: `[data-app]` in PublicCards.module.css), hands over what goes along (the keys the website's
    /// own sheet uses, guestCards.ts), tells how many cards were made here, and brings links that leave the cards to the app.
    /// `fromName` fills "From" until a card made here was signed with another name.
    static func source(for page: CardPage, fromName: String = "") -> String {
        var along = ["pantopus:card-next-to": page.going.to ?? "", "pantopus:card-next-words": page.going.words]
        if page.going.quiet { along["pantopus:card-next-quiet"] = "1" }
        let handed = (try? JSONEncoder().encode(along)).flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
        let from = (try? JSONEncoder().encode(fromName)).flatMap { String(data: $0, encoding: .utf8) } ?? "\"\""
        return """
        (() => {
          document.documentElement.dataset.app = 'ios';
          const tell = (said) => window.webkit.messageHandlers.\(ear).postMessage(said);
          try {
            if (!sessionStorage.getItem('pantopus:app')) {
              sessionStorage.setItem('pantopus:app', 'ios');
              for (const [key, value] of Object.entries(\(handed))) if (value) sessionStorage.setItem(key, value);
            }
            const from = \(from);
            if (from && !localStorage.getItem('pantopus:card-from-name')) localStorage.setItem('pantopus:card-from-name', from);
            const lasts = (card) => Math.max(card.at, Date.parse(card.opensAt || '') || 0) + 90 * 864e5 > Date.now();
            const count = () => tell({ made: JSON.parse(localStorage.getItem('pantopus:cards-made-here') || '[]').filter(lasts).length });
            window.addEventListener('pantopus:cards-made-here-changed', count);
            count();
          } catch { /* storage off */ }
          document.addEventListener('click', (event) => {
            const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
            if (!link || link.hasAttribute('download')) return;
            const to = new URL(link.href);
            if (to.origin === location.origin && to.pathname.startsWith('/cards/') && !link.target) return;
            event.preventDefault();
            event.stopImmediatePropagation();
            tell({ open: to.href });
          }, true);
        })();
        """
    }
}
