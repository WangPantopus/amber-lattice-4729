package app.pantopus.android.ui.screens.root

import android.net.Uri
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.NavType
import androidx.navigation.compose.composable
import androidx.navigation.navArgument
import app.pantopus.android.core.LaunchFeatures
import app.pantopus.android.ui.screens.gigs.GigsCategory
import app.pantopus.android.ui.screens.gigs.again.BookAgainScreen
import app.pantopus.android.ui.screens.gigs.again.BookAgainViewModel
import app.pantopus.android.ui.screens.gigs.again.PublicTaskStart
import app.pantopus.android.ui.screens.gigs.again.VisitPage
import app.pantopus.android.ui.screens.gigs.again.VisitRequestScreen
import app.pantopus.android.ui.screens.gigs.again.VisitRequestViewModel
import app.pantopus.android.ui.screens.gigs.again.VisitWays

/** Asking a helper a person already had for one more visit, in private: the form, and the request it became. */
internal object VisitPages {
    const val ASK = "gigs/{${BookAgainViewModel.GIG_KEY}}/book-again"
    const val REQUEST = "gigs/requests/{${VisitRequestViewModel.REQUEST_KEY}}"

    fun of(page: VisitPage): String =
        when (page) {
            is VisitPage.Ask -> "gigs/${Uri.encode(page.gigId)}/book-again"
            is VisitPage.Request -> "gigs/requests/${Uri.encode(page.id)}"
        }
}

internal fun NavHostController.openVisit(page: VisitPage) = openOnce(VisitPages.of(page))

private fun NavHostController.postPublicly(start: PublicTaskStart) {
    PublicTaskStart.give(start)
    openOnce(newTaskRoute(GigsCategory.fromBackendKey(start.category).key))
}

internal fun NavGraphBuilder.visitPages(nav: NavHostController) {
    composable(
        VisitPages.ASK,
        arguments = listOf(navArgument(BookAgainViewModel.GIG_KEY) { type = NavType.StringType }),
    ) {
        if (!LaunchFeatures.openGigs) return@composable LaunchCutPlaceholder("Booking again", nav)
        BookAgainScreen(
            hiltViewModel<BookAgainViewModel>(),
            onBack = { nav.popBackStack() },
            // The request takes the form's place: Back from it doesn't lead to a form that was sent.
            onSent = { id ->
                nav.navigate(VisitPages.of(VisitPage.Request(id))) { popUpTo(VisitPages.ASK) { inclusive = true } }
            },
            onPost = nav::postPublicly,
        )
    }
    composable(
        VisitPages.REQUEST,
        arguments = listOf(navArgument(VisitRequestViewModel.REQUEST_KEY) { type = NavType.StringType }),
    ) {
        if (!LaunchFeatures.openGigs) return@composable LaunchCutPlaceholder("Requests", nav)
        VisitRequestScreen(
            hiltViewModel<VisitRequestViewModel>(),
            VisitWays(
                onBack = { nav.popBackStack() },
                onTask = { nav.openOnce(gigDetailRoute(it)) },
                onAskAgain = { nav.openVisit(VisitPage.Ask(it)) },
                onPost = nav::postPublicly,
            ),
        )
    }
}
