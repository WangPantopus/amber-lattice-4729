@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.auth.set_password

import androidx.lifecycle.SavedStateHandle
import app.pantopus.android.data.auth.AuthError
import app.pantopus.android.data.auth.AuthRepository
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import io.mockk.slot
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class SetNewPasswordViewModelTest {
    private val dispatcher = StandardTestDispatcher()

    @Before fun setup() = Dispatchers.setMain(dispatcher)

    @After fun tearDown() = Dispatchers.resetMain()

    private fun buildVm(
        token: String,
        repo: AuthRepository = mockk(relaxed = true),
    ): SetNewPasswordViewModel = SetNewPasswordViewModel(repo, SavedStateHandle(mapOf(SetNewPasswordViewModel.TOKEN_KEY to token)))

    @Test
    fun `token is captured from SavedStateHandle`() {
        val vm = buildVm(token = "deep-link-hashed")
        assertEquals("deep-link-hashed", vm.uiState.value.token)
    }

    @Test
    fun `canSubmit requires strength + match + token`() {
        val vm = buildVm(token = "tok")
        assertFalse(vm.uiState.value.canSubmit)
        vm.onPasswordChange("weak")
        vm.onConfirmPasswordChange("weak")
        assertFalse(vm.uiState.value.canSubmit)
        vm.onPasswordChange("strongpass12")
        vm.onConfirmPasswordChange("different1")
        assertFalse(vm.uiState.value.canSubmit)
        vm.onConfirmPasswordChange("strongpass12")
        assertTrue(vm.uiState.value.canSubmit)
    }

    @Test
    fun `canSubmit false when token missing`() {
        val vm = buildVm(token = "")
        vm.onPasswordChange("strongpass12")
        vm.onConfirmPasswordChange("strongpass12")
        assertFalse(vm.uiState.value.canSubmit)
    }

    @Test
    fun `strength hint switches from rule to praise when strong`() {
        val vm = buildVm(token = "tok")
        assertEquals("Use at least 12 characters. A few words together are a strong choice.", vm.uiState.value.strengthHint)
        vm.onPasswordChange("strongpass12") // 12 characters → fair
        assertEquals("Good start. Longer is even better.", vm.uiState.value.strengthHint)
        vm.onPasswordChange("river otter lamp") // 16 characters, no number → strong
        assertEquals(3, vm.uiState.value.passwordStrength)
        assertEquals("Strong", vm.uiState.value.passwordStrengthLabel)
        assertEquals("Strong password length.", vm.uiState.value.strengthHint)
    }

    @Test
    fun `confirm match state tracks input`() {
        val vm = buildVm(token = "tok")
        vm.onPasswordChange("strongpass12")
        assertEquals(SetNewPasswordViewModel.ConfirmMatch.None, vm.uiState.value.confirmMatch)
        vm.onConfirmPasswordChange("strongpas")
        assertEquals(SetNewPasswordViewModel.ConfirmMatch.Mismatch, vm.uiState.value.confirmMatch)
        vm.onConfirmPasswordChange("strongpass12")
        assertEquals(SetNewPasswordViewModel.ConfirmMatch.Match, vm.uiState.value.confirmMatch)
    }

    @Test
    fun `submit calls AuthRepository resetPassword with the token + new password`() =
        runTest {
            val repo = mockk<AuthRepository>(relaxed = true)
            val tokenSlot = slot<String>()
            val passwordSlot = slot<String>()
            coEvery { repo.resetPassword(capture(tokenSlot), capture(passwordSlot)) } returns Unit

            val vm = buildVm(token = "deep-tok", repo = repo)
            vm.onPasswordChange("strongpass12")
            vm.onConfirmPasswordChange("strongpass12")
            vm.submit()
            advanceUntilIdle()

            val state = vm.uiState.value
            assertTrue(state.phase is SetNewPasswordViewModel.Phase.Success)
            assertEquals("deep-tok", tokenSlot.captured)
            assertEquals("strongpass12", passwordSlot.captured)
            assertNull(state.errorMessage)
        }

    @Test
    fun `submit rolls back to form on error`() =
        runTest {
            val repo = mockk<AuthRepository>(relaxed = true)
            coEvery { repo.resetPassword(any(), any()) } throws AuthError.ServerError("Invalid or expired reset token")

            val vm = buildVm(token = "stale", repo = repo)
            vm.onPasswordChange("strongpass12")
            vm.onConfirmPasswordChange("strongpass12")
            vm.submit()
            advanceUntilIdle()

            val state = vm.uiState.value
            assertTrue(state.phase is SetNewPasswordViewModel.Phase.Form)
            assertEquals(
                "Invalid or expired reset token",
                (state.errorMessage as AuthError.ServerError).detail,
            )
            assertFalse(state.isLoading)
        }

    @Test
    fun `submit blocked when invalid does not hit network`() =
        runTest {
            val repo = mockk<AuthRepository>(relaxed = true)
            val vm = buildVm(token = "tok", repo = repo)
            // No password — gate blocks submission.
            vm.submit()
            advanceUntilIdle()
            coVerify(exactly = 0) { repo.resetPassword(any(), any()) }
        }
}
