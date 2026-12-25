//
//  FindWorkNegotiate.swift
//  Pantopus
//
//  The rows "Negotiate for me" adds to "Find work for me" (`docs/product/deal-agent/06-six-screens.html`, 24): the first offer and
//  the last one by the hour, what the helper does and brings, and how many discussions a day. Pantopus never promises
//  anything that isn't ticked here, and never sends a bid.
//

import SwiftUI

struct FindWorkNegotiate: View {
    @Bindable var model: FindWorkModel
    let onToggle: (FindWorkModel.Row) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            DealOverline(text: "How I negotiate")
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                prices
                if !model.coversOptions.isEmpty {
                    PlaceRowDivider()
                    covers
                }
                PlaceRowDivider()
                setup
                PlaceRowDivider()
                Toggle(isOn: $model.terms.startsTalks) {
                    Text("Start discussions for me")
                        .scaledFont(15)
                        .foregroundStyle(Theme.Color.appText)
                }
                .tint(Theme.Color.primary600)
                .padding(.vertical, Spacing.s2)
                .frame(minHeight: 48)
                .accessibilityIdentifier("findWork.startsTalks")
                if model.terms.startsTalks {
                    PlaceRowDivider()
                    perDay
                }
            }
            if let words = model.permission {
                DealPermissionLists(words: words, others: "What posters see")
                    .opacity(model.isReadBack ? 1 : 0.45)
                if let line = words.endsLine { DealNote(text: line).accessibilityIdentifier("findWork.permission.ends") }
            } else if model.refusal == nil {
                DealSkeleton(rows: 3)
            } else {
                DealQuietButton(act: DealAct(title: DealWords.tryAgain, identifier: "findWork.readAgain") {
                    Task { await model.readBack() }
                })
            }
        }
    }

    @ViewBuilder private var prices: some View {
        VStack(alignment: .leading, spacing: 0) {
            DealAmountRow(
                label: "Aim for, by the hour",
                placeholder: "$0",
                text: $model.target,
                unit: " / hour",
                problem: model.problems["target_cents_per_hour"],
                identifier: "findWork.target"
            )
            hint("My first offer. After the fee, travel and costs.")
        }
        .id("findWork.at.target_cents_per_hour")
        PlaceRowDivider()
        VStack(alignment: .leading, spacing: 0) {
            DealAmountRow(
                label: "Last offer, by the hour",
                placeholder: "None",
                text: $model.last,
                unit: " / hour",
                problem: model.problems["last_cents_per_hour"],
                identifier: "findWork.last"
            )
            hint("It can stay empty.")
        }
        .id("findWork.at.last_cents_per_hour")
    }

    private func hint(_ words: String) -> some View {
        Text(words)
            .scaledFont(13)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.top, -6)
            .padding(.bottom, Spacing.s3)
    }

    private var covers: some View {
        VStack(alignment: .leading, spacing: 0) {
            DealRow(
                label: "What I do and bring",
                value: model.coversText,
                problem: model.problems["covers"],
                opens: true,
                isOpen: model.open == .covers,
                identifier: "findWork.covers"
            ) { onToggle(.covers) }
                .id("findWork.at.covers")
            if model.open == .covers {
                Text("I never promise anything you don\u{2019}t tick.")
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                ForEach(model.coversOptions) { group in
                    DealOverline(text: group.category)
                    ForEach(group.items) { item in
                        DealTickRow(
                            title: item.label,
                            isOn: model.terms.covers.contains(item.key),
                            identifier: "findWork.covers.\(item.key)"
                        ) { model.toggle(covering: item.key) }
                    }
                }
                Color.clear.frame(height: Spacing.s2)
            }
        }
    }

    private var setup: some View {
        VStack(alignment: .leading, spacing: 0) {
            DealRow(
                label: "Setup and disposal time",
                value: "\(model.terms.otherMinutes) min",
                opens: true,
                isOpen: model.open == .setup,
                identifier: "findWork.setup"
            ) { onToggle(.setup) }
            if model.open == .setup {
                DealStepper(
                    label: "Setup and disposal time",
                    value: $model.terms.otherMinutes,
                    range: 0...480,
                    step: 5,
                    identifier: "findWork.setup.stepper"
                ) { "\($0) min" }
            }
        }
    }

    private var perDay: some View {
        VStack(alignment: .leading, spacing: 0) {
            DealRow(
                label: "At most a day",
                value: "\(model.terms.perDay)",
                opens: true,
                isOpen: model.open == .perDay,
                identifier: "findWork.perDay"
            ) { onToggle(.perDay) }
            if model.open == .perDay {
                DealStepper(
                    label: "At most a day", value: $model.terms.perDay, range: 1...5, identifier: "findWork.perDay.stepper"
                ) { "\($0) \($0 == 1 ? "discussion" : "discussions")" }
            }
        }
    }
}
