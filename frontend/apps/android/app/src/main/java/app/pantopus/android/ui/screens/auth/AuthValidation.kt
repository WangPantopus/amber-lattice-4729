@file:Suppress("MagicNumber", "ReturnCount")

package app.pantopus.android.ui.screens.auth

import java.time.LocalDate
import java.time.Period

/**
 * Pure-function validators shared by Login / SignUp / Forgot / Reset
 * view-models. Mirrors iOS `AuthValidation`. Returns a user-facing error
 * string or `null` when the value passes.
 */
object AuthValidation {
    private val emailRegex = Regex("^[A-Z0-9a-z._%+\\-]+@[A-Za-z0-9.\\-]+\\.[A-Za-z]{2,}$")
    private val usernameRegex = Regex("^[a-z0-9_]+$")
    private val phoneRegex = Regex("^\\+[1-9]\\d{1,14}$")

    fun email(value: String): String? {
        val trimmed = value.trim()
        if (trimmed.isEmpty()) return "Email is required."
        return if (emailRegex.containsMatchIn(trimmed)) null else "Enter a valid email address."
    }

    fun password(value: String): String? {
        if (value.isEmpty()) return "Password is required."
        if (value.length < PASSWORD_MIN) return "Password must be at least 12 characters."
        if (value.length > PASSWORD_MAX) return "Password must be 128 characters or fewer."
        return null
    }

    /** A required name part (first or last name): not blank, at most 255 characters (the server's limit). */
    fun requiredName(
        value: String,
        missing: String,
    ): String? {
        val trimmed = value.trim()
        if (trimmed.isEmpty()) return missing
        return if (trimmed.length > 255) "Use 255 characters or fewer." else null
    }

    fun username(value: String): String? {
        val trimmed = value.trim()
        if (trimmed.isEmpty()) return "Username is required."
        if (trimmed.length < 3) return "Username must be at least 3 characters."
        // The server's limit (backend/utils/personalUsername.js).
        if (trimmed.length > 30) return "Username must be 30 characters or fewer."
        return if (usernameRegex.containsMatchIn(trimmed)) {
            null
        } else {
            "Use lowercase letters, numbers, or underscores only."
        }
    }

    fun dateOfBirth(
        date: LocalDate?,
        today: LocalDate = LocalDate.now(),
    ): String? {
        if (date == null) return "Date of birth is required."
        val age = Period.between(date, today).years
        if (age < 18) return "You must be at least 18 years old."
        return null
    }

    /** Wedge onboarding: the username is optional (the server generates one); when typed it must still be well-formed. */
    fun usernameOptional(value: String): String? = if (value.trim().isEmpty()) null else username(value)

    /** Wedge onboarding: date of birth is optional at sign-up; when given, the 18+ rule still applies. */
    fun dateOfBirthOptional(
        date: LocalDate?,
        today: LocalDate = LocalDate.now(),
    ): String? = if (date == null) null else dateOfBirth(date, today)

    fun phoneOptional(value: String): String? {
        val trimmed = value.trim()
        if (trimmed.isEmpty()) return null
        return if (phoneRegex.containsMatchIn(trimmed)) {
            null
        } else {
            "Phone must be in E.164 format, e.g. +15555550123."
        }
    }

    /** 0..3 bucket: 0 empty / 1 weak / 2 fair / 3 strong. Length is the rule, as on the server and the website. */
    fun passwordStrength(value: String): Int =
        when {
            value.isEmpty() -> 0
            value.length < PASSWORD_MIN -> 1
            value.length < PASSWORD_LONG -> 2
            else -> 3
        }

    /** The rule and how the password stands, in words (as the website says it). */
    fun passwordHint(value: String): String =
        when (passwordStrength(value)) {
            0 -> "Use at least 12 characters. A few words together are a strong choice."
            1 -> "Too short. Use at least 12 characters."
            2 -> "Good start. Longer is even better."
            else -> "Strong password length."
        }

    /** The server's own limits. */
    private const val PASSWORD_MIN = 12
    private const val PASSWORD_MAX = 128
    private const val PASSWORD_LONG = 16
}
