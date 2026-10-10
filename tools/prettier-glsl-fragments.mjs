import { format, doc } from 'prettier';
import * as glsl from 'prettier-plugin-glsl';

// Three.js onBeforeCompile chunks contain statements rather than a translation unit.
// Parse and format inside a function, then remove only the synthetic wrapper.
export const parsers = {
  'glsl-statements': {
    astFormat: 'glsl-statements',
    async parse(text, options) {
      const wrapped = await format(`void main() {\n${text.trimEnd()}\n}`, {
        printWidth: options.printWidth,
        tabWidth: options.tabWidth,
        useTabs: options.useTabs,
        endOfLine: options.endOfLine,
        plugins: [glsl],
        parser: 'glsl-parser',
      });
      const lines = wrapped.trimEnd().split('\n').slice(1, -1);
      const indent = options.useTabs ? '\t' : ' '.repeat(options.tabWidth);
      return {
        text: lines
          .map((line) => (line.startsWith(indent) ? line.slice(indent.length) : line))
          .join('\n'),
        length: text.length,
      };
    },
    locStart: () => 0,
    locEnd: (node) => node.length,
  },
};

export const printers = {
  'glsl-statements': {
    print(path) {
      return [
        doc.builders.join(doc.builders.hardline, path.node.text.split('\n')),
        doc.builders.hardline,
      ];
    },
  },
};
