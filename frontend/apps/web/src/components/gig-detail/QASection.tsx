'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Paperclip, CheckCircle, Clock, Pin } from 'lucide-react';
import * as api from '@pantopus/api';
import type { GigQuestion } from '@pantopus/types';
import FileUpload from '@/components/FileUpload';
import { useGigListSession } from '@/hooks/useGigListSession';
import UserIdentityLink from '@/components/user/UserIdentityLink';
import ErrorState from '@/components/ui/ErrorState';
import { formatTimeAgo as timeAgo } from '@pantopus/ui-utils';
import { toast } from '@/components/ui/toast-store';
import { confirmStore } from '@/components/ui/confirm-store';
import { getErrorMessage } from '@pantopus/utils';

// ─── Types ───

interface QASectionProps {
  gigId: string;
  isMyGig: boolean;
  currentUserId?: string;
  canAsk: boolean;
}

// ─── Component ───

export default function QASection(props: QASectionProps) {
  // A draft and its chosen files belong to one task, author and role.
  const key = JSON.stringify([props.gigId, props.currentUserId, props.isMyGig, props.canAsk]);
  return <TaskQuestions key={key} {...props} />;
}

function publicFile(url: unknown): url is string {
  if (typeof url !== 'string' || url !== url.trim() || url.length > 4096) return false;
  try {
    const parsed = new URL(url);
    return ['https:', 'http:'].includes(parsed.protocol) && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

function TaskQuestions({ gigId, isMyGig, currentUserId, canAsk }: QASectionProps) {
  const session = useGigListSession();
  const [questions, setQuestions] = useState<GigQuestion[]>([]);
  const [readState, setReadState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const readGeneration = useRef(0);
  const activeScope = useRef<string | null>(null);
  const scope = `${gigId}:${currentUserId || ''}`;
  const [newQuestion, setNewQuestion] = useState('');
  const [answeringId, setAnsweringId] = useState<string | null>(null);
  const [answerText, setAnswerText] = useState('');
  const [questionFiles, setQuestionFiles] = useState<File[]>([]);
  const [answerFiles, setAnswerFiles] = useState<File[]>([]);
  const [phase, setPhase] = useState<'idle' | 'uploading' | 'posting'>('idle');
  const busy = phase !== 'idle';
  const attempt = useRef<{ posting: boolean } | null>(null);
  const current = () => Boolean(currentUserId) && activeScope.current === scope && session.isCurrent();

  // Retire an upload before a replacement editor can appear, even on A → B → A.
  useLayoutEffect(() => {
    activeScope.current = scope;
    return () => {
      activeScope.current = null;
      attempt.current = null;
      readGeneration.current += 1;
    };
  }, [scope]);

  const loadQuestions = useCallback(() => {
    if (activeScope.current !== scope) return;
    const generation = ++readGeneration.current;
    const isCurrent = () => activeScope.current === scope && readGeneration.current === generation;
    return api.gigs.getGigQuestions(gigId).then(
      data => {
        if (!isCurrent()) return;
        setQuestions(data.questions || []);
        setReadState('ready');
      },
      () => {
        if (isCurrent()) setReadState('failed');
      },
    );
  }, [gigId, scope]);

  useEffect(() => {
    void loadQuestions();
  }, [loadQuestions]);

  const retryQuestions = () => {
    setReadState('loading');
    void loadQuestions();
  };

  const cancelAnswer = useCallback(() => {
    if (attempt.current?.posting) return;
    attempt.current = null;
    setPhase('idle');
    setAnsweringId(null);
    setAnswerText('');
    setAnswerFiles([]);
  }, []);

  // A question removed or answered during a refresh is no longer our upload target.
  const answerOpen = questions.some(q => q.id === answeringId && q.status === 'open');
  useLayoutEffect(() => {
    if (answeringId && !answerOpen) cancelAnswer();
  }, [answeringId, answerOpen, cancelAnswer]);

  const submit = async (questionId?: string) => {
    if (!current() || attempt.current) return;
    const text = (questionId ? answerText : newQuestion).trim();
    if (questionId) {
      if (!isMyGig || answeringId !== questionId || !answerOpen || !text) return;
    } else if (isMyGig || !canAsk || text.length < 5) return;

    const files = questionId ? answerFiles : questionFiles;
    const pending = { posting: false };
    attempt.current = pending;
    const active = () => attempt.current === pending && current();
    try {
      let urls: string[] = [];
      if (files.length) {
        setPhase('uploading');
        const result = await api.upload.uploadGigQuestionMedia(gigId, files);
        if (!active()) return;
        urls = Array.isArray(result?.media) ? result.media.map(item => item?.file_url) : [];
        if (urls.length !== files.length || new Set(urls).size !== files.length || !urls.every(publicFile)) {
          throw new Error('We couldn’t confirm every file. Your draft is here. Try again.');
        }
      }

      // Once the public write starts, Cancel can no longer prevent it.
      pending.posting = true;
      setPhase('posting');
      const result = questionId
        ? await api.gigs.answerGigQuestion(gigId, questionId, text, urls)
        : await api.gigs.askGigQuestion(gigId, text, urls);
      if (!active()) return;
      const saved = result?.question;
      const savedUrls = questionId ? saved?.answer_attachments : saved?.question_attachments;
      if (!saved?.id || saved.gig_id !== gigId.toLowerCase() || (questionId && saved.id !== questionId)
        || (questionId ? saved.answer : saved.question) !== text
        || JSON.stringify(savedUrls ?? []) !== JSON.stringify(urls)) {
        throw new Error('We couldn’t confirm your post. Check the questions before trying again.');
      }
      if (questionId) {
        setAnsweringId(null);
        setAnswerText('');
        setAnswerFiles([]);
      } else {
        setNewQuestion('');
        setQuestionFiles([]);
      }
      await loadQuestions();
    } catch (err: unknown) {
      if (!active()) return;
      toast.error(getErrorMessage(err, 'We couldn’t confirm your post. Check the questions before trying again.'));
      if (pending.posting) await loadQuestions();
    } finally {
      if (active()) {
        attempt.current = null;
        setPhase('idle');
      }
    }
  };

  const handleUpvote = async (questionId: string) => {
    if (!current() || attempt.current) return;
    try {
      await api.gigs.toggleUpvoteQuestion(gigId, questionId);
      if (current()) await loadQuestions();
    } catch (err: unknown) {
      if (current()) toast.error(getErrorMessage(err, 'Failed to update upvote'));
    }
  };

  const handlePin = async (questionId: string) => {
    if (!current() || attempt.current) return;
    try {
      await api.gigs.togglePinQuestion(gigId, questionId);
      if (current()) await loadQuestions();
    } catch (err: unknown) {
      if (current()) toast.error(getErrorMessage(err, 'Failed to update pin'));
    }
  };

  const handleDelete = async (questionId: string) => {
    if (!current() || attempt.current) return;
    const yes = await confirmStore.open({ title: 'Delete this question?', confirmLabel: 'Delete', variant: 'destructive' });
    if (!yes || !current() || attempt.current) return;
    try {
      await api.gigs.deleteGigQuestion(gigId, questionId);
      if (current()) await loadQuestions();
    } catch (err: unknown) {
      if (current()) toast.error(getErrorMessage(err, 'Failed to delete question'));
    }
  };

  if (currentUserId && session.retired) {
    return (
      <section className="rounded-lg border border-app-border p-4 text-sm text-app-text-secondary" role="status">
        Your session changed. Reload this task to see public questions.
        <button type="button" onClick={() => window.location.reload()} className="ml-2 min-h-11 font-medium text-primary-600">
          Reload task
        </button>
      </section>
    );
  }

  const pinnedQuestions = questions.filter((q) => q.is_pinned && q.status === 'answered');
  const otherQuestions = questions.filter((q) => !(q.is_pinned && q.status === 'answered'));
  const openCount = questions.filter((q) => q.status === 'open').length;
  const answeredCount = questions.filter((q) => q.status === 'answered').length;
  const renderAttachments = (urls: string[] = []) => {
    if (!urls || urls.length === 0) return null;
    return (
      <div className="mt-2 flex flex-wrap gap-2">
        {urls.map((url, idx) => (
          <a
            key={`${url}-${idx}`}
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-app-surface-sunken hover:bg-app-hover text-xs text-app-text-strong"
          >
            <span><Paperclip className="w-3 h-3 inline-block" /></span>
            <span className="max-w-[220px] truncate">{url.split('/').pop() || `Attachment ${idx + 1}`}</span>
          </a>
        ))}
      </div>
    );
  };

  return (
    <div className="bg-app-surface rounded-xl p-6 border border-app-border">
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-xl font-semibold text-app-text">
          Questions ({questions.length})
        </h2>
        <div className="flex gap-2 text-xs">
          {answeredCount > 0 && (
            <span className="bg-green-100 text-green-700 px-2 py-0.5 rounded-full">{answeredCount} answered</span>
          )}
          {openCount > 0 && (
            <span className="bg-yellow-100 text-yellow-700 px-2 py-0.5 rounded-full">{openCount} awaiting</span>
          )}
        </div>
      </div>

      {/* Pinned answers shown prominently */}
      {pinnedQuestions.length > 0 && (
        <div className="mb-4 space-y-2">
          {pinnedQuestions.map((q) => (
            <div key={q.id} className="bg-blue-50 border border-blue-200 rounded-lg p-3">
              <div className="flex items-center gap-1.5 text-xs text-blue-600 font-medium mb-1">
                <Pin className="w-3 h-3 inline-block" /> Pinned Answer
                {isMyGig && (
                  <button
                    disabled={busy}
                    onClick={() => handlePin(q.id)}
                    className="text-xs text-blue-600 hover:text-blue-800 font-medium"
                  >
                    Unpin
                  </button>
                )}
                {(isMyGig || (currentUserId && String(q.asker?.id) === String(currentUserId))) && (
                  <button
                    disabled={busy}
                    onClick={() => handleDelete(q.id)}
                    className="text-xs text-red-500 hover:text-red-700"
                  >
                    Delete
                  </button>
                )}
              </div>
              <p className="text-sm font-medium text-app-text mb-1">Q: {q.question}</p>
              {renderAttachments(q.question_attachments || [])}
              <p className="text-sm text-app-text-strong">A: {q.answer}</p>
              {renderAttachments(q.answer_attachments || [])}
            </div>
          ))}
        </div>
      )}

      {/* Ask a question form */}
      {currentUserId && !isMyGig && canAsk && (
        <div className="mb-5 border border-app-border rounded-lg p-3">
          <textarea
            aria-label="Public question"
            disabled={busy}
            value={newQuestion}
            onChange={(e) => setNewQuestion(e.target.value)}
            placeholder="Ask a public question"
            rows={2}
            maxLength={1000}
            className="w-full border-0 resize-none text-sm focus:ring-0 p-0 placeholder-gray-400"
          />
          <fieldset className="mt-3 min-w-0" disabled={busy}>
            <FileUpload
              compact
              accept={['image', 'video', 'document']}
              maxFiles={10}
              maxSize={100 * 1024 * 1024}
              files={questionFiles}
              disabled={busy}
              onFilesSelected={files => { if (!attempt.current) setQuestionFiles(files); }}
              helperText="Your question, the answer and any files are public. Leave out addresses, entry codes and proof photos."
            />
          </fieldset>
          <div className="flex items-center justify-between mt-2">
            <span className="text-xs text-app-text-muted">{newQuestion.length}/1000</span>
            <button
              onClick={() => void submit()}
              disabled={!session.active || busy || newQuestion.trim().length < 5}
              className="bg-primary-600 text-white text-sm px-4 py-1.5 rounded-lg hover:bg-primary-700 disabled:opacity-50 font-medium"
            >
              {phase === 'uploading' ? 'Uploading…' : busy ? 'Posting…' : 'Ask publicly'}
            </button>
          </div>
        </div>
      )}

      {readState === 'failed' && (
        <div role="alert">
          <ErrorState message="We couldn't load questions. Please try again." onRetry={retryQuestions} />
        </div>
      )}

      {/* Questions list */}
      {readState === 'loading' && questions.length === 0 ? (
        <p className="text-sm text-app-text-secondary text-center py-4">Loading questions...</p>
      ) : readState === 'failed' && questions.length === 0 ? null : otherQuestions.length === 0 && pinnedQuestions.length === 0 ? (
        <p className="text-sm text-app-text-secondary text-center py-4">
          {currentUserId && !isMyGig && canAsk ? 'No questions yet. Be the first to ask!' : 'No questions yet.'}
        </p>
      ) : (
        <div className="space-y-3">
	          {otherQuestions.map((q) => {
	            const asker = (q.asker || {}) as NonNullable<GigQuestion['asker']>;
            // No asker means the person has deleted their account; their question stays.
            const askerName = q.asker ? asker.displayName || asker.handle || 'Anonymous' : 'Former member';
            const askerUsername = typeof asker.handle === 'string' && asker.handle &&
              !asker.handle.startsWith('/') && asker.href === `/${asker.handle}` ? asker.handle : null;
            const answerer = q.answerer;
            const answererName = q.answerer_display_name || answerer?.displayName || answerer?.handle || 'Poster';
            const answererUsername = !q.answerer_display_name && typeof answerer?.handle === 'string' &&
              answerer.handle && !answerer.handle.startsWith('/') && answerer.href === `/${answerer.handle}`
              ? answerer.handle : null;
            const isMyQuestion = currentUserId && String(asker.id) === String(currentUserId);
            const timeAgoStr = q.created_at ? timeAgo(q.created_at) : '';

            return (
              <div key={q.id} className="border border-app-border-subtle rounded-lg p-3">
                {/* Question */}
                <div className="flex items-start gap-2">
                  <button
                    disabled={busy}
                    onClick={() => handleUpvote(q.id)}
                    className="flex flex-col items-center pt-0.5 text-app-text-muted hover:text-primary-600 min-w-[28px]"
                    title="Upvote"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 15l7-7 7 7" />
                    </svg>
                    <span className="text-xs font-medium">{q.upvote_count || 0}</span>
                  </button>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-app-text">{q.question}</p>
                    {renderAttachments(q.question_attachments || [])}
                    <div className="flex items-center gap-2 mt-1 text-xs text-app-text-muted">
                      {askerUsername ? (
                        <UserIdentityLink
                          userId={asker?.id || null}
                          username={askerUsername}
                          displayName={askerName}
                          avatarUrl={asker.avatarUrl || null}
                          city={asker.locality?.city || null}
                          state={asker.locality?.state || null}
                          textClassName="text-xs text-app-text-secondary hover:underline"
                        />
                      ) : (
                        <span>{askerName}</span>
                      )}
                      <span>•</span>
                      <span>{timeAgoStr}</span>
                      {q.status === 'answered' && (
                        <span className="text-green-600 font-medium"><CheckCircle className="w-3 h-3 inline-block" /> Answered</span>
                      )}
                      {q.status === 'open' && (
                        <span className="text-yellow-600 font-medium"><Clock className="w-3 h-3 inline-block" /> Awaiting answer</span>
                      )}
                    </div>

                    {/* Answer */}
                    {q.answer && (
                      <div className="mt-2 bg-green-50 rounded-md p-2.5 border-l-2 border-green-400">
                        <div className="text-xs text-green-700 font-medium mb-0.5">
                          {answererUsername ? (
                            <>
                              <UserIdentityLink
                                userId={q.answerer?.id || null}
                                username={answererUsername}
                                displayName={answererName}
                                avatarUrl={answerer?.avatarUrl || null}
                                city={answerer?.locality?.city || null}
                                state={answerer?.locality?.state || null}
                                textClassName="text-xs text-green-700 hover:underline"
                              />{' '}
                              answered:
                            </>
                          ) : (
                            `${answererName} answered:`
                          )}
                        </div>
                        <p className="text-sm text-app-text-strong">{q.answer}</p>
                        {renderAttachments(q.answer_attachments || [])}
                      </div>
                    )}

                    {/* Answer form (poster only, unanswered) */}
                    {isMyGig && q.status === 'open' && answeringId === q.id && (
                      <div className="mt-2 space-y-2">
                        <textarea
                          aria-label="Public answer"
                          disabled={busy}
                          value={answerText}
                          onChange={(e) => setAnswerText(e.target.value)}
                          placeholder="Write your answer..."
                          rows={2}
                          maxLength={2000}
                          className="w-full border border-app-border rounded-md px-2 py-1.5 text-sm focus:ring-2 focus:ring-primary-500"
                        />
                        <fieldset disabled={busy} className="min-w-0">
                          <FileUpload
                            compact
                            accept={['image', 'video', 'document']}
                            maxFiles={10}
                            maxSize={100 * 1024 * 1024}
                            files={answerFiles}
                            disabled={busy}
                            onFilesSelected={files => { if (!attempt.current) setAnswerFiles(files); }}
                            helperText="Your answer and any files are public. Leave out addresses, entry codes and proof photos."
                          />
                        </fieldset>
                        {answerFiles.length > 0 && (
                          <p className="text-xs text-app-text-secondary">
                            Files upload first. Cancel stops the answer, but uploaded files may remain.
                          </p>
                        )}
                        <div className="flex gap-2 justify-end">
                          <button
                            onClick={cancelAnswer}
                            disabled={phase === 'posting'}
                            className="text-xs text-app-text-secondary hover:text-app-text-strong px-2 py-1"
                          >
                            Cancel
                          </button>
                          <button
                            onClick={() => void submit(q.id)}
                            disabled={!session.active || busy || !answerText.trim()}
                            className="text-xs bg-green-700 text-white px-3 py-1 rounded-md hover:bg-green-800 disabled:opacity-50"
                          >
                            {phase === 'uploading' ? 'Uploading…' : busy ? 'Posting…' : 'Answer publicly'}
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Action buttons */}
                    <div className="flex items-center gap-3 mt-2">
                      {isMyGig && q.status === 'open' && answeringId !== q.id && (
                        <button
                          disabled={busy}
                          onClick={() => { setAnsweringId(q.id); setAnswerText(''); setAnswerFiles([]); }}
                          className="text-xs text-primary-600 hover:text-primary-800 font-medium"
                        >
                          Answer
                        </button>
                      )}
                      {isMyGig && q.status === 'answered' && (
                        <button
                          disabled={busy}
                          onClick={() => handlePin(q.id)}
                          className="text-xs text-blue-600 hover:text-blue-800 font-medium"
                        >
                          {q.is_pinned ? 'Unpin' : 'Pin'}
                        </button>
                      )}
                      {(isMyQuestion || isMyGig) && (
                        <button
                          disabled={busy}
                          onClick={() => handleDelete(q.id)}
                          className="text-xs text-red-500 hover:text-red-700"
                        >
                          Delete
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
