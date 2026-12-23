@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.mailbox.cards.sheet

import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.print.PrintAttributes
import android.print.PrintManager
import android.provider.MediaStore
import android.util.Base64
import android.webkit.JavascriptInterface
import android.webkit.WebView
import android.widget.Toast
import androidx.browser.customtabs.CustomTabsIntent
import androidx.core.content.FileProvider
import app.pantopus.android.ui.screens.mailbox.cards.table.LinkPicked
import java.io.File

/**
 * What a card's page asks of the app ([CardPageScript.PAGE]), where this phone's web view can't: share a link, print, keep
 * a file. Only Pantopus's own card pages are ever loaded beside it. Its calls come on the web view's own thread.
 */
internal class CardPageBridge(
    private val page: WebView,
    private val onMade: (Int) -> Unit,
    private val onLeave: (Uri) -> Unit,
) {
    private val main = Handler(Looper.getMainLooper())
    private val context: Context get() = page.context

    /** How many cards this phone keeps for the account. */
    @JavascriptInterface
    fun made(count: Int) {
        main.post { onMade(count) }
    }

    /** A link that leaves the cards. */
    @JavascriptInterface
    fun leave(link: String) {
        main.post { onLeave(Uri.parse(link)) }
    }

    /** The phone's own share sheet. The page hears it once an app was picked for the link, never when they back out of it. */
    @JavascriptInterface
    fun share(text: String) {
        main.post {
            val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text)
            val picked = LinkPicked.sender(context.applicationContext) { page.evaluateJavascript(CardPageScript.HANDED_ON, null) }
            runCatching { context.startActivity(Intent.createChooser(send, null, picked)) }
        }
    }

    /** The card laid out for paper: the page prints that sheet alone. */
    @JavascriptInterface
    fun print() {
        main.post {
            val printer = context.getSystemService(PrintManager::class.java) ?: return@post
            val paper = PrintAttributes.Builder().build()
            runCatching { printer.print("Pantopus card", page.createPrintDocumentAdapter("Pantopus card"), paper) }
        }
    }

    /** A picture goes to the phone's pictures; a day for the calendar opens there. */
    @JavascriptInterface
    fun save(
        name: String,
        type: String,
        data: String,
    ) {
        val bytes = runCatching { Base64.decode(data, Base64.DEFAULT) }.getOrNull() ?: return
        val file = File(name).name
        val said =
            when {
                type.startsWith("image/") && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q ->
                    if (keepPicture(file, type, bytes)) "Saved to your photos." else "Couldn’t save it."
                openFile(file, type.substringBefore(';'), bytes) -> null
                else -> "Couldn’t open it."
            }
        if (said != null) main.post { Toast.makeText(context, said, Toast.LENGTH_SHORT).show() }
    }

    private fun keepPicture(
        name: String,
        type: String,
        bytes: ByteArray,
    ): Boolean =
        runCatching {
            val about =
                ContentValues().apply {
                    put(MediaStore.Images.Media.DISPLAY_NAME, name)
                    put(MediaStore.Images.Media.MIME_TYPE, type)
                }
            val place = checkNotNull(context.contentResolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, about))
            checkNotNull(context.contentResolver.openOutputStream(place)).use { it.write(bytes) }
        }.isSuccess

    private fun openFile(
        name: String,
        type: String,
        bytes: ByteArray,
    ): Boolean =
        runCatching {
            val file = File(File(context.cacheDir, "share").apply { mkdirs() }, name).apply { writeBytes(bytes) }
            val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
            val open = Intent(Intent.ACTION_VIEW).setDataAndType(uri, type).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            context.startActivity(Intent.createChooser(open, null))
        }.isSuccess
}

/** Where a link that isn't a card's opens: the phone's own browser over the app, or the app it is for. */
internal object CardPageOut {
    fun open(
        context: Context,
        uri: Uri,
    ) {
        runCatching {
            if (uri.scheme == "https" || uri.scheme == "http") {
                CustomTabsIntent.Builder().setShowTitle(true).build().launchUrl(context, uri)
            } else if (uri.scheme == "mailto" || uri.scheme == "tel" || uri.scheme == "sms") {
                context.startActivity(Intent(Intent.ACTION_VIEW, uri))
            }
        }
    }
}
