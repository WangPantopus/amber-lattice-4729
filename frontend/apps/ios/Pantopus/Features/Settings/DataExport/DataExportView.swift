//
//  DataExportView.swift
//  Pantopus
//
//  WS5.3 — GDPR data-export request UI. No backend export job yet;
//  routes users to privacy@ until `GET/POST /api/users/export` lands.
//

import SwiftUI

public struct DataExportView: View {
    private let onBack: @MainActor () -> Void

    @State private var showsEmailFallback = false

    public init(onBack: @escaping @MainActor () -> Void) {
        self.onBack = onBack
    }

    public var body: some View {
        ContentDetailShell(
            title: "Data export",
            onBack: onBack,
            header: { headerView },
            body: { contentBody },
            cta: { ctaBar }
        )
        .headerBeside()
        .background(Theme.Color.appBg)
        .accessibilityIdentifier("dataExport")
        .emailFallbackAlert(address: "privacy@pantopus.com", isPresented: $showsEmailFallback)
    }

    private var headerView: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("Get a copy of your data")
                .pantopusTextStyle(.h2)
                .foregroundStyle(Theme.Color.appText)
            Text(
                "You can ask for a copy of the personal data Pantopus keeps about you. " +
                    "For now a person answers each request by email."
            )
            .pantopusTextStyle(.small)
            .foregroundStyle(Theme.Color.appTextSecondary)
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.top, Spacing.s2)
    }

    private var contentBody: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            infoCard(
                title: "What's included",
                body: "Your profile, homes, posts, wallet history and settings, and when you sent messages, " +
                    "as files you can read."
            )
            infoCard(
                title: "How long it takes",
                body: "We answer within 30 days, at the email address of your account."
            )
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, Spacing.s4)
    }

    private func infoCard(title: String, body: String) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            Text(title)
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
            Text(body)
                .pantopusTextStyle(.small)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(Spacing.s4)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
    }

    private var ctaBar: some View {
        VStack(spacing: Spacing.s2) {
            PrimaryButton(title: "Email the privacy team") {
                if let url = URL(string: "mailto:privacy@pantopus.com?subject=A%20copy%20of%20my%20data") {
                    await openURL(url)
                }
            }
            .accessibilityIdentifier("dataExportRequestCTA")
        }
        // Half folded like a book, on one side of the iPhone Duo's fold; the bar itself stays full width.
        .besideFold()
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, Spacing.s3)
        .background(Theme.Color.appSurface)
    }

    @MainActor
    private func openURL(_ url: URL) async {
        // No mail app → say where to write instead of doing nothing.
        let opened = await UIApplication.shared.open(url, options: [:])
        if !opened {
            showsEmailFallback = true
        }
    }
}
