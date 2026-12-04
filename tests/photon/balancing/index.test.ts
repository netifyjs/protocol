import { describe, expect, test } from 'bun:test'

import { ByteBuf } from '@netifyjs/netify'

import {
  AppStatsEvent,
  AuthenticateOnceRequest,
  AuthenticateOnceResponse,
  AuthenticateRequest,
  AuthenticateResponse,
  AuthEvent,
  AzureNodeInfoEvent,
  type BalancingFormat,
  CacheSliceChangedEvent,
  CacheSlicePurgedEvent,
  Catalogue,
  ChangeGroupsRequest,
  ChangeGroupsResponse,
  CreateGameRequest,
  CreateGameResponse,
  Credentials,
  CustomAuthentication,
  CustomEvent,
  DebugGameRequest,
  DebugGameResponse,
  DisconnectEvent,
  DotNetType,
  ErrorCode,
  ErrorInfoEvent,
  ErrorMessage,
  ErrorMessages,
  EventCaching,
  FindFriendsRequest,
  FindFriendsResponse,
  GameListEvent,
  GameListUpdateEvent,
  GameServerOfflineEvent,
  GetGameListRequest,
  GetGameListResponse,
  GetLobbyStatsRequest,
  GetLobbyStatsResponse,
  GetPropertiesRequest,
  GetPropertiesResponse,
  GetRegionsRequest,
  GetRegionsResponse,
  Grant,
  JoinEvent,
  JoinGameRequest,
  JoinGameResponse,
  JoinLobbyRequest,
  JoinLobbyResponse,
  JoinMode,
  JoinRandomGameRequest,
  JoinRandomGameResponse,
  LeaveEvent,
  LeaveLobbyRequest,
  LeaveLobbyResponse,
  LeaveRequest,
  LeaveResponse,
  Lobby,
  LobbyStat,
  LobbyStatsEvent,
  LobbyType,
  MatchEvent,
  MatchmakingMode,
  MessageKind,
  type PacketAdapter,
  ParameterReader,
  ParameterWriter,
  PingRequest,
  PingResponse,
  PropertiesChangedEvent,
  PropertyTypeFlag,
  QueueStateEvent,
  RaiseEventRequest,
  RaiseEventResponse,
  ReceiverGroup,
  ReplyAdapter,
  RoomEntry,
  RoomOptionFlag,
  RoomOptions,
  ServerRole,
  type ServerRoleId,
  ServerSettingsRequest,
  ServerSettingsResponse,
  SetPropertiesRequest,
  SetPropertiesResponse,
  Travel,
  WebFlag,
  WebRpcRequest,
  WebRpcResponse,
} from '../../../src/photon/balancing/index.ts'
import {
  type BinaryProtocol,
  EventData,
  OperationRequest,
  OperationResponse,
  type ParameterTable,
  PhotonDictionary,
  PhotonHashtable,
  PhotonValue,
  Protocol16,
  Protocol18,
  Shape,
} from '../../../src/photon/binary/index.ts'
import { EncryptionData } from '../../../src/photon/crypto/data/index.ts'
import { EncryptionMode } from '../../../src/photon/crypto/mode/index.ts'
import { ConnectionProtocol } from '../../../src/photon/crypto/protocol/index.ts'
import { Delivery } from '../../../src/photon/frame/index.ts'

/**
 * A packet, the server it belongs to and the wire types it has to produce
 */
type Sample = readonly [role: ServerRoleId, packet: PacketAdapter, wire: string]

/**
 * Anything the binary protocol carries for a packet
 */
type Message = OperationRequest | OperationResponse | EventData

/**
 * Both serialisation protocols
 */
const protocols: readonly BinaryProtocol[] = [
  new Protocol16(),
  new Protocol18(),
]

/**
 * A token the way servers hand it out
 */
const token = PhotonValue.string('token')

/**
 * Properties with one custom key
 */
const table = PhotonHashtable.of().set(
  PhotonValue.string('map'),
  PhotonValue.int(3),
)

/**
 * A lobby other than the default one
 */
const lobby = Lobby.of('ranked', LobbyType.SQL)

/**
 * What a full authenticate carries
 */
const credentials = Credentials.of(
  'app',
  '1.0_2.52',
  'eu',
  'user',
  CustomAuthentication.of(0, 'a=b', PhotonValue.string('body')),
)

/**
 * What a Name Server answers after custom authentication
 */
const grant = Grant.name(
  '127.0.0.1:5055',
  token,
  'user',
  EncryptionData.payload(),
  'default',
).authenticated(
  PhotonDictionary.of(Shape.string(), Shape.any()).set(
    'level',
    PhotonValue.int(7),
  ),
  'nick',
)

/**
 * A room as a joiner finds it
 */
const entry = RoomEntry.of(2, [1, 2], table, table, 3)

/**
 * The options block of a current C# client
 */
const options = RoomOptions.flagged(
  table,
  RoomOptionFlag.DELETE_CACHE_ON_LEAVE |
    RoomOptionFlag.SUPPRESS_ROOM_EVENTS |
    RoomOptionFlag.PUBLISH_USER_ID,
  -1,
  1000,
  ['Default'],
)

/**
 * Counts for one lobby
 */
const stats = [LobbyStat.of('ranked', LobbyType.SQL, 3, 1)]

/**
 * Every packet with values in every parameter
 */
const samples: readonly Sample[] = [
  [
    ServerRole.NAME,
    AuthenticateRequest.full(credentials, true),
    '225:String 224:String 220:String 217:Byte 216:String 214:String 211:Boolean 210:String',
  ],
  [
    ServerRole.NAME,
    AuthenticateResponse.success(grant),
    '245:Dictionary 230:String 225:String 221:String 202:String 196:String 192:Dictionary',
  ],
  [
    ServerRole.NAME,
    AuthenticateOnceRequest.of(
      ConnectionProtocol.UDP,
      EncryptionMode.PAYLOAD,
      credentials,
    ),
    '225:String 224:String 220:String 217:Byte 216:String 214:String 210:String 195:Byte 193:Byte',
  ],
  [
    ServerRole.NAME,
    AuthenticateOnceResponse.success(grant),
    '245:Dictionary 230:String 225:String 221:String 202:String 196:String 192:Dictionary',
  ],
  [ServerRole.NAME, GetRegionsRequest.of('app'), '224:String'],
  [
    ServerRole.NAME,
    GetRegionsResponse.success(['eu', 'us'], ['a:5055', 'b:5055']),
    '230:String[] 210:String[]',
  ],
  [
    ServerRole.MASTER,
    AuthenticateRequest.token(token, true),
    '221:String 211:Boolean',
  ],
  [
    ServerRole.MASTER,
    AuthenticateResponse.success(Grant.master(token, 'user')),
    '225:String 223:Int32 221:String',
  ],
  [
    ServerRole.MASTER,
    AuthenticateOnceResponse.success(Grant.master(token)),
    '223:Int32 221:String',
  ],
  [
    ServerRole.MASTER,
    JoinLobbyRequest.of(lobby, 10, table),
    '248:Hashtable 228:Int32 213:String 212:Byte',
  ],
  [ServerRole.MASTER, JoinLobbyResponse.success(), ''],
  [ServerRole.MASTER, LeaveLobbyRequest.of(), ''],
  [ServerRole.MASTER, LeaveLobbyResponse.notJoined(), ''],
  [
    ServerRole.MASTER,
    GetLobbyStatsRequest.of(['ranked'], Uint8Array.of(LobbyType.SQL)),
    '213:String[] 212:Byte[]',
  ],
  [
    ServerRole.MASTER,
    GetLobbyStatsResponse.success(stats),
    '229:Int32[] 228:Int32[] 213:String[] 212:Byte[]',
  ],
  [
    ServerRole.MASTER,
    CreateGameRequest.master('room', lobby, ['friend'], token),
    '255:String 238:String[] 213:String 212:Byte 190:String',
  ],
  [
    ServerRole.MASTER,
    CreateGameResponse.master('127.0.0.1:5056', 'room', token, 1),
    '255:String 230:String 221:String 219:Byte',
  ],
  [
    ServerRole.MASTER,
    JoinGameRequest.master(
      'room',
      JoinMode.CREATE_IF_NOT_EXISTS,
      lobby,
      ['friend'],
      token,
    ),
    '255:String 238:String[] 215:Byte 213:String 212:Byte 190:String',
  ],
  [
    ServerRole.MASTER,
    JoinGameResponse.master('127.0.0.1:5056', 'room'),
    '255:String 230:String',
  ],
  [
    ServerRole.MASTER,
    JoinRandomGameRequest.orCreate(
      'room',
      table,
      MatchmakingMode.RANDOM_MATCHING,
      lobby,
      'C0 = 1',
      ['friend'],
      token,
    ),
    '255:String 248:Hashtable 245:String 238:String[] 223:Byte 215:Byte 213:String 212:Byte 190:String 188:Boolean',
  ],
  [
    ServerRole.MASTER,
    JoinRandomGameResponse.success('127.0.0.1:5056', 'room', 1),
    '255:String 230:String 219:Byte',
  ],
  [
    ServerRole.MASTER,
    GetGameListRequest.of(lobby, 'C0 = 1'),
    '245:String 213:String 212:Byte',
  ],
  [ServerRole.MASTER, GetGameListResponse.success(table), '222:Hashtable'],
  [
    ServerRole.MASTER,
    DebugGameRequest.of('room', 'why'),
    '255:String 218:String',
  ],
  [
    ServerRole.MASTER,
    DebugGameResponse.success('127.0.0.1:5056', 1, 'here'),
    '230:String 219:Byte 218:String',
  ],
  [
    ServerRole.MASTER,
    FindFriendsRequest.of(['a', 'b'], 3),
    '2:Int32 1:String[]',
  ],
  [
    ServerRole.MASTER,
    FindFriendsResponse.success([true, false], ['room', '']),
    '2:String[] 1:Boolean[]',
  ],
  [
    ServerRole.MASTER,
    WebRpcRequest.of('path', table.get(PhotonValue.string('map')), 2),
    '234:Byte 209:String 208:Int32',
  ],
  [
    ServerRole.MASTER,
    WebRpcResponse.success('path', 0, token, 'fine'),
    '209:String 208:String 207:Byte 206:String',
  ],
  [ServerRole.MASTER, ServerSettingsRequest.of(true), '0:Boolean'],
  [ServerRole.MASTER, ServerSettingsResponse.success(), ''],
  [ServerRole.MASTER, GameListEvent.of(table), '222:Hashtable'],
  [ServerRole.MASTER, GameListUpdateEvent.of(table), '222:Hashtable'],
  [
    ServerRole.MASTER,
    AppStatsEvent.of(5, 2, 1),
    '229:Int32 228:Int32 227:Int32',
  ],
  [
    ServerRole.MASTER,
    LobbyStatsEvent.of(stats),
    '229:Int32[] 228:Int32[] 213:String[] 212:Byte[]',
  ],
  [ServerRole.MASTER, QueueStateEvent.of(4), '223:Int32'],
  [
    ServerRole.MASTER,
    MatchEvent.of('127.0.0.1:5056', 'room'),
    '255:String 230:String',
  ],
  [ServerRole.MASTER, GameServerOfflineEvent.of(30), '0:Int32'],
  [
    ServerRole.MASTER,
    AzureNodeInfoEvent.of(token, token, token),
    '210:String 209:String 208:String',
  ],
  [ServerRole.GAME, AuthenticateResponse.success(Grant.game()), '223:Int32'],
  [
    ServerRole.GAME,
    CreateGameRequest.game('room', options, table, lobby, ['friend'], token),
    '255:String 250:Boolean 249:Hashtable 248:Hashtable 241:Boolean 239:Boolean 238:String[] 237:Boolean 236:Int32 235:Int32 232:Boolean 213:String 212:Byte 204:String[] 191:Int32 190:String',
  ],
  [
    ServerRole.GAME,
    CreateGameResponse.game(entry),
    '254:Int32 252:Int32[] 249:Hashtable 248:Hashtable 191:Int32',
  ],
  [
    ServerRole.GAME,
    JoinGameRequest.of(
      'room',
      JoinMode.JOIN_OR_REJOIN,
      null,
      null,
      null,
      table,
      true,
      RoomOptions.of(table, 1),
      3,
      0,
      true,
      WebFlag.HTTP_FORWARD,
    ),
    '255:String 254:Int32 250:Boolean 249:Hashtable 248:Hashtable 234:Byte 229:Boolean 215:Byte 205:Int32 191:Int32',
  ],
  [ServerRole.GAME, JoinGameRequest.rejoin('room'), '255:String 215:Byte'],
  [
    ServerRole.GAME,
    JoinGameResponse.game(entry),
    '254:Int32 252:Int32[] 249:Hashtable 248:Hashtable 191:Int32',
  ],
  [
    ServerRole.GAME,
    LeaveRequest.of(true, WebFlag.SEND_AUTH_COOKIE),
    '234:Byte 233:Boolean',
  ],
  [ServerRole.GAME, LeaveResponse.success(), ''],
  [
    ServerRole.GAME,
    RaiseEventRequest.of(
      1,
      PhotonValue.hashtable(table),
      EventCaching.ADD_TO_ROOM_CACHE,
      ReceiverGroup.ALL,
      [1, 2],
      3,
      WebFlag.HTTP_FORWARD,
      0,
      true,
      'room',
    ),
    '255:String 252:Int32[] 247:Byte 246:Byte 245:Hashtable 244:Byte 243:Boolean 240:Byte 234:Byte 205:Int32',
  ],
  [
    ServerRole.GAME,
    RaiseEventRequest.cache(EventCaching.SLICE_INCREASE_INDEX),
    '247:Byte',
  ],
  [ServerRole.GAME, RaiseEventResponse.success(), ''],
  [
    ServerRole.GAME,
    SetPropertiesRequest.actor(2, table, table, WebFlag.HTTP_FORWARD),
    '254:Int32 251:Hashtable 250:Boolean 234:Byte 231:Hashtable',
  ],
  [
    ServerRole.GAME,
    SetPropertiesRequest.room(table),
    '251:Hashtable 250:Boolean',
  ],
  [ServerRole.GAME, SetPropertiesResponse.success(), ''],
  [
    ServerRole.GAME,
    GetPropertiesRequest.of(
      PropertyTypeFlag.GAME_AND_ACTOR,
      [1],
      [PhotonValue.string('score')],
      [PhotonValue.byte(255)],
    ),
    '252:Int32[] 251:Byte 249:Object[] 248:Object[]',
  ],
  [
    ServerRole.GAME,
    GetPropertiesResponse.success(table, table),
    '249:Hashtable 248:Hashtable',
  ],
  [
    ServerRole.GAME,
    ChangeGroupsRequest.of(Uint8Array.of(), Uint8Array.of(1, 2)),
    '239:Byte[] 238:Byte[]',
  ],
  [ServerRole.GAME, ChangeGroupsResponse.success(), ''],
  [ServerRole.GAME, PingRequest.of(), ''],
  [ServerRole.GAME, PingResponse.success(), ''],
  [
    ServerRole.GAME,
    WebRpcResponse.failure(
      ErrorCode.OPERATION_INVALID,
      ErrorMessage.WEB_RPC_IS_NOT_ENABLED,
    ),
    '',
  ],
  [
    ServerRole.GAME,
    JoinEvent.of(2, [1, 2], table),
    '254:Int32 252:Int32[] 249:Hashtable',
  ],
  [
    ServerRole.GAME,
    LeaveEvent.of(1, [2], true, 2),
    '254:Int32 252:Int32[] 233:Boolean 203:Int32',
  ],
  [
    ServerRole.GAME,
    PropertiesChangedEvent.of(1, 0, table),
    '254:Int32 253:Int32 251:Hashtable',
  ],
  [ServerRole.GAME, ErrorInfoEvent.of('careful'), '254:Int32 218:String'],
  [ServerRole.GAME, CacheSliceChangedEvent.of(1), '254:Int32 205:Int32'],
  [ServerRole.GAME, CacheSlicePurgedEvent.of(), ''],
  [ServerRole.GAME, DisconnectEvent.of(PhotonValue.int(1)), '252:Int32'],
  [ServerRole.GAME, AuthEvent.of(token), '221:String'],
  [
    ServerRole.GAME,
    CustomEvent.of(200, 1, PhotonValue.hashtable(table)),
    '254:Int32 245:Hashtable',
  ],
  [ServerRole.GAME, CustomEvent.of(0, 3), '254:Int32'],
]

/**
 * One catalogue per kind of server
 */
const catalogues = new Map<ServerRoleId, Catalogue>(
  Object.values<ServerRoleId>(ServerRole).map<[ServerRoleId, Catalogue]>(
    (role: ServerRoleId): [ServerRoleId, Catalogue] => [
      role,
      new Catalogue(role),
    ],
  ),
)

/**
 * The catalogue of one kind of server
 * @param role which kind of server
 */
const catalogueOf = (role: ServerRoleId): Catalogue => {
  const catalogue = catalogues.get(role)
  if (catalogue === undefined) throw new Error('Role has no catalogue')

  return catalogue
}

/**
 * Parameter codes with their type names, highest code first
 * @param parameters what a format wrote
 */
const wireOf = (parameters: ParameterTable): string =>
  [...parameters.entries()]
    .sort(
      (left: [number, PhotonValue], right: [number, PhotonValue]): number =>
        right[0] - left[0],
    )
    .map<string>(
      ([code, value]: [number, PhotonValue]): string =>
        `${String(code)}:${DotNetType.of(value).replace(/^System\.(Collections\.(Generic\.)?)?/, '')}`,
    )
    .join(' ')

/**
 * A packet as the message the binary protocol carries
 * @param format how the packet is written
 * @param packet what to write
 */
const messageOf = (format: BalancingFormat, packet: PacketAdapter): Message => {
  const writer = ParameterWriter.of(format.code)
  format.write(packet, writer)

  if (format.kind === MessageKind.REQUEST) {
    return OperationRequest.of(writer.code, writer.parameters)
  }

  if (packet instanceof ReplyAdapter) {
    return OperationResponse.of(
      writer.code,
      packet.returnCode,
      packet.debugMessage,
      writer.parameters,
    )
  }

  return EventData.of(writer.code, writer.parameters)
}

/**
 * A message as lower case hex
 * @param protocol version to write with
 * @param message what to write
 */
const hexOf = (protocol: BinaryProtocol, message: Message): string => {
  const buffer = ByteBuf.allocate(4096)
  if (message instanceof OperationRequest)
    protocol.writeRequest(message, buffer)
  if (message instanceof OperationResponse) {
    protocol.writeResponse(message, buffer)
  }

  if (message instanceof EventData) protocol.writeEvent(message, buffer)

  return Buffer.from(buffer.readBytes(buffer.readableBytes)).toString('hex')
}

/**
 * A message back out of its hex
 * @param protocol version to read with
 * @param kind which kind of message the hex holds
 * @param hex what was written
 */
const parsed = (
  protocol: BinaryProtocol,
  kind: number,
  hex: string,
): Message => {
  const buffer = ByteBuf.wrap(Uint8Array.from(Buffer.from(hex, 'hex')))
  if (kind === MessageKind.REQUEST) return protocol.readRequest(buffer)
  if (kind === MessageKind.RESPONSE) return protocol.readResponse(buffer)

  return protocol.readEvent(buffer)
}

/**
 * The typed packet inside a message, read the way the codec does
 * @param catalogue formats of the server the message belongs to
 * @param message what arrived
 */
const packetOf = (catalogue: Catalogue, message: Message): PacketAdapter => {
  const format =
    message instanceof OperationRequest
      ? catalogue.request(message.code)
      : message instanceof OperationResponse
        ? catalogue.response(message.code)
        : catalogue.event(message.code)
  if (format === null) throw new Error('Message has no format')

  const reader =
    message instanceof OperationRequest
      ? ParameterReader.request(message)
      : message instanceof OperationResponse
        ? ParameterReader.response(message)
        : ParameterReader.event(message)
  const packet = format.read(reader)
  expect<string | null>(reader.fault).toBeNull()

  return packet
}

/**
 * What a request reader says is wrong with some parameters
 * @param role which kind of server reads the request
 * @param request what a client sent
 */
const faultOf = (
  role: ServerRoleId,
  request: OperationRequest,
): string | null => {
  const format = catalogueOf(role).request(request.code)
  if (format === null) return ErrorMessage.UNKNOWN_OPERATION_CODE

  const reader = ParameterReader.request(request)
  format.read(reader)

  return reader.fault
}

describe('LoadBalancing packets', (): void => {
  test('every packet keeps its wire types through both protocols', (): void => {
    for (const [role, packet, wire] of samples) {
      const catalogue = catalogueOf(role)
      const format = catalogue.format(packet)
      if (format === null) throw new Error('Packet has no format')

      const message = messageOf(format, packet)
      expect<string>(wireOf(message.parameters)).toBe(wire)

      for (const protocol of protocols) {
        const hex = hexOf(protocol, message)
        const back = packetOf(catalogue, parsed(protocol, format.kind, hex))
        expect<unknown>(back.constructor).toBe(packet.constructor)

        const again = catalogue.format(back)
        if (again === null) throw new Error('Packet has no format')
        expect<string>(hexOf(protocol, messageOf(again, back))).toBe(hex)
      }
    }
  })

  test('messages match the bytes the serialisation tables give', (): void => {
    const [v16, v18] = protocols
    if (v16 === undefined || v18 === undefined) throw new Error('No protocol')

    const game = catalogueOf(ServerRole.GAME)
    const join = JoinEvent.of(1, [1])
    const refusal = JoinGameResponse.failure(
      ErrorCode.GAME_FULL,
      ErrorMessage.GAME_FULL,
    )
    const hex = (protocol: BinaryProtocol, packet: PacketAdapter): string => {
      const format = game.format(packet)
      if (format === null) throw new Error('Packet has no format')

      return hexOf(protocol, messageOf(format, packet))
    }

    expect<string>(hex(v16, join)).toBe('ff0002fe6900000001fc7900016900000001')
    expect<string>(hex(v16, refusal)).toBe('e27ffd73000947616d652066756c6c0000')
    expect<string>(hex(v18, PingRequest.of())).toBe('f900')
    expect<string>(hex(v16, RaiseEventRequest.of(7))).toBe('fd0001f46207')
  })

  test('requests with missing or mistyped parameters are refused in words', (): void => {
    const mistyped = OperationRequest.of(226)
    mistyped.parameters.set(255, PhotonValue.int(5))
    const nameless = OperationRequest.of(230)
    nameless.parameters.set(224, PhotonValue.string('app'))
    const once = OperationRequest.of(231)
    once.parameters.set(210, PhotonValue.string('eu'))
    const lenient = OperationRequest.of(226)
    lenient.parameters
      .set(255, PhotonValue.string('room'))
      .set(215, PhotonValue.bool(true))
      .set(234, PhotonValue.bool(true))
      .set(238, PhotonValue.objects([PhotonValue.string('friend')]))

    expect<string | null>(
      faultOf(ServerRole.GAME, OperationRequest.of(226)),
    ).toBe('Missing value 255')
    expect<string | null>(faultOf(ServerRole.GAME, mistyped)).toBe(
      'Wrong parameter value 255: should be System.String but received System.Int32',
    )
    expect<string | null>(faultOf(ServerRole.NAME, nameless)).toBe(
      'Missing value 210',
    )
    expect<string | null>(faultOf(ServerRole.MASTER, nameless)).toBeNull()
    expect<string | null>(faultOf(ServerRole.NAME, once)).toBe(
      'Missing value 195; Missing value 193',
    )
    expect<string | null>(
      faultOf(ServerRole.MASTER, OperationRequest.of(222)),
    ).toBe('Missing value 1')
    expect<string | null>(
      faultOf(ServerRole.GAME, OperationRequest.of(252)),
    ).toBe('Missing value 251')
    expect<string | null>(
      faultOf(ServerRole.GAME, OperationRequest.of(255)),
    ).toBe('Unknown operation code')
    expect<string | null>(
      faultOf(ServerRole.GAME, OperationRequest.of(229)),
    ).toBe('Unknown operation code')
    expect<string | null>(
      faultOf(ServerRole.MASTER, OperationRequest.of(231)),
    ).toBe('Unknown operation code')

    expect<PacketAdapter>(
      packetOf(catalogueOf(ServerRole.MASTER), lenient),
    ).toMatchObject({
      /**
       * Read from the old create flag
       */
      joinMode: JoinMode.CREATE_IF_NOT_EXISTS,
      /**
       * Read from the old forward flag
       */
      webFlags: 1,
      /**
       * Read from an object array
       */
      expectedUsers: ['friend'],
    })
  })

  test('roles, defaults and travel options decide how packets are read and sent', (): void => {
    const master = catalogueOf(ServerRole.MASTER)
    const game = catalogueOf(ServerRole.GAME)
    const transfer = EventData.of(210)
    transfer.parameters.set(254, PhotonValue.int(4))
    const bare = OperationRequest.of(253)
    const untargeted = OperationRequest.of(252)
    untargeted.parameters.set(251, PhotonValue.hashtable(PhotonHashtable.of()))

    expect<unknown>(packetOf(master, transfer)).toBeInstanceOf(
      AzureNodeInfoEvent,
    )
    expect<unknown>(packetOf(game, transfer)).toEqual(CustomEvent.of(210, 4))
    expect<PacketAdapter>(packetOf(game, EventData.of(5))).toEqual(
      CustomEvent.of(5, -1),
    )
    expect<unknown>(packetOf(game, bare)).toEqual(RaiseEventRequest.of(0))
    expect<PacketAdapter>(packetOf(game, untargeted)).toMatchObject({
      /**
       * Zero stands for the room
       */
      actorNumber: 0,
    })

    const request = RaiseEventRequest.of(1).via(
      Travel.of(Delivery.UNRELIABLE, 2, true),
    )
    const reply = RaiseEventResponse.failure(
      ErrorCode.OPERATION_INVALID,
      ErrorMessages.format(ErrorMessage.SIMULATES_PHOTON_EVENT, 240),
    ).to(request)

    expect<Travel>(reply.travel).toEqual(Travel.reliable(2, true))
    expect<string | null>(reply.debugMessage).toBe(
      'Raising of photon events (higher than 240) is not allowed',
    )
    expect<boolean>(reply.succeeded).toBe(false)
    expect<number>(AppStatsEvent.of(1, 1, 1).travel.delivery).toBe(
      Delivery.UNRELIABLE,
    )
    expect<number>(options.roomFlags).toBe(
      RoomOptionFlag.CHECK_USER_ON_JOIN |
        RoomOptionFlag.DELETE_CACHE_ON_LEAVE |
        RoomOptionFlag.SUPPRESS_ROOM_EVENTS |
        RoomOptionFlag.PUBLISH_USER_ID,
    )
    expect<number>(
      RoomOptions.of(null, null, null, null, null, true, true).roomFlags,
    ).toBe(
      RoomOptionFlag.CHECK_USER_ON_JOIN | RoomOptionFlag.DELETE_CACHE_ON_LEAVE,
    )
  })
})
