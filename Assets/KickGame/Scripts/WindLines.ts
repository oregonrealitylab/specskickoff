/**
 * Joyshed: Kick Game — the wind indicator.
 *
 * A band of thin white streaks drifting across the face of the uprights. It is
 * the only thing telling the player which way the wind is pushing and how hard,
 * so it reads direction by which way the streaks travel and strength by how
 * fast they go — no numbers, no legend.
 *
 * The streaks live under one parent that is turned to face the kicker once, so
 * each streak only has to move along the parent's local X. That keeps the
 * per-frame work to a single position write per streak.
 */
import * as Palette from "./Palette"

/** How many streaks make up the band. */
const LINE_COUNT = 22

/** Streak length and thickness, cm. */
const LINE_LENGTH = 55
const LINE_THICKNESS = 1.1

/** Ground-plane travel of the band, cm. Streaks wrap within this width. */
const FIELD_WIDTH = 720

/** Vertical span the streaks are scattered through, cm. */
const FIELD_HEIGHT = 380

/** Depth jitter so the band has some thickness rather than reading as a decal. */
const FIELD_DEPTH = 160

/** Screen speed at full strength, cm/s. */
const MAX_DRIFT_SPEED = 320

/** Stands the flat plane mesh upright so it faces along the parent's +Z. */
const QUAD_UPRIGHT: quat = quat.angleAxis(Math.PI / 2, vec3.right())

interface Streak {
  object: SceneObject
  /** Position along the band's local X, cm. */
  offset: number
  /** Height and depth within the band, cm. Fixed once at build time. */
  height: number
  depth: number
}

export class WindLines {
  private root: SceneObject
  private streaks: Streak[] = []
  private driftSpeed = 0
  private active = false

  /**
   * @param parent   Anchor to hang the band off.
   * @param mesh     Unit plane, cloned for every streak.
   * @param material Alpha-blended, depth-tested material.
   */
  constructor(parent: SceneObject, mesh: RenderMesh, material: Material, blankTexture: Texture | null) {
    this.root = global.scene.createSceneObject("WindLines")
    this.root.setParent(parent)

    for (let i = 0; i < LINE_COUNT; i++) {
      const object = global.scene.createSceneObject(`WindLine_${i}`)
      object.setParent(this.root)
      object.getTransform().setLocalRotation(QUAD_UPRIGHT)
      object.getTransform().setLocalScale(new vec3(LINE_LENGTH, 1, LINE_THICKNESS))

      const visual = object.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
      visual.mesh = mesh
      const streakMaterial = material.clone()
      if (blankTexture) {
        streakMaterial.mainPass.baseTex = blankTexture
      }
      streakMaterial.mainPass.baseColor = Palette.WIND_LINE
      visual.clearMaterials()
      visual.addMaterial(streakMaterial)

      // Scattered rather than gridded, so the band reads as moving air instead
      // of a fence.
      this.streaks.push({
        object: object,
        offset: (Math.random() - 0.5) * FIELD_WIDTH,
        height: Math.random() * FIELD_HEIGHT,
        depth: (Math.random() - 0.5) * FIELD_DEPTH
      })
    }

    this.setEnabled(false)
  }

  /**
   * Places the band in front of the uprights, square to the kick line.
   *
   * @param center  Base of the goal.
   * @param facing  Direction from the goal back toward the tee.
   * @param standoff How far in front of the goal the band sits, cm.
   */
  place(center: vec3, facing: vec3, standoff: number): void {
    const transform = this.root.getTransform()
    transform.setWorldPosition(center.add(facing.normalize().uniformScale(standoff)))
    // `facing` already points back at the kicker, which is the way the band's
    // face needs to look.
    transform.setWorldRotation(quat.lookAt(facing.normalize(), vec3.up()))
    this.layout()
  }

  /**
   * Sets which way and how hard the wind blows.
   *
   * @param lateral  Signed component across the goal: negative drifts left.
   * @param strength 0..1, scaling how fast the streaks travel.
   */
  setWind(lateral: number, strength: number): void {
    const direction = lateral >= 0 ? 1 : -1
    this.driftSpeed = direction * Math.max(0, Math.min(1, strength)) * MAX_DRIFT_SPEED
  }

  setEnabled(enabled: boolean): void {
    this.active = enabled
    this.root.enabled = enabled
  }

  /** Removes the band from the scene. */
  destroy(): void {
    this.root.destroy()
    this.streaks = []
    this.active = false
  }

  /** Drifts every streak, wrapping it back around when it leaves the band. */
  update(deltaTime: number): void {
    if (!this.active || this.driftSpeed === 0) {
      return
    }
    const half = FIELD_WIDTH / 2
    for (const streak of this.streaks) {
      streak.offset += this.driftSpeed * deltaTime
      if (streak.offset > half) {
        streak.offset -= FIELD_WIDTH
      } else if (streak.offset < -half) {
        streak.offset += FIELD_WIDTH
      }
    }
    this.layout()
  }

  private layout(): void {
    for (const streak of this.streaks) {
      streak.object.getTransform().setLocalPosition(new vec3(streak.offset, streak.height, streak.depth))
    }
  }
}
