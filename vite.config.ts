import { readFile, readdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { createServer, defineConfig, type Plugin } from "vite";
import { LOCALES, requestLocale } from "./src/i18n/locale";
import { localizeDocument } from "./src/i18n/document";
import { minifyShader } from "./scripts/minify-shader";
import {
  createInitialState,
  serializeInitialState,
} from "./src/initialState";

const APP_MARKER = "<!--stellune-app-->";
const STATE_MARKER = "<!--stellune-state-->";

function shaderMinification(): Plugin {
  return {
    name: "stellune-shader-minification",
    apply: "build",
    enforce: "pre",
    async load(id) {
      if (!id.endsWith(".glsl?raw")) return;
      return `export default ${JSON.stringify(minifyShader(await readFile(id.slice(0, -4), "utf8")))}`;
    },
    transform(source, id) {
      if (!/[\\/]three[\\/]src[\\/]renderers[\\/]shaders[\\/].*\.glsl\.js$/.test(id)) return;
      return source.replace(/`([\s\S]*?)`/g, (_, shader: string) => JSON.stringify(minifyShader(shader)));
    },
  };
}

function staticPagesAndOfflineBundle(): Plugin {
  let outputDirectory: string;
  return {
    name: "stellune-static-pages-and-offline-bundle",
    apply: "build",
    configResolved(config) { outputDirectory = resolve(config.root, config.build.outDir); },
    async closeBundle() {
      const templateHtml = await readFile(resolve(outputDirectory, "index.html"), "utf8");
      const renderer = await createServer({ configFile: false, server: { middlewareMode: true }, appType: "custom" });
      try {
        const { renderPage } = await renderer.ssrLoadModule("/src/server/render.tsx");
        const buildDate = new Date();
        for (const locale of LOCALES) {
          const { appHtml, state } = renderPage(createInitialState(buildDate, locale));
          const html = localizeDocument(templateHtml, locale).replace(APP_MARKER, appHtml)
            .replace(STATE_MARKER, serializeInitialState(state));
          await writeFile(resolve(outputDirectory, `offline-${locale}.html`), html);
          await writeFile(resolve(outputDirectory, `page-${locale}.html`), html);
          if (locale === "en") {
            await writeFile(resolve(outputDirectory, "offline.html"), html);
            await writeFile(resolve(outputDirectory, "index.html"), html);
          }
        }
      } finally { await renderer.close(); }
      const files: string[] = [];
      const walk = async (folder: string, prefix = "") => {
        for (const entry of await readdir(folder, { withFileTypes: true })) {
          const name = `${prefix}${entry.name}`;
          if (entry.isDirectory()) await walk(resolve(folder, entry.name), `${name}/`);
          else if (name !== "sw.js" && name !== "_headers" && name !== "_routes.json") files.push(name);
        }
      };
      await walk(outputDirectory);
      files.sort();
      const template = await readFile(resolve("scripts/offline-worker.js"), "utf8");
      const hash = createHash("sha256");
      hash.update(template);
      for (const file of files) hash.update(file).update(await readFile(resolve(outputDirectory, file)));
      const version = hash.digest("hex").slice(0, 16);
      await writeFile(resolve(outputDirectory, "sw.js"), template
        .replace("__STELLUNE_VERSION__", JSON.stringify(version))
        .replace("__STELLUNE_ASSETS__", JSON.stringify(files.map(file => `/${file}`))));
    },
  };
}

function previewShell(): Plugin {
  return {
    name: "stellune-preview-shell",
    configurePreviewServer(server) {
      server.middlewares.use(async (request, response, next) => {
        if (request.method !== "GET" || new URL(request.url ?? "/", "http://localhost").pathname !== "/") return next();
        try {
          response.setHeader("Content-Type", "text/html; charset=utf-8");
          const headers = new Headers();
          if (request.headers["accept-language"]) headers.set("accept-language", String(request.headers["accept-language"]));
          if (request.headers.cookie) headers.set("cookie", request.headers.cookie);
          const locale = requestLocale(new Request(`http://localhost${request.url}`, { headers }));
          response.setHeader("Content-Language", locale);
          response.setHeader("Vary", "Accept-Language, Cookie");
          response.setHeader("Cache-Control", "private, no-cache");
          response.end(await readFile(resolve(server.config.root, server.config.build.outDir, `page-${locale}.html`), "utf8"));
        } catch (error) { next(error); }
      });
    },
  };
}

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
          const headers = new Headers();
          if (request.headers["accept-language"]) headers.set("accept-language", String(request.headers["accept-language"]));
          if (request.headers.cookie) headers.set("cookie", request.headers.cookie);
          const locale = requestLocale(new Request(`http://localhost${url}`, { headers }));
          const { appHtml, state } = renderPage(createInitialState(new Date(), locale));
          const source = localizeDocument(template, locale)
            .replace(APP_MARKER, appHtml)
            .replace(STATE_MARKER, serializeInitialState(state));
          const html = await server.transformIndexHtml(url, source);

          response.statusCode = 200;
          response.setHeader("Content-Type", "text/html; charset=utf-8");
          response.setHeader("Cache-Control", "no-store");
          response.setHeader("Content-Language", locale);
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
  // Source modules allow unused Three.js classes to be removed before minification.
  resolve: { alias: [{ find: /^three$/, replacement: "three/src/Three.js" }] },
  json: { stringify: true },
  plugins: [shaderMinification(), developmentSsr(), staticPagesAndOfflineBundle(), previewShell()],
  server: { port: 3000, host: "127.0.0.1" },
  build: {
    target: "es2022",
    minify: "oxc",
    cssMinify: "lightningcss",
    rolldownOptions: {
      treeshake: true,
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
