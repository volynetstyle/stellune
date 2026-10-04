import assert from "node:assert/strict";
import test from "node:test";
import { minifyShader } from "../scripts/minify-shader.ts";

test("shader minification preserves directives, token separation and chunk boundaries", () => {
  const shader = minifyShader(`
    // explanation
    #ifdef ENABLED
    float/* unit */value = 1.0; // comment
    #endif
  `);
  assert.equal(shader, "\n#ifdef ENABLED\nfloat value = 1.0;\n#endif\n");
  assert.ok((shader + shader).includes("#endif\n\n#ifdef"));
});
