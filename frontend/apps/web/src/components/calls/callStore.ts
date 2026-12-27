'use client';

import * as api from '@pantopus/api';
import type { calls } from '@pantopus/api';
import type { Socket } from 'socket.io-client';
import { apiError } from '@/components/money/money';
import { CallConnection, type CallSignal } from './callConnection';
import { playSound, ringInOneTab, stopSound, unlockSounds } from './callSounds';

/**
 * The call this tab is on, or that rings in it. It lives outside React because the app's shell mounts again between
 * pages, and a call must go on. CallHost (components/calls/CallHost.tsx) draws it and hands it each new socket.
 */

export type CallPhase = 'incoming' | 'calling' | 'connecting' | 'connected' | 'reconnecting' | 'over';

export interface CallView {
  phase: CallPhase;
  other: calls.VoiceCall['other'];
  /** The other person's device is ringing, not only asked to. */
  ringing: boolean;
  muted: boolean;
  /** When the sound first came through (this tab's clock). */
  since: number | null;
  /** Why it ended or didn't start, in words. */
  note: string | null;
  /** The note says what to do, so it stays until the person closes it. */
  stays: boolean;
  /** Pressed Answer or Call: waiting for the microphone or the server. */
  busy: boolean;
}

/** Never connected in this long: give up. Lost for this long: it is over. */
const CONNECT_MS = 25_000;
const LOST_MS = 30_000;
const SAY_LOST_MS = 1_000;
const NOTE_MS = 4000;
const ASK_MS = 4000;

const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : '10000000-1000-4000-8000-100000000000'
  .replace(/[018]/g, (c) => (Number(c) ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (Number(c) / 4)))).toString(16)));

let view: CallView | null = null;
const listeners = new Set<() => void>();

// The call behind the view.
let call: calls.VoiceCall | null = null;
let endpointId = '';
let connection: CallConnection | null = null;
let microphone: MediaStream | null = null;
let relay: calls.CallRelay | null = null;
let speaker: HTMLAudioElement | null = null;
let deadline: ReturnType<typeof setTimeout> | null = null;
let ringOver: (() => void) | null = null;
let alertShown: Notification | null = null;
let socket: Socket | null = null;
/** What the other device said before this one was ready to hear it. */
let unheard: CallSignal[] = [];
let asking: ReturnType<typeof setInterval> | null = null;
/** Goes up with each call, so an answer that arrives late belongs to nobody. */
let turn = 0;

export const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const current = () => view;

function show(next: Partial<CallView> | null) {
  view = next && { ...(view ?? { phase: 'calling', other: { id: '', name: '', photo_url: null }, ringing: false, muted: false,
    since: null, note: null, stays: false, busy: false }), ...next } as CallView;
  listeners.forEach((listener) => listener());
}

function stopRinging() {
  ringOver?.();
  ringOver = null;
  stopSound();
  alertShown?.close();
  alertShown = null;
}

function waitAtMost(ms: number, then: () => void) {
  if (deadline) clearTimeout(deadline);
  deadline = setTimeout(then, ms);
}

/** Puts everything of the call away. `note` stays for a moment, or until it is closed; without one the panel goes at once. */
function finish(note: string | null, stays = false) {
  turn += 1;
  stopRinging();
  if (deadline) clearTimeout(deadline);
  deadline = null;
  connection?.close();
  connection = null;
  microphone?.getTracks().forEach((track) => track.stop());
  microphone = null;
  if (speaker) { speaker.srcObject = null; speaker = null; }
  relay = null;
  unheard = [];
  if (asking) clearInterval(asking);
  asking = null;
  call = null;
  window.removeEventListener('beforeunload', askBeforeLeaving);
  if (!note || !view) { show(null); return; }
  show({ phase: 'over', note, stays, busy: false });
  if (stays) return;
  const shown = view;
  setTimeout(() => { if (view === shown) show(null); }, NOTE_MS);
}

/** Closes the last word of a call that ended or didn't start. */
export function dismiss() {
  if (view?.phase === 'over') show(null);
}

/** What the end of a call says to this person. */
function endNote(ended: calls.VoiceCall): string | null {
  const name = ended.other.name;
  if (ended.outcome === 'failed') return "The call couldn't connect.";
  if (ended.outcome === 'answered') return 'Call ended';
  if (ended.direction === 'incoming') return null;
  if (ended.outcome === 'busy') return `${name} is on another call.`;
  if (ended.outcome === 'declined') return 'Call declined';
  if (ended.outcome === 'missed') return 'No answer';
  return null;
}

// ── The microphone ───────────────────────────────────────────

async function openMicrophone(): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error("This browser can't make calls.");
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  } catch (err) {
    const name = (err as DOMException)?.name;
    if (name === 'NotFoundError') throw new Error('No microphone was found.');
    if (name === 'NotReadableError') throw new Error('Another app is using your microphone.');
    throw new Error("Allow the microphone for Pantopus in your browser's site settings, then try again.");
  }
}

// ── Steps the person takes ───────────────────────────────────

/** Calls someone. Called from a click. */
export async function startCall(other: calls.VoiceCall['other']) {
  if (view && view.phase !== 'over') return;
  unlockSounds();
  turn += 1;
  const mine = turn;
  endpointId = uuid();
  show({ phase: 'calling', other, ringing: false, muted: false, since: null, note: null, stays: false, busy: true });
  try {
    const stream = await openMicrophone();
    if (mine !== turn) { stream.getTracks().forEach((track) => track.stop()); return; }
    microphone = stream;
    const started = await api.calls.start(other.id, endpointId);
    if (mine !== turn) {
      // Cancelled before the server had answered.
      if (started.result === 'ringing') void api.calls.end(started.call.id, started.call.caller_endpoint_id ?? endpointId).catch(() => {});
      return;
    }
    call = started.call;
    if (started.result === 'busy') { finish(endNote(started.call)); return; }
    if (started.result === 'theirs') { await attach(); await takeCall(mine); return; }
    relay = { ice_servers: started.ice_servers ?? [], ice_transport_policy: started.ice_transport_policy ?? 'relay' };
    show({ busy: false, other: started.call.other });
    window.addEventListener('beforeunload', askBeforeLeaving);
    // The server ends it when nobody answers; this is for when that word doesn't arrive.
    waitAtMost((started.call.ring_seconds_left + 10) * 1000, () => { void hangUp(); });
    await attach();
  } catch (err) {
    if (mine === turn) finish(apiError(err).message, true);
  }
}

/** Takes the call that rings. Called from a click. */
export async function answerCall() {
  if (!call || view?.phase !== 'incoming' || view.busy) return;
  unlockSounds();
  const mine = turn;
  show({ busy: true });
  try {
    const stream = await openMicrophone();
    if (mine !== turn) { stream.getTracks().forEach((track) => track.stop()); return; }
    microphone = stream;
    await takeCall(mine);
  } catch (err) {
    // The microphone was refused: the call still rings, and may be answered on another device.
    if (mine === turn) show({ busy: false, note: (err as Error).message });
  }
}

const refused = (status?: number) => status !== undefined && status >= 400 && status < 500;

/** The same device asking again gets the same answer, so a reply lost on the way is asked for again. */
async function askToAnswer(id: string, with_: string) {
  try {
    return await api.calls.answer(id, with_);
  } catch (err) {
    if (refused(apiError(err).status)) throw err;
    await new Promise((resolve) => { setTimeout(resolve, 1000); });
    return api.calls.answer(id, with_);
  }
}

async function takeCall(mine: number) {
  const id = call!.id;
  const with_ = endpointId;
  try {
    const answered = await askToAnswer(id, with_);
    if (mine !== turn) { void api.calls.end(id, with_).catch(() => {}); return; }
    stopRinging();
    call = answered.call;
    relay = answered;
    window.addEventListener('beforeunload', askBeforeLeaving);
    connect();
    await attach();
  } catch (err) {
    const { code, message, status } = apiError(err);
    // Without a refusal the server may have given this tab the call: then nobody is on it.
    if (!refused(status)) void tellEnded(id, with_, true);
    if (mine !== turn) return;
    const elsewhere = code === 'ANSWERED_ELSEWHERE';
    finish(elsewhere ? 'Answered on another device.' : message, !elsewhere);
  }
}

/** Decline, cancel or hang up. */
export async function hangUp() {
  const ending = call;
  const with_ = endpointId;
  const spoke = view?.phase === 'connected' || view?.phase === 'reconnecting' || view?.phase === 'connecting';
  finish(spoke ? 'Call ended' : null);
  if (ending) await tellEnded(ending.id, with_, false);
}

async function tellEnded(id: string, with_: string, failed: boolean) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try { await api.calls.end(id, with_, failed); return; } catch {
      await new Promise((resolve) => { setTimeout(resolve, 1000 * (attempt + 1)); });
    }
  }
}

export function toggleMute() {
  if (!view || !microphone) return;
  const muted = !view.muted;
  microphone.getAudioTracks().forEach((track) => { track.enabled = !muted; });
  show({ muted });
}

/** The speakers and headsets the sound can go to; empty where the browser doesn't let a page choose. */
export async function soundOutputs(): Promise<{ id: string; label: string; chosen: boolean }[]> {
  if (!speaker || typeof speaker.setSinkId !== 'function') return [];
  const devices = await navigator.mediaDevices.enumerateDevices();
  const chosen = speaker.sinkId || 'default';
  return devices.filter((device) => device.kind === 'audiooutput' && device.label)
    .map((device) => ({ id: device.deviceId, label: device.label, chosen: device.deviceId === chosen }));
}

export async function chooseOutput(id: string) {
  await speaker?.setSinkId(id === 'default' ? '' : id).catch(() => {});
}

// ── The connection ───────────────────────────────────────────

function connect() {
  if (connection || !call || !relay || !microphone) return;
  const id = call.id;
  const isCaller = call.direction === 'outgoing';
  stopRinging();
  show({ phase: 'connecting', busy: false, note: null });
  waitAtMost(CONNECT_MS, () => giveUp(true));
  speaker = new Audio();
  speaker.autoplay = true;
  connection = new CallConnection({
    relay, isCaller, microphone,
    send: (data) => { socket?.emit('call:signal', { callId: id, endpointId, data }); },
    onSound: (stream) => { if (speaker) { speaker.srcObject = stream; void speaker.play().catch(() => {}); } },
    onState: (state) => {
      if (state === 'connected') {
        if (deadline) clearTimeout(deadline);
        deadline = null;
        show({ phase: 'connected', since: view?.since ?? Date.now() });
      } else if (state === 'lost' && view?.since && view.phase !== 'reconnecting') {
        // A moment without sound isn't said: it heals, or the other side hung up and the server's word is on its way.
        waitAtMost(SAY_LOST_MS, () => {
          show({ phase: 'reconnecting' });
          waitAtMost(LOST_MS, () => giveUp(false));
        });
      }
    },
  });
  unheard.splice(0).forEach((signal) => connection?.hear(signal));
  // Without the socket (it is reconnecting, or this page has none) the server is asked instead.
  asking = setInterval(() => {
    if (socket?.connected) return;
    api.calls.get(id).then((reply) => heardState(reply.call), () => {});
  }, ASK_MS);
}

function giveUp(neverConnected: boolean) {
  const ending = call;
  const with_ = endpointId;
  finish(neverConnected ? "The call couldn't connect." : 'The connection was lost.');
  if (ending) void tellEnded(ending.id, with_, neverConnected);
}

async function attach() {
  if (!socket?.connected || !call) return;
  const id = call.id;
  try {
    const reply = await socket.timeout(5000).emitWithAck('call:attach', { callId: id, endpointId }) as { ok: boolean; call?: calls.VoiceCall };
    if (reply.ok && reply.call && call?.id === id) heardState(reply.call);
  } catch { /* the socket's next connection attaches again */ }
}

// ── What the server says ─────────────────────────────────────

const RANK = { ringing: 0, active: 1, ended: 2 };

function heardState(next: calls.VoiceCall) {
  if (!call || next.id !== call.id || RANK[next.state] < RANK[call.state]) return;
  const before = call.state;
  call = next;
  if (next.state === 'ended') { finish(before === 'ringing' && next.direction === 'incoming' ? null : endNote(next)); return; }
  if (next.state !== 'active') return;
  const mine = next.direction === 'outgoing' ? next.caller_endpoint_id : next.callee_endpoint_id;
  // Another tab or device of this person took it.
  if (mine !== endpointId) { finish(null); return; }
  connect();
}

function heardIncoming({ call: next, alert }: { call: calls.VoiceCall; alert?: boolean }) {
  if (call?.id === next.id || (view && view.phase !== 'over')) return;
  if (next.direction !== 'incoming' || next.state !== 'ringing' || next.ring_seconds_left <= 0) return;
  turn += 1;
  call = next;
  endpointId = uuid();
  show({ phase: 'incoming', other: next.other, ringing: true, muted: false, since: null, note: null, busy: false });
  ringInOneTab(new Promise((resolve) => { ringOver = resolve; }));
  if (alert) showAlert(next);
  waitAtMost((next.ring_seconds_left + 5) * 1000, () => { if (view?.phase === 'incoming') finish(null); });
  void attach();
}

/** The browser's own notice, for when this page isn't the one in front. */
function showAlert(next: calls.VoiceCall) {
  if (!('Notification' in window) || Notification.permission !== 'granted' || document.hasFocus()) return;
  try {
    const notice = new Notification(next.other.name, { body: 'Incoming voice call', icon: '/icon-192.png', tag: `call-${next.id}`, requireInteraction: true });
    notice.onclick = () => { window.focus(); notice.close(); };
    alertShown = notice;
  } catch { /* some browsers refuse it outside a service worker */ }
}

function heardSignal({ call_id: id, data }: { call_id: string; data: CallSignal }) {
  if (!call || id !== call.id) return;
  if (data.kind === 'ringing') {
    if (view?.phase !== 'calling' || view.ringing) return;
    show({ ringing: true });
    playSound('ringback');
    return;
  }
  // The other device can be quicker than the server's reply to Answer.
  if (connection) connection.hear(data);
  else unheard.push(data);
}

/** The app's socket, whenever there is a new one. Undone by what it returns. */
export function listen(next: Socket): () => void {
  socket = next;
  const catchUp = () => {
    if (call) { void attach(); return; }
    // A call may have started to ring before this page was open.
    next.timeout(5000).emitWithAck('call:live', {}).then((reply: { ok: boolean; call?: calls.VoiceCall | null; alert?: boolean }) => {
      if (reply.ok && reply.call) heardIncoming({ call: reply.call, alert: reply.alert });
    }).catch(() => {});
  };
  const online = () => connection?.networkChanged();
  const heard = { 'call:incoming': heardIncoming, 'call:state': (event: { call: calls.VoiceCall }) => heardState(event.call), 'call:signal': heardSignal };
  next.on('connect', catchUp);
  for (const [event, listener] of Object.entries(heard)) next.on(event, listener as (...args: unknown[]) => void);
  window.addEventListener('online', online);
  window.addEventListener('pagehide', leave);
  if (next.connected) catchUp();
  return () => {
    next.off('connect', catchUp);
    for (const [event, listener] of Object.entries(heard)) next.off(event, listener as (...args: unknown[]) => void);
    window.removeEventListener('online', online);
    window.removeEventListener('pagehide', leave);
    if (socket === next) socket = null;
  };
}

// ── Leaving the page ─────────────────────────────────────────

function askBeforeLeaving(event: BeforeUnloadEvent) {
  event.preventDefault();
}

/** The page is going away for good, so the other person shouldn't wait for it. An unanswered ring may go on elsewhere. */
function leave() {
  if (!call || view?.phase === 'incoming') return;
  void fetch(`${api.getApiBaseUrl()}/api/calls/${call.id}/end`, {
    method: 'POST', keepalive: true, credentials: 'include',
    headers: { 'content-type': 'application/json', ...api.fetchAuthHeaders('POST') },
    body: JSON.stringify({ endpoint_id: endpointId }),
  }).catch(() => {});
}
