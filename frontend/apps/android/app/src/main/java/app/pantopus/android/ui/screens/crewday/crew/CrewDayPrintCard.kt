@file:Suppress("MagicNumber", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.crewday.crew

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import android.os.Bundle
import android.os.CancellationSignal
import android.os.ParcelFileDescriptor
import android.print.PageRange
import android.print.PrintAttributes
import android.print.PrintDocumentAdapter
import android.print.PrintDocumentInfo
import android.print.PrintManager
import android.print.pdf.PrintedPdfDocument
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.common.BitMatrix
import com.google.zxing.qrcode.QRCodeWriter
import com.google.zxing.qrcode.decoder.ErrorCorrectionLevel
import java.io.FileOutputStream

/** The words on the card to hand out: the invitation's, never a quote, a home or who has booked. */
internal data class CrewDayCardWords(
    val title: String,
    val above: List<String>,
    val below: List<String>,
)

private const val JOB = "Crew Day card"

/** Opens Android's print page with the card on one sheet. Drawn straight onto the page: sizes are in points. */
internal fun Context.printCrewDayCard(
    words: CrewDayCardWords,
    url: String,
) {
    val printer = getSystemService(PrintManager::class.java) ?: return
    runCatching { printer.print(JOB, CardAdapter(this, words, url), null) }
}

private class CardAdapter(
    private val context: Context,
    private val words: CrewDayCardWords,
    private val url: String,
) : PrintDocumentAdapter() {
    private var paper: PrintAttributes? = null

    override fun onLayout(
        old: PrintAttributes?,
        new: PrintAttributes,
        cancel: CancellationSignal?,
        callback: LayoutResultCallback,
        extras: Bundle?,
    ) {
        if (cancel?.isCanceled == true) return callback.onLayoutCancelled()
        paper = new
        val info =
            PrintDocumentInfo
                .Builder("$JOB.pdf")
                .setContentType(PrintDocumentInfo.CONTENT_TYPE_DOCUMENT)
                .setPageCount(1)
                .build()
        callback.onLayoutFinished(info, old != new)
    }

    override fun onWrite(
        pages: Array<out PageRange>?,
        destination: ParcelFileDescriptor,
        cancel: CancellationSignal?,
        callback: WriteResultCallback,
    ) {
        val sheet = paper ?: return callback.onWriteFailed(null)
        val document = PrintedPdfDocument(context, sheet)
        try {
            val page = document.startPage(0)
            drawCard(page.canvas, page.info.contentRect.width(), words, url)
            document.finishPage(page)
            FileOutputStream(destination.fileDescriptor).use(document::writeTo)
            callback.onWriteFinished(arrayOf(PageRange.ALL_PAGES))
        } catch (error: java.io.IOException) {
            callback.onWriteFailed(error.message)
        } finally {
            document.close()
        }
    }
}

private fun drawCard(
    canvas: Canvas,
    pageWidth: Int,
    words: CrewDayCardWords,
    url: String,
) {
    val width = minOf(pageWidth - 48, 460)
    val left = (pageWidth - width) / 2f
    var top = 48f

    fun line(
        text: String,
        size: Float,
        bold: Boolean = false,
    ) {
        val paint =
            TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
                color = Color.BLACK
                textSize = size
                typeface = if (bold) Typeface.DEFAULT_BOLD else Typeface.DEFAULT
            }
        val laid =
            StaticLayout.Builder
                .obtain(text, 0, text.length, paint, width)
                .setAlignment(Layout.Alignment.ALIGN_CENTER)
                .setLineSpacing(3f, 1f)
                .build()
        canvas.save()
        canvas.translate(left, top)
        laid.draw(canvas)
        canvas.restore()
        top += laid.height + 6f
    }

    line(words.title, 28f, bold = true)
    words.above.forEach { line(it, 16f) }
    top += 18f
    val code = qrCode(url)
    val cell = 220f / code.width
    val codeLeft = (pageWidth - 220f) / 2f
    // One path for the whole code, so its squares meet without hairlines.
    val squares = android.graphics.Path()
    for (y in 0 until code.height) {
        for (x in 0 until code.width) {
            if (code[x, y]) {
                squares.addRect(
                    codeLeft + x * cell,
                    top + y * cell,
                    codeLeft + (x + 1) * cell,
                    top + (y + 1) * cell,
                    android.graphics.Path.Direction.CW,
                )
            }
        }
    }
    canvas.drawPath(squares, Paint().apply { color = Color.BLACK })
    top += 220f + 18f
    words.below.forEach { line(it, 16f) }
}

private fun qrCode(url: String): BitMatrix =
    QRCodeWriter().encode(
        url,
        BarcodeFormat.QR_CODE,
        1,
        1,
        mapOf(EncodeHintType.ERROR_CORRECTION to ErrorCorrectionLevel.M, EncodeHintType.MARGIN to 2),
    )
