//
//  ProfileLinkProofView.swift
//  Pantopus
//
//  Proving a link's page is yours (board 11): signing in to the site it is on, where the server offers it, or a line on
//  the page.
//

import SwiftUI

/// The link being proven, and where that opens: decided when it is asked for, so a turn or a resize doesn't move it.
struct ProfileLinkProving: Identifiable, Hashable {
    let link: ProfilePieceEditorModel.Link
    /// Over the piece in a card of its own (an iPad); else pushed, as on a phone.
    let inCard: Bool

    var id: String {
        link.id
    }

    @MainActor
    init(link: ProfilePieceEditorModel.Link) {
        self.link = link
        inCard = WideLayout.isPad
    }
}

extension View {
    /// "Prove it's yours" for one of a piece's links, over its editor.
    func provesLink(_ proving: Binding<ProfileLinkProving?>, model: ProfilePieceEditorModel) -> some View {
        modifier(ProvesLink(proving: proving, model: model))
    }
}

private struct ProvesLink: ViewModifier {
    @Binding var proving: ProfileLinkProving?
    let model: ProfilePieceEditorModel
    /// The card: its bar, what to put on the page, what a check answered, the button and the note; the ways to sign in
    /// take more.
    @ScaledMetric(relativeTo: .body) private var cardHeight: CGFloat = 600
    @ScaledMetric(relativeTo: .body) private var signInHeight: CGFloat = 180

    func body(content: Content) -> some View {
        content
            .navigationDestination(item: $proving[inCard: false]) { proving in
                ProfileLinkProofView(model: model, link: proving.link)
                    .profileColumn()
                    .pushedPage(proving)
            }
            .sheet(item: $proving[inCard: true]) { proving in
                NavigationStack {
                    ProfileLinkProofView(model: model, link: proving.link)
                        .toolbar {
                            ToolbarItem(placement: .cancellationAction) {
                                Button("Close") { self.proving = nil }
                            }
                        }
                        .closesOnEscape { self.proving = nil }
                }
                .frame(idealHeight: cardHeight + (proving.link.card?.signIn == nil ? 0 : signInHeight))
                .presentationDetentsFittingContentOnIPad([.large])
            }
    }
}

private extension ProfileLinkProving? {
    /// The one that opens this way. Not a binding made of closures, which would be another one at every pass.
    subscript(inCard inCard: Bool) -> ProfileLinkProving? {
        get { self?.inCard == inCard ? self : nil }
        set { if newValue == nil, self?.inCard == inCard { self = nil } }
    }
}

/// "Prove it's yours": the line to put on the page, then "Check now". Pushed inside the editor's own stack; on an iPad in
/// a card over it.
struct ProfileLinkProofView: View {
    let model: ProfilePieceEditorModel
    let link: ProfilePieceEditorModel.Link

    @State private var proof: ProfileLinkProofDTO?
    @State private var linkId: String?
    @State private var checking = false
    @State private var answer: String?
    @State private var proven = false
    @State private var copied: String?
    @State private var signingIn = false
    /// How signing in to the link's site ended, when it proved nothing.
    @State private var signInAnswer: String?
    @State private var browser = OAuthWebAuthenticationCoordinator()
    @Environment(\.dismiss) private var dismiss

    private var card: ProfilePieceReadDTO.LinkCard? {
        model.links.first { $0.card?.id == linkId }?.card
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                Text("Prove the page is yours")
                    .scaledFont(22, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityAddTraits(.isHeader)
                Text(link.url)
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .textSelection(.enabled)
                if proven {
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        ProfileInkGlyph(ink: .seen)
                        Text("Seen: \(card?.how ?? "the page is proven yours"). The card shows it.")
                            .scaledFont(15, weight: .semibold)
                            .foregroundStyle(Theme.Color.appText)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    .accessibilityElement(children: .combine)
                    PrimaryButton(title: "Done") { dismiss() }
                } else if let proof {
                    if let site = card?.signIn {
                        signInPart(site)
                        Text("Or put a line on the page")
                            .scaledFont(17, weight: .semibold)
                            .foregroundStyle(Theme.Color.appText)
                            .accessibilityAddTraits(.isHeader)
                            .padding(.top, Spacing.s2)
                    }
                    if let how = proof.how {
                        Text(how).scaledFont(15).foregroundStyle(Theme.Color.appText).fixedSize(horizontal: false, vertical: true)
                    }
                    copyRow(proof.line, label: "For the page's title or description")
                    if let meta = proof.meta {
                        copyRow(meta, label: "For your own site")
                    }
                    if let answer {
                        Text(answer).scaledFont(14).foregroundStyle(Theme.Color.appTextStrong)
                    }
                    if card?.signIn == nil {
                        PrimaryButton(title: "Check now", isLoading: checking, isEnabled: linkId != nil, action: check)
                    } else {
                        GhostButton(title: "Check now", isLoading: checking, isEnabled: !signingIn, action: check)
                    }
                } else if let problem = model.problem {
                    Text(problem).scaledFont(14).foregroundStyle(Theme.Color.error)
                } else {
                    ProgressView().frame(maxWidth: .infinity)
                }
                Text("No picture is loaded from the page itself, so the site never learns who looked.")
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .padding(.top, Spacing.s2)
            }
            .padding(Spacing.s4)
        }
        .background(Theme.Color.appBg)
        .navigationTitle("Prove it's yours")
        .navigationBarTitleDisplayMode(.inline)
        .task {
            guard proof == nil, let got = await model.proof(for: link) else { return }
            proof = got.0
            linkId = got.linkId
        }
    }

    private func check() async {
        guard let linkId else { return }
        checking = true
        defer { checking = false }
        answer = await model.check(linkId: linkId)
        proven = answer == nil
    }

    /// Board 11's other way: sign in to the site that hosts the page, in the system's sign-in browser.
    private func signInPart(_ site: ProfilePieceReadDTO.LinkCard.SignIn) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if let note = site.note {
                Text(note).scaledFont(15).foregroundStyle(Theme.Color.appText).fixedSize(horizontal: false, vertical: true)
            }
            if let signInAnswer {
                Text(signInAnswer)
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextStrong)
                    .fixedSize(horizontal: false, vertical: true)
            }
            PrimaryButton(title: site.text, isLoading: signingIn, isEnabled: !checking) {
                guard let linkId, !signingIn else { return }
                signingIn = true
                signInAnswer = nil
                let ended = await model.signIn(to: site, linkId: linkId, browser: browser)
                signingIn = false
                signInAnswer = ended
                proven = ended == nil
                AccessibilityNotification.Announcement(ended ?? "The page is proven yours.").post()
            }
            .accessibilityIdentifier("profileLinkSignIn")
            if let terms = site.terms, let url = URL(string: terms.url), url.scheme == "https" {
                Link(terms.text, destination: url).scaledFont(13).frame(minHeight: 44).pointerHighlightsWords()
            }
        }
    }

    private func copyRow(_ text: String, label: String) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text(label).scaledFont(13, weight: .semibold).foregroundStyle(Theme.Color.appTextSecondary)
            HStack(spacing: Spacing.s2) {
                Text(text)
                    .font(.system(.body, design: .monospaced))
                    .foregroundStyle(Theme.Color.appText)
                    .textSelection(.enabled)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Button(copied == text ? "Copied" : "Copy") {
                    UIPasteboard.general.string = text
                    copied = text
                }
                .scaledFont(14, weight: .semibold)
                .frame(minWidth: 44, minHeight: 44)
                .pointerHighlightsWords()
            }
            .padding(Spacing.s3)
            .background(Theme.Color.appSurfaceSunken, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        }
    }
}
