//
//  CardTableShareSheet.swift
//  Pantopus
//
//  Share opens a sheet over the table (launch key `card_table`): a picture
//  preview, then the size, the switch, and the actions. Actions the phone can't do
//  are hidden. If a picture can't be drawn it says so and offers Copy link.
//  Picture | Video shows when the server has the picture's video (CardTableShareVideo.swift).
//

import Photos
import SwiftUI
import UIKit

// swiftlint:disable:next type_body_length
struct CardTableShareSheet: View {
    let content: CardTableContent
    let art: CardTableArt
    let picture: UIImage?
    /// The person sent this card: the words talk about their own note.
    var isSender = false
    /// "Public link" changed here: the new id (nil: private), kept where `content` came from, so the sheet opened again
    /// starts from it (its own state goes with it).
    var onPublicChange: (String?) -> Void = { _ in }

    @State private var format: CardShareFormat = .story
    @State private var showsNote = false
    @State private var drawn: [String: UIImage] = [:]
    @State private var failed = false
    @State private var say: String?
    @State private var request: SystemSheetRequest?
    /// The button that asked for it: the list opens there on an iPad.
    @State private var asked = ""
    @State private var contentHeight: CGFloat = 0
    @State private var mode: CardShareMode = .picture
    /// "Public link" as changed here; until then the card's own (`content.publicLink`).
    @State private var changedPublicId: String?
    @State private var publicChanged = false
    @State private var filmURL: URL?
    @ScaledMetric(relativeTo: .title2) private var titleSize: CGFloat = 21
    @ScaledMetric(relativeTo: .footnote) private var sizeLabel: CGFloat = 13.5
    @ScaledMetric(relativeTo: .subheadline) private var noteTitle: CGFloat = 14.5
    @ScaledMetric(relativeTo: .caption) private var noteLine: CGFloat = 12.5
    @ScaledMetric(relativeTo: .caption2) private var actionLabel: CGFloat = 11.5
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.openURL) private var openURL

    private var key: String {
        "\(format.rawValue)-\(content.sealed || format == .link ? false : showsNote)"
    }

    private var inviteCode: String? {
        PersonalInviteLink.shared.code
    }

    /// The card's public link id while it's public; nil while private.
    private var publicId: String? {
        publicChanged ? changedPublicId : content.publicLink?.publicId
    }

    private var cardPage: String {
        CardTableShareLinks.cardPage(content, inviteCode: inviteCode, publicId: publicId)
    }

    /// "Public link": your own card from Sent, with words, a page and no seal (founder, 2026-11-29).
    private var offersPublicLink: Bool {
        isSender && content.publicLink != nil && !content.sealed && !content.note.isEmpty
            && !(content.slug ?? "").isEmpty
    }

    var body: some View {
        ScrollView {
            VStack(spacing: 0) {
                header
                // The picture (or the film) with everything that goes with it beside it, where the card holds two columns.
                MailSheetColumns {
                    if filmURL != nil {
                        CardShareModeChoice(mode: $mode)
                            .padding(.top, 12)
                            .placeColumn(.trailing, order: 0)
                    }
                    if let filmURL, mode == .video {
                        CardShareVideoSection(
                            content: content, filmURL: filmURL, cardPage: cardPage, say: $say, request: $request
                        )
                    } else {
                        preview
                            .padding(.top, 12)
                            .placeColumn(.leading, order: 1)
                        options
                            .padding(.top, 12)
                            .placeColumn(.trailing, order: 2)
                    }
                    if let say {
                        Text(say)
                            .font(.system(size: 13))
                            .lineSpacing(3)
                            .foregroundStyle(MailPaper.tableCreamSoft)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .accessibilityIdentifier("cardShareSay")
                            .padding(.top, 12)
                            .placeColumn(.trailing, order: 3)
                    }
                }
            }
            .padding(.top, 12)
            .padding(.horizontal, 16)
            .padding(.bottom, 14)
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { contentHeight = $0 }
        }
        .scrollBounceBehavior(.basedOnSize)
        .frame(maxWidth: WideLayout.isBigScreen && !dynamicTypeSize.isAccessibilitySize ? .infinity : 520)
        .frame(maxWidth: .infinity)
        .background(MailPaper.tableSheet.ignoresSafeArea())
        // A page-wide card sized to what it shows on an iPad; the phone's sheet fits its content too.
        .presentationSizingPageFittedOnIPad(contentHeight > 0 ? [.height(contentHeight + 8), .large] : [.large])
        .presentationCornerRadius(22)
        .presentationBackground(MailPaper.tableSheet)
        .preferredColorScheme(.dark)
        .closesOnEscape { dismiss() }
        .cardShareSheet($request)
        .task(id: key) { draw() }
        // A thank-you card has no share video (Wave 5).
        .task { filmURL = content.thankYou == nil ? await CardShareVideoSection.find(content) : nil }
        .accessibilityIdentifier("cardShareSheet")
    }

    // MARK: Parts

    private var header: some View {
        HStack(spacing: 8) {
            Text(content.sealed ? "Share the sealed card" : "Share this card")
                .font(.system(size: titleSize, design: .serif))
                .foregroundStyle(MailPaper.tableCream)
                .accessibilityAddTraits(.isHeader)
            Spacer(minLength: 0)
            CardTableRoundButton(icon: .x, label: "Close", identifier: "cardShareClose") { dismiss() }
        }
    }

    /// The size, the switches and where the picture can go.
    private var options: some View {
        VStack(spacing: 12) {
            sizes
            if !content.sealed, format != .link { noteRow }
            if offersPublicLink, let link = content.publicLink {
                CardSharePublicRow(link: link, publicId: publicId, titleSize: noteTitle, lineSize: noteLine) { changed, words in
                    changedPublicId = changed
                    publicChanged = true
                    say = words
                    onPublicChange(changed)
                }
            }
            actions
        }
    }

    private var preview: some View {
        Group {
            if let image = drawn[key] {
                Image(uiImage: image)
                    .resizable()
                    .scaledToFit()
                    .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                    .shadow(color: .black.opacity(0.5), radius: 13, x: 0, y: 8)
                    .accessibilityLabel(previewLabel)
                    .accessibilityIdentifier("cardSharePreview")
            } else if failed {
                Text("We couldn’t draw this picture. You can still copy the link.")
                    .font(.system(size: 14))
                    .multilineTextAlignment(.center)
                    .foregroundStyle(MailPaper.tableCreamSoft)
                    .padding(.horizontal, 24)
                    .accessibilityIdentifier("cardShareDrawFailed")
            } else {
                ProgressView()
                    .tint(MailPaper.tableCream)
            }
        }
        .frame(maxWidth: .infinity)
        .frame(height: CardShareMode.previewHeight(dynamicTypeSize))
    }

    private var previewLabel: String {
        if content.sealed { return "The picture to share: the sealed envelope." }
        if showsNote, format != .link { return "The picture to share: the card and its note." }
        return "The picture to share: the card."
    }

    private var sizes: some View {
        HStack(spacing: 3) {
            ForEach(CardShareFormat.allCases) { size in
                Button {
                    format = size
                    say = nil
                } label: {
                    Text(size.title)
                        .font(.system(size: sizeLabel, weight: size == format ? .semibold : .regular))
                        .foregroundStyle(size == format ? MailPaper.tableCream : MailPaper.tableCreamSoft)
                        .frame(maxWidth: .infinity, minHeight: 36)
                        .background(
                            size == format ? MailPaper.tableCream.opacity(0.14) : .clear,
                            in: RoundedRectangle(cornerRadius: 9, style: .continuous)
                        )
                        .contentShape(Rectangle())
                        .pointerHighlight(cornerRadius: 9)
                        .mailTapReach(vertical: Spacing.s1)
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(size == format ? [.isButton, .isSelected] : .isButton)
                .accessibilityIdentifier("cardShareSize.\(size.rawValue)")
            }
        }
        .padding(3)
        .background(MailPaper.tableCream.opacity(0.08), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    }

    private var noteRow: some View {
        Toggle(isOn: $showsNote) {
            VStack(alignment: .leading, spacing: 2) {
                Text("Show the note")
                    .font(.system(size: noteTitle, weight: .semibold))
                    .foregroundStyle(MailPaper.tableCream)
                Text(noteWords)
                    .font(.system(size: noteLine))
                    .lineSpacing(2)
                    .foregroundStyle(MailPaper.tableCreamFaint)
            }
        }
        .tint(MailPaper.tableWax)
        .frame(minHeight: 44)
        .accessibilityIdentifier("cardShareShowNote")
    }

    private var noteWords: String {
        let first = content.firstName
        if isSender {
            return showsNote
                ? "This picture shows your words and first name."
                : "Your words and name stay private. Your address never shows."
        }
        return showsNote
            ? "This picture shows \(first)’s words and first name. Only share them if \(first) wouldn’t mind."
            : "\(first)’s words and name stay private. Your address never shows."
    }

    private var actions: some View {
        LazyVGrid(columns: WideLayout.gridColumns(phone: 6, minimum: 64, spacing: 6), spacing: 6) {
            action("Instagram", identifier: "instagram", glyph: AnyView(CardShareInstagramGlyph())) { shareInstagram() }
            action("Facebook", identifier: "facebook", glyph: AnyView(CardShareFacebookGlyph())) { shareFacebook() }
            action("Email", identifier: "email", glyph: icon(.mail)) { shareEmail() }
            action("Copy link", identifier: "link", glyph: icon(.link)) { copyLink() }
            action("Save", identifier: "save", glyph: icon(.download)) { save() }
            action("More", identifier: "more", glyph: icon(.moreHorizontal)) { shareSheet(kind: "more") }
            action("Share all", identifier: "all", glyph: icon(.layers)) { shareAll() }
        }
    }

    private func icon(_ name: PantopusIcon) -> AnyView {
        AnyView(Icon(name, size: 22, strokeWidth: 1.7, color: MailPaper.tableCream))
    }

    private func action(_ title: String, identifier: String, glyph: AnyView, perform: @escaping () -> Void) -> some View {
        Button {
            asked = identifier
            perform()
        } label: {
            VStack(spacing: 6) {
                glyph
                    .frame(width: 44, height: 44)
                    .background(MailPaper.tableCream.opacity(0.1), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                Text(title)
                    .font(.system(size: actionLabel))
                    .foregroundStyle(MailPaper.tableCreamSoft)
                    .lineLimit(2)
                    .multilineTextAlignment(.center)
                    .minimumScaleFactor(0.8)
            }
            .frame(maxWidth: .infinity, minHeight: 64, alignment: .top)
            .contentShape(Rectangle())
            .pointerHighlight()
        }
        .buttonStyle(.plain)
        .cardShareAtButton($request, asked: asked == identifier)
        .accessibilityIdentifier("cardShareAction.\(identifier)")
    }

    // MARK: Drawing

    private func draw() {
        failed = false
        guard drawn[key] == nil else { return }
        let scene = CardTableShareScene(
            format: format,
            showsNote: showsNote && !content.sealed,
            content: content,
            art: art,
            picture: picture
        )
        if let image = CardTableSharePicture.draw(scene) {
            drawn[key] = image
        } else {
            failed = true
        }
    }

    // MARK: Actions

    private func count(_ kind: String, asPost: Bool = false) {
        let body = HolidayCardSharedBody(
            design: content.design,
            kind: kind,
            // The server counts three sizes (no change in Part 11): an Open card, and Share all, count as a Post.
            format: format == .openCard || asPost ? CardShareFormat.post.rawValue : format.rawValue,
            withNote: showsNote && !content.sealed
        )
        Task { _ = try? await APIClient.shared.request(HolidayCardEndpoints.shared(body)) }
    }

    private var currentImage: UIImage? {
        drawn[key]
    }

    private func shareSheet(kind: String) {
        count(kind)
        var items: [Any] = []
        if let currentImage { items.append(currentImage) }
        items.append(cardPage)
        request = .share(items: items)
    }

    /// Share all (plan 11.3): up to three pictures together in the Post size: the shut envelope with its seal, the
    /// card, and the note page only with "Show the note" on. A sealed card shares its sealed picture only.
    private func shareAll() {
        let pieces: [CardShareFormat] = content.sealed
            ? [.post]
            : [.allEnvelope, .allFront] + (showsNote ? [.allNote] : [])
        let images = pieces.compactMap { piece in
            CardTableSharePicture.draw(CardTableShareScene(
                format: piece,
                showsNote: showsNote,
                content: content,
                art: art,
                picture: picture
            ))
        }
        guard !images.isEmpty else {
            say = "We couldn’t draw these pictures. You can still copy the link."
            return
        }
        count("more", asPost: true)
        request = .share(items: images + [cardPage])
    }

    private func shareInstagram() {
        if format == .story, let image = currentImage, let url = CardShareStories.instagram(image, page: cardPage) {
            count("instagram")
            openURL(url)
            return
        }
        shareSheet(kind: "instagram")
    }

    private func shareFacebook() {
        if format == .link, let url = CardTableShareLinks.facebookSharer(cardPage) {
            count("facebook")
            openURL(url)
            return
        }
        if format == .story, let image = currentImage, let url = CardShareStories.facebook(image) {
            count("facebook")
            openURL(url)
            return
        }
        shareSheet(kind: "facebook")
    }

    private func shareEmail() {
        count("email")
        // A thank-you card says so (Wave 5).
        let kind = content.thankYou?.name ?? "Christmas card"
        let body = isSender
            ? "I sent this \(kind) on Pantopus. You can send one too: \(cardPage)"
            : "I got this \(kind) on Pantopus. You can send one too: \(cardPage)"
        let subject = isSender ? "\(HolidayCardWords.kindWithArticle(content.thankYou)) I sent" : "Look what came in the mail"
        guard MailDraft.canSendMail else {
            // No Mail account on this phone: the share sheet offers whichever mail app it has.
            var items: [Any] = []
            if let currentImage { items.append(currentImage) }
            items.append(body)
            request = .share(items: items)
            return
        }
        let attachment = currentImage?.jpegData(compressionQuality: 0.9).map {
            MailDraft.Attachment(data: $0, mimeType: "image/jpeg", fileName: "christmas-card.jpg")
        }
        request = .mail(MailDraft(subject: subject, body: body, attachments: attachment.map { [$0] } ?? []))
    }

    private func copyLink() {
        count("link")
        // A travelling card copies its journey page's address (travelling card plan Part 7).
        // A public card copies its own page, which shows its words.
        let journey = content.sealed || publicId != nil ? nil : content.travel?.journey.flatMap(CardJourneyPage.init)
        UIPasteboard.general.string = journey?.url.absoluteString ?? cardPage
        say = "Link copied."
    }

    private func save() {
        guard let image = currentImage else {
            say = "We couldn’t draw this picture to save it. You can still copy the link."
            return
        }
        count("save")
        Task { @MainActor in say = await CardShareStories.save(image) }
    }
}

/// One tap to a new Story, where the phone has the app and this build has a Meta app ID (a free, public number). The
/// picture goes on the pasteboard, which is how Meta takes it.
@MainActor
enum CardShareStories {
    static func instagram(_ image: UIImage, page: String) -> URL? {
        guard let id = CardTableShareLinks.metaAppID, let data = image.pngData(),
              let url = URL(string: "instagram-stories://share?source_application=\(id)"),
              UIApplication.shared.canOpenURL(url) else { return nil }
        let item: [String: Any] = [
            "com.instagram.sharedSticker.backgroundImage": data,
            "com.instagram.sharedSticker.contentURL": page,
            "public.utf8-plain-text": page
        ]
        UIPasteboard.general.setItems([item], options: [.expirationDate: Date().addingTimeInterval(300)])
        return url
    }

    static func facebook(_ image: UIImage) -> URL? {
        guard let id = CardTableShareLinks.metaAppID, let data = image.pngData(),
              let url = URL(string: "facebook-stories://share?source_application=\(id)"),
              UIApplication.shared.canOpenURL(url) else { return nil }
        let item: [String: Any] = [
            "com.facebook.sharedSticker.backgroundImage": data,
            "com.facebook.sharedSticker.appID": id
        ]
        UIPasteboard.general.setItems([item], options: [.expirationDate: Date().addingTimeInterval(300)])
        return url
    }

    /// Saves to Photos, and says how it went.
    static func save(_ image: UIImage) async -> String {
        let status = await PHPhotoLibrary.requestAuthorization(for: .addOnly)
        guard status == .authorized || status == .limited else {
            return "Pantopus can’t save to your photos. You can allow it in Settings, under Privacy & Security, Photos."
        }
        do {
            try await PHPhotoLibrary.shared().performChanges {
                PHAssetChangeRequest.creationRequestForAsset(from: image)
            }
            return "Saved to your photos."
        } catch {
            let device = DeviceWords.plainName
            return "We couldn’t save it to your photos. Check that there’s room on your \(device), then try again."
        }
    }
}
