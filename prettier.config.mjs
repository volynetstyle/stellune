export default {
  plugins: ['prettier-plugin-glsl', './tools/prettier-glsl-fragments.mjs'],
  singleQuote: true,
  printWidth: 100,
  tabWidth: 2,
  trailingComma: 'all',
  endOfLine: 'lf',
  overrides: [
    { files: ['**/*.{glsl,vert,frag}'], options: { parser: 'glsl-parser' } },
    {
      files: ['**/*.vert-project.glsl', '**/*.frag-clipping.glsl'],
      options: { parser: 'glsl-statements' },
    },
  ],
};
