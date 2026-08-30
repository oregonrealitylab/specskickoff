/**
 * Joyshed: Kick Game — choosing where the game lives.
 *
 * Casts the user's gaze ray at the real world through the World Query Module,
 * parks a reticle on whatever it hits, and locks the anchor in on a pinch.
 *
 * World Query is device-only, so there is a preview path: the gaze ray is
 * intersected with a virtual floor a fixed drop below the camera. That keeps
 * the whole flow — aim, pinch, anchor — reachable in Lens Studio.
 *
 * The reticle is the ground logo itself, laid flat and slightly translucent, so
 * aiming is a direct preview: what you see while you are choosing the spot is
 * exactly the mat that stays there once you pinch.
 */
import * as Palette from "./Palette"

/** How far ahead of the camera to cast, cm. */
const RAY_LENGTH = 800

/** Preview only: how far below the camera the virtual floor sits, cm. */
const EDITOR_FLOOR_DROP = 110

/** Preview only: distance limits for the gaze/floor intersection, cm. */
const EDITOR_MIN_DISTANCE = 80
const EDITOR_MAX_DISTANCE = 450

/**
 * Preview only: where the reticle rests when the user is looking level. Far
 * enough out that the floor point lands inside the field of view rather than
 * below its bottom edge.
 */
const EDITOR_DEFAULT_DISTANCE = 300

/** How far the reticle floats off the surface, cm. Enough to clear z-fighting. */
const RETICLE_LIFT = 2

/**
 * Opacity of the reticle while the player is still aiming. Faint on purpose —
 * the marker only reaches full strength once the spot is committed, which is
 * the moment the placed mat fades up.
 */
const RETICLE_OPACITY = 0.4

/** Copy on the floating prompt above the marker. */
const PROMPT_TEXT = "Pinch to Spot Kick"

/** How far the prompt floats above the surface, cm. */
const PROMPT_HEIGHT = 38

/** Prompt type size, in world Text units. */
const PROMPT_TEXT_SIZE = 380

/** Seconds the prompt takes to fade out once the spot is confirmed. */
const PROMPT_FADE_SECONDS = 0.45

export interface SurfaceHit {
  position: vec3
  normal: vec3
}

export class SurfacePlacer {
  private hitTestSession: HitTestSession | null = null
  private reticle: SceneObject
  private currentHit: SurfaceHit | null = null
  private active = false

  private promptObject: SceneObject | null = null
  private promptText: Text | null = null
  private promptAlpha = 1
  private promptFading = false

  constructor(
    parent: SceneObject,
    worldQueryModule: WorldQueryModule | null,
    private readonly cameraTransform: Transform,
    quadMesh: RenderMesh,
    decalMaterial: Material,
    logoTexture: Texture | null,
    sizeCm: number,
    font: Font | null
  ) {
    if (worldQueryModule && !global.deviceInfoSystem.isEditor()) {
      const options = HitTestSessionOptions.create()
      // Smoothing matters here: the depth data updates at roughly 5Hz, and an
      // unfiltered reticle jitters badly while the user is aiming.
      options.filter = true
      this.hitTestSession = worldQueryModule.createHitTestSessionWithOptions(options)
    }

    this.reticle = this.buildReticle(parent, quadMesh, decalMaterial, logoTexture, sizeCm)
    this.reticle.enabled = false
    this.buildPrompt(parent, font)
  }

  /** The logo, laid flat, showing where the game will anchor. */
  private buildReticle(
    parent: SceneObject,
    mesh: RenderMesh,
    material: Material,
    texture: Texture | null,
    sizeCm: number
  ): SceneObject {
    const root = global.scene.createSceneObject("PlacementReticle")
    root.setParent(parent)

    const marker = global.scene.createSceneObject("ReticleLogo")
    marker.setParent(root)
    // The plane mesh already lies flat with its normal up, so it needs no
    // rotation of its own — the root is what gets turned onto the surface.
    const size = Math.max(10, sizeCm)
    marker.getTransform().setLocalScale(new vec3(size, 1, size))

    const visual = marker.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    visual.mesh = mesh

    const markerMaterial = material.clone()
    if (texture) {
      markerMaterial.mainPass.baseTex = texture
      markerMaterial.mainPass.baseColor = new vec4(1, 1, 1, RETICLE_OPACITY)
    } else {
      markerMaterial.mainPass.baseColor = Palette.RETICLE
    }
    visual.clearMaterials()
    visual.addMaterial(markerMaterial)

    return root
  }

  /**
   * The floating call to action above the marker. It lives outside the reticle
   * so it can face the camera independently — the reticle itself is laid flat
   * against the floor.
   */
  private buildPrompt(parent: SceneObject, font: Font | null): void {
    const object = global.scene.createSceneObject("PlacementPrompt")
    object.setParent(parent)

    const text = object.createComponent("Component.Text") as Text
    if (font) {
      text.font = font
    }
    text.text = PROMPT_TEXT
    text.size = PROMPT_TEXT_SIZE
    text.horizontalAlignment = HorizontalAlignment.Center
    text.verticalAlignment = VerticalAlignment.Center
    text.textFill.color = Palette.TEXT_PRIMARY

    this.promptObject = object
    this.promptText = text
    object.enabled = false

    // Its own tick: the fade has to keep running after placement is confirmed,
    // by which point the game has stopped calling update() on this placer.
    const driver = object.createComponent("Component.ScriptComponent") as ScriptComponent
    driver.createEvent("UpdateEvent").bind(() => this.updatePrompt())
  }

  /** Faces the prompt at the viewer and runs the fade-out. */
  private updatePrompt(): void {
    if (!this.promptObject || !this.promptText || !this.promptObject.enabled) {
      return
    }

    const transform = this.promptObject.getTransform()
    // lookAt aims the object's backward axis at the vector given, so handing it
    // the direction to the camera is what turns the text's face toward it.
    const toCamera = this.cameraTransform.getWorldPosition().sub(transform.getWorldPosition())
    if (toCamera.length > 0.001) {
      transform.setWorldRotation(quat.lookAt(toCamera, vec3.up()))
    }

    if (!this.promptFading) {
      return
    }
    this.promptAlpha -= getDeltaTime() / PROMPT_FADE_SECONDS
    if (this.promptAlpha <= 0) {
      this.promptAlpha = 0
      this.promptFading = false
      this.promptObject.enabled = false
    }
    this.promptText.textFill.color = Palette.withAlpha(Palette.TEXT_PRIMARY, this.promptAlpha)
  }

  start(): void {
    this.active = true
    this.currentHit = null
    this.reticle.enabled = true
    if (this.promptObject && this.promptText) {
      this.promptFading = false
      this.promptAlpha = 1
      this.promptText.textFill.color = Palette.TEXT_PRIMARY
      this.promptObject.enabled = true
    }
    if (this.hitTestSession) {
      this.hitTestSession.start()
    }
  }

  stop(): void {
    this.active = false
    this.reticle.enabled = false
    // The marker snaps away, but the prompt fades — it is the thing the player
    // was reading, so blinking it out reads as a glitch.
    this.promptFading = true
    if (this.hitTestSession) {
      this.hitTestSession.stop()
    }
  }

  /** The surface currently under the reticle, or null while nothing is found. */
  get hit(): SurfaceHit | null {
    return this.currentHit
  }

  update(): void {
    if (!this.active) {
      return
    }

    if (this.hitTestSession) {
      const origin = this.cameraTransform.getWorldPosition()
      const direction = this.cameraTransform.forward.uniformScale(-1)
      const end = origin.add(direction.uniformScale(RAY_LENGTH))
      this.hitTestSession.hitTest(origin, end, (result) => {
        if (result) {
          this.applyHit({position: result.position, normal: result.normal})
        }
      })
    } else {
      this.applyHit(this.editorFloorHit())
    }
  }

  /**
   * Preview stand-in for a real hit test: intersects the gaze ray with a flat
   * virtual floor a fixed drop below the camera, so aiming the reticle by
   * looking around behaves the way it will on device.
   */
  private editorFloorHit(): SurfaceHit {
    const cameraPosition = this.cameraTransform.getWorldPosition()
    const forward = this.cameraTransform.forward.uniformScale(-1)
    const floorY = cameraPosition.y - EDITOR_FLOOR_DROP

    let distance = EDITOR_DEFAULT_DISTANCE
    if (forward.y < -0.05) {
      // Looking down: walk the ray until it meets the floor plane.
      distance = Math.min(EDITOR_MAX_DISTANCE, Math.max(EDITOR_MIN_DISTANCE, EDITOR_FLOOR_DROP / -forward.y))
    }

    const along = cameraPosition.add(forward.uniformScale(distance))
    return {position: new vec3(along.x, floorY, along.z), normal: vec3.up()}
  }

  private applyHit(hit: SurfaceHit): void {
    this.currentHit = hit
    const normal = hit.normal.normalize()

    const transform = this.reticle.getTransform()
    // Lift very slightly off the surface so the logo does not z-fight the floor.
    transform.setWorldPosition(hit.position.add(normal.uniformScale(RETICLE_LIFT)))
    transform.setWorldRotation(groundRotation(this.headingFromCamera(), normal))

    if (this.promptObject) {
      this.promptObject.getTransform().setWorldPosition(hit.position.add(normal.uniformScale(PROMPT_HEIGHT)))
    }
  }

  /** The direction the player is facing, flattened onto the ground plane. */
  private headingFromCamera(): vec3 {
    const forward = this.cameraTransform.forward.uniformScale(-1)
    const flat = new vec3(forward.x, 0, forward.z)
    return flat.length > 0.001 ? flat.normalize() : vec3.forward()
  }
}

/**
 * Rotation that lays a flat quad on a surface with its artwork the right way up
 * for someone looking along `heading`.
 *
 * The plane mesh already lies flat with its normal up, so this only has to turn
 * that normal onto the surface and spin the quad about it. The heading is
 * negated because `quat.lookAt` aims the object's backward axis at the vector
 * it is given — without that the logo reads upside down to the kicker.
 */
export function groundRotation(heading: vec3, normal: vec3): quat {
  return quat.lookAt(heading.uniformScale(-1), normal)
}
