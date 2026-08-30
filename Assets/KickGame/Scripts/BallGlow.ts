/**
 * Joyshed: Kick Game — the halo that keeps the ball findable.
 *
 * A soft white disc that rides with the ball, always facing the viewer, larger
 * than the ball and pulsing gently. Because the ball is opaque and this is
 * drawn behind it with depth testing on, the middle is hidden and what survives
 * is a ring of light around the silhouette — a rim glow without a rim shader.
 *
 * The falloff texture is generated at runtime, so there is no art to keep in
 * sync and nothing to re-import when the project moves between Studio versions.
 */
import * as Palette from "./Palette"

/** Resolution of the generated falloff. Small is fine — it is pure gradient. */
const GLOW_TEXTURE_SIZE = 64

/** Halo size as a multiple of the ball's long axis, at rest and at full pulse. */
const GLOW_SCALE_MIN = 1.55
const GLOW_SCALE_MAX = 1.85

/** Halo opacity across the pulse. */
const GLOW_ALPHA_MIN = 0.22
const GLOW_ALPHA_MAX = 0.55

/** Pulses per second. */
const GLOW_PULSE_HZ = 0.85

/** Stands the flat plane mesh upright so its face points along +Z. */
const QUAD_UPRIGHT: quat = quat.angleAxis(Math.PI / 2, vec3.right())

/**
 * Builds a radial falloff: opaque at the centre, fading to nothing at the rim.
 * Squaring the ramp keeps the bright core tight and the outer edge soft, which
 * is what stops the halo reading as a flat disc.
 */
export function createGlowTexture(): Texture {
  const size = GLOW_TEXTURE_SIZE
  const texture = ProceduralTextureProvider.createWithFormat(size, size, TextureFormat.RGBA8Unorm)
  const control = texture.control as ProceduralTextureProvider
  const pixels = new Uint8Array(size * size * 4)
  const centre = (size - 1) / 2

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x - centre) / centre
      const dy = (y - centre) / centre
      const distance = Math.sqrt(dx * dx + dy * dy)
      const falloff = Math.max(0, 1 - distance)
      const alpha = Math.round(falloff * falloff * 255)
      const i = (y * size + x) * 4
      pixels[i] = 255
      pixels[i + 1] = 255
      pixels[i + 2] = 255
      pixels[i + 3] = alpha
    }
  }

  control.setPixels(0, 0, size, size, pixels)
  return texture
}

export class BallGlow {
  private object: SceneObject
  private material: Material
  private elapsed = 0
  private ballSize = 25

  constructor(
    parent: SceneObject,
    mesh: RenderMesh,
    material: Material,
    texture: Texture,
    private readonly cameraTransform: Transform
  ) {
    this.object = global.scene.createSceneObject("BallGlow")
    this.object.setParent(parent)

    const visual = this.object.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    visual.mesh = mesh

    this.material = material.clone()
    this.material.mainPass.baseTex = texture
    this.material.mainPass.baseColor = Palette.withAlpha(Palette.BALL_GLOW, GLOW_ALPHA_MIN)
    visual.clearMaterials()
    visual.addMaterial(this.material)

    this.object.enabled = false
  }

  /** Sets the ball's long axis, which the halo is sized against. */
  setBallSize(sizeCm: number): void {
    this.ballSize = Math.max(1, sizeCm)
  }

  setEnabled(enabled: boolean): void {
    this.object.enabled = enabled
  }

  /** Removes the halo from the scene. */
  destroy(): void {
    this.object.destroy()
  }

  /** Rides the ball, faces the viewer, and breathes. */
  update(ballPosition: vec3, deltaTime: number): void {
    if (!this.object.enabled) {
      return
    }
    this.elapsed += deltaTime

    // A raised cosine: 0..1, spending a little longer at the dim end so the
    // pulse reads as breathing rather than blinking.
    const phase = 0.5 - 0.5 * Math.cos(this.elapsed * GLOW_PULSE_HZ * Math.PI * 2)

    const transform = this.object.getTransform()
    transform.setWorldPosition(ballPosition)

    const toCamera = this.cameraTransform.getWorldPosition().sub(ballPosition)
    if (toCamera.length > 0.001) {
      transform.setWorldRotation(quat.lookAt(toCamera, vec3.up()).multiply(QUAD_UPRIGHT))
    }

    const scale = this.ballSize * (GLOW_SCALE_MIN + (GLOW_SCALE_MAX - GLOW_SCALE_MIN) * phase)
    transform.setWorldScale(new vec3(scale, 1, scale))

    const alpha = GLOW_ALPHA_MIN + (GLOW_ALPHA_MAX - GLOW_ALPHA_MIN) * phase
    this.material.mainPass.baseColor = Palette.withAlpha(Palette.BALL_GLOW, alpha)
  }
}
