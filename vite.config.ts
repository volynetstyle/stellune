import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";
import {
  createInitialState,
  serializeInitialState,
} from "./src/initialState";

const APP_MARKER = "<!--stellune-app-->";
const STATE_MARKER = "<!--stellune-state-->";

function developmentSsr(): Plugin {
  return {
    name: "stellune-development-ssr",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        const accept = request.headers.accept ?? "";
        const url = request.url ?? "/";
        const pathname = new URL(url, "http://localhost").pathname;
        if (
          request.method !== "GET" ||
          !accept.includes("text/html") ||
          pathname !== "/"
        ) {
          return next();
        }

        try {
          const template = await readFile(
            resolve(server.config.root, "index.html"),
            "utf8",
          );
          const { renderPage } = await server.ssrLoadModule(
            "/src/server/render.tsx",
          );
          const { appHtml, state } = renderPage(createInitialState());
          const source = template
            .replace(APP_MARKER, appHtml)
            .replace(STATE_MARKER, serializeInitialState(state));
          const html = await server.transformIndexHtml(url, source);

          response.statusCode = 200;
          response.setHeader("Content-Type", "text/html; charset=utf-8");
          response.setHeader("Cache-Control", "no-store");
          response.end(html);
        } catch (cause) {
          const error =
            cause instanceof Error ? cause : new Error(String(cause));
          server.ssrFixStacktrace(error);
          next(error);
        }
      });
    },
  };
}

// reflex-dom 1.x supplies both the JSX runtime and reactive scheduler.
export default defineConfig({
  plugins: [developmentSsr()],
  server: { port: 3000, host: "127.0.0.1" },
  build: {
    target: "es2022",
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: "three", test: /node_modules[\\/]three/, minSize: 0 },
            {
              name: "astronomy",
              test: /node_modules[\\/]astronomy-engine/,
              minSize: 0,
            },
            { name: "catalog", test: /src[\\/]data[\\/]stars\.json/, minSize: 0 },
            { name: "constellationCatalog", test: /src[\\/]data[\\/]constellations\.json/, minSize: 0 },
          ],
        },
      },
    },
  },
});
