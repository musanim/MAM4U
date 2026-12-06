// colors.js -- port of ColorManager.cpp / AdobeColors.h.
// MAM's "HSL" goes through Adobe's conversion, which is really HSV: L is the value
// (brightest component), S scales the smallest. We keep that, so .mamx colors match.

export function hslToRgb({ h, s, l }) {
  const R = Math.round;
  const max = R(l * 255);
  const min = R((1 - s) * l * 255);
  const q = (max - min) / 255;
  let r, g, b, mid;
  if (h >= 0 && h <= 1/6)      { mid = R((h - 0) * q * 1530 + min);     [r, g, b] = [max, mid, min]; }
  else if (h <= 1/3)           { mid = R(-(h - 1/6) * q * 1530 + max);  [r, g, b] = [mid, max, min]; }
  else if (h <= 0.5)           { mid = R((h - 1/3) * q * 1530 + min);   [r, g, b] = [min, max, mid]; }
  else if (h <= 2/3)           { mid = R(-(h - 0.5) * q * 1530 + max);  [r, g, b] = [min, mid, max]; }
  else if (h <= 5/6)           { mid = R((h - 2/3) * q * 1530 + min);   [r, g, b] = [mid, min, max]; }
  else if (h <= 1)             { mid = R(-(h - 5/6) * q * 1530 + max);  [r, g, b] = [max, min, mid]; }
  else                         { [r, g, b] = [0, 0, 0]; }
  const c = v => Math.max(0, Math.min(255, v));
  return [c(r), c(g), c(b)];
}
export const css = rgb => `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
export const hslCss = hsl => css(hslToRgb(hsl));

export function rgbToHsl([r, g, b]) {   // inverse of the above (HSV)
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let h = 0;
  if (d > 0) {
    if (max === r) h = ((g - b) / d) / 6;
    else if (max === g) h = ((b - r) / d + 2) / 6;
    else h = ((r - g) / d + 4) / 6;
    if (h < 0) h += 1;
  }
  return { h, s: max === 0 ? 0 : d / max, l: max };
}
export const hexToRgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
export const rgbToHex = rgb => '#' + rgb.map(v => v.toString(16).padStart(2, '0')).join('');

// pitch -> position on the circle of fifths, relative to the tonic (0 = tonic, 1 = dominant ...)
const FIFTH = [0, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10, 5];
export const pitchToTonicClass = (pitch, tonic) => FIFTH[((pitch - tonic) % 12 + 12) % 12];

export const makeOnFromOff = off => ({ h: off.h, s: (off.s + 1) / 2, l: (off.l + 1) / 2 });

export class ColorScheme {
  constructor() {
    this.mode = 'part';       // 'part' | 'pitchClass'
    this.tonic = 0;           // pitch class, C = 0
    this.background = { h: 0, s: 0, l: 0 };
    this.inverted = false;
    this.partOff = []; this.partOn = [];
    this.setBrightness(0);
  }

  // The 12 harmonic (pitch-class) colours. brightness 0 = the 2006 player's (not sounding
  // V 0.4, sounding V 0.7 -- dim on a black background); 0 -> 1 raises the values to 0.8 and 1.0
  // (hue and saturation unchanged). Value can't go past 1, so 1 -> 2 brightens by paling instead:
  // not sounding V 1.0, S 0.9 -> 0.7; sounding S 0.5 -> 0.25 (nearly white). Sounding notes stay
  // the paler, brighter ones throughout.
  setBrightness(b) {
    this.brightness = b;
    const lo = Math.min(1, b), hi = Math.max(0, b - 1);
    this.harmOff = []; this.harmOn = []; this.harmBaseOff = []; this.harmBaseOn = [];
    for (let i = 0; i < 12; ++i) {
      let h = i / 12 + 2 / 3; if (h >= 1) h -= 1;     // tonic is blue
      this.harmOff.push({ h, s: 0.9 - 0.2 * hi, l: 0.4 + 0.4 * lo + 0.2 * hi });
      this.harmOn.push({ h, s: 0.5 - 0.25 * hi, l: 0.7 + 0.3 * lo });
      this.harmBaseOff.push({ h, s: 0.9, l: 0.4 }); this.harmBaseOn.push({ h, s: 0.5, l: 0.7 });   // brightness 0
    }
    this.cache();
  }

  // Brightness for every colour except the pitch-class palette above (which keeps its own tuned
  // rule): part colours, interval lines, greys, and colours displays compute (WHEEL's rings,
  // LATTICE's fading nodes, SHAPES, YARN's ageing notes). 0 leaves a colour as the 2006 player
  // drew it. 0 -> 1 raises value along a curve (V^(1/2.5) at 1), so darker colours stay darker
  // than lighter ones -- sounding vs not sounding stays visible. 1 -> 2 carries on and also pales
  // toward white (saturation halved at 2). Applied before inversion.
  bright({ h, s, l }) {
    const b = this.brightness;
    if (!b) return { h, s, l };
    const lo = Math.min(1, b), hi = Math.max(0, b - 1);
    return { h, s: s * (1 - 0.5 * hi), l: Math.pow(Math.max(0, l), 1 / (1 + 1.5 * lo + 1.5 * hi)) };
  }
  brightCss(hsl) { return hslCss(this.bright(hsl)); }
  brightGrey(l) { return this.bright({ h: 0, s: 0, l }).l; }
  intervalCss(fromClass, toClass) { return this.intervalCssList[((toClass - fromClass) % 12 + 12) % 12]; }

  // ColorManager::calcDefaultPartColors -- parts with notes get evenly spaced hues
  setDefaultPartColors(parts) {
    const active = parts.filter(p => p.noteCount > 0).length;
    let k = 0;
    this.partOff = []; this.partOn = [];
    for (const p of parts) {
      if (p.noteCount > 0) {
        const h = (k + 0.5) / active;
        this.partOff.push({ h, s: 0.3, l: 0.5 });
        this.partOn.push({ h, s: 0.5, l: 0.9 });
        ++k;
      } else {
        this.partOff.push({ h: 0, s: 0, l: 100 / 255 });
        this.partOn.push({ h: 0, s: 0, l: 1 });
      }
    }
    this.cache();
  }

  applyMamxSettings(st, parts) {
    this.setDefaultPartColors(parts);
    if (st.partColors) st.partColors.forEach((c, i) => {
      if (c && i < this.partOff.length && parts[i].noteCount > 0) { this.partOff[i] = c.off; this.partOn[i] = c.on; }
    });
    if (st.colorMode) this.mode = st.colorMode;
    if (st.tonic !== undefined) this.tonic = st.tonic;
    if (st.background) this.background = st.background;
    this.cache();
  }

  setPartOff(i, off) { this.partOff[i] = off; this.partOn[i] = makeOnFromOff(off); this.cache(); }

  cache() {
    const inv = this.inverted;
    const pick = (off, on) => inv ? [on, off] : [off, on];
    this.partOffCss = []; this.partOnCss = [];
    this.partOff.forEach((off, i) => {
      const [a, b] = pick(off, this.partOn[i]);
      this.partOffCss[i] = this.brightCss(a); this.partOnCss[i] = this.brightCss(b);
    });
    this.harmOffCss = []; this.harmOnCss = [];
    this.harmOff.forEach((off, i) => {
      const [a, b] = pick(off, this.harmOn[i]);
      this.harmOffCss[i] = hslCss(a); this.harmOnCss[i] = hslCss(b);
    });
    const bg = { ...this.background }, fg = { h: 0, s: 0, l: 1 };
    if (inv) { bg.l = 1 - bg.l; fg.l = 0; }
    this.backgroundCss = hslCss(bg);
    this.foregroundCss = hslCss(fg);
    this.greyCss = this.brightCss({ h: 0, s: 0, l: 100 / 255 });   // rgb(100,100,100) at brightness 0
    this.intervalCssList = INTERVAL_HSL.map(c => this.brightCss(c));
  }

  noteCss(note, sounding) {
    if (this.mode === 'pitchClass') {
      const c = pitchToTonicClass(note.pitch, this.tonic);
      return sounding ? this.harmOnCss[c] : this.harmOffCss[c];
    }
    return (sounding ? this.partOnCss[note.part] : this.partOffCss[note.part]) || (sounding ? this.foregroundCss : this.greyCss);
  }

  // ColorManager::colorHsl -- the note's HSL before inversion and brightness, for displays
  // (SHAPES) that set their own lightness and then apply bright().
  noteHsl(note, sounding) {
    if (this.mode === 'pitchClass') {
      const c = pitchToTonicClass(note.pitch, this.tonic);
      return sounding ? this.harmBaseOn[c] : this.harmBaseOff[c];
    }
    return (sounding ? this.partOn[note.part] : this.partOff[note.part]) || { h: 0, s: 0, l: sounding ? 1 : 100 / 255 };
  }
}

// intervalColor() in MainWindowPaint.cpp: colour of the line joining two sounding notes, by
// their distance on the circle of fifths (tonic classes). Used by YARN, DYAD, V12 through
// ColorScheme.intervalCss, which applies brightness.
const INTERVAL_HSL = (() => {
  const blue = [0, 0, 255], green = [0, 150, 0], magenta = [255, 0, 255],
        yellow = [255, 255, 0], red = [255, 0, 0];
  // index = fifths apart: P1, P5, M2, M6, M3, M7, TT, m2, m6, m3, m7, P4
  return [blue, blue, magenta, green, green, yellow, red, yellow, green, green, magenta, blue].map(rgbToHsl);
})();
