//
//  OrderTrackerView+Returns.swift
//  Pantopus
//
//  Returns on the buyer's order: "Was everything right?" with "Send something back" under it, the shop's rule, and "Your return".
//

import SwiftUI

extension OrderTrackerView {
    /// What was wrong, sending something back, and the shop's rule for it.
    @ViewBuilder
    func wrongOrBack(_ order: StorefrontOrderDTO) -> some View {
        if let help = order.help, help.isChoosing { OrderHelpSection(order: order, help: help, model: model.help) }
        if let returns = order.returns {
            // After a refund, the card has the button itself.
            if returns.isRuleOnly { OrderReturnStart(returns: returns, model: model.returns) }
            if returns.isRuleOnly, returns.rule != nil || returns.line != nil {
                ReturnRuleCard(rule: returns.rule, line: returns.line, identifier: "orderReturn.rule")
            }
        }
    }

    /// "Your return", once there is one.
    @ViewBuilder
    func returnCard(_ order: StorefrontOrderDTO) -> some View {
        if let returns = order.returns, !returns.isRuleOnly, returns.title != nil {
            OrderReturnCard(
                order: order,
                returns: returns,
                model: model.returns,
                onWrite: { model.help.write(about: order, subject: $0) },
                onCopied: model.addressCopied
            )
        }
    }
}
