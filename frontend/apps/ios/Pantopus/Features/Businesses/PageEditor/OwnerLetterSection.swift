//
//  OwnerLetterSection.swift
//  Pantopus
//
//  How often Pantopus's letter about the business comes to its owner's Mail: on Mondays, once a month, or not at all.
//  Only the owner it comes to sees it (`GET` and `PATCH /api/businesses/:id/owner-letter`); nothing shows while it
//  can't be read, since nothing else on the page waits for it. A choice is saved as it is tapped.
//

import Observation
import SwiftUI

public struct OwnerLetterSettingDTO: Decodable, Sendable, Hashable {
    public let ownerLetter: String
    public let yours: Bool

    private enum CodingKeys: String, CodingKey {
        case yours
        case ownerLetter = "owner_letter"
    }
}

enum OwnerLetterChoice: String, CaseIterable, Identifiable {
    case weekly, monthly, off

    var id: String {
        rawValue
    }

    var label: String {
        switch self {
        case .weekly: "Weekly"
        case .monthly: "Monthly"
        case .off: "Off"
        }
    }

    var line: String {
        switch self {
        case .weekly: "On Mondays, about the week before"
        case .monthly: "On the first, about the month before"
        case .off: "No letter. Insights is always there"
        }
    }
}

@Observable
@MainActor
final class OwnerLetterModel {
    /// Nil until it is read, and for anyone the letter doesn't come to.
    private(set) var choice: OwnerLetterChoice?
    /// The last tap wasn't saved.
    private(set) var failed = false
    private let businessId: String
    private let client: APIClient
    private var isSaving = false

    init(businessId: String, client: APIClient = .shared) {
        self.businessId = businessId
        self.client = client
    }

    func load() async {
        guard let setting: OwnerLetterSettingDTO = try? await client.request(BusinessInsightsEndpoints.ownerLetter(businessId: businessId)),
              setting.yours else { return }
        choice = OwnerLetterChoice(rawValue: setting.ownerLetter)
    }

    func choose(_ next: OwnerLetterChoice) async {
        guard let before = choice, next != before, !isSaving else { return }
        isSaving = true
        defer { isSaving = false }
        choice = next
        failed = false
        do {
            let saved: OwnerLetterSettingDTO = try await client.request(
                BusinessInsightsEndpoints.setOwnerLetter(businessId: businessId, choice: next.rawValue)
            )
            choice = OwnerLetterChoice(rawValue: saved.ownerLetter) ?? next
        } catch {
            choice = before
            failed = true
        }
    }
}

extension EnvironmentValues {
    /// The letter's setting for the page editor; nil where there is none (a preview, a new business).
    @Entry var ownerLetter: OwnerLetterModel?
}

@MainActor
struct OwnerLetterSection: View {
    let model: OwnerLetterModel

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("YOUR LETTER ABOUT THE BUSINESS")
                .font(.system(size: 11, weight: .semibold))
                .tracking(0.6)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .accessibilityAddTraits(.isHeader)
            Text("Sales, your best seller, new customers and one thing to try, in your Mail. Only you get it.")
                .font(.system(size: 13))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
            VStack(spacing: Spacing.s0) {
                ForEach(OwnerLetterChoice.allCases) { option in
                    row(option)
                    if option != OwnerLetterChoice.allCases.last { Divider().overlay(Theme.Color.appBorderSubtle) }
                }
            }
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).strokeBorder(Theme.Color.appBorder, lineWidth: 1))
            if model.failed {
                Text("Couldn\u{2019}t save that. Please try again.")
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.Color.error)
            }
        }
        .padding(.horizontal, Spacing.s4)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("editBusinessPage.ownerLetter")
    }

    private func row(_ option: OwnerLetterChoice) -> some View {
        let isOn = model.choice == option
        return Button { Task { await model.choose(option) } } label: {
            HStack(spacing: Spacing.s3) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(option.label).font(.system(size: 15, weight: .semibold)).foregroundStyle(Theme.Color.appText)
                    Text(option.line).font(.system(size: 13)).foregroundStyle(Theme.Color.appTextSecondary)
                }
                Spacer(minLength: Spacing.s2)
                if isOn { Icon(.check, size: 18, strokeWidth: 2.4, color: Theme.Color.business) }
            }
            .padding(.horizontal, Spacing.s4)
            .frame(minHeight: 56)
            .contentShape(Rectangle())
            .pointerRowHover()
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isOn ? .isSelected : [])
        .accessibilityIdentifier("ownerLetter.\(option.rawValue)")
    }
}
