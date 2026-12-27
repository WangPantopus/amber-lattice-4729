//
//  BusinessActivityFilterColumn.swift
//  Pantopus
//
//  When and who, beside the team's activity log on a big screen (`BusinessActivityLogView`): a tap lists only those
//  changes. Each person has the time of their latest change. Where the log is itself beside something, the same two are
//  menus over it.
//

import SwiftUI

struct BusinessActivityFilterColumn: View {
    let viewModel: BusinessActivityLogViewModel

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s1) {
                header("When")
                ForEach(BusinessActivitySpan.allCases, id: \.self) { span in
                    row(span.label, id: span.rawValue, isPicked: span == viewModel.span) { viewModel.pick(span) }
                }
                header("Who")
                    .padding(.top, Spacing.s4)
                row("Everyone", id: "everyone", isPicked: viewModel.person == nil) { viewModel.pick(nil) }
                people
            }
            .padding(Spacing.s3)
        }
        .refreshable { await viewModel.refresh() }
        .background(Theme.Color.appBg)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("businessActivity.filters")
    }

    @ViewBuilder private var people: some View {
        if viewModel.people.isEmpty {
            ForEach(0..<3, id: \.self) { _ in Shimmer(height: 52, cornerRadius: Radii.md) }
                .accessibilityHidden(true)
        } else {
            ForEach(viewModel.pickablePeople) { person in
                row(
                    person.name,
                    detail: person.latest.map(Self.latestWords),
                    id: person.id,
                    isPicked: person.id == viewModel.person?.id
                ) { viewModel.pick(person) }
            }
            if viewModel.mayHaveMore {
                Text("Others show up here as you scroll back.")
                    .scaledFont(12)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .padding(.horizontal, Spacing.s3)
                    .padding(.top, Spacing.s2)
            }
        }
    }

    private func header(_ title: String) -> some View {
        SectionHeader(title)
            .padding(.horizontal, Spacing.s3)
    }

    private func row(
        _ label: String,
        detail: String? = nil,
        id: String,
        isPicked: Bool,
        onPick: @escaping @MainActor () -> Void
    ) -> some View {
        Button(action: onPick) {
            VStack(alignment: .leading, spacing: 2) {
                Text(label)
                    .scaledFont(15, weight: isPicked ? .semibold : .regular)
                    .foregroundStyle(isPicked ? Theme.Color.business : Theme.Color.appText)
                if let detail {
                    Text(detail)
                        .scaledFont(12)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
            .multilineTextAlignment(.leading)
            .padding(.horizontal, Spacing.s3)
            .padding(.vertical, Spacing.s2)
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .background(
                isPicked ? Theme.Color.businessBg : Color.clear,
                in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
            )
            .pointerRowHover(cornerRadius: Radii.md)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isPicked ? .isSelected : [])
        .accessibilityIdentifier("businessActivity.filter.\(id)")
    }

    private static func latestWords(_ date: Date) -> String {
        let time = date.formatted(date: .omitted, time: .shortened)
        let calendar = Calendar.current
        if calendar.isDateInToday(date) { return "Last change today at \(time)" }
        if calendar.isDateInYesterday(date) { return "Last change yesterday at \(time)" }
        return "Last change \(BusinessActivityLogViewModel.dayWords(date))"
    }
}

/// When and who as two menus over the log, where their column has no room.
struct BusinessActivityFilterMenus: View {
    let viewModel: BusinessActivityLogViewModel

    var body: some View {
        HStack(spacing: Spacing.s3) {
            Menu {
                Picker("When", selection: Binding(get: { viewModel.span }, set: { viewModel.pick($0) })) {
                    ForEach(BusinessActivitySpan.allCases, id: \.self) { Text($0.label).tag($0) }
                }
            } label: {
                chip(viewModel.span.label)
            }
            .accessibilityLabel("When: \(viewModel.span.label)")
            .accessibilityIdentifier("businessActivity.menu.when")
            Menu {
                Picker("Who", selection: who) {
                    Text("Everyone").tag(String?.none)
                    ForEach(viewModel.pickablePeople) { Text($0.name).tag(String?.some($0.id)) }
                }
            } label: {
                chip(viewModel.person?.name ?? "Everyone")
            }
            .accessibilityLabel("Who: \(viewModel.person?.name ?? "Everyone")")
            .accessibilityIdentifier("businessActivity.menu.who")
            Spacer(minLength: Spacing.s0)
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.top, Spacing.s2)
    }

    private var who: Binding<String?> {
        Binding(
            get: { viewModel.person?.id },
            set: { id in viewModel.pick(viewModel.pickablePeople.first { $0.id == id }) }
        )
    }

    private func chip(_ words: String) -> some View {
        HStack(spacing: Spacing.s1) {
            Text(words)
                .scaledFont(14, weight: .semibold)
                .lineLimit(1)
            Icon(.chevronDown, size: 13, color: Theme.Color.business)
        }
        .foregroundStyle(Theme.Color.business)
        .padding(.horizontal, Spacing.s3)
        .frame(minHeight: 36)
        .background(Theme.Color.businessBg, in: Capsule())
        .pointerLift(cornerRadius: Radii.pill)
        .frame(minHeight: 44)
        .contentShape(Rectangle())
    }
}
