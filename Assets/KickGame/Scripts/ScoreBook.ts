/**
 * Joyshed: Kick Game — who kicked, and how it went.
 *
 * Holds the current player's leaderboard name and every attempt they take, in a
 * shape that maps straight onto a database row. Nothing here talks to the
 * network: the game records locally, and `toJson` hands the whole session over
 * whenever a backend is wired up. That keeps the upload decision — batch at the
 * end, stream per kick, retry on failure — out of the gameplay code.
 *
 * Two different lifetimes live here, deliberately kept apart:
 *
 * - `records` is this run of the lens. It is what a future upload would POST,
 *   and it is thrown away when the lens closes.
 * - `leaderboard` is the device's, and outlives every session. It survives in
 *   persistent storage as one entry per player, so a tailgate that runs fifty
 *   people through the lens over an afternoon still has all fifty on the board
 *   the next time it is opened.
 */

/** Storage key. Versioned so a future format change can be told apart. */
const LEADERBOARD_KEY = "joyshed.leaderboard.v1"

/**
 * How many players the device remembers. Well above the ten shown, because the
 * board is a record, not just a display: a good kick that gets pushed off the
 * visible top ten should still be there if the ones above it are ever cleared.
 */
const LEADERBOARD_CAPACITY = 100

/** One player's standing on the device's board: their best make. */
export interface LeaderboardEntry {
  /** Leaderboard name, e.g. "DP-88". */
  player: string
  /** Their longest successful kick, in yards. */
  distanceYards: number
  /** Distance to the uprights on that kick, in yards. */
  goalYards: number
  /** Difficulty that kick was made on. */
  difficulty: string
}

/** One attempt, as it would be stored in a leaderboard table. */
export interface KickRecord {
  /** Leaderboard name, e.g. "DP-88". */
  player: string
  /** Initials alone, for grouping without the jersey number. */
  initials: string
  /** Jersey number as entered, kept as text so "07" survives. */
  number: string
  /** How far the ball travelled, in yards. */
  distanceYards: number
  /** Distance to the uprights for this attempt, in yards. */
  goalYards: number
  /** True only when the kick was good. */
  successful: boolean
  /** The full verdict, so misses can be broken down later. */
  verdict: string
  /** Settings in force, so a leaderboard can separate easy runs from hard ones. */
  difficulty: string
  windEnabled: boolean
  /** Seconds since the lens started. Real clock time is a backend concern. */
  timestamp: number
}

export class ScoreBook {
  private initials = ""
  private number = ""
  private records: KickRecord[] = []
  private leaders: LeaderboardEntry[] = []
  private storageWarned = false

  constructor() {
    this.leaders = this.loadLeaderboard()
  }

  /** Sets who is kicking. Both parts are kept so they can be queried apart. */
  setPlayer(initials: string, jerseyNumber: string): void {
    this.initials = initials
    this.number = jerseyNumber
  }

  /** The leaderboard name, e.g. "DP-88". Empty until both halves are chosen. */
  get playerName(): string {
    if (this.initials.length === 0 || this.number.length === 0) {
      return ""
    }
    return `${this.initials}-${this.number}`
  }

  get hasPlayer(): boolean {
    return this.playerName.length > 0
  }

  /**
   * Files one attempt. Misses are kept alongside makes: a leaderboard only
   * needs the makes, but an attempt count is what turns a long distance into a
   * meaningful one, and filtering later is free.
   */
  record(entry: {
    distanceYards: number
    goalYards: number
    successful: boolean
    verdict: string
    difficulty: string
    windEnabled: boolean
  }): KickRecord | null {
    if (!this.hasPlayer) {
      return null
    }
    const record: KickRecord = {
      player: this.playerName,
      initials: this.initials,
      number: this.number,
      distanceYards: entry.distanceYards,
      goalYards: entry.goalYards,
      successful: entry.successful,
      verdict: entry.verdict,
      difficulty: entry.difficulty,
      windEnabled: entry.windEnabled,
      timestamp: getTime()
    }
    this.records.push(record)
    if (record.successful) {
      this.postToLeaderboard(record)
    }
    return record
  }

  // --- The device's board -------------------------------------------------

  /** The board, best first. Already sorted; callers just take what they need. */
  get leaderboard(): LeaderboardEntry[] {
    return this.leaders
  }

  /** The top `count` of the board, for display. */
  topScores(count: number): LeaderboardEntry[] {
    return this.leaders.slice(0, count)
  }

  /**
   * Files a make on the device's board.
   *
   * One entry per player, holding their best: a board listing DP-88 ten times
   * is a list of one person's kicks, not a leaderboard. A player who beats
   * their own record moves up; a player who does not is left where they are.
   */
  private postToLeaderboard(record: KickRecord): void {
    const existing = this.leaders.filter((entry) => entry.player === record.player)[0]
    if (existing) {
      if (record.distanceYards <= existing.distanceYards) {
        return
      }
      existing.distanceYards = record.distanceYards
      existing.goalYards = record.goalYards
      existing.difficulty = record.difficulty
    } else {
      this.leaders.push({
        player: record.player,
        distanceYards: record.distanceYards,
        goalYards: record.goalYards,
        difficulty: record.difficulty
      })
    }

    this.leaders.sort((a, b) => b.distanceYards - a.distanceYards)
    if (this.leaders.length > LEADERBOARD_CAPACITY) {
      this.leaders = this.leaders.slice(0, LEADERBOARD_CAPACITY)
    }
    this.saveLeaderboard()
  }

  /**
   * Reads the board off the device. Anything unreadable is treated as an empty
   * board rather than an error: a corrupt or half-written store should cost the
   * history, not the game, and the next make writes a clean one back.
   */
  private loadLeaderboard(): LeaderboardEntry[] {
    try {
      const store = global.persistentStorageSystem.store
      if (!store.has(LEADERBOARD_KEY)) {
        return []
      }
      const parsed = JSON.parse(store.getString(LEADERBOARD_KEY))
      if (!Array.isArray(parsed)) {
        return []
      }
      // Validated field by field, because what comes back is only as
      // trustworthy as the last version of the lens that wrote it.
      const entries: LeaderboardEntry[] = []
      for (const raw of parsed) {
        if (!raw || typeof raw.player !== "string" || typeof raw.distanceYards !== "number") {
          continue
        }
        entries.push({
          player: raw.player,
          distanceYards: raw.distanceYards,
          goalYards: typeof raw.goalYards === "number" ? raw.goalYards : 0,
          difficulty: typeof raw.difficulty === "string" ? raw.difficulty : "medium"
        })
      }
      entries.sort((a, b) => b.distanceYards - a.distanceYards)
      return entries
    } catch (e) {
      this.warnStorageOnce("read")
      return []
    }
  }

  /** Writes the board back. Called after every change, so a crash costs nothing. */
  private saveLeaderboard(): void {
    try {
      global.persistentStorageSystem.store.putString(LEADERBOARD_KEY, JSON.stringify(this.leaders))
    } catch (e) {
      this.warnStorageOnce("write")
    }
  }

  /** Wipes the device's board. The current session's records are untouched. */
  clearLeaderboard(): void {
    this.leaders = []
    try {
      global.persistentStorageSystem.store.remove(LEADERBOARD_KEY)
    } catch (e) {
      this.warnStorageOnce("clear")
    }
  }

  private warnStorageOnce(action: string): void {
    if (this.storageWarned) {
      return
    }
    this.storageWarned = true
    print(`[KickGame] Could not ${action} the saved leaderboard — scores will last this session only.`)
  }

  /** Every attempt by every player this session, oldest first. */
  get all(): KickRecord[] {
    return this.records
  }

  /**
   * The current player's makes. Scoped to them rather than the whole book,
   * because one lens runs several players through in a session and their
   * records all live here together.
   */
  get successes(): KickRecord[] {
    const name = this.playerName
    return this.records.filter((entry) => entry.successful && entry.player === name)
  }

  /** The current player's longest make, in yards. Zero if none yet. */
  get bestDistanceYards(): number {
    let best = 0
    for (const entry of this.successes) {
      best = Math.max(best, entry.distanceYards)
    }
    return best
  }

  /** The session as a JSON array, ready to POST to a leaderboard table. */
  toJson(): string {
    return JSON.stringify(this.records)
  }

  /** Drops the attempts but keeps the player, for starting a fresh round. */
  clearRecords(): void {
    this.records = []
  }
}
