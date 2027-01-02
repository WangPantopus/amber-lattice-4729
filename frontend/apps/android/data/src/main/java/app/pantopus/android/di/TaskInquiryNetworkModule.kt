package app.pantopus.android.di

import app.pantopus.android.data.api.services.TaskInquiryApi
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import retrofit2.Retrofit
import javax.inject.Singleton

/** Asking a business about a task, on the same Retrofit as the rest (`NetworkModule` is full). */
@Module
@InstallIn(SingletonComponent::class)
object TaskInquiryNetworkModule {
    @Provides
    @Singleton
    fun provideTaskInquiryApi(retrofit: Retrofit): TaskInquiryApi = retrofit.create(TaskInquiryApi::class.java)
}
