// Draws the sky from the same SkyState the verdict uses. One hidden WebGL canvas renders every
// view on the page; results are copied into plain 2D canvases.
import { DIST, KR, type SkyState } from './model'

type RGB = [number, number, number]
const hex = (h: string): RGB => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as RGB
const mix = (a: RGB, b: RGB, t: number): RGB => [0, 1, 2].map((i) => a[i] + (b[i] - a[i]) * t) as RGB

// Clear-sky colors by geometric sun elevation: overhead, middle, horizon toward the sun.
const KEYS: [number, RGB, RGB, RGB][] = [
  [30, hex('#2157b0'), hex('#63a0dc'), hex('#cde0f2')],
  [10, hex('#2f64ad'), hex('#7caad8'), hex('#e6e3da')],
  [5, hex('#2a569c'), hex('#8daec9'), hex('#f9d89c')],
  [1.5, hex('#234484'), hex('#a897ad'), hex('#ffb463')],
  [-0.8, hex('#1a3066'), hex('#a4738e'), hex('#ff7b3b')],
  [-2.5, hex('#13214c'), hex('#79517f'), hex('#f35a38')],
  [-4, hex('#0d1739'), hex('#453d72'), hex('#c84644')],
  [-6, hex('#080f27'), hex('#212754'), hex('#6e364c')],
  [-9, hex('#040814'), hex('#0b1128'), hex('#1d203d')],
  [-16, hex('#02040a'), hex('#050814'), hex('#0a0f22')],
]
export function palette(e: number) {
  if (e >= KEYS[0][0]) return KEYS[0].slice(1) as RGB[]
  const i = KEYS.findIndex((k) => k[0] <= e)
  if (i < 0) return KEYS[KEYS.length - 1].slice(1) as RGB[]
  const a = KEYS[i - 1]
  const b = KEYS[i]
  const t = (a[0] - e) / (a[0] - b[0])
  return [mix(a[1], b[1], t), mix(a[2], b[2], t), mix(a[3], b[3], t)]
}

const FRAG = `#version 300 es
precision highp float;
uniform vec2 uRes;
uniform float uFov, uBottom, uSun, uSunVis, uDisc, uHaze, uGlow, uSeed;
uniform vec3 uTop, uMid, uHor, uHasLayer;
uniform float uCov[18], uLit[18], uRed[18];
uniform float uDist[6];
out vec4 o;
const float RAD = 0.01745329;
const mat2 ROT = mat2(0.8, 0.6, -0.6, 0.8);

float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
vec2 hash2(vec2 p){
  vec3 p3 = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
float noise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  f = f * f * f * (f * (f * 6. - 15.) + 10.);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
// Rotated domain-warped FBM; octaves finer than a pixel average out to prevent horizon shimmer.
vec2 fbm(vec2 p, float foot){
  float s = 0., a = .5, kept = 0., f = 1.;
  for (int i = 0; i < 6; i++) {
    float w = 1. - smoothstep(.32, 1.15, foot * f);
    if (w > .001) { s += a * mix(.5, noise(p + float(i) * 17.3), w); kept += a * w; }
    else { s += a * .5; }
    p = ROT * p * 2.04 + vec2(13.1, 7.7);
    f *= 2.04; a *= .51;
  }
  return vec2(s / 1.01, kept / 1.01);
}
float along(float a[18], int layer, float d){
  int b = layer * 6;
  for (int i = 0; i < 5; i++) if (d < uDist[i+1])
    return mix(a[b+i], a[b+i+1], clamp((d - uDist[i]) / (uDist[i+1] - uDist[i]), 0., 1.));
  return a[b+5];
}
vec3 clearSky(float el, float az){
  float side = smoothstep(3., 78., abs(az));
  vec3 hor = mix(uHor, uMid, side * .68);
  float twilightMask = smoothstep(-14., -4., uSun);
  // Warm atmospheric scattering enriches horizon tint before heavy smog dulls it.
  float warmHaze = smoothstep(.18, .6, uHaze) * (1. - smoothstep(.75, 1.4, uHaze)) * (1. - smoothstep(4., 18., uSun));
  hor = mix(hor, hor * vec3(1.12, .88, .72), warmHaze * .45);
  hor = mix(mix(uMid, uTop, .38), hor, .28 + .72 * uGlow);
  vec3 c = mix(hor, uMid, smoothstep(0., 10.5, el));
  c = mix(c, uTop, smoothstep(5.5, 32., el));
  // Subtle horizon brightening band only when the sun is near/above twilight.
  c += hor * exp(-el * .42) * (.14 + .22 * uGlow) * twilightMask * (1. - side * .55);
  float murkAmt = smoothstep(.65, 1.45, uHaze) * twilightMask;
  vec3 murk = mix(vec3(dot(hor, vec3(.33))), hor, .52) * vec3(1.04, .94, .84);
  return mix(c, murk, murkAmt * (1. - smoothstep(2., 30., el) * .65));
}
vec3 litColor(float red){
  vec3 gold = vec3(1.15, .90, .62), orange = vec3(1.18, .50, .28), crimson = vec3(1.12, .24, .34);
  vec3 warm = red < .5 ? mix(gold, orange, red * 2.) : mix(orange, crimson, red * 2. - 1.);
  // High daytime sun illuminates clouds in crisp daylight white rather than sunset orange.
  return mix(warm, vec3(1.04, 1.05, 1.08), smoothstep(4., 18., uSun));
}
vec3 clouds(vec3 col, vec3 base, int layer, float H, float tEl, float sAz, float cAz, float az, float rSun, vec3 sunCol, float degPerPx){
  if ((layer == 0 && uHasLayer.x < .5) || (layer == 1 && uHasLayer.y < .5) || (layer == 2 && uHasLayer.z < .5)) return col;
  float root = sqrt(tEl * tEl + 2. * H / KRV);
  float d = KRV * (root - tEl);
  float cover = along(uCov, layer, d);
  if (cover <= .001) return col;
  vec2 p = vec2(sAz * d, cAz * d);
  float scale = layer == 2 ? .06 : layer == 1 ? .15 : .175;
  vec2 q = layer == 2 ? vec2(p.x * .028 + p.y * .018, p.y * .085 - p.x * .025)
         : layer == 1 ? vec2(p.x * .13, p.y * .17)
         : p * vec2(.14, .21);
  q += uSeed + float(layer) * 31.7;
  // Analytical cloud-plane footprint per pixel (avoids fwidth() UB across divergent horizon branches).
  float ddDel = d / max(root, .04) * RAD * degPerPx;
  float foot = max(d * RAD * degPerPx, ddDel) * scale;
  if (layer == 2) q += vec2(noise(q * .75) - .5, (noise(q * .75 + 9.2) - .5) * .6) * 1.15;
  else if (layer == 1) q += (noise(q * .55 + 4.1) - .5) * .65;
  vec2 n = fbm(q, foot);
  float th = mix(.74, .19, pow(cover, .85));
  float soft = layer == 2 ? .32 : layer == 1 ? .18 : .14;
  float a = smoothstep(th - soft * .45, th + soft, n.x);
  a = mix(cover, a, smoothstep(.22, .78, n.y)) * smoothstep(0., .06, cover);
  a = mix(a, 1., smoothstep(.93, 1., cover) * .82);
  float thick = smoothstep(th, th + .36, n.x);
  float edge = (1. - thick) * smoothstep(0., .35, a);
  float day = smoothstep(4., 18., uSun);
  float lit = along(uLit, layer, d) * (1. - .38 * (1. - day * .65) * smoothstep(10., 68., abs(az)));
  float red = along(uRed, layer, d);
  float under = smoothstep(2.5, -1.2, uSun);
  vec3 shade = mix(uTop, uMid, mix(.42, .78, day)) * mix(layer == 0 ? .52 : layer == 1 ? .74 : .86, .92, day) * mix(1., .76, thick);
  shade = mix(shade, vec3(dot(shade, vec3(.33))), .28);
  float bright = lit * mix(1. - thick * .55, .76 + .24 * thick, under) * (layer == 2 ? 1.08 : .96);
  float dim = exp(-uHaze * .85);
  vec3 glow = litColor(max(red, under * .48)) * mix(1.06, .88, thick);
  float rim = exp(-rSun * .18) * edge * (.22 + .78 * uSunVis) * smoothstep(-3.5, 2., uSun) * .65;
  vec3 c = shade * (1. - .72 * bright * dim) + glow * bright * dim * mix(.82, 1.05, under) + sunCol * rim;
  c = mix(c, base, smoothstep(85., 390., d) * .56);
  return mix(col, c, a * (layer == 2 ? .82 : .97));
}
vec3 aces(vec3 x){
  return clamp((x * (2.51 * x + .03)) / (x * (2.43 * x + .59) + .14), 0., 1.);
}
vec3 sky(float el, float az, bool showStars, float degPerPx){
  vec3 base = clearSky(el, az);
  vec3 c = base;
  if (showStars && uSun < -5.5 && el > 3.) {
    float night = smoothstep(-5.5, -11.5, uSun) * smoothstep(3., 16., el) * exp(-uHaze * 1.4);
    float grid = 3.6;
    vec2 gPos = vec2(az, el) * grid;
    vec2 cell = floor(gPos);
    vec2 rnd = hash2(cell);
    float pick = hash(cell + 19.7);
    if (pick > .94) {
      vec2 starPos = .18 + rnd * .64;
      float pxDist = length(fract(gPos) - starPos) / (grid * degPerPx);
      float twinkle = .55 + .45 * hash(cell + 71.3);
      c += vec3(.86, .91, 1.) * smoothstep(1.35, .15, pxDist) * night * twinkle * ((pick - .94) * 14.);
    }
  }
  float squash = mix(1.16, 1.0, smoothstep(0., 3.5, uSun));
  float r = length(vec2(az * cos(el * RAD), (el - uSun) * squash));
  float up = smoothstep(-5.5, .5, uSun);
  vec3 sunCol = mix(vec3(1.15, .36, .14), vec3(1.12, .98, .86), smoothstep(-.5, 10., uSun) * (1. - .52 * smoothstep(.15, .85, uHaze)));
  float halo = exp(-r * .22) * .32 + exp(-r * .85) * .38 + exp(-r * 3.2) * .42;
  c += sunCol * halo * up * (.22 + .78 * uSunVis) * (.32 + .68 * uGlow);
  // Render solar disc behind clouds so opaque decks naturally occlude it, with subtle foreground bleed when clear.
  float disc = smoothstep(.38, .30, r) * uDisc;
  float limb = mix(.82, 1.18, smoothstep(.36, .0, r));
  vec3 face = mix(vec3(1.35, .94, .60), sunCol * 1.15, smoothstep(.2, .85, uHaze) * .72) * limb;
  c = mix(c, face, disc);
  float tEl = tan(max(el, 0.02) * RAD);
  float sAz = sin(az * RAD), cAz = cos(az * RAD);
  c = clouds(c, base, 2, 9., tEl, sAz, cAz, az, r, sunCol, degPerPx);
  c = clouds(c, base, 1, 4.2, tEl, sAz, cAz, az, r, sunCol, degPerPx);
  c = clouds(c, base, 0, 1.3, tEl, sAz, cAz, az, r, sunCol, degPerPx);
  c = mix(c, face, disc * uSunVis * uSunVis * .72);
  return c;
}
void main(){
  vec2 uv = gl_FragCoord.xy / uRes;
  float degPerPx = uFov / max(uRes.y, 1.);
  float el = uBottom + uv.y * uFov;
  float az = (gl_FragCoord.x - uRes.x * .5) / uRes.y * uFov;
  vec3 c;
  if (el >= 0.) {
    c = sky(el + .02, az, true, degPerPx);
  } else {
    float depth = -el;
    float rip = (noise(vec2(az * 6.5, depth * 42. + uSeed)) - .5) * .42
              + (noise(vec2(az * 18. + 3.1, depth * 110. - uSeed * 1.3)) - .5) * .18;
    float blend = smoothstep(0., .18, depth);
    float reflEl = mix(depth + .02, depth * 2.1 + .22 + rip * .35, blend);
    float reflAz = az + rip * .65 * blend;
    float fresnel = mix(1., mix(.34, .64, exp(-depth * 1.4)), blend);
    vec3 sea = sky(reflEl, reflAz, false, degPerPx) * fresnel + uTop * .05 * blend;
    // Glitter path fades out when the sun is well above the horizon strip and turns white in midday light.
    float spec = pow(max(0., .5 + rip * 1.4), 3.2);
    float sunInStrip = smoothstep(-1.2, 1.2, uSun) * (1. - smoothstep(10., 26., uSun));
    float path = exp(-abs(az) * (.55 + depth * .22)) * uSunVis * sunInStrip * blend;
    vec3 glintCol = mix(mix(uHor, vec3(1.2, .82, .48), .5), vec3(1.05), smoothstep(4., 16., uSun));
    sea += glintCol * path * (.22 + 1.15 * spec);
    c = sea;
  }
  c = aces(c);
  c += (hash(gl_FragCoord.xy) - .5) / 150.;
  o = vec4(c, 1.);
}`.replace(/KRV/g, KR.toFixed(1))

export const FOV = 27
export const BOTTOM = -1.8

let webglUnsupported = false
let shared: ReturnType<typeof createGl> | undefined

function createGl() {
  const canvas = document.createElement('canvas')
  const gl = canvas.getContext('webgl2', { preserveDrawingBuffer: true, antialias: false })
  if (!gl) {
    if (typeof WebGL2RenderingContext === 'undefined') webglUnsupported = true
    return null
  }
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault()
    shared = undefined
  })
  const prog = gl.createProgram()!
  const add = (type: number, src: string) => {
    const s = gl.createShader(type)!
    gl.shaderSource(s, src)
    gl.compileShader(s)
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader')
    gl.attachShader(prog, s)
  }
  add(gl.VERTEX_SHADER, `#version 300 es
void main(){ vec2 p = vec2(gl_VertexID == 1 ? 3 : -1, gl_VertexID == 2 ? 3 : -1); gl_Position = vec4(p, 0, 1); }`)
  add(gl.FRAGMENT_SHADER, FRAG)
  gl.linkProgram(prog)
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) ?? 'link')
  gl.useProgram(prog)
  const u = (n: string) => gl.getUniformLocation(prog, n)
  gl.uniform1f(u('uFov'), FOV)
  gl.uniform1f(u('uBottom'), BOTTOM)
  gl.uniform1fv(u('uDist'), DIST)
  const locs = {
    uRes: u('uRes'), uSun: u('uSun'), uSunVis: u('uSunVis'), uDisc: u('uDisc'),
    uHaze: u('uHaze'), uGlow: u('uGlow'), uSeed: u('uSeed'),
    uTop: u('uTop'), uMid: u('uMid'), uHor: u('uHor'), uHasLayer: u('uHasLayer'),
    uCov: u('uCov'), uLit: u('uLit'), uRed: u('uRed'),
  }
  return { canvas, gl, locs, cov: new Float32Array(18), lit: new Float32Array(18), red: new Float32Array(18) }
}

function renderer() {
  if (webglUnsupported) return null
  if (shared === undefined || shared === null || shared.gl.isContextLost()) {
    try {
      shared = createGl()
    } catch (e) {
      console.error('Sky shader unavailable, using plain gradient', e)
      webglUnsupported = true
      shared = null
    }
  }
  return shared
}

export function drawSky(target: HTMLCanvasElement, s: SkyState, seed = 0) {
  const { width: w, height: h } = target
  const ctx = target.getContext('2d')
  if (!ctx || !w || !h) return
  const [top, mid, hor] = palette(s.elev)
  const r = renderer()
  if (!r) {
    const css = (c: RGB, mul = 1) => `rgb(${c.map((v) => Math.round(Math.min(1, v * mul) * 255))})`
    const horizonY = h * (1 - -BOTTOM / FOV)
    const g = ctx.createLinearGradient(0, 0, 0, horizonY)
    g.addColorStop(0, css(top)); g.addColorStop(0.65, css(mid)); g.addColorStop(1, css(hor))
    ctx.fillStyle = g
    ctx.fillRect(0, 0, w, horizonY)
    const wg = ctx.createLinearGradient(0, horizonY, 0, h)
    wg.addColorStop(0, css(hor, 0.5)); wg.addColorStop(1, css(top, 0.45))
    ctx.fillStyle = wg
    ctx.fillRect(0, horizonY, w, h - horizonY)
    return
  }
  const { canvas, gl, locs, cov, lit, red } = r
  if (canvas.width < w || canvas.height < h) {
    canvas.width = Math.max(canvas.width, w)
    canvas.height = Math.max(canvas.height, h)
  }
  gl.viewport(0, 0, w, h)
  gl.uniform2f(locs.uRes, w, h)
  gl.uniform1f(locs.uSun, s.apparent)
  gl.uniform1f(locs.uSunVis, s.sunLight * s.hazeLight)
  gl.uniform1f(locs.uDisc, s.hazeLight * Math.min(1, s.sunLight * 2.5))
  gl.uniform1f(locs.uHaze, s.haze)
  gl.uniform1f(locs.uGlow, s.horizonGlow)
  gl.uniform1f(locs.uSeed, seed * 7.31 + 3)
  gl.uniform3fv(locs.uTop, top)
  gl.uniform3fv(locs.uMid, mid)
  gl.uniform3fv(locs.uHor, hor)
  let hasLow = 0, hasMid = 0, hasHigh = 0
  for (let i = 0; i < 6; i++) {
    const col = s.corridor[i]
    cov[i] = col.low; if (col.low > 0.001) hasLow = 1
    cov[6 + i] = col.mid; if (col.mid > 0.001) hasMid = 1
    cov[12 + i] = col.high; if (col.high > 0.001) hasHigh = 1
    lit[i] = s.lit.low[i]; lit[6 + i] = s.lit.mid[i]; lit[12 + i] = s.lit.high[i]
    red[i] = s.red.low[i]; red[6 + i] = s.red.mid[i]; red[12 + i] = s.red.high[i]
  }
  gl.uniform3f(locs.uHasLayer, hasLow, hasMid, hasHigh)
  gl.uniform1fv(locs.uCov, cov)
  gl.uniform1fv(locs.uLit, lit)
  gl.uniform1fv(locs.uRed, red)
  gl.drawArrays(gl.TRIANGLES, 0, 3)
  ctx.drawImage(canvas, 0, canvas.height - h, w, h, 0, 0, w, h)
}
