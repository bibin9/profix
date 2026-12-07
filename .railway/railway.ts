/**
 * Railway infrastructure for the PROfix production server: one API service and one PostgreSQL database.
 * Nothing here runs by itself. `railway config plan` shows what would change; `railway config apply`
 * creates it, and only after the owner approves a deployment.
 *
 * The GitHub Pages demo is separate and is not touched by this file.
 */
import { defineRailway, github, postgres, preserve, project, service } from "railway/iac";

export default defineRailway(() => {
  const db = postgres("postgres");

  const api = service("profix-api", {
    source: github("bibin9/profix", { branch: "production/foundation", rootDirectory: "server" }),
    start: "npm start",
    // Applies new migrations and grants before the new version takes traffic; a failure stops the deploy.
    preDeploy: "npm run migrate",
    healthcheck: "/api/health",
    healthcheckTimeout: 60,
    env: {
      NODE_ENV: "production",
      // The owner connection: migrations, grants and creating companies.
      DATABASE_OWNER_URL: db.env.DATABASE_URL,
      // Password for the profix_app role the API connects as (row-level security applies to it).
      // Set it once in Railway as a sealed variable; the server builds its own connection URL from it.
      APP_DB_PASSWORD: preserve(),
    },
  });

  return project("profix", { resources: [db, api] });
});
