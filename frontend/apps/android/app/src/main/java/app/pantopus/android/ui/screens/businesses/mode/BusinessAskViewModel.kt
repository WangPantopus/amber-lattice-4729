package app.pantopus.android.ui.screens.businesses.mode

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.ai.AIChatRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/** Whether Business Mode's Home offers Ask Pantopus: once the server says that it keeps what is asked there apart. */
@HiltViewModel
class BusinessAskViewModel
    @Inject
    constructor(
        ai: AIChatRepository,
    ) : ViewModel() {
        private val _canAsk = MutableStateFlow(false)
        val canAsk: StateFlow<Boolean> = _canAsk.asStateFlow()

        init {
            viewModelScope.launch { _canAsk.value = ai.asksInBusiness() }
        }
    }
