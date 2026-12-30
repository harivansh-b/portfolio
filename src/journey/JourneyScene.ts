import { LEVELS, Quality } from './Quality'
import * as THREE from 'three'
import gsap from 'gsap'
import { journey, clamp, smooth, SECTION_COUNT } from './state'
import { buildAstronaut, buildFlag, buildRocket } from './models'
import { drawLogo } from '../brand/logo'
import { badgeTexture, glowSprite, type Badge } from './textures'
import { Interaction, type Target, type TargetKind } from './Interaction'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'

const EARTH_R = 40
const MOON_C = new THREE.Vector3(0, 20, -750), MOON_R = 60
const SUN_C = new THREE.Vector3(-30, 75, -980), SUN_R = 115
const HELIOS_C = new THREE.Vector3(0, 95.8, -730)
const ROCKET_HALF = 1.6
const LAST = SECTION_COUNT - 1
const AT = { launch: 0, origin: 1, brief: 2, missions: 3, crew: 4, projects: 5, skills: 6, arena: 7, milestones: 8, contact: 9 }

/* One waypoint per DOM section: launchpad -> ... -> touchdown. */
const BASE_POINTS = [
  [0, EARTH_R + ROCKET_HALF, 0],
  [3, 58, -8],
  [16, 74, -70],
  [2, 82, -150],
  [-14, 86, -230],
  [8, 84, -310],
  [-6, 88, -390],
  [6, 84, -470],
  [-4, 98, -570],
].map(p => new THREE.Vector3(...p))
const MOON_END = new THREE.Vector3(0, MOON_C.y + MOON_R + ROCKET_HALF - .02, MOON_C.z)
const SUN_END = new THREE.Vector3(HELIOS_C.x, HELIOS_C.y + .2 + ROCKET_HALF, HELIOS_C.z)

/* Camera offset from the rocket for each section. */
const CAM = [
  [12.5, 1.2, 5], [9, 1.5, 12], [-11, 3.5, 11], [11, 2, 10], [-13, 4, 15], [11, 3, 13], [-12, 5, 11], [9, 1.5, 12], [-10, 3, 11], [3, 3.4, 14],
].map(p => new THREE.Vector3(...p))
/* A smooth path through those offsets, so the camera never slows to a stop between sections. */
const CAM_PATH = new THREE.CatmullRomCurve3(CAM, false, 'catmullrom', .5)
/* Opening shot: the camera starts high above the pad and swoops down as the launch screen clears. */
const INTRO_FROM = new THREE.Vector3(10, 26, 38)
const TAU = Math.PI * 2
const UP = new THREE.Vector3(0, 1, 0)
const WHITE = new THREE.Color(0xffffff), HOT_ROCK = new THREE.Color(0xffb27a)
/* Frame-rate independent easing factor: same feel at 60, 90 or 144 Hz. */
const ease = (rate: number, dt: number) => 1 - Math.exp(-rate * dt)

/* Matches the CSS token transition in styles.css, so the page and the sky change together. */
const THEME_SECONDS = 1.2
const TINT = { hemi: [0xbcd4ff, 0xfff1df], key: [0xffffff, 0xffe2b8], rim: [0x7fb6ff, 0xffb27a] } as const
const tintOf = (out: THREE.Color, [a, b]: readonly [number, number], m: number) => out.set(a).lerp(TO.set(b), m)
const TO = new THREE.Color()

/* Loop limits come in as uniforms on purpose: with constant ones the Windows driver unrolls every loop and inlines the noise
   dozens of times, which turned a one-second compile into ten. */
const LOOPS = { uFine: { value: 8 }, uCoarse: { value: 5 }, uNear: { value: 1 } }
const NOISE = /* glsl */`
float hash(vec3 p){ p = fract(p * .3183099 + .1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float noise(vec3 x){ vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z); }
`
const FRACTAL = NOISE + /* glsl */`
uniform int uFine; uniform int uCoarse; uniform int uNear;
float fbm(vec3 p){ float v = 0.0, a = .5; for (int i = 0; i < uCoarse; i++) { v += a * noise(p); p *= 2.03; a *= .5; } return v; }
float fbm8(vec3 p){ float v = 0.0, a = .5; for (int i = 0; i < uFine; i++) { v += a * noise(p); p *= 2.07; a *= .5; } return v; }
vec3 hash3(vec3 p){ p = vec3(dot(p, vec3(127.1, 311.7, 74.7)), dot(p, vec3(269.5, 183.3, 246.1)), dot(p, vec3(113.5, 271.9, 124.6))); return fract(sin(p) * 43758.5453); }
float craters(vec3 p){
  vec3 i = floor(p), f = fract(p); float h = 0.0;
  for (int x = -uNear; x <= uNear; x++) for (int y = -uNear; y <= uNear; y++) for (int z = -uNear; z <= uNear; z++) {
    vec3 g = vec3(float(x), float(y), float(z)), o = hash3(i + g);
    float t = length(g + o - f) / (.18 + .22 * o.x);
    h += (t < 1.0 ? (t * t - 1.0) * .7 : 0.0) + smoothstep(1.35, 1.0, t) * smoothstep(.75, 1.0, t) * .35;
  }
  return h;
}
`
const LIT_VERT = /* glsl */`varying vec3 vObj; varying vec3 vN; varying vec3 vW;
void main(){ vObj = position; vN = normalize(mat3(modelMatrix) * normal); vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`

function label(text: string, color = '#9ee6ff', scale = 1) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 112
  const ctx = c.getContext('2d')!
  ctx.font = '600 44px "DM Mono", monospace'
  const w = Math.min(500, ctx.measureText(text).width + 56)
  ctx.fillStyle = 'rgba(6,12,30,.78)'; ctx.strokeStyle = color; ctx.lineWidth = 3
  ctx.beginPath(); ctx.roundRect((512 - w) / 2, 16, w, 80, 40); ctx.fill(); ctx.stroke()
  ctx.fillStyle = '#ffffff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(text, 256, 58)
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthWrite: false, transparent: true }))
  sprite.scale.set(4.6 * scale, scale, 1)
  return sprite
}

export type SceneOptions = { projects: { name: string; featured?: boolean }[]; skills: (Badge & { uses: string })[]; profiles: (Badge & { hint: string })[]; achievements: string[]; crew: string[]; light: boolean; reducedMotion: boolean; low: boolean; quality: number; tip: HTMLElement | null; onAction: (kind: TargetKind, index: number) => void }

export class JourneyScene {
  private renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private camera = new THREE.PerspectiveCamera(45, 1, .1, 6000)
  private elapsed = 0; private lastFrame = 0
  private raf = 0
  private mix = 0
  private disposed = false
  private w = 1; private h = 1; private mobile = false
  private reducedMotion: boolean
  private low: boolean
  private paused = false
  private maxPx = 2; private px = 1
  private quality: Quality; private detail = 1

  private curve: THREE.CatmullRomCurve3
  private camPos = new THREE.Vector3()
  private camLook = new THREE.Vector3()
  private parallax = new THREE.Vector2()
  private side = 1

  private bg!: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>
  private stars!: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>
  private earth!: THREE.Mesh; private clouds!: THREE.Mesh
  private moon!: THREE.Mesh; private sun!: THREE.Group; private sunMats: THREE.ShaderMaterial[] = []
  private helios!: THREE.Group; private wind!: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>
  private station!: THREE.Group; private stationRing!: THREE.Object3D
  private rocket = buildRocket()
  private astronaut = buildAstronaut()
  private flag = buildFlag()
  private key = new THREE.DirectionalLight(0xffffff, 2.4)
  private rim = new THREE.DirectionalLight(0x7fb6ff, 1.1)
  private hemi = new THREE.HemisphereLight(0xbcd4ff, 0x1a1c28, .55)
  private fill = new THREE.DirectionalLight(0xffffff, .5)

  private exhaust!: { points: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>; pos: Float32Array; vel: Float32Array; life: Float32Array; max: Float32Array; alpha: Float32Array; cursor: number; carry: number }
  private lastNozzle = new THREE.Vector3()
  private dust!: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>
  private asteroids!: { mesh: THREE.InstancedMesh; data: { p: THREE.Vector3; r: THREE.Euler; spin: THREE.Vector3; s: number; grow: number; heat: number }[] }
  private satellites: THREE.Group[] = []
  private constellation!: THREE.Group
  private rings: { mesh: THREE.Mesh<THREE.TorusGeometry, THREE.MeshBasicMaterial>; u: number; pulse: number }[] = []
  private glowMats: THREE.Material[] = []
  private interaction!: Interaction
  private started = false
  private opening = new Set<THREE.Object3D>(); private arriving: THREE.Object3D[] = []; private loading = 0
  /** Set from the page: hovering a tech chip or a profile card lights up its counterpart out here. */
  private pointed: { kind: TargetKind; index: number } | null = null
  private skillStars: { sprite: THREE.Sprite; hot: number; ping: number }[] = []
  private signals: { sprite: THREE.Sprite; from: number; to: number; t: number; hops: number }[] = []
  private profilePlanets: { root: THREE.Group; body: THREE.Object3D; badge: THREE.Sprite; mat: THREE.MeshStandardMaterial; center: THREE.Vector3; radius: number; angle: number; lift: number; hot: number }[] = []
  private atmo!: THREE.ShaderMaterial
  private speed = 0
  private glowFade = 1
  private tint = new THREE.Color()
  /* smoothed journey position, plus values animated by GSAP or by the pointer */
  private s = -1
  private intro = 0; private boost = 0; private hop = 0; private astroHop = 0; private wave = 0
  private yaw = 0; private yawVel = 0; private pitch = 0; private pitchTo = 0
  private spin = { station: 0, ring: 0 }
  private planetSpin: { mesh: THREE.Object3D; axis: THREE.Vector3; speed: number }[] = []
  private grabNormal = new THREE.Vector3()
  private attitude = new THREE.Quaternion()
  private clubPanels: THREE.Mesh<THREE.BoxGeometry, THREE.MeshStandardMaterial>[] = []
  private skillPts: THREE.Vector3[] = []; private skillGlow!: THREE.Sprite; private skillLinks!: THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial>; private neighbours: number[][] = []
  private debris!: { mesh: THREE.InstancedMesh; bits: { p: THREE.Vector3; v: THREE.Vector3; spin: THREE.Vector3; life: number; max: number; s: number }[]; cursor: number }
  private bakes: { job: 'near' | 'far'; target: THREE.WebGLCubeRenderTarget; room: THREE.Scene; done: boolean }[] = []
  private lightDir = { value: new THREE.Vector3(.55, .55, .65).normalize() }

  constructor(private canvas: HTMLCanvasElement, private opts: SceneOptions) {
    this.reducedMotion = opts.reducedMotion
    this.low = opts.low
    this.quality = new Quality(opts.quality, () => this.applyQuality())
    LOOPS.uFine.value = opts.low ? 5 : 8
    this.mix = opts.light ? 1 : 0
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: opts.low ? 'default' : 'high-performance' })
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.05
    /* soft studio reflections, so the metal parts read as metal (skipped on phones: it slows the first load) */
    if (!opts.low) {
      const pmrem = new THREE.PMREMGenerator(this.renderer), room = new RoomEnvironment()
      this.scene.environment = pmrem.fromScene(room, .04).texture
      this.scene.environmentIntensity = .32
      room.dispose(); pmrem.dispose()
    }
    this.curve = new THREE.CatmullRomCurve3([...BASE_POINTS.map(p => p.clone()), (opts.light ? SUN_END : MOON_END).clone()], false, 'centripetal', .5)

    this.buildBackdrop()
    this.buildEarth()
    this.buildRocket()
    this.buildExhaust()
    this.buildDust()
    this.opening = new Set(this.scene.children) // what the first shot shows
    this.buildDestinations()
    this.buildStation(opts.crew)
    this.buildSatellites(opts.projects)
    this.buildConstellation(opts.skills)
    this.buildProfiles(opts.profiles)
    this.buildAsteroids()
    this.buildRings(opts.achievements)

    const lights = [this.key, this.key.target, this.rim, this.rim.target, this.hemi, this.fill, this.fill.target]
    this.scene.add(...lights)
    lights.forEach(l => this.opening.add(l))
    this.applyQuality()
    window.addEventListener('resize', this.resize)
    this.applyThemeMaterials()
    this.buildInteraction()
    this.intro = this.reducedMotion || journey.s > .5 ? 0 : 1
  }

  /* Get the opening shot ready behind the launch screen: shaders compiled, buffers uploaded. Everything further along the
     journey follows from the background, so the page opens as early as possible. */
  async prepare() {
    const [target, other] = this.mix > .5 ? [[this.sun, this.helios, this.wind], [this.moon]] : [[this.moon], [this.sun, this.helios, this.wind]]
    const last = [...target, ...other], rest = this.scene.children.filter(o => !this.opening.has(o) && !(last as THREE.Object3D[]).includes(o))
    this.scene.remove(...rest, ...last)
    await this.runBakes('near')
    if (this.disposed) return false
    try { await this.renderer.compileAsync(this.scene, this.camera) } catch { /* fall through: shaders compile on first use instead */ }
    if (this.disposed) return false
    this.drawAll(this.scene)
    this.loading = performance.now() + 9000 // at most this long
    void this.addLater([...rest, ...last]).then(() => { this.loading = Math.min(this.loading, performance.now() + 700) })
    this.started = true
    this.canvas.classList.add('live')
    if (!this.paused) this.resume()
    return true
  }

  /* Draw once with nothing hidden or culled: first use is when the driver does its real work, and mid-scroll that shows as a hitch. */
  private drawAll(root: THREE.Object3D) {
    const restore: (() => void)[] = []
    root.traverse(o => {
      const { visible, frustumCulled } = o
      restore.push(() => { o.visible = visible; o.frustumCulled = frustumCulled })
      o.visible = true; o.frustumCulled = false
    })
    this.renderer.render(this.scene, this.camera)
    restore.forEach(f => f())
  }

  private async addLater(objects: THREE.Object3D[]) {
    for (const o of objects) {
      if (o === this.moon) await this.runBakes('far')
      try { await this.renderer.compileAsync(o, this.camera, this.scene) } catch { /* compiles on first use instead */ }
      if (this.disposed) return
      this.arriving.push(o)
    }
  }

  /* One new object per frame, first drawn into a single pixel that the real frame then paints over. */
  private welcome() {
    const o = this.arriving.shift()
    if (!o) return
    this.scene.add(o)
    this.renderer.setScissor(0, 0, 1, 1); this.renderer.setScissorTest(true)
    this.drawAll(o)
    this.renderer.setScissorTest(false)
  }

  /* The opening swoop, played as the launch screen clears. */
  playIntro() {
    if (this.intro > 0) gsap.to(this, { intro: 0, duration: 2.6, ease: 'power3.inOut', overwrite: 'auto' })
  }

  /* ── construction ─────────────────────────────── */

  /* Noise that never changes is computed once into a cube map instead of for every pixel of every frame.
     Returns the texture straight away; `runBakes` fills it in, compiling the shader in the background first. */
  private bake(size: number, body: string, job: 'near' | 'far') {
    const type = this.renderer.extensions.has('EXT_color_buffer_float') ? THREE.HalfFloatType : THREE.UnsignedByteType
    const target = new THREE.WebGLCubeRenderTarget(size, { type, generateMipmaps: false, minFilter: THREE.LinearFilter })
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide, uniforms: LOOPS,
      vertexShader: `varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: FRACTAL + `varying vec3 vDir; void main(){ vec3 p = normalize(vDir); gl_FragColor = ${body}; }`,
    })
    const ball = new THREE.Mesh(new THREE.SphereGeometry(5, 48, 24), mat), room = new THREE.Scene()
    room.add(ball)
    this.bakes.push({ job, target, room, done: false })
    return target.texture
  }

  private async runBakes(job: 'near' | 'far') {
    for (const b of this.bakes) {
      if (b.job !== job || b.done) continue
      /* compiled for the texture it draws into; for the screen it would be a different program */
      this.renderer.setRenderTarget(b.target)
      const compiled = this.renderer.compileAsync(b.room, this.camera)
      this.renderer.setRenderTarget(null)
      try { await compiled } catch { /* compiles during the draw instead */ }
      if (this.disposed) return
      new THREE.CubeCamera(.1, 10, b.target).update(this.renderer, b.room)
      const ball = b.room.children[0] as THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>
      ball.geometry.dispose(); ball.material.dispose(); b.done = true
    }
  }

  private buildBackdrop() {
    this.bg = new THREE.Mesh(new THREE.SphereGeometry(4000, 48, 24), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false,
      uniforms: { uMix: { value: this.mix }, uNoise: { value: this.bake(this.low ? 256 : 768, 'vec4(fbm(p * 2.6 + 3.0), fbm(p * 5.0 + 11.0), 0.0, 1.0)', 'near') } },
      vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `uniform float uMix; uniform samplerCube uNoise; varying vec3 vDir;
        void main(){
          float h = vDir.y * .5 + .5;
          vec3 dark = mix(vec3(.004,.008,.03), vec3(.035,.055,.14), h);
          vec2 nn = textureCube(uNoise, vec3(-vDir.x, vDir.yz)).rg; float n = nn.x, n2 = nn.y;
          dark += vec3(.20,.07,.34) * pow(n, 3.2) * 1.3 + vec3(.02,.16,.30) * pow(n2, 4.0) * 1.8;
          vec3 light = mix(vec3(.93,.85,.76), vec3(.985,.96,.92), h);
          light += vec3(.06,.01,-.04) * pow(n, 2.0) - vec3(.05,.02,-.02) * pow(n2, 3.0);
          gl_FragColor = vec4(mix(dark, light, uMix) + (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) - .5) / 255.0, 1.0); // dither: no visible bands in the dark gradients
        }`,
    }))
    this.bg.renderOrder = -10
    this.scene.add(this.bg)

    const count = this.low ? 1800 : 4200, pos = new Float32Array(count * 3), size = new Float32Array(count), seed = new Float32Array(count)
    for (let i = 0; i < count; i++) {
      const u = Math.random(), v = Math.random(), th = u * Math.PI * 2, ph = Math.acos(2 * v - 1), r = 1500 + Math.random() * 900
      pos.set([Math.sin(ph) * Math.cos(th) * r, Math.cos(ph) * r + 60, Math.sin(ph) * Math.sin(th) * r - 400], i * 3)
      size[i] = Math.random() < .06 ? 3.4 : .9 + Math.random() * 1.6
      seed[i] = Math.random() * 100
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    g.setAttribute('aSize', new THREE.BufferAttribute(size, 1))
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1))
    this.stars = new THREE.Points(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { uTime: { value: 0 }, uMix: { value: this.mix }, uPx: { value: 1 } },
      vertexShader: `attribute float aSize; attribute float aSeed; uniform float uTime; uniform float uPx; varying float vTw;
        void main(){ vTw = .55 + .45 * sin(uTime * (.6 + fract(aSeed) * 1.8) + aSeed); gl_PointSize = aSize * uPx * (.7 + .3 * vTw); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `uniform float uMix; varying float vTw;
        void main(){ float d = length(gl_PointCoord - .5); float a = smoothstep(.5, .0, d);
          vec3 c = mix(vec3(.92,.95,1.0), vec3(.42,.36,.32), uMix);
          gl_FragColor = vec4(c, a * vTw * mix(1.0, .45, uMix)); }`,
    }))
    this.scene.add(this.stars)
  }

  private buildEarth() {
    /* r: elevation, g: moisture, b: ice-cap wobble, a: clouds */
    const surface = { value: this.bake(this.low ? 512 : 1024, 'vec4(fbm8(p * 1.9 + 3.0), fbm(p * 4.0 + 11.0), fbm(p * 6.0), fbm8(p * vec3(2.6, 4.4, 2.6) + 21.0))', 'near') }
    const earth = new THREE.Mesh(new THREE.SphereGeometry(EARTH_R, this.low ? 72 : 128, this.low ? 48 : 96), new THREE.ShaderMaterial({
      uniforms: { uLight: this.lightDir, uSurface: surface },
      vertexShader: LIT_VERT,
      fragmentShader: NOISE + `uniform vec3 uLight; uniform samplerCube uSurface; varying vec3 vObj; varying vec3 vN; varying vec3 vW;
        void main(){
          vec3 p = normalize(vObj);
          vec4 surf = textureCube(uSurface, vec3(-p.x, p.yz));
          float e = surf.r - .5 + .035 + (noise(p * 420.0) - .5) * .004;
          float moist = surf.g;
          vec3 deep = vec3(.02,.08,.22), shallow = vec3(.06,.30,.52), sand = vec3(.74,.68,.48), green = vec3(.22,.46,.2), forest = vec3(.1,.3,.14), rock = vec3(.45,.4,.33), snow = vec3(.94,.96,1.0);
          vec3 col = mix(deep, shallow, smoothstep(-.18, 0.0, e));
          float land = smoothstep(0.0, .006, e);
          vec3 lc = mix(sand, mix(green, forest, smoothstep(.45, .6, moist)), smoothstep(.006, .03, e));
          lc = mix(lc, rock, smoothstep(.1, .2, e)); lc = mix(lc, snow, smoothstep(.2, .26, e));
          col = mix(col, lc, land);
          float lat = abs(p.y) + (surf.b - .5) * .12;
          col = mix(col, snow, smoothstep(.84, .88, lat));
          vec3 N = normalize(vN), L = normalize(uLight), V = normalize(cameraPosition - vW);
          float diff = max(dot(N, L), 0.0);
          float spec = pow(max(dot(N, normalize(L + V)), 0.0), 70.0) * (1.0 - land) * .7;
          float night = smoothstep(.15, -.1, dot(N, L)) * land * smoothstep(.72, .8, noise(p * 260.0)) * (1.0 - smoothstep(.84, .86, lat));
          gl_FragColor = vec4(col * (.07 + diff * 1.45) + spec * vec3(1.0,.95,.85) + night * vec3(1.0,.75,.4), 1.0);
        }`,
    }))
    earth.rotation.set(1.3, .6, .15)
    const clouds = new THREE.Mesh(new THREE.SphereGeometry(EARTH_R * 1.012, this.low ? 64 : 96, this.low ? 40 : 64), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { uLight: this.lightDir, uSurface: surface },
      vertexShader: LIT_VERT,
      fragmentShader: `uniform vec3 uLight; uniform samplerCube uSurface; varying vec3 vObj; varying vec3 vN;
        void main(){ vec3 p = normalize(vObj); float c = textureCube(uSurface, vec3(-p.x, p.yz)).a;
          float a = smoothstep(.5, .72, c) * .85 * smoothstep(.992, .97, normalize(vN).y); float diff = max(dot(normalize(vN), normalize(uLight)), 0.0);
          gl_FragColor = vec4(vec3(.06 + diff * 1.05), a); }`,
    }))
    this.atmo = new THREE.ShaderMaterial({
      side: THREE.BackSide, transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      uniforms: { uMix: { value: this.mix } },
      /* Air is densest where the view ray passes closest to the ground: a bright thin rim, plus a deep blue haze that fades out with
         height and reaches zero at the shell's edge. Premultiplied, so daylight mode paints sky blue instead of washing out to white. */
      vertexShader: `varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: `uniform float uMix; varying vec3 vW; void main(){
        vec3 d = normalize(vW - cameraPosition); float t = max(0.0, -dot(cameraPosition, d));
        float alt = max(0.0, length(cameraPosition + d * t) - ${EARTH_R.toFixed(1)});
        float edge = 1.0 - smoothstep(${(EARTH_R * .1).toFixed(1)}, ${(EARTH_R * .34).toFixed(1)}, alt);
        float rim = exp(-alt / .9), haze = exp(-alt / 5.5) * edge;
        vec3 night = vec3(.10,.34,.95) * haze * .85 + vec3(.45,.8,1.0) * rim * .75;
        vec3 dayC = mix(vec3(.36,.62,.95), vec3(.86,.95,1.0), rim); float dayA = clamp(haze * .8 + rim * .3, 0.0, 1.0);
        gl_FragColor = vec4(mix(night, dayC * dayA, uMix) + (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) - .5) / 255.0, dayA * uMix); }`,
    })
    const atmo = new THREE.Mesh(new THREE.SphereGeometry(EARTH_R * 1.35, 96, 64), this.atmo)
    const pad = this.buildPad()
    this.earth = earth; this.clouds = clouds
    this.scene.add(earth, clouds, atmo, pad)
  }

  /* Launch pad with a lattice service tower, crew arm and landing lights. */
  private buildPad() {
    const pad = new THREE.Group(); pad.position.y = EARTH_R
    const metal = new THREE.MeshStandardMaterial({ color: 0x8a94a6, metalness: .75, roughness: .38 })
    const dark = new THREE.MeshStandardMaterial({ color: 0x39404d, metalness: .6, roughness: .5 })
    const red = new THREE.MeshStandardMaterial({ color: 0xd93a30, metalness: .3, roughness: .45 })
    const base = new THREE.Mesh(new THREE.CylinderGeometry(1.7, 2.05, .5, 48), metal); base.position.y = .05
    const top = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.5, .04, 48), dark); top.position.y = .3
    const stripe = new THREE.Mesh(new THREE.TorusGeometry(1.56, .03, 8, 64), new THREE.MeshBasicMaterial({ color: 0xffb35c })); stripe.rotation.x = Math.PI / 2; stripe.position.y = .31
    pad.add(base, top, stripe)
    const beams = new Map<THREE.Material, THREE.BufferGeometry[]>()
    const beam = (a: THREE.Vector3, b: THREE.Vector3, r: number, mat: THREE.Material) => {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, a.distanceTo(b), 6), mat)
      m.position.lerpVectors(a, b, .5); m.quaternion.setFromUnitVectors(UP, b.clone().sub(a).normalize()); m.updateMatrix()
      const list = beams.get(mat) ?? []; list.push(m.geometry.applyMatrix4(m.matrix)); beams.set(mat, list)
    }
    const cx = -1.45, cz = -.55, half = .17, H = 4.3, levels = 9
    const corner = (k: number, y: number) => new THREE.Vector3(cx + (k === 0 || k === 3 ? -half : half), y, cz + (k < 2 ? -half : half))
    for (let k = 0; k < 4; k++) {
      beam(corner(k, .1), corner(k, H), .025, metal)
      for (let l = 0; l < levels; l++) {
        const y0 = .3 + l * (H - .3) / levels, y1 = .3 + (l + 1) * (H - .3) / levels
        beam(corner(k, y1), corner((k + 1) % 4, y1), .014, metal)
        beam(corner(k, l % 2 ? y0 : y1), corner((k + 1) % 4, l % 2 ? y1 : y0), .012, l % 3 === 0 ? red : metal)
      }
    }
    /* one mesh per material instead of one per beam */
    beams.forEach((list, mat) => { pad.add(new THREE.Mesh(mergeGeometries(list), mat)); list.forEach(g => g.dispose()) })
    const arm = new THREE.Mesh(new THREE.BoxGeometry(1.0, .1, .2), red); arm.position.set(-.98, 2.6, -.35); arm.rotation.y = -.45
    const cap = new THREE.Mesh(new THREE.BoxGeometry(.44, .06, .44), dark); cap.position.set(cx, H + .02, cz)
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(.012, .012, .6, 6), metal); mast.position.set(cx, H + .3, cz)
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(.055, 12, 8), new THREE.MeshBasicMaterial({ color: 0xff5555 })); lamp.position.set(cx, H + .62, cz)
    pad.add(arm, cap, mast, lamp)
    const dots = Array.from({ length: 16 }, (_, k) => new THREE.SphereGeometry(.035, 8, 6).translate(Math.cos(k / 16 * TAU) * 1.68, .32, Math.sin(k / 16 * TAU) * 1.68))
    pad.add(new THREE.Mesh(mergeGeometries(dots), new THREE.MeshBasicMaterial({ color: 0xbfeaff }))); dots.forEach(g => g.dispose())
    return pad
  }

  private buildDestinations() {
    const ground = { value: this.bake(this.low ? 512 : 1024, 'vec4((.62 + (fbm8(p * 3.0) - .5) * .4) * mix(1.0, .62, smoothstep(.5, .56, fbm(p * 1.4 + 5.0))) + craters(p * 5.0) * .16 + craters(p * 13.0) * .1 + craters(p * 34.0) * .06, 0.0, 0.0, 1.0)', 'far') }
    this.moon = new THREE.Mesh(new THREE.SphereGeometry(MOON_R, this.low ? 72 : 128, this.low ? 48 : 96), new THREE.ShaderMaterial({
      uniforms: { ...LOOPS, uLight: this.lightDir, uGround: ground },
      vertexShader: LIT_VERT,
      fragmentShader: FRACTAL + `uniform vec3 uLight; uniform samplerCube uGround; varying vec3 vObj; varying vec3 vN;
        void main(){
          vec3 p = normalize(vObj);
          float v = textureCube(uGround, vec3(-p.x, p.yz)).r + craters(p * 90.0) * .03;
          float diff = max(dot(normalize(vN), normalize(uLight)), 0.0);
          gl_FragColor = vec4(vec3(v * 1.02, v, v * .97) * (.05 + diff * 1.1), 1.0);
        }`,
    }))
    this.moon.position.copy(MOON_C); this.moon.rotation.y = 1.4

    /* Sun: granulation, sunspots and limb darkening on the photosphere, an animated corona and prominence loops. */
    const sun = new THREE.Group()
    const photosphere = new THREE.ShaderMaterial({
      uniforms: { ...LOOPS, uTime: { value: 0 } },
      vertexShader: `varying vec3 vP; varying vec3 vN; varying vec3 vV; void main(){ vP = position; vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: FRACTAL + `uniform float uTime; varying vec3 vP; varying vec3 vN; varying vec3 vV;
        void main(){
          vec3 p = normalize(vP);
          float gran = fbm(p * 38.0 + vec3(uTime * .05, 0.0, uTime * .04));
          float cells = smoothstep(.35, .75, fbm(p * 90.0 - uTime * .06));
          float large = fbm(p * 4.0 + vec3(0.0, uTime * .02, 0.0));
          float sn = fbm(p * 5.5 + 17.0);
          float spots = smoothstep(.70, .76, sn), penumbra = smoothstep(.66, .72, sn);
          vec3 col = mix(vec3(1.0,.45,.08), vec3(1.0,.82,.42), gran * .8 + cells * .35);
          col = mix(col, vec3(1.0,.95,.75), pow(large, 3.0) * 1.2);
          col *= 1.0 - penumbra * .45 - spots * .45;
          float mu = clamp(dot(vN, vV), 0.0, 1.0);
          col *= .38 + .62 * pow(mu, .55);
          col += vec3(1.0,.5,.12) * pow(1.0 - mu, 4.0) * .5;
          gl_FragColor = vec4(col * 1.15, 1.0);
        }`,
    })
    const corona = new THREE.ShaderMaterial({
      uniforms: { ...LOOPS, uTime: { value: 0 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.BackSide,
      vertexShader: `varying vec3 vN; varying vec3 vV; varying vec3 vP; void main(){ vP = position; vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: FRACTAL + `uniform float uTime; varying vec3 vN; varying vec3 vV; varying vec3 vP;
        void main(){
          float f = pow(clamp(-dot(vN, vV) / .65, 0.0, 1.0), 2.4); // zero at the shell's edge, strongest against the Sun
          float rays = fbm(normalize(vP) * vec3(14.0, 3.0, 14.0) + vec3(0.0, uTime * .08, 0.0));
          gl_FragColor = vec4(vec3(1.0,.62,.25) * f * (.7 + rays * .9), f);
        }`,
    })
    this.sunMats.push(photosphere, corona)
    sun.add(new THREE.Mesh(new THREE.SphereGeometry(SUN_R, this.low ? 64 : 128, this.low ? 40 : 96), photosphere))
    sun.add(new THREE.Mesh(new THREE.SphereGeometry(SUN_R * 1.32, 96, 64), corona))
    for (const [size, color] of [[SUN_R * 3.6, 'rgba(255,190,90,0.7)'], [SUN_R * 7.5, 'rgba(255,140,60,0.3)']] as const) {
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowSprite(color), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }))
      glow.scale.setScalar(size); sun.add(glow)
    }
    /* prominence loops anchored around the limb that faces the journey */
    const promMat = new THREE.ShaderMaterial({
      uniforms: { ...LOOPS, uTime: { value: 0 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: FRACTAL + `uniform float uTime; varying vec2 vUv;
        void main(){ float n = fbm(vec3(vUv.x * 12.0 - uTime * .6, vUv.y * 3.0, uTime * .2));
          float a = pow(sin(vUv.y * 3.14159), 2.0) * (.15 + n * .55) * smoothstep(0.0, .1, vUv.x) * smoothstep(1.0, .9, vUv.x);
          gl_FragColor = vec4(mix(vec3(1.0,.22,.04), vec3(1.0,.6,.25), n) * 1.3, a); }`,
    })
    this.sunMats.push(promMat)
    const toJourney = new THREE.Vector3().subVectors(HELIOS_C, SUN_C).normalize()
    for (let k = 0; k < 6; k++) {
      const axis = new THREE.Vector3(Math.sin(k * 2.1), Math.cos(k * 1.7), Math.sin(k * 1.3 + 1)).normalize()
      const base = toJourney.clone().applyAxisAngle(axis, .55 + k * .12).multiplyScalar(SUN_R * .99)
      const across = new THREE.Vector3().crossVectors(base, axis).normalize()
      const out = base.clone().normalize()
      const span = 10 + k * 3, height = 14 + (k % 3) * 9
      const pts = Array.from({ length: 9 }, (_, j) => {
        const ang = (j / 8) * Math.PI
        return base.clone().addScaledVector(across, -Math.cos(ang) * span).addScaledVector(out, Math.sin(ang) * height)
      })
      sun.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 48, 1.6 + (k % 2), 10, false), promMat))
    }
    sun.position.copy(SUN_C)
    this.sun = sun

    this.buildHelios()
    this.scene.add(this.moon, this.sun)
  }

  /* Helios: a heat-shielded observation platform parked in front of the Sun, the light-mode landing site. */
  private buildHelios() {
    const g = new THREE.Group()
    const hull = new THREE.MeshStandardMaterial({ color: 0xc9ced8, metalness: .7, roughness: .35 })
    const dark = new THREE.MeshStandardMaterial({ color: 0x2d3340, metalness: .6, roughness: .5 })
    const deck = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 4.6, .4, 6), hull)
    const under = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 1.6, 1.6, 6), dark); under.position.y = -1
    const c = document.createElement('canvas'); c.width = c.height = 512
    const ctx = c.getContext('2d')!
    ctx.fillStyle = '#1b202b'; ctx.beginPath(); ctx.arc(256, 256, 256, 0, Math.PI * 2); ctx.fill()
    ctx.strokeStyle = '#ffb35c'; ctx.lineWidth = 14; ctx.beginPath(); ctx.arc(256, 256, 230, 0, Math.PI * 2); ctx.stroke()
    ctx.setLineDash([30, 22]); ctx.lineWidth = 6; ctx.beginPath(); ctx.arc(256, 256, 196, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([])
    drawLogo(ctx, 96, 96, 320)
    const padTex = new THREE.CanvasTexture(c); padTex.colorSpace = THREE.SRGBColorSpace
    const pad = new THREE.Mesh(new THREE.CircleGeometry(3.3, 48), new THREE.MeshStandardMaterial({ map: padTex, roughness: .7 }))
    pad.rotation.x = -Math.PI / 2; pad.position.y = .205
    const posts = new THREE.Group()
    for (let k = 0; k < 6; k++) {
      const a = k * Math.PI / 3 + Math.PI / 6
      const p = new THREE.Mesh(new THREE.CylinderGeometry(.04, .04, .45, 6), hull); p.position.set(Math.cos(a) * 4, .42, Math.sin(a) * 4); posts.add(p)
      const r = new THREE.Mesh(new THREE.CylinderGeometry(.03, .03, 4, 6), hull)
      const a2 = a + Math.PI / 3
      r.position.set((Math.cos(a) + Math.cos(a2)) * 2, .64, (Math.sin(a) + Math.sin(a2)) * 2)
      r.rotation.set(0, -(a + Math.PI / 6) + Math.PI / 2, Math.PI / 2); posts.add(r)
    }
    /* sun-facing heat shield, like the Parker Solar Probe's */
    const toSun = new THREE.Vector3().subVectors(SUN_C, HELIOS_C).normalize()
    const carbon = new THREE.MeshStandardMaterial({ color: 0x23262d, roughness: .85, metalness: .2 })
    const hot = new THREE.MeshStandardMaterial({ color: 0xf4efe6, roughness: .6, emissive: 0xff7a2a, emissiveIntensity: .5 })
    /* cylinder groups: side, top (faces the Sun), bottom (faces the deck) */
    const shield = new THREE.Mesh(new THREE.CylinderGeometry(5.6, 5.6, .45, 48, 1), [carbon, hot, carbon])
    shield.position.copy(toSun).multiplyScalar(8.5).add(new THREE.Vector3(0, -2.6, 0))
    shield.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), toSun)
    const strut = new THREE.Mesh(new THREE.CylinderGeometry(.12, .12, 8.5, 8), dark)
    strut.position.copy(shield.position).multiplyScalar(.5).add(new THREE.Vector3(0, -1.3, 0)); strut.quaternion.copy(shield.quaternion)
    const wingMat = new THREE.MeshStandardMaterial({ color: 0x1d3f8f, metalness: .6, roughness: .25, emissive: 0x2a1406, emissiveIntensity: .4 })
    for (const sgn of [-1, 1]) {
      const w = new THREE.Mesh(new THREE.BoxGeometry(6, .06, 2), wingMat); w.position.set(sgn * 7.6, -.6, 0)
      const arm = new THREE.Mesh(new THREE.BoxGeometry(2.2, .14, .14), dark); arm.position.set(sgn * 4.5, -.6, 0)
      g.add(w, arm)
    }
    const dish = new THREE.Mesh(new THREE.SphereGeometry(.9, 24, 12, 0, Math.PI * 2, 0, Math.PI * .35), new THREE.MeshStandardMaterial({ color: 0xe9eef5, side: THREE.DoubleSide, metalness: .4, roughness: .4 }))
    dish.position.set(-2.6, -1.6, 2.2); dish.rotation.x = 2.4
    const lights = [0xff5d5d, 0x5dff9c].map((col, k) => { const b = new THREE.Mesh(new THREE.SphereGeometry(.08, 8, 6), new THREE.MeshBasicMaterial({ color: col })); b.position.set(k ? 4.3 : -4.3, .3, 0); return b })
    const sign = label('HELIOS STATION', '#ffb35c', 1.1); sign.position.set(0, 5.4, -2)
    g.add(deck, under, pad, posts, shield, strut, dish, ...lights, sign)
    g.position.copy(HELIOS_C)
    this.helios = g

    /* solar wind streaming past the platform */
    const N = this.low ? 300 : 700, pos = new Float32Array(N * 3), seed = new Float32Array(N)
    for (let i = 0; i < N; i++) { seed[i] = Math.random(); pos.set([(Math.random() - .5) * 70, (Math.random() - .5) * 40, (Math.random() - .5) * 70], i * 3) }
    const wg = new THREE.BufferGeometry(); wg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); wg.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1))
    this.wind = new THREE.Points(wg, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uTime: { value: 0 }, uPx: { value: 1 }, uDir: { value: toSun.clone().negate() } },
      vertexShader: `attribute float aSeed; uniform float uTime; uniform float uPx; uniform vec3 uDir; varying float vA;
        void main(){ float t = fract(uTime * (.05 + aSeed * .08) + aSeed); vec3 p = position + uDir * (t - .5) * 90.0; vA = sin(t * 3.14159);
          vec4 mv = modelViewMatrix * vec4(p, 1.0); gl_PointSize = uPx * clamp(70.0 / -mv.z, .8, 4.0); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `varying float vA; void main(){ float d = length(gl_PointCoord - .5); gl_FragColor = vec4(1.0,.7,.35, smoothstep(.5, .0, d) * vA * .8); }`,
    }))
    this.wind.position.copy(HELIOS_C)
    this.wind.frustumCulled = false
    this.scene.add(g, this.wind)
  }

  /* Crew waypoint: a small space station with one solar array per club. */
  private buildStation(crew: string[]) {
    const g = new THREE.Group()
    const hull = new THREE.MeshStandardMaterial({ color: 0xdfe3ea, metalness: .5, roughness: .4 })
    const gold = new THREE.MeshStandardMaterial({ color: 0xd8b25a, metalness: .9, roughness: .3 })
    const panel = new THREE.MeshStandardMaterial({ color: 0x1d3f8f, metalness: .6, roughness: .25, emissive: 0x0a1a40, emissiveIntensity: .5 })
    const core = new THREE.Mesh(new THREE.CylinderGeometry(.9, .9, 7, 24), hull); core.rotation.z = Math.PI / 2
    const node = new THREE.Mesh(new THREE.SphereGeometry(1.25, 24, 16), hull)
    const lab = new THREE.Mesh(new THREE.CylinderGeometry(.75, .75, 3.2, 20), gold); lab.position.set(0, 0, 2); lab.rotation.x = Math.PI / 2
    const truss = new THREE.Mesh(new THREE.BoxGeometry(18, .3, .3), new THREE.MeshStandardMaterial({ color: 0x8d97a8, metalness: .8, roughness: .35 }))
    truss.position.y = 1.4
    g.add(core, node, lab, truss)
    const tagColors = ['#9ee6ff', '#ffd27a', '#9cf1b3', '#ff9bd2', '#ffa36c']
    crew.forEach((name, k) => {
      const x = crew.length > 1 ? -8 + k * (16 / (crew.length - 1)) : 0
      const arr = new THREE.Mesh(new THREE.BoxGeometry(2.2, .05, 6), panel.clone()); arr.position.set(x, 1.4, 0); this.clubPanels.push(arr)
      const tag = label(name.toUpperCase(), tagColors[k % tagColors.length], .75); tag.position.set(x, 2.5 + (k % 2) * .9, 0)
      g.add(arr, tag)
    })
    const ring = new THREE.Group()
    ring.add(new THREE.Mesh(new THREE.TorusGeometry(4.2, .28, 12, 64), hull))
    for (let k = 0; k < 4; k++) { const sp = new THREE.Mesh(new THREE.CylinderGeometry(.08, .08, 8.4, 6), hull); sp.rotation.z = k * Math.PI / 4; ring.add(sp) }
    const ringHolder = new THREE.Group(); ringHolder.add(ring); ringHolder.rotation.y = Math.PI / 2; ringHolder.position.x = -2
    g.add(ringHolder)
    for (let k = 0; k < 3; k++) { const l = new THREE.Mesh(new THREE.SphereGeometry(.09, 8, 6), new THREE.MeshBasicMaterial({ color: k === 1 ? 0x5dff9c : 0xff5d5d })); l.position.set(-3.6 + k * 3.6, -.95, 0); g.add(l) }
    g.position.copy(this.curve.getPoint(AT.crew / LAST)).add(new THREE.Vector3(-4, 4.5, -12))
    g.rotation.set(.15, .5, .08)
    this.station = g; this.stationRing = ring
    this.scene.add(g)
  }

  private buildRocket() {
    const { root } = this.rocket
    this.astronaut.root.scale.setScalar(.9)
    this.astronaut.root.position.set(0, this.rocket.cockpitY - .28, 0)
    root.add(this.astronaut.root)
    this.flag.root.position.set(2.15, -ROCKET_HALF + .02, .35)
    this.flag.root.rotation.y = -.45
    root.add(this.flag.root)
    this.scene.add(root)
  }

  private buildExhaust() {
    const N = this.low ? 450 : 900
    const pos = new Float32Array(N * 3), vel = new Float32Array(N * 3), life = new Float32Array(N), max = new Float32Array(N).fill(1), alpha = new Float32Array(N), size = new Float32Array(N)
    for (let i = 0; i < N; i++) size[i] = .6 + Math.random() * .9
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage))
    g.setAttribute('aAlpha', new THREE.BufferAttribute(alpha, 1).setUsage(THREE.DynamicDrawUsage))
    g.setAttribute('aSize', new THREE.BufferAttribute(size, 1))
    const mat = new THREE.ShaderMaterial({
      /* premultiplied output: alpha 0 adds light, alpha 1 covers, so the two themes can cross-fade */
      transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      uniforms: { uPx: { value: 1 }, uMix: { value: 0 } },
      vertexShader: `attribute float aAlpha; attribute float aSize; uniform float uPx; varying float vA;
        void main(){ vA = aAlpha; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_PointSize = aAlpha <= 0.0 ? 0.0 : min(aSize * uPx * (220.0 / max(-mv.z, .5)) * (1.6 - aAlpha), 96.0); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform float uMix; varying float vA;
        void main(){ float d = length(gl_PointCoord - .5); float a = smoothstep(.5, .0, d) * vA;
          vec3 hot = mix(vec3(1.0,.62,.25), vec3(1.0,.95,.8), vA * vA);
          vec3 smoke = vec3(.55,.5,.48);
          vec3 c = mix(hot, mix(smoke, hot, vA), uMix);
          a *= mix(.9, .7, uMix); gl_FragColor = vec4(c * a, a * uMix); }`,
    })
    const points = new THREE.Points(g, mat)
    points.frustumCulled = false
    this.exhaust = { points, pos, vel, life, max, alpha, cursor: 0, carry: 0 }
    this.scene.add(points)
  }

  private buildDust() {
    const N = this.low ? 1000 : 2600, pos = new Float32Array(N * 3), p = new THREE.Vector3()
    for (let i = 0; i < N; i++) {
      this.curve.getPoint(Math.random(), p)
      p.x += (Math.random() - .5) * 90; p.y += (Math.random() - .5) * 60; p.z += (Math.random() - .5) * 40
      pos.set([p.x, p.y, p.z], i * 3)
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    this.dust = new THREE.Points(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { uPx: { value: 1 }, uMix: { value: 0 } },
      vertexShader: `uniform float uPx; varying float vD; void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); vD = -mv.z; gl_PointSize = uPx * clamp(60.0 / vD, .6, 3.5); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform float uMix; varying float vD; void main(){ float d = length(gl_PointCoord - .5); float a = smoothstep(.5, .1, d) * smoothstep(140.0, 10.0, vD);
        gl_FragColor = vec4(mix(vec3(.8,.9,1.0), vec3(.35,.3,.28), uMix), a * .7); }`,
    }))
    this.scene.add(this.dust)
  }

  private buildSatellites(list: { name: string; featured?: boolean }[]) {
    const colors = [0x6fd3ff, 0xffb35c, 0x9cf1b3, 0xd7a2ff, 0xff8fab, 0xffe066, 0x7fffd4, 0xa0b4ff, 0xffa36c]
    const center = this.curve.getPoint(AT.projects / LAST)
    list.forEach(({ name, featured }, i) => {
      const color = colors[i % colors.length]
      const g = new THREE.Group()
      const body = new THREE.Mesh(new THREE.BoxGeometry(.9, .7, .7), new THREE.MeshStandardMaterial({ color: 0xd8b25a, metalness: .9, roughness: .3 }))
      const panelMat = new THREE.MeshStandardMaterial({ color: 0x1d3f8f, metalness: .6, roughness: .25, emissive: color, emissiveIntensity: .12 })
      const p1 = new THREE.Mesh(new THREE.BoxGeometry(2.2, .04, .8), panelMat); p1.position.x = 1.6
      const p2 = p1.clone(); p2.position.x = -1.6
      const dish = new THREE.Mesh(new THREE.ConeGeometry(.35, .3, 20, 1, true), new THREE.MeshStandardMaterial({ color: 0xe9eef5, side: THREE.DoubleSide }))
      dish.position.y = .5; dish.rotation.x = Math.PI
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(.09, 8, 6), new THREE.MeshBasicMaterial({ color }))
      lamp.position.set(0, .2, .38)
      g.add(body, p1, p2, dish, lamp)
      if (featured) { const tag = label(name.toUpperCase(), '#' + color.toString(16).padStart(6, '0')); tag.position.y = 1.5; g.add(tag) }
      g.scale.setScalar(featured ? 1 : .7)
      g.userData = { center, radius: 7 + i * 1.05, speed: .24 - i * .009, angle: i * 2.4, phase: i * 2.4, tilt: ((i % 5) - 2) * .3, size: featured ? 1 : .7, hot: 0, panel: panelMat }
      this.satellites.push(g); this.scene.add(g)
    })
  }

  /* Arena waypoint: one small ringed planet per coding profile, circling the rocket. */
  private buildProfiles(list: SceneOptions['profiles']) {
    const center = this.curve.getPoint(AT.arena / LAST), ball = new THREE.SphereGeometry(.8, 32, 20), hoop = new THREE.TorusGeometry(1.25, .035, 8, 64)
    list.forEach((p, i) => {
      const root = new THREE.Group(), body = new THREE.Group(), color = new THREE.Color(p.ring)
      const mat = new THREE.MeshStandardMaterial({ color, roughness: .5, metalness: .25, emissive: color, emissiveIntensity: .25 })
      const ring = new THREE.Mesh(hoop, new THREE.MeshStandardMaterial({ color: 0xdfe6f2, metalness: .8, roughness: .3 })); ring.rotation.x = 1.25
      body.add(new THREE.Mesh(ball, mat), ring)
      const badge = new THREE.Sprite(new THREE.SpriteMaterial({ map: badgeTexture(p), transparent: true })); badge.scale.setScalar(1.15)
      root.add(body, badge)
      this.profilePlanets.push({ root, body, badge, mat, center, radius: 4.6 + (i % 3) * 1.7, angle: i / list.length * TAU, lift: ((i * 3) % 7 - 3) * .85, hot: 0 })
      this.scene.add(root)
    })
  }

  private buildConstellation(skills: SceneOptions['skills']) {
    const count = skills.length
    const group = new THREE.Group()
    const center = this.curve.getPoint(AT.skills / LAST)
    group.position.copy(center)
    const pts: THREE.Vector3[] = []
    for (let i = 0; i < count; i++) {
      const th = i * 2.399963, y = 1 - (i / (count - 1)) * 2, r = Math.sqrt(1 - y * y), rad = 11 + (i % 4) * 2.5
      pts.push(new THREE.Vector3(Math.cos(th) * r * rad, y * rad * .7, Math.sin(th) * r * rad))
    }
    const linePos: number[] = []
    this.skillPts = pts; this.neighbours = pts.map(() => [])
    pts.forEach((p, i) => {
      pts.map((q, j) => ({ j, d: p.distanceTo(q) })).filter(o => o.j > i).sort((a, b) => a.d - b.d).slice(0, 2)
        .forEach(({ j }) => { linePos.push(p.x, p.y, p.z, pts[j].x, pts[j].y, pts[j].z); this.neighbours[i].push(j); this.neighbours[j].push(i) })
    })
    const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(linePos, 3))
    const lines = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: 0x7fd8ff, transparent: true, opacity: .35 }))
    const pg = new THREE.BufferGeometry().setFromPoints(pts)
    const nodes = new THREE.Points(pg, new THREE.PointsMaterial({ size: 2.4, map: glowSprite('rgba(170,235,255,1)'), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }))
    /* highlight shown on the star under the pointer, with its links lit up */
    this.skillGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowSprite('rgba(255,205,130,1)'), transparent: true, depthWrite: false }))
    this.skillGlow.scale.setScalar(.001)
    const hot = new THREE.BufferGeometry(); hot.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 6), 3)); hot.setDrawRange(0, 0)
    this.skillLinks = new THREE.LineSegments(hot, new THREE.LineBasicMaterial({ color: 0xffc27a, transparent: true, opacity: 0 }))
    this.skillLinks.frustumCulled = false
    group.add(lines, nodes, this.skillGlow, this.skillLinks)
    skills.forEach((k, i) => {
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: badgeTexture(k), transparent: true, depthWrite: false }))
      sprite.position.copy(pts[i]); sprite.renderOrder = 2; group.add(sprite)
      this.skillStars.push({ sprite, hot: 0, ping: 0 })
    })
    /* sparks that carry a click along the links */
    const spark = new THREE.SpriteMaterial({ map: glowSprite('rgba(255,214,140,1)'), transparent: true, depthWrite: false })
    for (let k = 0; k < 24; k++) { const sprite = new THREE.Sprite(spark); sprite.visible = false; sprite.scale.setScalar(2.2); sprite.renderOrder = 3; group.add(sprite); this.signals.push({ sprite, from: 0, to: 0, t: -1, hops: 0 }) }
    this.glowMats.push(nodes.material, lines.material)
    this.constellation = group
    this.scene.add(group)
  }

  private buildAsteroids() {
    const geo = new THREE.IcosahedronGeometry(1, 1)
    const pa = geo.attributes.position as THREE.BufferAttribute, v = new THREE.Vector3()
    for (let i = 0; i < pa.count; i++) {
      v.fromBufferAttribute(pa, i)
      const k = 1 + .28 * Math.sin(v.x * 4.1 + v.y * 2.3) * Math.cos(v.z * 3.7 - v.x)
      pa.setXYZ(i, v.x * k, v.y * k * .85, v.z * k)
    }
    geo.computeVertexNormals()
    const N = this.low ? 110 : 240
    const mesh = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ color: 0x8a8278, roughness: .95, metalness: .05, flatShading: true }), N)
    const data: JourneyScene['asteroids']['data'] = []
    const p = new THREE.Vector3(), t = new THREE.Vector3(), n = new THREE.Vector3(), b = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0)
    for (let i = 0; i < N; i++) {
      const u = (AT.arena - .65 + Math.random() * 1.3) / LAST
      this.curve.getPoint(u, p); this.curve.getTangent(u, t)
      n.crossVectors(t, up).normalize(); b.crossVectors(n, t).normalize()
      const ang = Math.random() * Math.PI * 2, rad = 6 + Math.pow(Math.random(), .7) * 46
      const pos = p.clone().addScaledVector(n, Math.cos(ang) * rad).addScaledVector(b, Math.sin(ang) * rad * .6)
      data.push({ p: pos, r: new THREE.Euler(Math.random() * 6, Math.random() * 6, Math.random() * 6), spin: new THREE.Vector3(Math.random() - .5, Math.random() - .5, Math.random() - .5).multiplyScalar(.6), s: .35 + Math.pow(Math.random(), 2.2) * 3.4, grow: 1, heat: 0 })
      mesh.setColorAt(i, WHITE)
    }
    this.asteroids = { mesh, data }
    this.placeAsteroids(0)

    /* pooled shards for asteroids the visitor shoots */
    const shards = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ color: 0xb39a80, roughness: .9, flatShading: true, emissive: 0xff6a1f, emissiveIntensity: .35 }), 72)
    shards.frustumCulled = false; shards.visible = false
    const zero = new THREE.Matrix4().makeScale(0, 0, 0)
    this.debris = { mesh: shards, cursor: 0, bits: Array.from({ length: 72 }, (_, k) => { shards.setMatrixAt(k, zero); return { p: new THREE.Vector3(), v: new THREE.Vector3(), spin: new THREE.Vector3(), life: 0, max: 1, s: 0 } }) }
    this.scene.add(mesh, shards)
  }

  private placeAsteroids(time: number) {
    const { mesh, data } = this.asteroids, m4 = this.tmp.m, e = this.tmp.e
    for (let k = 0; k < data.length; k++) {
      const a = data[k]
      e.set(a.r.x + time * a.spin.x, a.r.y + time * a.spin.y, a.r.z + time * a.spin.z)
      /* rocks right in front of the camera shrink away instead of blocking the view */
      const room = clamp(a.p.distanceTo(this.camPos) / (a.s * 5))
      m4.makeRotationFromEuler(e).scale(this.tmp.s.setScalar(Math.max(.001, a.s * clamp(a.grow) * room * room))).setPosition(a.p)
      mesh.setMatrixAt(k, m4)
    }
    mesh.instanceMatrix.needsUpdate = true
  }

  private buildRings(titles: string[]) {
    const colors = [0x9ee6ff, 0xffd27a, 0x9cf1b3, 0xff9bd2, 0xffa36c, 0xc3b5ff]
    const p = new THREE.Vector3(), t = new THREE.Vector3()
    titles.forEach((title, i) => {
      const color = colors[i % colors.length]
      const u = (AT.milestones - .45 + i / Math.max(1, titles.length - 1) * .85) / LAST
      this.curve.getPoint(u, p); this.curve.getTangent(u, t)
      const mesh = new THREE.Mesh(new THREE.TorusGeometry(3.4, .09, 12, 72), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: .55, blending: THREE.AdditiveBlending, depthWrite: false }))
      mesh.position.copy(p); mesh.lookAt(p.clone().add(t))
      const tag = label(title.toUpperCase(), '#' + color.toString(16).padStart(6, '0'), .8)
      tag.position.copy(p).add(new THREE.Vector3(0, 4.2, 0))
      this.rings.push({ mesh, u, pulse: 0 }); this.glowMats.push(mesh.material)
      this.scene.add(mesh, tag)
    })
  }

  /* ── interaction ──────────────────────────────── */

  private buildInteraction() {
    const touch = matchMedia('(pointer: coarse)').matches, act = touch ? 'Tap' : 'Click'
    const near = (at: number, reach: number) => (s: number) => Math.abs(s - at) < reach
    const targets: Target[] = [
      { kind: 'astronaut', index: 0, title: 'Harivansh, mission commander', hint: `${act} to say hi`, priority: true, slack: .004, active: () => true, center: o => this.astronaut.root.localToWorld(o.set(0, .42, 0)), radius: () => .34 },
      { kind: 'rocket', index: 0, title: 'HB-02 rocket', hint: `Drag to spin · ${act.toLowerCase()} to boost`, draggable: true, active: () => true, center: o => this.rocket.root.localToWorld(o.set(0, -.25, 0)), radius: () => 1.15 },
      { kind: 'planet', index: 0, title: 'Earth', hint: 'Drag to spin', draggable: true, active: () => true, center: o => o.set(0, 0, 0), radius: () => EARTH_R },
      { kind: 'planet', index: 1, title: 'The Moon', hint: 'Drag to spin', draggable: true, active: () => this.mix < .5, center: o => o.copy(MOON_C), radius: () => MOON_R * this.moon.scale.x },
      { kind: 'planet', index: 2, title: 'The Sun', hint: 'Drag to spin', draggable: true, active: () => this.mix >= .5, center: o => o.copy(SUN_C), radius: () => SUN_R * this.sun.scale.x },
      { kind: 'station', index: 0, title: 'Crew station', hint: `Drag to turn · ${act.toLowerCase()} to spin the ring`, draggable: true, active: near(AT.crew, 1), center: o => o.copy(this.station.position), radius: () => 3.6 },
    ]
    this.satellites.forEach((g, i) => targets.push({ kind: 'satellite', index: i, title: this.opts.projects[i].name, hint: `${act} to open the project`, slack: .012, active: near(AT.projects, 1.2), center: o => o.copy(g.position), radius: () => 1.5 * g.scale.x }))
    this.clubPanels.forEach((m, i) => targets.push({ kind: 'club', index: i, title: this.opts.crew[i], hint: 'Club solar array', draggable: true, slack: .004, active: near(AT.crew, 1), center: o => m.getWorldPosition(o), radius: () => 1.5 }))
    this.skillPts.forEach((p, i) => targets.push({ kind: 'skill', index: i, title: this.opts.skills[i].name, hint: `${this.opts.skills[i].uses} · ${act.toLowerCase()} to trace its links`, slack: .006, active: near(AT.skills, .8), center: o => this.constellation.localToWorld(o.copy(p)), radius: () => this.skillStars[i].sprite.scale.x * .5 }))
    this.profilePlanets.forEach((p, i) => targets.push({ kind: 'profile', index: i, title: this.opts.profiles[i].name, hint: `${this.opts.profiles[i].hint} · ${act.toLowerCase()} for stats`, slack: .008, active: near(AT.arena, 1), center: o => o.copy(p.root.position), radius: () => 1.05 * p.root.scale.x }))
    this.asteroids.data.forEach((a, i) => targets.push({ kind: 'asteroid', index: i, title: 'Asteroid', hint: `${act} to blast it`, slack: .006, active: near(AT.arena, 1.1), center: o => o.copy(a.p), radius: () => a.grow > .6 ? a.s : 0 }))
    this.rings.forEach((ring, i) => targets.push({ kind: 'ring', index: i, title: this.opts.achievements[i], hint: 'Milestone gate', active: near(AT.milestones, 1), center: o => o.copy(ring.mesh.position), radius: () => 3.4 * ring.mesh.scale.x, ring: { normal: new THREE.Vector3(0, 0, 1).applyQuaternion(ring.mesh.quaternion), tube: .35 } }))

    this.planetSpin = [this.earth, this.moon, this.sun].map(mesh => ({ mesh, axis: new THREE.Vector3(0, 1, 0), speed: 0 }))
    this.interaction = new Interaction(this.canvas, this.camera, targets, {
      hover: t => { if (t?.kind === 'skill') this.linkSkill(t.index) },
      click: this.onClick,
      grab: (t, point) => {
        if (t.kind === 'rocket') this.yawVel = 0
        if (t.kind === 'planet') { this.grabNormal.copy(point).sub(this.planetSpin[t.index].mesh.position).normalize(); this.planetSpin[t.index].speed = 0 }
        if (t.kind === 'station' || t.kind === 'club') this.spin.station = 0
      },
      drag: this.onDrag,
      release: () => { this.pitchTo = 0 },
    }, this.opts.tip)
  }

  private onClick = ({ kind, index }: Target) => {
    const landed = this.s > LAST - .3
    if (kind === 'astronaut' || (kind === 'rocket' && landed)) {
      this.wave = 2.8
      if (landed && !this.reducedMotion) gsap.timeline({ overwrite: true }).to(this, { astroHop: 1, duration: .55, ease: 'power2.out' }).to(this, { astroHop: 0, duration: .7, ease: 'power2.in' })
    } else if (kind === 'rocket') this.ignite()
    else if (kind === 'station' || kind === 'club') this.spin.ring = 5
    else if (kind === 'skill') this.sendSignal(index, 2)
    else if (kind === 'ring') this.rings[index].pulse = 1
    else if (kind === 'asteroid') this.shatter(index)
    this.opts.onAction(kind, index)
  }

  private onDrag = ({ kind, index }: Target, dx: number, dy: number, dt: number) => {
    if (kind === 'rocket') {
      this.yaw += dx * .011
      this.yawVel = THREE.MathUtils.lerp(this.yawVel, clamp(dx * .011 / dt, -14, 14), .35)
      this.pitchTo = clamp(this.pitchTo + dy * .006, -.7, .7)
    } else if (kind === 'station' || kind === 'club') {
      this.station.rotation.y += dx * .006
      this.spin.station = THREE.MathUtils.lerp(this.spin.station, clamp(dx * .006 / dt, -5, 5), .35)
    } else if (kind === 'planet') {
      /* roll the globe so the grabbed spot follows the pointer */
      const spin = this.planetSpin[index], right = this.tmp.v.setFromMatrixColumn(this.camera.matrixWorld, 0).multiplyScalar(dx)
      const move = right.addScaledVector(this.tmp.s.setFromMatrixColumn(this.camera.matrixWorld, 1), -dy)
      const axis = this.tmp.t.crossVectors(this.grabNormal, move)
      if (axis.lengthSq() < 1e-6) return
      const angle = Math.hypot(dx, dy) * .0022
      spin.axis.copy(axis.normalize())
      spin.mesh.rotateOnWorldAxis(spin.axis, angle)
      if (index === 0) this.clouds.rotateOnWorldAxis(spin.axis, angle * 1.05)
      spin.speed = THREE.MathUtils.lerp(spin.speed, Math.min(2.5, angle / dt), .35)
    }
  }

  /* Engine burst: a hop on the pad, a surge with a barrel roll in flight. */
  ignite() {
    gsap.killTweensOf(this, 'boost,hop')
    this.boost = 1
    gsap.to(this, { boost: 0, duration: 1.7, ease: 'power2.in' })
    if (this.reducedMotion) return
    gsap.timeline().to(this, { hop: 1, duration: .8, ease: 'power2.out' }).to(this, { hop: 0, duration: 1, ease: 'power1.inOut' })
    if (this.s > .4) this.yawVel += 11
  }

  /** Highlight a model from the page, or clear with null. */
  point(kind: TargetKind | null, index = 0) {
    this.pointed = kind ? { kind, index } : null
    if (kind === 'skill') this.linkSkill(index)
  }

  private isHot(kind: TargetKind, index: number) {
    const t = this.interaction.hovered ?? this.pointed
    return t?.kind === kind && t.index === index ? 1 : 0
  }

  private sendSignal(from: number, hops: number, skip = -1) {
    this.skillStars[from].ping = 1
    if (hops <= 0) return
    for (const to of this.neighbours[from]) {
      if (to === skip) continue
      const free = this.signals.find(s => s.t < 0)
      if (!free) return
      Object.assign(free, { from, to, t: 0, hops })
    }
  }

  private linkSkill(i: number) {
    const attr = this.skillLinks.geometry.attributes.position as THREE.BufferAttribute, p = this.skillPts[i]
    this.neighbours[i].forEach((j, k) => { const q = this.skillPts[j]; attr.setXYZ(k * 2, p.x, p.y, p.z); attr.setXYZ(k * 2 + 1, q.x, q.y, q.z) })
    attr.needsUpdate = true
    this.skillLinks.geometry.setDrawRange(0, this.neighbours[i].length * 2)
    this.skillGlow.position.copy(p)
  }

  private shatter(i: number) {
    const a = this.asteroids.data[i], d = this.debris
    a.grow = -3; a.heat = 0
    this.asteroids.mesh.setColorAt(i, WHITE)
    for (let n = 0; n < 16; n++) {
      const b = d.bits[d.cursor]; d.cursor = (d.cursor + 1) % d.bits.length
      b.v.set(Math.random() - .5, Math.random() - .5, Math.random() - .5).normalize()
      b.p.copy(a.p).addScaledVector(b.v, a.s * .4)
      b.v.multiplyScalar((2.5 + Math.random() * 5) * (.6 + a.s * .35))
      b.spin.set(Math.random() * 6 - 3, Math.random() * 6 - 3, Math.random() * 6 - 3)
      b.life = b.max = .9 + Math.random() * .9; b.s = a.s * (.1 + Math.random() * .22)
    }
  }

  /* Everything the pointer has set in motion, eased back to rest. */
  private updateInteractive(dt: number, time: number) {
    const hot = this.interaction.hovered, held = this.interaction.grabbed

    if (held?.kind !== 'rocket') {
      this.yaw += this.yawVel * dt
      this.yawVel *= Math.exp(-1.5 * dt)
      /* once it has slowed down, drift back until the logo faces the viewer again */
      const settle = 1 - smooth(.15, 1.6, Math.abs(this.yawVel))
      this.yaw += (Math.round(this.yaw / TAU) * TAU - this.yaw) * ease(1.6 * settle, dt)
    }
    this.pitch += (this.pitchTo - this.pitch) * ease(7, dt)
    this.wave = Math.max(0, this.wave - dt)

    if (held?.kind !== 'station' && held?.kind !== 'club') { this.station.rotation.y += this.spin.station * dt; this.spin.station *= Math.exp(-1.2 * dt) }
    this.stationRing.rotation.z += this.spin.ring * dt; this.spin.ring *= Math.exp(-.9 * dt)
    this.planetSpin.forEach((p, i) => {
      if (Math.abs(p.speed) < .0005 || (held?.kind === 'planet' && held.index === i)) return
      p.mesh.rotateOnWorldAxis(p.axis, p.speed * dt)
      if (i === 0) this.clouds.rotateOnWorldAxis(p.axis, p.speed * dt * 1.05)
      p.speed *= Math.exp(-.8 * dt)
    })

    for (let i = 0; i < this.clubPanels.length; i++) {
      const on = hot?.kind === 'club' && hot.index === i ? 1 : 0, m = this.clubPanels[i]
      m.material.emissiveIntensity += (.5 + on * 5 - m.material.emissiveIntensity) * ease(9, dt)
      m.position.y += (1.4 + on * .35 - m.position.y) * ease(9, dt)
    }

    if (Math.abs(this.s - AT.skills) < 1.6) {
      const skill = (hot ?? this.pointed)?.kind === 'skill' ? 1 : 0, glow = this.skillGlow
      glow.scale.setScalar(Math.max(.001, glow.scale.x + (skill * (6 + Math.sin(time * 5) * .5) - glow.scale.x) * ease(12, dt)))
      this.skillLinks.material.opacity += (skill * .95 - this.skillLinks.material.opacity) * ease(12, dt)
      this.skillStars.forEach((k, i) => {
        k.hot += (this.isHot('skill', i) - k.hot) * ease(11, dt); k.ping *= Math.exp(-3.2 * dt)
        /* never let one fill the view as the camera flies past it */
        const close = clamp(k.sprite.getWorldPosition(this.tmp.near).distanceTo(this.camPos) / 11, .12, 1)
        k.sprite.scale.setScalar((1.55 + k.hot * 1.1 + k.ping * .9) * close)
      })
      for (const g of this.signals) {
        if (g.t < 0) continue
        g.t += dt * 2.4
        if (g.t >= 1) { g.t = -1; g.sprite.visible = false; this.sendSignal(g.to, g.hops - 1, g.from); continue }
        g.sprite.visible = true
        g.sprite.position.lerpVectors(this.skillPts[g.from], this.skillPts[g.to], smooth(0, 1, g.t))
      }
    }
    if (Math.abs(this.s - AT.arena) < 2.2) this.profilePlanets.forEach((p, i) => {
      p.hot += (this.isHot('profile', i) - p.hot) * ease(9, dt)
      if (!this.reducedMotion) p.angle += dt * .13 * (1 - p.hot * .95)
      p.root.position.set(p.center.x + Math.cos(p.angle) * p.radius, p.center.y + p.lift + Math.sin(time * .7 + i) * .15, p.center.z + Math.sin(p.angle) * p.radius)
      p.root.scale.setScalar(1 + p.hot * .45)
      p.body.rotation.y += dt * (.4 + p.hot * 2.5); p.mat.emissiveIntensity = .25 + p.hot * .8
      p.badge.position.subVectors(this.camera.position, p.root.position).setLength(.95)
    })

    if (Math.abs(this.s - AT.arena) < 2) {
      const { mesh, data } = this.asteroids
      let tinted = false
      for (let i = 0; i < data.length; i++) {
        const a = data[i], to = hot?.kind === 'asteroid' && hot.index === i ? 1 : 0
        if (a.grow < 1) a.grow = Math.min(1, a.grow + dt)
        if (Math.abs(a.heat - to) < .005) continue
        a.heat += (to - a.heat) * ease(10, dt)
        mesh.setColorAt(i, this.tint.copy(WHITE).lerp(HOT_ROCK, a.heat).multiplyScalar(1 + a.heat * .9)); tinted = true
      }
      if (tinted && mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    }
    const d = this.debris
    let alive = false
    for (let k = 0; k < d.bits.length; k++) {
      const b = d.bits[k]
      if (b.life <= 0) continue
      alive = true
      b.life -= dt; b.p.addScaledVector(b.v, dt); b.v.multiplyScalar(Math.exp(-.9 * dt))
      const t = b.max - b.life
      this.tmp.m.makeRotationFromEuler(this.tmp.e.set(b.spin.x * t, b.spin.y * t, b.spin.z * t)).scale(this.tmp.s.setScalar(b.s * clamp(b.life / b.max * 1.6))).setPosition(b.p)
      d.mesh.setMatrixAt(k, this.tmp.m)
    }
    if (alive) d.mesh.instanceMatrix.needsUpdate = true
    d.mesh.visible = alive
  }

  /* ── theme ────────────────────────────────────── */

  setTheme(light: boolean) {
    gsap.to(this, { mix: light ? 1 : 0, duration: this.reducedMotion ? 0 : THEME_SECONDS, ease: 'sine.inOut', overwrite: 'auto', onUpdate: () => this.applyThemeMaterials() })
  }

  private applyThemeMaterials() {
    const m = this.mix
    this.bg.material.uniforms.uMix.value = m
    this.stars.material.uniforms.uMix.value = m
    this.atmo.uniforms.uMix.value = m
    this.exhaust.points.material.uniforms.uMix.value = m
    this.dust.material.uniforms.uMix.value = m
    /* Blending can only switch, not fade, so dip these to invisible around the halfway point where it flips. */
    this.glowFade = smooth(0, .22, Math.abs(m - .5))
    const blending = m < .5 ? THREE.AdditiveBlending : THREE.NormalBlending
    for (const mat of this.glowMats as (THREE.Material & { color: THREE.Color })[]) {
      const base = (mat.userData.base ??= { color: mat.color.clone(), opacity: mat.opacity }) as { color: THREE.Color; opacity: number }
      mat.color.copy(base.color).multiplyScalar(1 - .5 * m)
      mat.opacity = base.opacity * this.glowFade
      if (mat.blending !== blending) { mat.blending = blending; mat.needsUpdate = true }
    }
    this.renderer.toneMappingExposure = 1.05 + m * .15
    this.hemi.intensity = .55 + m * .6
    tintOf(this.hemi.color, TINT.hemi, m)
    tintOf(this.key.color, TINT.key, m)
    tintOf(this.rim.color, TINT.rim, m)
    this.moon.scale.setScalar(Math.max(.001, 1 - m)); this.moon.visible = m < .995
    this.sun.scale.setScalar(Math.max(.001, m)); this.sun.visible = m > .005
    this.helios.scale.setScalar(Math.max(.001, m)); this.helios.visible = this.wind.visible = m > .005
    for (const mat of [this.rocket.flame.material, this.rocket.core.material] as THREE.ShaderMaterial[]) mat.uniforms.uMix.value = m
    this.curve.points[this.curve.points.length - 1].lerpVectors(MOON_END, SUN_END, m)
  }

  /* ── frame ────────────────────────────────────── */

  private resize = () => {
    const parent = this.canvas.parentElement!
    this.w = parent.clientWidth; this.h = parent.clientHeight
    this.mobile = this.w < 820
    this.maxPx = Math.min(window.devicePixelRatio, this.low ? 1.5 : 1.75)
    /* .7 keeps the picture readable on ordinary screens, where there are no spare pixels to give away */
    const px = this.px = Math.max(Math.min(.7, this.maxPx), this.maxPx * LEVELS[this.quality.level].scale)
    this.renderer.setPixelRatio(px)
    this.renderer.setSize(this.w, this.h, false)
    this.camera.aspect = this.w / this.h
    for (const m of [this.stars.material, this.exhaust.points.material, this.dust.material, this.wind.material]) m.uniforms.uPx.value = px
  }

  /* Stop rendering entirely while a full-screen dialog covers the scene. */
  setPaused(paused: boolean) {
    if (paused === this.paused) return
    this.paused = paused
    this.interaction.setEnabled(!paused)
    if (paused) cancelAnimationFrame(this.raf)
    else if (this.started) this.resume()
  }

  private resume() { this.lastFrame = 0; this.raf = requestAnimationFrame(this.loop) }

  /* Uses the display's own frame timestamps: they are evenly spaced, unlike a clock read inside the callback. */
  private loop = (now: number) => {
    if (this.disposed || this.paused) return
    this.raf = requestAnimationFrame(this.loop)
    const raw = this.lastFrame ? (now - this.lastFrame) / 1000 : 1 / 60
    if (this.quality.halfRate && this.lastFrame && raw < 1 / 34) return
    this.lastFrame = now
    if (this.loading && now < this.loading) { /* still compiling in the background: judge the device once that is over */ } else this.quality.sample(raw) // before drawing: changing the resolution clears the canvas
    const dt = Math.min(Math.max(raw, .001), .05)
    this.elapsed += dt
    this.update(dt, this.elapsed)
    this.welcome()
    this.renderer.render(this.scene, this.camera)
  }

  private applyQuality() {
    const { blur, detail } = LEVELS[this.quality.level]
    document.documentElement.classList.toggle('lite', !blur)
    this.detail = detail
    for (const points of [this.stars, this.dust]) points.geometry.setDrawRange(0, Math.round(points.geometry.attributes.position.count * detail))
    this.resize()
  }

  private tmp = {
    near: new THREE.Vector3(), p: new THREE.Vector3(), t: new THREE.Vector3(), q: new THREE.Quaternion(), q2: new THREE.Quaternion(), v: new THREE.Vector3(), m: new THREE.Matrix4(), e: new THREE.Euler(), s: new THREE.Vector3(), nozzle: new THREE.Vector3(), dir: new THREE.Vector3(), target: new THREE.Vector3(), look: new THREE.Vector3(), off: new THREE.Vector3(), axis: new THREE.Vector3(), q3: new THREE.Quaternion() }

  private update(dt: number, time: number) {
    const { p, t, q, q2, v } = this.tmp
    /* follow the scroll position through a short filter: wheel notches and touch flicks arrive in steps */
    this.s = this.s < 0 || this.reducedMotion ? journey.s : this.s + (journey.s - this.s) * ease(11, dt)
    this.interaction.update(this.s, dt)
    this.updateInteractive(dt, time)
    this.parallax.x += (journey.pointer.x - this.parallax.x) * ease(3.5, dt); this.parallax.y += (journey.pointer.y - this.parallax.y) * ease(3.5, dt)
    const s = clamp(this.s, 0, LAST), u = s / LAST
    const i = Math.min(LAST - 1, Math.floor(s)), f = smooth(0, 1, s - i)
    this.speed += (clamp(Math.abs(journey.velocity) / 2600) - this.speed) * ease(5, dt)
    const speed = this.speed
    const landT = smooth(LAST - .55, LAST - .05, s)
    const exitT = smooth(LAST - .18, LAST, s)

    /* rocket placement + attitude */
    this.curve.getPoint(u, p); this.curve.getTangent(u, t)
    const rocket = this.rocket.root
    rocket.position.copy(p)
    if (!this.reducedMotion) rocket.position.y += Math.sin(time * 1.6) * .06 * (1 - landT) * smooth(.04, .3, s)
    q.setFromUnitVectors(v.set(0, 1, 0), t)
    q2.setFromAxisAngle(t, Math.sin(time * .7) * .12 + s * .6)
    q.premultiply(q2)
    const upright = Math.max(1 - smooth(0, .45, s), landT)
    q.slerp(q2.identity(), upright)
    this.attitude.slerp(q, ease(7.6, dt))
    rocket.position.addScaledVector(v.copy(UP).lerp(t, 1 - upright).normalize(), this.hop * 1.7)
    /* on the pad the logo side is turned to the camera; dragging adds spin, and in flight the nose leans towards the pointer */
    const free = (1 - upright) * (this.reducedMotion ? 0 : 1)
    rocket.quaternion.copy(this.attitude).multiply(q2.setFromAxisAngle(UP, this.yaw + 1.05 * (1 - smooth(0, 1, s))))
    rocket.quaternion.premultiply(q2.setFromAxisAngle(this.tmp.axis.setFromMatrixColumn(this.camera.matrixWorld, 0), this.pitch * (.25 + .75 * (1 - upright)) + this.parallax.y * .1 * free))
    rocket.quaternion.premultiply(q2.setFromAxisAngle(this.tmp.axis.setFromMatrixColumn(this.camera.matrixWorld, 2), -this.parallax.x * .16 * free))

    /* astronaut: rides in the dome, hops out on arrival */
    const astro = this.astronaut
    const inside = v.set(0, this.rocket.cockpitY - .28, 0)
    const out = this.tmp.s.set(1.35, -ROCKET_HALF + .26, .95)
    astro.root.position.lerpVectors(inside, out, exitT)
    astro.root.position.y += Math.sin(exitT * Math.PI) * 1.1 + this.astroHop * .9
    astro.root.scale.setScalar(.9 + exitT * .15)
    astro.root.rotation.set(0, -.35 * exitT + Math.sin(time * .9) * .15 * (1 - exitT), 0)
    const hi = Math.max(exitT, smooth(0, .4, this.wave) * smooth(2.8, 2.5, this.wave))
    astro.armR.rotation.z = THREE.MathUtils.lerp(.35, 2.5 + Math.sin(time * 7) * .4, hi)
    astro.armL.rotation.z = THREE.MathUtils.lerp(-.35, -.6, exitT)
    /* glances towards the pointer */
    astro.helmet.rotation.y = Math.sin(time * .6) * .15 + this.parallax.x * .55
    astro.helmet.rotation.x = this.parallax.y * .25

    this.flag.root.scale.setScalar(Math.max(.001, smooth(.4, 1, exitT)))
    this.flag.root.visible = this.flag.root.scale.x > .01
    const cloth = this.flag.cloth.geometry.attributes.position as THREE.BufferAttribute
    for (let k = 0; k < cloth.count; k++) { const x = cloth.getX(k) + .32; cloth.setZ(k, Math.sin(x * 7 - time * 1.2) * .025 * x) }
    cloth.needsUpdate = true

    /* engine */
    const idle = .32 + Math.sin(time * 20) * .04
    const flight = .55 + speed * .7 + Math.sin(time * 31) * .05
    const throttle = THREE.MathUtils.lerp(idle, flight, smooth(.02, .2, s)) * (1 - landT) + this.boost * .75
    this.rocket.flame.scale.set(1 + speed * .3, Math.max(.001, throttle * 2.2), 1 + speed * .3)
    this.rocket.core.scale.set(1, Math.max(.001, throttle * 1.4), 1)
    this.rocket.flame.visible = this.rocket.core.visible = throttle > .02
    for (const mat of [this.rocket.flame.material, this.rocket.core.material] as THREE.ShaderMaterial[]) mat.uniforms.uTime.value = time
    ;(this.rocket.throat.material as THREE.MeshBasicMaterial).color.setRGB(.2 + throttle * 1.2, .1 + throttle * .6, .05 + throttle * .2)
    /* legs fold out during the final descent */
    const legT = smooth(LAST - .6, LAST - .2, s)
    for (const leg of this.rocket.legs) leg.rotation.z = THREE.MathUtils.lerp(Math.PI - .03, .63, legT)
    ;(this.rocket.beacon.material as THREE.MeshBasicMaterial).color.setHSL(0, 1, .35 + .3 * (Math.sin(time * 5) > .4 ? 1 : 0))
    this.updateExhaust(dt, throttle)

    /* lights follow the rocket */
    const moonDir = v.set(.55, .55, .65).normalize()
    const sunDir = this.tmp.t.copy(SUN_C).sub(p).normalize()
    const kd = moonDir.lerp(sunDir, this.mix * smooth(5.5, 8.5, s)).normalize()
    this.lightDir.value.copy(kd)
    this.key.position.copy(p).addScaledVector(kd, 60); this.key.target.position.copy(p)
    this.rim.position.copy(p).add(v.set(-30, 10, -40)); this.rim.target.position.copy(p)
    this.key.intensity = 2.4 + this.mix * .8

    /* world animation */
    if (!this.reducedMotion) {
      this.clouds.rotation.y += dt * .018
      this.moon.rotation.y += dt * .004
      this.constellation.rotation.y += dt * .05
    }
    for (const mat of this.sunMats) mat.uniforms.uTime.value = time
    this.wind.material.uniforms.uTime.value = time
    if (!this.reducedMotion) { this.stationRing.rotation.z += dt * .15; this.station.rotation.y += dt * .02 }
    this.stars.material.uniforms.uTime.value = time
    for (const sat of this.satellites) {
      const d = sat.userData, over = this.interaction.hovered?.kind === 'satellite' && this.satellites[this.interaction.hovered.index] === sat ? 1 : 0
      /* slow down, grow and light up under the pointer so it is easy to click */
      d.hot += (over - d.hot) * ease(9, dt)
      d.angle += dt * d.speed * (1 - d.hot * .92)
      sat.scale.setScalar(d.size * (1 + d.hot * .35)); d.panel.emissiveIntensity = .12 + d.hot * 1.1
      const a = d.angle
      sat.position.set(d.center.x + Math.cos(a) * d.radius, d.center.y + Math.sin(a) * d.radius * Math.sin(d.tilt) + Math.sin(a * 2) * 1.2, d.center.z + Math.sin(a) * d.radius)
      sat.rotation.y = -a; sat.rotation.z = Math.sin(time * .5 + d.phase) * .2
    }
    if (Math.abs(s - AT.arena) < 2.6) this.placeAsteroids(time)
    for (const r of this.rings) {
      const passed = smooth(r.u * LAST - .1, r.u * LAST + .05, s)
      const over = this.interaction.hovered?.kind === 'ring' && this.rings[this.interaction.hovered.index] === r ? 1 : 0
      r.pulse += ((over ? .35 : 0) - r.pulse) * ease(3.2, dt)
      r.mesh.material.opacity = Math.min(1, .35 + passed * .55 + r.pulse * .5 + Math.sin(time * 3 + r.u * 40) * .08) * this.glowFade
      r.mesh.scale.setScalar(1 + passed * .15 + r.pulse * .3)
      r.mesh.rotation.z += dt * .3
    }

    /* camera rig: blended per-section offsets, gentle parallax, speed FOV kick */
    const camOff = CAM_PATH.getPoint(u, this.tmp.off)
    if (this.mobile) camOff.multiplyScalar(1.25)
    if (this.intro > 0) camOff.lerp(INTRO_FROM, this.intro)
    const target = this.tmp.target.copy(p).add(camOff)
    target.x += this.parallax.x * .9; target.y -= this.parallax.y * .5
    const look = this.tmp.look.copy(p); look.y += .35 + this.intro * 4
    if (this.camPos.lengthSq() === 0) { this.camPos.copy(target); this.camLook.copy(look) }
    this.camPos.lerp(target, ease(6.9, dt)); this.camLook.lerp(look, ease(6.9, dt))
    this.camera.position.copy(this.camPos)
    /* engine rumble: slow overlapping waves rather than per-frame noise, which reads as stutter */
    const rumble = this.reducedMotion ? 0 : speed * .035 + this.boost * .03
    if (rumble > .002) this.camera.position.add(v.set(Math.sin(time * 17) + Math.sin(time * 29.3) * .5, Math.sin(time * 21.7) + Math.cos(time * 33.1) * .5, 0).multiplyScalar(rumble))
    this.camera.lookAt(this.camLook)
    this.camera.fov = 45 + speed * 9
    this.bg.position.copy(this.camera.position)
    this.fill.position.copy(this.camera.position); this.fill.target.position.copy(p)
    this.fill.intensity = .45 + this.mix * 1.1

    const sides = journey.sides
    const sideTarget = this.mobile ? 0 : THREE.MathUtils.lerp(sides[i] ?? 1, sides[i + 1] ?? 1, f)
    this.side += (sideTarget - this.side) * ease(4.6, dt)
    this.camera.setViewOffset(this.w, this.h, -this.side * this.w * (.21 + .12 * landT), // the contact panel is wider, so the landed rocket moves further out
       this.mobile ? this.h * .2 : 0, this.w, this.h)
    this.camera.updateProjectionMatrix()
  }

  private updateExhaust(dt: number, throttle: number) {
    const ex = this.exhaust, N = ex.life.length
    const nozzle = this.rocket.root.localToWorld(this.tmp.nozzle.set(0, this.rocket.nozzleY - .1, 0))
    const dir = this.tmp.dir.set(0, -1, 0).applyQuaternion(this.rocket.root.quaternion)
    if (this.lastNozzle.lengthSq() === 0) this.lastNozzle.copy(nozzle)
    ex.carry += throttle * (this.low ? 200 : 380) * this.detail * dt
    const spawn = Math.floor(ex.carry); ex.carry -= spawn
    for (let n = 0; n < spawn; n++) {
      const k = ex.cursor; ex.cursor = (ex.cursor + 1) % N
      const lerpT = (n + Math.random()) / Math.max(1, spawn)
      ex.pos[k * 3] = THREE.MathUtils.lerp(this.lastNozzle.x, nozzle.x, lerpT) + (Math.random() - .5) * .2
      ex.pos[k * 3 + 1] = THREE.MathUtils.lerp(this.lastNozzle.y, nozzle.y, lerpT) + (Math.random() - .5) * .2
      ex.pos[k * 3 + 2] = THREE.MathUtils.lerp(this.lastNozzle.z, nozzle.z, lerpT) + (Math.random() - .5) * .2
      const sp = 4 + throttle * 9
      ex.vel[k * 3] = dir.x * sp + (Math.random() - .5) * 1.6
      ex.vel[k * 3 + 1] = dir.y * sp + (Math.random() - .5) * 1.6
      ex.vel[k * 3 + 2] = dir.z * sp + (Math.random() - .5) * 1.6
      ex.max[k] = .5 + Math.random() * .8; ex.life[k] = ex.max[k]
    }
    this.lastNozzle.copy(nozzle)
    for (let k = 0; k < N; k++) {
      if (ex.life[k] <= 0) { ex.alpha[k] = 0; continue }
      ex.life[k] -= dt
      const drag = Math.exp(-dt * 1.8)
      ex.vel[k * 3] *= drag; ex.vel[k * 3 + 1] *= drag; ex.vel[k * 3 + 2] *= drag
      ex.pos[k * 3] += ex.vel[k * 3] * dt; ex.pos[k * 3 + 1] += ex.vel[k * 3 + 1] * dt; ex.pos[k * 3 + 2] += ex.vel[k * 3 + 2] * dt
      ex.alpha[k] = Math.max(0, ex.life[k] / ex.max[k])
    }
    const g = ex.points.geometry
    g.attributes.position.needsUpdate = true
    g.attributes.aAlpha.needsUpdate = true
  }

  dispose() {
    this.disposed = true
    cancelAnimationFrame(this.raf)
    window.removeEventListener('resize', this.resize)
    gsap.killTweensOf(this)
    this.interaction.dispose()
    this.bakes.forEach(b => b.target.dispose()); this.scene.environment?.dispose()
    this.scene.traverse(o => {
      const mesh = o as THREE.Mesh
      mesh.geometry?.dispose()
      const mats = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : []
      mats.forEach(m => { Object.values(m).forEach(val => { if (val instanceof THREE.Texture) val.dispose() }); m.dispose() })
    })
    this.renderer.dispose()
  }
}
