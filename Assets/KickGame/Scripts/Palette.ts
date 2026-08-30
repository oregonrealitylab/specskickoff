/**
 * Joyshed: Kick Game — Florida Gators palette.
 *
 * Official brand hex codes:
 *   Orange #FA4616
 *   Blue   #0021A5
 *
 * Every color the game paints comes from here so the UI Kit's default
 * purple/green theme never leaks through. Shades are derived rather than
 * hand-picked so hover/press states stay on-brand.
 */

/** Builds a vec4 from 0-255 sRGB components. */
export function rgb(r: number, g: number, b: number, a: number = 1): vec4 {
  return new vec4(r / 255, g / 255, b / 255, a)
}

/** Blends toward white by `t` (0..1), preserving alpha. */
export function lighten(color: vec4, t: number): vec4 {
  return new vec4(
    color.x + (1 - color.x) * t,
    color.y + (1 - color.y) * t,
    color.z + (1 - color.z) * t,
    color.w
  )
}

/** Blends toward black by `t` (0..1), preserving alpha. */
export function darken(color: vec4, t: number): vec4 {
  return new vec4(color.x * (1 - t), color.y * (1 - t), color.z * (1 - t), color.w)
}

/** Same color at a different alpha. */
export function withAlpha(color: vec4, a: number): vec4 {
  return new vec4(color.x, color.y, color.z, a)
}

// --- Brand ---------------------------------------------------------------

/** Florida Gators orange, #FA4616. */
export const ORANGE: vec4 = rgb(250, 70, 22)

/** Florida Gators blue, #0021A5. */
export const BLUE: vec4 = rgb(0, 33, 165)

// --- Derived UI states ---------------------------------------------------

export const ORANGE_HOVER: vec4 = lighten(ORANGE, 0.22)
export const ORANGE_PRESS: vec4 = darken(ORANGE, 0.28)

/**
 * Secondary button fill. Straight Gators blue sits too close to the panel
 * backing to read as a control, so the secondary action is lifted off it.
 */
export const BLUE_SECONDARY: vec4 = lighten(BLUE, 0.42)
export const BLUE_HOVER: vec4 = lighten(BLUE, 0.58)
export const BLUE_PRESS: vec4 = lighten(BLUE, 0.2)

/**
 * Panel backing. The Kit's panel material is a translucent glass — which is
 * the right look for AR — so the fill is kept saturated rather than dark, or
 * it blends out to grey against a bright room.
 */
export const PANEL_BG: vec4 = withAlpha(darken(BLUE, 0.12), 1.0)

/** Panel border — orange keyline. */
export const PANEL_BORDER: vec4 = ORANGE

/** Primary text on the blue panel. */
export const TEXT_PRIMARY: vec4 = rgb(255, 255, 255)

/**
 * Secondary/supporting text. Pale, because the panel art behind it is a deep
 * blue — the earlier navy was chosen for the old orange backdrop and vanishes
 * against this one.
 */
export const TEXT_SECONDARY: vec4 = rgb(226, 232, 248)

/** Success readout ("It's Good!"). */
export const TEXT_SUCCESS: vec4 = rgb(40, 235, 130)

/** Failure readout ("Miss!"). Warm, so it separates from the blue backdrop. */
export const TEXT_FAIL: vec4 = ORANGE_HOVER

/** Goal post yellow — the one non-brand color, because uprights read as yellow. */
export const GOALPOST: vec4 = rgb(255, 205, 30)

/**
 * Subtle inset shown where panel artwork will go, until a texture is assigned.
 * Light rather than dark: the panel art behind it is deep blue, and the earlier
 * dark tint left an empty image slot completely invisible.
 */
export const IMAGE_PLACEHOLDER: vec4 = withAlpha(rgb(255, 255, 255), 0.16)

/** Halo around the ball, for visibility against a busy tailgate background. */
export const BALL_GLOW: vec4 = rgb(255, 255, 255)

/** Field the player's typed initials appear in. */
export const INPUT_FIELD: vec4 = withAlpha(rgb(255, 255, 255), 0.2)

/** Slider track and knob. */
export const SLIDER_TRACK: vec4 = withAlpha(rgb(255, 255, 255), 0.35)
export const SLIDER_KNOB: vec4 = ORANGE

/** Plate tint for a settings option that is available but not selected. */
export const OPTION_MUTED: vec4 = rgb(186, 186, 186)

/** Wind streaks in front of the uprights. Kept faint — a hint, not a curtain. */
export const WIND_LINE: vec4 = withAlpha(rgb(255, 255, 255), 0.42)

/** Trail left behind a kicked ball. Vec3 — the trail component takes RGB. */
export const TRAIL_RGB: vec3 = new vec3(ORANGE.x, ORANGE.y, ORANGE.z)

/** Surface-placement reticle color while hunting for a surface. */
export const RETICLE: vec4 = withAlpha(ORANGE, 0.85)
