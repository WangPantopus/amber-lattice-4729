//
//  ItemGoalSheets.swift
//  Pantopus
//
//  What an item's search opens over its page: changing it, and the review of an offer at the seller's own price.
//

import SwiftUI

struct ItemGoalSheets: ViewModifier {
    @Binding var finding: FindItemModel?
    @Binding var selling: SellModel?
    @Binding var offering: ItemOfferModel?
    let onDone: () -> Void
    let onSaid: (String, ToastKind) -> Void
    @Environment(RootTabModel.self) private var rootTabs: RootTabModel?

    func body(content: Content) -> some View {
        content
            .sheet(item: $finding) { model in
                FindItemView(model: model, isSheet: true, onBack: { finding = nil }, onFound: { _ in
                    finding = nil
                    onDone()
                })
                .keepsTypedWords(model.isTouched, isBusy: model.reader.isSaving)
                .presentationSizingPageOnIPad()
                .sheetLeavesScreenColumn()
            }
            .sheet(item: $selling) { model in
                SellSheet(
                    model: model,
                    onOn: { words in
                        selling = nil
                        onSaid(words, .success)
                        onDone()
                    },
                    onClose: { selling = nil }
                )
            }
            .sheet(item: $offering) { model in
                ItemOfferSheet(
                    model: model,
                    onSent: { words in ends(words, .success) },
                    onOver: { words in ends(words, .neutral) },
                    onAddHome: {
                        offering = nil
                        rootTabs?.openHomeToVerify()
                    },
                    onClose: { offering = nil }
                )
            }
    }

    private func ends(_ words: String, _ kind: ToastKind) {
        offering = nil
        onSaid(words, kind)
        onDone()
    }
}
