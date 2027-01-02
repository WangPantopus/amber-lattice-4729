@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.gigs.inquiry

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.ui.screens.contentdetail.ContentDetailUiState

private const val NOBODY_YET = "Open · No "

/** A business has quoted on the task: then it is the helpers who haven't offered, not nobody. */
@Composable
internal fun businessHasQuoted(quotesModel: TaskQuotesViewModel = hiltViewModel()): Boolean {
    val ui by quotesModel.ui.collectAsStateWithLifecycle()
    return !ui.quotes.isNullOrEmpty()
}

/**
 * The status on top of one's own open task without an offer: "Open · No offers yet", or "Open · No helper offers yet"
 * beside a business's quote. Until the quotes are known it is only "Open", so it never goes from one to the other.
 */
@Composable
internal fun ContentDetailUiState.withBusinessQuotes(
    source: TaskInquirySource?,
    askModel: TaskInquiryViewModel = hiltViewModel(),
    quotesModel: TaskQuotesViewModel = hiltViewModel(),
): ContentDetailUiState {
    val asked by askModel.ui.collectAsStateWithLifecycle()
    val quotes by quotesModel.ui.collectAsStateWithLifecycle()
    val content = (this as? ContentDetailUiState.Loaded)?.content
    val pill = content?.statusPill?.takeIf { it.label.startsWith(NOBODY_YET) }
    if (source == null || pill == null) return this
    val label =
        when (hasQuotes(asked, quotes)) {
            true -> pill.label.replaceFirst(NOBODY_YET, "${NOBODY_YET}helper ")
            false -> pill.label
            null -> "Open"
        }
    return ContentDetailUiState.Loaded(content.copy(statusPill = pill.copy(label = label)))
}

/** Null until it is known. */
private fun hasQuotes(
    asked: TaskInquiryUi,
    quotes: TaskQuotesUi,
): Boolean? =
    when {
        quotes.quotes != null -> quotes.quotes.isNotEmpty()
        asked.isNobody || asked.choices?.businesses?.all { it.sentAt == null } == true -> false
        else -> null
    }
