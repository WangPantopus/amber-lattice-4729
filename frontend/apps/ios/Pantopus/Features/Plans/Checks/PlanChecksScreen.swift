//
//  PlanChecksScreen.swift
//  Pantopus
//
//  Plans for the holidays, the business track B5 (07-screens C3, picture 14):
//  the business's guest list with money, opened from the totals on its plan.
//  Three totals, All / Not paid / Paid, a row a guest ("Pantopus" or "Yours",
//  then "Send a check", "Check sent · $52.00" / "Waiting" or "$38.40 · tip
//  $8.64" / "Paid"), the server's note and "Send a check". Tapping a paid
//  guest refunds all or a part. Read again every 5 seconds while open. On a
//  big screen the guests are a table, the money in columns of its own; where
//  the page is widest the totals stay in view beside it.
//

import SwiftUI

struct PlanChecksScreen: View {
    @State private var model: PlanChecksModel
    let onBack: () -> Void

    @State private var sending: PlanChecksRowDTO?
    @State private var picksGuest = false
    @State private var refunding: PlanChecksRowDTO?
    /// Beside the plan (`PlansPagesBeside`) it isn't the whole screen, so the tab bar stays.
    @Environment(\.plansListBesideMap) private var besidePlan
    /// Room for two columns or more (a big screen): the guests are a table.
    @State private var columns = 1
    @Environment(\.dynamicTypeSize) private var typeSize

    init(planId: String, onBack: @escaping () -> Void) {
        _model = State(initialValue: PlanChecksModel(planId: planId))
        self.onBack = onBack
    }

    var body: some View {
        VStack(spacing: 0) {
            PlanNavBar(title: model.title, leading: .back, onLeading: onBack)
            switch model.phase {
            case .loading:
                loading
            case let .error(message):
                errorState(message)
            case .loaded:
                if let list = model.list { content(list) }
            }
        }
        .readsPlanPageColumns($columns)
        // Wide enough for the totals beside the table, the page takes the room and not the reading column's.
        .readableColumnWidens(
            from: WideLayout.isBigScreen && !typeSize.isAccessibilitySize ? PlanPageWidth.page(holding: 3) : .infinity
        )
        .background(Theme.Color.appBg)
        .toolbar(.hidden, for: .navigationBar)
        .hidesTabBar(!besidePlan)
        .task { await model.watch() }
        .sheet(item: $sending) { row in
            PlanSendCheckSheet(row: row, dealOnBill: model.list?.dealOnBill == true) { amount, noDeal in
                await model.send(to: row, amount: amount, noDeal: noDeal)
            }
        }
        .sheet(item: $refunding) { row in
            PlanRefundCheckSheet(row: row) { amount in await model.refund(row, amount: amount) }
        }
        .overlay(alignment: .bottom) { toastView }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("planChecks")
    }

    private func content(_ list: PlanChecksListDTO) -> some View {
        ScrollView {
            PlanSideColumn(columns: columns > 2 ? columns : 1) {
                totals(list.totals)
                Picker("Show", selection: $model.filter) {
                    ForEach(PlanChecksModel.Filter.allCases) { filter in
                        Text(filter.rawValue).tag(filter)
                    }
                }
                .pickerStyle(.segmented)
                .frame(maxWidth: columns > 1 ? 420 : nil)
                .accessibilityIdentifier("planChecksFilter")
            } main: {
                if model.rows.isEmpty {
                    Text(list.rows.isEmpty ? "Nobody is in yet." : "Nobody here yet.")
                        .planFont(.small)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .frame(maxWidth: .infinity, minHeight: 64)
                } else {
                    PlanCardBox(padding: 0) {
                        VStack(spacing: 0) {
                            if columns > 1 { PlanChecksHeader() }
                            ForEach(Array(model.rows.enumerated()), id: \.element.id) { index, row in
                                if index > 0 || columns > 1 { Divider().overlay(Theme.Color.appBorder).padding(.leading, 64) }
                                PlanChecksRow(
                                    row: row,
                                    isTable: columns > 1,
                                    onSend: { sending = row },
                                    onOpenPaid: { refunding = row }
                                )
                            }
                        }
                    }
                }
                if let note = list.noteText {
                    PlanScopeLine(text: note, icon: .info).accessibilityIdentifier("planChecksNote")
                }
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.top, Spacing.s2)
            .padding(.bottom, Spacing.s6)
        }
        .refreshable { await model.load() }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            Button("Send a check") { picksGuest = true }
                .planButton(.primary)
                .disabled(list.rows.isEmpty)
                .accessibilityIdentifier("planSendCheck")
                // On its button: where it opens as a card (an iPad, the open Duo) it points at it.
                .confirmationDialog("Send a check to", isPresented: $picksGuest, titleVisibility: .visible) {
                    ForEach(list.rows) { row in
                        Button(row.name) { sending = row }
                    }
                    Button("Cancel", role: .cancel) {}
                }
                .padBottomActionWidth()
                .besideFold()
                .padding(.horizontal, Spacing.s4)
                .padding(.vertical, Spacing.s3)
                .background(Theme.Color.appSurface)
                .overlay(alignment: .top) { Divider().overlay(Theme.Color.appBorder) }
        }
    }

    /// C3 item 1: "14 guests in", "$126.24 paid so far", "$22.64 tips", each drawn large over its words.
    private func totals(_ totals: PlanChecksTotalsDTO) -> some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: Spacing.s2) { totalTiles(totals) }
            VStack(spacing: Spacing.s2) { totalTiles(totals) }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("planChecksTotals")
    }

    @ViewBuilder private func totalTiles(_ totals: PlanChecksTotalsDTO) -> some View {
        totalTile(totals.inText, identifier: "planChecksTotal.in")
        totalTile(totals.paidText, identifier: "planChecksTotal.paid")
        totalTile(totals.tipsText, identifier: "planChecksTotal.tips")
    }

    private func totalTile(_ text: String, identifier: String) -> some View {
        let parts = PlanChecksTotalsDTO.split(text)
        return VStack(alignment: .leading, spacing: 0) {
            Text(parts.big).planFont(.h3).monospacedDigit().foregroundStyle(Theme.Color.appText).fixedSize()
            Text(parts.small).planFont(.footnote).foregroundStyle(Theme.Color.appTextSecondary).fixedSize()
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).fill(Theme.Color.appSurfaceSunken))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(text)
        .accessibilityIdentifier(identifier)
    }

    /// The page's columns from the start: the totals beside the table where it has them there.
    private var loading: some View {
        PlanSideColumn(columns: columns > 2 ? columns : 1, spacing: Spacing.s3) {
            HStack(spacing: Spacing.s2) {
                ForEach(0..<3, id: \.self) { _ in Shimmer(width: columns > 2 ? nil : 110, height: 64, cornerRadius: 14) }
            }
        } main: {
            ForEach(0..<4, id: \.self) { _ in Shimmer(width: nil, height: 56, cornerRadius: Radii.lg) }
        }
        .frame(maxHeight: .infinity, alignment: .top)
        .padding(Spacing.s4)
        .accessibilityElement()
        .accessibilityLabel("Loading the guest list")
    }

    private func errorState(_ message: String) -> some View {
        VStack(spacing: Spacing.s3) {
            Text("Couldn't load the guest list").planFont(.bodyStrong).foregroundStyle(Theme.Color.appText)
            Text(message).planFont(.small).foregroundStyle(Theme.Color.appTextSecondary).multilineTextAlignment(.center)
            Button("Try again") { Task { await model.load() } }
                .planButton(.secondary, size: .small)
                .frame(maxWidth: 200)
                .accessibilityIdentifier("planChecksRetry")
            Spacer()
        }
        .padding(Spacing.s4)
        .frame(maxWidth: .infinity)
    }

    @ViewBuilder private var toastView: some View {
        if let toast = model.toast {
            ToastView(message: ToastMessage(text: toast))
                .padding(.bottom, 96)
                .dismissToast(after: toast, minimum: 2.5) { model.toast = nil }
        }
    }
}

/// The widths a guest's columns share with their header, where the list is a table.
private enum PlanChecksTable {
    /// The avatar's place, before the name.
    static let avatar: CGFloat = 40
    /// Who brought them.
    static let brought: CGFloat = 84
    /// Their check, and the tip on it.
    static let check: CGFloat = 76
    static let tip: CGFloat = 64
    /// Their check's state, or "Send a check".
    static let state: CGFloat = 132
}

/// The table's header on a big screen. A row reads the same words aloud itself.
private struct PlanChecksHeader: View {
    @ScaledMetric(relativeTo: .footnote) private var brought = PlanChecksTable.brought
    @ScaledMetric(relativeTo: .footnote) private var check = PlanChecksTable.check
    @ScaledMetric(relativeTo: .footnote) private var tip = PlanChecksTable.tip
    @ScaledMetric(relativeTo: .footnote) private var state = PlanChecksTable.state

    var body: some View {
        HStack(spacing: Spacing.s3) {
            word("Guest").padding(.leading, PlanChecksTable.avatar + Spacing.s3).frame(maxWidth: .infinity, alignment: .leading)
            word("Brought by").frame(width: brought, alignment: .leading)
            word("Check").frame(width: check, alignment: .trailing)
            word("Tip").frame(width: tip, alignment: .trailing)
            Color.clear.frame(width: state, height: 0)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, Spacing.s2)
        .accessibilityHidden(true)
    }

    private func word(_ text: String) -> some View {
        Text(text).planFont(.footnote).foregroundStyle(Theme.Color.appTextSecondary).lineLimit(1)
    }
}

/// C3 item 3: a guest, who brought them, and their check's state. In a table (`isTable`), each in its own column.
struct PlanChecksRow: View {
    let row: PlanChecksRowDTO
    var isTable = false
    let onSend: () -> Void
    let onOpenPaid: () -> Void
    @ScaledMetric(relativeTo: .footnote) private var brought = PlanChecksTable.brought
    @ScaledMetric(relativeTo: .footnote) private var check = PlanChecksTable.check
    @ScaledMetric(relativeTo: .footnote) private var tip = PlanChecksTable.tip
    @ScaledMetric(relativeTo: .footnote) private var state = PlanChecksTable.state

    var body: some View {
        HStack(spacing: Spacing.s3) {
            if isTable { cells } else { stacked }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, Spacing.s3)
        .contentShape(Rectangle())
        // Only a paid guest's row opens something.
        .modifier(PlanChecksRowHover(isOn: row.state == "paid"))
        .onTapGesture { if row.state == "paid" { onOpenPaid() } }
        .accessibilityElement(children: .combine)
        .accessibilityAction(named: row.state == "paid" ? "Refund" : "Send a check") {
            row.state == "paid" ? onOpenPaid() : onSend()
        }
        .accessibilityIdentifier("planChecksRow.\(row.requestId)")
    }

    private var initial: some View {
        Circle()
            .fill(Theme.Color.primary100)
            .frame(width: PlanChecksTable.avatar, height: PlanChecksTable.avatar)
            .overlay(Text(String(row.name.prefix(1))).planFont(.bodyStrong).foregroundStyle(Theme.Color.primary700))
            .accessibilityHidden(true)
    }

    private var name: some View {
        Text(row.name).planFont(.bodyStrong).foregroundStyle(Theme.Color.appText)
    }

    @ViewBuilder private var checkLine: some View {
        if let line = row.check?.text, row.state != "none" {
            Text(line).planFont(.small).monospacedDigit().foregroundStyle(Theme.Color.appTextSecondary)
        }
    }

    /// The name and who brought them. In a narrow column of a big screen the chip goes under a name it has no room beside,
    /// so neither breaks inside a word.
    @ViewBuilder private var nameLine: some View {
        if WideLayout.isBigScreen {
            ViewThatFits(in: .horizontal) {
                HStack(spacing: Spacing.s2) { nameAndBrought }
                VStack(alignment: .leading, spacing: 2) { nameAndBrought }
            }
        } else {
            HStack(spacing: Spacing.s2) { nameAndBrought }
        }
    }

    @ViewBuilder private var nameAndBrought: some View {
        name
        if let brought = row.broughtByText { broughtChip(brought) }
    }

    @ViewBuilder private var stacked: some View {
        initial
        VStack(alignment: .leading, spacing: 2) {
            nameLine
            checkLine
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        trailing
    }

    /// Under the header's words (`PlanChecksHeader`), column by column.
    @ViewBuilder private var cells: some View {
        HStack(spacing: Spacing.s3) {
            initial
            name
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        VStack(spacing: 0) { if let brought = row.broughtByText { broughtChip(brought) } }
            .frame(width: brought, alignment: .leading)
        let line = row.state == "none" ? nil : row.check?.text
        let money = line.map { PlanChecksRowDTO.money(in: $0) }
        amount(money?.check)
            .accessibilityLabel(line ?? "")
            .frame(width: check, alignment: .trailing)
        amount(money?.tip)
            .accessibilityHidden(true)
            .frame(width: tip, alignment: .trailing)
        trailing
            .frame(width: state, alignment: .trailing)
    }

    private func amount(_ text: String?) -> some View {
        Text(text ?? "")
            .planFont(.small)
            .monospacedDigit()
            .foregroundStyle(Theme.Color.appTextStrong)
            .multilineTextAlignment(.trailing)
            // An amount gets smaller where it doesn't fit; only words go on to another line.
            .lineLimit(text?.contains(" ") == true ? nil : 1)
            .minimumScaleFactor(0.8)
    }

    @ViewBuilder private var trailing: some View {
        switch row.state {
        case "none":
            Button("Send a check", action: onSend)
                .planButton(.secondary, size: .small)
                .fixedSize()
                .accessibilityIdentifier("planSendCheckRow.\(row.requestId)")
        case "paid":
            stateChip(row.check?.stateText ?? "Paid", ok: true)
        default:
            stateChip(row.check?.stateText ?? "", ok: false)
        }
    }

    private func broughtChip(_ text: String) -> some View {
        Text(text)
            .planFont(.caption)
            .fontWeight(.semibold)
            .foregroundStyle(text == "Pantopus" ? Theme.Color.primaryInk : Theme.Color.appTextStrong)
            .padding(.horizontal, 8)
            .frame(minHeight: 22)
            .background(Capsule().fill(text == "Pantopus" ? Theme.Color.primary50 : Theme.Color.appSurfaceSunken))
    }

    private func stateChip(_ text: String, ok: Bool) -> some View {
        HStack(spacing: 4) {
            if ok { Icon(.check, size: 12, strokeWidth: 2.4, color: Theme.Color.success) }
            Text(text).planFont(.footnote).fontWeight(.semibold)
        }
        .foregroundStyle(ok ? Theme.Color.success : Theme.Color.appTextStrong)
        .padding(.horizontal, 10)
        .frame(minHeight: 26)
        .background(Capsule().fill(ok ? Theme.Color.successBg : Theme.Color.appSurfaceSunken))
        .fixedSize()
    }
}

private struct PlanChecksRowHover: ViewModifier {
    let isOn: Bool

    func body(content: Content) -> some View {
        if isOn { content.pointerRowHover() } else { content }
    }
}

extension PlanChecksRowDTO {
    /// Sending to a guest who hasn't paid the last one: a check is a bill of its own, so they would have two to pay.
    var openCheckLine: String? {
        guard state == "sent" else { return nil }
        let first = PlanCardLines.firstName(name)
        let last = check?.text.map { Self.money(in: $0).check }.map { " for \($0)" } ?? ""
        return "\(first) hasn't paid the check\(last) yet. This one comes on top of it."
    }
}

private extension PlanChecksRowDTO {
    /// The server's line in the table's two columns: "$38.40 · tip $8.64" is a check and its tip, "Check sent · $52.00" a
    /// check (the state beside it says the rest). Any other words stay whole.
    static func money(in line: String) -> (check: String, tip: String?) {
        let parts = line.components(separatedBy: " · ")
        guard parts.count == 2 else { return (line, nil) }
        if parts[1].hasPrefix("tip ") { return (parts[0], String(parts[1].dropFirst(4))) }
        return parts[0] == "Check sent" ? (parts[1], nil) : (line, nil)
    }
}
