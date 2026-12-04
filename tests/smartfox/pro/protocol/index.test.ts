import { describe, expect, test } from 'bun:test'

import {
  AddBuddyRequest,
  AdminMessage,
  BecamePlayer,
  BecameSpectator,
  BecomePlayerRequest,
  BecomeSpectatorRequest,
  BlockBuddyRequest,
  Buddy,
  BuddyAdded,
  BuddyList,
  BuddyPermission,
  BuddyPermissionRequest,
  BuddyRemoved,
  BuddyRoomRequest,
  BuddyRooms,
  BuddyUpdate,
  BuddyVariablesRequest,
  ClearBuddiesRequest,
  CreateRoomRefused,
  CreateRoomRequest,
  DataObject,
  DataObjectGroupRequest,
  DataObjectRequest,
  LoadBuddiesRequest,
  ModeratorMessage,
  ModeratorMessageRequest,
  RemoveBuddyRequest,
  RoomAdded,
  RoomDeleted,
  JoinAccepted,
  JoinRoomRequest,
  JsonReply,
  JsonRequest,
  LoginAccepted,
  LoginRequest,
  ObjectReply,
  ObjectRequest,
  PolicyRequest,
  PublicMessage,
  PublicMessageRequest,
  RawReply,
  RawRequest,
  Room,
  RoomList,
  RoomVariablesRequest,
  SmartFoxPro,
  UnknownFrame,
  User,
  UserCount,
  UserEntered,
  UserVariablesUpdate,
  VersionAccepted,
  VersionRequest,
  type VariableValue,
} from '../../../../src/smartfox/pro/index.ts'

const server = SmartFoxPro.server()
const client = SmartFoxPro.client()

describe('SmartFoxPro', (): void => {
  test('reads what the official client sends', (): void => {
    const login = server.decode(
      "<msg t='sys'><body action='login' r='0'><login z='game'><nick><![CDATA[ana <3]]></nick><pword><![CDATA[s3cret]]></pword></login></body></msg>",
    )
    const join = server.decode(
      "<msg t='sys'><body action='joinRoom' r='3'><room id='7' pwd='' spec='0' leave='1' old='3' /></body></msg>",
    )
    const chat = server.decode(
      "<msg t='sys'><body action='pubMsg' r='7'><txt><![CDATA[1 &lt; 2 &amp; 3]]></txt></body></msg>",
    )
    const variables = server.decode(
      "<msg t='sys'><body action='setRvars' r='7'><vars so='0'><var n='score' t='n' pr='0' pe='1'><![CDATA[42]]></var><var n='old' t='x' pr='0' pe='0'><![CDATA[]]></var></vars></body></msg>",
    )
    const object = server.decode(
      "<msg t='xt'><body action='xtReq' r='7'><![CDATA[<dataObj><var n='name' t='s'>zone</var><var n='cmd' t='s'>buy</var><obj t='o' o='param'><var n='item' t='s'>a &amp; b</var><obj t='a' o='slots'><var n='0' t='n'>4</var><var n='1' t='b'>0</var></obj></obj></dataObj>]]></body></msg>",
    )

    expect<object>(login).toEqual(LoginRequest.of('game', 'ana <3', 's3cret'))
    expect<object>(join).toEqual(JoinRoomRequest.of(3, 7, '', false, true, 3))
    expect<object>(chat).toEqual(PublicMessageRequest.of(7, '1 < 2 & 3'))
    expect<object>(variables).toEqual(
      RoomVariablesRequest.of(
        7,
        [
          { name: 'score', value: 42, locked: false, persistent: true },
          { name: 'old', value: null, locked: false, persistent: false },
        ],
        false,
      ),
    )
    expect<object>(object).toEqual(
      ObjectRequest.of('zone', 'buy', 7, { item: 'a & b', slots: [4, false] }),
    )
    expect<object>(
      server.decode(
        "<msg t='xt'><body action='xtReq' r='7'><![CDATA[<dataObj><obj o='param' t='a'><var n='item' t='s'>sword</var><obj o='at' t='a'><var n='x' t='n'>4</var></obj><obj o='slots' t='a'><var n='0' t='n'>4</var></obj></obj><var n='name' t='s'>zone</var><var n='cmd' t='s'>buy</var></dataObj>]]></body></msg>",
      ),
    ).toEqual(
      ObjectRequest.of('zone', 'buy', 7, {
        item: 'sword',
        at: { x: 4 },
        slots: [4],
      }),
    )
    expect<object>(server.decode('%xt%zone%move%7%10%20%')).toEqual(
      RawRequest.of('zone', 'move', 7, ['10', '20']),
    )
    expect<object>(
      server.decode('{"t":"xt","b":{"x":"zone","c":"buy","r":7,"p":{"id":3}}}'),
    ).toEqual(JsonRequest.of('zone', 'buy', 7, { id: 3 }))
    expect<object>(server.decode('<policy-file-request/>')).toBeInstanceOf(
      PolicyRequest,
    )
    expect<object>(server.decode('~h')).toEqual(UnknownFrame.of('~h'))
    expect<object>(
      server.decode("<msg t='sys'><body action='nope' r='0'></body></msg>"),
    ).toBeInstanceOf(UnknownFrame)
  })

  test('reads the same markup again with different text', (): void => {
    const said = (text: string): object =>
      server.decode(
        `<msg t='sys'><body action='pubMsg' r='7'><txt><![CDATA[${text}]]></txt></body></msg>`,
      )

    expect<object[]>(
      [
        'hi',
        '',
        'a &amp; b',
        '\u0000cdata\u0000',
        '<txt>x</txt>',
        'hi',
      ].map<object>(said),
    ).toEqual([
      PublicMessageRequest.of(7, 'hi'),
      PublicMessageRequest.of(7, ''),
      PublicMessageRequest.of(7, 'a & b'),
      PublicMessageRequest.of(7, '\u0000cdata\u0000'),
      PublicMessageRequest.of(7, '<txt>x</txt>'),
      PublicMessageRequest.of(7, 'hi'),
    ])
    expect<object>(
      server.decode(
        "<msg t='sys'><body action='pubMsg' r='7'><txt>\u0000cdata\u0000<![CDATA[b]]></txt></body></msg>",
      ),
    ).toEqual(PublicMessageRequest.of(7, '\u0000cdata\u0000b'))
    expect<object>(
      server.decode(
        "<msg t='sys'><body action='pubMsg' r='7'><txt><![CDATA[a]]><![CDATA[b]]></txt></body></msg>",
      ),
    ).toEqual(PublicMessageRequest.of(7, 'ab'))
  })

  test('writes what the official client expects', (): void => {
    const ana = User.of(5, 'ana')
    const square = Room.of(1, 'Square', 50).add(ana)

    expect<string | null>(server.text(VersionAccepted.of())).toBe(
      "<msg t='sys'><body action='apiOK' r='0'></body></msg>",
    )
    expect<string | null>(
      server.text(LoginAccepted.of(5, "o'neil", false)),
    ).toBe(
      "<msg t='sys'><body action='logOK' r='0'><login id='5' mod='0' n='o&apos;neil' /></body></msg>",
    )
    expect<string | null>(server.text(RoomList.of([square]))).toBe(
      "<msg t='sys'><body action='rmList' r='0'><rmList><rm id='1' maxu='50' maxs='0' temp='0' game='0' priv='0' lmb='0' ucnt='1' scnt='0'><n><![CDATA[Square]]></n><vars></vars></rm></rmList></body></msg>",
    )
    expect<string | null>(server.text(JoinAccepted.into(square))).toBe(
      "<msg t='sys'><body action='joinOK' r='1'><pid id='-1' /><vars></vars><uLs r='1'><u i='5' m='0' s='0' p='-1'><n><![CDATA[ana]]></n><vars></vars></u></uLs></body></msg>",
    )
    expect<string | null>(server.text(UserCount.of(1, 3, 0))).toBe(
      "<msg t='sys'><body action='uCount' r='1' u='3' s='0'></body></msg>",
    )
    expect<string | null>(server.text(PublicMessage.of(1, 5, 'a < b'))).toBe(
      "<msg t='sys'><body action='pubMsg' r='1'><user id='5' /><txt><![CDATA[a &lt; b]]></txt></body></msg>",
    )
    expect<string | null>(
      server.text(ObjectReply.of(1, { _cmd: 'go', ok: true, list: [1] })),
    ).toBe(
      "<msg t='xt'><body action='xtRes' r='1' id='0'><![CDATA[<dataObj><var n='_cmd' t='s'>go</var><var n='ok' t='b'>1</var><obj t='a' o='list'><var n='0' t='n'>1</var></obj></dataObj>]]></body></msg>",
    )
    expect<string | null>(server.text(RawReply.of(['move', '1', '5']))).toBe(
      '%xt%move%1%5%',
    )
    expect<string[]>(
      [
        RawReply.of(['move', '1', '5']),
        RawReply.of(['say', 'héllo']),
      ].map<string>((reply: RawReply): string =>
        Buffer.from(server.encode(reply) ?? []).toString('utf8'),
      ),
    ).toEqual(['%xt%move%1%5%\0', '%xt%say%héllo%\0'])
    expect<string | null>(server.text(JsonReply.of(1, { hp: 9 }))).toBe(
      '{"t":"xt","b":{"r":1,"o":{"hp":9}}}',
    )
    expect<string | null>(server.text('not a packet')).toBeNull()
  })

  test('writes requests the way the official client does', (): void => {
    expect<string | null>(client.text(VersionRequest.of())).toBe(
      "<msg t='sys'><body action='verChk' r='0'><ver v='166' /></body></msg>",
    )
    expect<string | null>(client.text(LoginRequest.of('game', 'ana'))).toBe(
      "<msg t='sys'><body action='login' r='0'><login z='game'><nick><![CDATA[ana]]></nick><pword><![CDATA[]]></pword></login></body></msg>",
    )
    expect<string | null>(
      client.text(
        ObjectRequest.of('ext', 'go', 1, { a: 1, ok: true, list: ['x', 'y'] }),
      ),
    ).toBe(
      "<msg t='xt'><body action='xtReq' r='1'><![CDATA[<dataObj><var n='name' t='s'>ext</var><var n='cmd' t='s'>go</var><obj t='o' o='param'><var n='a' t='n'>1</var><var n='ok' t='b'>1</var><obj t='a' o='list'><var n='0' t='s'>x</var><var n='1' t='s'>y</var></obj></obj></dataObj>]]></body></msg>",
    )
    expect<string | null>(
      client.text(RawRequest.of('zm', 'move', 1, ['10', '20'])),
    ).toBe('%xt%zm%move%1%10%20%')
  })

  test('carries server packets to a client unchanged', (): void => {
    const ana = User.of(5, 'ana ]]> & co', true)
    ana.variables.set('x', 10).set('ready', true).set('mood', '<fine>')
    const changed = new Map<string, VariableValue>([
      ['x', 11],
      ['gone', null],
    ])

    const packets: object[] = [
      UserEntered.of(1, ana),
      UserVariablesUpdate.of(1, 5, changed),
      PublicMessage.of(1, 5, '  it\'s "5 > 4" &amp; more  '),
      JsonReply.of(1, { nested: [1, 'two', null] }),
      RawReply.of(['sp', '-1', 'été']),
    ]

    for (const packet of packets) {
      expect<object>(client.decode(server.text(packet) ?? '')).toEqual(packet)
    }
  })

  test('carries every other message both ways', (): void => {
    const bo = Buddy.of(9, 'bo & co', true, false)
    bo.variables.set('mood', '<ok>')
    const arena = Room.of(4, 'Arena', 8)
    arena.maxSpectators = 2
    arena.game = true
    arena.variables.set('round', 3)

    const requests: object[] = [
      CreateRoomRequest.of(1, {
        name: 'Arena',
        password: 'p&ss',
        maxUsers: 8,
        maxSpectators: 2,
        game: true,
        exit: true,
        spectator: false,
        count: true,
        extension: { name: 'duel', script: 'duel.as' },
        variables: [
          { name: 'round', value: 1, locked: true, persistent: false },
        ],
      }),
      ModeratorMessageRequest.of(1, 'room', 4, 'calm down'),
      DataObjectRequest.of(1, { x: 1, tags: ['a', 'b'] }),
      DataObjectGroupRequest.of(1, { x: 1 }, [3, 7]),
      BecomePlayerRequest.of(4),
      BecomeSpectatorRequest.of(4),
      LoadBuddiesRequest.of(),
      ClearBuddiesRequest.of(),
      AddBuddyRequest.of('bo & co'),
      RemoveBuddyRequest.of('bo'),
      BlockBuddyRequest.of('bo', true),
      BuddyVariablesRequest.of(new Map<string, string>([['mood', 'fine']])),
      BuddyRoomRequest.of(9),
      BuddyPermissionRequest.of('bo', true),
    ]
    const replies: object[] = [
      RoomAdded.of(arena),
      RoomDeleted.of(4),
      CreateRoomRefused.of("Name's taken"),
      ModeratorMessage.of(4, 2, 'calm down'),
      AdminMessage.of(4, 0, 'restart in 5'),
      DataObject.of(1, 5, { x: 1, deep: { on: true, none: null } }),
      BecamePlayer.of(4, 2, 5),
      BecameSpectator.of(4, -1, null),
      BuddyList.of(new Map<string, string>([['mood', 'fine']]), [bo]),
      BuddyUpdate.of(bo, ''),
      BuddyUpdate.of(null, 'Buddy list is full'),
      BuddyAdded.of(bo),
      BuddyRemoved.of('bo & co'),
      BuddyRooms.of([1, 5, 9]),
      BuddyPermission.of('bo', 'add me?'),
      BuddyPermission.of('bo', ''),
    ]

    for (const packet of requests) {
      expect<object>(server.decode(client.text(packet) ?? '')).toEqual(packet)
    }

    for (const packet of replies) {
      expect<object>(client.decode(server.text(packet) ?? '')).toEqual(packet)
    }

    expect<string | null>(server.text(BuddyPermission.of('bo', ''))).toBe(
      "<msg t='sys'><body action='bPrm' r='-1'><n>bo</n></body></msg>",
    )

    expect<string | null>(server.text(RoomAdded.of(arena))).toBe(
      "<msg t='sys'><body action='roomAdd' r='0'><rm id='4' max='8' spec='2' temp='0' game='1' priv='0' limbo='0'><name><![CDATA[Arena]]></name><vars><var n='round' t='n'><![CDATA[3]]></var></vars></rm></body></msg>",
    )
    expect<string | null>(
      client.text(DataObjectGroupRequest.of(1, {}, [3, 7])),
    ).toBe(
      "<msg t='sys'><body action='asObjG' r='1'><![CDATA[<dataObj><var n='_$$_' t='s'>3,7</var></dataObj>]]></body></msg>",
    )
  })

  test('refuses options that could not work', (): void => {
    expect<() => SmartFoxPro>((): SmartFoxPro =>
      SmartFoxPro.server({ separator: '<' }),
    ).toThrow('Separator is invalid')
    expect<() => SmartFoxPro>((): SmartFoxPro =>
      SmartFoxPro.server({ maxFrameLength: 0 }),
    ).toThrow('Frame limit is invalid')
  })
})
