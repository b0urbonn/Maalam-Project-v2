import React, { memo, useId } from 'react';
import type { ColorValue, StyleProp, ViewStyle } from 'react-native';
import Svg, { Circle, Defs, Mask, Path, Rect } from 'react-native-svg';
import {
  PIXEL_ICONS,
  type PixelIconDef,
  type PixelIconName,
  type PixelMaskShape,
} from './pixelIconsData';

export type { PixelIconName };

export interface PixelIconProps {
  name: PixelIconName;
  size?: number;
  color?: ColorValue;
  accessible?: boolean;
  style?: StyleProp<ViewStyle>;
}

/**
 * Compute relative sRGB luminance (0..1) from common CSS/RN color strings.
 * Returns null if the color format cannot be parsed.
 */
function relativeLuminance(color: string): number | null {
  const trimmed = color.trim().toLowerCase();
  let r: number;
  let g: number;
  let b: number;

  if (trimmed === 'white') {
    return 1;
  }
  if (trimmed === 'black') {
    return 0;
  }

  if (trimmed.startsWith('#')) {
    const hex = trimmed.slice(1);
    if (hex.length === 3 || hex.length === 4) {
      r = parseInt(hex[0] + hex[0], 16);
      g = parseInt(hex[1] + hex[1], 16);
      b = parseInt(hex[2] + hex[2], 16);
    } else if (hex.length === 6 || hex.length === 8) {
      r = parseInt(hex.slice(0, 2), 16);
      g = parseInt(hex.slice(2, 4), 16);
      b = parseInt(hex.slice(4, 6), 16);
    } else {
      return null;
    }
  } else {
    const match = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/.exec(trimmed);
    if (!match) return null;
    r = Number(match[1]);
    g = Number(match[2]);
    b = Number(match[3]);
  }

  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return null;

  const linearize = (channel: number) => {
    const c = channel / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };

  return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0721 * linearize(b);
}

/**
 * Light colors (white icons on colored buttons, dark-mode text/accents) punch
 * cutout details out through an SVG luminance mask so the underlying surface
 * shows through with full contrast. Rich/dark colors draw the crisp white
 * tonal highlight directly on top, matching Pixelicons tonal on the web.
 */
function shouldPunchCutouts(color: string): boolean {
  const lum = relativeLuminance(color);
  return lum !== null && lum > 0.32;
}

function renderMaskShape(shape: PixelMaskShape, key: string) {
  if (shape.k === 's') {
    return (
      <Path
        key={key}
        d={shape.d}
        fill="none"
        stroke="#000000"
        strokeWidth={shape.w}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    );
  }
  if (shape.k === 'c') {
    return <Circle key={key} cx={shape.cx} cy={shape.cy} r={shape.r} fill="#000000" />;
  }
  return <Path key={key} d={shape.d} fill="#000000" fillRule="evenodd" />;
}

function renderHighlightCutout(shape: PixelMaskShape, key: string) {
  if (shape.k === 's') {
    return (
      <Path
        key={key}
        d={shape.d}
        fill="none"
        stroke="#FFFFFF"
        strokeOpacity={0.88}
        strokeWidth={shape.w}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    );
  }
  if (shape.k === 'c') {
    return <Circle key={key} cx={shape.cx} cy={shape.cy} r={shape.r} fill="#FFFFFF" />;
  }
  return <Path key={key} d={shape.d} fill="#FFFFFF" fillOpacity={0.82} fillRule="evenodd" />;
}

/**
 * Pixelicons (Tonal style) 24×24 SVG icon component.
 * Renders crisp two-tone solid/translucent vector icons from
 * https://pixelicons.vercel.app/library?style=tonal via react-native-svg.
 */
export const PixelIcon = memo(function PixelIcon({
  name,
  size = 24,
  color = '#111111',
  accessible = false,
  style,
}: PixelIconProps) {
  const rawId = useId();
  const safeId = rawId.replace(/[^a-zA-Z0-9_-]/g, '');
  const def: PixelIconDef = PIXEL_ICONS[name];
  const colorStr = typeof color === 'string' ? color : '#111111';
  const cutouts: readonly PixelMaskShape[] = def.cutouts ?? [];
  const punchCutouts = cutouts.length > 0 && shouldPunchCutouts(colorStr);

  // Collect SVG luminance masks needed by any fill layer.
  const masks: { id: string; shapes: readonly PixelMaskShape[] }[] = [];
  const layerMaskIds = new Map<number, string>();

  // Attach punched cutoutParts to the first primary fill layer (the icon body).
  let primaryCutoutsAttached = false;
  def.layers.forEach((layer, index) => {
    const staticMask: readonly PixelMaskShape[] =
      layer.k === 'f' && layer.m ? layer.m : [];
    const attachCutouts =
      punchCutouts && !primaryCutoutsAttached && layer.k === 'f' && layer.t === 'p';
    if (attachCutouts) primaryCutoutsAttached = true;

    const combined = attachCutouts ? [...staticMask, ...cutouts] : staticMask;
    if (combined.length > 0) {
      const id = `pxm${safeId}_${index}`;
      masks.push({ id, shapes: combined });
      layerMaskIds.set(index, id);
    }
  });

  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      accessible={accessible}
      importantForAccessibility={accessible ? 'auto' : 'no-hide-descendants'}
      style={style}
    >
      {masks.length > 0 && (
        <Defs>
          {masks.map(({ id, shapes }) => (
            <Mask
              key={id}
              id={id}
              maskUnits="userSpaceOnUse"
              x={0}
              y={0}
              width={24}
              height={24}
            >
              <Rect x={0} y={0} width={24} height={24} fill="#FFFFFF" />
              {shapes.map((shape, idx) => renderMaskShape(shape, `${id}_${idx}`))}
            </Mask>
          ))}
        </Defs>
      )}
      {def.layers.map((layer, index) => {
        const opacity = layer.o ?? 1;
        if (layer.k === 'f') {
          const maskId = layerMaskIds.get(index);
          return (
            <Path
              key={`l_${index}`}
              d={layer.d}
              fill={colorStr}
              fillOpacity={opacity}
              fillRule="evenodd"
              mask={maskId ? `url(#${maskId})` : undefined}
            />
          );
        }
        if (layer.k === 's') {
          return (
            <Path
              key={`l_${index}`}
              d={layer.d}
              fill="none"
              stroke={colorStr}
              strokeOpacity={opacity}
              strokeWidth={layer.w}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          );
        }
        return (
          <Circle
            key={`l_${index}`}
            cx={layer.cx}
            cy={layer.cy}
            r={layer.r}
            fill={colorStr}
            fillOpacity={opacity}
          />
        );
      })}
      {!punchCutouts &&
        cutouts.map((shape, index) => renderHighlightCutout(shape, `c_${index}`))}
    </Svg>
  );
});
