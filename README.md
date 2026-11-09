# Festival Planner

This will be a software that helps planning events like festivals
so helpers can register themselves and can be easily deployed
to stations at certain hours.

it will also contain a messaging system, so crucial info can be communicated during the event between 
helpers, managers and the stations they are deployed to

the whole application is planned as a progressive web app, so it can be installed onto
the phone and it can reach the user with push messages.

further info see [the concept](./docs/CONCEPT.md) and the [architecture](./docs/ARCHITECTURE.md)

## Development

Prerequisites: Node 24 (see [`.nvmrc`](./.nvmrc)), pnpm, Docker.

```sh
pnpm install
cp .env.example .env
pnpm db:up        # local PostgreSQL in Docker
pnpm db:migrate
pnpm dev
```

Before committing, run `pnpm check` (lint, typecheck, tests, license check).

## License

Copyright (C) 2026 Dominik Schopper

This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version.

See [LICENSE](./LICENSE).
