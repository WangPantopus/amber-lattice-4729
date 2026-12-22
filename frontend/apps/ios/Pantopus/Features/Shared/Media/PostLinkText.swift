import SafariServices
import SwiftUI

/// Uses the same URL detector as chat; user text is never interpreted as markup.
struct PostLinkText: View {
    let text: String
    @State private var openedLink: PostTextLink?
    /// A screen above that presents the browser sheet itself, so it stays while this text is made anew
    /// (`PostPresentationHost`).
    @Environment(\.postPresentationHost) private var host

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
                if TodayStoryLinks.openInApp(url, other: { show($0) }) { return .handled }
                show(url)
                return .handled
            })
            .postLinkBrowser($openedLink)
    }

    private func show(_ url: URL) {
        let link = PostTextLink(url: url)
        if let host { host.link = link } else { openedLink = link }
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
}

/// A link tapped in a post's words, open in the app's own browser sheet.
struct PostTextLink: Identifiable {
    let url: URL
    var id: String {
        url.absoluteString
    }
}

extension View {
    /// The browser sheet a link in a post's words opens.
    func postLinkBrowser(_ opened: Binding<PostTextLink?>) -> some View {
        sheet(item: opened) { link in
            // Page-sized on an iPad, so a web page isn't phone-sized there.
            PostLinkBrowser(url: link.url).ignoresSafeArea().presentationSizingPageOnIPad()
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
