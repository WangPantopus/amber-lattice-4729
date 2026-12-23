@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.mailbox.cards.sheet

import android.annotation.SuppressLint
import android.content.Context
import android.content.MutableContextWrapper
import android.graphics.Bitmap
import android.net.Uri
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.ui.graphics.toArgb
import app.pantopus.android.ui.theme.PantopusColors
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.receiveAsFlow

internal enum class PagePhase { Loading, Shown, Failed }

/** What a page asks of the screen around it. */
internal sealed interface PageAsk {
    /** One of the phone's pictures: [CardPage.chosen] answers. */
    data object Picture : PageAsk

    /** A link that leaves the cards. */
    data class Leave(val to: Uri) : PageAsk
}

/**
 * A card's page in its web view: one page of the website, kept to the cards ([isCard]); anything else opens outside it. It
 * outlives its screen being rebuilt around it (the phone turned or folded, dark mode coming on), so a card half made stays as
 * it is: its photo, its signature, the link just sealed.
 */
internal class CardPage(
    screen: Context,
    private val isCard: (Uri) -> Boolean,
    onMade: (Int) -> Unit,
) {
    /** The screen it stands on now, for what opens over it: the share sheet, a day's calendar, the printer. */
    private val around = MutableContextWrapper(screen)
    private val _phase = MutableStateFlow(PagePhase.Loading)
    val phase: StateFlow<PagePhase> = _phase.asStateFlow()
    private val _asks = Channel<PageAsk>(Channel.BUFFERED)
    val asks: Flow<PageAsk> = _asks.receiveAsFlow()
    private var waiting: ValueCallback<Array<Uri>>? = null

    @SuppressLint("SetJavaScriptEnabled") // Pantopus's own pages, and nothing else is ever loaded here.
    val view: WebView =
        WebView(around).apply {
            // Without a size of its own the page thinks its window has no height, and a card drawn to fit the window has none.
            layoutParams = ViewGroup.LayoutParams(MATCH_PARENT, MATCH_PARENT)
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.userAgentString = settings.userAgentString + " PantopusApp"
            setBackgroundColor(PantopusColors.tableNight.toArgb())
            addJavascriptInterface(CardPageBridge(this, onMade, ::leave), CardPageScript.BRIDGE)
            webChromeClient = Chooser()
            webViewClient = Pages()
        }

    fun standOn(screen: Context) {
        around.baseContext = screen
    }

    /** That screen goes, and the page may outlive it. */
    fun standOff(screen: Context) {
        if (around.baseContext === screen) around.baseContext = screen.applicationContext
    }

    /** A page back, or false when there is none to go back to. */
    fun back(): Boolean {
        val can = phase.value != PagePhase.Failed && view.canGoBack()
        if (can) view.goBack()
        return can
    }

    /** The picture they chose, or none. A page that never hears back can't ask again. */
    fun chosen(picture: Uri?) {
        waiting?.onReceiveValue(picture?.let { arrayOf(it) } ?: emptyArray())
        waiting = null
    }

    fun end() {
        chosen(null)
        (view.parent as? ViewGroup)?.removeView(view)
        view.destroy()
    }

    private fun leave(to: Uri) {
        _asks.trySend(PageAsk.Leave(to))
    }

    private inner class Chooser : WebChromeClient() {
        override fun onShowFileChooser(
            webView: WebView,
            answer: ValueCallback<Array<Uri>>,
            asked: FileChooserParams,
        ): Boolean {
            chosen(null)
            waiting = answer
            _asks.trySend(PageAsk.Picture)
            return true
        }
    }

    private inner class Pages : WebViewClient() {
        override fun shouldOverrideUrlLoading(
            view: WebView,
            request: WebResourceRequest,
        ): Boolean {
            if (!request.isForMainFrame || isCard(request.url)) return false
            leave(request.url)
            return true
        }

        override fun onPageStarted(
            view: WebView,
            url: String,
            favicon: Bitmap?,
        ) {
            if (isCard(Uri.parse(url))) view.evaluateJavascript(CardPageScript.PAGE, null)
        }

        override fun onPageCommitVisible(
            view: WebView,
            url: String,
        ) {
            if (!isCard(Uri.parse(url))) return
            view.evaluateJavascript(CardPageScript.PAGE, null)
            _phase.value = PagePhase.Shown
        }

        override fun onReceivedError(
            view: WebView,
            request: WebResourceRequest,
            error: WebResourceError,
        ) {
            if (request.isForMainFrame) _phase.value = PagePhase.Failed
        }

        override fun onReceivedHttpError(
            view: WebView,
            request: WebResourceRequest,
            answer: WebResourceResponse,
        ) {
            if (request.isForMainFrame) _phase.value = PagePhase.Failed
        }

        // The system took the page's memory back: said as trouble, with "Try again", instead of closing the app.
        override fun onRenderProcessGone(
            view: WebView,
            detail: RenderProcessGoneDetail,
        ): Boolean {
            _phase.value = PagePhase.Failed
            return true
        }
    }
}
