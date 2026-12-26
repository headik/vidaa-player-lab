(function () {
  "use strict";

  var SHAKA_VERSION = "4.16.61";
  var SHAKA_URL = "https://cdn.jsdelivr.net/npm/shaka-player@" + SHAKA_VERSION + "/dist/shaka-player.compiled.js";
  var CLEAR_MANIFEST = "https://storage.googleapis.com/shaka-demo-assets/angel-one/dash.mpd";
  var DRM_MANIFEST = "https://storage.googleapis.com/shaka-demo-assets/sintel-widevine/dash.mpd";
  var LICENSE_SERVER = "https://cwip-shaka-proxy.appspot.com/no_auth";
  var scriptPromise = null;
  var player = null;
  var playerSetupPromise = null;
  var runId = 0;
  var running = false;
  var clearPlaybackObserved = false;
  var stage = "idle";
  var activeRun = null;
  var videoListenersBound = false;
  var stepElements = {};
  var video = document.getElementById("stage-b-video");
  var panel = document.getElementById("stage-b");
  var status = document.getElementById("stage-b-status");
  var startButton = document.getElementById("run-playback");
  var playButton = document.getElementById("stage-b-play");
  var drmButton = document.getElementById("stage-b-drm");
  var stopButton = document.getElementById("stage-b-stop");
  var eventLog = document.getElementById("stage-b-event-log");
  var stepList = document.getElementById("stage-b-steps");

  function timestamp() { return new Date().toISOString(); }
  function elapsedMs(startedAt) { return typeof startedAt === "number" ? Math.max(0, Date.now() - startedAt) : null; }
  function setStatus(message) { status.textContent = message; }
  function bytesLength(data) {
    if (!data) return 0;
    if (typeof data.byteLength === "number") return data.byteLength;
    if (typeof data.length === "number") return data.length;
    return 0;
  }
  function safeUrl(value) {
    try {
      var url = new URL(String(value));
      return url.hostname + url.pathname;
    } catch (ignore) { return "URL unavailable"; }
  }
  function safeText(value) {
    return String(value || "")
      .replace(/https?:\/\/[^\s"']+/gi, function (match) { return safeUrl(match); })
      .replace(/((?:token|authorization|cookie|session|initdata|challenge|license)[^=:\s]*\s*[:=]\s*)[^,;\s]+/gi, "$1[redacted]")
      .slice(0, 500);
  }
  function safeError(error, depth) {
    if (!error) return { name: "UnknownError", message: "No error detail" };
    depth = depth || 0;
    var out = {};
    if (typeof error.name === "string") out.name = safeText(error.name);
    if (typeof error.message === "string") out.message = safeText(error.message);
    ["code", "category", "severity"].forEach(function (key) {
      if (typeof error[key] === "number" || typeof error[key] === "string") out[key] = error[key];
    });
    var data = error.data;
    if (Array.isArray(data) && depth < 2) {
      if (Number(error.code) === 1006 || Number(error.code) === 1007) {
        var cause = data[0];
        if (cause && typeof cause === "object") out.cause = safeError(cause, depth + 1);
        else if (typeof cause === "string") out.cause = { message: safeText(cause) };
      } else if (Number(error.code) === 6007) {
        var networkError = data[0];
        if (networkError && typeof networkError === "object") out.networkError = safeError(networkError, depth + 1);
      } else if (Number(error.code) === 1001) {
        if (typeof data[1] === "number") out.httpStatus = data[1];
        if (typeof data[4] === "number" || typeof data[4] === "string") out.requestType = data[4];
      } else if (Number(error.code) === 1002 || Number(error.code) === 1003) {
        if (typeof data[2] === "number" || typeof data[2] === "string") out.requestType = data[2];
        if (Number(error.code) === 1002 && data[1] && typeof data[1] === "object") out.cause = safeError(data[1], depth + 1);
      }
    }
    return out;
  }
  function isLicenseDownloadEvent(event, licenseType) {
    return !!event && (event.requestType === licenseType || (event.request && event.request.type === licenseType));
  }
  function readSelectedKeySystem(playerInstance) {
    if (!playerInstance || typeof playerInstance.keySystem !== "function") return { available: false, value: "" };
    try {
      var value = playerInstance.keySystem();
      return { available: true, value: typeof value === "string" ? value : "" };
    } catch (ignore) { return { available: false, value: "" }; }
  }
  function appendEvent(label, detail) {
    var line = "[" + timestamp() + "] " + label + (detail ? " · " + detail : "");
    eventLog.textContent = eventLog.textContent === "Zatím bez událostí." ? line : eventLog.textContent + "\n" + line;
    eventLog.scrollTop = eventLog.scrollHeight;
  }
  function stateLabel(state) {
    return ({ running: "probíhá", ok: "ověřeno", warn: "neprůkazné", bad: "chyba" })[state] || state;
  }
  function normalizeShakaVersion(value) {
    if (typeof value !== "string" || value.length === 0) return null;
    return value.replace(/^[vV]/, "");
  }
  function setStep(id, label, state, detail, force) {
    if (!force && activeRun && activeRun.fatal) return;
    var item = stepElements[id];
    if (!item) {
      item = document.createElement("li");
      item.setAttribute("data-step", id);
      stepList.appendChild(item);
      stepElements[id] = item;
    }
    item.className = state;
    item.textContent = label + " — " + stateLabel(state) + (detail ? " · " + detail : "");
  }
  function isCurrent(token) { return !!activeRun && token === runId && activeRun.token === token && !activeRun.cancelled && !activeRun.fatal; }
  function resetReport() {
    activeRun = null;
    stepList.textContent = "";
    stepElements = {};
    eventLog.textContent = "Zatím bez událostí.";
    clearPlaybackObserved = false;
    playButton.disabled = true;
    playButton.textContent = "Přehrát";
    drmButton.disabled = true;
    stopButton.disabled = true;
    video.pause();
    video.removeAttribute("src");
    video.load();
  }
  function errorText(error) {
    try { return JSON.stringify(safeError(error)); }
    catch (ignore) { return "{\"name\":\"UnknownError\",\"message\":\"Error could not be safely summarized\"}"; }
  }
  function loadShaka() {
    if (window.shaka && window.shaka.Player) return Promise.resolve(window.shaka);
    if (scriptPromise) return scriptPromise;
    scriptPromise = new Promise(function (resolve, reject) {
      var script = document.createElement("script");
      script.src = SHAKA_URL;
      script.async = true;
      script.crossOrigin = "anonymous";
      script.referrerPolicy = "no-referrer";
      script.onload = function () {
        if (window.shaka && window.shaka.Player) resolve(window.shaka);
        else {
          scriptPromise = null;
          reject(new Error("Načtený soubor neobsahuje shaka.Player."));
        }
      };
      script.onerror = function () {
        scriptPromise = null;
        reject(new Error("Shaka Player se nepodařilo načíst z připnutého HTTPS balíčku."));
      };
      document.head.appendChild(script);
    });
    return scriptPromise;
  }
  function fatalFailure(token, phaseAtFailure, error) {
    if (!activeRun || token !== runId || activeRun.token !== token || activeRun.cancelled || activeRun.fatal) return;
    activeRun.fatal = true;
    var nestedError = error && error.code === 6007 && error.data && error.data[0];
    activeRun.failurePhase = nestedError && nestedError.code === 1006
      ? "Shaka request filter (error 1006; konkrétní filter nelze z této události určit)"
      : (nestedError && nestedError.code === 1003
        ? "Síťový timeout licence (Shaka error 1003)"
        : (nestedError && nestedError.code === 1002
          ? "Síťový požadavek licence (Shaka error 1002)"
          : (phaseAtFailure || activeRun.phase)));
    var message = errorText(error);
    setStep(activeRun.kind + "-fatal", "Fatální chyba · fáze: " + activeRun.failurePhase, "bad", message, true);
    if (activeRun.kind === "drm") {
      if (!activeRun.licenseRequestPrepared) {
        setStep("license-challenge", "Příprava a předání license requestu", "warn", "Request filter nebyl vyvolán; chyba nastala před přípravou license requestu.", true);
        setStep("license-response", "HTTP odpověď licenčního serveru", "warn", "Na licenční server nebyl potvrzen odchozí požadavek.", true);
      } else if (activeRun.licenseTransportFailure) {
        setStep("license-challenge", "Příprava a předání license requestu", "warn", "Request filter skončil; z událostí nelze dokázat, zda požadavek opustil prohlížeč.", true);
      } else if (!activeRun.licenseHttpResponseObserved) {
        var nestedCode = error && error.code === 6007 && error.data && error.data[0] && error.data[0].code;
        var challengeDetail = nestedCode === 1006
          ? "Shaka request filter selhal (REQUEST_FILTER_ERROR); nelze tvrdit, že request opustil aplikaci. "
          : "Request filter skončil, ale HTTP odpověď nebyla potvrzena; skutečné opuštění prohlížeče není prokázáno. ";
        setStep("license-challenge", "Příprava a předání license requestu", "warn", challengeDetail, true);
        if (!stepElements["license-response"] || stepElements["license-response"].className !== "bad") {
          setStep("license-response", "HTTP odpověď licenčního serveru", "warn", "Shaka nedostal potvrzenou HTTP odpověď; příčina může být před nebo během přenosu. " + message, true);
        }
      } else if (activeRun.licenseHttpStatus !== null && activeRun.licenseHttpStatus >= 400) {
        setStep("license-accepted", "Přijetí licence Widevine CDM", "warn", "CDM nebylo předáno úspěšné tělo licence; HTTP odpověď selhala.", true);
      } else if (!activeRun.licenseResponsePassedShakaFilter) {
        setStep("license-response", "HTTP odpověď licenčního serveru", "warn", "Hlavičky dorazily, ale response filter nepotvrdil úspěšnou odpověď pro Shaka.", true);
        setStep("license-accepted", "Přijetí licence Widevine CDM", "warn", "CDM přijetí nebylo potvrzeno.", true);
      } else if (!activeRun.licenseAccepted) {
        setStep("license-response", "HTTP odpověď licenčního serveru", "ok", "Odpověď prošla Shaka response filterem; obsah licence se nezaznamenává.", true);
        if (error && error.code === 6008) {
          setStep("license-accepted", "Přijetí licence Widevine CDM", "bad", "Shaka 6008 LICENSE_RESPONSE_REJECTED: CDM odmítlo odpověď licence. " + message, true);
        } else {
          setStep("license-accepted", "Přijetí licence Widevine CDM", "warn", "CDM přijetí nebylo potvrzeno. Nebyla zachycena chyba Shaka 6008; selhala jiná fáze diagnostiky. " + message, true);
        }
      }
    }
    appendEvent("fatální chyba · " + activeRun.failurePhase, message);
    setStatus("Test skončil fatální chybou ve fázi „" + activeRun.failurePhase + "“. Stav chyby už další události nezmění.");
    playButton.disabled = true;
    drmButton.disabled = true;
    running = false;
    startButton.disabled = false;
    video.pause();
    var failedPlayer = player;
    player = null;
    if (failedPlayer) {
      Promise.resolve().then(function () { return failedPlayer.destroy(); }).catch(function (cleanupError) {
        appendEvent("cleanup after fatal error", errorText(cleanupError));
      });
    }
  }
  function configurePlayerEvents(instance, token, kind) {
    ["loading", "loaded", "buffering"].forEach(function (eventName) {
      instance.addEventListener(eventName, function (event) {
        if (!isCurrent(token)) return;
        appendEvent("Shaka " + eventName, eventName === "buffering" ? String(!!event.buffering) : kind);
      });
    });
    instance.addEventListener("error", function (event) {
      if (!isCurrent(token)) return;
      var error = event && event.detail ? event.detail : event;
      var critical = !!(window.shaka && window.shaka.util && window.shaka.util.Error &&
        window.shaka.util.Error.Severity && error.severity === window.shaka.util.Error.Severity.CRITICAL);
      appendEvent("Shaka error", errorText(error));
      if (critical) fatalFailure(token, activeRun.phase, error);
      else setStep(kind + "-nonfatal", "Nefatální chyba Shaka Player", "warn", errorText(error));
    });
    instance.addEventListener("manifestparsed", function () {
      if (!isCurrent(token)) return;
      setStep(kind + "-manifest", "Načtení a parsování manifestu", "ok", kind === "clear" ? CLEAR_MANIFEST : DRM_MANIFEST);
      if (kind === "drm" && !activeRun.licenseRequestPrepared) activeRun.phase = "Výběr Widevine key systemu";
      appendEvent("manifestparsed", kind);
    });
    instance.addEventListener("drmsessionupdate", function () {
      if (!isCurrent(token)) return;
      activeRun.licenseAccepted = true;
      activeRun.phase = "Přijetí licence CDM";
      setStep("license-accepted", "Přijetí licence Widevine CDM", "ok", "Shaka událost drmsessionupdate; CDM přijalo odpověď licence.");
      appendEvent("drmsessionupdate", "CDM přijalo odpověď licence");
      playButton.disabled = false;
      setStatus("Widevine licence byla přijata CDM. Stiskni Přehrát a ověř obraz.");
    });
    instance.addEventListener("downloadheadersreceived", function (event) {
      if (!isCurrent(token) || !isLicenseDownloadEvent(event, window.shaka.net.NetworkingEngine.RequestType.LICENSE)) return;
      activeRun.licenseHeadersReceived = true;
      activeRun.licenseHttpResponseObserved = true;
      activeRun.licenseHeadersAt = timestamp();
      var headers = event.headers || {};
      var contentType = "not exposed";
      Object.keys(headers).some(function (key) {
        if (key.toLowerCase() === "content-type") { contentType = safeText(headers[key]); return true; }
        return false;
      });
      appendEvent("license response headers", "time=" + activeRun.licenseHeadersAt + "; elapsed-ms=" + elapsedMs(activeRun.licenseRequestStartedMs) + "; content-type=" + contentType + "; HTTP status not exposed by this Shaka event");
    });
    instance.addEventListener("downloadcompleted", function (event) {
      if (!isCurrent(token) || !isLicenseDownloadEvent(event, window.shaka.net.NetworkingEngine.RequestType.LICENSE)) return;
      var response = event.response || {};
      activeRun.licenseTransferCompleted = true;
      activeRun.licenseHttpResponseObserved = true;
      activeRun.licenseHttpStatus = typeof response.status === "number" ? response.status : null;
      var contentType = "not exposed";
      var headers = response.headers || {};
      Object.keys(headers).some(function (key) {
        if (key.toLowerCase() === "content-type") { contentType = safeText(headers[key]); return true; }
        return false;
      });
      appendEvent("license HTTP transfer completed", "time=" + timestamp() + "; elapsed-ms=" + elapsedMs(activeRun.licenseRequestStartedMs) + "; status=" + (activeRun.licenseHttpStatus === null ? "not exposed" : activeRun.licenseHttpStatus) + "; content-type=" + contentType + "; bytes=" + bytesLength(response.data) + "; body not recorded");
    });
    instance.addEventListener("downloadfailed", function (event) {
      var licenseType = window.shaka.net.NetworkingEngine.RequestType.LICENSE;
      if (!isCurrent(token) || !isLicenseDownloadEvent(event, licenseType)) return;
      var message = errorText(event.error || event);
      var statusCode = typeof event.httpResponseCode === "number" && event.httpResponseCode > 0 ? event.httpResponseCode : null;
      if (statusCode !== null) {
        activeRun.licenseHttpStatus = statusCode;
        activeRun.licenseHttpResponseObserved = true;
        setStep("license-response", "HTTP odpověď licenčního serveru", "bad", "HTTP " + statusCode + "; odpověď dorazila, ale Shaka ji odmítl jako úspěšnou licenci.");
      } else {
        activeRun.licenseTransportFailure = true;
        setStep("license-response", "HTTP odpověď licenčního serveru", "warn", "HTTP status nebyl zpřístupněn. Shaka error: " + message + ". Síťová příčina může zůstat neprůhledná (např. CORS, DNS nebo TLS).");
      }
      setStep("license-challenge", "Příprava a předání license requestu", "warn", "Request filter skončil; skutečné opuštění prohlížeče nelze z této události dokázat.");
      appendEvent("license downloadfailed", "time=" + timestamp() + "; elapsed-ms=" + elapsedMs(activeRun.licenseRequestStartedMs) + "; http=" + (statusCode === null ? "unavailable" : statusCode) + "; error=" + message);
    });
  }
  function configureLicenseObservation(instance, token) {
    var engine = instance.getNetworkingEngine();
    if (!engine) throw new Error("Shaka Player neposkytl NetworkingEngine.");
    var licenseType = window.shaka.net.NetworkingEngine.RequestType.LICENSE;
    engine.registerRequestFilter(function (type, request) {
      if (!isCurrent(token) || type !== licenseType) return;
      try {
        activeRun.licenseRequestPrepared = true;
        activeRun.licenseRequestAt = timestamp();
        activeRun.licenseRequestStartedMs = Date.now();
        activeRun.phase = "Příprava license requestu v Shaka NetworkingEngine";
        var method = safeText(request && request.method || "unknown");
        var target = request && request.uris && request.uris.length ? safeUrl(request.uris[0]) : "URL unavailable";
        var selected = readSelectedKeySystem(instance);
        setStep("widevine-system", "Nalezení Widevine key system", selected.available && selected.value === "com.widevine.alpha" ? "ok" : "warn", selected.available && selected.value ? selected.value : "Veřejná metoda keySystem() není dostupná nebo zatím nevrátila hodnotu; výsledek je neprůkazný.");
        setStep("license-challenge", "Příprava a předání license requestu", "warn", "Request filter byl vyvolán; odeslání přes síť zatím není potvrzeno. čas=" + activeRun.licenseRequestAt + "; metoda=" + method + "; cíl=" + target + "; challenge bytes=" + bytesLength(request && request.body) + "; payload se neukládá.");
        setStep("license-response", "HTTP odpověď licenčního serveru", "running", "Shaka připravil request; čeká se na síťovou událost.");
        appendEvent("license request filter", "time=" + activeRun.licenseRequestAt + "; method=" + method + "; target=" + target + "; challenge bytes=" + bytesLength(request && request.body) + "; payload nezaznamenán");
      } catch (observerError) {
        try { appendEvent("request observer error (ignored)", errorText(observerError)); } catch (ignore) { /* Never block the license request on diagnostics. */ }
      }
    });
    engine.registerResponseFilter(function (type, response) {
      if (!isCurrent(token) || type !== licenseType) return;
      try {
        activeRun.licenseHttpResponseObserved = true;
        activeRun.licenseResponsePassedShakaFilter = true;
        activeRun.licenseResponseAt = timestamp();
        activeRun.licenseHttpStatus = typeof response.status === "number" ? response.status : null;
        activeRun.phase = "Přijetí licence CDM";
        setStep("license-challenge", "Odeslání license challenge", "ok", "Síťová odpověď dorazila do Shaka response filteru; přesný okamžik odeslání browserem není vystaven.");
        setStep("license-response", "HTTP odpověď licenčního serveru", "ok", "Úspěšná odpověď prošla response filterem v čase " + activeRun.licenseResponseAt + "; HTTP " + (activeRun.licenseHttpStatus === null ? "status nedostupný" : activeRun.licenseHttpStatus) + "; bytes=" + bytesLength(response.data) + ". Obsah odpovědi se nezaznamenává.");
        appendEvent("license response filter", "time=" + activeRun.licenseResponseAt + "; elapsed-ms=" + elapsedMs(activeRun.licenseRequestStartedMs) + "; http=" + (activeRun.licenseHttpStatus === null ? "unavailable" : activeRun.licenseHttpStatus) + "; response bytes=" + bytesLength(response.data) + "; payload nezaznamenán");
      } catch (observerError) {
        try { appendEvent("response observer error (ignored)", errorText(observerError)); } catch (ignore) { /* Never block response processing on diagnostics. */ }
      }
    });
  }
  async function destroyPlayer() {
    var old = player;
    player = null;
    if (old) {
      try { await old.destroy(); }
      catch (error) { appendEvent("destroy error", errorText(error)); }
    }
  }
  async function createPlayer(token, kind) {
    var setup = (async function () {
      await destroyPlayer();
      if (!isCurrent(token)) throw new Error("Test byl zastaven.");
      activeRun.phase = "Připojení přehrávače";
      var instance = new window.shaka.Player();
      player = instance;
      await instance.attach(video);
      if (!isCurrent(token)) throw new Error("Test byl zastaven.");
      configurePlayerEvents(instance, token, kind);
      configureLicenseObservation(instance, token);
      var retry = { maxAttempts: 1, timeout: 20000 };
      instance.configure({ manifest: { retryParameters: retry }, streaming: { retryParameters: retry } });
      if (kind === "drm") {
        instance.configure({ drm: { retryParameters: retry, servers: { "com.widevine.alpha": LICENSE_SERVER } } });
      }
      return instance;
    }());
    playerSetupPromise = setup;
    try { return await setup; }
    finally { if (playerSetupPromise === setup) playerSetupPromise = null; }
  }
  function bindVideoListenersOnce() {
    if (videoListenersBound) return;
    videoListenersBound = true;
    video.addEventListener("play", function () {
      if (!activeRun || !isCurrent(activeRun.token)) return;
      playButton.textContent = "Pozastavit";
      setStep(activeRun.kind + "-play-start", "Zahájení přehrávání", "ok", "HTMLVideoElement přijal příkaz Play.");
      appendEvent("video play", activeRun.kind);
    });
    video.addEventListener("playing", function () {
      if (!activeRun || !isCurrent(activeRun.token)) return;
      setStep(activeRun.kind + "-playing", "Přehrávání běží", "ok", "HTMLVideoElement událost playing.");
      appendEvent("video playing", activeRun.kind);
      setStatus(activeRun.kind === "clear" ? "Nechráněné video se přehrává. Po ověření obrazu lze spustit Widevine test." : "Widevine video se přehrává.");
    });
    video.addEventListener("pause", function () {
      if (activeRun && isCurrent(activeRun.token)) playButton.textContent = "Přehrát";
    });
    video.addEventListener("timeupdate", function () {
      if (!activeRun || !isCurrent(activeRun.token) || video.currentTime <= 0 || !video.videoWidth || !video.videoHeight) return;
      var detail = video.videoWidth + "×" + video.videoHeight + ", čas=" + video.currentTime.toFixed(1) + " s";
      setStep(activeRun.kind + "-actual-video", "Skutečné přehrávání videa", "ok", detail);
      if (activeRun.kind === "clear") {
        clearPlaybackObserved = true;
        drmButton.disabled = false;
      }
      appendEvent("video frame progress", detail);
    });
    video.addEventListener("waiting", function () {
      if (activeRun && isCurrent(activeRun.token)) appendEvent("video waiting", "buffering");
    });
    video.addEventListener("error", function () {
      if (!activeRun || !isCurrent(activeRun.token) || !video.error) return;
      var message = "HTMLMediaElement error code=" + video.error.code + (video.error.message ? " · " + video.error.message : "");
      fatalFailure(activeRun.token, activeRun.phase + " / HTML5 video", new Error(message));
    });
  }
  async function startClearTest() {
    if (running) return;
    var token = ++runId;
    activeRun = { token: token, kind: "clear", phase: "Načtení Shaka Player", fatal: false, cancelled: false };
    running = true;
    stage = "clear";
    panel.hidden = false;
    document.getElementById("report-mode").hidden = true;
    document.getElementById("results").hidden = false;
    resetReport();
    activeRun = { token: token, kind: "clear", phase: "Načtení Shaka Player", fatal: false, cancelled: false };
    startButton.disabled = true;
    stopButton.disabled = false;
    setStatus("Načítám připnutou verzi Shaka Player a nechráněný manifest.");
    setStep("shaka", "Načtení Shaka Player " + SHAKA_VERSION, "running");
    panel.scrollIntoView({ block: "start" });
    try {
      var shaka = await loadShaka();
      if (!isCurrent(token)) return;
      var actualVersion = shaka.Player.version;
      var actualVersionDisplay = typeof actualVersion === "string" && actualVersion.length > 0 ? actualVersion : "verze neuvedena";
      var normalizedActualVersion = normalizeShakaVersion(actualVersion);
      var normalizedExpectedVersion = normalizeShakaVersion(SHAKA_VERSION);
      var versionMatches = normalizedActualVersion !== null && normalizedActualVersion === normalizedExpectedVersion;
      var versionDetail = "Načtená verze: " + actualVersionDisplay + "; očekávaná verze: " + SHAKA_VERSION + ".";
      setStep("shaka", "Načtení Shaka Player " + SHAKA_VERSION, versionMatches ? "ok" : "bad", versionDetail);
      if (!versionMatches) throw new Error("Verze Shaka Player se neshoduje. " + versionDetail);
      activeRun.phase = "Kontrola podpory browseru";
      shaka.polyfill.installAll();
      var supported = shaka.Player.isBrowserSupported();
      setStep("browser-support", "Podpora browseru v Shaka Player", supported ? "ok" : "bad", "Player.isBrowserSupported() = " + supported);
      if (!supported) throw new Error("Shaka Player.isBrowserSupported() vrátil false.");
      activeRun.phase = "Předběžná MSE MIME/codec kontrola";
      var mseAvailable = !!window.MediaSource && typeof window.MediaSource.isTypeSupported === "function";
      var mseType = 'video/mp4; codecs="avc1.4D401F"';
      var mseSupported = mseAvailable && window.MediaSource.isTypeSupported(mseType);
      setStep("mse", "Předběžná MSE MIME/codec kontrola", "warn", mseAvailable ? "MediaSource.isTypeSupported(" + mseType + ") = " + mseSupported + "; nejde o potvrzení podpory skutečného streamu." : "MediaSource API chybí; tato předběžná kontrola není dostupná.");
      bindVideoListenersOnce();
      var instance = await createPlayer(token, "clear");
      if (!isCurrent(token)) return;
      activeRun.phase = "Načtení nechráněného DASH manifestu";
      await instance.load(CLEAR_MANIFEST);
      if (!isCurrent(token)) return;
      var mediaSourceActive = /^blob:/i.test(video.currentSrc || video.src || "");
      setStep("mse-actual", "MSE při načtení streamu", mediaSourceActive ? "ok" : "warn", mediaSourceActive ? "Přehrávač připojil MediaSource přes blob URL." : "Manifest se načetl, ale blob MediaSource URL nebyla potvrzena.");
      setStep("clear-manifest", "Načtení a parsování nechráněného DASH manifestu", "ok", CLEAR_MANIFEST);
      setStatus("Nechráněný manifest je připraven. Stiskni Přehrát na obrazovce nebo použij ovladač.");
      playButton.disabled = false;
      running = false;
    } catch (error) {
      if (isCurrent(token)) fatalFailure(token, activeRun.phase, error);
    } finally {
      if (token === runId && activeRun && activeRun.token === token && !activeRun.cancelled) {
        running = false;
        stopButton.disabled = false;
      }
    }
  }
  async function startWidevineTest() {
    if (running || !clearPlaybackObserved) return;
    var token = ++runId;
    activeRun = { token: token, kind: "drm", phase: "Načtení Widevine manifestu a výběr key systemu", fatal: false, cancelled: false, licenseRequestPrepared: false, licenseHttpResponseObserved: false, licenseResponsePassedShakaFilter: false, licenseTransportFailure: false, licenseHttpStatus: null, licenseAccepted: false };
    running = true;
    stage = "drm";
    drmButton.disabled = true;
    playButton.disabled = true;
    stopButton.disabled = false;
    setStatus("Načítám Widevine manifest. License challenge odejde pouze po požadavku EME/Shaka.");
    video.pause();
    playButton.textContent = "Přehrát";
    setStep("widevine-system", "Nalezení Widevine key system", "running", "Probíhá načtení manifestu a EME vyjednání.");
    setStep("license-challenge", "Odeslání license challenge", "warn", "Zatím nebyl vytvořen ani předán žádný LICENSE požadavek.");
    setStep("license-response", "HTTP odpověď licenčního serveru", "warn", "Čeká se na skutečný LICENSE požadavek.");
    setStep("license-accepted", "Přijetí licence Widevine CDM", "warn", "Čeká se na odpověď a potvrzení CDM.");
    try {
      bindVideoListenersOnce();
      var instance = await createPlayer(token, "drm");
      if (!isCurrent(token)) return;
      activeRun.phase = "Načtení Widevine manifestu";
      await instance.load(DRM_MANIFEST);
      if (!isCurrent(token)) return;
      var selectedKeySystem = readSelectedKeySystem(instance);
      var keySystemDetail = selectedKeySystem.available && selectedKeySystem.value
        ? selectedKeySystem.value
        : "Veřejná metoda keySystem() není dostupná nebo zatím nevrátila hodnotu; výsledek je neprůkazný.";
      setStep("widevine-system", "Nalezení Widevine key system", selectedKeySystem.available && selectedKeySystem.value === "com.widevine.alpha" ? "ok" : "warn", keySystemDetail);
      activeRun.phase = "Čekání na potvrzení licence CDM";
      setStep("drm-manifest", "Načtení a parsování Widevine DASH manifestu", "ok", DRM_MANIFEST);
      var mediaSourceActive = /^blob:/i.test(video.currentSrc || video.src || "");
      setStep("drm-mse", "MSE při načtení chráněného streamu", mediaSourceActive ? "ok" : "warn", mediaSourceActive ? "Přehrávač připojil MediaSource přes blob URL." : "Blob MediaSource URL nebyla potvrzena.");
      if (!activeRun.licenseAccepted) {
        setStatus("Manifest je načten. Přehrávání zůstává uzamčeno do potvrzení licence událostí drmsessionupdate.");
      }
    } catch (error) {
      if (isCurrent(token)) {
        if (!activeRun.licenseRequestPrepared) {
          setStep("license-challenge", "Odeslání license challenge", "warn", "Challenge nebyl předán NetworkingEngine; chyba nastala při manifestu nebo výběru key systemu.");
          setStep("license-response", "HTTP odpověď licenčního serveru", "warn", "Požadavek na licenci nebyl zahájen.");
        }
        var selected = readSelectedKeySystem(player);
        if (!selected.available || !selected.value) setStep("widevine-system", "Nalezení Widevine key system", "warn", "Výběr key systemu se nepodařilo spolehlivě zjistit; toto není samo o sobě chyba Widevine.");
        fatalFailure(token, activeRun.phase, error);
      }
    } finally {
      if (token === runId && activeRun && activeRun.token === token && !activeRun.cancelled) {
        running = false;
        stopButton.disabled = false;
      }
    }
  }
  async function togglePlayback() {
    if (!player || !activeRun || activeRun.fatal || (activeRun.kind === "drm" && !activeRun.licenseAccepted)) return;
    if (video.paused) {
      try {
        await video.play();
        if (!activeRun.fatal) setStatus("Play požadavek přijat. Čekám na skutečný postup obrazu.");
      } catch (error) {
        if (activeRun) fatalFailure(activeRun.token, activeRun.phase + " / spuštění videa", error);
      }
    } else {
      video.pause();
      setStatus("Video pozastaveno.");
    }
  }
  async function stopTest() {
    if (!activeRun && !player && !running) return;
    var oldRun = activeRun;
    runId += 1;
    if (oldRun) oldRun.cancelled = true;
    activeRun = null;
    running = false;
    video.pause();
    setStatus("Zastavuji test a ruším aktivní přehrávač.");
    setStep("stopped", "Zastavení testu", "warn", "Vyžádáno uživatelem; žádný automatický restart.", true);
    appendEvent("stop requested", "player.destroy()");
    if (playerSetupPromise) {
      try { await playerSetupPromise; } catch (ignore) { /* Stop owns cleanup after interrupted setup. */ }
    }
    await destroyPlayer();
    video.removeAttribute("src");
    video.load();
    playButton.disabled = true;
    drmButton.disabled = true;
    playButton.textContent = "Přehrát";
    stopButton.disabled = true;
    startButton.disabled = false;
    setStatus("Test zastaven uživatelem.");
  }

  bindVideoListenersOnce();
  startButton.addEventListener("click", startClearTest);
  playButton.addEventListener("click", togglePlayback);
  drmButton.addEventListener("click", startWidevineTest);
  stopButton.addEventListener("click", stopTest);
}());
