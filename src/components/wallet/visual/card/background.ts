// The card background in WebGL2. The layer itself is not tilted: the shader
// draws the card straight from its projected corners, with the perspective
// divide — the highlight and the brushing lie on it as on a real surface.
// Between the face and the back there is a stack of slices: they make up the
// edge seen under a tilt.
//
// The face is the material of the iOS card (WalletCardBackground.metal): deep
// blue metal turned on a lathe, in linear light, with a studio light reflected
// in a wedge through the centre that turns with the tilt, stars in soft light
// inside it, and the colour saturated as the card is put on screen. The light
// does not follow the device's turn as on iOS: no gyroscope here.

import {createProgram, uniformLocations, getWebGL2Context, loseContext, UniformMap} from '@components/wallet/visual/gl';
import {starsCanvas, noiseData, qrCanvas} from '@components/wallet/visual/card/textures';
import {CHIP_BOX, DESIGN} from '@components/wallet/visual/card/layout';
import {Vec2, Vec4} from '@components/wallet/visual/math';

const VERTEX = /* glsl */`#version 300 es
precision highp float;
uniform vec4 u_front[4];   // face corners: bottom-left, bottom-right, top-left, top-right
uniform vec4 u_back[4];
uniform int u_slices;
uniform bool u_edge;       // the edge's slices, a ring of ten vertices each; or else the face, four
uniform vec2 u_size;       // the card in design points
uniform vec4 u_aa;         // layer pixels, card pixels
out vec2 v_uv;
out float v_layer;

const vec2 UVS[4] = vec2[4](vec2(0, 1), vec2(1, 1), vec2(0, 0), vec2(1, 0));
const vec2 DIRS[4] = vec2[4](vec2(-1, -1), vec2(1, -1), vec2(-1, 1), vec2(1, 1));
// A slice's ring: its corners round the card, closed — top-left, top-right, bottom-right, bottom-left, top-left.
const int RING[5] = int[5](2, 3, 1, 0, 2);
// How far into the card a slice's ring reaches: the fragment shader keeps 9 points of it, all a tilt can show.
const float RING_WIDTH = 10.0;

void main() {
  float depth = u_edge ? float(gl_InstanceID) / float(max(u_slices - 1, 1)) : 1.0;
  vec4 corners[4];
  for (int i = 0; i < 4; i++) corners[i] = mix(u_back[i], u_front[i], depth);
  int id = u_edge ? RING[gl_VertexID / 2] : gl_VertexID;
  vec2 uv = UVS[id];
  if (u_edge && gl_VertexID % 2 == 1) {
    // * the ring's inner side: the card's plane is projected linearly in clip space, so its point is the corners' blend
    uv += sign(0.5 - uv) * RING_WIDTH / u_size;
    gl_Position = corners[2] + uv.x * (corners[3] - corners[2]) + uv.y * (corners[0] - corners[2]);
  } else {
    // A quad slightly wider than the card — the shader antialiases the edge itself.
    const float inset = 2.0;
    vec4 p = corners[id];
    vec2 ndc = p.xy / p.w + DIRS[id] * inset * 2.0 / max(u_aa.xy, vec2(1));
    gl_Position = vec4(ndc * p.w, 0, p.w);
    uv += vec2(DIRS[id].x, -DIRS[id].y) * inset / max(u_aa.zw, vec2(1));
  }
  v_uv = uv;
  v_layer = u_edge ? depth : 2.0;
}`;

const FRAGMENT = /* glsl */`#version 300 es
precision highp float;
uniform float u_time;
uniform vec2 u_highlightTilt;  // nod, turn — with the gyroscope and the idle sway
uniform vec2 u_surfaceTilt;    // nod, turn — without the idle sway
uniform vec2 u_size;           // the card in design points
uniform sampler2D u_stars;
uniform sampler2D u_noise;
uniform sampler2D u_qr;
uniform vec2 u_lensCenter;
uniform float u_lensStrength;
uniform float u_lensSpin;
uniform int u_lensCount;
uniform vec2 u_chip;       // the QR chip's alpha and blur: it fades with the card's details as the card folds
uniform float u_chipX;     // the left edge of the chip's box: at the inline end, mirrored right to left with the card's text
uniform vec2 u_hull[48];
in vec2 v_uv;
in float v_layer;
out vec4 fragColor;

#define PI 3.14159265358979
const float RADIUS = 20.0;
// The QR chip's box: its size, which is iOS's chip in its own points, and its top on the card.
const vec2 CHIP_SIZE = vec2(${CHIP_BOX.width.toFixed(1)}, ${CHIP_BOX.height.toFixed(1)});
const float CHIP_Y = ${CHIP_BOX.y.toFixed(1)};

float roundRect(vec2 p, vec2 halfSize, float r) {
  vec2 q = abs(p) - (halfSize - r);
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}
vec2 roundRectNormal(vec2 p, vec2 halfSize, float r) {
  vec2 q = abs(p) - (halfSize - r);
  vec2 n = (q.x > 0.0 && q.y > 0.0) ? normalize(q) : (q.x > q.y ? vec2(1, 0) : vec2(0, 1));
  return n * vec2(p.x < 0.0 ? -1.0 : 1.0, p.y < 0.0 ? -1.0 : 1.0);
}
float hash(float v) { return fract(sin(v * 127.1) * 43758.5453); }
vec3 linearToSrgb(vec3 v) {
  v = max(v, vec3(0));
  return mix(1.055 * pow(v, vec3(1.0 / 2.4)) - 0.055, v * 12.92, lessThanEqual(v, vec3(0.0031308)));
}
// The card's colour is saturated as it is put on screen (iOS walletCardApplySaturation).
vec3 saturated(vec3 v) {
  float luminance = dot(v, vec3(0.2126, 0.7152, 0.0722));
  return clamp(mix(vec3(luminance), v, 1.6), 0.0, 1.0);
}

// The lens of the grown gem: inside its silhouette the metal is magnified and broken
// into facets that run with the gem's rotation. Maps a card point.
vec2 lensPoint(vec2 position) {
  int n = u_lensCount;
  if (n < 3 || u_lensStrength <= 0.001) return position;
  bool inside = false;
  float best = 1e9;
  float radius = 0.0;
  for (int i = 0, j = n - 1; i < 48; j = i++) {
    if (i >= n) break;
    vec2 a = u_hull[i], b = u_hull[j];
    if (((a.y > position.y) != (b.y > position.y)) &&
        (position.x < (b.x - a.x) * (position.y - a.y) / (b.y - a.y) + a.x)) inside = !inside;
    vec2 e = b - a;
    float h = clamp(dot(position - a, e) / max(dot(e, e), 1e-4), 0.0, 1.0);
    best = min(best, distance(position, a + e * h));
    radius = max(radius, distance(a, u_lensCenter));
  }
  if (!inside) return position;
  float edge = smoothstep(0.0, 4.0, best) * u_lensStrength;
  vec2 d = position - u_lensCenter;
  vec2 q = d / max(radius, 1.0);
  float u = (asin(clamp(q.x, -0.999, 0.999)) - u_lensSpin) / (PI / 4.0);
  float wave = sin(PI * u);
  float prism = sign(wave) * pow(abs(wave), 0.6);
  float crown = 1.0 - smoothstep(-0.25, 0.05, q.y);
  vec2 bend = vec2(prism * 0.12, mix(-0.08 * q.y, 0.09, crown)) * radius;
  float zoom = mix(0.84, 0.72, crown * (1.0 - smoothstep(0.2, 0.6, abs(q.x))));
  return u_lensCenter + d * mix(1.0, zoom, edge) + bend * edge;
}

// A soft falloff of light: 1 at the middle, 1/e a unit off it.
float bell(float x) { return exp(-x * x); }

// How much of a pixel a shape covers, from its signed distance and the antialiasing width.
float inside(float d, float aa) { return 1.0 - smoothstep(-aa, aa, d); }

vec3 softLightWhite(vec3 b) {
  return mix(sqrt(b), ((16.0 * b - 12.0) * b + 4.0) * b, lessThanEqual(b, vec3(0.25)));
}

// The QR chip of the iOS card, in its 50×38 points (cp: its top-left corner at 268.5, 82, as in the iOS shader):
// light brushed metal under a sky that follows the tilt, a glint sliding over it, a chamfer, a blue rim, the icon
// pressed in, and a faint socket around it. Premultiplied, in sRGB. The blur (points) softens it as the card folds.
vec4 qrChip(vec2 cp, vec2 surface, float blur) {
  const vec2 center = vec2(293.5, 101.0);
  const vec2 chipHalf = vec2(25.0, 19.0);
  const float radius = 9.0;
  vec2 local = cp - center;
  float d = roundRect(local, chipHalf, radius);
  float aa = max(0.6 * fwidth(d), 0.001) + blur;
  float socket = (1.0 - smoothstep(0.0, 1.2 + blur, d)) * 0.10;
  if (d >= 2.0 + blur) return vec4(0.0, 0.0, 0.0, socket);

  vec2 q = local / chipHalf;
  float horizon = 0.10 + 0.55 * surface.y - 0.18 * surface.x;
  float sky = 1.0 - smoothstep(horizon - 0.55, horizon + 0.85, q.y + 0.18 * q.x);
  vec3 metal = mix(vec3(0.66, 0.78, 0.93), vec3(0.955, 0.975, 1.0), sky);
  float brush = texture(u_noise, cp * vec2(0.012, 1.4)).r;
  float brushFine = texture(u_noise, cp * vec2(0.03, 3.1)).r;
  float grain = (brush - 0.5) * 0.020 + (brushFine - 0.5) * 0.014;
  metal *= 1.0 + grain;

  float slide = 0.10 + 0.95 * surface.x - 0.55 * surface.y + 0.12 * sin(u_time * 0.45);
  float across = dot(q, normalize(vec2(1.0, -0.45)));
  float soft = bell((across - slide) / 0.55);
  float sharp = bell((across - slide) / 0.10);
  metal = mix(metal, vec3(1), soft * 0.22 + sharp * (0.30 + grain * 6.0));

  float inner = roundRect(local, chipHalf - 1.0, radius - 1.0);
  vec2 n = roundRectNormal(local, chipHalf - 1.0, radius - 1.0);
  vec2 light = normalize(vec2(-0.55 - 0.7 * surface.x, -0.85 + 0.6 * surface.y));
  metal = mix(metal, vec3(0.98, 0.99, 1.0), smoothstep(-5.0, 0.0, inner) * 0.18);
  metal -= smoothstep(-1.3, -0.1, inner) * dot(n, light) * 0.12;
  metal = clamp(metal, 0.0, 1.0);

  // The icon is pressed in: a light lip a point below it, its upper edge in shade.
  vec2 qrUV = (cp - vec2(268.5, 82.0)) / CHIP_SIZE;
  float ink = texture(u_qr, qrUV).a;
  float lip = texture(u_qr, qrUV - vec2(0.0, 1.0 / CHIP_SIZE.y)).a;
  float upper = texture(u_qr, qrUV + vec2(0.0, 0.55 / CHIP_SIZE.y)).a;
  metal = mix(metal, vec3(0.90, 0.93, 0.96), lip * (1.0 - ink));
  vec3 inkColor = vec3(0.459, 0.486, 0.514);
  metal = mix(metal, mix(inkColor * 0.80, inkColor, upper), ink);

  vec3 rim = vec3(0.047, 0.451, 0.835) * (0.92 + 0.16 * dot(n, light));
  vec3 chip = mix(metal, rim, smoothstep(-1.0 - aa, -1.0 + aa, d));
  float cover = inside(d, aa);
  return vec4(chip * cover, cover + socket * (1.0 - cover));
}

void main() {
  vec2 size = u_size;
  vec2 halfSize = size * 0.5;
  vec2 surface = clamp(vec2(u_surfaceTilt.y / 0.30, u_surfaceTilt.x / 0.20), vec2(-1), vec2(1));

  // The edge. A slice is a ring round the card, and only its part outside the face shows.
  if (v_layer < 1.5) {
    float t = v_layer;
    vec2 p = v_uv * size - halfSize;
    float d = roundRect(p, halfSize, RADIUS);
    if (d < -9.0) discard;
    float cover = inside(d, max(0.5 * fwidth(d), 0.001));
    vec2 n = roundRectNormal(p, halfSize, RADIUS);
    // Light from above and slightly left: the top edge is lighter than the bottom.
    float diffuse = 0.5 + 0.5 * dot(n, normalize(vec2(-0.35, -1.0)));
    // The rim is a flat cut of blue metal, darker than the face.
    float lines = 1.0 + (hash(floor(t * 9.0) + 3.1) - 0.5) * 0.05;
    vec3 edge = vec3(0.014, 0.085, 0.40) * (0.62 + 0.62 * diffuse) * lines;
    vec2 along = vec2(-n.y, n.x);
    float run = dot(p, along) / max(halfSize.x, 1.0);
    float streak = bell((run - (surface.x * 0.9 - surface.y * 0.7)) / 0.38);
    edge += vec3(0.30, 0.62, 1.0) * streak * 0.18 * (0.35 + 0.65 * diffuse);
    edge += vec3(0.30, 0.62, 1.0) * step(0.88, t) * (0.18 + 0.40 * diffuse);
    // * saturated as the face is, and calibrated as on iOS
    vec3 color = clamp(saturated(linearToSrgb(edge)) * vec3(1.05933, 0.912212, 0.968627), 0.0, 1.0);
    fragColor = vec4(color * cover, cover);
    return;
  }

  // The card's edge follows the real point, the material — the point through the lens.
  vec2 edgePoint = v_uv * size;
  vec2 P = lensPoint(edgePoint);
  vec2 uv = P / size;

  // Metal turned on a lathe: thin rings from the centre, filtered away where they would shimmer.
  vec2 cardPosition = vec2((uv.x - 0.5) * 2.0, (0.5 - uv.y) * 2.0 * size.y / size.x);
  float radius = length(cardPosition);
  vec2 radial = radius > 0.0001 ? cardPosition / radius : vec2(1, 0);
  vec2 tangent = vec2(-radial.y, radial.x);
  float ringIndex = floor(radius * 117.0);
  float footprint = length(vec2(dFdx(radius), dFdy(radius))) * 0.65;
  float ringFilter = 1.0 - smoothstep(0.35, 1.10, footprint * 180.0);
  float waveFilter = 1.0 - smoothstep(1.15, 3.10, footprint * 560.0);
  float fine = mix(0.5, hash(ringIndex), ringFilter) + 0.35 * sin(radius * 364.0 + hash(ringIndex * 0.37) * 6.2831853) * waveFilter;
  float radialFinish = (fine - 0.5) * 0.025 * smoothstep(0.018, 0.090, radius);

  // The base, in linear light: deep blue, a little lighter towards the bottom right, with the brushing and the grain.
  float colorBlend = smoothstep(0.0, 1.0, 0.30 + uv.y * 0.50 + uv.x * 0.18);
  vec3 color = mix(vec3(0.025, 0.140, 0.885), vec3(0.038, 0.180, 0.955), colorBlend);
  float brushed = texture(u_noise, uv * vec2(1.4, 8.0)).r;
  float medium = texture(u_noise, uv * vec2(4.0, 3.0)).r;
  // * the noise about its middle
  float brushedOff = brushed - 0.5, mediumOff = medium - 0.5, grainOff = texture(u_noise, uv * vec2(19.0, 13.0)).r - 0.5;
  color *= 1.0 + radialFinish * 0.48 + brushedOff * 0.035 + mediumOff * 0.035 + grainOff * 0.018;

  // The studio light: the rings reflect it in a soft wedge through the centre, along the card's diagonal at rest;
  // the tilt turns it by up to a quarter turn.
  vec2 nt = clamp(vec2(u_highlightTilt.y / 0.24, u_highlightTilt.x / 0.17), vec2(-1), vec2(1));
  vec2 rest = normalize(vec2(1.0, -size.y / size.x));
  vec2 restAcross = vec2(-rest.y, rest.x);
  float turn = clamp(dot(-nt, restAcross) / max(abs(restAcross.y), 0.0001), -1.0, 1.0) * PI * 0.5;
  vec2 key = vec2(rest.x * cos(turn) - rest.y * sin(turn), rest.x * sin(turn) + rest.y * cos(turn));
  float alignment = dot(tangent, key);
  float roughness = clamp(0.20 + radialFinish * 0.18 + brushedOff * 0.025 + mediumOff * 0.025, 0.13, 0.30);
  float wedgeWidth = mix(0.30, 0.44, (roughness - 0.13) / 0.17);
  // * a gaussian of the wedge's width for the core, a wider one for the halo
  float core = bell(alignment / (wedgeWidth * sqrt(2.0)));
  float halo = bell(alignment / (wedgeWidth * 1.70 * sqrt(2.0)));
  // * it fades towards the very centre, where the rings converge
  float centre = clamp(radius / 0.275, 0.0, 1.0);
  centre = centre * centre * centre * (centre * (centre * 6.0 - 15.0) + 10.0);
  float lobe = mix(0.72, 1.0, 0.5 + 0.5 * dot(radial, key));
  float reflection = mix(core, halo, 0.42) * mix(0.10, 1.0, centre) * lobe;
  float fibres = smoothstep(0.47, 0.86, brushed) * 0.58 + smoothstep(0.56, 0.91, medium) * 0.42;
  float rings = clamp(0.78 + radialFinish * 2.4 + fibres * 0.28, 0.42, 1.30);
  color += vec3(0.090, 0.565, 0.965) * reflection * rings * 0.32;

  // Stars — white in soft light, only inside the reflection, and slightly deeper than the face; the brightest sparkle.
  vec2 parallax = vec2(clamp(u_surfaceTilt.y / 0.24, -1.0, 1.0), -clamp(u_surfaceTilt.x / 0.17, -1.0, 1.0)) * 4.0 / size;
  vec4 star = texture(u_stars, uv + parallax);
  float twinkle = 0.6 + 0.4 * sin(u_time * 1.7 + star.g * 6.2831853);
  float starAlpha = 0.5 * star.a * (0.72 + 0.28 * colorBlend) * twinkle * smoothstep(0.16, 0.58, reflection);
  color = mix(color, softLightWhite(color), starAlpha);
  vec3 spark = vec3(0.55, 0.8, 1.0) * starAlpha * starAlpha * (0.4 + 0.4 * colorBlend);

  color += grainOff * 0.014;
  // * the lower edge in shade
  color *= 1.0 - 0.14 * smoothstep(0.965, 1.0, uv.y);

  vec2 pc = edgePoint - halfSize;
  float d = roundRect(pc, halfSize, RADIUS);
  // The face's bevel catches light from above and to the left, at rest too: it is what shows the card's thickness
  // while nothing tilts it.
  float band = smoothstep(-1.1, -0.35, d);
  if (band > 0.0) {
    vec2 n = roundRectNormal(pc, halfSize, RADIUS);
    vec2 light = normalize(vec2(-0.45 - 0.9 * surface.x, -0.9 + 0.7 * surface.y));
    color += vec3(0.10, 0.36, 0.85) * band * (0.03 + 0.26 * max(dot(n, light), 0.0));
  }

  vec3 screen = saturated(linearToSrgb(color + spark));

  // The QR chip: its box at the inline end is the iOS chip's whole box, in the same points.
  if (u_chip.x > 0.0) {
    vec4 chip = qrChip(P - vec2(u_chipX, CHIP_Y) + vec2(268.5, 82.0), surface, u_chip.y) * u_chip.x;
    screen = screen * (1.0 - chip.a) + chip.rgb;
  }

  float coverage = inside(d, max(0.5 * fwidth(d), 0.001));
  fragColor = vec4(clamp(screen, 0.0, 1.0) * coverage, coverage);
}`;

/** The lens under the grown gem, in card design units. */
export interface CardLens {
  center: Vec2,
  hull: Vec2[],
  strength: number,
  spin: number
}

/** The face and the back of the card in clip space: bottom-left, bottom-right, top-left, top-right. */
export interface CardSlab {
  front: Vec4[],
  back: Vec4[]
}

export interface CardBackgroundFrame {
  time: number,
  /** Nod, turn — with the gyroscope and the idle sway. */
  highlightTilt: Vec2,
  /** Nod, turn — without the idle sway. */
  surfaceTilt: Vec2,
  slab: CardSlab,
  lens: CardLens,
  /** the QR chip's alpha and blur (design points); fully there when not given */
  chip?: Vec2,
  /** the QR chip's left edge, design points (layout.ts cardChipX) */
  chipX: number
}

export class CardBackground {
  public static padding = 56;
  public static maxSlices = 24;

  public canvas: HTMLCanvasElement;
  public gl: WebGL2RenderingContext;
  private program: WebGLProgram;
  private u: UniformMap;
  private vao: WebGLVertexArrayObject;
  private stars: WebGLTexture;
  private noise: WebGLTexture;
  private qr: WebGLTexture;
  private hull: Float32Array;
  private cardWidth: number;
  private cardHeight: number;
  private pixelRatio: number;

  /** Throws when WebGL2 is unavailable. */
  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const gl = getWebGL2Context(canvas, {alpha: true, premultipliedAlpha: true, antialias: false, depth: false,
      powerPreference: 'high-performance'});
    this.gl = gl;
    try {
      this.setup();
    } catch(error) {
      loseContext(gl);
      throw error;
    }
  }

  private setup() {
    const gl = this.gl;
    this.program = createProgram(gl, VERTEX, FRAGMENT);
    this.u = uniformLocations(gl, this.program);
    this.vao = gl.createVertexArray();

    const texture = (unit: number, upload: () => void, wrap: number) => {
      const t = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, t);
      upload();
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
      return t;
    };
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    this.stars = texture(0, () => gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, starsCanvas()), gl.CLAMP_TO_EDGE);
    const noise = noiseData();
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    this.noise = texture(1, () => gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, noise.size, noise.size, 0, gl.RED, gl.UNSIGNED_BYTE, noise.data), gl.REPEAT);
    this.qr = texture(2, () => gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, qrCanvas()), gl.CLAMP_TO_EDGE);
    this.hull = new Float32Array(96);
  }

  /** A card of `width`×`height` screen points; the layer is wider by the padding. */
  public setSize(width: number, height: number, pixelRatio: number) {
    const pad = CardBackground.padding;
    this.cardWidth = width;
    this.cardHeight = height;
    this.pixelRatio = pixelRatio;
    const w = Math.round((width + pad * 2) * pixelRatio), h = Math.round((height + pad * 2) * pixelRatio);
    if(this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }

  /**
   * How many slices make the edge solid: one per pixel of the largest shift of
   * the back from the face.
   */
  public slices(slab: CardSlab): number {
    let shift = 0;
    for(let i = 0; i < 4; i++) {
      const a = slab.front[i], b = slab.back[i];
      const dx = (a[0] / a[3] - b[0] / b[3]) * 0.5 * this.canvas.width;
      const dy = (a[1] / a[3] - b[1] / b[3]) * 0.5 * this.canvas.height;
      shift = Math.max(shift, Math.hypot(dx, dy));
    }
    if(shift <= 0.35) return 0;
    return Math.min(CardBackground.maxSlices, Math.ceil(shift) + 1);
  }

  public render({time, highlightTilt, surfaceTilt, slab, lens, chip, chipX}: CardBackgroundFrame) {
    const gl = this.gl, u = this.u;
    if(!gl) return;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(this.program);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    const slices = this.slices(slab);
    gl.uniform4fv(u['u_front[0]'], slab.front.flat());
    gl.uniform4fv(u['u_back[0]'], slab.back.flat());
    gl.uniform1i(u.u_slices, slices);
    gl.uniform4f(u.u_aa, this.canvas.width, this.canvas.height,
      this.cardWidth * this.pixelRatio, this.cardHeight * this.pixelRatio);
    gl.uniform1f(u.u_time, time);
    gl.uniform2f(u.u_highlightTilt, highlightTilt[0], highlightTilt[1]);
    gl.uniform2f(u.u_surfaceTilt, surfaceTilt[0], surfaceTilt[1]);
    gl.uniform2f(u.u_size, DESIGN.width, DESIGN.height);
    gl.uniform2f(u.u_chip, chip ? chip[0] : 1, chip ? chip[1] : 0);
    gl.uniform1f(u.u_chipX, chipX);
    gl.uniform1i(u.u_stars, 0);
    gl.uniform1i(u.u_noise, 1);
    gl.uniform1i(u.u_qr, 2);
    if(lens && lens.hull.length > 2 && lens.strength > 0.001) {
      const src = lens.hull, count = Math.min(48, src.length);
      for(let i = 0; i < count; i++) {
        const p = src[Math.floor(i * src.length / count)];
        this.hull[i * 2] = p[0];
        this.hull[i * 2 + 1] = p[1];
      }
      gl.uniform2fv(u['u_hull[0]'], this.hull);
      gl.uniform1i(u.u_lensCount, count);
      gl.uniform2f(u.u_lensCenter, lens.center[0], lens.center[1]);
      gl.uniform1f(u.u_lensStrength, Math.min(1, lens.strength));
      gl.uniform1f(u.u_lensSpin, lens.spin);
    } else {
      gl.uniform1i(u.u_lensCount, 0);
      gl.uniform1f(u.u_lensStrength, 0);
    }
    gl.bindVertexArray(this.vao);
    // Edge slices from the back to the face, each a ring round the card: the middle, which the face covers, is not
    // rasterized at all. The face goes last, on top.
    if(slices) {
      gl.uniform1i(u.u_edge, 1);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 10, slices);
    }
    gl.uniform1i(u.u_edge, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
  }

  /** Loses the context: the canvas cannot be drawn into with WebGL again. */
  public destroy() {
    if(!this.gl) return;
    loseContext(this.gl);
    this.gl = null;
  }
}
