/* eslint-disable @typescript-eslint/no-extraneous-class */
import type { PhotonValue } from '../../../binary/value/index.ts'
import { EventCaching } from '../../code/caching/index.ts'
import { ReceiverGroup } from '../../code/receiver/index.ts'
import { RaiseEventRequest } from '../../packet/raise/request/index.ts'
import { Travel } from '../../travel/index.ts'
import { PunEvent, RpcTarget, type RpcTargetId } from '../code/index.ts'
import { Destroy } from '../destroy/object/index.ts'
import { DestroyPlayer } from '../destroy/player/index.ts'
import { Instantiation } from '../instantiation/index.ts'
import { AssignMaster } from '../master/index.ts'
import { OwnershipRequest } from '../ownership/request/index.ts'
import { OwnershipTransfer } from '../ownership/transfer/index.ts'
import { type OwnershipUpdate } from '../ownership/update/index.ts'
import { Rpc } from '../rpc/index.ts'
import type { ViewBatch } from '../serialize/batch/index.ts'

/**
 * Builds the RaiseEvent requests a PUN client sends
 * @class
 */
export class PunEvents {
  /**
   * An RPC for one of the targets
   * @param rpc the call
   * @param target who it's meant for
   * @param group interest group of the view
   */
  public static rpc(
    rpc: Rpc,
    target: RpcTargetId,
    group = 0,
  ): RaiseEventRequest {
    const buffered =
      target === RpcTarget.ALL_BUFFERED ||
      target === RpcTarget.OTHERS_BUFFERED ||
      target === RpcTarget.ALL_BUFFERED_VIA_SERVER
    const viaServer =
      target === RpcTarget.ALL_VIA_SERVER ||
      target === RpcTarget.ALL_BUFFERED_VIA_SERVER
    const grouped =
      target === RpcTarget.ALL || target === RpcTarget.OTHERS || viaServer

    return RaiseEventRequest.of(
      PunEvent.RPC,
      rpc.value(),
      buffered ? EventCaching.ADD_TO_ROOM_CACHE : EventCaching.DO_NOT_CACHE,
      PunEvents.receivers(target, viaServer && group === 0),
      null,
      grouped ? group : 0,
    )
  }

  /**
   * An RPC for one player
   * @param rpc the call
   * @param actorNumber who it's meant for
   */
  public static rpcTo(rpc: Rpc, actorNumber: number): RaiseEventRequest {
    return RaiseEventRequest.toActors(PunEvent.RPC, rpc.value(), [actorNumber])
  }

  /**
   * A new networked object, cached for whoever joins later
   * @param instantiation the object
   * @param roomObject whether it belongs to the room
   */
  public static instantiate(
    instantiation: Instantiation,
    roomObject = false,
  ): RaiseEventRequest {
    return RaiseEventRequest.of(
      PunEvent.INSTANTIATION,
      instantiation.value(),
      roomObject
        ? EventCaching.ADD_TO_ROOM_CACHE_GLOBAL
        : EventCaching.ADD_TO_ROOM_CACHE,
    )
  }

  /**
   * The end of a networked object
   * @param id instantiation id of the object, or view id of a scene view
   * @param sceneView whether the view was loaded with the scene
   */
  public static destroy(id: number, sceneView = false): RaiseEventRequest {
    return RaiseEventRequest.of(
      PunEvent.DESTROY,
      Destroy.of(id).value(),
      sceneView
        ? EventCaching.ADD_TO_ROOM_CACHE_GLOBAL
        : EventCaching.DO_NOT_CACHE,
    )
  }

  /**
   * The end of a player's objects
   * @param actorNumber actor whose objects go, negative for everyone's
   */
  public static destroyPlayer(actorNumber: number): RaiseEventRequest {
    return RaiseEventRequest.of(
      PunEvent.DESTROY_PLAYER,
      DestroyPlayer.of(actorNumber).value(),
    )
  }

  /**
   * Takes one object's instantiation out of the room cache
   * @param instantiationId id of the first view
   * @param creator actor PUN Classic names along with the filter, or null
   */
  public static forgetInstantiation(
    instantiationId: number,
    creator: number | null = null,
  ): RaiseEventRequest {
    return RaiseEventRequest.removal(
      PunEvent.INSTANTIATION,
      Instantiation.filter(instantiationId),
      creator === null ? null : [creator],
    )
  }

  /**
   * Takes buffered RPCs out of the room cache
   * @param viewId view whose calls go, or 0 for any view
   * @param method name or list index of the one method to remove, or null
   * @param callers actors whose calls go, or null for anyone's
   */
  public static forgetRpcs(
    viewId: number,
    method: string | number | null = null,
    callers: readonly number[] | null = null,
  ): RaiseEventRequest {
    return RaiseEventRequest.removal(
      PunEvent.RPC,
      Rpc.filter(viewId, method),
      callers,
    )
  }

  /**
   * Takes everything one player cached under an event code out of the room cache
   * @param actorNumber actor whose events go
   * @param eventCode code of the events, or 0 for any code
   */
  public static forgetPlayer(
    actorNumber: number,
    eventCode = 0,
  ): RaiseEventRequest {
    return RaiseEventRequest.removal(eventCode, null, [actorNumber])
  }

  /**
   * Empties the room cache
   */
  public static forgetEverything(): RaiseEventRequest {
    return RaiseEventRequest.removal(0)
  }

  /**
   * Takes the events of players who are gone out of the room cache
   */
  public static forgetLeavers(): RaiseEventRequest {
    return RaiseEventRequest.cache(
      EventCaching.REMOVE_FROM_ROOM_CACHE_FOR_ACTORS_LEFT,
    )
  }

  /**
   * View updates for everyone else in the views' group
   * @param batch the updates
   * @param reliable whether they must arrive
   * @param group interest group of the views
   */
  public static serialize(
    batch: ViewBatch,
    reliable: boolean,
    group = 0,
  ): RaiseEventRequest {
    return RaiseEventRequest.toGroup(
      reliable ? PunEvent.SEND_SERIALIZE_RELIABLE : PunEvent.SEND_SERIALIZE,
      batch.value(),
      group,
    ).via(reliable ? Travel.reliable() : Travel.unreliable())
  }

  /**
   * The master client asking one player to leave
   * @param actorNumber who should leave
   */
  public static closeConnection(actorNumber: number): RaiseEventRequest {
    return RaiseEventRequest.toActors(PunEvent.CLOSE_CONNECTION, null, [
      actorNumber,
    ])
  }

  /**
   * A request to own a view, echoed to the sender
   * @param viewId view somebody wants
   * @param fromOwner actor the sender believes owns it
   */
  public static requestOwnership(
    viewId: number,
    fromOwner: number,
  ): RaiseEventRequest {
    return PunEvents.everyone(
      PunEvent.OWNERSHIP_REQUEST,
      OwnershipRequest.of(viewId, fromOwner).value(),
    )
  }

  /**
   * A change of owner, echoed to the sender
   * @param viewId view that changes owner
   * @param newOwner actor that owns it from now on
   */
  public static transferOwnership(
    viewId: number,
    newOwner: number,
  ): RaiseEventRequest {
    return PunEvents.everyone(
      PunEvent.OWNERSHIP_TRANSFER,
      OwnershipTransfer.of(viewId, newOwner).value(),
    )
  }

  /**
   * The master client telling who owns what
   * @param update views with the actors that own them
   * @param target the one actor to tell, or null for everyone else
   */
  public static updateOwnership(
    update: OwnershipUpdate,
    target: number | null = null,
  ): RaiseEventRequest {
    return RaiseEventRequest.of(
      PunEvent.OWNERSHIP_UPDATE,
      update.value(),
      EventCaching.DO_NOT_CACHE,
      ReceiverGroup.OTHERS,
      target === null ? null : [target],
    )
  }

  /**
   * PUN Classic's master client naming its successor
   * @param actorNumber actor that becomes master client
   */
  public static assignMaster(actorNumber: number): RaiseEventRequest {
    return RaiseEventRequest.of(
      PunEvent.ASSIGN_MASTER,
      AssignMaster.of(actorNumber).value(),
    )
  }

  /**
   * An uncached event that comes back to its sender too
   * @param eventCode which event it is
   * @param data its content
   */
  private static everyone(
    eventCode: number,
    data: PhotonValue,
  ): RaiseEventRequest {
    return RaiseEventRequest.of(
      eventCode,
      data,
      EventCaching.DO_NOT_CACHE,
      ReceiverGroup.ALL,
    )
  }

  /**
   * The receiver group an RPC target puts on the wire
   * @param target who the call is meant for
   * @param echoed whether the server sends it back to the caller
   */
  private static receivers(target: RpcTargetId, echoed: boolean): number {
    if (target === RpcTarget.MASTER_CLIENT) return ReceiverGroup.MASTER_CLIENT

    return echoed ? ReceiverGroup.ALL : ReceiverGroup.OTHERS
  }
}
