/**
 * Joyshed: Kick Game — root controller.
 *
 * This is the only authored object in the scene. Every panel, the ball, the
 * uprights, the reticle and the foot proxies are created here at runtime from
 * the handful of assets wired in below, which keeps the scene reconstructible
 * and the whole experience readable in one place.
 *
 * Flow: Splash -> Choose Mode -> place a surface -> ball on the tee ->
 * Ready -> listen for a kick -> ball flies -> result -> Try Again.
 */
import {SIK} from "SpectaclesInteractionKit.lspkg/SIK"
import WorldCameraFinderProvider from "SpectaclesInteractionKit.lspkg/Providers/CameraProvider/WorldCameraFinderProvider"
import {BALL_LENGTH, BallFlight, KickResult} from "./BallFlight"
import {GoalPosts, verdictDetail, verdictLabel} from "./GoalPosts"
import {DEFAULT_KICK_CONFIG, KickImpulse, KickSensor} from "./KickSensor"
import * as Palette from "./Palette"
import {SfxBank} from "./SfxBank"
import {groundRotation, SurfacePlacer} from "./SurfacePlacer"
import {
  cornerButtonOuterEdge,
  createBlankTexture,
  PANEL_HEIGHT,
  PANEL_WIDTH,
  UIAssets,
  UIButton,
  UIImage,
  UIPanel,
  UISlider
} from "./UIFactory"
import {ScoreBook} from "./ScoreBook"
import {WindLines} from "./WindLines"
import {BallGlow, createGlowTexture} from "./BallGlow"

type GameState =
  | "splash"
  | "settings"
  | "leaderboard"
  | "about"
  | "signin"
  | "mode"
  | "placing"
  | "ready"
  | "listening"
  | "flying"
  | "results"

/** Centimeters in a yard, for the distance readout. */
const CM_PER_YARD = 91.44

/** How far in front of the user panels sit, cm. */
const PANEL_DISTANCE = 100

/** Centimetres in a yard, for the distance slider. */
const CM_PER_YARD_EXACT = 91.44

/** Distance slider range and granularity, in yards. */
const MIN_GOAL_YARDS = 20
const MAX_GOAL_YARDS = 75
const GOAL_YARD_STEP = 5
const DEFAULT_GOAL_YARDS = 20

/** Rounds a yardage onto the slider's own steps and range. */
function snapYards(yards: number): number {
  const clamped = Math.max(MIN_GOAL_YARDS, Math.min(MAX_GOAL_YARDS, yards))
  return MIN_GOAL_YARDS + Math.round((clamped - MIN_GOAL_YARDS) / GOAL_YARD_STEP) * GOAL_YARD_STEP
}

/**
 * Buttons that commit the player to something and get the heavier press sound.
 * Everything else — navigation, settings, home, back, the difficulty and wind
 * controls — gets the lighter one.
 */
const SELECT_PRESS_LABELS = ["Start", "Field Goal", "Punt"]

/** Sign-in panel layout, in centimetres. Keys are laid out from their pitch. */
const SIGNIN_HEADER_INSET = 4.0
const INITIALS_BAR_Y = 14.0
const INITIALS_BAR_WIDTH = 18
const INITIALS_BAR_HEIGHT = 4.6
const INITIALS_TEXT_SIZE = 120
const LETTERS_TOP_Y = 8.6
const KEYS_PER_ROW = 9
const KEY_GAP = 0.85
const KEY_TEXT_SIZE = 47
const NUMBER_LABEL_Y = -1.6
const NUMBER_DISPLAY_Y = -10.4
const NUMBER_TEXT_SIZE = 520
const NUMPAD_TOP_Y = -5.0
const NUMPAD_COLUMNS = 3
const SIGNIN_NEXT_Y = -18.4
const SIGNIN_NEXT_WIDTH = 9

/** Aspect of the square plate art, needed to work out the key grid's pitch. */
const SQUARE_PLATE_ASPECT = 787 / 913

/** How much of each half of the name the player may enter. */
const MAX_INITIALS = 3
const MAX_JERSEY_DIGITS = 2

/** Gap between the three difficulty plates, cm. */
const DIFFICULTY_BUTTON_GAP = 1.4

/** Layout of the three side-by-side buttons on the main menu. */
const MENU_BUTTON_GAP = 1.4
const MENU_BUTTON_Y = -15.0

// --- Leaderboard ---------------------------------------------------------
/** How many places the board shows. The device remembers more than it lists. */
const LEADERBOARD_ROWS = 10
/** Y of the "Player"/"Distance" column headings. */
const LEADERBOARD_HEADING_Y = 11.6
/** Y of the first place row. */
const LEADERBOARD_TOP_Y = 8.6
/** Vertical pitch between places, cm. */
const LEADERBOARD_ROW_PITCH = 2.6
/** How far each column sits either side of the panel's centre line, cm. */
const LEADERBOARD_COLUMN_X = 6.4
const LEADERBOARD_TEXT_SIZE = 46
const LEADERBOARD_HEADING_TEXT_SIZE = 40

/** The three difficulty steps, and what each one does to a kick. */
type Difficulty = "low" | "medium" | "high"

const DIFFICULTY_ORDER: Difficulty[] = ["low", "medium", "high"]

const DIFFICULTY_LABEL: {[key: string]: string} = {low: "Low", medium: "Medium", high: "High"}

/**
 * Harder settings widen the random yaw on every kick and take a little off the
 * power, so the uprights are both easier to miss sideways and harder to reach.
 * Low is exactly how the game behaved before difficulty existed.
 */
const DIFFICULTY_TUNING: {[key: string]: {lateralScatterDeg: number; powerScale: number}} = {
  low: {lateralScatterDeg: 0, powerScale: 1.0},
  medium: {lateralScatterDeg: 5, powerScale: 0.94},
  high: {lateralScatterDeg: 11, powerScale: 0.86}
}

/** Wind acceleration range when wind is switched on, cm/s^2. */
const WIND_MIN_ACCEL = 30
const WIND_MAX_ACCEL = 120

/** How far in front of the uprights the wind streaks hang, cm. */
const WIND_FIELD_STANDOFF = 120

/** The alpha the placed mat starts at, matching the aiming marker. */
const GROUND_LOGO_FADE_FROM = 0.4

/** How long the ready panel takes to fade in, seconds. */
const PANEL_FADE_SECONDS = 0.5

/** How far the ground logo floats above the surface, cm. */
const GROUND_LOGO_LIFT = 0.4

/** How far below eye level panels sit, cm. */
const PANEL_DROP = 12

@component
export class KickGameManager extends BaseScriptComponent {
  @ui.separator
  @ui.label("<b>Required assets</b>")
  @input
  @hint("World Query Module asset, used for surface placement on device.")
  @allowUndefined
  worldQueryModule: Asset

  @input
  @hint("The football GLB, as an Object Prefab.")
  ballPrefab: ObjectPrefab

  @input
  @hint("Unit cylinder mesh — cloned for every goal post.")
  postMesh: RenderMesh

  @input
  @hint("Unit plane mesh — cloned for every panel, button plate and image.")
  quadMesh: RenderMesh

  @input
  @hint("Alpha-blended unlit material for the UI art. A clone carries each texture.")
  quadMaterial: Material

  @input
  @hint("Typeface for every string in the experience.")
  @allowUndefined
  font: Font

  @input
  @hint("Display face for the jersey number on the sign-in panel.")
  @allowUndefined
  numberFont: Font

  @input
  @hint("Base material. A tinted clone is applied to each goal post.")
  postMaterial: Material

  @input
  @hint("Audio slots for the whole experience.")
  sfx: SfxBank

  @input
  @hint("The Foot Tracking component. Leave empty to run camera-only.")
  @allowUndefined
  footTracking: ScriptComponent

  @input
  @hint("Trail Effect controller. Draws the ribbon behind a kicked ball.")
  @allowUndefined
  trailController: ScriptComponent

  @input
  @hint("Object the trail's reference points hang off. Driven to follow the ball.")
  @allowUndefined
  trailFollower: SceneObject

  @ui.separator
  @ui.label("<b>UI artwork</b>")
  @input
  @allowUndefined
  @hint("3:4 backdrop behind every panel except the main menu.")
  panelTexture: Texture

  @input
  @allowUndefined
  @hint("3:4 artwork for the main menu, which carries no header or image of its own.")
  splashPanelTexture: Texture

  @input
  @allowUndefined
  @hint("Half-width plate, for buttons that sit side by side.")
  midButtonTexture: Texture

  @input
  @allowUndefined
  @hint("Squarer plate behind the Field Goal and Punt buttons.")
  squareButtonTexture: Texture

  @input
  @allowUndefined
  @hint("Icon on the home button in every panel's corner.")
  homeIconTexture: Texture

  @input
  @allowUndefined
  @hint("Cog icon for the settings shortcut on the results panel.")
  settingsIconTexture: Texture

  @input
  @allowUndefined
  @hint("Arrow icon for stepping back out of settings to where you came from.")
  backIconTexture: Texture

  @input
  @allowUndefined
  @hint("Trophy icon for the leaderboard button, under Settings on the main menu.")
  trophyIconTexture: Texture

  @input
  @allowUndefined
  @hint("Logo laid flat on the surface the ball is teed up on.")
  groundLogo: Texture

  @input
  @hint("Alpha-blended, depth-tested material for the ground logo.")
  decalMaterial: Material

  @input
  @hint("Width of the logo the ball is teed up on, in cm. Also sizes the aiming marker.")
  groundLogoSizeCm: number = 150

  @input
  @widget(new SliderWidget(0, 5, 0.1))
  @hint("Seconds the placed logo takes to fade from faint to full after placement.")
  groundLogoFadeSeconds: number = 2.0

  @ui.separator
  @ui.label("<b>Button sizes (cm)</b>")
  @input
  @widget(new SliderWidget(6, 30, 0.5))
  @hint("Width of the lone main action on a panel: Start before a kick, Try Again after one.")
  primaryButtonWidthCm: number = 16

  @input
  @widget(new SliderWidget(6, 20, 0.5))
  @hint("Width of half-width buttons: the main menu pair and the settings controls.")
  midButtonWidthCm: number = 14.5

  @input
  @widget(new SliderWidget(6, 20, 0.5))
  @hint("Width of the square mode plates: Field Goal, Punt.")
  squareButtonWidthCm: number = 14

  @input
  @widget(new SliderWidget(4, 16, 0.25))
  @hint("Width of the three difficulty plates, which sit in a row and need to stay narrow.")
  difficultyButtonWidthCm: number = 7.05

  @input
  @widget(new SliderWidget(2, 12, 0.15))
  @hint("Size of the home button in every panel's corner.")
  homeButtonSizeCm: number = 4.05



  @input
  @allowUndefined
  @hint("Images for the About Joyshed carousel. Add as many as you like; Next cycles them forever.")
  aboutImages: Texture[]

  @input
  @allowUndefined
  @hint("Hero image on the splash panel.")
  splashImage: Texture

  @input
  @allowUndefined
  @hint("Image on the Field Goal mode button.")
  fieldGoalImage: Texture

  @input
  @allowUndefined
  @hint("Image on the Punt mode button.")
  puntImage: Texture

  @input
  @allowUndefined
  @hint("Image on the pre-kick Ready panel.")
  readyImage: Texture

  @ui.separator
  @ui.label("<b>Tuning</b>")
  @input
  @hint("Distance from the tee to the uprights, in cm.")
  goalDistanceCm: number = 1000

  @input
  @widget(new SliderWidget(0.2, 1.5, 0.05))
  @hint("Scales the uprights off regulation size. Shrink this to play indoors.")
  goalScale: number = 1.0

  @input
  @hint("World scale applied to the football so it measures ~28cm nose to nose.")
  ballScale: number = 0.28

  @input
  @widget(new SliderWidget(0.5, 3, 0.05))
  @hint("Size of the pulsing halo around the ball, relative to the ball itself.")
  ballGlowScale: number = 1.0

  @input
  @widget(new SliderWidget(0.5, 3, 0.05))
  @hint("Ball exit speed as a multiple of foot speed at contact.")
  footPower: number = 1.35

  @input
  @widget(new SliderWidget(0.4, 2.5, 0.05))
  @hint("Scales the auto-calibrated kick strength. 1 is tuned so a gentle step-and-lean clears the bar.")
  cameraPowerScale: number = 1.0

  @ui.separator
  @ui.label("<b>Button label sizes</b>")
  @input
  @widget(new SliderWidget(12, 90, 1))
  @hint("Label size on the lone main action: Start, Try Again.")
  primaryButtonTextSize: number = 60

  @input
  @widget(new SliderWidget(12, 90, 1))
  @hint("Label size on half-width buttons: the main menu pair.")
  midButtonTextSize: number = 40

  @input
  @widget(new SliderWidget(12, 90, 1))
  @hint("Label size on the square mode plates: Field Goal, Punt.")
  squareButtonTextSize: number = 36

  @input
  @widget(new SliderWidget(12, 90, 1))
  @hint("Label size on the settings controls, which sit on narrower plates.")
  settingsButtonTextSize: number = 30

  @ui.separator
  @input
  @widget(new SliderWidget(0, 1, 0.05))
  @hint("How far a kick's aim is bent toward the uprights. 0 disables the assist entirely.")
  aimAssist: number = 0.4

  @input
  @widget(new SliderWidget(0, 20, 0.5))
  @hint("Ceiling on the aim assist, in degrees. Keep low so plainly wide kicks stay wide.")
  aimAssistMaxDeg: number = 5

  @ui.separator
  @ui.label("<b>Debug harness</b>")
  @input
  @hint("Editor only: walks the whole flow unattended so every screen is reachable without hands.")
  debugAutoPlay: boolean = false

  @input
  @hint("Seconds to hold on each screen during auto-play.")
  debugStepSeconds: number = 2.5

  @input
  @hint("Editor only: stop auto-play on the surface-placement step so the reticle can be inspected.")
  debugStopAtPlacement: boolean = false

  @input
  @hint("Editor only: fire a scripted kick at the end of auto-play. Off leaves the ball on the tee.")
  debugAutoKick: boolean = true

  @input
  @hint("Exit speed of the scripted debug kick, in cm/s.")
  debugKickSpeed: number = 1500

  @input
  @widget(new SliderWidget(10, 70, 1))
  @hint("Launch angle of the scripted debug kick, in degrees.")
  debugKickAngle: number = 40

  @input
  @widget(new SliderWidget(-45, 45, 1))
  @hint("Sideways aim of the scripted debug kick, in degrees. Positive swings toward the kicker's left.")
  debugKickYawDeg: number = 0

  // --- Runtime state -----------------------------------------------------

  private state: GameState = "splash"
  private cameraTransform: Transform
  private gameRoot: SceneObject
  private uiRoot: SceneObject
  private anchor: SceneObject

  private splashPanel: UIPanel
  private modePanel: UIPanel
  private readyPanel: UIPanel
  private resultsPanel: UIPanel
  private distanceText: Text

  private placer: SurfacePlacer
  private ball: BallFlight | null = null
  private goal: GoalPosts | null = null
  private sensor: KickSensor | null = null

  private teePosition: vec3 = vec3.zero()
  private groundY: number = 0
  private kickDirection: vec3 = vec3.forward()

  private blankTexture: Texture = createBlankTexture()
  /** Player identity and every attempt, ready for a leaderboard backend. */
  readonly scoreBook = new ScoreBook()
  private signInPanel: UIPanel
  private initialsText: Text
  private numberText: Text
  private nextButton: UIButton | null = null
  private chosenInitials = ""
  private chosenNumber = ""

  private aboutPanel: UIPanel
  private aboutImage: UIImage | null = null
  private aboutIndex = 0
  private settingsPanel: UIPanel
  private leaderboardPanel: UIPanel
  /** One row of the board: the two column cells, reused as the board changes. */
  private leaderboardRows: {player: Text; distance: Text}[] = []
  /** Shown in place of the rows before anyone has made a kick on this device. */
  private leaderboardEmptyText: Text | null = null
  private distanceSlider: UISlider | null = null
  private goalDistanceYards = DEFAULT_GOAL_YARDS
  /** Where the slider returns to on a fresh session, seeded from the Inspector. */
  private defaultGoalYards = DEFAULT_GOAL_YARDS
  /** Where the settings back button goes, set by whoever opened settings. */
  private settingsReturnState: GameState = "splash"
  private difficulty: Difficulty = "low"
  private windEnabled = false
  private difficultyButtons: {[key: string]: UIButton} = {}
  private windButton: UIButton | null = null
  private windLines: WindLines | null = null
  private ballGlow: BallGlow | null = null

  private surfaceNormal: vec3 = vec3.up()
  private groundLogoObject: SceneObject | null = null
  private groundLogoMaterial: Material | null = null
  private groundLogoFadeEvent: SceneEvent | null = null
  private groundLogoFadeElapsed = 0
  private groundLogoFading = false
  private lastTrailPosition: vec3 = vec3.zero()
  private trailSeedEvent: DelayedCallbackEvent | null = null
  private leftFootProxy: SceneObject | null = null
  private rightFootProxy: SceneObject | null = null

  onAwake(): void {
    this.createEvent("OnStartEvent").bind(() => this.onStart())
    this.createEvent("UpdateEvent").bind(() => this.onUpdate())
  }

  private onStart(): void {
    this.cameraTransform = WorldCameraFinderProvider.getInstance().getTransform()

    // Distance is a player-facing setting now, so the authored centimetres seed
    // the slider rather than competing with it. Snapping here keeps the readout
    // honest: what the panel says is exactly where the posts are.
    this.defaultGoalYards = snapYards(this.goalDistanceCm / CM_PER_YARD_EXACT)
    this.goalDistanceYards = this.defaultGoalYards
    this.goalDistanceCm = this.goalDistanceYards * CM_PER_YARD_EXACT

    this.gameRoot = global.scene.createSceneObject("KickGameRuntime")
    this.uiRoot = global.scene.createSceneObject("UI")
    this.uiRoot.setParent(this.gameRoot)
    this.anchor = global.scene.createSceneObject("Anchor")
    this.anchor.setParent(this.gameRoot)

    this.placer = new SurfacePlacer(
      this.gameRoot,
      (this.worldQueryModule as WorldQueryModule) ?? null,
      this.cameraTransform,
      this.quadMesh,
      this.decalMaterial,
      this.groundLogo ?? null,
      this.groundLogoSizeCm,
      this.font ?? null
    )

    this.setupFootProxies()
    this.setupPlacementInput()
    this.buildPanels()

    this.trailSeedEvent = this.createEvent("DelayedCallbackEvent")
    this.trailSeedEvent.bind(() => this.seedTrail())
    this.resetTrail()
    this.sfx.startMusic()
    this.sfx.playWelcomeVo()
    this.enterSplash()

    if (this.debugAutoPlay && global.deviceInfoSystem.isEditor()) {
      this.runAutoPlay()
    }
  }

  /**
   * Editor-only walkthrough. Hands and feet do not exist in the preview, so
   * this drives the same public transitions a user would, on a timer, and
   * finishes with a scripted kick — every screen becomes reachable without
   * play-acting a kick in front of the camera.
   */
  private runAutoPlay(): void {
    const step = Math.max(0.5, this.debugStepSeconds)
    // Auto-play skips the sign-in screen, so it stands in a player — otherwise
    // nothing gets recorded and the scorebook path never runs in testing.
    this.scoreBook.setPlayer("QA", "00")
    const at = (seconds: number, action: () => void) => {
      const delayed = this.createEvent("DelayedCallbackEvent")
      delayed.bind(action)
      delayed.reset(seconds)
    }

    at(step, () => this.enterModeSelect())
    at(step * 2, () => this.enterPlacing())
    if (this.debugStopAtPlacement) {
      return
    }
    const confirmAt = step * 3
    at(confirmAt, () => this.confirmPlacement())
    if (!this.debugAutoKick) {
      return
    }
    // Placement no longer opens the ready screen straight away — it waits for
    // the ground logo to fade up. The kick has to queue behind that, or it
    // fires into a ball that the ready step then re-tees underneath it.
    const readyAt = confirmAt + Math.max(0, this.groundLogoFadeSeconds) + PANEL_FADE_SECONDS
    at(readyAt + step * 0.5, () => this.enterListening())
    at(readyAt + step, () => {
      const radians = (this.debugKickAngle * Math.PI) / 180
      const yaw = (this.debugKickYawDeg * Math.PI) / 180
      const aimed = quat.angleAxis(yaw, vec3.up()).multiplyVec3(this.kickDirection).normalize()
      const heading = aimed.uniformScale(this.debugKickSpeed * Math.cos(radians))
      this.onKick(new vec3(heading.x, this.debugKickSpeed * Math.sin(radians), heading.z))
    })
  }

  // --- Setup -------------------------------------------------------------

  /**
   * Foot Tracking drives whatever SceneObjects it is handed, so we give it two
   * empty proxies and read their transforms as the feet.
   */
  private setupFootProxies(): void {
    if (!this.footTracking) {
      return
    }
    this.leftFootProxy = global.scene.createSceneObject("LeftFootProxy")
    this.leftFootProxy.setParent(this.gameRoot)
    this.rightFootProxy = global.scene.createSceneObject("RightFootProxy")
    this.rightFootProxy.setParent(this.gameRoot)

    // Foot Tracking ships as a JavaScript custom component, so its methods hang
    // off `.api` rather than the component itself. Fall back to the component
    // for a TypeScript build of the package.
    const tracker = this.footApi()
    if (tracker && typeof tracker.setShoes === "function") {
      tracker.setShoes(this.leftFootProxy, this.rightFootProxy)
    }
  }

  /**
   * The Trail Effect's callable surface. Like Foot Tracking it is a JavaScript
   * custom component, so its methods may sit behind `.api` on older builds.
   */
  private trailApi(): any {
    if (!this.trailController) {
      return null
    }
    const component = this.trailController as any
    if (typeof component.resetTrail === "function") {
      return component
    }
    return component.api ?? null
  }

  /**
   * Parks the trail's reference points on the ball, turning them so the ribbon
   * presents its face to the viewer rather than going edge-on at the top of
   * the arc.
   */
  private followBallWithTrail(ballPosition: vec3): void {
    if (!this.trailFollower) {
      return
    }
    const transform = this.trailFollower.getTransform()
    transform.setWorldPosition(ballPosition)

    // The reference points are offset along the follower's local Y, so aiming
    // that axis square to both travel and line of sight gives a ribbon that
    // always faces the camera.
    const travel = ballPosition.sub(this.lastTrailPosition)
    this.lastTrailPosition = ballPosition
    if (travel.length < 0.01) {
      return
    }
    const toCamera = this.cameraTransform.getWorldPosition().sub(ballPosition)
    let side = travel.normalize().cross(toCamera)
    if (side.length < 0.0001) {
      return
    }
    side = side.normalize()
    transform.setWorldRotation(quat.rotationFromTo(vec3.up(), side))
  }

  /**
   * Clears the ribbon and hides it, parking it on the tee ready for the next
   * kick.
   *
   * The seeding is deliberately deferred a frame. The trail component fills its
   * whole ribbon from wherever its reference points are at the instant it is
   * reset, and a transform written this frame has not reached those child
   * objects yet — seeding from the stale transform is what leaves a streak
   * stretching back to the world origin.
   */
  private resetTrail(position?: vec3): void {
    if (this.trailController) {
      // Re-enabled first: the component's per-frame update is switched off when
      // a kick lands, and it has to be running again to rebuild its geometry.
      this.trailController.enabled = true
    }
    if (position && this.trailFollower) {
      this.lastTrailPosition = position
      this.trailFollower.getTransform().setWorldPosition(position)
    }

    const trail = this.trailApi()
    if (trail && typeof trail.hideTrail === "function") {
      trail.hideTrail()
    }
    if (this.trailSeedEvent) {
      this.trailSeedEvent.reset(0)
    }
  }

  /** Rebuilds the ribbon at the follower's settled position. Runs a frame late. */
  private seedTrail(): void {
    const trail = this.trailApi()
    if (trail && typeof trail.resetTrail === "function") {
      trail.resetTrail()
    }
  }

  /**
   * Starts drawing behind the ball. The follower has been sitting on the tee
   * since the ready screen, so its reference points are already settled where
   * the ribbon should begin and the reset here reads them correctly.
   */
  private startTrail(ballPosition: vec3): void {
    this.lastTrailPosition = ballPosition
    if (this.trailController) {
      this.trailController.enabled = true
    }
    const trail = this.trailApi()
    if (!trail) {
      return
    }
    if (typeof trail.resetTrail === "function") {
      trail.resetTrail()
    }
    if (typeof trail.showTrail === "function") {
      trail.showTrail()
    }
  }

  /**
   * Freezes the ribbon where it is. The trail component rebuilds its mesh every
   * frame from the current reference points, so left running it would collapse
   * the trail onto the resting ball within a second — switching its update off
   * is what leaves the arc hanging in the air to be admired.
   */
  private freezeTrail(): void {
    if (this.trailController) {
      this.trailController.enabled = false
    }
  }

  /**
   * The Foot Tracking script's callable surface, or null when it is absent.
   * Newer builds expose the methods on the component itself; older JavaScript
   * custom components put them behind the (now deprecated) `.api` object, so
   * the component is checked first and `.api` is only touched as a fallback.
   */
  private footApi(): any {
    if (!this.footTracking) {
      return null
    }
    const component = this.footTracking as any
    if (typeof component.isTracking === "function" || typeof component.setShoes === "function") {
      return component
    }
    return component.api ?? null
  }

  /**
   * A pinch from either hand confirms surface placement. Touch is bound too so
   * the flow is clickable in the Studio preview, where there are no hands.
   */
  private setupPlacementInput(): void {
    const hands = SIK.HandInputData
    hands.getHand("left").onPinchDown.add(() => this.confirmPlacement())
    hands.getHand("right").onPinchDown.add(() => this.confirmPlacement())
    this.createEvent("TouchStartEvent").bind(() => this.confirmPlacement())
  }

  private buildPanels(): void {
    const audio = {
      onHover: () => this.sfx.playButtonHover(),
      onPress: (label: string) => {
        if (SELECT_PRESS_LABELS.indexOf(label) >= 0) {
          this.sfx.playSelectPress()
        } else {
          this.sfx.playAltPress()
        }
      }
    }
    const assets: UIAssets = {
      quadMesh: this.quadMesh,
      quadMaterial: this.quadMaterial,
      font: this.font ?? null,
      numberFont: this.numberFont ?? null,
      panelTexture: this.panelTexture ?? null,
      midButtonTexture: this.midButtonTexture ?? null,
      squareButtonTexture: this.squareButtonTexture ?? null,
      homeIconTexture: this.homeIconTexture ?? null,
      settingsIconTexture: this.settingsIconTexture ?? null,
      backIconTexture: this.backIconTexture ?? null,
      blankTexture: this.blankTexture,
      primaryButtonWidth: this.primaryButtonWidthCm,
      midButtonWidth: this.midButtonWidthCm,
      squareButtonWidth: this.squareButtonWidthCm,
      homeButtonSize: this.homeButtonSizeCm,
      primaryButtonTextSize: this.primaryButtonTextSize,
      midButtonTextSize: this.midButtonTextSize,
      squareButtonTextSize: this.squareButtonTextSize
    }

    // 1. Splash.
    // The main menu is its artwork plus two buttons: no header, no image plate.
    this.splashPanel = new UIPanel(
      "SplashPanel",
      this.uiRoot,
      assets,
      audio,
      this.splashPanelTexture ?? null
    )
    // Three fixed slots, spaced off their own width. Continue occupies the left
    // one and is simply hidden until there is a player to continue as — the two
    // that are always there keep the same place every visit, so nothing shifts
    // under the player's hand between sessions.
    const menuX = this.midButtonWidthCm + MENU_BUTTON_GAP
    this.splashPanel.addButton("Continue", new vec3(-menuX, MENU_BUTTON_Y, 0), () => this.continueSession(), {
      kind: "mid"
    })
    this.splashPanel.addButton("Start New", new vec3(0, MENU_BUTTON_Y, 0), () => this.startNewPlayer(), {
      kind: "mid"
    })
    this.splashPanel.addButton("Joyshed", new vec3(menuX, MENU_BUTTON_Y, 0), () => this.enterAbout(), {
      kind: "mid"
    })

    // Settings moves off the row into the corner, so the row stays about
    // playing and the three slots line up.
    this.splashPanel.addCornerButton("Settings", this.settingsIconTexture ?? null, "right", () =>
      this.enterSettings()
    )
    // The board sits directly under the cog: both are things you look at
    // between rounds rather than part of the run of play.
    this.splashPanel.addCornerButton(
      "Leaderboard",
      this.trophyIconTexture ?? null,
      "right",
      () => this.enterLeaderboard(),
      1
    )

    // 2. Mode select — two square-plate image buttons side by side.
    this.modePanel = new UIPanel("ModePanel", this.uiRoot, assets, audio)
    this.modePanel.setHeader("Choose Mode")
    const modeButtonY = -1.5
    const modeButtonWidth = this.squareButtonWidthCm
    const modeButtonX = 7.8
    this.modePanel.addButton("Field Goal", new vec3(-modeButtonX, modeButtonY, 0), () => this.enterPlacing(), {
      width: modeButtonWidth,
      kind: "square"
    })
    this.modePanel.addButton("Punt", new vec3(modeButtonX, modeButtonY, 0), () => this.onPuntSelected(), {
      width: modeButtonWidth,
      kind: "square"
    })
    this.modePanel.addBodyText("", -14.0, Palette.TEXT_SECONDARY)

    // 3. Ready — shown once the ball is on the tee.
    this.readyPanel = new UIPanel("ReadyPanel", this.uiRoot, assets, audio)
    this.readyPanel.setHeader("Ready?")
    this.readyPanel.addImage(this.readyImage ?? null, 25, 16, 4.0)
    this.readyPanel.addBodyText("Line it up, then step through the ball.", -7.5)
    this.readyPanel.addPrimaryButton("Start", () => this.enterListening())

    // 4. Results.
    this.resultsPanel = new UIPanel("ResultsPanel", this.uiRoot, assets, audio)
    this.resultsPanel.setHeader("—")
    this.distanceText = this.resultsPanel.addHeadlineText("", 3.0)
    this.resultsPanel.addBodyText("", -6.0, Palette.TEXT_SECONDARY)
    this.resultsPanel.addPrimaryButton("Try Again", () => this.enterReady())

    // 5. Sign-in: initials and jersey number, which together become the name
    // every kick this session is filed under.
    this.signInPanel = new UIPanel("SignInPanel", this.uiRoot, assets, audio)
    this.signInPanel.setHeader("Sign Your Joyshed NIL", SIGNIN_HEADER_INSET)
    this.buildSignInControls()

    // 6. About Joyshed — a header, a carousel plate, and Next beneath it.
    this.aboutPanel = new UIPanel("AboutPanel", this.uiRoot, assets, audio)
    this.aboutPanel.setHeader("About Joyshed")
    this.aboutImage = this.aboutPanel.addImage(this.firstAboutImage(), 26, 20, 2.0)
    this.aboutPanel.addButton("Next", new vec3(0, -13.5, 0), () => this.showNextAboutImage(), {kind: "mid"})

    // 7. Settings.
    this.settingsPanel = new UIPanel("SettingsPanel", this.uiRoot, assets, audio)
    this.settingsPanel.setHeader("Settings")
    this.buildSettingsControls()

    // 8. Leaderboard — the device's record, not just this session's.
    this.leaderboardPanel = new UIPanel("LeaderboardPanel", this.uiRoot, assets, audio)
    this.leaderboardPanel.setHeader("Leaderboard")
    this.buildLeaderboardRows()

    // The main menu is one press away from anywhere, so every panel carries the
    // same house button in the same corner.
    for (const panel of this.allPanels()) {
      panel.addHomeButton(() => this.returnToMainMenu())
    }

    // A shortcut into settings from the results screen, so a new wind or
    // distance can be dialled in between attempts without going out to the
    // menu and re-placing the field.
    this.resultsPanel.addCornerButton("Settings", this.settingsIconTexture ?? null, "right", () =>
      this.enterSettings("results")
    )
    // The board carries the cog too, so the two between-rounds screens reach
    // each other without a trip back to the menu.
    this.leaderboardPanel.addCornerButton("Settings", this.settingsIconTexture ?? null, "right", () =>
      this.enterSettings("leaderboard")
    )
    // Its counterpart: step back out of settings to wherever it was opened from.
    this.settingsPanel.addCornerButton("Back", this.backIconTexture ?? null, "right", () => this.leaveSettings())

    this.hideAllPanels()
  }

  /**
   * Difficulty is three discrete steps rather than a continuous slider — the
   * levels are named, and a segmented row makes the current one obvious at a
   * glance. Wind is a straight on/off, reading its state in the label.
   */
  private buildSettingsControls(): void {
    this.settingsPanel.addLabelText("Difficulty", 9.5, Palette.TEXT_SECONDARY)

    const optionWidth = Math.max(3, this.difficultyButtonWidthCm)
    // Spacing follows the plate width so the row stays evenly gapped whatever
    // width is dialled in, rather than drifting apart as the plates shrink.
    const optionX = optionWidth + DIFFICULTY_BUTTON_GAP
    for (let i = 0; i < DIFFICULTY_ORDER.length; i++) {
      const level = DIFFICULTY_ORDER[i]
      const x = (i - 1) * optionX
      this.difficultyButtons[level] = this.settingsPanel.addButton(
        DIFFICULTY_LABEL[level],
        new vec3(x, 4.5, 0),
        () => this.setDifficulty(level),
        {width: optionWidth, kind: "mid", textSize: this.settingsButtonTextSize}
      )
    }

    // Distance sits between the two, which is why difficulty and wind are
    // pushed apart relative to where they used to be.
    this.settingsPanel.addLabelText("Distance", -1.5, Palette.TEXT_SECONDARY)
    this.distanceSlider = this.settingsPanel.addSlider(
      "Distance",
      new vec3(0, -7.0, 0),
      22,
      {min: MIN_GOAL_YARDS, max: MAX_GOAL_YARDS, step: GOAL_YARD_STEP, initial: this.goalDistanceYards},
      (value: number) => `${value} YDS`,
      (value: number) => this.setGoalDistanceYards(value)
    )

    this.settingsPanel.addLabelText("Wind", -12.5, Palette.TEXT_SECONDARY)
    this.windButton = this.settingsPanel.addButton(
      "Wind: Off",
      new vec3(0, -17.0, 0),
      () => this.setWindEnabled(!this.windEnabled),
      {width: 9, kind: "mid", textSize: this.settingsButtonTextSize}
    )

    this.refreshSettingsControls()
  }

  /**
   * Moves the uprights while the settings panel is still open, so the player
   * can see the distance they are dialling in rather than having to guess and
   * back out to check.
   */
  private setGoalDistanceYards(yards: number): void {
    this.goalDistanceYards = yards
    this.goalDistanceCm = yards * CM_PER_YARD_EXACT
    this.repositionGoal()
  }

  /** Re-places the uprights and the wind band at the current distance. */
  private repositionGoal(): void {
    if (!this.goal) {
      return
    }
    const center = new vec3(
      this.teePosition.x + this.kickDirection.x * this.goalDistanceCm,
      this.groundY,
      this.teePosition.z + this.kickDirection.z * this.goalDistanceCm
    )
    this.goal.moveTo(center)
    this.windLines?.place(center, this.kickDirection.uniformScale(-1), WIND_FIELD_STANDOFF)

    // The scoring plane and the sensor's power calibration are both tied to
    // where the posts are, so they move with them.
    if (this.ball) {
      const geometry = this.goal.goalGeometry
      this.ball.setGoalPlane(geometry.center, geometry.facing, geometry.right, this.teePosition)
    }
  }

  private allPanels(): UIPanel[] {
    return [
      this.signInPanel,
      this.splashPanel,
      this.modePanel,
      this.readyPanel,
      this.resultsPanel,
      this.settingsPanel,
      this.leaderboardPanel,
      this.aboutPanel
    ]
  }

  /**
   * Builds the sign-in keyboard: a strip for the initials, the alphabet in
   * three rows with a Clear on the end, then the jersey number beside a numpad.
   *
   * Everything is laid out from the button pitch rather than absolute
   * positions, so nudging the key size re-flows the whole grid instead of
   * requiring every row to be re-measured by hand.
   */
  private buildSignInControls(): void {
    // Initials strip.
    this.signInPanel.addPlate(
      "Initials",
      new vec3(0, INITIALS_BAR_Y, 0),
      INITIALS_BAR_WIDTH,
      INITIALS_BAR_HEIGHT,
      Palette.INPUT_FIELD
    )
    this.initialsText = this.signInPanel.addFreeText(
      "InitialsValue",
      new vec3(0, INITIALS_BAR_Y, 0),
      INITIALS_TEXT_SIZE,
      Palette.TEXT_PRIMARY
    )

    // The alphabet, nine to a row, with Clear filling the twenty-seventh slot.
    //
    // The key size falls out of the layout rather than being chosen: the row
    // has to finish flush with the outer edge of the corner buttons, so the
    // width is fixed and the keys take whatever is left after the gaps. Resize
    // the corner buttons and the whole keyboard re-fits itself.
    const gridHalfWidth = cornerButtonOuterEdge(this.homeButtonSizeCm)
    const keySize = Math.max(1, (gridHalfWidth * 2 - (KEYS_PER_ROW - 1) * KEY_GAP) / KEYS_PER_ROW)
    const keys = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("")
    const pitchX = keySize + KEY_GAP
    const pitchY = keySize * SQUARE_PLATE_ASPECT + KEY_GAP
    for (let i = 0; i < keys.length + 1; i++) {
      const row = Math.floor(i / KEYS_PER_ROW)
      const column = i % KEYS_PER_ROW
      const x = (column - (KEYS_PER_ROW - 1) / 2) * pitchX
      const y = LETTERS_TOP_Y - row * pitchY
      const isClear = i === keys.length
      const label = isClear ? "CLR" : keys[i]
      this.signInPanel.addButton(
        label,
        new vec3(x, y, 0),
        isClear ? () => this.clearInitials() : () => this.appendInitial(label),
        {width: keySize, kind: "square", textSize: KEY_TEXT_SIZE}
      )
    }

    this.signInPanel.addLabelText("Choose Your Number", NUMBER_LABEL_Y, Palette.TEXT_SECONDARY)

    // Numpad geometry first, because the number's column is whatever the pad
    // leaves to its left.
    const numpadWidth = NUMPAD_COLUMNS * keySize + (NUMPAD_COLUMNS - 1) * KEY_GAP
    const numpadCenterX = gridHalfWidth - numpadWidth / 2
    const numberCenterX = (-PANEL_WIDTH / 2 + (numpadCenterX - numpadWidth / 2)) / 2

    // The chosen number, centred in that column and large enough to own it.
    this.numberText = this.signInPanel.addFreeText(
      "NumberValue",
      new vec3(numberCenterX, NUMBER_DISPLAY_Y, 0),
      NUMBER_TEXT_SIZE,
      Palette.TEXT_PRIMARY,
      true
    )

    // Numpad: 1-9 in a block, then Clear, 0 on the last row.
    const pad = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "CLR", "0"]
    for (let i = 0; i < pad.length; i++) {
      const row = Math.floor(i / NUMPAD_COLUMNS)
      const column = i % NUMPAD_COLUMNS
      const x = numpadCenterX + (column - (NUMPAD_COLUMNS - 1) / 2) * pitchX
      const y = NUMPAD_TOP_Y - row * pitchY
      const label = pad[i]
      this.signInPanel.addButton(
        label,
        new vec3(x, y, 0),
        label === "CLR" ? () => this.clearNumber() : () => this.appendDigit(label),
        {width: keySize, kind: "square", textSize: KEY_TEXT_SIZE}
      )
    }

    this.nextButton = this.signInPanel.addButton("Next", new vec3(0, SIGNIN_NEXT_Y, 0), () => this.leaveSignIn(), {
      width: SIGNIN_NEXT_WIDTH,
      kind: "mid",
      textSize: this.settingsButtonTextSize
    })

    this.refreshSignIn()
  }

  private appendInitial(letter: string): void {
    if (this.chosenInitials.length >= MAX_INITIALS) {
      return
    }
    this.chosenInitials += letter
    this.refreshSignIn()
  }

  private clearInitials(): void {
    this.chosenInitials = ""
    this.refreshSignIn()
  }

  private appendDigit(digit: string): void {
    if (this.chosenNumber.length >= MAX_JERSEY_DIGITS) {
      return
    }
    this.chosenNumber += digit
    this.refreshSignIn()
  }

  private clearNumber(): void {
    this.chosenNumber = ""
    this.refreshSignIn()
  }

  /**
   * Mirrors the current entry back to the panel. Next only becomes available
   * once there is something on both sides, since a leaderboard name needs both
   * halves to mean anything.
   */
  private refreshSignIn(): void {
    this.initialsText.text = this.chosenInitials
    this.numberText.text = this.chosenNumber
    this.scoreBook.setPlayer(this.chosenInitials, this.chosenNumber)

    this.signInPanel.setButtonVisible("Next", this.scoreBook.hasPlayer)
  }

  /**
   * Begins a fresh player. Only the half-typed name is cleared — every kick
   * already recorded stays in the book, because a tailgate runs several players
   * through one lens and the leaderboard wants all of them.
   */
  private startNewPlayer(): void {
    this.chosenInitials = ""
    this.chosenNumber = ""
    this.enterSignIn()
  }

  /** Picks the current player back up, straight past sign-in. */
  private continueSession(): void {
    if (!this.scoreBook.hasPlayer) {
      return
    }
    this.enterModeSelect()
  }

  private enterSignIn(): void {
    this.state = "signin"
    this.hideAllPanels()
    this.positionUiForUser()
    this.signInPanel.setEnabled(true)
    this.refreshSignIn()
  }

  private leaveSignIn(): void {
    if (!this.scoreBook.hasPlayer) {
      return
    }
    this.enterModeSelect()
  }

  /** The carousel's opening frame, or null so the plate shows its placeholder. */
  private firstAboutImage(): Texture | null {
    return this.aboutImages && this.aboutImages.length > 0 ? this.aboutImages[0] : null
  }

  /**
   * Steps the carousel on, wrapping at the end so Next keeps working forever.
   * Any number of images can be dropped into the Inspector list; with none, the
   * plate simply stays on its placeholder and Next does nothing.
   */
  private showNextAboutImage(): void {
    if (!this.aboutImage || !this.aboutImages || this.aboutImages.length === 0) {
      return
    }
    this.aboutIndex = (this.aboutIndex + 1) % this.aboutImages.length
    this.aboutImage.setTexture(this.aboutImages[this.aboutIndex])
  }

  private enterAbout(): void {
    this.state = "about"
    this.hideAllPanels()
    this.positionUiForUser()
    this.aboutPanel.setEnabled(true)
  }

  private setDifficulty(level: Difficulty): void {
    this.difficulty = level
    this.refreshSettingsControls()
  }

  private setWindEnabled(enabled: boolean): void {
    this.windEnabled = enabled
    if (!enabled) {
      this.windLines?.setEnabled(false)
    }
    this.refreshSettingsControls()
  }

  /** Paints the selected difficulty bright and the rest muted. */
  private refreshSettingsControls(): void {
    for (const level of DIFFICULTY_ORDER) {
      const handle = this.difficultyButtons[level]
      if (handle) {
        handle.setTint(level === this.difficulty ? Palette.TEXT_PRIMARY : Palette.OPTION_MUTED)
      }
    }
    if (this.windButton) {
      this.windButton.setLabel(this.windEnabled ? "Wind: On" : "Wind: Off")
      this.windButton.setTint(this.windEnabled ? Palette.TEXT_PRIMARY : Palette.OPTION_MUTED)
    }
  }

  /**
   * Lays out the board once: two column headings and ten fixed rows of empty
   * text. The rows are built up front and only ever have their strings
   * rewritten, so opening the board never creates scene objects — an empty
   * place simply shows nothing.
   */
  private buildLeaderboardRows(): void {
    this.leaderboardPanel.addFreeText(
      "ColumnPlayer",
      new vec3(-LEADERBOARD_COLUMN_X, LEADERBOARD_HEADING_Y, 0),
      LEADERBOARD_HEADING_TEXT_SIZE,
      Palette.TEXT_SECONDARY
    ).text = "Player"
    this.leaderboardPanel.addFreeText(
      "ColumnDistance",
      new vec3(LEADERBOARD_COLUMN_X, LEADERBOARD_HEADING_Y, 0),
      LEADERBOARD_HEADING_TEXT_SIZE,
      Palette.TEXT_SECONDARY
    ).text = "Distance"

    // Centred across the panel rather than in a column, because with nothing
    // to line up against a column position just reads as misaligned.
    this.leaderboardEmptyText = this.leaderboardPanel.addFreeText(
      "EmptyBoard",
      new vec3(0, LEADERBOARD_TOP_Y, 0),
      LEADERBOARD_TEXT_SIZE,
      Palette.TEXT_SECONDARY
    )
    this.leaderboardEmptyText.text = "No Kicks Yet"

    for (let place = 0; place < LEADERBOARD_ROWS; place++) {
      const y = LEADERBOARD_TOP_Y - place * LEADERBOARD_ROW_PITCH
      this.leaderboardRows.push({
        player: this.leaderboardPanel.addFreeText(
          `Row${place}Player`,
          new vec3(-LEADERBOARD_COLUMN_X, y, 0),
          LEADERBOARD_TEXT_SIZE,
          Palette.TEXT_PRIMARY
        ),
        distance: this.leaderboardPanel.addFreeText(
          `Row${place}Distance`,
          new vec3(LEADERBOARD_COLUMN_X, y, 0),
          LEADERBOARD_TEXT_SIZE,
          Palette.TEXT_PRIMARY
        )
      })
    }
  }

  /**
   * Pours the current standings into the rows. Called every time the board is
   * opened and after every kick that is filed, so it is never showing a
   * standing the player has already beaten.
   */
  private refreshLeaderboard(): void {
    if (this.leaderboardRows.length === 0) {
      return
    }
    const top = this.scoreBook.topScores(LEADERBOARD_ROWS)
    for (let place = 0; place < this.leaderboardRows.length; place++) {
      const row = this.leaderboardRows[place]
      const entry = top[place]
      row.player.text = entry ? entry.player : ""
      row.distance.text = entry ? `${entry.distanceYards.toFixed(0)} YDS` : ""
      // The player who just kicked is picked out, so they can find themselves
      // on the board without reading it.
      const isCurrent = entry !== undefined && entry.player === this.scoreBook.playerName
      const color = isCurrent ? Palette.TEXT_SUCCESS : Palette.TEXT_PRIMARY
      this.leaderboardPanel.tintText(row.player, color)
      this.leaderboardPanel.tintText(row.distance, color)
    }

    // An empty board should say so rather than look broken.
    if (this.leaderboardEmptyText) {
      this.leaderboardEmptyText.enabled = top.length === 0
    }
  }

  private enterLeaderboard(): void {
    this.state = "leaderboard"
    this.hideAllPanels()
    this.positionUiForUser()
    this.refreshLeaderboard()
    this.leaderboardPanel.setEnabled(true)
  }

  private hideAllPanels(): void {
    for (const panel of this.allPanels()) {
      panel.setEnabled(false)
    }
  }

  /** Drops the UI in front of the user, squared up to their gaze. */
  private positionUiForUser(): void {
    const cameraPosition = this.cameraTransform.getWorldPosition()
    const forward = this.cameraTransform.forward.uniformScale(-1)
    const flatForward = new vec3(forward.x, 0, forward.z)
    const heading = flatForward.length > 0.001 ? flatForward.normalize() : vec3.forward()

    const transform = this.uiRoot.getTransform()
    transform.setWorldPosition(
      cameraPosition.add(heading.uniformScale(PANEL_DISTANCE)).add(new vec3(0, -PANEL_DROP, 0))
    )
    // The panel's face is +Z, so it must look back along the heading.
    transform.setWorldRotation(quat.lookAt(heading.uniformScale(-1), vec3.up()))
  }

  // --- States ------------------------------------------------------------

  private enterSplash(): void {
    this.state = "splash"
    this.hideAllPanels()
    this.positionUiForUser()
    this.splashPanel.setEnabled(true)
    // Continue only means something once someone has signed in.
    this.splashPanel.setButtonVisible("Continue", this.scoreBook.hasPlayer)
  }

  /**
   * @param returnTo Where the back button goes. Settings is reachable from
   *                 several screens, and each of them expects to be handed
   *                 back its own — the results screen in particular, where
   *                 dropping to the menu would tear down the placed field.
   */
  private enterSettings(returnTo: GameState = "splash"): void {
    this.settingsReturnState = returnTo
    this.state = "settings"
    this.hideAllPanels()
    this.positionUiForUser()
    this.settingsPanel.setEnabled(true)
  }

  /** Leaves settings by the back button, returning to wherever it was opened. */
  private leaveSettings(): void {
    const destination = this.settingsReturnState
    this.settingsReturnState = "splash"
    if (destination === "results") {
      this.state = "results"
      this.hideAllPanels()
      this.positionUiForUser()
      this.resultsPanel.setEnabled(true)
      return
    }
    if (destination === "leaderboard") {
      this.enterLeaderboard()
      return
    }
    this.enterSplash()
  }

  /**
   * Back to the main menu from wherever the player is. Anything mid-flow is
   * wound down first — aiming stops, the kick sensor disarms, the trail clears
   * — so returning never leaves a half-finished attempt running behind the
   * menu. The placed field itself is left standing, so Start picks up quickly.
   */
  private returnToMainMenu(): void {
    this.placer.stop()
    this.sensor?.disarm()
    this.sfx.fadeOutAmbience()
    this.resetTrail(this.teePosition)
    this.clearSession()
    this.enterSplash()
  }

  /**
   * Tears the round down so the next one is indistinguishable from the first:
   * the field is unplaced, and every setting is back to its default. Without
   * this the build guards would keep the old ball and posts and quietly ignore
   * the next placement.
   */
  private clearSession(): void {
    if (this.ball) {
      this.ball.sceneObject.destroy()
      this.ball = null
    }
    if (this.goal) {
      this.goal.root.destroy()
      this.goal = null
    }
    if (this.groundLogoObject) {
      this.groundLogoObject.destroy()
      this.groundLogoObject = null
      this.groundLogoMaterial = null
    }
    if (this.windLines) {
      this.windLines.destroy()
      this.windLines = null
    }
    if (this.ballGlow) {
      this.ballGlow.destroy()
      this.ballGlow = null
    }
    this.groundLogoFading = false
    if (this.groundLogoFadeEvent) {
      this.groundLogoFadeEvent.enabled = false
    }

    // The player keeps their name and their attempts across a trip to the menu —
    // it is the same person at the same tailgate — but the round resets.
    this.difficulty = "low"
    this.windEnabled = false
    this.goalDistanceYards = this.defaultGoalYards
    this.goalDistanceCm = this.defaultGoalYards * CM_PER_YARD_EXACT
    this.distanceSlider?.setValue(this.defaultGoalYards)
    this.settingsReturnState = "splash"
    this.refreshSettingsControls()
  }

  private enterModeSelect(): void {
    this.state = "mode"
    this.hideAllPanels()
    this.positionUiForUser()
    this.modePanel.setEnabled(true)
  }

  /** Punt is deliberately parked while Field Goal is being refined. */
  private onPuntSelected(): void {
    this.modePanel.setBodyText("Punt is coming soon — try Field Goal.", Palette.TEXT_SECONDARY)
  }

  private enterPlacing(): void {
    this.state = "placing"
    this.hideAllPanels()
    // Picking a mode is where the round begins, so the crowd swells here and
    // then runs unbroken through placement, every kick and every Try Again.
    // Only the walk back to the main menu ends it.
    this.sfx.startAmbience()
    this.placer.start()
  }

  /**
   * Locks the anchor to the chosen surface, builds the field, and stands the
   * ball upright on the tee at its center.
   */
  private onSurfaceChosen(): void {
    const hit = this.placer.hit
    if (!hit) {
      return
    }
    this.placer.stop()

    this.groundY = hit.position.y
    this.surfaceNormal = hit.normal.normalize()
    this.anchor.getTransform().setWorldPosition(hit.position)

    // Kick line: the direction the user was facing when they placed it.
    const forward = this.cameraTransform.forward.uniformScale(-1)
    const flatForward = new vec3(forward.x, 0, forward.z)
    this.kickDirection = flatForward.length > 0.001 ? flatForward.normalize() : vec3.forward()

    this.teePosition = new vec3(hit.position.x, this.groundY + (BALL_LENGTH * 0.5), hit.position.z)

    this.buildGroundLogo(hit.position)
    this.buildBall()
    this.buildGoal()
    this.startGroundLogoFade()
  }

  /**
   * Lays the logo flat on the chosen surface, centred under the tee. It is
   * lifted a few millimetres so it does not z-fight the real floor, and its
   * material writes no depth — a decal should never occlude the ball resting
   * on top of it.
   */
  private buildGroundLogo(surfacePosition: vec3): void {
    if (this.groundLogoObject || !this.groundLogo || !this.quadMesh || !this.decalMaterial) {
      return
    }

    this.groundLogoObject = global.scene.createSceneObject("GroundLogo")
    this.groundLogoObject.setParent(this.anchor)

    const transform = this.groundLogoObject.getTransform()
    transform.setWorldPosition(surfacePosition.add(this.surfaceNormal.uniformScale(GROUND_LOGO_LIFT)))
    // Same orientation the aiming marker used, so the logo does not appear to
    // spin when the preview is swapped for the placed mat.
    transform.setWorldRotation(groundRotation(this.kickDirection, this.surfaceNormal))
    const size = Math.max(10, this.groundLogoSizeCm)
    transform.setWorldScale(new vec3(size, 1, size))

    const visual = this.groundLogoObject.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    visual.mesh = this.quadMesh

    // Starts at the same faintness the aiming marker had, so committing the
    // spot is a continuation of what the player was already looking at rather
    // than a jump cut.
    this.groundLogoMaterial = this.decalMaterial.clone()
    this.groundLogoMaterial.mainPass.baseTex = this.groundLogo
    this.groundLogoMaterial.mainPass.baseColor = new vec4(1, 1, 1, GROUND_LOGO_FADE_FROM)
    visual.clearMaterials()
    visual.addMaterial(this.groundLogoMaterial)
  }

  /**
   * Brings the placed mat up to full strength, then hands over to the ready
   * panel. The panel deliberately waits: two things fading at once reads as a
   * single muddy transition, where one after the other reads as the spot being
   * claimed and then the game asking if you are set.
   */
  private startGroundLogoFade(): void {
    this.groundLogoFadeElapsed = 0
    this.groundLogoFading = true

    if (!this.groundLogoFadeEvent) {
      this.groundLogoFadeEvent = this.createEvent("UpdateEvent")
      this.groundLogoFadeEvent.bind(() => this.updateGroundLogoFade())
    }
    this.groundLogoFadeEvent.enabled = true
  }

  private updateGroundLogoFade(): void {
    if (!this.groundLogoFading || !this.groundLogoMaterial) {
      return
    }
    this.groundLogoFadeElapsed += getDeltaTime()
    const duration = Math.max(0.01, this.groundLogoFadeSeconds)
    const t = Math.min(1, this.groundLogoFadeElapsed / duration)
    const alpha = GROUND_LOGO_FADE_FROM + (1 - GROUND_LOGO_FADE_FROM) * t
    this.groundLogoMaterial.mainPass.baseColor = new vec4(1, 1, 1, alpha)

    if (t >= 1) {
      this.groundLogoFading = false
      if (this.groundLogoFadeEvent) {
        this.groundLogoFadeEvent.enabled = false
      }
      this.enterReady()
    }
  }

  private buildBall(): void {
    if (this.ball) {
      return
    }
    const instance = this.ballPrefab.instantiate(this.anchor)
    instance.name = "Football"
    instance.getTransform().setWorldScale(vec3.one().uniformScale(this.ballScale))
    this.disableShadowPlane(instance)
    this.ball = new BallFlight(instance)
    // Tee it up immediately. The ready step also does this, but that now waits
    // for the placement fade — without this the ball would sit on its side for
    // those two seconds and then visibly flip.
    this.ball.placeOnTee(this.teePosition, this.groundY)

    // The halo rides at scene level rather than under the ball: the ball
    // tumbles in flight, and a child would tumble with it.
    this.ballGlow = new BallGlow(
      this.gameRoot,
      this.quadMesh,
      this.decalMaterial,
      createGlowTexture(),
      this.cameraTransform
    )
    this.ballGlow.setBallSize(BALL_LENGTH * this.ballGlowScale)
    this.ballGlow.setEnabled(true)
  }

  /**
   * The imported model carries a baked shadow plane that reads as a grey card
   * floating under the ball in AR. Find it by name and switch it off.
   */
  private disableShadowPlane(root: SceneObject): void {
    const childCount = root.getChildrenCount()
    for (let i = 0; i < childCount; i++) {
      const child = root.getChild(i)
      if (child.name.indexOf("Plane") === 0) {
        child.enabled = false
      } else {
        this.disableShadowPlane(child)
      }
    }
  }

  private buildGoal(): void {
    if (this.goal) {
      return
    }
    const center = new vec3(
      this.teePosition.x + this.kickDirection.x * this.goalDistanceCm,
      this.groundY,
      this.teePosition.z + this.kickDirection.z * this.goalDistanceCm
    )
    // Crossbar axis: square to the kick line, in the ground plane.
    const right = this.kickDirection.cross(vec3.up()).normalize()

    this.goal = new GoalPosts(
      this.anchor,
      this.postMesh,
      this.postMaterial,
      this.blankTexture,
      center,
      this.kickDirection.uniformScale(-1),
      right,
      this.goalScale
    )

    this.windLines = new WindLines(this.anchor, this.quadMesh, this.decalMaterial, this.blankTexture)
    this.windLines.place(center, this.kickDirection.uniformScale(-1), WIND_FIELD_STANDOFF)
  }

  /** Reloads the ball and shows the pre-kick panel. */
  private enterReady(): void {
    this.state = "ready"
    this.hideAllPanels()

    if (this.ball) {
      this.ball.placeOnTee(this.teePosition, this.groundY)
      if (this.goal) {
        const geometry = this.goal.goalGeometry
        this.ball.setGoalPlane(geometry.center, geometry.facing, geometry.right, this.teePosition)
      }
    }

    this.resetTrail(this.teePosition)
    this.positionUiForUser()
    this.readyPanel.fadeIn(PANEL_FADE_SECONDS)

    // The pre-kick cue lands with the Ready panel every time the ball is set,
    // including each Try Again.
    this.sfx.playPreKick()
  }

  private enterListening(): void {
    this.state = "listening"
    this.hideAllPanels()

    if (!this.sensor) {
      this.sensor = new KickSensor(
        this.leftFootProxy,
        this.rightFootProxy,
        this.cameraTransform,
        () => this.isFootTracking(),
        {
          ...DEFAULT_KICK_CONFIG,
          footTransfer: this.footPower,
          cameraPowerScale: this.cameraPowerScale,
          aimAssist: this.aimAssist,
          aimAssistMaxDeg: this.aimAssistMaxDeg
        }
      )
    }
    // Difficulty is read here rather than at construction, so changing it in
    // settings takes effect on the very next kick.
    const tuning = DIFFICULTY_TUNING[this.difficulty]
    this.sensor.setDifficulty(tuning.lateralScatterDeg, tuning.powerScale)

    this.prepareWind()

    // Re-calibrate before every attempt: the goal distance and scale are live
    // Inspector values, and the sensor solves its transfer rate from them.
    if (this.goal) {
      const geometry = this.goal.goalGeometry
      this.sensor.configureForGoal(this.goalDistanceCm, geometry.crossbarHeight, this.kickDirection)
    }
    this.sensor.arm()
  }

  /**
   * True only when the tracker actually has a foot this frame. Everything about
   * the kick path keys off this: no foot means the camera fallback takes over.
   */
  /**
   * Rolls the wind for this attempt. A fresh direction and strength each time,
   * so a player cannot learn one hold and repeat it, and the streaks in front
   * of the uprights are updated to match before the kick goes.
   */
  private prepareWind(): void {
    if (!this.ball) {
      return
    }
    if (!this.windEnabled) {
      this.ball.setWind(vec3.zero())
      this.windLines?.setEnabled(false)
      return
    }

    const heading = Math.random() * Math.PI * 2
    const strength = WIND_MIN_ACCEL + Math.random() * (WIND_MAX_ACCEL - WIND_MIN_ACCEL)
    const wind = new vec3(Math.cos(heading) * strength, 0, Math.sin(heading) * strength)
    this.ball.setWind(wind)

    if (this.windLines && this.goal) {
      const geometry = this.goal.goalGeometry
      // Only the across-the-goal component is worth showing: a headwind or
      // tailwind does not read as sideways drift, and pretending otherwise
      // would mislead the player about which way to aim off.
      const lateral = wind.dot(geometry.right)
      this.windLines.setWind(lateral, Math.abs(lateral) / WIND_MAX_ACCEL)
      this.windLines.setEnabled(true)
    }
  }

  private isFootTracking(): boolean {
    const tracker = this.footApi()
    if (!tracker || typeof tracker.isTracking !== "function") {
      return false
    }
    try {
      return tracker.isTracking() === true
    } catch (e) {
      return false
    }
  }

  private onKick(velocity: vec3, impulse?: KickImpulse): void {
    if (!this.ball) {
      return
    }
    if (impulse && global.deviceInfoSystem.isEditor()) {
      print(
        `[KickGame] ${impulse.source} kick — contact ${(impulse.contactSpeed / 100).toFixed(2)} m/s, ` +
          `drive ${(impulse.driveSpeed / 100).toFixed(2)} m/s, exit ${(velocity.length / 100).toFixed(2)} m/s, ` +
          `needs ${((this.sensor?.clearanceThreshold ?? 0) / 100).toFixed(2)} m/s to clear`
      )
    }
    this.state = "flying"
    this.sensor?.disarm()
    this.sfx.playKick()
    this.startTrail(this.ball.getWorldPosition())
    this.ball.launch(velocity)
  }

  private onLanded(result: KickResult): void {
    this.state = "results"
    // The arc stays on screen through the results panel; it is cleared when the
    // player takes their next kick.
    this.freezeTrail()

    const verdict = this.goal ? this.goal.evaluate(result) : "short"
    const yards = result.distanceCm / CM_PER_YARD
    const good = verdict === "good"

    this.resultsPanel.setHeader(verdictLabel(verdict))
    this.distanceText.text = `${yards.toFixed(1)} YD`
    this.distanceText.textFill.color = good ? Palette.TEXT_SUCCESS : Palette.TEXT_FAIL
    this.resultsPanel.setBodyText(verdictDetail(verdict), Palette.TEXT_SECONDARY)

    if (global.deviceInfoSystem.isEditor()) {
      print(
        `[KickGame] ${verdict} — ${yards.toFixed(1)} yd, peak ${(result.peakHeightCm / 100).toFixed(1)} m, ` +
          `exit ${(result.exitSpeedCm / 100).toFixed(1)} m/s at ${result.launchAngleDeg.toFixed(0)}deg, ` +
          `player ${this.scoreBook.playerName || "none"}, best ${this.scoreBook.bestDistanceYards.toFixed(1)} yd, ` +
          `over the bar at ${result.heightAtGoalPlane === null ? "n/a" : (result.heightAtGoalPlane / 100).toFixed(2) + " m"}, ` +
          `lateral ${result.lateralAtGoalPlane === null ? "n/a" : (result.lateralAtGoalPlane / 100).toFixed(2) + " m"} ` +
          `of ${this.goal ? (this.goal.goalGeometry.halfSeparation / 100).toFixed(2) : "?"} m half-width`
      )
    }

    this.scoreBook.record({
      distanceYards: yards,
      goalYards: this.goalDistanceYards,
      successful: good,
      verdict: verdict,
      difficulty: this.difficulty,
      windEnabled: this.windEnabled
    })
    // The board is written through to storage as the kick is filed, so it
    // survives even if the lens is closed straight from the results screen.
    this.refreshLeaderboard()

    if (good) {
      this.sfx.playKickSuccess()
    } else {
      this.sfx.playKickFail()
    }

    this.positionUiForUser()
    this.resultsPanel.setEnabled(true)
  }

  // --- Frame -------------------------------------------------------------

  private onUpdate(): void {
    switch (this.state) {
      case "placing":
        this.placer.update()
        break

      // The halo breathes from the moment the ball is set, which is when the
      // player is hunting for it, right through the flight.
      case "ready":
      case "results": {
        if (this.ball) {
          this.ballGlow?.update(this.ball.getWorldPosition(), getDeltaTime())
        }
        break
      }

      case "listening": {
        this.windLines?.update(getDeltaTime())
        if (this.ball) {
          this.ballGlow?.update(this.ball.getWorldPosition(), getDeltaTime())
        }
        if (!this.ball || !this.sensor) {
          break
        }
        const impulse = this.sensor.update(this.ball.getWorldPosition(), getTime())
        if (impulse) {
          this.onKick(impulse.velocity, impulse)
        }
        break
      }

      case "flying": {
        this.windLines?.update(getDeltaTime())
        if (this.ball) {
          this.followBallWithTrail(this.ball.getWorldPosition())
          this.ballGlow?.update(this.ball.getWorldPosition(), getDeltaTime())
        }
        const result = this.ball?.update(getDeltaTime())
        if (result) {
          this.onLanded(result)
        }
        break
      }
    }
  }

  /** Pinch confirms surface placement; it is ignored in every other state. */
  confirmPlacement(): void {
    if (this.state === "placing") {
      this.onSurfaceChosen()
    }
  }
}
