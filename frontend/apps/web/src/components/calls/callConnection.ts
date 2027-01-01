'use client';

import type { calls } from '@pantopus/api';

/**
 * The sound between two devices (WebRTC), the same steps as on iPhone and Android:
 *  - the one who called makes every offer, numbered (`round`), and says it again until it is answered;
 *  - the one called only answers; when it notices the sound stop first, it asks for a new offer (`restart`);
 *  - network addresses follow as they are found, marked with their round.
 * All of it goes through `send`; nothing is kept or logged.
 */

export type CallSignal =
  | { kind: 'offer' | 'answer'; round: number; sdp: string }
  | { kind: 'ice'; round: number; candidates: RTCIceCandidateInit[] }
  | { kind: 'restart'; round: number }
  | { kind: 'ringing' };

export type ConnectionState = 'connecting' | 'connected' | 'lost';

const SAY_AGAIN_MS = 2500;
/** A short gap often heals by itself; after this the two connect again. */
const RESTART_AFTER_MS = 2000;
const RESTART_AGAIN_MS = 6000;

export class CallConnection {
  private readonly pc: RTCPeerConnection;
  private round = 0;
  private answered: RTCSessionDescriptionInit | null = null;
  private early: { round: number; candidates: RTCIceCandidateInit[] }[] = [];
  private outgoing: RTCIceCandidateInit[] = [];
  private flush: ReturnType<typeof setTimeout> | null = null;
  private sayAgain: ReturnType<typeof setInterval> | null = null;
  private restart: ReturnType<typeof setTimeout> | null = null;
  private work: Promise<void> = Promise.resolve();
  private closed = false;

  constructor(private readonly options: {
    relay: calls.CallRelay;
    isCaller: boolean;
    microphone: MediaStream;
    send: (signal: CallSignal) => void;
    onState: (state: ConnectionState) => void;
    onSound: (stream: MediaStream) => void;
  }) {
    this.pc = new RTCPeerConnection({
      iceServers: options.relay.ice_servers,
      iceTransportPolicy: options.relay.ice_transport_policy,
      bundlePolicy: 'max-bundle',
    });
    for (const track of options.microphone.getAudioTracks()) this.pc.addTrack(track, options.microphone);
    this.pc.ontrack = (event) => options.onSound(event.streams[0] ?? new MediaStream([event.track]));
    this.pc.onicecandidate = (event) => { if (event.candidate?.candidate) this.queue(event.candidate.toJSON()); };
    this.pc.oniceconnectionstatechange = () => this.moved();
    if (options.isCaller) this.offer(false);
  }

  hear(signal: CallSignal) {
    // One at a time and in order: a description must be in place before the addresses that belong to it.
    this.enqueue(async () => {
      if (signal.kind === 'offer' && !this.options.isCaller) await this.takeOffer(signal);
      else if (signal.kind === 'answer' && this.options.isCaller) await this.takeAnswer(signal);
      else if (signal.kind === 'ice') await this.takeAddresses(signal.round, signal.candidates);
      else if (signal.kind === 'restart' && this.options.isCaller && !this.sayAgain) this.offer(true);
    });
  }

  stats() { return this.pc.getStats(); }

  /** The network changed under us: connect again now rather than when the old way is given up. */
  networkChanged() {
    if (!this.closed && this.pc.iceConnectionState !== 'new') this.again();
  }

  close() {
    this.closed = true;
    for (const timer of [this.flush, this.restart]) if (timer) clearTimeout(timer);
    if (this.sayAgain) clearInterval(this.sayAgain);
    this.pc.onicecandidate = null;
    this.pc.oniceconnectionstatechange = null;
    this.pc.ontrack = null;
    this.pc.close();
  }

  private enqueue(step: () => Promise<void>) {
    this.work = this.work.then(() => (this.closed ? undefined : step())).catch(() => { /* the next round mends it */ });
  }

  private offer(iceRestart: boolean) {
    this.enqueue(async () => {
      this.round += 1;
      this.outgoing = [];
      const offer = await this.pc.createOffer({ iceRestart });
      await this.pc.setLocalDescription(offer);
      this.sayOffer();
      if (this.sayAgain) clearInterval(this.sayAgain);
      this.sayAgain = setInterval(() => this.sayOffer(), SAY_AGAIN_MS);
    });
  }

  private sayOffer() {
    // As it stands now: said again, it carries the addresses found since.
    const sdp = this.pc.localDescription?.sdp;
    if (sdp) this.options.send({ kind: 'offer', round: this.round, sdp });
  }

  private async takeOffer({ round, sdp }: { round: number; sdp: string }) {
    if (round < this.round) return;
    if (round === this.round) {
      // Our answer was lost on the way.
      if (this.answered) this.options.send({ kind: 'answer', round, sdp: this.pc.localDescription?.sdp ?? this.answered.sdp! });
      return;
    }
    this.round = round;
    this.answered = null;
    this.outgoing = [];
    await this.pc.setRemoteDescription({ type: 'offer', sdp });
    const answer = await this.pc.createAnswer();
    await this.pc.setLocalDescription(answer);
    this.answered = answer;
    this.options.send({ kind: 'answer', round, sdp: answer.sdp! });
    await this.takeEarly();
  }

  private async takeAnswer({ round, sdp }: { round: number; sdp: string }) {
    if (round !== this.round || this.pc.signalingState !== 'have-local-offer') return;
    if (this.sayAgain) clearInterval(this.sayAgain);
    this.sayAgain = null;
    await this.pc.setRemoteDescription({ type: 'answer', sdp });
    await this.takeEarly();
  }

  private async takeAddresses(round: number, candidates: RTCIceCandidateInit[]) {
    if (round < this.round) return;
    if (round > this.round || !this.pc.remoteDescription || this.pc.signalingState !== 'stable') {
      this.early.push({ round, candidates });
      return;
    }
    for (const candidate of candidates) await this.pc.addIceCandidate(candidate).catch(() => {});
  }

  private async takeEarly() {
    const waiting = this.early;
    this.early = [];
    for (const { round, candidates } of waiting) await this.takeAddresses(round, candidates);
  }

  private queue(candidate: RTCIceCandidateInit) {
    this.outgoing.push(candidate);
    this.flush ??= setTimeout(() => {
      this.flush = null;
      const candidates = this.outgoing.splice(0, 40);
      if (candidates.length) this.options.send({ kind: 'ice', round: this.round, candidates });
    }, 80);
  }

  private moved() {
    const state = this.pc.iceConnectionState;
    if (state === 'connected' || state === 'completed') {
      if (this.restart) clearTimeout(this.restart);
      this.restart = null;
      this.options.onState('connected');
    } else if (state === 'disconnected' || state === 'failed') {
      this.options.onState('lost');
      this.restart ??= setTimeout(() => this.again(), state === 'failed' ? 0 : RESTART_AFTER_MS);
    }
  }

  private again() {
    if (this.closed) return;
    if (this.options.isCaller) this.offer(true);
    else this.options.send({ kind: 'restart', round: this.round });
    if (this.restart) clearTimeout(this.restart);
    this.restart = setTimeout(() => {
      this.restart = null;
      if (!['connected', 'completed'].includes(this.pc.iceConnectionState)) this.again();
    }, RESTART_AGAIN_MS);
  }
}
