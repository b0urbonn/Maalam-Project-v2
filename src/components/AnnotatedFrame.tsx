import React, { useEffect, useState } from 'react';
import { Image, type ImageStyle, type StyleProp } from 'react-native';
import { annotateDetectedRegions, type MonitorFinding } from '@/monitor/native';

/**
 * Shows the captured frame with OpenCV highlight boxes drawn around each
 * finding's region. Falls back to the plain image when no regions exist or
 * annotation is unavailable.
 */
export function AnnotatedFrame({
  uri,
  findings,
  style,
}: {
  uri: string;
  findings: MonitorFinding[];
  style?: StyleProp<ImageStyle>;
}) {
  const regionsKey = `${uri}|${findings
    .map((f) => (f.region ? `${f.region.x},${f.region.y},${f.region.width},${f.region.height}` : ''))
    .join('|')}`;
  const [annotated, setAnnotated] = useState<{ key: string; uri: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    const regions = findings
      .map((f) => f.region)
      .filter((r): r is NonNullable<typeof r> => Boolean(r))
      .slice(0, 4);
    if (!uri.startsWith('file://') || !regions.length) return;
    annotateDetectedRegions(uri, regions)
      .then((u) => {
        if (!cancelled && u) setAnnotated({ key: regionsKey, uri: u });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // regionsKey captures uri + region changes; findings identity is unstable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [regionsKey]);

  return (
    <Image
      source={{ uri: annotated?.key === regionsKey ? annotated.uri : uri }}
      style={style}
      resizeMode="contain"
    />
  );
}
