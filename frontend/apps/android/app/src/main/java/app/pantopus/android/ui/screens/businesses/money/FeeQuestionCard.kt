@file:Suppress("PackageNaming", "MagicNumber", "LongMethod")

package app.pantopus.android.ui.screens.businesses.money

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material3.RadioButton
import androidx.compose.material3.RadioButtonDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.businesses.BusinessFeeQuestionDto
import app.pantopus.android.data.api.models.businesses.BusinessFeeQuestionStateDto
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.Spacing

/**
 * "This was already my customer", under a payment's figures: the business picks how it knew them and says why, a person at
 * Pantopus answers by a day, and the answer stands here. Whether it can be asked, the day and every word of its state are
 * the server's.
 */
@Composable
internal fun FeeQuestionCard(
    fee: BusinessFeeQuestionDto,
    viewModel: BusinessPaymentDetailViewModel,
) {
    val form by viewModel.feeForm.collectAsStateWithLifecycle()
    MoneyCard(modifier = Modifier.testTag("feeQuestion.card")) {
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            fee.question?.let { Asked(it) }
            when {
                fee.canAsk && form.isOpen -> QuestionForm(fee, form, viewModel)
                fee.canAsk -> {
                    GhostButton(
                        title = if (fee.again) "Ask once more" else "This was already my customer",
                        onClick = { viewModel.openFeeQuestion(true) },
                        modifier = Modifier.fillMaxWidth().testTag("feeQuestion.open"),
                    )
                    if (!fee.again) fee.centsText?.let { Secondary("If it was, the fee is lower: about $it comes back to you.") }
                }
            }
            form.error?.let { Text(it, color = PantopusColors.error, fontSize = 13.sp, modifier = Modifier.testTag("feeQuestion.error")) }
        }
    }
}

@Composable
private fun Asked(question: BusinessFeeQuestionStateDto) {
    val title =
        when (question.state) {
            "yes" -> "Fee corrected"
            "no" -> "The fee stays as it is"
            else -> "You asked about this fee"
        }
    Column(modifier = Modifier.testTag("feeQuestion.state"), verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
        Text("$title · ${question.number}", color = PantopusColors.appText, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
        if (question.state != "no") Text(question.text, color = PantopusColors.appText, fontSize = 14.sp)
        question.answer?.let { Text("Pantopus support says: “${it.note}”", color = PantopusColors.appText, fontSize = 14.sp) }
        Secondary("You wrote: “${question.reason}”")
        question.before?.let { Secondary("The answer before was no: “${it.note}”") }
    }
}

@Composable
private fun QuestionForm(
    fee: BusinessFeeQuestionDto,
    form: FeeQuestionForm,
    viewModel: BusinessPaymentDetailViewModel,
) {
    Text("How did you know them?", color = PantopusColors.appText, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
    Column(modifier = Modifier.selectableGroup()) {
        fee.ways.forEach { way ->
            Row(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .heightIn(min = 48.dp)
                        .selectable(
                            selected = form.way == way.key,
                            enabled = !form.isSending,
                            role = Role.RadioButton,
                            onClick = { viewModel.setFeeWay(way.key) },
                        ).testTag("feeQuestion.way.${way.key}"),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                RadioButton(
                    selected = form.way == way.key,
                    onClick = null,
                    colors = RadioButtonDefaults.colors(selectedColor = PantopusColors.business),
                    modifier = Modifier.padding(Spacing.s2),
                )
                Text(way.text, color = PantopusColors.appText, fontSize = 15.sp)
            }
        }
    }
    PantopusTextField(
        label = if (fee.again) "What is new?" else "Tell us more",
        value = form.reason,
        onValueChange = viewModel::setFeeReason,
        placeholder = "For example, when they first bought from you",
        fieldTestTag = "feeQuestion.reason",
        enabled = !form.isSending,
        minLines = 3,
    )
    Secondary("Pantopus support reads this. Your customer isn’t told.")
    PrimaryButton(
        title = "Send",
        onClick = viewModel::askAboutFee,
        isLoading = form.isSending,
        isEnabled = form.canSend,
        modifier = Modifier.fillMaxWidth().testTag("feeQuestion.send"),
    )
    GhostButton(
        title = "Not now",
        onClick = { viewModel.openFeeQuestion(false) },
        isEnabled = !form.isSending,
        modifier = Modifier.fillMaxWidth().testTag("feeQuestion.cancel"),
    )
}

@Composable
private fun Secondary(text: String) {
    Text(text, color = PantopusColors.appTextSecondary, fontSize = 13.sp)
}
