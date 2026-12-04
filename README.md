# Netify protocols

SmartFoxServer Pro, SmartFoxServer 2X and Photon servers for [Netify](https://github.com/netifyjs/netify), plus what you need to write a protocol of your own. Docs are on [netifyjs.dev](https://netifyjs.dev/protocols/introduction).

## Setup

Clone Netify next to this repo and link it.

```sh
cd netify
bun link

cd ../protocol
bun install
```

## Imports

```ts
import { PacketCodec, PacketDispatcher } from '@netifyjs/protocol'
import { SmartFoxPro } from '@netifyjs/protocol/smartfox/pro'
import { SmartFox2X } from '@netifyjs/protocol/smartfox/x2'
import { PhotonServer } from '@netifyjs/protocol/photon'
import { Mesh } from '@netifyjs/protocol/scale'
```

The root import is for your own protocol. `scale` is what runs any of them across cores.

## Tests

```sh
bun run check
```

That's the type check, the linter, Prettier and the tests. The cluster tests start real worker processes on spare ports.

## Licence

[MIT](LICENSE)
