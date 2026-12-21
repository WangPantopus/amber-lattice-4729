import SafariServices
import SwiftUI

/// Uses the same URL detector as chat; user text is never interpreted as markup.
struct PostLinkText: View {
    let text: String
    @State private var openedLink: BrowserLink?

    init(_ text: String) {
        self.text = text
    }

    var body: some View {
        Text(linkedText)
            .tint(Theme.Color.primary600)
            .environment(\.openURL, OpenURLAction { url in
                guard ["https", "http"].contains(url.scheme?.lowercased() ?? "") else { return .discarded }
                // Our own pay and booking links open in the app.
                if CheckoutLinks.open(url) { return .handled }
                // A Pantopus story opens in Today's Story Reader.
                if TodayStoryLinks.openInApp(url, other: { openedLink = BrowserLink(url: $0) }) { return .handled }
                openedLink = BrowserLink(url: url)
                return .handled
            })
            .sheet(item: $openedLink) { link in
                // Page-sized on an iPad, so a web page isn't phone-sized there.
                PostLinkBrowser(url: link.url).ignoresSafeArea().presentationSizingPageOnIPad()
            }
    }

    private var linkedText: AttributedString {
        var result = AttributedString(text)
        for match in ChatLinkDetection.linkMatches(in: text) {
            if let range = Range(match.range, in: result) {
                result[range].link = match.url
            }
        }
        return result
    }

    private struct BrowserLink: Identifiable {
        let url: URL
        var id: String {
            url.absoluteString
        }
    }
}

private struct PostLinkBrowser: UIViewControllerRepresentable {
    let url: URL
    func makeUIViewController(context _: Context) -> SFSafariViewController {
        SFSafariViewController(url: url)
    }

    func updateUIViewController(_: SFSafariViewController, context _: Context) {}
}
