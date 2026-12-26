//
//  MailMarginAsk.swift
//  Pantopus
//
//  What the business keeps of a full-price sale, before ads: asked once, on a results page or in the composer's last
//  step, and changeable where it is used. Every number under it is the server's, so the page is read again once saved.
//

import SwiftUI

@MainActor
struct MailMarginAsk: View {
    let businessId: String
    let ask: CampaignResultsPageDTO.Ask
    let onSaved: @MainActor () async -> Void

    @State private var typed: String
    @State private var isSaving = false
    @State private var problem: String?
    @FocusState private var isTyping: Bool

    init(businessId: String, ask: CampaignResultsPageDTO.Ask, onSaved: @escaping @MainActor () async -> Void) {
        self.businessId = businessId
        self.ask = ask
        self.onSaved = onSaved
        _typed = State(initialValue: ask.value.map(String.init) ?? "")
    }

    private var percent: Int? {
        Int(typed).flatMap { (1...100).contains($0) ? $0 : nil }
    }

    private var isChanged: Bool {
        typed.isEmpty ? ask.value != nil : percent != ask.value
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .center, spacing: Spacing.s3) {
                Text(ask.label)
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityHidden(true)
                // Beside the number, not under it: the number pad has no Done, and covers what is below.
                if isChanged { saveButton }
                field
            }
            if let line = problem ?? (typed.isEmpty || percent != nil ? nil : "A number from 1 to 100.") {
                MailOffersNoteLine(icon: .alertCircle, text: line, color: Theme.Color.error)
            } else if let sub = ask.sub {
                MailQuietText(sub)
            }
        }
        .onChange(of: ask) { _, new in
            guard !isTyping else { return }
            typed = new.value.map(String.init) ?? ""
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("mailMargin")
    }

    private var saveButton: some View {
        let ready = !isSaving && (typed.isEmpty || percent != nil)
        return Button { Task { await save() } } label: {
            Text(isSaving ? "Saving\u{2026}" : "Save")
                .scaledFont(15, weight: .semibold)
                .foregroundStyle(ready ? Theme.Color.primaryInk : Theme.Color.appTextMuted)
                .frame(minWidth: 44, minHeight: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(!ready)
        .accessibilityIdentifier("mailMargin.save")
    }

    /// "$35" while it is asked, "35%" once it is known.
    private var field: some View {
        HStack(spacing: 2) {
            if ask.value == nil { Text("$").foregroundStyle(Theme.Color.appTextSecondary).accessibilityHidden(true) }
            TextField("", text: $typed)
                .keyboardType(.numberPad)
                .multilineTextAlignment(.trailing)
                .focused($isTyping)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityLabel(ask.label)
                .accessibilityIdentifier("mailMargin.field")
            if ask.value != nil { Text("%").foregroundStyle(Theme.Color.appTextSecondary).accessibilityHidden(true) }
        }
        .scaledFont(15, weight: .semibold)
        .monospacedDigit()
        .padding(.horizontal, Spacing.s3)
        .frame(width: 92, height: 44)
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                .stroke(isTyping ? Theme.Color.primary600 : Theme.Color.appBorderStrong, lineWidth: isTyping ? 1.5 : 1)
        )
        // Tapping the number picks all of it, so what is typed takes its place.
        .onReceive(NotificationCenter.default.publisher(for: UITextField.textDidBeginEditingNotification)) { note in
            guard let field = note.object as? UITextField, field.keyboardType == .numberPad, field.text == typed else { return }
            Task { @MainActor in field.selectAll(nil) }
        }
        .onChange(of: typed) { _, new in
            let digits = String(new.filter(\.isNumber).prefix(3))
            if digits != new { typed = digits }
        }
    }

    private func save() async {
        guard !isSaving else { return }
        isSaving = true
        problem = nil
        isTyping = false
        defer { isSaving = false }
        do {
            _ = try await APIClient.shared.request(
                MailCampaignsEndpoints.margin(businessId: businessId, percent: typed.isEmpty ? nil : percent), as: EmptyResponse.self
            )
            await onSaved()
        } catch {
            problem = MailOffersFailure(error, fallback: "Couldn't save that just now. Please try again.").message
        }
    }
}
