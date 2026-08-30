/**
 * Joyshed: Kick Game — ball state and flight integration.
 *
 * The ball has three lives: sitting upright on the tee, in the air on a
 * ballistic arc with a tumble on it, and down. This class owns all three and
 * reports what the kick did once it lands.
 */

/** Gravity in Lens Studio world units (cm/s^2). */
const GRAVITY = -981

/**
 * Light quadratic drag. Real footballs shed a meaningful fraction of their
 * speed; without this the arcs read as floaty and travel absurd distances.
 */
const DRAG_COEFFICIENT = 0.00012

/** Below this speed at ground contact the ball is considered dead. */
const REST_SPEED = 40

/** Ball long-axis length in cm, matched to a regulation football. */
export const BALL_LENGTH = 25

/** Radius used for foot/ball contact tests, in cm. */
export const BALL_CONTACT_RADIUS = 12

/**
 * The imported model lies with its long axis along X. A quarter turn about Z
 * stands it on its nose, which is how a ball sits on a kicking tee.
 */
const UPRIGHT_ROTATION: quat = quat.angleAxis(Math.PI / 2, new vec3(0, 0, 1))

/** Fixed step for the trajectory solver below, in seconds. */
const SOLVER_STEP = 1 / 120

/** Give up after this much simulated flight, in seconds. */
const SOLVER_MAX_TIME = 20

/**
 * Height the ball reaches at a given horizontal distance, in cm above the tee.
 *
 * This runs the same integration as `BallFlight.update` — same gravity, same
 * quadratic drag, same order of operations — so answers here match what the
 * ball actually does in flight. Used to work out how hard a kick has to be to
 * clear the crossbar, which is what the sensor calibrates against.
 */
export function heightAtDistance(exitSpeed: number, launchAngleDeg: number, distance: number): number {
  const radians = (launchAngleDeg * Math.PI) / 180
  let x = 0
  let y = 0
  let vx = exitSpeed * Math.cos(radians)
  let vy = exitSpeed * Math.sin(radians)

  for (let elapsed = 0; elapsed < SOLVER_MAX_TIME; elapsed += SOLVER_STEP) {
    const speed = Math.sqrt(vx * vx + vy * vy)
    // Drag is -k|v|v, so the per-axis factor is k|v| — matching the vector form
    // the flight integrator uses.
    const dragScale = DRAG_COEFFICIENT * speed
    const nextVx = vx + -dragScale * vx * SOLVER_STEP
    const nextVy = vy + (GRAVITY - dragScale * vy) * SOLVER_STEP
    const nextX = x + nextVx * SOLVER_STEP
    const nextY = y + nextVy * SOLVER_STEP

    if (nextX >= distance) {
      const span = nextX - x
      const t = span > 1e-6 ? (distance - x) / span : 0
      return y + (nextY - y) * t
    }
    // Came down before reaching the plane.
    if (nextY <= 0 && nextVy < 0) {
      return nextY
    }

    x = nextX
    y = nextY
    vx = nextVx
    vy = nextVy
  }
  return y
}

/**
 * The slowest kick at `launchAngleDeg` that still crosses the goal plane at or
 * above `height`. Found by bisection because quadratic drag has no closed form.
 * Returns `maxSpeed` when even that cannot get there.
 */
export function minimumExitSpeedToClear(
  distance: number,
  height: number,
  launchAngleDeg: number,
  maxSpeed: number
): number {
  if (heightAtDistance(maxSpeed, launchAngleDeg, distance) < height) {
    return maxSpeed
  }
  let low = 0
  let high = maxSpeed
  for (let i = 0; i < 24; i++) {
    const mid = (low + high) / 2
    if (heightAtDistance(mid, launchAngleDeg, distance) >= height) {
      high = mid
    } else {
      low = mid
    }
  }
  return high
}

export interface KickResult {
  /** Horizontal distance from tee to landing point, in cm. */
  distanceCm: number
  /** Peak height above the tee reached during flight, in cm. */
  peakHeightCm: number
  /** Speed the ball left the tee at, in cm/s. */
  exitSpeedCm: number
  /** Launch angle above horizontal, in degrees. */
  launchAngleDeg: number
  /** World position where the ball came to rest. */
  landingPosition: vec3
  /** Height above the tee plane as the ball crossed the goal plane, or null. */
  heightAtGoalPlane: number | null
  /** Signed sideways offset from the goal center at the goal plane, or null. */
  lateralAtGoalPlane: number | null
}

export type BallState = "teed" | "flying" | "landed"

export class BallFlight {
  private velocity: vec3 = vec3.zero()
  private spinAxis: vec3 = vec3.right()
  private spinRateDeg: number = 0
  private _state: BallState = "teed"

  private teePosition: vec3 = vec3.zero()
  private groundY: number = 0
  private peakHeight: number = 0
  private exitSpeed: number = 0
  private launchAngle: number = 0

  /** Goal plane, expressed as a point + inward normal, set by the manager. */
  /** Constant sideways push applied for the whole flight, cm/s^2. */
  private wind: vec3 = vec3.zero()

  private goalPlanePoint: vec3 | null = null
  private goalPlaneNormal: vec3 | null = null
  private goalRightAxis: vec3 | null = null
  private previousSignedDistance: number = 0
  private heightAtGoalPlane: number | null = null
  private lateralAtGoalPlane: number | null = null

  constructor(private readonly ballObject: SceneObject) {}

  get state(): BallState {
    return this._state
  }

  get sceneObject(): SceneObject {
    return this.ballObject
  }

  getWorldPosition(): vec3 {
    return this.ballObject.getTransform().getWorldPosition()
  }

  /**
   * Parks the ball upright on the tee at `position`, nose up, ready to be hit.
   * `groundY` is the height of the placed surface.
   */
  placeOnTee(position: vec3, groundY: number): void {
    this.teePosition = position
    this.groundY = groundY
    this.velocity = vec3.zero()
    this.spinRateDeg = 0
    this.peakHeight = 0
    this.exitSpeed = 0
    this.launchAngle = 0
    this.heightAtGoalPlane = null
    this.lateralAtGoalPlane = null
    this.wind = vec3.zero()
    this._state = "teed"

    const transform = this.ballObject.getTransform()
    transform.setWorldPosition(position)
    transform.setWorldRotation(UPRIGHT_ROTATION)
    this.ballObject.enabled = true
  }

  /**
   * Defines the vertical plane the uprights sit in. Crossing it is what decides
   * good-vs-miss, so the ball records its height and lateral offset there.
   */
  setGoalPlane(point: vec3, normal: vec3, rightAxis: vec3, ballPosition: vec3): void {
    this.goalPlanePoint = point
    this.goalPlaneNormal = normal.normalize()
    this.goalRightAxis = rightAxis.normalize()
    this.previousSignedDistance = ballPosition.sub(point).dot(this.goalPlaneNormal)
  }

  /**
   * Sets the wind acting on the next flight, as an acceleration in cm/s^2.
   * Modelled as a steady push rather than a drag-relative force: it is easier
   * to read on the wind indicator and easier to aim off.
   */
  setWind(wind: vec3): void {
    this.wind = wind
  }

  /**
   * Sends the ball off the tee. `velocity` is the full 3D exit velocity in
   * cm/s; the tumble is derived from it so the spin always matches the kick.
   */
  launch(velocity: vec3): void {
    this.velocity = velocity
    this._state = "flying"
    this.exitSpeed = velocity.length

    const horizontal = new vec3(velocity.x, 0, velocity.z)
    const horizontalSpeed = horizontal.length
    this.launchAngle = (Math.atan2(velocity.y, Math.max(horizontalSpeed, 0.001)) * 180) / Math.PI

    // Every kick puts a tumble on the ball: the axis is horizontal and square
    // to the direction of travel, so the ball turns end-over-end the way a
    // struck football does. Rate scales with how hard it was hit.
    const travelDirection = horizontalSpeed > 0.001 ? horizontal.normalize() : vec3.forward()
    this.spinAxis = travelDirection.cross(vec3.up()).normalize()
    this.spinRateDeg = Math.min(1440, 90 + this.exitSpeed * 1.6)
  }

  /**
   * Integrates one frame of flight. Returns a KickResult on the frame the ball
   * lands, and null on every other frame.
   */
  update(deltaTime: number): KickResult | null {
    if (this._state !== "flying") {
      return null
    }

    const transform = this.ballObject.getTransform()
    const position = transform.getWorldPosition()

    // Drag opposes motion and grows with the square of speed.
    const speed = this.velocity.length
    const dragMagnitude = DRAG_COEFFICIENT * speed * speed
    const drag = speed > 0.001 ? this.velocity.normalize().uniformScale(-dragMagnitude) : vec3.zero()

    this.velocity = this.velocity.add(
      new vec3(drag.x + this.wind.x, GRAVITY + drag.y + this.wind.y, drag.z + this.wind.z).uniformScale(deltaTime)
    )
    const nextPosition = position.add(this.velocity.uniformScale(deltaTime))

    this.peakHeight = Math.max(this.peakHeight, nextPosition.y - this.groundY)

    // Tumble continues for the whole flight.
    const spinDelta = quat.angleAxis((this.spinRateDeg * deltaTime * Math.PI) / 180, this.spinAxis)
    transform.setWorldRotation(spinDelta.multiply(transform.getWorldRotation()))

    this.recordGoalPlaneCrossing(position, nextPosition)

    // Ground contact ends the attempt.
    if (nextPosition.y <= this.groundY && this.velocity.y < 0) {
      const overshoot = this.groundY - nextPosition.y
      const travel = position.y - nextPosition.y
      const t = travel > 0.0001 ? 1 - overshoot / travel : 1
      const contact = position.add(nextPosition.sub(position).uniformScale(t))
      transform.setWorldPosition(new vec3(contact.x, this.groundY, contact.z))
      this._state = "landed"
      this.spinRateDeg = 0
      return this.buildResult(new vec3(contact.x, this.groundY, contact.z))
    }

    transform.setWorldPosition(nextPosition)

    // A kick that somehow never comes down still has to resolve.
    if (speed < REST_SPEED && nextPosition.y - this.groundY < 1) {
      this._state = "landed"
      return this.buildResult(nextPosition)
    }

    return null
  }

  /**
   * Detects the frame the ball passes the plane of the uprights and samples its
   * height and sideways offset there — the two numbers scoring needs.
   */
  private recordGoalPlaneCrossing(from: vec3, to: vec3): void {
    if (!this.goalPlanePoint || !this.goalPlaneNormal || !this.goalRightAxis) {
      return
    }
    if (this.heightAtGoalPlane !== null) {
      return
    }

    const previous = this.previousSignedDistance
    const current = to.sub(this.goalPlanePoint).dot(this.goalPlaneNormal)
    this.previousSignedDistance = current

    // Crossing from the near side to the far side.
    if (previous > 0 && current <= 0) {
      const span = previous - current
      const t = span > 0.0001 ? previous / span : 0
      const crossing = from.add(to.sub(from).uniformScale(t))
      this.heightAtGoalPlane = crossing.y - this.groundY
      this.lateralAtGoalPlane = crossing.sub(this.goalPlanePoint).dot(this.goalRightAxis)
    }
  }

  private buildResult(landing: vec3): KickResult {
    const delta = landing.sub(this.teePosition)
    const distance = Math.sqrt(delta.x * delta.x + delta.z * delta.z)
    return {
      distanceCm: distance,
      peakHeightCm: this.peakHeight,
      exitSpeedCm: this.exitSpeed,
      launchAngleDeg: this.launchAngle,
      landingPosition: landing,
      heightAtGoalPlane: this.heightAtGoalPlane,
      lateralAtGoalPlane: this.lateralAtGoalPlane
    }
  }
}
