import { svg, type SVGTemplateResult } from "lit";

/**
 * Small colour weather icons (64x64) for met-eireann-live-card's day row.
 * Built from a few shapes: sun, moon, cloud, drops, flakes, bolt, fog lines.
 */

const SUN = "#ffc83d";
const MOON = "#f2e3a0";
const CLOUD = "#e9eef5";
const CLOUD_DARK = "#9aa6b6";
const RAIN = "#4aa8ff";
const SNOW = "#d6ecff";
const BOLT = "#ffd23f";

const CLOUD_PATH = "M18 48h28a11 11 0 0 0 1-22a15 15 0 0 0-28-4a10 10 0 0 0-1 26z";

function sun(cx: number, cy: number, r: number): SVGTemplateResult {
  const rays = Array.from({ length: 8 }, (_v, i) => {
    const a = (i * Math.PI) / 4;
    const x1 = cx + Math.cos(a) * (r + 3);
    const y1 = cy + Math.sin(a) * (r + 3);
    const x2 = cx + Math.cos(a) * (r + 7);
    const y2 = cy + Math.sin(a) * (r + 7);
    return svg`<line x1=${x1} y1=${y1} x2=${x2} y2=${y2} stroke=${SUN} stroke-width="3" stroke-linecap="round" />`;
  });
  return svg`<g>${rays}<circle cx=${cx} cy=${cy} r=${r} fill=${SUN} /></g>`;
}

function moon(cx: number, cy: number, r: number): SVGTemplateResult {
  // Crescent: a disc with a second disc cut out (even-odd path).
  const o = r * 0.55;
  return svg`<path fill=${MOON} fill-rule="evenodd" d="M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z M${cx - r + o} ${cy - o}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z" />`;
}

function cloud(dx = 0, dy = 0, scale = 1, color = CLOUD): SVGTemplateResult {
  return svg`<path d=${CLOUD_PATH} fill=${color} transform="translate(${dx} ${dy}) scale(${scale})" />`;
}

function drops(n: number): SVGTemplateResult {
  const xs = n === 2 ? [26, 38] : n === 3 ? [22, 32, 42] : [20, 28, 36, 44];
  return svg`${xs.map(
    (x) =>
      svg`<line x1=${x} y1="52" x2=${x - 3} y2="60" stroke=${RAIN} stroke-width="3" stroke-linecap="round" />`,
  )}`;
}

function flakes(): SVGTemplateResult {
  return svg`${[24, 34, 44].map((x, i) => svg`<circle cx=${x} cy=${i === 1 ? 58 : 55} r="2.6" fill=${SNOW} />`)}`;
}

function bolt(): SVGTemplateResult {
  return svg`<path d="M34 44l-7 11h6l-3 9 10-13h-6l4-7z" fill=${BOLT} />`;
}

function fogLines(): SVGTemplateResult {
  return svg`${[52, 58].map(
    (y) =>
      svg`<line x1="14" y1=${y} x2="50" y2=${y} stroke=${CLOUD_DARK} stroke-width="3" stroke-linecap="round" />`,
  )}`;
}

function windLines(): SVGTemplateResult {
  return svg`<g fill="none" stroke=${CLOUD} stroke-width="3.5" stroke-linecap="round">
    <path d="M10 26h30a7 7 0 1 0-7-7" />
    <path d="M10 36h40a7 7 0 1 1-7 7" />
    <path d="M10 46h20" />
  </g>`;
}

/** Colour icon for a HA weather condition. Rain/snow clouds sit higher so the drops fit. */
export function weatherSvg(condition: string | undefined, night = false): SVGTemplateResult {
  const body = (() => {
    switch (condition) {
      case "sunny":
        return night ? moon(32, 32, 14) : sun(32, 32, 12);
      case "clear-night":
        return moon(32, 32, 14);
      case "partlycloudy":
        return svg`${night ? moon(24, 22, 10) : sun(24, 22, 9)}${cloud(4, 4, 0.95)}`;
      case "cloudy":
        return svg`${cloud(-6, -8, 0.85, CLOUD_DARK)}${cloud(4, 2, 0.95)}`;
      case "fog":
        return svg`${cloud(0, -6, 1, CLOUD_DARK)}${fogLines()}`;
      case "rainy":
        return svg`${cloud(0, -8, 1, CLOUD_DARK)}${drops(3)}`;
      case "pouring":
        return svg`${cloud(0, -8, 1, CLOUD_DARK)}${drops(4)}`;
      case "snowy":
        return svg`${cloud(0, -8)}${flakes()}`;
      case "snowy-rainy":
        return svg`${cloud(0, -8, 1, CLOUD_DARK)}${drops(2)}${flakes()}`;
      case "hail":
        return svg`${cloud(0, -8, 1, CLOUD_DARK)}${flakes()}`;
      case "lightning":
        return svg`${cloud(0, -8, 1, CLOUD_DARK)}${bolt()}`;
      case "lightning-rainy":
        return svg`${cloud(0, -8, 1, CLOUD_DARK)}${bolt()}${drops(2)}`;
      case "windy":
      case "windy-variant":
        return windLines();
      default:
        return svg`${cloud(0, 0, 1, CLOUD_DARK)}`;
    }
  })();
  return svg`<svg viewBox="0 0 64 64" class="wx-svg" aria-hidden="true">${body}</svg>`;
}
