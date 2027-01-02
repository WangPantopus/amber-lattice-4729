//
//  AIUrgentWords.swift
//  Pantopus
//
//  Somebody in danger reads whom to call at once: before the notice about Pantopus AI, without a connection, and nothing
//  is sent or kept. The same words and answers as the server's (`backend/utils/clinicalDirectory.js`), the web's
//  (`lib/clinicalDirectory.ts`) and Android's (`data/ai/AIUrgentWords.kt`): change all four together.
//

import Foundation

enum AIUrgentWords {
    /// What to answer on the phone itself; nil when the question may go to Pantopus AI.
    static func answer(to text: String) -> String? {
        let words = text.decomposedStringWithCompatibilityMapping.lowercased()
            .replacingOccurrences(of: "[\\p{M}\\p{Cf}]", with: "", options: .regularExpression)
            .replacingOccurrences(of: "[^\\p{L}\\p{N}]+", with: " ", options: .regularExpression)
        func says(_ pattern: String) -> Bool {
            words.range(of: "\\b(?:\(pattern))\\b", options: .regularExpression) != nil
        }
        if says("suicidal|kill myself|hurt myself|end my life") {
            return "If you\u{2019}re in immediate danger, call 911. For crisis support in the US, call or text 988."
        }
        if says("medical emergency|emergency medical|need an ambulance|in immediate danger") {
            return "If this is an emergency, call 911 now."
        }
        return nil
    }
}
