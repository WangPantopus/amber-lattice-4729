@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.mailbox.cards.sheet

import android.app.Activity
import android.view.ViewGroup
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.view.WindowCompat
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.ui.components.CutoutBand
import app.pantopus.android.ui.components.KeyboardResizeEffect
import app.pantopus.android.ui.screens.mailbox.cards.CardButton
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Spacing

/** The cards made on this phone, each with its link and the way to take it back: a page of its own. */
const val CARDS_MADE_SLUG = "made"

/**
 * A card's own page on the website (`/cards/<kind>`), shown inside the app. Every card but Christmas is written, sealed and
 * handed on by its link there, exactly as on pantopus.com, so a new occasion needs no new build. The app adds its own bar,
 * and hands the page what goes along from the sheet or a search ([CardPageScript]).
 */
@Composable
fun CardPageScreen(
    /** To the sheet, from a page that leads to all the cards. */
    onSheet: () -> Unit,
    onBack: () -> Unit,
    viewModel: CardPageViewModel = hiltViewModel(),
) {
    val context = LocalContext.current
    val title by viewModel.title.collectAsStateWithLifecycle()
    val page = viewModel.page.collectAsStateWithLifecycle().value
    DisposableEffect(context) {
        viewModel.show(context)
        onDispose { viewModel.hide(context) }
    }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia(), viewModel::chosen)
    LaunchedEffect(page, context) {
        page?.asks?.collect { ask ->
            when (ask) {
                PageAsk.Picture -> picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
                is PageAsk.Leave -> if (viewModel.isSheet(ask.to)) onSheet() else CardPageOut.open(context, ask.to)
            }
        }
    }
    val back = { if (page?.back() != true) onBack() }
    BackHandler(onBack = back)
    DarkBars()
    KeyboardResizeEffect()
    // The bar at the foot of the phone has its room below this screen already: the keyboard stands on it.
    val overKeyboard = Modifier.consumeWindowInsets(WindowInsets.navigationBars).imePadding()
    Column(modifier = Modifier.fillMaxSize().background(PantopusColors.tableNight).then(overKeyboard).testTag("cardPage")) {
        PageHeader(title, back)
        Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            if (page == null) Waiting() else key(page) { PageBody(page) { viewModel.again(context) } }
        }
    }
}

@Composable
private fun PageBody(
    page: CardPage,
    onAgain: () -> Unit,
) {
    val phase by page.phase.collectAsStateWithLifecycle()
    if (phase == PagePhase.Failed) {
        Trouble(onAgain)
        return
    }
    AndroidView(
        // It may still hang in the screen it stood on before.
        factory = { page.view.also { (it.parent as? ViewGroup)?.removeView(it) } },
        modifier = Modifier.fillMaxSize().testTag("cardPage.web"),
    )
    if (phase == PagePhase.Loading) Waiting()
}

@Composable
private fun Waiting() = CircularProgressIndicator(color = PantopusColors.tableCream)

@Composable
private fun PageHeader(
    title: String,
    onBack: () -> Unit,
) {
    Row(
        modifier = Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(start = Spacing.s1, end = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        IconButton(onClick = onBack, modifier = Modifier.testTag("cardPageBack")) {
            PantopusIconImage(icon = PantopusIcon.ChevronLeft, contentDescription = "Back", size = 24.dp, tint = PantopusColors.tableCream)
        }
        Text(
            title,
            fontSize = 18.sp,
            lineHeight = 24.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.tableCream,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f).semantics { heading() },
        )
    }
}

@Composable
private fun Trouble(onAgain: () -> Unit) {
    Column(
        modifier = Modifier.padding(Spacing.s6),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Text(
            "Couldn’t open this card. Check your connection and try again.",
            fontSize = 15.sp,
            lineHeight = 21.sp,
            textAlign = TextAlign.Center,
            color = PantopusColors.tableCream,
        )
        CardButton("Try again", onClick = onAgain, fill = false)
    }
}

/** Light icons over the page's dark while it shows; the app's light bars come back after. */
@Composable
private fun DarkBars() {
    val view = LocalView.current
    DisposableEffect(view) {
        val controller = (view.context as? Activity)?.window?.let { WindowCompat.getInsetsController(it, view) }
        controller?.isAppearanceLightStatusBars = false
        controller?.isAppearanceLightNavigationBars = false
        CutoutBand.color = PantopusColors.tableNight
        onDispose {
            controller?.isAppearanceLightStatusBars = true
            controller?.isAppearanceLightNavigationBars = true
            if (CutoutBand.color == PantopusColors.tableNight) CutoutBand.color = null
        }
    }
}
