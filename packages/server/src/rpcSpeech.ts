/** Lobstack's voice, and what listens to yours, as the desktop asks for them (voice/speak.ts, voice/parts.ts). */
import { ErrorCodes, ProtocolError, type MethodName, type MethodParams, type MethodResults } from '@harness/core';
import type { RpcDeps } from './rpc.js';
import type { Listener } from './voice/hear.js';
import type { SpeechParts } from './voice/parts.js';
import type { Speaker } from './voice/speak.js';
import { removeSpeech, SPEECH_RATE } from './voice/speak.js';

export interface SpeechDeps {
  parts: SpeechParts;
  speaker: Speaker;
  listener: Listener;
}
type Methods = 'speech.get' | 'speech.install' | 'speech.remove' | 'speech.say' | 'speech.hear';
type Handler<M extends MethodName> = (params: MethodParams[M], deps: RpcDeps) => MethodResults[M] | Promise<MethodResults[M]>;
const speech = (deps: RpcDeps): SpeechDeps => {
  if (!deps.speech) throw new ProtocolError(ErrorCodes.CONFLICT, 'The voice isn’t running yet. Try again in a moment.');
  return deps.speech;
};

export const speechHandlers: { [M in Methods]: Handler<M> } = {
  'speech.get': (_p, deps) => speech(deps).parts.view(),
  'speech.install': (p, deps) => {
    if (p.part !== 'voice' && p.part !== 'ears') throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'There is nothing like that to get.');
    return speech(deps).parts.get(p.part);
  },
  'speech.remove': (_p, deps) => {
    const { parts, speaker } = speech(deps);
    if (parts.view().voice.state === 'getting') throw new ProtocolError(ErrorCodes.CONFLICT, 'It is still downloading. Remove it when that is done.');
    speaker.close();
    removeSpeech();
    return parts.view();
  },
  'speech.say': (p, deps) => ({ id: speech(deps).speaker.ticket({ text: String(p.text ?? ''), ...(p.voice ? { voice: p.voice } : {}), ...(p.pace ? { pace: p.pace } : {}) }), rate: SPEECH_RATE }),
  'speech.hear': async (p, deps) => ({ text: await speech(deps).listener.hear(String(p.audio ?? '')) }),
};
