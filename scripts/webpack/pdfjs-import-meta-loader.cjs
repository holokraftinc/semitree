/**
 * Webpack loader for the PDF text library's prebuilt modules (used only inside Chip Lab's PDF text worker).
 *
 * The library refers to `import.meta.url` to find its own files and, under Node.js, to load a canvas package. Webpack
 * would replace that with the build machine's file path, which must never be published (scripts/security/scan-build.mjs
 * refuses it). In the browser the worker's own address is the right base, so it is used instead.
 */
module.exports = function pdfjsImportMetaLoader(source) {
  return source.replace(/import\.meta\.url/g, "self.location.href");
};
