/**
 * Joyshed: Kick Game — reading the kick.
 *
 * Two ways in, by design:
 *
 *  1. Foot tracking. Left and right foot proxies ride the tracked feet. We
 *     keep a short history of each foot's world position, so at the instant a
 *     foot reaches the ball we already know how fast it was travelling and
 *     along what trajectory. Those two facts set the ball's exit velocity.
 *
 *  2. Camera proxy. Feet are easy to miss — a fast run-up can outpace the
 *     tracker, and there are no feet at all in the Studio preview. So the
 *     head/camera is tracked the same way: when it arrives over the ball with
 *     no foot in play, its speed and direction of travel stand in for the
 *     foot's and the kick is simulated from those.
 *
 * Both paths land on the same `KickImpulse`, so the rest of the game never has
 * to care which one fired.
 *
 * Tuned for a tailgate: kids and non-athletes in a crowded space, where nobody
 * gets a run-up. Two ideas do most of that work. First, the exit speed comes
 * from the *peak* speed of the approach rather than the speed at the ball —
 * a gentle step-and-lean is lurchy and slows right at contact, so the last
 * frame is the worst possible sample of how hard someone tried. Second, the
 * transfer rate is calibrated against the actual crossbar rather than being a
 * fixed number, so moving the uprights keeps the game playable without
 * re-tuning by hand.
 */
import {BALL_CONTACT_RADIUS, minimumExitSpeedToClear} from "./BallFlight"

/**
 * How many position samples to keep per tracked body. Long enough that the
 * velocity window below is actually spanned at device frame rates rather than
 * collapsing to a one- or two-frame difference.
 */
const HISTORY_LENGTH = 10

/** Velocity is measured across this much wall-clock time, in seconds. */
const VELOCITY_WINDOW = 0.08

/** A foot slower than this is walking, not kicking. */
const MIN_FOOT_SPEED = 90

/**
 * A head slower than this is standing still, not stepping into a kick. Kept
 * deliberately low — the trigger radius and the closing-direction test are what
 * actually decide whether a kick happened; this only rejects a stationary user.
 */
const MIN_CAMERA_SPEED = 80

/**
 * Launch angle is clamped into a range that always produces a readable arc. The
 * floor is high on purpose: a lofted ball reads as a field goal, hangs in view
 * long enough to watch, and is more fun than a line drive.
 */
const MIN_LAUNCH_ANGLE_DEG = 30
const MAX_LAUNCH_ANGLE_DEG = 55
const DEFAULT_LAUNCH_ANGLE_DEG = 42

/**
 * The approach speed the camera transfer is calibrated against, cm/s. 1.8 m/s
 * is a comfortable step-and-lean — no run-up, no athleticism.
 */
const REFERENCE_APPROACH_SPEED = 180

/** How far above the bare crossbar threshold that reference approach should land. */
const CLEARANCE_MARGIN = 1.15

/**
 * Weakest kick the game will produce, as a fraction of the crossbar threshold.
 * Below this a kick dribbles off the tee and reads as a bug rather than a miss,
 * so a feeble input still gets an arc that reaches the uprights — and can still
 * come up short or drift wide.
 */
const MIN_EXIT_SPEED_FRACTION = 0.9

export type KickSource = "foot" | "camera"

export interface KickImpulse {
  /** Full 3D exit velocity for the ball, cm/s. */
  velocity: vec3
  /** Which sensor produced it. */
  source: KickSource
  /** Speed of the kicking body at the moment of contact, cm/s. */
  contactSpeed: number
  /** The speed that actually set the exit magnitude, cm/s. */
  driveSpeed: number
}

/** One tracked body (a foot, or the camera) and its recent motion. */
class MotionTrail {
  private positions: vec3[] = []
  private times: number[] = []
  private _peakSpeed = 0
  private _peakFlatSpeed = 0

  reset(): void {
    this.positions = []
    this.times = []
    this._peakSpeed = 0
    this._peakFlatSpeed = 0
  }

  sample(position: vec3, time: number): void {
    this.positions.push(position)
    this.times.push(time)
    if (this.positions.length > HISTORY_LENGTH) {
      this.positions.shift()
      this.times.shift()
    }
    // Peaks are updated every sample and only cleared on reset, so they hold
    // the best moment of the whole approach rather than the latest one.
    const velocity = this.velocity(time)
    this._peakSpeed = Math.max(this._peakSpeed, velocity.length)
    this._peakFlatSpeed = Math.max(
      this._peakFlatSpeed,
      Math.sqrt(velocity.x * velocity.x + velocity.z * velocity.z)
    )
  }

  /** Fastest 3D speed seen since the last reset, cm/s. */
  get peakSpeed(): number {
    return this._peakSpeed
  }

  /** Fastest ground-plane speed seen since the last reset, cm/s. */
  get peakFlatSpeed(): number {
    return this._peakFlatSpeed
  }

  get latest(): vec3 | null {
    return this.positions.length > 0 ? this.positions[this.positions.length - 1] : null
  }

  /**
   * Average velocity over the most recent `VELOCITY_WINDOW` seconds. Using a
   * window rather than a single frame keeps a dropped frame from reading as a
   * huge spike.
   */
  velocity(now: number): vec3 {
    if (this.positions.length < 2) {
      return vec3.zero()
    }
    const newest = this.positions.length - 1
    let oldest = 0
    for (let i = newest - 1; i >= 0; i--) {
      oldest = i
      if (now - this.times[i] >= VELOCITY_WINDOW) {
        break
      }
    }
    const dt = this.times[newest] - this.times[oldest]
    if (dt <= 0.0001) {
      return vec3.zero()
    }
    return this.positions[newest].sub(this.positions[oldest]).uniformScale(1 / dt)
  }
}

export interface KickSensorConfig {
  /** Ball exit speed as a multiple of foot speed at contact. */
  footTransfer: number
  /**
   * Scales the camera transfer that `configureForGoal` derives from the current
   * goal distance. 1 leaves the calibration alone; this is the knob for making
   * the whole game easier or harder without touching the geometry.
   */
  cameraPowerScale: number
  /** Horizontal distance at which a camera pass counts as a kick, cm. */
  cameraTriggerRadius: number
  /** Upper bound on exit speed so a tracking glitch cannot fire the ball into orbit. */
  maxExitSpeed: number
  /**
   * How far to bend the kick's heading toward the goal, 0..1. A little of this
   * keeps wide-left and wide-right as occasional outcomes rather than the
   * default for anyone who is not aiming carefully; 0 disables it entirely.
   */
  aimAssist: number
  /**
   * Hard ceiling on how many degrees the assist may bend a kick. Without it a
   * proportional assist scales with the error and quietly rescues kicks that
   * were plainly wide, which reads as the game scoring a miss.
   */
  aimAssistMaxDeg: number
  /**
   * Half-width of the random yaw applied to every kick, in degrees. This is the
   * difficulty dial: it works against the aim assist, so a harder setting sends
   * more kicks drifting wide without making the game feel arbitrary.
   */
  lateralScatterDeg: number
  /** Multiplier on exit speed. Below 1 makes the uprights harder to reach. */
  powerScale: number
}

export const DEFAULT_KICK_CONFIG: KickSensorConfig = {
  footTransfer: 1.35,
  cameraPowerScale: 1.0,
  cameraTriggerRadius: 90,
  maxExitSpeed: 2600,
  aimAssist: 0.4,
  aimAssistMaxDeg: 5,
  lateralScatterDeg: 0,
  powerScale: 1
}

export class KickSensor {
  private leftTrail = new MotionTrail()
  private rightTrail = new MotionTrail()
  private cameraTrail = new MotionTrail()
  private armed = false

  /** Exit speed that just clears the crossbar at the current goal, cm/s. */
  private crossbarThreshold = 0

  /** Camera-speed-to-exit-speed rate derived from that threshold. */
  private derivedCameraTransfer = 0

  /** Unit ground-plane heading from the tee to the goal, for aim assist. */
  private goalHeading: vec3 | null = null

  private calibratedDistance = -1
  private calibratedHeight = -1

  constructor(
    private readonly leftFoot: SceneObject | null,
    private readonly rightFoot: SceneObject | null,
    private readonly cameraTransform: Transform,
    private readonly isFootTracking: () => boolean,
    private config: KickSensorConfig = DEFAULT_KICK_CONFIG
  ) {}

  /**
   * Calibrates the kick against the goal as it currently stands.
   *
   * The transfer rate is not a constant here: it is solved so that the
   * reference step-and-lean lands comfortably over the bar at whatever distance
   * the uprights happen to be. Move the goal or change its scale and the game
   * re-tunes itself instead of needing new magic numbers. The solve is skipped
   * when nothing has changed, so this is cheap to call before every attempt.
   *
   * @param goalDistanceCm    Tee-to-uprights distance.
   * @param crossbarHeightCm  Height of the bar, already scaled.
   * @param headingToGoal     Ground-plane direction from the tee to the goal.
   */
  configureForGoal(goalDistanceCm: number, crossbarHeightCm: number, headingToGoal: vec3): void {
    const flat = new vec3(headingToGoal.x, 0, headingToGoal.z)
    this.goalHeading = flat.length > 0.001 ? flat.normalize() : null

    if (goalDistanceCm === this.calibratedDistance && crossbarHeightCm === this.calibratedHeight) {
      return
    }
    this.calibratedDistance = goalDistanceCm
    this.calibratedHeight = crossbarHeightCm

    this.crossbarThreshold = minimumExitSpeedToClear(
      goalDistanceCm,
      crossbarHeightCm,
      DEFAULT_LAUNCH_ANGLE_DEG,
      this.config.maxExitSpeed
    )
    this.derivedCameraTransfer = (this.crossbarThreshold * CLEARANCE_MARGIN) / REFERENCE_APPROACH_SPEED

    if (global.deviceInfoSystem.isEditor()) {
      print(
        `[KickGame] calibrated for ${(goalDistanceCm / 100).toFixed(1)} m to a ` +
          `${(crossbarHeightCm / 100).toFixed(2)} m bar: needs ` +
          `${(this.crossbarThreshold / 100).toFixed(2)} m/s exit, transfer ` +
          `${this.derivedCameraTransfer.toFixed(2)}`
      )
    }
  }

  /** The exit speed a kick needs to clear the bar, cm/s. Zero until calibrated. */
  get clearanceThreshold(): number {
    return this.crossbarThreshold
  }

  /** Calibrated camera transfer, after the Inspector's scale is applied. */
  private get cameraTransfer(): number {
    return this.derivedCameraTransfer * this.config.cameraPowerScale
  }

  /**
   * Applies the current difficulty. Kept separate from construction so a change
   * in settings reaches the very next kick without rebuilding the sensor.
   */
  setDifficulty(lateralScatterDeg: number, powerScale: number): void {
    this.config.lateralScatterDeg = lateralScatterDeg
    this.config.powerScale = powerScale
  }

  /** Starts listening. Clears stale history so the run-up is measured fresh. */
  arm(): void {
    this.leftTrail.reset()
    this.rightTrail.reset()
    this.cameraTrail.reset()
    this.armed = true
  }

  disarm(): void {
    this.armed = false
  }

  get isArmed(): boolean {
    return this.armed
  }

  /**
   * Samples every tracked body and reports a kick on the frame one connects.
   * Returns null on every other frame.
   */
  update(ballPosition: vec3, now: number): KickImpulse | null {
    if (!this.armed) {
      return null
    }

    const footTracked = this.isFootTracking()

    if (footTracked) {
      const impulse =
        this.checkFoot(this.leftFoot, this.leftTrail, ballPosition, now) ??
        this.checkFoot(this.rightFoot, this.rightTrail, ballPosition, now)
      if (impulse) {
        return impulse
      }
    }

    // The camera is always sampled, but only fires when no foot is tracked —
    // the fallback for a kick the foot tracker never saw.
    this.cameraTrail.sample(this.cameraTransform.getWorldPosition(), now)
    if (!footTracked) {
      return this.checkCamera(ballPosition, now)
    }

    return null
  }

  private checkFoot(
    foot: SceneObject | null,
    trail: MotionTrail,
    ballPosition: vec3,
    now: number
  ): KickImpulse | null {
    if (!foot || !foot.enabled) {
      return null
    }

    const position = foot.getTransform().getWorldPosition()
    trail.sample(position, now)

    const toBall = ballPosition.sub(position)
    if (toBall.length > BALL_CONTACT_RADIUS) {
      return null
    }

    const velocity = trail.velocity(now)
    const speed = velocity.length
    if (speed < MIN_FOOT_SPEED) {
      return null
    }
    // The foot has to be closing on the ball, not leaving it.
    if (velocity.dot(toBall) <= 0) {
      return null
    }

    return {
      velocity: this.toExitVelocity(velocity, speed * this.config.footTransfer),
      source: "foot",
      contactSpeed: speed,
      driveSpeed: speed
    }
  }

  private checkCamera(ballPosition: vec3, now: number): KickImpulse | null {
    const position = this.cameraTrail.latest
    if (!position) {
      return null
    }

    // Height is deliberately ignored: the camera rides at head height, so only
    // the ground-plane distance tells us whether the user is over the ball.
    const flatToBall = new vec3(ballPosition.x - position.x, 0, ballPosition.z - position.z)
    if (flatToBall.length > this.config.cameraTriggerRadius) {
      return null
    }

    const velocity = this.cameraTrail.velocity(now)
    const flatVelocity = new vec3(velocity.x, 0, velocity.z)
    const speed = flatVelocity.length

    // The instantaneous reading gates and aims: it is what says the user is
    // moving right now, and which way.
    if (speed < MIN_CAMERA_SPEED) {
      return null
    }
    if (flatVelocity.dot(flatToBall) <= 0) {
      return null
    }

    // The magnitude, though, comes from the best moment of the whole approach.
    // People decelerate into the ball, and a child's step-and-lean is lurchy;
    // reading the speed at contact would consistently under-rate the effort.
    const driveSpeed = Math.max(this.cameraTrail.peakFlatSpeed, speed)

    // The head's own vertical motion is tiny, so the trajectory angle comes
    // from how the user approached: a rising approach lofts the ball more.
    const approachPitch = (Math.atan2(velocity.y, Math.max(speed, 0.001)) * 180) / Math.PI

    return {
      velocity: this.toExitVelocity(flatVelocity, driveSpeed * this.cameraTransfer, approachPitch),
      source: "camera",
      contactSpeed: speed,
      driveSpeed: driveSpeed
    }
  }

  /**
   * Turns a raw motion vector into a ball exit velocity: bends the heading a
   * little toward the goal, forces the pitch into a range that always produces
   * a real arc, and applies the requested speed with a floor under it.
   */
  private toExitVelocity(motion: vec3, exitSpeed: number, pitchHint?: number): vec3 {
    const horizontal = new vec3(motion.x, 0, motion.z)
    const horizontalSpeed = horizontal.length
    const rawHeading = horizontalSpeed > 0.001 ? horizontal.normalize() : vec3.forward()
    const heading = this.applyScatter(this.applyAimAssist(rawHeading))

    let pitch =
      pitchHint !== undefined
        ? pitchHint
        : (Math.atan2(motion.y, Math.max(horizontalSpeed, 0.001)) * 180) / Math.PI

    // A flat or downward swing still has to send the ball up — a real kick
    // meets the ball below its center and lofts it.
    if (pitch < MIN_LAUNCH_ANGLE_DEG) {
      pitch = Math.max(MIN_LAUNCH_ANGLE_DEG, Math.min(DEFAULT_LAUNCH_ANGLE_DEG, pitch + DEFAULT_LAUNCH_ANGLE_DEG))
    }
    pitch = Math.max(MIN_LAUNCH_ANGLE_DEG, Math.min(MAX_LAUNCH_ANGLE_DEG, pitch))

    // Weak inputs are lifted to a speed that still reaches the uprights, so a
    // timid kick is a miss rather than a ball that rolls off the tee. The
    // difficulty's power scale is applied after the floor, so a harder setting
    // genuinely shortens every kick rather than being swallowed by the floor.
    const floor = this.crossbarThreshold * MIN_EXIT_SPEED_FRACTION
    const raised = Math.max(exitSpeed, floor) * this.config.powerScale
    const speed = Math.min(raised, this.config.maxExitSpeed)

    const radians = (pitch * Math.PI) / 180
    const horizontalComponent = heading.uniformScale(speed * Math.cos(radians))
    return new vec3(horizontalComponent.x, speed * Math.sin(radians), horizontalComponent.z)
  }

  /**
   * Twists the heading by a random yaw. Zero on the easiest setting, so the
   * default game stays as predictable as it was before difficulty existed.
   */
  private applyScatter(heading: vec3): vec3 {
    const scatter = this.config.lateralScatterDeg
    if (scatter <= 0) {
      return heading
    }
    // Two samples averaged: clusters results near centre and makes a badly
    // wide kick the exception rather than as likely as a straight one.
    const roll = (Math.random() + Math.random() - 1) * scatter
    const radians = (roll * Math.PI) / 180
    return quat.angleAxis(radians, vec3.up()).multiplyVec3(heading).normalize()
  }

  /**
   * Nudges a heading toward the uprights, by a fraction of the error but never
   * by more than `aimAssistMaxDeg`.
   *
   * The cap is what keeps the assist honest. A purely proportional assist grows
   * with the mistake, so the worse the aim the bigger the rescue — which is
   * exactly how a kick that was plainly wide still ends up between the posts.
   * Capping it forgives a slight mis-aim and leaves a bad one wide.
   */
  private applyAimAssist(heading: vec3): vec3 {
    const assist = Math.max(0, Math.min(1, this.config.aimAssist))
    if (assist <= 0 || !this.goalHeading) {
      return heading
    }

    const dot = Math.max(-1, Math.min(1, heading.dot(this.goalHeading)))
    const error = Math.acos(dot)
    if (error < 0.0001) {
      return heading
    }

    const maxCorrection = (Math.max(0, this.config.aimAssistMaxDeg) * Math.PI) / 180
    const correction = Math.min(error * assist, maxCorrection)
    if (correction < 0.0001) {
      return heading
    }

    // Turning about heading x goal swings the kick toward the posts by exactly
    // the amount wanted, from whichever side it started on.
    const axis = heading.cross(this.goalHeading)
    if (axis.length < 0.000001) {
      return heading
    }
    return quat.angleAxis(correction, axis.normalize()).multiplyVec3(heading).normalize()
  }
}
