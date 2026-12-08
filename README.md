# Netify protocols

Packets, codecs and dispatch for writing your own game protocol on [Netify](https://github.com/netifyjs/netify). Docs are on [netifyjs.dev](https://netifyjs.dev/protocols/introduction).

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
```

## Tests

```sh
bun run check
```

That's the type check, the linter, Prettier and the tests.

## Licence

[MIT](LICENSE)
