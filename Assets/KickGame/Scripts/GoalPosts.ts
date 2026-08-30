/**
 * Joyshed: Kick Game — the uprights.
 *
 * Built from cloned cylinders at runtime rather than shipped as a model, so
 * there is no import to keep in sync and the dimensions stay parameterized.
 * Defaults are NFL regulation; `scale` shrinks the whole structure for
 * testing indoors.
 */
import {KickResult} from "./BallFlight"
import * as Palette from "./Palette"

/** Regulation crossbar height, cm (10 ft). */
const CROSSBAR_HEIGHT = 305

/** Regulation distance between the uprights, cm (18 ft 6 in). */
const UPRIGHT_SEPARATION = 565

/** How far the uprights rise above the crossbar, cm. */
const UPRIGHT_RISE = 600

/** Post thickness, cm. */
const POST_RADIUS = 6

export type Verdict = "good" | "short" | "under" | "wide-left" | "wide-right"

export interface GoalGeometry {
  /** World position of the goal's base, centered between the uprights. */
  center: vec3
  /** Unit vector pointing from the goal back toward the tee. */
  facing: vec3
  /** Unit vector along the crossbar, to the kicker's right. */
  right: vec3
  crossbarHeight: number
  halfSeparation: number
}

export class GoalPosts {
  readonly root: SceneObject
  private geometry: GoalGeometry

  /**
   * @param parent    Anchor object the goal is parented to.
   * @param mesh      Unit cylinder mesh, cloned for every post.
   * @param material  Base material; a tinted clone is applied to each post.
   * @param scale     Multiplier on all regulation dimensions.
   */
  constructor(
    parent: SceneObject,
    private readonly mesh: RenderMesh,
    private readonly material: Material,
    private readonly blankTexture: Texture | null,
    center: vec3,
    facing: vec3,
    right: vec3,
    private readonly scale: number = 1
  ) {
    this.root = global.scene.createSceneObject("GoalPosts")
    this.root.setParent(parent)
    this.root.getTransform().setWorldPosition(center)

    this.geometry = {
      center: center,
      facing: facing.normalize(),
      right: right.normalize(),
      crossbarHeight: CROSSBAR_HEIGHT * scale,
      halfSeparation: (UPRIGHT_SEPARATION * scale) / 2
    }

    this.build()
  }

  get goalGeometry(): GoalGeometry {
    return this.geometry
  }

  private build(): void {
    const height = this.geometry.crossbarHeight
    const halfSeparation = this.geometry.halfSeparation
    const rise = UPRIGHT_RISE * this.scale
    const radius = POST_RADIUS * this.scale
    const right = this.geometry.right

    // Base post: ground up to the crossbar.
    this.addPost(
      new vec3(0, height / 2, 0),
      new vec3(radius * 2, height, radius * 2),
      quat.angleAxis(0, vec3.up())
    )

    // Crossbar: laid along the right axis at crossbar height.
    const crossbarRotation = quat.rotationFromTo(vec3.up(), right)
    this.addPost(
      new vec3(0, height, 0),
      new vec3(radius * 1.7, halfSeparation * 2, radius * 1.7),
      crossbarRotation
    )

    // The two uprights.
    for (const side of [-1, 1]) {
      const offset = right.uniformScale(side * halfSeparation)
      this.addPost(
        new vec3(offset.x, height + rise / 2, offset.z),
        new vec3(radius * 1.7, rise, radius * 1.7),
        quat.angleAxis(0, vec3.up())
      )
    }
  }

  /** Creates one cylinder post as a child of the goal root. */
  private addPost(localPosition: vec3, scale: vec3, rotation: quat): void {
    const postObject = global.scene.createSceneObject("Post")
    postObject.setParent(this.root)

    const transform = postObject.getTransform()
    transform.setLocalPosition(localPosition)
    transform.setLocalRotation(rotation)
    transform.setLocalScale(scale)

    const visual = postObject.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    visual.mesh = this.mesh

    // Clone per post and set every value in code — cloned materials do not
    // inherit Inspector state.
    const postMaterial = this.material.clone()
    // Flat white underneath, so the yellow is yellow rather than the stock
    // checkerboard tinted yellow.
    if (this.blankTexture) {
      postMaterial.mainPass.baseTex = this.blankTexture
    }
    postMaterial.mainPass.baseColor = Palette.GOALPOST
    visual.clearMaterials()
    visual.addMaterial(postMaterial)
  }

  /**
   * Scores a completed kick.
   *
   * The posts are treated as extending infinitely upward: any height above the
   * crossbar counts, so a ball that sails far over the uprights but between
   * them is good. There is deliberately no upper bound.
   *
   * The two ways of being low are reported separately. A ball that never
   * reached the posts is short; one that got there but passed beneath the bar
   * is under. They look alike from behind the tee — a steep kick that falls
   * before the posts can appear to clear them — so naming which happened is
   * what makes the result readable.
   */
  evaluate(result: KickResult): Verdict {
    if (result.heightAtGoalPlane === null || result.lateralAtGoalPlane === null) {
      return "short"
    }
    if (result.heightAtGoalPlane < this.geometry.crossbarHeight) {
      return "under"
    }
    if (result.lateralAtGoalPlane < -this.geometry.halfSeparation) {
      return "wide-left"
    }
    if (result.lateralAtGoalPlane > this.geometry.halfSeparation) {
      return "wide-right"
    }
    return "good"
  }

  /**
   * Slides the whole structure to a new spot on the same kick line. Only the
   * centre changes — the posts keep their built geometry and their facing, so
   * this is a transform move rather than a rebuild.
   */
  moveTo(center: vec3): void {
    this.geometry.center = center
    this.root.getTransform().setWorldPosition(center)
  }

  setEnabled(enabled: boolean): void {
    this.root.enabled = enabled
  }
}

/** Human-readable line for the results panel. */
export function verdictLabel(verdict: Verdict): string {
  return verdict === "good" ? "It's Good!" : "Miss!"
}

/** Short explanation shown under the verdict. */
export function verdictDetail(verdict: Verdict): string {
  switch (verdict) {
    case "good":
      return "Right through the uprights."
    case "short":
      return "Short — it came down before the posts."
    case "under":
      return "Under the bar."
    case "wide-left":
      return "Wide left."
    case "wide-right":
      return "Wide right."
  }
}
