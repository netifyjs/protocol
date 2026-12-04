import { describe, expect, test } from 'bun:test'

import { ByteBuf } from '@netifyjs/netify'

import {
  AssignMaster,
  CacheFilter,
  Destroy,
  DestroyPlayer,
  EventCaching,
  Instantiation,
  OwnershipRequest,
  OwnershipTransfer,
  OwnershipUpdate,
  PunEvent,
  PunEvents,
  type RaiseEventRequest,
  ReceiverGroup,
  Rpc,
  RpcTarget,
  type RpcTargetId,
  ViewBatch,
  ViewId,
  ViewUpdate,
} from '../../../../src/photon/balancing/index.ts'
import {
  type BinaryProtocol,
  EventData,
  ParameterTable,
  PhotonHashtable,
  PhotonValue,
  Protocol16,
  Protocol18,
} from '../../../../src/photon/binary/index.ts'
import { Delivery } from '../../../../src/photon/frame/index.ts'

/**
 * Both serialisations a PUN client may speak
 */
const protocols: readonly BinaryProtocol[] = [
  new Protocol16(),
  new Protocol18(),
]

/**
 * Event content after a trip over the wire
 * @param protocol version to write and read with
 * @param value content a client raised
 */
const sent = (protocol: BinaryProtocol, value: PhotonValue): PhotonValue => {
  const buffer = ByteBuf.allocate(1024)
  protocol.writeEvent(
    EventData.of(PunEvent.RPC, ParameterTable.of().set(245, value)),
    buffer,
  )

  return protocol.readEvent(buffer).parameters.get(245) ?? PhotonValue.null()
}

/**
 * Caching, receivers and group a request goes out with
 * @param request what a client raises
 */
const routing = (request: RaiseEventRequest): number[] => [
  request.caching,
  request.receiverGroup,
  request.group,
]

describe('PUN events', (): void => {
  test('payloads read back the same after both protocols', (): void => {
    const vector = PhotonValue.custom(86, new Uint8Array(12))
    const rpc = Rpc.named(1001, 'Fire', 5000, [PhotonValue.int(3)], 2)
    const shortcut = Rpc.indexed(1001, 4, 5000)
    const spawn = Instantiation.of(
      'Tank',
      2001,
      6000,
      [2001, 2002],
      vector,
      null,
      3,
      [PhotonValue.string('red')],
      1,
    )
    const lone = Instantiation.of('Crate', 5, 6000)
    const batch = ViewBatch.of(
      7000,
      [
        ViewUpdate.of(1001, [PhotonValue.float(1.5), vector]),
        ViewUpdate.of(1002, [PhotonValue.null()], true, [0]),
      ],
      1,
    )
    const owners = OwnershipUpdate.of([
      [1001, 2],
      [3, 1],
    ])

    for (const protocol of protocols) {
      expect<unknown[]>([
        Rpc.read(sent(protocol, rpc.value())),
        Rpc.read(sent(protocol, shortcut.value())),
        Instantiation.read(sent(protocol, spawn.value())),
        Instantiation.read(sent(protocol, spawn.classic())),
        Instantiation.read(sent(protocol, lone.value())),
        ViewBatch.read(sent(protocol, batch.value())),
        ViewBatch.read(sent(protocol, batch.classic())),
        OwnershipRequest.read(
          sent(protocol, OwnershipRequest.of(1001, 1).value()),
        ),
        OwnershipTransfer.read(
          sent(protocol, OwnershipTransfer.of(1001, 2).value()),
        ),
        OwnershipUpdate.read(sent(protocol, owners.value())),
        Destroy.read(sent(protocol, Destroy.of(2001).value())),
        DestroyPlayer.read(sent(protocol, DestroyPlayer.of(2).value())),
        AssignMaster.read(sent(protocol, AssignMaster.of(2).value())),
      ]).toEqual([
        rpc,
        shortcut,
        spawn,
        spawn,
        lone,
        batch,
        batch,
        OwnershipRequest.of(1001, 1),
        OwnershipTransfer.of(1001, 2),
        owners,
        Destroy.of(2001),
        DestroyPlayer.of(2),
        AssignMaster.of(2),
      ])
    }

    expect<unknown[]>([
      Rpc.read(PhotonValue.int(1)),
      Rpc.read(null),
      Instantiation.read(Rpc.filter(1001)),
      ViewBatch.read(PhotonValue.objects([PhotonValue.string('late')])),
      Destroy.read(PhotonValue.string('2001')),
    ]).toEqual([null, null, null, null, null])
  })

  test('client requests carry the caching and receivers of their target', (): void => {
    const rpc = Rpc.named(1001, 'Fire', 5000)
    const routed = (target: RpcTargetId, group: number): number[] =>
      routing(PunEvents.rpc(rpc, target, group))
    const serialised = PunEvents.serialize(ViewBatch.of(1, []), false, 4)
    const single = PunEvents.rpcTo(rpc, 3)

    expect<number[][]>([
      routed(RpcTarget.ALL, 2),
      routed(RpcTarget.OTHERS, 2),
      routed(RpcTarget.MASTER_CLIENT, 2),
      routed(RpcTarget.ALL_BUFFERED, 2),
      routed(RpcTarget.OTHERS_BUFFERED, 2),
      routed(RpcTarget.ALL_VIA_SERVER, 0),
      routed(RpcTarget.ALL_VIA_SERVER, 2),
      routed(RpcTarget.ALL_BUFFERED_VIA_SERVER, 0),
      routing(PunEvents.instantiate(Instantiation.of('Tank', 2001, 1))),
      routing(PunEvents.instantiate(Instantiation.of('Door', 1, 1), true)),
      routing(PunEvents.destroy(1, true)),
      routing(PunEvents.requestOwnership(1001, 1)),
      routing(PunEvents.forgetRpcs(1001)),
      routing(PunEvents.forgetLeavers()),
      routing(serialised),
    ]).toEqual([
      [EventCaching.DO_NOT_CACHE, ReceiverGroup.OTHERS, 2],
      [EventCaching.DO_NOT_CACHE, ReceiverGroup.OTHERS, 2],
      [EventCaching.DO_NOT_CACHE, ReceiverGroup.MASTER_CLIENT, 0],
      [EventCaching.ADD_TO_ROOM_CACHE, ReceiverGroup.OTHERS, 0],
      [EventCaching.ADD_TO_ROOM_CACHE, ReceiverGroup.OTHERS, 0],
      [EventCaching.DO_NOT_CACHE, ReceiverGroup.ALL, 0],
      [EventCaching.DO_NOT_CACHE, ReceiverGroup.OTHERS, 2],
      [EventCaching.ADD_TO_ROOM_CACHE, ReceiverGroup.ALL, 0],
      [EventCaching.ADD_TO_ROOM_CACHE, ReceiverGroup.OTHERS, 0],
      [EventCaching.ADD_TO_ROOM_CACHE_GLOBAL, ReceiverGroup.OTHERS, 0],
      [EventCaching.ADD_TO_ROOM_CACHE_GLOBAL, ReceiverGroup.OTHERS, 0],
      [EventCaching.DO_NOT_CACHE, ReceiverGroup.ALL, 0],
      [EventCaching.REMOVE_FROM_ROOM_CACHE, ReceiverGroup.OTHERS, 0],
      [
        EventCaching.REMOVE_FROM_ROOM_CACHE_FOR_ACTORS_LEFT,
        ReceiverGroup.OTHERS,
        0,
      ],
      [EventCaching.DO_NOT_CACHE, ReceiverGroup.OTHERS, 4],
    ])
    expect<unknown[]>([
      serialised.eventCode,
      serialised.travel.delivery,
      PunEvents.serialize(ViewBatch.of(1, []), true).eventCode,
      single.actors,
      PunEvents.forgetPlayer(3).actors,
      PunEvents.closeConnection(3).eventCode,
      PunEvents.updateOwnership(OwnershipUpdate.of([]), 2).actors,
    ]).toEqual([
      PunEvent.SEND_SERIALIZE,
      Delivery.UNRELIABLE,
      PunEvent.SEND_SERIALIZE_RELIABLE,
      [3],
      [3],
      PunEvent.CLOSE_CONNECTION,
      [2],
    ])
  })

  test('cache filters match by exact value and view ids name their creator', (): void => {
    const cached = Rpc.named(1001, 'Fire', 5000, [PhotonValue.int(3)]).value()
    const spawned = Instantiation.of('Tank', 2001, 1, [2001, 2002]).value()
    const short = Rpc.filter(1001)
    const narrow = PhotonValue.hashtable(
      PhotonHashtable.of().set(PhotonValue.byte(0), PhotonValue.short(1001)),
    )

    expect<boolean[]>([
      CacheFilter.matches(null, cached),
      CacheFilter.matches(short, cached),
      CacheFilter.matches(Rpc.filter(1001, 'Fire'), cached),
      CacheFilter.matches(Rpc.filter(1001, 'Jump'), cached),
      CacheFilter.matches(Rpc.filter(1002), cached),
      CacheFilter.matches(narrow, cached),
      CacheFilter.matches(Instantiation.filter(2001), spawned),
      CacheFilter.matches(spawned, spawned),
      CacheFilter.matches(short, PhotonValue.int(1001)),
      CacheFilter.matches(short, null),
      CacheFilter.matches(PhotonValue.int(1), PhotonValue.int(1)),
    ]).toEqual([
      true,
      true,
      true,
      false,
      false,
      false,
      true,
      false,
      false,
      false,
      true,
    ])
    expect<unknown[]>([
      ViewId.of(2, 1),
      ViewId.creator(2001),
      ViewId.roomView(7),
      ViewId.roomView(2001),
    ]).toEqual([2001, 2, true, false])
    expect<() => number>((): number => ViewId.of(1, 1000)).toThrow(
      'Sub id is out of range',
    )
  })
})
