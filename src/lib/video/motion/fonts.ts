import path from 'path';
import { GlobalFonts } from '@napi-rs/canvas';

/**
 * Font registration — Anton (condensed display, the "ad headline" voice) +
 * Poppins (body). Both ship as .ttf via npm (traced into the lambda by
 * next.config outputFileTracingIncludes); DejaVuSans is the guaranteed floor.
 */

let registered = false;
export let displayFamily = 'Anton';
export let bodyFamily = 'Poppins';

const CANDIDATES: Array<[string, string]> = [
  [path.join(process.cwd(), 'node_modules/@expo-google-fonts/anton/400Regular/Anton_400Regular.ttf'), 'Anton'],
  [path.join(process.cwd(), 'node_modules/@expo-google-fonts/poppins/400Regular/Poppins_400Regular.ttf'), 'Poppins'],
  [path.join(process.cwd(), 'node_modules/@expo-google-fonts/poppins/500Medium/Poppins_500Medium.ttf'), 'Poppins'],
  [path.join(process.cwd(), 'node_modules/@expo-google-fonts/poppins/600SemiBold/Poppins_600SemiBold.ttf'), 'Poppins'],
  [path.join(process.cwd(), 'node_modules/@expo-google-fonts/poppins/700Bold/Poppins_700Bold.ttf'), 'Poppins'],
  [path.join(process.cwd(), 'src/lib/fonts/DejaVuSans.ttf'), 'DejaVuSans'],
];

export function registerMotionFonts(): void {
  if (registered) return;
  registered = true;
  let hasAnton = false;
  let hasPoppins = false;
  for (const [p, family] of CANDIDATES) {
    try {
      GlobalFonts.registerFromPath(p, family);
      if (family === 'Anton') hasAnton = true;
      if (family === 'Poppins') hasPoppins = true;
    } catch {
      /* keep floor fonts */
    }
  }
  displayFamily = hasAnton ? 'Anton' : hasPoppins ? 'Poppins' : 'DejaVuSans';
  bodyFamily = hasPoppins ? 'Poppins' : 'DejaVuSans';
}

export function displayFont(size: number): string {
  return `${size}px ${displayFamily}`;
}
export function bodyFont(size: number, weight = 500): string {
  return `${weight} ${size}px ${bodyFamily}`;
}
