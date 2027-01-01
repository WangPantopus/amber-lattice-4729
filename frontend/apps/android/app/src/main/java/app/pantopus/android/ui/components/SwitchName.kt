@file:Suppress("PackageNaming")

package app.pantopus.android.ui.components

import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics

/** What a switch switches, for TalkBack: the words that stand beside it. Without them it only says "on" or "off". */
fun Modifier.switchName(words: String): Modifier = semantics { contentDescription = words }
