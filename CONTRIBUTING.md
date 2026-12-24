# Contributing to NalamMesh

NalamMesh is health software. It is not a certified medical device and is not cleared for real patients ([`docs/PRODUCTION_READINESS.md`](./docs/PRODUCTION_READINESS.md)), so please keep changes small, tested and honest about what they do.

## Setup

You need Node.js 24 and Python 3.12, the versions CI uses.

```bash
npm ci
python3 -m pip install -r backend/requirements.txt   # for the district service and its checks
npm run dev:full     # app on :3000, relay on :3001
```

The [README](./README.md) explains the rest: the relay, the district service, the app map, and "Notes for contributors", which is worth reading before you change a screen or the triage.

## Before you open a pull request

Run these from the repository root. All four must pass; CI runs them again, with browser and phone checks as well.

```bash
npm run lint
npm run typecheck
npm run verify
npm run build
```

- Branch from `new` and open the pull request into `new`.
- Say what changes for a health worker or a patient, and how you tested it.
- Text on a screen is written in English, Hindi and Marathi together.
- A change to a danger-sign rule or threshold needs its source (IPHS or a published protocol) and a test.

## Never put real patient data in this repository

- No real patient, in any form: code, tests, sample data, screenshots, logs, issues or pull requests. Use invented people. A real record with the name removed is still a real record.
- No keys, passwords, tokens or `.env` files.
- If either gets in, tell the maintainers at once. Deleting the file is not enough, because the history keeps it.

## Licence of contributions

Contributions are accepted under the [Apache License 2.0](./LICENSE), the licence of the project (section 5 of the licence). By opening a pull request you confirm that the work is yours to give on those terms.

Do not copy in material under other terms without saying so. If the pull request needs some, name its source and licence, keep its notices, and add it to [`NOTICE`](./NOTICE).
