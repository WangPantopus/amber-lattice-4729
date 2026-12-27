package app.pantopus.android.ui.screens.root

import android.net.Uri
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.NavType
import androidx.navigation.compose.composable
import androidx.navigation.navArgument
import app.pantopus.android.data.api.models.deals.AgainRepeatDto
import app.pantopus.android.data.api.models.deals.DealFields
import app.pantopus.android.data.deals.DealSwitches
import app.pantopus.android.ui.screens.deals.learning.LearningGateViewModel
import app.pantopus.android.ui.screens.deals.learning.LearningRoutes
import app.pantopus.android.ui.screens.deals.learning.LearningScreen
import app.pantopus.android.ui.screens.deals.learning.LocalPreferenceLink
import app.pantopus.android.ui.screens.deals.learning.PlanWeekendScreen
import app.pantopus.android.ui.screens.deals.learning.PreferenceScreen
import app.pantopus.android.ui.screens.deals.learning.PreferenceViewModel
import app.pantopus.android.ui.screens.deals.learning.RepeatFormRoutes
import app.pantopus.android.ui.screens.deals.learning.RepeatHandOver
import app.pantopus.android.ui.screens.deals.learning.RepeatRole
import app.pantopus.android.ui.screens.deals.learning.RepeatTasksScreen
import app.pantopus.android.ui.screens.deals.learning.RepeatTasksViewModel
import app.pantopus.android.ui.screens.deals.learning.RepeatingScreen
import app.pantopus.android.ui.screens.deals.learning.learningIsOn
import app.pantopus.android.ui.screens.settings.memory.MemorySettingsViewModel

/** What Pantopus may learn from, and one remembered preference (docs/product/deal-agent/10-learning-contract.md, section 11). */
object LearningPages {
    private const val MEMORY = PreferenceViewModel.MEMORY_KEY

    const val LEARNING = "settings/memory/learning"
    const val PREFERENCE = "settings/memory/preference/{$MEMORY}"

    fun preference(memoryId: String) = "settings/memory/preference/${Uri.encode(memoryId)}"

    private const val DEAL = RepeatTasksViewModel.DEAL_KEY

    /** "Repeat for new tasks", or one that repeats already. */
    const val REPEAT_TASKS = "deals/repeat-tasks?$DEAL={$DEAL}"

    /** "Plan my weekend", or a plan that is changed. */
    const val PLAN_WEEKEND = "deals/plan-weekend?$DEAL={$DEAL}"

    fun repeatTasks(dealId: String? = null) = "deals/repeat-tasks" + dealId?.let { "?$DEAL=${Uri.encode(it)}" }.orEmpty()

    fun planWeekend(dealId: String? = null) = "deals/plan-weekend" + dealId?.let { "?$DEAL=${Uri.encode(it)}" }.orEmpty()
}

/** One of these pages stands only while `deal_learning` is on: off, it is read once more and then left for [onOff]. */
@Composable
internal fun WhileLearning(
    onOff: () -> Unit,
    gate: LearningGateViewModel = hiltViewModel(),
    content: @Composable () -> Unit,
) {
    val on by gate.on.collectAsStateWithLifecycle()
    var asked by remember { mutableStateOf(false) }
    LaunchedEffect(on) {
        if (on) {
            asked = true
        } else if (asked || !gate.checkAgain()) {
            onOff()
        }
    }
    if (on) content()
}

fun NavGraphBuilder.learningPages(nav: NavHostController) {
    composable(LearningPages.LEARNING) {
        WhileLearning(onOff = { nav.popBackStack(LearningPages.LEARNING, inclusive = true) }) {
            LearningScreen(remember(nav) { nav.learningRoutes() })
        }
    }
    composable(
        LearningPages.PREFERENCE,
        arguments = listOf(navArgument(PreferenceViewModel.MEMORY_KEY) { type = NavType.StringType }),
    ) {
        WhileLearning(onOff = { nav.popBackStack(LearningPages.PREFERENCE, inclusive = true) }) {
            PreferenceScreen(remember(nav) { nav.learningRoutes() })
        }
    }
}

/** The forms of a poster's tasks that repeat (70C, 70D) and of a weekend (74A): both are about work. */
fun NavGraphBuilder.repeatForms(nav: NavHostController) {
    val dealArgument =
        listOf(
            navArgument(RepeatTasksViewModel.DEAL_KEY) {
                type = NavType.StringType
                nullable = true
                defaultValue = null
            },
        )
    val form: (String, @Composable (RepeatFormRoutes) -> Unit) -> Unit = { address, page ->
        composable(address, arguments = dealArgument) {
            val off: () -> Unit = { nav.popBackStack(address, inclusive = true) }
            val routes =
                remember(nav) {
                    RepeatFormRoutes(
                        onBack = { nav.popBackStack() },
                        onDeal = { dealId ->
                            nav.popBackStack(address, inclusive = true)
                            nav.showDeal(dealId)
                        },
                        onPreference = { nav.openOnce(LearningPages.preference(it)) },
                        onAddHome = { nav.openOnce(addHomeRoute()) },
                    )
                }
            WhileDealing(DealSwitches.Need.Deals, onOff = off) { WhileLearning(onOff = off) { page(routes) } }
        }
    }
    form(LearningPages.REPEAT_TASKS) { RepeatTasksScreen(it) }
    form(LearningPages.PLAN_WEEKEND) { PlanWeekendScreen(it) }
}

/** The page of something that repeats, at the address every goal has. */
@Composable
internal fun RepeatingPage(nav: NavHostController) =
    RepeatingScreen(
        onBack = { nav.popBackStack() },
        onOpenLink = nav::openLink,
        onEdit = { role, dealId ->
            nav.openOnce(
                when (role) {
                    RepeatRole.Buyer -> ItemPages.findItem(dealId)
                    RepeatRole.Helper -> DealPages.findWork(dealId)
                    RepeatRole.Poster -> LearningPages.repeatTasks(dealId)
                },
            )
        },
    )

/** The form of something that repeats, filled in with what went well. Its terms go in memory, never in an address. */
internal fun NavHostController.openRepeat(
    role: RepeatRole,
    terms: DealFields,
    repeat: DealFields,
) {
    RepeatHandOver.keep(role, terms, repeat)
    openOnce(repeatRoute(role))
}

/** Where "Repeat this" is written, turned on. */
internal fun repeatRoute(role: RepeatRole): String =
    when (role) {
        RepeatRole.Buyer -> ItemPages.findItem(repeats = true)
        RepeatRole.Helper -> DealPages.findWork(repeats = true)
        RepeatRole.Poster -> LearningPages.repeatTasks()
    }

/** A wizard, with the way from one of its rows to the preference that filled it in. */
@Composable
internal fun WithPreferenceLink(
    nav: NavHostController,
    wizard: @Composable () -> Unit,
) {
    val open: (String) -> Unit = { nav.openOnce(LearningPages.preference(it)) }
    CompositionLocalProvider(LocalPreferenceLink provides open) { wizard() }
}

/** "Plan my weekend" from Taken care of; null while it is off. */
@Composable
internal fun rememberPlanOpener(
    nav: NavHostController,
    gate: DealGateViewModel = hiltViewModel(),
): (() -> Unit)? {
    val work by gate.dealsOn.collectAsStateWithLifecycle()
    return if (work && learningIsOn()) ({ nav.openOnce(LearningPages.planWeekend()) }) else null
}

/** "Repeat this" after something went well: the way to its form, or null for what can't be repeated here now. */
@Composable
internal fun rememberRepeatOpener(
    nav: NavHostController,
    gate: DealGateViewModel = hiltViewModel(),
): (AgainRepeatDto) -> (() -> Unit)? {
    val work by gate.dealsOn.collectAsStateWithLifecycle()
    val things by gate.on(DealSwitches.Need.ItemDeals).collectAsStateWithLifecycle()
    return remember(nav, work, things) {
        { again ->
            RepeatRole.of(again.role)?.takeIf { if (it == RepeatRole.Buyer) things else work }?.let { role ->
                { nav.openRepeat(role, DealFields(again.terms), DealFields(again.repeat)) }
            }
        }
    }
}

private fun NavHostController.learningRoutes() =
    LearningRoutes(
        onBack = { popBackStack() },
        onPreference = { openOnce(LearningPages.preference(it)) },
        onOpenLink = ::openLink,
    )

/** From "What Pantopus remembers". */
internal fun NavHostController.openMemory(to: MemorySettingsViewModel.Opens) =
    when (to) {
        MemorySettingsViewModel.Opens.Learning -> openOnce(LearningPages.LEARNING)
        is MemorySettingsViewModel.Opens.Preference -> openOnce(LearningPages.preference(to.memoryId))
        is MemorySettingsViewModel.Opens.Link -> openLink(to.link)
    }
