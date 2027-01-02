/**
 * Railway infrastructure for the PROfixs production server: one API service and one PostgreSQL database.
 * Nothing here runs by itself. `railway config plan` shows what would change; `railway config apply`
 * creates it, and only after the owner approves a deployment.
 *
 * The GitHub Pages demo is separate and is not touched by this file.
 */
import { defineRailway, github, postgres, preserve, project, service } from "railway/iac";

export default defineRailway(() => {
  const db = postgres("postgres");

  const api = service("profix-api", {
    // Built from the repository root: the server build of the screens (dist-server) and the API, served together on
    // one origin so the session cookie works. The demo build (GitHub Pages) is a different build and is not touched.
    source: github("bibin9/profix", { branch: "production/foundation" }),
    // --include=dev: NODE_ENV=production is set on the service, and the build needs TypeScript and Vite
    build: "npm install --include=dev && npm run build:server && npm install --include=dev --prefix server",
    start: "npm start --prefix server",
    // Applies new migrations and grants before the new version takes traffic; a failure stops the deploy.
    preDeploy: "npm run migrate --prefix server",
    healthcheck: "/api/health",
    healthcheckTimeout: 60,
    env: {
      NODE_ENV: "production",
      // The screens, relative to the server folder (npm runs the server's scripts there).
      WEB_DIR: "../dist-server",
      // The owner connection: migrations, grants and creating companies.
      DATABASE_OWNER_URL: db.env.DATABASE_URL,
      // Password for the profix_app role the API connects as (row-level security applies to it).
      // Set it once in Railway as a sealed variable; the server builds its own connection URL from it.
      APP_DB_PASSWORD: preserve(),
    },
  });

  return project("profix", { resources: [db, api] });
});
