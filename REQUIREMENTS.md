# WasteLens requirements and run instructions

WasteLens is a React/Vite dashboard with an Express API and file-based JSON persistence. Loss insights are calculated from logged production events; this setup does not require an external AI API, database server, or credentials.

## Requirements

- Node.js 22 or later and npm.
- Alternatively, Docker Desktop with Docker Compose.
- A free local port: `5173` and `4000` for development, or `4000` for the containerized app.
- Internet access on the first install to download npm packages. The UI loads Google Fonts from Google Fonts when online.

Application dependencies are listed and locked in `package.json` and `package-lock.json`. Runtime packages: Express, CORS, React, React DOM, Lucide React, and Recharts. Development/build packages: Vite, the Vite React plugin, and Concurrently.

## Run in development

From the WasteLens project directory, install packages and start both the API and frontend:

```sh
npm ci
npm run dev
```

Open <http://localhost:5173>. The Vite development server forwards `/api` requests to the API at <http://localhost:4000>.

For the API or frontend separately, use two terminals:

```sh
npm run dev:api
npm run dev:web
```

To create the production frontend bundle, run:

```sh
npm run build
```

## Run with Docker Compose

From the project directory:

```sh
docker compose up --build
```

Open <http://localhost:4000>. Compose builds the production image and keeps JSON loss data in the `wastelens-data` volume. Stop the app with `Ctrl+C`; remove the container with:

```sh
docker compose down
```

To also delete the persisted loss data, run:

```sh
docker compose down --volumes
```

## Run the production server directly

Build the frontend, then start the API server in production mode:

```sh
npm ci
npm run build
```

PowerShell:

```powershell
$env:NODE_ENV = "production"
npm start
```

macOS/Linux:

```sh
NODE_ENV=production npm start
```

Open <http://localhost:4000>.

## Configuration and data

- `PORT` sets the API port; it defaults to `4000`.
- `DATA_PATH` sets the JSON data file path; it defaults to `server/data/losses.json`.
- Docker Compose sets `DATA_PATH=/app/data/losses.json` and mounts the persistent `wastelens-data` volume.
- The API health check is at `/api/health`; loss events and calculated insights are available at `/api/losses` and `/api/insights`.
