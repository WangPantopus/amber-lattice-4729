@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.compose.gig

import androidx.lifecycle.SavedStateHandle
import app.pantopus.android.data.api.models.gigs.PriceBenchmarkDto
import app.pantopus.android.data.api.models.gigs.PriceBenchmarkResponse
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.files.FilesRepository
import app.pantopus.android.data.gigs.GigsRepository
import app.pantopus.android.data.network.NetworkMonitor
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test

/**
 * The typical range under the price: read once a length is chosen, near the
 * task's address, worded by where it comes from, and silent when there is none.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class GigComposeBenchmarkTest {
    private val repo: GigsRepository = mockk(relaxed = true)
    private val filesRepo: FilesRepository = mockk(relaxed = true)
    private val networkMonitor: NetworkMonitor =
        mockk<NetworkMonitor>(relaxed = true).also {
            every { it.isOnline } returns MutableStateFlow(true)
        }

    @Before
    fun setUp() {
        Dispatchers.setMain(UnconfinedTestDispatcher())
    }

    @After
    fun tearDown() {
        Dispatchers.resetMain()
    }

    private fun makeVm() =
        GigComposeViewModel(
            repo,
            SavedStateHandle(
                mapOf(
                    "composeGig2.locationMode" to "APlace",
                    "composeGig2.placeLatitude" to 21.3069,
                    "composeGig2.placeLongitude" to -157.8583,
                ),
            ),
            networkMonitor,
            filesRepo,
            mockk(relaxed = true),
            mockk(relaxed = true),
            mockk(relaxed = true),
            mockk(relaxed = true),
        )

    private fun range(
        source: String? = "local",
        low: Double? = 35.0,
        high: Double? = 55.0,
    ) = PriceBenchmarkDto(low = low, high = high, source = source)

    @Test
    fun choosing_a_length_reads_the_range_near_the_task() =
        runTest {
            coEvery { repo.priceBenchmark("Pet Care", 21.3069, -157.8583, 1.0) } returns
                NetworkResult.Success(PriceBenchmarkResponse(range()))
            val vm = makeVm()
            vm.selectCategory(GigComposeCategory.PetCare)
            vm.selectLength(GigTaskLength.OneHour)
            assertEquals("People nearby paid \$35 to \$55 for about an hour.", vm.state.value.typicalPrice?.text)
            assertEquals("Only a tap fills in the price.", "", vm.state.value.form.price)
        }

    @Test
    fun nothing_is_read_without_a_category_or_a_length() =
        runTest {
            val vm = makeVm()
            vm.selectLength(GigTaskLength.OneHour)
            vm.selectCategory(GigComposeCategory.Handyman)
            vm.selectLength(GigTaskLength.NotSure)
            assertNull(vm.state.value.typicalPrice)
            coVerify(exactly = 0) { repo.priceBenchmark(any(), any(), any(), any()) }
        }

    @Test
    fun fetch_failure_is_silent() =
        runTest {
            coEvery { repo.priceBenchmark("Handyman", 21.3069, -157.8583, 2.0) } returns
                NetworkResult.Failure(NetworkError.Server(500, null))
            val vm = makeVm()
            vm.selectCategory(GigComposeCategory.Handyman)
            vm.selectLength(GigTaskLength.TwoHours)
            assertNull(vm.state.value.typicalPrice)
            assertNull("A missing range never surfaces an error banner", vm.state.value.errorMessage)
        }

    @Test
    fun our_estimate_is_never_called_a_local_price() {
        assertEquals(
            "Typical: \$22.50 to \$47.25 for about 30 minutes. Our estimate, not prices from your area.\n" +
                "For one person. Materials and mileage are extra.",
            typicalPriceText(range(source = "estimate", low = 22.5, high = 47.25), GigTaskLength.HalfHour),
        )
        assertNull(typicalPriceText(range(high = null), GigTaskLength.OneHour))
        assertNull(typicalPriceText(range(source = null), GigTaskLength.OneHour))
    }
}
