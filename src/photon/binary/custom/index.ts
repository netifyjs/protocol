/* eslint-disable @typescript-eslint/no-extraneous-class */
import { ByteBuf } from '@netifyjs/netify'

import { Kind } from '../kind/index.ts'
import { PhotonValue } from '../value/index.ts'

/**
 * Custom type codes Photon Realtime and PUN 2 register on every client
 */
export const CustomCode = {
  /**
   * Player, as its actor number
   */
  PLAYER: 80,

  /**
   * Unity Quaternion
   */
  QUATERNION: 81,

  /**
   * Unity Vector3
   */
  VECTOR3: 86,

  /**
   * Unity Vector2
   */
  VECTOR2: 87,
} as const

/**
 * Builds and reads the custom types every PUN 2 client knows
 * @class
 */
export class CustomTypes {
  /**
   * A Unity Vector2
   * @param x first component
   * @param y second component
   */
  public static vector2(x: number, y: number): PhotonValue {
    return CustomTypes.packed(CustomCode.VECTOR2, [x, y])
  }

  /**
   * A Unity Vector3
   * @param x first component
   * @param y second component
   * @param z third component
   */
  public static vector3(x: number, y: number, z: number): PhotonValue {
    return CustomTypes.packed(CustomCode.VECTOR3, [x, y, z])
  }

  /**
   * A Unity Quaternion
   * @param w scalar component
   * @param x first vector component
   * @param y second vector component
   * @param z third vector component
   */
  public static quaternion(
    w: number,
    x: number,
    y: number,
    z: number,
  ): PhotonValue {
    return CustomTypes.packed(CustomCode.QUATERNION, [w, x, y, z])
  }

  /**
   * A PUN player reference
   * @param actorNumber the player's number in the room
   */
  public static player(actorNumber: number): PhotonValue {
    const buffer = ByteBuf.allocate(4).writeInt32(actorNumber)

    return PhotonValue.custom(CustomCode.PLAYER, buffer.readBytes(4))
  }

  /**
   * The components of a vector or quaternion in wire order, or null
   * @param value custom value to look into
   */
  public static components(value: PhotonValue): readonly number[] | null {
    const count = CustomTypes.width(value.shape.code)
    if (value.kind !== Kind.CUSTOM || count === null) return null

    const payload = value.data as Uint8Array
    if (payload.length !== count * 4) return null

    const buffer = ByteBuf.wrap(payload)
    const components: number[] = []
    for (let index = 0; index < count; index++) {
      components.push(buffer.readFloat32())
    }

    return components
  }

  /**
   * The actor number a player reference holds, or null
   * @param value custom value to look into
   */
  public static actorNumber(value: PhotonValue): number | null {
    if (value.shape.code !== CustomCode.PLAYER) return null

    const payload = value.data as Uint8Array
    if (payload.length !== 4) return null

    return ByteBuf.wrap(payload).readInt32()
  }

  /**
   * How many floats a vector or quaternion type holds, or null
   * @param code custom type code, or null
   */
  private static width(code: number | null): number | null {
    switch (code) {
      case CustomCode.VECTOR2:
        return 2
      case CustomCode.VECTOR3:
        return 3
      case CustomCode.QUATERNION:
        return 4
      default:
        return null
    }
  }

  /**
   * A custom value made of big-endian floats
   * @param code custom type code
   * @param components the floats in wire order
   */
  private static packed(
    code: number,
    components: readonly number[],
  ): PhotonValue {
    const buffer = ByteBuf.allocate(components.length * 4)
    for (const component of components) {
      buffer.writeFloat32(component)
    }

    return PhotonValue.custom(code, buffer.readBytes(components.length * 4))
  }
}
