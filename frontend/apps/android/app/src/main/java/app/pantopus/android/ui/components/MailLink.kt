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

/** The words in a server's sentence that open support's mail, where it gives a link for them. */
private const val SUPPORT_WORDS = "Contact Pantopus support"

/**
 * [text] as the server wrote it. Where it says "Contact Pantopus support" and [supportUrl] (a `mailto:` link) is given,
 * those words open it in a mail app, or show the address to copy when there is none.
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
    val at = if (supportUrl.isNullOrBlank()) -1 else text.indexOf(SUPPORT_WORDS)
    if (supportUrl.isNullOrBlank() || at < 0) {
        Text(text = text, style = style, color = color, textAlign = textAlign, modifier = modifier)
        return
    }
    val context = LocalContext.current
    var noMailApp by remember { mutableStateOf<String?>(null) }
    val linked =
        buildAnnotatedString {
            append(text.substring(0, at))
            val link =
                LinkAnnotation.Clickable(
                    tag = "support",
                    styles = TextLinkStyles(SpanStyle(fontWeight = FontWeight.SemiBold, textDecoration = TextDecoration.Underline)),
                ) {
                    if (!context.openMailto(supportUrl)) noMailApp = supportUrl.substringAfter("mailto:").substringBefore("?")
                }
            withLink(link) { append(SUPPORT_WORDS) }
            append(text.substring(at + SUPPORT_WORDS.length))
        }
    Text(text = linked, style = style, color = color, textAlign = textAlign, modifier = modifier)
    noMailApp?.let { address -> EmailFallbackDialog(address) { noMailApp = null } }
}
