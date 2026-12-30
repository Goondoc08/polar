import { useEffect, useState } from 'react';
import { hasFrenchVoice, onVoicesChanged, voiceWaitLeft } from '../audio/speak';

/** Whether the device has a French voice, kept current as the browser loads its voices (late on Android). */
export function useFrenchVoice(): boolean {
  return useFrenchVoiceStatus() === 'yes';
}

export type VoiceStatus = 'yes' | 'waiting' | 'no';

const read = (): VoiceStatus => (hasFrenchVoice() ? 'yes' : voiceWaitLeft() > 0 ? 'waiting' : 'no');

/** The same, telling "none" from "not loaded yet": a dictation must not show its sentence too early. */
export function useFrenchVoiceStatus(): VoiceStatus {
  const [status, setStatus] = useState(read);
  useEffect(() => {
    const update = () => setStatus(read());
    update();
    const timer = setTimeout(update, voiceWaitLeft() + 20);
    const off = onVoicesChanged(update);
    return () => {
      clearTimeout(timer);
      off();
    };
  }, []);
  return status;
}
