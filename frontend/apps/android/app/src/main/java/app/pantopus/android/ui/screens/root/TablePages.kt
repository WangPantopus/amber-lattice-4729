package app.pantopus.android.ui.screens.root

import android.net.Uri
import androidx.compose.runtime.remember
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.NavType
import androidx.navigation.compose.composable
import androidx.navigation.navArgument
import app.pantopus.android.ui.screens.tables.CAFE_ID_KEY
import app.pantopus.android.ui.screens.tables.CAFE_REQUEST_KEY
import app.pantopus.android.ui.screens.tables.CafeTablesScreen
import app.pantopus.android.ui.screens.tables.TABLE_ID_KEY
import app.pantopus.android.ui.screens.tables.TableRoutes
import app.pantopus.android.ui.screens.tables.TableScreen

/** A table asked for at a café (`table_requests`), from both sides. A request that is open stays visible when the switch goes off. */
object TablePages {
    const val TABLE = "tables/{$TABLE_ID_KEY}"
    const val CAFE_LIST = "businesses/{$CAFE_ID_KEY}/tables"
    const val CAFE_ONE = "businesses/{$CAFE_ID_KEY}/tables/{$CAFE_REQUEST_KEY}"

    /** Order, book & shop: it is there for everybody, with a home here or not. */
    const val ELSEWHERE = "shop"

    fun table(id: String): String = "tables/${Uri.encode(id)}"

    fun cafe(
        businessId: String,
        requestId: String?,
    ): String = "businesses/${Uri.encode(businessId)}/tables" + requestId?.let { "/${Uri.encode(it)}" }.orEmpty()
}

fun NavGraphBuilder.tablePages(nav: NavHostController) {
    composable(
        route = TablePages.TABLE,
        arguments = listOf(navArgument(TABLE_ID_KEY) { type = NavType.StringType }),
    ) {
        val routes =
            remember(nav) { TableRoutes({ nav.popBackStack() }, nav::openLink, nav.planWays(), { nav.openOnce(TablePages.ELSEWHERE) }) }
        TableScreen(routes)
    }
    composable(
        route = TablePages.CAFE_LIST,
        arguments = listOf(navArgument(CAFE_ID_KEY) { type = NavType.StringType }),
    ) { entry ->
        val businessId = entry.arguments?.getString(CAFE_ID_KEY).orEmpty()
        CafeTablesScreen(onBack = { nav.popBackStack() }, onOpen = { nav.openOnce(TablePages.cafe(businessId, it)) })
    }
    composable(
        route = TablePages.CAFE_ONE,
        arguments =
            listOf(
                navArgument(CAFE_ID_KEY) { type = NavType.StringType },
                navArgument(CAFE_REQUEST_KEY) { type = NavType.StringType },
            ),
    ) {
        CafeTablesScreen(onBack = { nav.popBackStack() }, onOpen = {})
    }
}
