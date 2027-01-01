//
//  InvoiceRecipientPicker.swift
//  Pantopus
//
//  Who an invoice or a quote is for: picked from the people this crew already
//  knows (`GET …/invoice-recipients`); their id is what's sent.
//

import SwiftUI

@MainActor
struct InvoiceRecipientPicker: View {
    @Bindable var viewModel: BusinessSendViewModel
    var title = "Recipient"
    /// Said when the search finds no one.
    let noOne: String

    var body: some View {
        if let person = viewModel.recipient {
            VStack(alignment: .leading, spacing: Spacing.s1) {
                HStack(spacing: 2) {
                    Text(title)
                        .pantopusTextStyle(.caption)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                    Text("*")
                        .pantopusTextStyle(.caption)
                        .foregroundStyle(Theme.Color.error)
                        .accessibilityHidden(true)
                }
                HStack(spacing: Spacing.s2) {
                    initials(person.name)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(person.name)
                            .font(.system(size: 13.5, weight: .semibold))
                            .foregroundStyle(Theme.Color.appText)
                            .lineLimit(WideLayout.isBigScreen ? 2 : 1)
                        if let handle = MadeUpUsername.handle(person.username) {
                            Text(handle)
                                .font(.system(size: 11.5))
                                .foregroundStyle(Theme.Color.appTextSecondary)
                                .lineLimit(WideLayout.isBigScreen ? 2 : 1)
                        }
                    }
                    Spacer(minLength: Spacing.s0)
                    Button { viewModel.clearRecipient() } label: {
                        Icon(.x, size: 16, color: Theme.Color.appTextSecondary)
                            .frame(width: 32, height: 32)
                            .pointerHighlight(cornerRadius: Radii.pill)
                            .hitAreaOnBigScreens(horizontal: 6, vertical: 6)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Change recipient")
                    .accessibilityIdentifier("createInvoice.recipient.change")
                }
                .padding(Spacing.s3)
                .background(Theme.Color.appSurface)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                        .stroke(Theme.Color.appBorder, lineWidth: 1)
                )
            }
            .accessibilityIdentifier("createInvoice.recipient.chosen")
        } else {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                PantopusTextField(
                    title,
                    text: $viewModel.recipientQuery,
                    placeholder: "Search people you know",
                    isRequired: true,
                    identifier: "createInvoice.recipient"
                )
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()

                options
            }
        }
    }

    private var options: some View {
        VStack(spacing: Spacing.s0) {
            if let error = viewModel.recipientSearchError {
                VStack(alignment: .leading, spacing: Spacing.s2) {
                    Text(error).foregroundStyle(Theme.Color.error)
                    Button { viewModel.searchRecipients(immediately: true) } label: {
                        Text("Try again").pointerHighlight(outset: Spacing.s2)
                    }
                    .accessibilityIdentifier("createInvoice.recipient.retry")
                }
                .font(.system(size: 13))
                .padding(Spacing.s3)
                .accessibilityIdentifier("createInvoice.recipient.error")
            } else if viewModel.recipientOptions.isEmpty {
                Text(viewModel.isSearchingRecipients ? "Searching…" : noOne)
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.Color.appTextMuted)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(Spacing.s3)
                    .accessibilityIdentifier("createInvoice.recipient.empty")
            } else {
                ForEach(viewModel.recipientOptions) { person in
                    Button { viewModel.selectRecipient(person) } label: {
                        HStack(spacing: Spacing.s2) {
                            initials(person.name)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(person.name)
                                    .font(.system(size: 13.5, weight: .semibold))
                                    .foregroundStyle(Theme.Color.appText)
                                    .lineLimit(WideLayout.isBigScreen ? 2 : 1)
                                Text([MadeUpUsername.handle(person.username), person.relationLabel]
                                    .compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · "))
                                    .font(.system(size: 11.5))
                                    .foregroundStyle(Theme.Color.appTextSecondary)
                                    .lineLimit(WideLayout.isBigScreen ? 2 : 1)
                            }
                            Spacer(minLength: Spacing.s0)
                        }
                        .padding(.horizontal, Spacing.s3)
                        .padding(.vertical, Spacing.s2)
                        .contentShape(Rectangle())
                        .pointerRowHover()
                    }
                    .buttonStyle(.plain)
                    .accessibilityElement(children: .combine)
                    .accessibilityAddTraits(.isButton)
                    .accessibilityIdentifier("createInvoice.recipient.option")
                    if person.id != viewModel.recipientOptions.last?.id {
                        Divider()
                    }
                }
            }
        }
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                .stroke(Theme.Color.appBorderSubtle, lineWidth: 1)
        )
    }

    private func initials(_ name: String) -> some View {
        ZStack {
            Circle().fill(Theme.Color.business)
            Text(String(name.prefix(1)).uppercased())
                .font(.system(size: 12, weight: .bold))
                .foregroundStyle(Theme.Color.appTextInverse)
        }
        .frame(width: 32, height: 32)
        .accessibilityHidden(true)
    }
}
