// Domain-warped fbm nebula in raw WebGL. It breathes with A2A traffic
// (bg.energy) and shifts hue with the run's phase (bg.tint).
import { useEffect, useRef } from 'react'
import { bg } from '../lib/fx'

const VERT = `attribute vec2 p; void main(){ gl_Position = vec4(p, 0., 1.); }`

const FRAG = `
precision highp float;
uniform vec2 uRes; uniform float uTime; uniform float uEnergy; uniform vec3 uTint;
float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y); }
float fbm(vec2 p){ float v = 0., a = .5; mat2 m = mat2(1.6, 1.2, -1.2, 1.6);
  for (int i = 0; i < 5; i++){ v += a * noise(p); p = m * p; a *= .5; } return v; }
void main(){
  vec2 uv = (gl_FragCoord.xy - .5 * uRes) / uRes.y;
  float t = uTime * .028;
  vec2 q = vec2(fbm(uv * 1.3 + t), fbm(uv * 1.3 - t + 3.1));
  vec2 r = vec2(fbm(uv * 1.7 + 2. * q + vec2(1.7, 9.2) + t * 1.4), fbm(uv * 1.7 + 2. * q + vec2(8.3, 2.8) - t));
  float f = fbm(uv * 1.5 + 2.4 * r);
  vec3 deep = vec3(.010, .012, .035);
  vec3 violet = vec3(.22, .10, .48);
  vec3 teal = vec3(.02, .28, .42);
  vec3 col = mix(deep, violet, smoothstep(.32, .95, f) * .55);
  col = mix(col, teal, smoothstep(.45, 1., r.x) * .38);
  col = mix(col, uTint, smoothstep(.5, 1., f * r.y * 1.7) * (.22 + .55 * uEnergy));
  // filaments
  float fil = pow(1. - abs(fbm(uv * 3. + r * 2.) * 2. - 1.), 8.);
  col += fil * uTint * (.05 + .12 * uEnergy);
  // stars
  vec2 g = gl_FragCoord.xy / 2.2; vec2 id = floor(g); float h = hash(id);
  float tw = .5 + .5 * sin(uTime * (1. + h * 3.) + h * 60.);
  col += step(.9972, h) * tw * vec3(.85, .9, 1.) * .9;
  // grid horizon
  vec2 gp = uv * 9.; float grid = smoothstep(.97, 1., max(abs(fract(gp.x) - .5), abs(fract(gp.y) - .5)) * 2.);
  col += grid * .012 * (1. + uEnergy * 2.);
  float v = smoothstep(1.35, .2, length(uv * vec2(.85, 1.15)));
  col *= v;
  gl_FragColor = vec4(col, 1.);
}`

export function ShaderBackground() {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current!
    const gl = canvas.getContext('webgl', { antialias: false, premultipliedAlpha: false })
    if (!gl) return
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!
      gl.shaderSource(s, src)
      gl.compileShader(s)
      return s
    }
    const prog = gl.createProgram()!
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT))
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG))
    gl.linkProgram(prog)
    gl.useProgram(prog)
    const buf = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, buf)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
    const loc = gl.getAttribLocation(prog, 'p')
    gl.enableVertexAttribArray(loc)
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0)
    const uRes = gl.getUniformLocation(prog, 'uRes')
    const uTime = gl.getUniformLocation(prog, 'uTime')
    const uEnergy = gl.getUniformLocation(prog, 'uEnergy')
    const uTint = gl.getUniformLocation(prog, 'uTint')

    const scale = 0.5 // render at half resolution; the nebula is soft anyway
    const resize = () => {
      canvas.width = Math.floor(innerWidth * scale)
      canvas.height = Math.floor(innerHeight * scale)
      gl.viewport(0, 0, canvas.width, canvas.height)
    }
    resize()
    addEventListener('resize', resize)
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
    let raf = 0
    const t0 = performance.now()
    const loop = () => {
      const t = (performance.now() - t0) / 1000
      gl.uniform2f(uRes, canvas.width, canvas.height)
      gl.uniform1f(uTime, reduce ? 10 : t)
      const flash = performance.now() < bg.flashUntil ? 0.6 : 0
      gl.uniform1f(uEnergy, Math.min(1, bg.energy + flash))
      gl.uniform3f(uTint, bg.tint[0], bg.tint[1], bg.tint[2])
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      raf = requestAnimationFrame(loop)
    }
    loop()
    return () => {
      cancelAnimationFrame(raf)
      removeEventListener('resize', resize)
    }
  }, [])

  return <canvas ref={ref} className="bg-canvas" aria-hidden />
}
