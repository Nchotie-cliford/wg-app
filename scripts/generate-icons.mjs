import sharp from "sharp";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const publicDir = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "public"
);
mkdirSync(publicDir, { recursive: true });

const svg = `
<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <rect width="512" height="512" rx="110" fill="#FF6B6B"/>
  <rect x="24" y="24" width="464" height="464" rx="92" fill="none" stroke="#2D2A26" stroke-width="16"/>
  <g transform="translate(256 266)">
    <polygon points="-160,-10 0,-150 160,-10 160,150 70,150 70,30 -70,30 -70,150 -160,150"
      fill="#FFF8EC" stroke="#2D2A26" stroke-width="18" stroke-linejoin="round"/>
    <rect x="-30" y="30" width="60" height="120" fill="#4ECDC4" stroke="#2D2A26" stroke-width="14"/>
  </g>
</svg>`;

// Full-bleed variant: no transparent corners and no border ring, with the house
// scaled into the central 80% "safe zone". Android crops maskable icons to its
// own shape (circle, squircle...), and iOS rounds apple-touch-icons itself and
// fills transparent pixels with black, so both need an edge-to-edge square.
const fullBleedSvg = `
<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <rect width="512" height="512" fill="#FF6B6B"/>
  <g transform="translate(256 266) scale(0.78)">
    <polygon points="-160,-10 0,-150 160,-10 160,150 70,150 70,30 -70,30 -70,150 -160,150"
      fill="#FFF8EC" stroke="#2D2A26" stroke-width="18" stroke-linejoin="round"/>
    <rect x="-30" y="30" width="60" height="120" fill="#4ECDC4" stroke="#2D2A26" stroke-width="14"/>
  </g>
</svg>`;

// Android status-bar badge: a single-colour silhouette on transparent (Android
// ignores colour and uses only the alpha channel).
const badgeSvg = `
<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 512 512">
  <path fill="#FFFFFF" fill-rule="evenodd"
    d="M256 56 L470 246 L470 460 L42 460 L42 246 Z M206 300 L206 460 L306 460 L306 300 Z"/>
</svg>`;

const targets = [
  { file: "icon-192.png", size: 192, src: svg },
  { file: "icon-512.png", size: 512, src: svg },
  { file: "icon-maskable-192.png", size: 192, src: fullBleedSvg },
  { file: "icon-maskable-512.png", size: 512, src: fullBleedSvg },
  { file: "apple-touch-icon.png", size: 180, src: fullBleedSvg },
  { file: "badge-96.png", size: 96, src: badgeSvg },
];

for (const { file, size, src } of targets) {
  await sharp(Buffer.from(src))
    .resize(size, size)
    .png()
    .toFile(path.join(publicDir, file));
  console.log(`wrote ${file}`);
}
