/**
 * Joyshed: Kick Game — audio slots.
 *
 * Every slot is an empty @input placeholder. Drop an AudioTrackAsset onto any
 * of them in the Inspector and it starts playing at the right moment; slots
 * left empty are simply skipped, so the game runs silent-but-correct until
 * the audio is authored.
 */
@component
export class SfxBank extends BaseScriptComponent {
  @ui.separator
  @ui.label("<b>UI</b>")
  @input
  @allowUndefined
  @hint("Plays when a pointer/hand starts hovering any button.")
  buttonHover: AudioTrackAsset

  @input
  @allowUndefined
  @hint("Press sound for the buttons that commit to something: Start, Field Goal, Punt.")
  buttonPress: AudioTrackAsset

  @input
  @allowUndefined
  @hint("Press sound for every other button: navigation, settings, home, back.")
  altButtonPress: AudioTrackAsset

  @ui.separator
  @ui.label("<b>Gameplay</b>")
  @input
  @allowUndefined
  @hint("Plays once per session, the first time the ball is set and the Ready panel appears.")
  preKick: AudioTrackAsset

  @input
  @allowUndefined
  @hint("Crowd/field ambience. Loops for the whole round, from picking a mode until the main menu.")
  kickAmbience: AudioTrackAsset

  @input
  @allowUndefined
  @hint("Commentary called as the kick goes. Plays together with the impact below.")
  kick: AudioTrackAsset

  @input
  @allowUndefined
  @hint("The thump of foot meeting ball. Plays the instant a kick registers.")
  kickImpact: AudioTrackAsset

  @input
  @allowUndefined
  @hint("Plays when the kick is good.")
  kickSuccess: AudioTrackAsset

  @input
  @allowUndefined
  @hint("Plays when the kick is short or wide.")
  kickFail: AudioTrackAsset

  @ui.separator
  @ui.label("<b>Bed</b>")
  @input
  @allowUndefined
  @hint("Background music. Loops for the whole session.")
  music: AudioTrackAsset

  @input
  @allowUndefined
  @hint("Spoken welcome, played once on the splash screen.")
  welcomeVo: AudioTrackAsset

  @ui.separator
  @input
  @widget(new SliderWidget(0, 1, 0.05))
  @hint("Master volume applied on top of each slot's own level.")
  masterVolume: number = 1.0

  @input
  @widget(new SliderWidget(0, 1, 0.05))
  musicVolume: number = 0.35

  @input
  @widget(new SliderWidget(0, 1, 0.05))
  ambienceVolume: number = 0.5

  @input
  @widget(new SliderWidget(0, 10, 0.25))
  @hint("Seconds the crowd takes to swell in when a mode is picked.")
  ambienceFadeInSeconds: number = 3.0

  @input
  @widget(new SliderWidget(0, 10, 0.25))
  @hint("Seconds the crowd takes to die away when returning to the main menu.")
  ambienceFadeOutSeconds: number = 1.5

  private players: Map<AudioTrackAsset, AudioComponent> = new Map()
  private musicPlayer: AudioComponent | null = null
  private ambiencePlayer: AudioComponent | null = null

  /** 0..1 fade envelope for the ambience loop, driven per frame. */
  private ambienceLevel = 0
  private ambienceTarget = 0
  private reportedTracks: AudioTrackAsset[] = []

  onAwake(): void {
    // Players are created lazily so unused slots cost nothing. The only thing
    // needed up front is the tick that drives the ambience fade.
    this.createEvent("UpdateEvent").bind(() => this.updateAmbienceFade())
  }

  /**
   * Walks the crowd loop toward its target level and stops the player once it
   * has faded away. Fading the volume rather than starting and stopping the
   * clip is what lets the crowd carry across every screen of a round without
   * a seam.
   */
  private updateAmbienceFade(): void {
    if (!this.ambiencePlayer) {
      return
    }
    if (this.ambienceLevel === this.ambienceTarget) {
      return
    }

    const rising = this.ambienceTarget > this.ambienceLevel
    const seconds = rising ? this.ambienceFadeInSeconds : this.ambienceFadeOutSeconds
    if (seconds <= 0) {
      this.ambienceLevel = this.ambienceTarget
    } else {
      const step = getDeltaTime() / seconds
      this.ambienceLevel = rising
        ? Math.min(this.ambienceTarget, this.ambienceLevel + step)
        : Math.max(this.ambienceTarget, this.ambienceLevel - step)
    }

    try {
      this.ambiencePlayer.volume = this.ambienceLevel * this.ambienceVolume * this.masterVolume
    } catch (e) {
      this.reportOnce(this.kickAmbience)
    }

    if (this.ambienceLevel <= 0 && this.ambienceTarget <= 0) {
      try {
        this.ambiencePlayer.stop(false)
      } catch (e) {
        // Going away regardless.
      }
      this.ambiencePlayer = null
    }
  }

  /**
   * Returns a pooled AudioComponent for `track`, creating one on first use.
   * Returns null for an unassigned slot, or for one whose asset is not usable
   * right now, so callers can stay one-liners.
   *
   * Assigning a track whose imported data is missing throws. That happens for
   * real: Lens Studio re-imports assets in the background, and a lens starting
   * mid-re-import sees an empty AudioTrack. Sound is never important enough to
   * take the game down with it, so the failure is contained here and the caller
   * simply gets silence.
   */
  private playerFor(track: AudioTrackAsset | null): AudioComponent | null {
    if (!track) {
      return null
    }
    const pooled = this.players.get(track)
    if (pooled) {
      return pooled
    }

    const player = this.sceneObject.createComponent("Component.AudioComponent") as AudioComponent
    try {
      player.audioTrack = track
    } catch (e) {
      // Drop the half-built component rather than leaving an orphan behind on
      // every attempt. The track is deliberately not blacklisted: a background
      // re-import usually finishes, and the next cue should get its sound.
      player.destroy()
      this.reportOnce(track)
      return null
    }

    this.players.set(track, player)
    return player
  }

  /** Logs a bad slot once, so a persistent failure does not flood the log. */
  private reportOnce(track: AudioTrackAsset): void {
    if (this.reportedTracks.indexOf(track) >= 0) {
      return
    }
    this.reportedTracks.push(track)
    print("[KickGame] An audio slot could not be played — its asset is still importing or failed to import.")
  }

  /** Fires a one-shot. No-op when the slot is empty or its asset is unusable. */
  private oneShot(track: AudioTrackAsset | null, volume: number = 1): void {
    const player = this.playerFor(track)
    if (!player) {
      return
    }
    try {
      player.volume = volume * this.masterVolume
      player.stop(false)
      player.play(1)
    } catch (e) {
      this.reportOnce(track as AudioTrackAsset)
    }
  }

  // --- UI ----------------------------------------------------------------

  playButtonHover(): void {
    this.oneShot(this.buttonHover, 0.6)
  }

  /** The heavier press, for buttons that start or choose something. */
  playSelectPress(): void {
    this.oneShot(this.buttonPress, 0.9)
  }

  /** The lighter press, for everything else. */
  playAltPress(): void {
    this.oneShot(this.altButtonPress, 0.9)
  }

  // --- Gameplay ----------------------------------------------------------

  playPreKick(): void {
    this.oneShot(this.preKick, 1.0)
  }

  /**
   * Fires both halves of the kick at once: the physical thump and the
   * commentary over it. They are one moment to the player, so they are one
   * call here — nothing can start one and forget the other.
   */
  playKick(): void {
    this.oneShot(this.kickImpact, 1.0)
    this.oneShot(this.kick, 1.0)
  }

  playKickSuccess(): void {
    this.oneShot(this.kickSuccess, 1.0)
  }

  playKickFail(): void {
    this.oneShot(this.kickFail, 1.0)
  }

  playWelcomeVo(): void {
    this.oneShot(this.welcomeVo, 1.0)
  }

  // --- Loops -------------------------------------------------------------

  /** Starts the music bed. Safe to call repeatedly; it only starts once. */
  startMusic(): void {
    if (this.musicPlayer) {
      return
    }
    const player = this.playerFor(this.music)
    if (!player) {
      return
    }
    try {
      player.volume = this.musicVolume * this.masterVolume
      player.play(-1)
    } catch (e) {
      this.reportOnce(this.music)
      return
    }
    this.musicPlayer = player
  }

  /**
   * Brings the crowd up from silence and leaves it looping. Safe to call again
   * while it is already playing — it simply re-aims the fade at full volume.
   */
  startAmbience(): void {
    this.ambienceTarget = 1

    if (this.ambiencePlayer) {
      return
    }
    const player = this.playerFor(this.kickAmbience)
    if (!player) {
      return
    }
    try {
      // Starts silent: the fade tick is what brings it in.
      player.volume = 0
      player.play(-1)
    } catch (e) {
      this.reportOnce(this.kickAmbience)
      return
    }
    this.ambienceLevel = 0
    this.ambiencePlayer = player
  }

  /** Lets the crowd die away, stopping the loop once it reaches silence. */
  fadeOutAmbience(): void {
    this.ambienceTarget = 0
  }

  /** Cuts the crowd immediately, with no fade. */
  stopAmbience(): void {
    this.ambienceTarget = 0
    this.ambienceLevel = 0
    if (!this.ambiencePlayer) {
      return
    }
    try {
      this.ambiencePlayer.stop(false)
    } catch (e) {
      // Nothing to do — the loop is going away either way.
    }
    this.ambiencePlayer = null
  }
}
