/**
 * Joyshed: Kick Game — UI construction.
 *
 * Every panel is built from code, out of authored PNG art: a 3:4 panel
 * backdrop, a mid-length plate for buttons, and a squarer plate for the mode
 * choices. The art is drawn as plain textured quads rather than UI Kit shapes,
 * because the PNGs carry their own shape and alpha and the Kit's rounded-rect
 * shader would mask and tint them a second time.
 *
 * UI Kit Buttons are still what makes a button a button: they bring the
 * Interactable, the collider, and the hover/press state machine. Their own
 * visual is switched off and the PNG is parented under them, so the artwork
 * inherits the Kit's hover-lift and press-sink animation while the collider
 * stays exactly the size of the art.
 */
import {Interactable} from "SpectaclesInteractionKit.lspkg/Components/Interaction/Interactable/Interactable"
import {TargetingMode} from "SpectaclesInteractionKit.lspkg/Core/Interactor/Interactor"
import {Button} from "SpectaclesUIKit.lspkg/Scripts/Components/Button/Button"
import {RoundedRectangle} from "SpectaclesUIKit.lspkg/Scripts/Visuals/RoundedRectangle/RoundedRectangle"
import {RoundedRectangleVisual} from "SpectaclesUIKit.lspkg/Scripts/Visuals/RoundedRectangle/RoundedRectangleVisual"
import * as Palette from "./Palette"

/**
 * Panel size in centimeters, locked to the 3:4 of the backdrop art. Panels are
 * world-space, ~1m from the user.
 */
export const PANEL_WIDTH = 33
export const PANEL_HEIGHT = 44

/** Native pixel aspects of the button art, used to size the quads. */
const MID_BUTTON_ASPECT = 189 / 457
const SQUARE_BUTTON_ASPECT = 787 / 913

/** Inset of the home button from the panel's top-left corner, cm. */
export const HOME_BUTTON_PADDING = 5.0

/** Vertical gap between stacked corner buttons, cm. */
const CORNER_BUTTON_GAP = 1.2

/**
 * X of a corner button's outer edge, for lining panel content up with it.
 * Derived rather than written down twice, so content stays aligned when the
 * corner button is resized in the Inspector.
 */
export function cornerButtonOuterEdge(cornerButtonSize: number): number {
  return PANEL_WIDTH / 2 - HOME_BUTTON_PADDING + cornerButtonSize / 2
}

/** The house icon sits inside the plate. */
const HOME_ICON_SCALE = 0.56

/** Distance from the panel's top edge down to the header baseline, cm. */
const HEADER_INSET = 7.5

const HEADER_TEXT_SIZE = 76
const BODY_TEXT_SIZE = 50
const HEADLINE_TEXT_SIZE = 108

/** Z offsets keep text and buttons off the backdrop plane so nothing z-fights. */
const Z_BACKING = 0
const Z_CONTENT = 0.35
const Z_BUTTON = 0.7

/**
 * How far in front of the button's own plane the art sits, in cm. The Kit's
 * Element occupies that plane, so the art has to clear it.
 */
const ART_LIFT = 0.6

/** How far in front of the button art the label sits, in cm. */
const LABEL_Z_OFFSET = 0.4

/**
 * Draw order within a panel. The UI material has depth testing off — a panel is
 * a flat composition that should stack in a fixed order rather than fight the
 * depth buffer, which is also what keeps the Kit's leftover button geometry
 * from intermittently swallowing the art in front of it.
 */
const ORDER_BACKDROP = 0
const ORDER_IMAGE = 1
const ORDER_TEXT = 2
const ORDER_BUTTON_ART = 3
const ORDER_BUTTON_LABEL = 4

/** Stands the flat plane mesh upright so it faces the viewer. */
const QUAD_UPRIGHT: quat = quat.angleAxis(Math.PI / 2, vec3.right())

/** Slider geometry, cm. */
const SLIDER_TRACK_HEIGHT = 0.9
const SLIDER_KNOB_WIDTH = 2.6
const SLIDER_KNOB_HEIGHT = 4.2

/** Depth of the knob's grab volume, cm. Enough to catch a pinch from in front. */
const SLIDER_GRAB_DEPTH = 3

/** Hover/press feedback, per SIK visual guidance: lift on hover, sink on press. */
const HOVER_SCALE = 1.06
const PRESS_SCALE = 0.95

/** How quickly the art settles onto its hover/press scale, per second. */
const HOVER_EASE_RATE = 14

/** The shared art and typography every panel is built from. */
export interface UIAssets {
  /** Unit plane, cloned for every textured quad. */
  quadMesh: RenderMesh
  /** Alpha-blended unlit material; a clone carries each texture. */
  quadMaterial: Material
  /** Typeface for every string in the experience. */
  font: Font | null
  /** Display face for the jersey number. */
  numberFont: Font | null
  /** 3:4 panel backdrop. */
  panelTexture: Texture | null
  /** Half-width plate, for buttons that sit side by side. */
  midButtonTexture: Texture | null
  /** Squarer plate behind the mode choices. */
  squareButtonTexture: Texture | null
  /** House glyph for the home button. */
  homeIconTexture: Texture | null
  /** Cog glyph for the shortcut into settings. */
  settingsIconTexture: Texture | null
  /** Arrow glyph for stepping back out of settings. */
  backIconTexture: Texture | null

  /** Plate widths in cm, driven from the Inspector. Heights follow the art's aspect. */
  primaryButtonWidth: number
  midButtonWidth: number
  squareButtonWidth: number
  homeButtonSize: number

  /** Label sizes, also driven from the Inspector. */
  primaryButtonTextSize: number
  midButtonTextSize: number
  squareButtonTextSize: number
  /**
   * A 1x1 white texture. Quads with no artwork assigned use it so their fill
   * colour comes through cleanly, instead of the stock "no image" placeholder
   * that ships as the material's default texture.
   */
  blankTexture: Texture | null
}

/**
 * Builds the 1x1 white texture that untextured quads fall back to.
 *
 * Every material here is an ImageMaterial, whose stock base texture is a
 * checkerboard placeholder. Tinting that with a colour gives checkered colour,
 * not flat colour — so anything meant to be a solid needs this underneath.
 */
export function createBlankTexture(): Texture {
  const texture = ProceduralTextureProvider.createWithFormat(1, 1, TextureFormat.RGBA8Unorm)
  const control = texture.control as ProceduralTextureProvider
  control.setPixels(0, 0, 1, 1, new Uint8Array([255, 255, 255, 255]))
  return texture
}

/** A built image plate whose artwork can be swapped after the fact. */
export interface UIImage {
  setTexture(texture: Texture | null): void
}

/** A built slider. `setValue` moves it without firing the change callback. */
export interface UISlider {
  setValue(value: number): void
}

/** Which plate art a button is drawn on. */
export type ButtonKind = "mid" | "square"

/**
 * A built button. `setTint` multiplies the plate art, which is how the settings
 * screen shows which option is currently selected.
 */
export interface UIButton {
  button: Button
  setTint(color: vec4): void
  setLabel(value: string): void
}

/**
 * Callbacks the factory needs from the game so buttons can make noise. The
 * press hook is told which button fired, because not every press sounds alike —
 * committing to something reads differently from moving around the menus.
 */
export interface UIAudioHooks {
  onHover: () => void
  onPress: (label: string) => void
}

/**
 * A world-space panel: art backdrop, header, optional image, optional body
 * text, and buttons.
 */
export class UIPanel {
  readonly root: SceneObject
  private headerText: Text | null = null
  private bodyText: Text | null = null
  private buttons: Button[] = []

  /**
   * Every painted piece of the panel, with the colour it was authored in. A
   * panel fades as one composition, so the fade scales each piece's own alpha
   * rather than flattening them all to the same value.
   */
  private fadeQuads: {material: Material; baseColor: vec4}[] = []
  private fadeTexts: {text: Text; baseColor: vec4}[] = []
  private fadeDriver: ScriptComponent | null = null
  private fadeElapsed = 0
  private fadeDuration = 0
  private fading = false

  /**
   * @param backdropTexture Art behind this panel. Omit to use the shared one;
   *                        the main menu passes its own full-bleed artwork.
   */
  constructor(
    name: string,
    parent: SceneObject,
    private assets: UIAssets,
    private audio: UIAudioHooks,
    backdropTexture?: Texture | null
  ) {
    this.root = global.scene.createSceneObject(name)
    this.root.setParent(parent)

    this.addQuad(
      this.root,
      "Backdrop",
      PANEL_WIDTH,
      PANEL_HEIGHT,
      Z_BACKING,
      backdropTexture !== undefined ? backdropTexture : this.assets.panelTexture,
      Palette.PANEL_BG,
      ORDER_BACKDROP
    )
  }

  /**
   * Draws one textured quad. Falls back to a flat Gators fill when the texture
   * slot is empty, so the layout still reads with artwork pending.
   */
  private addQuad(
    parent: SceneObject,
    name: string,
    width: number,
    height: number,
    z: number,
    texture: Texture | null,
    fallbackColor: vec4 = Palette.PANEL_BG,
    renderOrder: number = ORDER_BACKDROP
  ): SceneObject {
    const quad = global.scene.createSceneObject(name)
    quad.setParent(parent)
    quad.getTransform().setLocalPosition(new vec3(0, 0, z))
    // The plane mesh lies flat in XZ with its normal up. A quarter turn about X
    // stands it upright facing +Z, which maps the mesh's Z extent to screen
    // height — hence the height going into the Z slot of the scale.
    quad.getTransform().setLocalRotation(QUAD_UPRIGHT)
    quad.getTransform().setLocalScale(new vec3(width, 1, height))

    const visual = quad.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    visual.mesh = this.assets.quadMesh
    visual.renderOrder = renderOrder

    // Cloned per quad and fully configured in code — a cloned material does not
    // inherit Inspector state.
    const material = this.assets.quadMaterial.clone()
    if (texture) {
      material.mainPass.baseTex = texture
      material.mainPass.baseColor = new vec4(1, 1, 1, 1)
    } else {
      if (this.assets.blankTexture) {
        material.mainPass.baseTex = this.assets.blankTexture
      }
      material.mainPass.baseColor = fallbackColor
    }
    visual.clearMaterials()
    visual.addMaterial(material)
    this.fadeQuads.push({material: material, baseColor: material.mainPass.baseColor})

    return quad
  }

  /** Creates a world Text child of the panel root, in the experience typeface. */
  private createText(
    name: string,
    size: number,
    color: vec4,
    parent?: SceneObject,
    renderOrder: number = ORDER_TEXT
  ): Text {
    const textObject = global.scene.createSceneObject(name)
    textObject.setParent(parent ?? this.root)
    const text = textObject.createComponent("Component.Text") as Text
    if (this.assets.font) {
      text.font = this.assets.font
    }
    text.size = size
    text.horizontalAlignment = HorizontalAlignment.Center
    text.verticalAlignment = VerticalAlignment.Center
    text.textFill.color = color
    text.renderOrder = renderOrder
    this.fadeTexts.push({text: text, baseColor: color})
    return text
  }

  /**
   * Sets the panel's title, creating it on first use — a panel that never calls
   * this has no header at all, which is what lets the main menu be nothing but
   * its artwork and two buttons.
   */
  setHeader(value: string, inset: number = HEADER_INSET): void {
    if (!this.headerText) {
      this.headerText = this.createText("Header", HEADER_TEXT_SIZE, Palette.TEXT_PRIMARY)
      this.headerText
        .getSceneObject()
        .getTransform()
        .setLocalPosition(new vec3(0, PANEL_HEIGHT / 2 - inset, Z_CONTENT))
    }
    this.headerText.text = value
  }

  /** A flat tinted rectangle — a field for text to sit in, not a control. */
  addPlate(name: string, localPosition: vec3, width: number, height: number, color: vec4): void {
    const plate = this.addQuad(this.root, `Plate_${name}`, width, height, 0, null, color, ORDER_IMAGE)
    plate.getTransform().setLocalPosition(new vec3(localPosition.x, localPosition.y, Z_CONTENT))
  }

  /**
   * A line of text placed freely, in either of the experience's two faces.
   * The display face is used for the jersey number, which is set large enough
   * to fill its corner of the panel.
   */
  addFreeText(
    name: string,
    localPosition: vec3,
    size: number,
    color: vec4 = Palette.TEXT_PRIMARY,
    useNumberFont: boolean = false
  ): Text {
    const text = this.createText(name, size, color)
    if (useNumberFont && this.assets.numberFont) {
      text.font = this.assets.numberFont
    }
    text.getSceneObject().getTransform().setLocalPosition(new vec3(localPosition.x, localPosition.y, Z_CONTENT))
    return text
  }

  /**
   * Adds the centered image plate. The returned handle lets the artwork be
   * swapped later, which is what the About carousel steps through.
   *
   * `width` and `height` bound the plate rather than dictating it: whatever
   * texture is shown keeps its own proportions and is scaled to the largest
   * size that still fits inside those bounds, centred. Carousel images arrive
   * at whatever dimensions they were authored at, and stretching each one to a
   * fixed frame is what makes them look wrong.
   */
  addImage(texture: Texture | null, width: number = 25, height: number = 14, yOffset: number = 4.0): UIImage {
    const image = this.addQuad(
      this.root,
      "Image",
      width,
      height,
      Z_CONTENT,
      texture,
      Palette.IMAGE_PLACEHOLDER,
      ORDER_IMAGE
    )
    image.getTransform().setLocalPosition(new vec3(0, yOffset, Z_CONTENT))

    const fitToBounds = (shown: Texture | null) => {
      let fitted = new vec2(width, height)
      if (shown) {
        const sourceWidth = shown.getWidth()
        const sourceHeight = shown.getHeight()
        if (sourceWidth > 0 && sourceHeight > 0) {
          // One scale for both axes is what preserves the aspect; taking the
          // smaller of the two keeps the result inside the frame.
          const scale = Math.min(width / sourceWidth, height / sourceHeight)
          fitted = new vec2(sourceWidth * scale, sourceHeight * scale)
        }
      }
      image.getTransform().setLocalScale(new vec3(fitted.x, 1, fitted.y))
    }
    fitToBounds(texture)

    return {
      setTexture: (next: Texture | null) => {
        this.setQuadTexture(image, next, Palette.IMAGE_PLACEHOLDER)
        fitToBounds(next)
      }
    }
  }

  /**
   * Swaps a quad's artwork, matching how `addQuad` paints: real artwork shows
   * unmodulated, and an empty slot falls back to a flat placeholder tint. The
   * recorded fade colour moves with it, or the next panel fade would undo it.
   */
  private setQuadTexture(quad: SceneObject, texture: Texture | null, fallbackColor: vec4): void {
    const visual = quad.getComponent("Component.RenderMeshVisual") as RenderMeshVisual
    if (!visual || !visual.mainMaterial) {
      return
    }
    const material = visual.mainMaterial
    let color = fallbackColor
    if (texture) {
      material.mainPass.baseTex = texture
      color = new vec4(1, 1, 1, 1)
    } else if (this.assets.blankTexture) {
      material.mainPass.baseTex = this.assets.blankTexture
    }
    material.mainPass.baseColor = color

    for (const entry of this.fadeQuads) {
      if (entry.material.isSame(material)) {
        entry.baseColor = color
      }
    }
  }

  /**
   * Adds the large centered readout the results panel leads with — the kick
   * distance is the number the player actually came for.
   */
  addHeadlineText(value: string, yOffset: number = 4.0): Text {
    const text = this.createText("Headline", HEADLINE_TEXT_SIZE, Palette.TEXT_PRIMARY)
    text.getSceneObject().getTransform().setLocalPosition(new vec3(0, yOffset, Z_CONTENT))
    text.text = value
    return text
  }

  /**
   * Adds a standalone label — a section heading inside a panel, sized like the
   * panel's own header. Unlike `addBodyText` it is not tracked as the panel's
   * body copy, so a panel can carry several without them overwriting each other.
   */
  addLabelText(
    value: string,
    yOffset: number,
    color: vec4 = Palette.TEXT_SECONDARY,
    size: number = HEADER_TEXT_SIZE
  ): Text {
    const text = this.createText(`Label_${value}`, size, color)
    text.getSceneObject().getTransform().setLocalPosition(new vec3(0, yOffset, Z_CONTENT))
    text.text = value
    return text
  }

  /** Adds a line of supporting copy under the image. */
  addBodyText(value: string, yOffset: number = -6.5, color: vec4 = Palette.TEXT_SECONDARY): Text {
    const text = this.createText("Body", BODY_TEXT_SIZE, color)
    text.getSceneObject().getTransform().setLocalPosition(new vec3(0, yOffset, Z_CONTENT))
    text.text = value
    this.bodyText = text
    return text
  }

  setBodyText(value: string, color?: vec4): void {
    if (!this.bodyText) {
      this.addBodyText(value)
    } else {
      this.bodyText.text = value
    }
    if (color && this.bodyText) {
      this.bodyText.textFill.color = color
    }
  }

  /**
   * Adds a button backed by one of the button PNGs.
   *
   * The Kit's Button supplies interaction; its squircle visual is switched off
   * and the art is drawn alongside it. Because the Element is sized to the
   * art's own aspect, the collider it fits is exactly the plate the player
   * sees — nothing outside the PNG is hoverable or pressable.
   */
  addButton(
    label: string,
    localPosition: vec3,
    onTrigger: () => void,
    options: {width?: number; kind?: ButtonKind; textSize?: number} = {}
  ): UIButton {
    const kind = options.kind ?? "mid"
    const width = options.width ?? this.defaultWidthFor(kind)
    const height = width * this.aspectFor(kind)
    const texture = this.textureFor(kind)

    // Art and label are created BEFORE the Kit's Button. Anything added to the
    // panel after the Button is initialized does not render — the Element
    // appears to take over the panel's draw list at that point — so the art
    // goes down first and the interactive layer is bolted on afterwards.
    const art = this.addQuad(
      this.root,
      `Art_${label}`,
      width,
      height,
      0,
      texture,
      Palette.ORANGE,
      ORDER_BUTTON_ART
    )
    art
      .getTransform()
      .setLocalPosition(new vec3(localPosition.x, localPosition.y, localPosition.z + Z_BUTTON + ART_LIFT))

    const labelText = this.createText(
      `Label_${label}`,
      options.textSize ?? this.defaultTextSizeFor(kind),
      Palette.TEXT_PRIMARY,
      undefined,
      ORDER_BUTTON_LABEL
    )
    // Button copy is upper case throughout, applied here rather than at every
    // call site so a relabel cannot quietly break the convention.
    labelText.text = label.toUpperCase()
    labelText
      .getSceneObject()
      .getTransform()
      .setLocalPosition(
        new vec3(localPosition.x, localPosition.y, localPosition.z + Z_BUTTON + ART_LIFT + LABEL_Z_OFFSET)
      )

    const button = this.addInteractionLayer(label, localPosition, width, height, onTrigger)
    this.driveHoverFeedback(button, [
      {object: art, base: new vec3(width, 1, height)},
      {object: labelText.getSceneObject(), base: vec3.one()}
    ])

    return {
      button: button,
      setTint: (color: vec4) => this.tintQuad(art, color),
      setLabel: (value: string) => {
        labelText.text = value.toUpperCase()
      }
    }
  }

  /**
   * A small plate tucked into one of the panel's top corners, carrying a glyph
   * instead of a label. Inset far enough that it never crowds the edge.
   */
  /**
   * @param row Which slot down the edge to sit in. 0 is the corner itself;
   *            1 stacks directly beneath it, spaced off the button's own size
   *            so a column of them stays evenly gapped at any Inspector width.
   */
  addCornerButton(
    name: string,
    icon: Texture | null,
    corner: "left" | "right",
    onTrigger: () => void,
    row: number = 0
  ): UIButton {
    const size = Math.max(1, this.assets.homeButtonSize)
    const x = (corner === "left" ? -1 : 1) * (PANEL_WIDTH / 2 - HOME_BUTTON_PADDING)
    const y = PANEL_HEIGHT / 2 - HOME_BUTTON_PADDING - row * (size + CORNER_BUTTON_GAP)
    const z = Z_BUTTON + ART_LIFT

    const plate = this.addQuad(
      this.root,
      `Art_${name}`,
      size,
      size,
      0,
      this.assets.squareButtonTexture,
      Palette.ORANGE,
      ORDER_BUTTON_ART
    )
    plate.getTransform().setLocalPosition(new vec3(x, y, z))

    const iconSize = size * HOME_ICON_SCALE
    const glyph = this.addQuad(
      this.root,
      `Icon_${name}`,
      iconSize,
      iconSize,
      0,
      icon,
      Palette.TEXT_PRIMARY,
      ORDER_BUTTON_LABEL
    )
    glyph.getTransform().setLocalPosition(new vec3(x, y, z + LABEL_Z_OFFSET))

    const button = this.addInteractionLayer(name, new vec3(x, y, 0), size, size, onTrigger)
    this.driveHoverFeedback(button, [
      {object: plate, base: new vec3(size, 1, size)},
      {object: glyph, base: new vec3(iconSize, 1, iconSize)}
    ])

    return {
      button: button,
      setTint: (color: vec4) => this.tintQuad(plate, color),
      setLabel: () => {}
    }
  }

  /** The home button, always in the top-left, on every panel. */
  addHomeButton(onTrigger: () => void): UIButton {
    return this.addCornerButton("Home", this.assets.homeIconTexture, "left", onTrigger)
  }

  private defaultWidthFor(kind: ButtonKind): number {
    return kind === "square" ? this.assets.squareButtonWidth : this.assets.midButtonWidth
  }

  /** The Inspector-driven label size for a plate kind. */
  private defaultTextSizeFor(kind: ButtonKind): number {
    return kind === "square" ? this.assets.squareButtonTextSize : this.assets.midButtonTextSize
  }

  private aspectFor(kind: ButtonKind): number {
    return kind === "square" ? SQUARE_BUTTON_ASPECT : MID_BUTTON_ASPECT
  }

  private textureFor(kind: ButtonKind): Texture | null {
    return kind === "square" ? this.assets.squareButtonTexture : this.assets.midButtonTexture
  }

  /** Repaints a quad's plate art. White leaves the artwork as authored. */
  /**
   * Recolours a text created by this panel. The counterpart of `tintQuad`, and
   * needed for the same reason: the fade multiplies each piece's authored
   * colour, so a colour set after construction has to become the new authored
   * colour or the next show/fade puts the old one back.
   */
  tintText(text: Text, color: vec4): void {
    text.textFill.color = color
    for (const entry of this.fadeTexts) {
      if (entry.text === text) {
        entry.baseColor = color
      }
    }
  }

  private tintQuad(quad: SceneObject, color: vec4): void {
    const visual = quad.getComponent("Component.RenderMeshVisual") as RenderMeshVisual
    if (!visual || !visual.mainMaterial) {
      return
    }
    visual.mainMaterial.mainPass.baseColor = color
    // The fade multiplies each piece's authored colour, so a retint has to
    // become the new authored colour — otherwise the next fade undoes it.
    for (const entry of this.fadeQuads) {
      if (entry.material.isSame(visual.mainMaterial)) {
        entry.baseColor = color
      }
    }
  }

  /** The Kit Button that makes a plate pressable, with its own visual disabled. */
  private addInteractionLayer(
    label: string,
    localPosition: vec3,
    width: number,
    height: number,
    onTrigger: () => void
  ): Button {
    const buttonObject = global.scene.createSceneObject(`Button_${label}`)
    buttonObject.setParent(this.root)
    buttonObject
      .getTransform()
      .setLocalPosition(new vec3(localPosition.x, localPosition.y, localPosition.z + Z_BUTTON))

    const button = buttonObject.createComponent(Button.getTypeName()) as Button
    button.setTheme("SnapOS3", "Primary")
    // The Kit reads its authored size from the private field before
    // initialize(); this is the same hand-off Dropdown uses for pooled buttons.
    ;(button as any)._size = new vec3(width, height, 1)

    button.initialize()

    // The Kit's own squircle is switched off: the PNG is the button now. Its
    // renderer is also stopped from writing depth — the Shape re-enables that
    // renderer whenever the panel is shown again, and an invisible quad that
    // still writes depth silently swallows anything drawn behind it.
    const squircle = buttonObject.getComponent(RoundedRectangle.getTypeName()) as RoundedRectangle
    if (squircle && squircle.renderMeshVisual) {
      squircle.renderMeshVisual.enabled = false
      const squircleMaterial = squircle.renderMeshVisual.mainMaterial
      if (squircleMaterial) {
        squircleMaterial.mainPass.depthWrite = false
      }
    }
    const visual = button.visual as RoundedRectangleVisual
    if (visual) {
      visual.shouldColorChange = false
    }

    button.onHoverEnter.add(() => this.audio.onHover())
    button.onTriggerDown.add(() => this.audio.onPress(label))
    button.onTriggerUp.add(() => onTrigger())

    this.buttons.push(button)
    return button
  }

  /**
   * Lifts the button art on hover and sinks it on press, per SIK's visual
   * guidance. The Kit animates its own visual, which is switched off here, so
   * the same feedback is applied to the art instead — eased over a few frames
   * rather than snapping.
   */
  private driveHoverFeedback(button: Button, parts: {object: SceneObject; base: vec3}[]): void {
    let target = 1
    let current = 1

    button.onStateChanged.add((stateName: string) => {
      if (stateName === "hovered" || stateName === "toggledHovered") {
        target = HOVER_SCALE
      } else if (stateName === "triggered" || stateName === "toggledTriggered") {
        target = PRESS_SCALE
      } else {
        target = 1
      }
    })

    const driver = parts[0].object.createComponent("Component.ScriptComponent") as ScriptComponent
    driver.createEvent("UpdateEvent").bind(() => {
      if (Math.abs(target - current) < 0.001) {
        return
      }
      current += (target - current) * Math.min(1, getDeltaTime() * HOVER_EASE_RATE)
      for (const part of parts) {
        part.object
          .getTransform()
          .setLocalScale(new vec3(part.base.x * current, part.base.y, part.base.z * current))
      }
    })
  }

  /**
   * A horizontal slider: a track, a draggable knob, and a readout above it.
   *
   * Only the knob is interactive — the track is decoration, so a press on the
   * line does nothing. The knob carries its own collider and Interactable
   * rather than a UI Kit Button: the Kit's Element turns dragging off and hands
   * the whole element a collider, which is what made the bar clickable and the
   * knob unusable.
   *
   * Values snap to `step`, and `onChange` fires on every movement rather than
   * on release, so the uprights track the knob under the player's hand.
   */
  addSlider(
    name: string,
    localPosition: vec3,
    width: number,
    range: {min: number; max: number; step: number; initial: number},
    format: (value: number) => string,
    onChange: (value: number) => void
  ): UISlider {
    const z = Z_BUTTON + ART_LIFT
    const span = Math.max(0.0001, range.max - range.min)
    const snap = (raw: number) => {
      const clamped = Math.max(range.min, Math.min(range.max, raw))
      return range.min + Math.round((clamped - range.min) / range.step) * range.step
    }

    const readout = this.createText(`Slider_${name}`, this.assets.midButtonTextSize, Palette.TEXT_PRIMARY)
    readout
      .getSceneObject()
      .getTransform()
      .setLocalPosition(new vec3(localPosition.x, localPosition.y + SLIDER_KNOB_HEIGHT * 0.9, Z_CONTENT))

    const track = this.addQuad(
      this.root,
      `Track_${name}`,
      width,
      SLIDER_TRACK_HEIGHT,
      0,
      null,
      Palette.SLIDER_TRACK,
      ORDER_BUTTON_ART
    )
    track.getTransform().setLocalPosition(new vec3(localPosition.x, localPosition.y, z))

    const knob = this.addQuad(
      this.root,
      `Knob_${name}`,
      SLIDER_KNOB_WIDTH,
      SLIDER_KNOB_HEIGHT,
      0,
      null,
      Palette.SLIDER_KNOB,
      ORDER_BUTTON_LABEL
    )

    // The grab target is its own unscaled object: the knob quad carries its
    // size in its scale, and a collider parented under that would inherit it.
    const grab = global.scene.createSceneObject(`Grab_${name}`)
    grab.setParent(this.root)

    const colliderObject = global.scene.createSceneObject(`GrabCollider_${name}`)
    colliderObject.setParent(grab)
    const collider = colliderObject.createComponent("Physics.ColliderComponent") as ColliderComponent
    collider.fitVisual = false
    const shape = Shape.createBoxShape()
    shape.size = new vec3(SLIDER_KNOB_WIDTH, SLIDER_KNOB_HEIGHT, SLIDER_GRAB_DEPTH)
    collider.shape = shape

    const interactable = colliderObject.createComponent(Interactable.getTypeName()) as Interactable
    interactable.targetingMode = TargetingMode.All
    // Without this the drag only begins after the interactor has travelled a
    // threshold, which on a short track eats most of the range.
    interactable.enableInstantDrag = true

    let value = snap(range.initial)
    const place = () => {
      const fraction = (value - range.min) / span
      const x = localPosition.x + (fraction - 0.5) * width
      knob.getTransform().setLocalPosition(new vec3(x, localPosition.y, z + LABEL_Z_OFFSET))
      grab.getTransform().setLocalPosition(new vec3(x, localPosition.y, z + LABEL_Z_OFFSET))
      readout.text = format(value)
    }
    place()

    let valueAtGrab = value
    let travelled = 0

    interactable.onDragStart.add(() => {
      valueAtGrab = value
      travelled = 0
      this.audio.onPress(name)
    })

    interactable.onDragUpdate.add((event: {planecastDragVector: vec3 | null}) => {
      const delta = event.planecastDragVector
      if (!delta) {
        return
      }
      // The drag vector is the movement since the previous frame, so it has to
      // be accumulated — reading it as a total from the grab point leaves the
      // knob barely moving.
      travelled += delta.dot(this.root.getTransform().right)
      const next = snap(valueAtGrab + (travelled / width) * span)
      if (next === value) {
        return
      }
      value = next
      place()
      onChange(value)
    })

    interactable.onHoverEnter.add(() => this.audio.onHover())


    return {
      setValue: (next: number) => {
        value = snap(next)
        place()
      }
    }
  }

  /**
   * The single main action along a panel's bottom edge — Start before a kick,
   * Try Again after one. It uses the same mid-length plate as everything else,
   * sized on its own so a lone button can read larger than the three-across row
   * on the menu.
   */
  addPrimaryButton(label: string, onTrigger: () => void): UIButton {
    return this.addButton(label, new vec3(0, -PANEL_HEIGHT / 2 + 7.5, 0), onTrigger, {
      kind: "mid",
      width: this.assets.primaryButtonWidth,
      textSize: this.assets.primaryButtonTextSize
    })
  }

  /** Shows or hides one named child, for content that appears conditionally. */
  setChildEnabled(name: string, enabled: boolean): void {
    for (let i = 0; i < this.root.getChildrenCount(); i++) {
      const child = this.root.getChild(i)
      if (child.name === name) {
        child.enabled = enabled
      }
    }
  }

  /**
   * Shows or hides a whole button — plate, label and the interactive layer.
   * All three have to move together, or a hidden button leaves an invisible
   * collider behind that still takes presses.
   */
  setButtonVisible(label: string, visible: boolean): void {
    this.setChildEnabled(`Art_${label}`, visible)
    this.setChildEnabled(`Label_${label}`, visible)
    this.setChildEnabled(`Button_${label}`, visible)
  }

  setEnabled(enabled: boolean): void {
    this.root.enabled = enabled
    if (enabled) {
      // Anything shown without a fade is shown at full strength, so a panel
      // that was mid-fade when it was hidden does not come back translucent.
      this.fading = false
      this.setOpacity(1)
    }
  }

  /** Shows the panel and brings it up from nothing over `seconds`. */
  fadeIn(seconds: number): void {
    this.root.enabled = true
    if (seconds <= 0) {
      this.fading = false
      this.setOpacity(1)
      return
    }
    this.fadeElapsed = 0
    this.fadeDuration = seconds
    this.fading = true
    this.setOpacity(0)

    if (!this.fadeDriver) {
      this.fadeDriver = this.root.createComponent("Component.ScriptComponent") as ScriptComponent
      this.fadeDriver.createEvent("UpdateEvent").bind(() => this.updateFade())
    }
  }

  private updateFade(): void {
    if (!this.fading) {
      return
    }
    this.fadeElapsed += getDeltaTime()
    const t = Math.min(1, this.fadeElapsed / this.fadeDuration)
    this.setOpacity(t)
    if (t >= 1) {
      this.fading = false
    }
  }

  /** Scales every painted piece by `alpha`, keeping their relative weights. */
  setOpacity(alpha: number): void {
    const a = Math.max(0, Math.min(1, alpha))
    for (const entry of this.fadeQuads) {
      const base = entry.baseColor
      entry.material.mainPass.baseColor = new vec4(base.x, base.y, base.z, base.w * a)
    }
    for (const entry of this.fadeTexts) {
      const base = entry.baseColor
      entry.text.textFill.color = new vec4(base.x, base.y, base.z, base.w * a)
    }
  }

  get enabled(): boolean {
    return this.root.enabled
  }
}
