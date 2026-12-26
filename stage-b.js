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
  function setStatus(message) { status.textContent = message; }
  function bytesLength(data) {
    if (!data) return 0;
    if (typeof data.byteLength === "number") return data.byteLength;
    if (typeof data.length === "number") return data.length;
    return 0;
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
    if (!error) return "Neznámá chyba.";
    var parts = [];
    if (error.name) parts.push(String(error.name));
    if (error.code !== undefined) parts.push("code=" + String(error.code));
    if (error.category !== undefined) parts.push("category=" + String(error.category));
    if (error.severity !== undefined) parts.push("severity=" + String(error.severity));
    if (error.message) parts.push(String(error.message));
    if (error.data && error.data.length) {
      var safeData = Array.prototype.map.call(error.data, function (value) {
        return value instanceof ArrayBuffer || (window.ArrayBuffer && window.ArrayBuffer.isView(value))
          ? "[binární payload vynechán]" : value;
      });
      parts.push("data=" + JSON.stringify(safeData));
    }
    return parts.join(" · ") || String(error);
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
    activeRun.failurePhase = phaseAtFailure || activeRun.phase;
    var message = errorText(error);
    setStep(activeRun.kind + "-fatal", "Fatální chyba · fáze: " + activeRun.failurePhase, "bad", message, true);
    if (activeRun.kind === "drm") {
      if (!activeRun.licenseRequestStarted) {
        setStep("license-challenge", "Odeslání license challenge", "warn", "Požadavek nebyl předán Shaka NetworkingEngine; chyba nastala dříve.", true);
        setStep("license-response", "HTTP odpověď licenčního serveru", "warn", "Na licenční server nebyl potvrzen odchozí požadavek.", true);
      } else if (!activeRun.licenseResponseReceived) {
        setStep("license-challenge", "Odeslání license challenge", "warn", "Požadavek byl předán Shaka NetworkingEngine, ale úspěšná odpověď nebyla potvrzena.", true);
        if (!stepElements["license-response"] || stepElements["license-response"].className !== "bad") {
          setStep("license-response", "HTTP odpověď licenčního serveru", "bad", "Server nevrátil úspěšnou odpověď do ukončení požadavku. " + message, true);
        }
      } else if (!activeRun.licenseAccepted) {
        setStep("license-response", "HTTP odpověď licenčního serveru", "ok", "Odpověď byla přijata; obsah licence se nezaznamenává.", true);
        setStep("license-accepted", "Přijetí licence Widevine CDM", "bad", "CDM licenci odmítlo nebo nepotvrdilo. " + message, true);
      }
    }
    appendEvent("fatální chyba · " + activeRun.failurePhase, message);
    setStatus("Test skončil fatální chybou ve fázi „" + activeRun.failurePhase + "“. Stav chyby už další události nezmění.");
    playButton.disabled = true;
    drmButton.disabled = true;
    running = false;
    startButton.disabled = false;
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
      if (kind === "drm" && !activeRun.licenseRequestStarted) activeRun.phase = "Výběr Widevine key systemu";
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
    instance.addEventListener("downloadfailed", function (event) {
      if (!isCurrent(token) || !event || !event.request) return;
      var licenseType = window.shaka.net.NetworkingEngine.RequestType.LICENSE;
      if (event.request.type !== licenseType) return;
      var message = errorText(event.error || event);
      if (!activeRun.licenseResponseReceived) {
        var failure = event.error || event;
        var statusCode = event.response && event.response.status;
        if (!statusCode && failure.data && failure.data.length) {
          failure.data.some(function (value) {
            if (typeof value === "number" && value >= 100 && value <= 599) { statusCode = value; return true; }
            return false;
          });
        }
        var responseDetail = statusCode
          ? "Server vrátil HTTP " + statusCode + "; Shaka nepřijal úspěšnou licenci. "
          : "Do ukončení požadavku nebyla potvrzena HTTP odpověď serveru (síťová chyba nebo timeout). ";
        setStep("license-challenge", "Odeslání license challenge", "warn", "Shaka zahájil LICENSE požadavek, ale dokončení přenosu nebylo potvrzeno.");
        setStep("license-response", "HTTP odpověď licenčního serveru", "bad", responseDetail + message);
      }
      appendEvent("license downloadfailed", message);
    });
  }
  function configureLicenseObservation(instance, token) {
    var engine = instance.getNetworkingEngine();
    if (!engine) throw new Error("Shaka Player neposkytl NetworkingEngine.");
    var licenseType = window.shaka.net.NetworkingEngine.RequestType.LICENSE;
    engine.registerRequestFilter(function (type, request) {
      if (!isCurrent(token) || type !== licenseType) return;
      activeRun.licenseRequestStarted = true;
      activeRun.phase = "Odeslání license challenge";
      var keySystem = instance.getKeySystem();
      setStep("widevine-system", "Nalezení Widevine key system", keySystem === "com.widevine.alpha" ? "ok" : "warn", keySystem || "Shaka zatím nevrátil aktivní key system.");
      setStep("license-challenge", "Odeslání license challenge", "warn", "LICENSE požadavek předán Shaka NetworkingEngine; čeká se na výsledek přenosu. Challenge bytes=" + bytesLength(request.body) + ". Payload se neukládá.");
      setStep("license-response", "HTTP odpověď licenčního serveru", "running", "Čeká se na odpověď testovacího endpointu.");
      appendEvent("license request filter", "challenge bytes=" + bytesLength(request.body) + "; payload nezaznamenán");
    });
    engine.registerResponseFilter(function (type, response) {
      if (!isCurrent(token) || type !== licenseType) return;
      activeRun.licenseResponseReceived = true;
      activeRun.phase = "Přijetí licence CDM";
      setStep("license-challenge", "Odeslání license challenge", "ok", "Shaka obdržel odpověď na předaný LICENSE požadavek; payload challenge se nezaznamenává.");
      setStep("license-response", "HTTP odpověď licenčního serveru", "ok", "Odpověď přijata; bytes=" + bytesLength(response.data) + ". Obsah odpovědi se nezaznamenává.");
      appendEvent("license response filter", "response bytes=" + bytesLength(response.data) + "; payload nezaznamenán");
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
    activeRun = { token: token, kind: "drm", phase: "Načtení Widevine manifestu a výběr key systemu", fatal: false, cancelled: false, licenseRequestStarted: false, licenseResponseReceived: false, licenseAccepted: false };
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
      var keySystem = instance.getKeySystem();
      if (keySystem === "com.widevine.alpha") {
        setStep("widevine-system", "Nalezení Widevine key system", "ok", keySystem);
      } else {
        throw new Error("Očekávaný Widevine key system nebyl vybrán. Zjištěno: " + (keySystem || "žádný key system"));
      }
      activeRun.phase = "Čekání na potvrzení licence CDM";
      setStep("drm-manifest", "Načtení a parsování Widevine DASH manifestu", "ok", DRM_MANIFEST);
      var mediaSourceActive = /^blob:/i.test(video.currentSrc || video.src || "");
      setStep("drm-mse", "MSE při načtení chráněného streamu", mediaSourceActive ? "ok" : "warn", mediaSourceActive ? "Přehrávač připojil MediaSource přes blob URL." : "Blob MediaSource URL nebyla potvrzena.");
      if (!activeRun.licenseAccepted) {
        setStatus("Manifest je načten. Přehrávání zůstává uzamčeno do potvrzení licence událostí drmsessionupdate.");
      }
    } catch (error) {
      if (isCurrent(token)) {
        if (!activeRun.licenseRequestStarted) {
          setStep("license-challenge", "Odeslání license challenge", "warn", "Challenge nebyl předán NetworkingEngine; chyba nastala při manifestu nebo výběru key systemu.");
          setStep("license-response", "HTTP odpověď licenčního serveru", "warn", "Požadavek na licenci nebyl zahájen.");
        }
        if (!instanceKeySystem()) setStep("widevine-system", "Nalezení Widevine key system", "bad", "Shaka key system nevybral.");
        fatalFailure(token, activeRun.phase, error);
      }
    } finally {
      if (token === runId && activeRun && activeRun.token === token && !activeRun.cancelled) {
        running = false;
        stopButton.disabled = false;
      }
    }
  }
  function instanceKeySystem() { return player && player.getKeySystem ? player.getKeySystem() : ""; }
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
