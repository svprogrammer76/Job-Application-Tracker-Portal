# Job Application Tracker

A small, runnable job search workspace with a Kanban pipeline, application details, follow-up tasks, notes, contacts, documents, CSV import, keyword extraction and search analytics.

## Run locally

Requires Node.js 20 or newer. No package installation is needed.

```sh
npm start
```

Open [http://localhost:3000](http://localhost:3000). Application data is saved to `apps/api/data/db.json`; uploaded documents are stored in `apps/api/uploads/`. Set `PORT` or `DATA_FILE` to change the listening port or data file.

## Main API routes

- `GET/POST /api/applications`, `GET/PATCH/DELETE /api/applications/:id`
- `PATCH /api/applications/:id/stage`
- `GET/POST /api/tasks`, `PATCH /api/tasks/:id/complete`, `GET /api/tasks/:id/ics`
- `POST /api/notes/:applicationId`, `POST /api/contacts/:applicationId`, `POST /api/documents/:applicationId`
- `POST /api/import/csv`, `POST /api/import/quick-add`
- `POST /api/nlp/keywords`, `GET /api/reports/summary`

The Prisma schema in `apps/api/prisma/schema.prisma` describes the normalized PostgreSQL version of the data model. This starter runs on Node's built-in HTTP server and a local JSON store so it works without a database or service installation. Authentication endpoints are included for UI/API integration experiments; application data is currently a single local workspace and those endpoints are not an access-control boundary. Do not expose this development server to the public internet.

## Tests

Run `npm test` to exercise the API lifecycle, validation, analytics, CSV import and keyword extraction.
