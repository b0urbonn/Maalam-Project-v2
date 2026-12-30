import { useIsFocused } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { parseProcess, type DetectionProcess } from '@/detection/process';
import { getLiveProcess } from '@/monitor/native';

/** The newest live check, refreshed while the screen is open. */
export function useLiveProcess(): DetectionProcess | null {
  const focused = useIsFocused();
  const [json, setJson] = useState(getLiveProcess);
  useEffect(() => {
    if (!focused) return;
    const timer = setInterval(() => setJson(getLiveProcess()), 500);
    return () => clearInterval(timer);
  }, [focused]);
  return useMemo(() => parseProcess(json), [json]);
}
