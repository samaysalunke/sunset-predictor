// Draws the sky from the same SkyState the verdict uses. One hidden WebGL canvas renders every
// view on the page; results are copied into plain 2D canvases.
import { DIST, KR, type SkyState } from './model'

type RGB = [number, number, number]
const hex = (h: string): RGB => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as RGB
const mix = (a: RGB, b: RGB, t: number): RGB => [0, 1, 2].map((i) => a[i] + (b[i] - a[i]) * t) as RGB

// Clear-sky colors by geometric sun elevation: overhead, middle, horizon toward the sun.
const KEYS: [number, RGB, RGB, RGB][] = [
  [10, hex('#4a82c4'), hex('#94bbdf'), hex('#dfe6e2')],
  [5, hex('#4a7cba'), hex('#a3bcd3'), hex('#f6dfae')],
  [1.5, hex('#466fa9'), hex('#c2b8b6'), hex('#ffc377')],
  [-0.8, hex('#3f6096'), hex('#cba298'), hex('#ff9a4e')],
  [-2.5, hex('#324b80'), hex('#a5819a'), hex('#fb7a41')],
  [-4, hex('#243766'), hex('#665f91'), hex('#dc6142')],
  [-6, hex('#162446'), hex('#323d6c'), hex('#8e4a55')],
  [-9, hex('#0b142b'), hex('#141f41'), hex('#2c2f54')],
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

float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p){
  vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
  return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y);
}
// Octaves finer than a pixel are averaged out, which stops shimmer near the horizon.
vec2 fbm(vec2 p, float foot){
  float s = 0., a = .5, kept = 0., f = 1.;
  for (int i = 0; i < 6; i++) {
    float w = 1. - smoothstep(.35, 1.1, foot * f);
    if (w > .001) { s += a * mix(.5, noise(p * f + float(i) * 17.3), w); kept += a * w; }
    else { s += a * .5; }
    f *= 2.07; a *= .52;
  }
  return vec2(s / 1.02, kept / 1.02);
}
float along(float a[18], int layer, float d){
  int b = layer * 6;
  for (int i = 0; i < 5; i++) if (d < uDist[i+1])
    return mix(a[b+i], a[b+i+1], clamp((d - uDist[i]) / (uDist[i+1] - uDist[i]), 0., 1.));
  return a[b+5];
}
vec3 clearSky(float el, float az){
  float side = smoothstep(4., 70., abs(az));
  vec3 hor = mix(uHor, uMid, side * .75);
  hor = mix(mix(uMid, uTop, .35), hor, .25 + .75 * uGlow);
  vec3 c = mix(hor, uMid, smoothstep(0., 11., el));
  c = mix(c, uTop, smoothstep(6., 34., el));
  float dull = smoothstep(.12, .9, uHaze);
  vec3 murk = mix(vec3(dot(hor, vec3(.33))), hor, .55) * vec3(1.02, .97, .9);
  return mix(c, murk, dull * (1. - smoothstep(2., 34., el) * .65));
}
vec3 litColor(float red){
  vec3 gold = vec3(1., .87, .66), orange = vec3(1., .5, .3), crimson = vec3(.97, .3, .33);
  return red < .5 ? mix(gold, orange, red * 2.) : mix(orange, crimson, red * 2. - 1.);
}
vec3 clouds(vec3 col, vec3 base, int layer, float H, float tEl, float sAz, float cAz, float az){
  if ((layer == 0 && uHasLayer.x < .5) || (layer == 1 && uHasLayer.y < .5) || (layer == 2 && uHasLayer.z < .5)) return col;
  float d = KRV * (sqrt(tEl*tEl + 2.*H/KRV) - tEl);
  vec2 p = vec2(sAz * d, cAz * d);
  vec2 q = layer == 2 ? vec2(p.x * .035 + p.y * .02, p.y * .075 - p.x * .02)
         : layer == 1 ? p * .17 : p * vec2(.16, .2);
  q += uSeed + float(layer) * 31.;
  vec2 fw = fwidth(q);
  float cover = along(uCov, layer, d);
  if (cover <= .001) return col;
  float foot = max(fw.x, fw.y);
  if (layer == 2) q += .9 * (noise(q * .8) - .5);
  vec2 n = fbm(q, foot);
  float th = mix(.74, .2, pow(cover, .85));
  float soft = layer == 2 ? .3 : layer == 1 ? .16 : .13;
  float a = smoothstep(th - soft * .4, th + soft, n.x);
  a = mix(cover, a, smoothstep(.25, .8, n.y)) * smoothstep(0., .07, cover);
  a = mix(a, 1., smoothstep(.93, 1., cover) * .8);
  float thick = smoothstep(th, th + .35, n.x);
  float lit = along(uLit, layer, d) * (1. - .45 * smoothstep(8., 60., abs(az)));
  float red = along(uRed, layer, d);
  // Before sunset light comes from above, so the undersides of thick cloud stay darker.
  float under = smoothstep(3., -1., uSun);
  vec3 shade = mix(uTop, uMid, .45) * (layer == 0 ? .62 : .82) * mix(1., .8, thick);
  shade = mix(shade, vec3(dot(shade, vec3(.33))), .35);
  float bright = lit * mix(1. - thick * .65, .72 + .28 * thick, under) * (layer == 2 ? 1. : .92);
  // Light adds to the cloud; blending toward it would turn orange over blue into olive.
  float dim = exp(-uHaze * 1.7);
  vec3 glow = litColor(max(red, under * .5)) * mix(1., .9, thick);
  vec3 c = shade * (1. - .75 * bright * dim) + glow * bright * dim * mix(.8, .95, under);
  c = mix(c, base, smoothstep(90., 420., d) * .55); // distance softens contrast
  return mix(col, c, a * (layer == 2 ? .8 : .97));
}
vec3 sky(float el, float az){
  vec3 base = clearSky(el, az);
  vec3 c = base;
  float r = length(vec2(az * cos(el*RAD), (el - uSun) * 1.05));
  float up = smoothstep(-5., 0., uSun);
  vec3 sunCol = mix(vec3(1., .42, .16), vec3(1., .93, .74), smoothstep(-.5, 7., uSun) * (1. - .7 * smoothstep(.1, .6, uHaze)));
  c += sunCol * (exp(-r * .3) * .34 + exp(-r * 1.2) * .3) * up * (.25 + .75 * uSunVis) * (.35 + .65 * uGlow);
  float tEl = tan(max(el, 0.02) * RAD);
  float sAz = sin(az * RAD), cAz = cos(az * RAD);
  c = clouds(c, base, 2, 9., tEl, sAz, cAz, az);
  c = clouds(c, base, 1, 4.2, tEl, sAz, cAz, az);
  float disc = smoothstep(.5, .42, r) * uDisc;
  vec3 face = mix(vec3(1., .8, .5), sunCol, smoothstep(.15, .5, uHaze) * .8);
  c = mix(c, face, disc);
  c = clouds(c, base, 0, 1.3, tEl, sAz, cAz, az);
  c = mix(c, face, disc * uSunVis * .85);
  return c;
}
void main(){
  vec2 uv = gl_FragCoord.xy / uRes;
  float el = uBottom + uv.y * uFov;
  float az = (gl_FragCoord.x - uRes.x * .5) / uRes.y * uFov;
  vec3 c;
  if (el >= 0.) {
    c = sky(el + .02, az);
  } else {
    vec3 sea = sky(-el * 2.5 + .3, az) * .42 + uTop * .06;
    float path = exp(-abs(az) * .9) * uSunVis * smoothstep(-1., 1., uSun);
    sea += uHor * path * (.35 + .5 * noise(vec2(az * 9., el * 60.)));
    c = el > -.12 ? mix(sky(-el + .02, az) * .7, sea, smoothstep(0., -.12, el)) : sea;
  }
  c += (hash(gl_FragCoord.xy) - .5) / 160.;
  o = vec4(c, 1.);
}`.replace(/KRV/g, KR.toFixed(1))

export const FOV = 27
export const BOTTOM = -1.8

function createGl() {
  const canvas = document.createElement('canvas')
  const gl = canvas.getContext('webgl2', { preserveDrawingBuffer: true, antialias: false })
  if (!gl) return null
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
  // Static uniforms only need to be uploaded once per WebGL context.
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
let shared: ReturnType<typeof createGl> | undefined
function renderer() {
  if (shared === undefined || shared?.gl.isContextLost()) {
    try {
      shared = createGl()
    } catch (e) {
      console.error('Sky shader unavailable, using plain gradient', e)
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
    const css = (c: RGB) => `rgb(${c.map((v) => Math.round(v * 255))})`
    const g = ctx.createLinearGradient(0, 0, 0, h)
    g.addColorStop(0, css(top)); g.addColorStop(0.65, css(mid)); g.addColorStop(1, css(hor))
    ctx.fillStyle = g
    ctx.fillRect(0, 0, w, h)
    return
  }
  const { canvas, gl, locs, cov, lit, red } = r
  // Grow-only offscreen canvas prevents reallocating the GPU backbuffer between hero and thumbnails.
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
  // WebGL viewport (0, 0, w, h) sits at the bottom-left; in 2D canvas coords that starts at height - h.
  ctx.drawImage(canvas, 0, canvas.height - h, w, h, 0, 0, w, h)
}
