(function exposeInlineAiPlatform(global) {
  const PLATFORM_KEY = "__INLINEAI_PLATFORM__";

  function register(platform) {
    if (!platform || typeof platform !== "object") {
      throw new Error("[喏这里] Platform adapter must be an object.");
    }
    if (platform.kind !== "chrome" && platform.kind !== "dsh") {
      throw new Error("[喏这里] Platform adapter must declare kind 'chrome' or 'dsh'.");
    }
    global[PLATFORM_KEY] = platform;
    return platform;
  }

  function current() {
    return global[PLATFORM_KEY] || null;
  }

  function isAvailable() {
    return Boolean(global[PLATFORM_KEY]);
  }

  global.InlineAPlatform = Object.freeze({ register, current, isAvailable, PLATFORM_KEY });
})(globalThis);
