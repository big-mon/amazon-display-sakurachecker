(function (root, factory) {
  const exportsObject = factory();
  if (typeof module !== "undefined" && module.exports) {
    module.exports = exportsObject;
  }
  root.SakuraParserConfig = exportsObject;
})(typeof self !== "undefined" ? self : globalThis, function () {
  const EXTRACTION_MODES = Object.freeze({
    DOM_FIRST: "dom-first",
    GEOMETRY_FIRST: "geometry-first",
  });

  // Internal parser configuration.
  // - "dom-first" (default): run DOM/structural extractors first, then fall back to geometric layout detection.
  // - "geometry-first": run geometric layout detection before DOM/structural extractors on product detail pages.
  const DEFAULT_CONFIG = Object.freeze({
    extractionMode: EXTRACTION_MODES.DOM_FIRST,
  });

  const VALID_EXTRACTION_MODES = new Set(Object.values(EXTRACTION_MODES));

  function isValidExtractionMode(value) {
    return typeof value === "string" && VALID_EXTRACTION_MODES.has(value);
  }

  function resolveExtractionMode(overrideMode) {
    if (isValidExtractionMode(overrideMode)) {
      return overrideMode;
    }

    if (isValidExtractionMode(DEFAULT_CONFIG.extractionMode)) {
      return DEFAULT_CONFIG.extractionMode;
    }

    return EXTRACTION_MODES.DOM_FIRST;
  }

  return {
    EXTRACTION_MODES,
    DEFAULT_CONFIG,
    isValidExtractionMode,
    resolveExtractionMode,
  };
});
