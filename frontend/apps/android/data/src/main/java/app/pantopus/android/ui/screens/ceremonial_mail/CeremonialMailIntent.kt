@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.ceremonial_mail

/** What a letter is for; the wizard draws each with its icon. */
enum class CeremonialMailIntent(val wire: String, val title: String, val subtitle: String) {
    SayHello("say_hello", "Say hello", "A quick warm check-in."),
    Congratulations("congratulations", "Congratulations", "Celebrate something good."),
    Condolences("condolences", "Condolences", "Steady through a hard moment."),
    BusinessNote("business_note", "Business note", "Keep it professional."),
    JustBecause("just_because", "Just because", "Send a thought, no occasion needed."),
}
