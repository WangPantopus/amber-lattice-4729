//
//  ArrowOutOfField.swift
//  Pantopus
//
//  When ↓ on an iPad's keyboard may leave a search field for its results.
//

import UIKit

extension TextEditingState {
    /// Not under the lock or a Face ID cover (`keysRest`), nor while a word is being put together (Chinese, Japanese), when
    /// the arrows go through what the keyboard offers for it.
    static func arrowMayLeaveField(keysRest: Bool) -> Bool {
        !keysRest && !AppLockManager.shared.isLocked && !isComposing
    }

    /// The cursor stands past the start of the marked text. A grey guess at the rest of a word may be marked text too, but
    /// it starts at the cursor.
    private static var isComposing: Bool {
        guard let field = FirstResponder.current as? UITextInput, let marked = field.markedTextRange else { return false }
        guard let cursor = field.selectedTextRange?.end else { return true }
        return field.compare(cursor, to: marked.start) == .orderedDescending
    }
}
