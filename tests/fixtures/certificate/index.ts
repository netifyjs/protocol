/* eslint-disable @typescript-eslint/no-extraneous-class */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * A key and certificate for a TLS listener
 */
export type Certificate = {
  /**
   * Private key as PEM
   */
  readonly key: string

  /**
   * Certificate as PEM
   */
  readonly cert: string
}

/**
 * Makes throwaway certificates for TLS listeners on loopback
 * @class
 */
export class Certificates {
  /**
   * The one certificate every listener of a test run shares, or null
   */
  private static shared: Promise<Certificate> | null = null

  /**
   * A self-signed certificate, made once per test run
   */
  public static selfSigned(): Promise<Certificate> {
    Certificates.shared ??= Certificates.generate()

    return Certificates.shared
  }

  /**
   * A fresh key and certificate from openssl
   */
  private static async generate(): Promise<Certificate> {
    const directory = await mkdtemp(join(tmpdir(), 'protocol-'))
    const keyPath = join(directory, 'key.pem')
    const certPath = join(directory, 'cert.pem')

    try {
      await Bun.$`openssl req -x509 -newkey rsa:2048 -nodes -keyout ${keyPath} -out ${certPath} -days 1 -subj /CN=localhost`.quiet()

      return {
        /**
         * Private key as PEM
         */
        key: await Bun.file(keyPath).text(),
        /**
         * Certificate as PEM
         */
        cert: await Bun.file(certPath).text(),
      }
    } finally {
      await rm(directory, {
        /**
         * Takes the files along
         */
        recursive: true,
        /**
         * Stays quiet about a directory that's already gone
         */
        force: true,
      })
    }
  }
}
