package app.pantopus.android.ui.components

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import timber.log.Timber

/**
 * Fire a `mailto:` intent. Returns `false` instead of crashing when the device
 * has no mail client ([ActivityNotFoundException]); callers then show
 * [EmailFallbackDialog] with the address, as iOS does.
 */
internal fun Context.openMailto(uri: String): Boolean {
    val intent = Intent(Intent.ACTION_SENDTO, Uri.parse(uri))
    return try {
        startActivity(intent)
        true
    } catch (_: ActivityNotFoundException) {
        Timber.i("mailto: no mail client installed")
        false
    }
}

/**
 * Shown when a `mailto:` link can't open because no mail app is installed:
 * the address with a Copy action, so "Email us" never ends in silence.
 */
@Composable
internal fun EmailFallbackDialog(
    address: String,
    onDismiss: () -> Unit,
) {
    val clipboard = LocalClipboardManager.current
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("No email app found") },
        text = { Text("Write to us at $address.") },
        confirmButton = {
            TextButton(onClick = {
                clipboard.setText(AnnotatedString(address))
                onDismiss()
            }) { Text("Copy address") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("OK") } },
    )
}

/** What the link reads when the server's sentence doesn't name support itself. */
private const val SUPPORT_WORDS = "Contact Pantopus support"
private const val SUPPORT_NAME = "Pantopus support"
private const val CONTACT = "contact "

/** Where [text] names support ("contact Pantopus support", or just "Pantopus support", in any case); null when it doesn't. */
private fun supportSpan(text: String): IntRange? {
    val at = text.indexOf(SUPPORT_NAME, ignoreCase = true)
    if (at < 0) return null
    val withContact = at >= CONTACT.length && text.regionMatches(at - CONTACT.length, CONTACT, 0, CONTACT.length, ignoreCase = true)
    return (if (withContact) at - CONTACT.length else at) until at + SUPPORT_NAME.length
}

/**
 * [text] as the server wrote it, with [supportUrl] (a `mailto:` link) when it gives one: where the sentence names Pantopus
 * support, those words open it; where it doesn't, "Contact Pantopus support" follows it as the link. A mail app opens it, or
 * the address is shown to copy when there is none.
 */
@Composable
internal fun SupportLinkedText(
    text: String,
    supportUrl: String?,
    style: TextStyle,
    color: Color,
    modifier: Modifier = Modifier,
    textAlign: TextAlign? = null,
) {
    if (supportUrl.isNullOrBlank()) {
        Text(text = text, style = style, color = color, textAlign = textAlign, modifier = modifier)
        return
    }
    val context = LocalContext.current
    var noMailApp by remember { mutableStateOf<String?>(null) }
    val span = supportSpan(text)
    val linked =
        buildAnnotatedString {
            val link =
                LinkAnnotation.Clickable(
                    tag = "support",
                    styles = TextLinkStyles(SpanStyle(fontWeight = FontWeight.SemiBold, textDecoration = TextDecoration.Underline)),
                ) {
                    if (!context.openMailto(supportUrl)) noMailApp = supportUrl.substringAfter("mailto:").substringBefore("?")
                }
            if (span != null) {
                append(text.substring(0, span.first))
                withLink(link) { append(text.substring(span.first, span.last + 1)) }
                append(text.substring(span.last + 1))
            } else {
                append(text.trimEnd())
                append(" ")
                withLink(link) { append(SUPPORT_WORDS) }
            }
        }
    Text(text = linked, style = style, color = color, textAlign = textAlign, modifier = modifier)
    noMailApp?.let { address -> EmailFallbackDialog(address) { noMailApp = null } }
}
