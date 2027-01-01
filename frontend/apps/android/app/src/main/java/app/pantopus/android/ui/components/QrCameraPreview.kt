package app.pantopus.android.ui.components

import androidx.annotation.OptIn
import androidx.camera.core.CameraSelector
import androidx.camera.core.ExperimentalGetImage
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import com.google.mlkit.vision.barcode.BarcodeScannerOptions
import com.google.mlkit.vision.barcode.BarcodeScanning
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.common.InputImage
import java.util.concurrent.Executors

/**
 * CameraX preview + `ImageAnalysis` pipeline that hands frames to ML
 * Kit's QR-only barcode scanner, on the back camera. Decoding runs fully on-device. Shared by the Add-Home
 * Wi-Fi scanner and the profile's handshake ("Scan their code"). The caller owns the camera permission.
 */
@OptIn(ExperimentalGetImage::class)
@Composable
fun QrCameraPreview(
    isPaused: Boolean,
    modifier: Modifier = Modifier,
    onPayload: (String) -> Unit,
) {
    val lifecycleOwner = LocalLifecycleOwner.current
    val analysisExecutor = remember { Executors.newSingleThreadExecutor() }
    val scanner =
        remember {
            BarcodeScanning.getClient(
                BarcodeScannerOptions
                    .Builder()
                    .setBarcodeFormats(Barcode.FORMAT_QR_CODE)
                    .build(),
            )
        }

    // The camera is bound to the screen, which outlives this preview: closing the scanner lets it go. A camera that
    // only becomes ready after that is never bound.
    val provider = remember { arrayOfNulls<ProcessCameraProvider>(1) }
    val gone = remember { booleanArrayOf(false) }
    DisposableEffect(Unit) {
        onDispose {
            gone[0] = true
            provider[0]?.unbindAll()
            analysisExecutor.shutdown()
            scanner.close()
        }
    }

    // The newest callback, read by the analyzer the factory set up once.
    val currentOnPayload by rememberUpdatedState(onPayload)

    AndroidView(
        modifier = modifier.fillMaxSize(),
        factory = { viewContext ->
            val previewView = PreviewView(viewContext)
            val providerFuture = ProcessCameraProvider.getInstance(viewContext)
            providerFuture.addListener({
                if (gone[0]) return@addListener
                val ready = providerFuture.get()
                provider[0] = ready
                val preview =
                    Preview.Builder().build().also {
                        it.setSurfaceProvider(previewView.surfaceProvider)
                    }
                val analysis =
                    ImageAnalysis
                        .Builder()
                        .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                        .build()
                analysis.setAnalyzer(analysisExecutor) { proxy ->
                    val mediaImage = proxy.image
                    if (mediaImage == null) {
                        proxy.close()
                        return@setAnalyzer
                    }
                    val input =
                        InputImage.fromMediaImage(mediaImage, proxy.imageInfo.rotationDegrees)
                    scanner
                        .process(input)
                        .addOnSuccessListener { barcodes ->
                            barcodes.firstNotNullOfOrNull { it.rawValue }?.let { currentOnPayload(it) }
                        }.addOnCompleteListener { proxy.close() }
                }
                runCatching {
                    ready.unbindAll()
                    ready.bindToLifecycle(
                        lifecycleOwner,
                        CameraSelector.DEFAULT_BACK_CAMERA,
                        preview,
                        analysis,
                    )
                }
            }, ContextCompat.getMainExecutor(viewContext))
            previewView
        },
        update = {
            // `isPaused` is read so recomposition after a lock still
            // re-runs this block; the lock itself is enforced by the
            // caller before it consumes a payload.
            it.tag = isPaused
        },
    )
}
