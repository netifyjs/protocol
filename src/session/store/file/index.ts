import { randomUUID } from 'node:crypto'
import {
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  utimes,
  writeFile,
} from 'node:fs/promises'
import { join, resolve } from 'node:path'

import type { SessionStore, StoredSession } from '../contract/index.ts'
import { SessionSigner } from '../signer/index.ts'

/**
 * How to keep sessions in files
 */
export type FileSessionStoreOptions = {
  /**
   * Signs every session, 16 characters or more
   */
  readonly secret?: string | Uint8Array
}

/**
 * Keeps sessions in a folder, for servers on one machine
 * @class
 */
export class FileSessionStore implements SessionStore {
  /**
   * Files handled at once
   */
  private static readonly batch: number = 64

  /**
   * What a name may look like
   */
  private static readonly name: RegExp = /^[\w-]{1,128}$/

  /**
   * Ending of every session file
   */
  private static readonly ending: string = '.session'

  /**
   * What a file being written or read is called
   */
  private static readonly loose: RegExp =
    /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/

  /**
   * Time between looks for stale files in ms
   */
  private static readonly rest: number = 60_000

  /**
   * Folder the files are in
   */
  private readonly folder: string

  /**
   * Signs the sessions, or null
   */
  private readonly signer: SessionSigner | null

  /**
   * When it last looked for stale files, or null
   */
  private swept: number | null

  /**
   * @param folder folder the files are in
   * @param signer signs the sessions, or null
   */
  private constructor(folder: string, signer: SessionSigner | null) {
    this.folder = folder
    this.signer = signer
    this.swept = null
  }

  /**
   * Keeps sessions in a folder, made on first use
   * @param folder path to it
   * @param options how to keep them
   */
  public static of(
    folder: string,
    options: FileSessionStoreOptions = {},
  ): FileSessionStore {
    if (folder === '') throw new Error('Folder is missing')

    return new FileSessionStore(
      resolve(folder),
      SessionSigner.of(options.secret),
    )
  }

  /**
   * Writes a file for each session
   * @param sessions sessions to keep
   * @param timeout how long in ms
   */
  public async put(
    sessions: readonly StoredSession[],
    timeout: number,
  ): Promise<void> {
    await mkdir(this.folder, { recursive: true, mode: 0o700 })
    await this.sweep()

    const { batch } = FileSessionStore
    for (let start = 0; start < sessions.length; start += batch) {
      await Promise.all(
        sessions
          .slice(start, start + batch)
          .map((session: StoredSession): Promise<void> =>
            this.write(session, timeout),
          ),
      )
    }
  }

  /**
   * Reads a session's file and deletes it
   * @param key name it was kept under
   */
  public async take(key: string): Promise<Uint8Array | null> {
    if (!FileSessionStore.name.test(key)) return null

    this.swept ??= Date.now()
    await this.sweep()

    const claimed = join(this.folder, randomUUID())
    try {
      await rename(this.path(key), claimed)
      const { mtimeMs } = await stat(claimed)
      if (mtimeMs <= Date.now()) return null

      const bytes = await readFile(claimed)
      return this.signer === null ? bytes : this.signer.open(key, bytes)
    } catch (error) {
      if (FileSessionStore.isMissing(error)) return null

      throw error
    } finally {
      await rm(claimed, { force: true })
    }
  }

  /**
   * Writes one file in a single step
   * @param session session to keep
   * @param timeout how long in ms
   */
  private async write(session: StoredSession, timeout: number): Promise<void> {
    const { key, bytes } = session
    if (!FileSessionStore.name.test(key)) {
      throw new Error('Session key is invalid')
    }

    const until = new Date(Date.now() + timeout)
    const signed = this.signer?.sign(key, bytes, timeout) ?? bytes
    const draft = join(this.folder, randomUUID())
    try {
      await writeFile(draft, signed, { mode: 0o600 })
      await utimes(draft, until, until)
      await rename(draft, this.path(key))
    } catch (error) {
      await rm(draft, { force: true })
      throw error
    }
  }

  /**
   * Deletes files that went stale
   */
  private async sweep(): Promise<void> {
    const { batch, rest } = FileSessionStore
    const now = Date.now()
    if (this.swept !== null && Math.abs(now - this.swept) < rest) return

    this.swept = now
    const files = await this.list()
    for (let start = 0; start < files.length; start += batch) {
      await Promise.all(
        files
          .slice(start, start + batch)
          .map((file: string): Promise<void> => this.discard(file, now)),
      )
    }
  }

  /**
   * Names of everything in the folder
   */
  private async list(): Promise<string[]> {
    try {
      return await readdir(this.folder)
    } catch (error) {
      if (FileSessionStore.isMissing(error)) return []

      throw error
    }
  }

  /**
   * Deletes a file if it went stale
   * @param file its name
   * @param now the current time in ms
   */
  private async discard(file: string, now: number): Promise<void> {
    const { ending, loose, rest } = FileSessionStore
    const isLoose = loose.test(file)
    if (!isLoose && !file.endsWith(ending)) return

    const end = isLoose ? now - rest : now
    const path = join(this.folder, file)
    try {
      if ((await stat(path)).mtimeMs <= end) await rm(path, { force: true })
    } catch (error) {
      if (!FileSessionStore.isMissing(error)) throw error
    }
  }

  /**
   * Where a session's file is
   * @param key name it's kept under
   */
  private path(key: string): string {
    return join(this.folder, key + FileSessionStore.ending)
  }

  /**
   * Whether a file wasn't there
   * @param error what went wrong
   */
  private static isMissing(error: unknown): boolean {
    return error instanceof Error && 'code' in error && error.code === 'ENOENT'
  }
}
