import { useEffect, useState } from 'react';
import { hasFrenchVoice, onVoicesChanged } from '../audio/speak';

/** Whether the device has a French voice, kept current as the browser loads its voices (late on Android). */
export function useFrenchVoice(): boolean {
  const [has, setHas] = useState(hasFrenchVoice);
  useEffect(() => {
    const update = () => setHas(hasFrenchVoice());
    update();
    return onVoicesChanged(update);
  }, []);
  return has;
}
