// @ts-check
/**
 * @file Procedural textures drawn on 2D canvases: floors, the soft shadow behind frames, the warm
 * light glow on the wall, the contact shadow under pedestals.
 *
 * Owns: texture painting and the floor texture cache.
 * Must not: build meshes or read app state.
 * Depends on: the global THREE (r128). Floors use Math.random, so each visit looks slightly different.
 */

/**
 * Create a canvas and paint it.
 *
 * @param {number} width Pixels.
 * @param {number} height Pixels.
 * @param {(g: CanvasRenderingContext2D, width: number, height: number) => void} paint Drawing callback.
 * @returns {HTMLCanvasElement} The painted canvas.
 */
export function makeCanvas(width, height, paint) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  paint(/** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d')), width, height);
  return canvas;
}

/**
 * Wrap a canvas as a tiling color texture.
 *
 * @param {HTMLCanvasElement} canvas Source.
 * @returns {any} THREE.CanvasTexture with repeat wrapping and sRGB encoding.
 */
function makeRepeatingTexture(canvas) {
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.encoding = THREE.sRGBEncoding;
  texture.anisotropy = 4;
  return texture;
}

/** @type {Record<string, () => HTMLCanvasElement>} One painter per floor type in layout.FLOOR_TYPES. */
const FLOOR_PAINTERS = {
  // Basket-weave parquet: 8 x 8 blocks of four strips, alternating direction.
  parquet: () =>
    makeCanvas(512, 512, (g) => {
      const colors = ['#c79b6a', '#b88a58', '#d0a574', '#bf9261'];
      for (let i = 0; i < 8; i++) {
        for (let j = 0; j < 8; j++) {
          for (let k = 0; k < 4; k++) {
            g.fillStyle = colors[(i * 3 + j * 5 + k + ((Math.random() * 2) | 0)) % 4];
            const across = (i + j) % 2;
            const x = across ? i * 64 : i * 64 + k * 16;
            const y = across ? j * 64 + k * 16 : j * 64;
            const w = across ? 64 : 16;
            const h = across ? 16 : 64;
            g.fillRect(x, y, w, h);
            g.strokeStyle = '#5a3a1d99';
            g.strokeRect(x, y, w, h);
          }
        }
      }
    }),
  // Dark planks of random length with faint grain lines.
  planks: () =>
    makeCanvas(512, 512, (g) => {
      const colors = ['#6b4a33', '#5e402c', '#76533a', '#664630'];
      for (let row = 0; row < 16; row++) {
        let x = -Math.random() * 200;
        while (x < 512) {
          const length = 140 + Math.random() * 180;
          g.fillStyle = colors[(Math.random() * 4) | 0];
          g.fillRect(x, row * 32, length, 32);
          g.strokeStyle = '#2a180c';
          g.lineWidth = 2;
          g.strokeRect(x, row * 32, length, 32);
          for (let k = 0; k < 5; k++) {
            g.fillStyle = '#00000012';
            g.fillRect(x + Math.random() * length, row * 32 + Math.random() * 30, 20 + Math.random() * 60, 1.5);
          }
          x += length;
        }
      }
    }),
  // Black and white marble tiles with random veins.
  marble: () =>
    makeCanvas(512, 512, (g) => {
      for (let i = 0; i < 2; i++) {
        for (let j = 0; j < 2; j++) {
          g.fillStyle = (i + j) % 2 ? '#3a3a40' : '#ecebe6';
          g.fillRect(i * 256, j * 256, 256, 256);
        }
      }
      g.lineWidth = 1;
      for (let k = 0; k < 50; k++) {
        g.strokeStyle = Math.random() < 0.5 ? '#00000014' : '#ffffff22';
        g.beginPath();
        let x = Math.random() * 512;
        let y = Math.random() * 512;
        g.moveTo(x, y);
        for (let s = 0; s < 6; s++) {
          x += (Math.random() - 0.5) * 90;
          y += (Math.random() - 0.5) * 90;
          g.lineTo(x, y);
        }
        g.stroke();
      }
    }),
  // Gray concrete speckle.
  concrete: () =>
    makeCanvas(256, 256, (g) => {
      g.fillStyle = '#a9a69f';
      g.fillRect(0, 0, 256, 256);
      for (let k = 0; k < 2500; k++) {
        g.fillStyle = Math.random() < 0.5 ? '#00000010' : '#ffffff10';
        g.fillRect(Math.random() * 256, Math.random() * 256, 2 + Math.random() * 3, 2 + Math.random() * 3);
      }
    }),
};

/** Size of one texture repeat on the floor, meters. Concrete is coarser so it is stretched more. */
export const FLOOR_TILE_SIZE_M = { parquet: 2, planks: 2, marble: 2, concrete: 4 };
/** Material roughness per floor: marble is shiny, concrete is matte. */
export const FLOOR_ROUGHNESS = { parquet: 0.55, planks: 0.45, marble: 0.25, concrete: 0.7 };

/** @type {Record<string, any>} Painted floor textures, one per type, shared by all rooms. */
const floorTextureCache = {};

/**
 * The shared texture for a floor type, painted on first use. Callers clone it to set their own repeat.
 *
 * @param {string} floorType One of FLOOR_TYPES.
 * @returns {any} THREE.CanvasTexture.
 */
export function getFloorTexture(floorType) {
  return (
    floorTextureCache[floorType] || (floorTextureCache[floorType] = makeRepeatingTexture(FLOOR_PAINTERS[floorType]()))
  );
}

/** Soft dark square, drawn slightly below and behind every frame (medium and high quality). */
export const frameShadowTexture = new THREE.CanvasTexture(
  makeCanvas(128, 128, (g) => {
    g.fillStyle = '#000';
    // 26 nested squares at low alpha build a blurred edge without a blur filter.
    for (let i = 0; i < 26; i++) {
      g.globalAlpha = 0.045;
      g.fillRect(18 + i, 18 + i, 92 - 2 * i, 92 - 2 * i);
    }
  }),
);

/** Warm radial glow on the wall above each frame, faking a picture light. */
export const wallGlowTexture = new THREE.CanvasTexture(
  makeCanvas(128, 128, (g) => {
    const gradient = g.createRadialGradient(64, 64, 2, 64, 64, 63);
    gradient.addColorStop(0, 'rgba(255,238,205,.8)');
    gradient.addColorStop(0.45, 'rgba(255,228,185,.28)');
    gradient.addColorStop(1, 'rgba(255,220,170,0)');
    g.fillStyle = gradient;
    g.fillRect(0, 0, 128, 128);
  }),
);

/** Dark radial blot under each pedestal, a cheap contact shadow. */
export const pedestalShadowTexture = new THREE.CanvasTexture(
  makeCanvas(128, 128, (g) => {
    const gradient = g.createRadialGradient(64, 64, 4, 64, 64, 62);
    gradient.addColorStop(0, 'rgba(0,0,0,.7)');
    gradient.addColorStop(0.4, 'rgba(0,0,0,.4)');
    gradient.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gradient;
    g.fillRect(0, 0, 128, 128);
  }),
);
