// Menggabungkan docs/openapi.yaml + docs/openapi/components/*.yaml menjadi SATU dokumen untuk Swagger UI.
// Swagger UI me-resolve $ref eksternal dari browser (relatif ke URL /api-docs), padahal berkas komponen
// tidak di-serve → "Could not resolve reference". Di sini setiap $ref eksternal dipindah ke
// `components.<seksi>` dan ditulis ulang menjadi ref internal `#/components/<seksi>/<Nama>`.
import { readFileSync } from 'fs';
import path from 'path';
import YAML from 'yaml';

// Nama berkas komponen → seksi di `components`.
const SECTION_BY_FILE = {
  'schemas.yaml': 'schemas',
  'responses.yaml': 'responses',
  'parameters.yaml': 'parameters',
  'headers.yaml': 'headers',
};

export const bundleOpenApi = (entryFile) => {
  const cache = new Map();
  const load = (file) => {
    if (!cache.has(file)) cache.set(file, YAML.parse(readFileSync(file, 'utf8')));
    return cache.get(file);
  };

  const root = load(entryFile);
  const components = (root.components ??= {});

  // Ubah satu $ref menjadi ref internal, sekaligus salin definisinya ke `components` (sekali saja).
  const rewriteRef = (ref, currentFile) => {
    const [filePart, pointer = ''] = ref.split('#');
    const targetFile = filePart ? path.resolve(path.dirname(currentFile), filePart) : currentFile;
    if (targetFile === entryFile) return ref; // ref internal dokumen utama: biarkan

    const section = SECTION_BY_FILE[path.basename(targetFile)];
    const name = pointer.replace(/^\//, '');
    if (!section || !name || name.includes('/')) {
      throw new Error(`OpenAPI bundle: $ref tidak didukung "${ref}" di ${currentFile}`);
    }

    components[section] ??= {};
    if (!(name in components[section])) {
      const def = load(targetFile)[name];
      if (def === undefined) throw new Error(`OpenAPI bundle: "${name}" tidak ada di ${targetFile}`);
      components[section][name] = null; // tandai dulu agar ref melingkar tidak berulang tanpa henti
      components[section][name] = walk(structuredClone(def), targetFile);
    }
    return `#/components/${section}/${name}`;
  };

  const walk = (node, currentFile) => {
    if (Array.isArray(node)) return node.map((n) => walk(n, currentFile));
    if (node && typeof node === 'object') {
      for (const [key, value] of Object.entries(node)) {
        node[key] = key === '$ref' && typeof value === 'string' ? rewriteRef(value, currentFile) : walk(value, currentFile);
      }
    }
    return node;
  };

  for (const key of Object.keys(root)) {
    if (key !== 'components') root[key] = walk(root[key], entryFile);
  }
  for (const [section, defs] of Object.entries({ ...components })) {
    for (const name of Object.keys(defs ?? {})) defs[name] = walk(defs[name], entryFile);
    components[section] = defs;
  }
  return root;
};
