(function () {
  "use strict";

  var APP_VERSION = "0.4.1";
  var TIMEOUT_MS = 8000;
  var results = [];
  var runStartedAt = null;
  var runFinishedAt = null;
  var progressTotal = 0;
  var reportPages = [];
  var reportPageIndex = 0;

  function now() { return new Date().toISOString(); }
  function errorInfo(error) {
    return {
      name: error && error.name ? String(error.name) : "Error",
      message: error && error.message ? String(error.message) : String(error)
    };
  }
  function safeOrigin() {
    try {
      if (window.location && typeof window.location.origin === "string") return window.location.origin;
      return new URL(document.location.href).origin;
    } catch (_) { return null; }
  }
  function addResult(group, name, status, detail, data) {
    var item = {
      group: group,
      name: name,
      status: status,
      detail: detail || "",
      data: data === undefined ? null : data,
      testedAt: now()
    };
    results.push(item);
    updateProgress();
    return item;
  }
  function updateProgress() {
    var progress = document.getElementById("run-progress");
    var status = document.getElementById("run-status");
    if (!progress || !status) return;
    progress.hidden = !document.getElementById("run-all").disabled;
    progress.max = Math.max(progressTotal, 1);
    progress.value = Math.min(results.length, progressTotal);
    if (document.getElementById("run-all").disabled) {
      status.textContent = "Dokončeno " + results.length + " / " + progressTotal + " testů.";
    }
  }
  function timeout(promise, label) {
    return new Promise(function (resolve, reject) {
      var timer = setTimeout(function () {
        var error = new Error(label + " překročil časový limit " + TIMEOUT_MS + " ms.");
        error.name = "TimeoutError";
        reject(error);
      }, TIMEOUT_MS);
      Promise.resolve(promise).then(function (value) {
        clearTimeout(timer);
        resolve(value);
      }, function (error) {
        clearTimeout(timer);
        reject(error);
      });
    });
  }
  function render() {
    var root = document.getElementById("results");
    root.textContent = "";
    var groups = [];
    results.forEach(function (item) { if (groups.indexOf(item.group) < 0) groups.push(item.group); });
    groups.forEach(function (group) {
      var section = document.createElement("section"); section.className = "group";
      var heading = document.createElement("h2"); heading.textContent = group; section.appendChild(heading);
      results.filter(function (item) { return item.group === group; }).forEach(function (item) {
        var card = document.createElement("details"); card.className = "card " + item.status;
        var summary = document.createElement("summary");
        var badge = document.createElement("span"); badge.className = "badge";
        badge.textContent = item.status === "ok"
          ? (item.group === "EME / DRM" ? "Konfigurace přijata" : "API hlásí podporu")
          : ({ bad: "Červená · nepodporováno", warn: "Žlutá · neprůkazné", na: "Šedá · nedostupné" })[item.status] || item.status;
        var label = document.createElement("span"); label.textContent = item.name;
        summary.appendChild(badge); summary.appendChild(label); card.appendChild(summary);
        var body = document.createElement("div"); body.className = "detail";
        var desc = document.createElement("p"); desc.textContent = item.detail; body.appendChild(desc);
        if (item.data !== null) {
          var pre = document.createElement("pre"); pre.textContent = JSON.stringify(item.data, null, 2); body.appendChild(pre);
        }
        card.appendChild(body); section.appendChild(card);
      });
      root.appendChild(section);
    });
    document.getElementById("log-output").textContent = results.length ? JSON.stringify(exportObject(), null, 2) : "Zatím bez výsledků.";
  }
  function environment() {
    var video = document.createElement("video");
    return {
      userAgent: navigator.userAgent || null,
      platform: navigator.platform || null,
      vendor: navigator.vendor || null,
      protocol: document.location.protocol,
      origin: safeOrigin(),
      isSecureContext: typeof window.isSecureContext === "boolean" ? window.isSecureContext : null,
      promise: typeof window.Promise === "function",
      fetch: typeof window.fetch === "function",
      mediaSource: typeof window.MediaSource !== "undefined",
      mediaKeys: typeof window.MediaKeys !== "undefined",
      requestMediaKeySystemAccess: !!navigator && typeof navigator.requestMediaKeySystemAccess === "function",
      mediaCapabilities: !!navigator && !!navigator.mediaCapabilities,
      mediaCapabilitiesDecodingInfo: !!navigator && !!navigator.mediaCapabilities && typeof navigator.mediaCapabilities.decodingInfo === "function",
      htmlVideoElement: !!video && typeof video.canPlayType === "function" && "videoWidth" in video
    };
  }
  function runEnvironment(env) {
    Object.keys(env).forEach(function (key) {
      var status = key === "userAgent" || key === "platform" || key === "vendor" || key === "protocol" || key === "origin"
        ? "warn" : (env[key] === true ? "ok" : (env[key] === false ? "bad" : "warn"));
      addResult("Prohlížeč a prostředí", key, status, "Zjištěná hodnota: " + String(env[key]) + ".", { value: env[key] });
    });
  }

  var mediaTypes = [
    { label: "AVC H.264 + AAC MP4", mime: 'video/mp4; codecs="avc1.42E01E, mp4a.40.2"' },
    { label: "AVC H.264 MP4 video", mime: 'video/mp4; codecs="avc1.42E01E"' },
    { label: "AAC MP4 audio", mime: 'audio/mp4; codecs="mp4a.40.2"' },
    { label: "HEVC hvc1 + AAC MP4", mime: 'video/mp4; codecs="hvc1.1.6.L93.B0, mp4a.40.2"' },
    { label: "HEVC hev1 + AAC MP4", mime: 'video/mp4; codecs="hev1.1.6.L93.B0, mp4a.40.2"' },
    { label: "fMP4 segment codec probe · AVC + AAC", mime: 'video/mp4; codecs="avc1.42E01E, mp4a.40.2"' }
  ];
  var hlsTypes = ["application/vnd.apple.mpegurl", "application/x-mpegURL"];

  function runMseAndCodecs() {
    var video = document.createElement("video");
    var mseAvailable = typeof window.MediaSource !== "undefined" && typeof window.MediaSource.isTypeSupported === "function";
    addResult("MSE a HTML5 video", "MediaSource.isTypeSupported API", mseAvailable ? "ok" : "na",
      mseAvailable ? "API je dostupné. Každý MIME test je uveden samostatně." : "MediaSource.isTypeSupported není dostupné.", { available: mseAvailable });

    mediaTypes.forEach(function (entry) {
      var mseResult = null;
      var mseError = null;
      if (mseAvailable) {
        try { mseResult = window.MediaSource.isTypeSupported(entry.mime); }
        catch (error) { mseError = errorInfo(error); }
      }
      addResult("MSE a HTML5 video", "MSE · " + entry.label, !mseAvailable ? "na" : (mseError ? "warn" : (mseResult ? "ok" : "bad")),
        "Pouze MediaSource.isTypeSupported() pro tento MIME typ; neověřuje přehrání.", { mime: entry.mime, apiAvailable: mseAvailable, result: mseResult, error: mseError });

      var canPlay = null;
      var videoError = null;
      if (video && typeof video.canPlayType === "function") {
        try { canPlay = video.canPlayType(entry.mime); }
        catch (error) { videoError = errorInfo(error); }
      }
      addResult("MSE a HTML5 video", "HTMLVideoElement.canPlayType · " + entry.label, !video || typeof video.canPlayType !== "function" ? "na" : (videoError ? "warn" : (canPlay ? "ok" : "bad")),
        "Samostatný návrat HTMLVideoElement.canPlayType(); výsledek se nekombinuje s MSE.", { mime: entry.mime, result: canPlay, error: videoError });
    });

    hlsTypes.forEach(function (mime) {
      var canPlay = null;
      var videoError = null;
      if (video && typeof video.canPlayType === "function") {
        try { canPlay = video.canPlayType(mime); }
        catch (error) { videoError = errorInfo(error); }
      }
      addResult("HLS · nativní HTML5 video", "HTMLVideoElement.canPlayType · " + mime, !video || typeof video.canPlayType !== "function" ? "na" : (videoError ? "warn" : (canPlay ? "ok" : "bad")),
        "HLS se zde testuje pouze jako nativní HTML5 video. Tento výsledek neznamená podporu HLS přes MSE.", { mime: mime, result: canPlay, error: videoError });
    });
  }

  var keySystems = [
    { id: "com.widevine.alpha", label: "Widevine" },
    { id: "com.microsoft.playready.recommendation", label: "PlayReady recommendation" },
    { id: "com.microsoft.playready.recommendation.3000", label: "PlayReady recommendation.3000" },
    { id: "com.microsoft.playready", label: "PlayReady legacy experiment" }
  ];
  var emeMediaTypes = [
    { label: "AVC H.264 + AAC MP4", video: 'video/mp4; codecs="avc1.42E01E"', audio: 'audio/mp4; codecs="mp4a.40.2"' },
    { label: "HEVC hvc1 + AAC MP4", video: 'video/mp4; codecs="hvc1.1.6.L93.B0"', audio: 'audio/mp4; codecs="mp4a.40.2"' },
    { label: "HEVC hev1 + AAC MP4", video: 'video/mp4; codecs="hev1.1.6.L93.B0"', audio: 'audio/mp4; codecs="mp4a.40.2"' }
  ];
  var audioType = { label: "AAC MP4 audio", audio: 'audio/mp4; codecs="mp4a.40.2"' };
  function configFor(type, mode, robustness) {
    var config = {
      initDataTypes: ["cenc"],
      distinctiveIdentifier: "optional",
      persistentState: "optional",
      sessionTypes: ["temporary"]
    };
    if (mode === "audio-only" || mode === "combined") {
      config.audioCapabilities = [{ contentType: type.audio }];
      if (robustness && robustness.audio) config.audioCapabilities[0].robustness = robustness.audio;
    }
    if (mode === "video-only" || mode === "combined") {
      config.videoCapabilities = [{ contentType: type.video }];
      if (robustness && robustness.video) config.videoCapabilities[0].robustness = robustness.video;
    }
    return config;
  }
  function buildEmeCases() {
    var cases = [];
    keySystems.forEach(function (system) {
      cases.push({ system: system, type: audioType, mode: "audio-only", label: "AAC audio-only · bez robustness", robustness: null, experimental: false });
      emeMediaTypes.forEach(function (type) {
        cases.push({ system: system, type: type, mode: "video-only", label: type.label + " · video-only · bez robustness", robustness: null, experimental: false });
        cases.push({ system: system, type: type, mode: "combined", label: type.label + " · audio+video · bez robustness", robustness: null, experimental: false });
      });

      if (system.id === "com.widevine.alpha") {
        [
          { label: "combined · software", mode: "combined", audio: "SW_SECURE_CRYPTO", video: "SW_SECURE_DECODE" },
          { label: "audio-only · software", mode: "audio-only", audio: "SW_SECURE_CRYPTO" },
          { label: "video-only · software", mode: "video-only", video: "SW_SECURE_DECODE" },
          { label: "combined · hardware", mode: "combined", audio: "HW_SECURE_CRYPTO", video: "HW_SECURE_ALL" },
          { label: "audio-only · hardware", mode: "audio-only", audio: "HW_SECURE_CRYPTO" },
          { label: "video-only · hardware", mode: "video-only", video: "HW_SECURE_ALL" }
        ].forEach(function (profile) {
          var type = profile.mode === "audio-only" ? audioType : emeMediaTypes[0];
          cases.push({ system: system, type: type, mode: profile.mode, label: type.label + " · " + profile.label + " · experimentální", robustness: { audio: profile.audio || null, video: profile.video || null }, experimental: true });
        });
      } else {
        ["2000", "3000"].forEach(function (level) {
          cases.push({ system: system, type: audioType, mode: "audio-only", label: "AAC audio-only · PlayReady robustness " + level + " · experimentální", robustness: { audio: level }, experimental: true });
          cases.push({ system: system, type: emeMediaTypes[0], mode: "video-only", label: "AVC video-only · PlayReady robustness " + level + " · experimentální", robustness: { video: level }, experimental: true });
          cases.push({ system: system, type: emeMediaTypes[0], mode: "combined", label: "AVC audio+video · video robustness " + level + ", audio bez robustness · experimentální", robustness: { video: level }, experimental: true });
        });
      }
    });
    return cases;
  }
  function classifyEmeError(error) {
    var info = errorInfo(error);
    var classification = info.name === "NotSupportedError" ? "not-supported-error"
      : (info.name === "SecurityError" ? "security-error"
        : (info.name === "TypeError" ? "type-error"
          : (info.name === "TimeoutError" ? "timeout" : "other-exception")));
    return { classification: classification, error: info };
  }
  async function runEmE(env) {
    if (!env.requestMediaKeySystemAccess) {
      addResult("EME / DRM", "navigator.requestMediaKeySystemAccess", "na", "API unavailable; žádný key system nebyl volán.", { classification: "api-unavailable", requestedConfiguration: null, acceptedConfiguration: null, error: null });
      return;
    }
    if (env.isSecureContext !== true) {
      addResult("EME / DRM", "EME testy přeskočeny · vyžadováno HTTPS", "warn", "Secure context není potvrzen. EME testy nebyly provedeny; tento výsledek není důkazem nepodpory DRM.", { classification: "insecure-context", isSecureContext: env.isSecureContext, requestedConfiguration: null, acceptedConfiguration: null, error: null });
      return;
    }
    var cases = buildEmeCases();
    for (var i = 0; i < cases.length; i += 1) {
      var test = cases[i];
      var config = configFor(test.type, test.mode, test.robustness);
      var title = test.system.label + " · " + test.label;
      document.getElementById("run-status").textContent = "EME: " + title + " · dokončeno " + results.length + " / " + progressTotal;
      try {
        var access = await timeout(navigator.requestMediaKeySystemAccess(test.system.id, [config]), "EME " + test.system.id);
        var accepted = access.getConfiguration();
        addResult("EME / DRM", title, "ok", "Konfigurace byla přijata. Přijetí key system ID ani konfigurace nepotvrzuje security level, licenci nebo přehrání.", {
          keySystem: test.system.id,
          mode: test.mode,
          experimentalRobustness: test.experimental,
          requestedConfiguration: config,
          acceptedConfiguration: accepted,
          error: null,
          classification: "configuration-accepted"
        });
      } catch (error) {
        var classified = classifyEmeError(error);
        addResult("EME / DRM", title, "warn", "Konfigurace nebyla přijata nebo test skončil chybou. Jde o výsledek této konkrétní konfigurace; nelze z něj samotného vyvodit nepřítomnost DRM.", {
          keySystem: test.system.id,
          mode: test.mode,
          experimentalRobustness: test.experimental,
          requestedConfiguration: config,
          acceptedConfiguration: null,
          error: classified.error,
          classification: classified.classification
        });
        }
    }
  }
  async function runMediaCapabilities() {
    if (!navigator.mediaCapabilities || typeof navigator.mediaCapabilities.decodingInfo !== "function") {
      addResult("MediaCapabilities", "navigator.mediaCapabilities.decodingInfo", "na", "API unavailable; decodingInfo nebylo voláno.", { classification: "api-unavailable" });
      return;
    }
    var codecs = [
      { name: "H.264 + AAC", video: 'video/mp4; codecs="avc1.42E01E"' },
      { name: "HEVC hvc1 + AAC", video: 'video/mp4; codecs="hvc1.1.6.L93.B0"' },
      { name: "HEVC hev1 + AAC", video: 'video/mp4; codecs="hev1.1.6.L93.B0"' }
    ];
    var dimensions = [{ width: 1920, height: 1080 }, { width: 3840, height: 2160 }];
    var rates = [30, 60];
    for (var c = 0; c < codecs.length; c += 1) {
      for (var d = 0; d < dimensions.length; d += 1) {
        for (var f = 0; f < rates.length; f += 1) {
          var spec = codecs[c], size = dimensions[d], rate = rates[f];
          var config = { type: "media-source", video: { contentType: spec.video, width: size.width, height: size.height, bitrate: size.width === 3840 ? 18000000 : 8000000, framerate: rate }, audio: { contentType: 'audio/mp4; codecs="mp4a.40.2"', channels: "2", bitrate: 192000, samplerate: 48000 } };
          try {
            var info = await timeout(navigator.mediaCapabilities.decodingInfo(config), "MediaCapabilities decodingInfo");
            addResult("MediaCapabilities", spec.name + " · " + size.width + "×" + size.height + " · " + rate + " fps", info.supported ? (info.smooth && info.powerEfficient ? "ok" : "warn") : "bad", "Dekódovací schopnost API; nejde o DRM ani skutečné přehrání.", { configuration: config, supported: info.supported, smooth: info.smooth, powerEfficient: info.powerEfficient, error: null });
          } catch (error) {
            addResult("MediaCapabilities", spec.name + " · " + size.width + "×" + size.height + " · " + rate + " fps", "warn", "Volání selhalo; chyba sama o sobě neznamená nepodporovaný kodek.", { configuration: config, supported: null, smooth: null, powerEfficient: null, error: errorInfo(error) });
          }
        }
      }
    }
  }
  function reportStatusLabel(item) {
    if (item.data && item.data.classification === "configuration-accepted") return "Konfigurace přijata";
    return ({ ok: "API hlásí podporu", bad: "API hlásí nepodporu", warn: "Varování · výsledek není průkazný", na: "Nedostupné / netestováno" })[item.status] || String(item.status);
  }
  function reportRobustness(configuration) {
    if (!configuration) return "Neuvedena";
    var parts = [];
    ["audioCapabilities", "videoCapabilities"].forEach(function (key) {
      var cap = configuration[key] && configuration[key][0];
      if (cap) parts.push((key === "audioCapabilities" ? "audio: " : "video: ") + (cap.robustness || "neuvedena"));
    });
    return parts.length ? parts.join("; ") : "Neuvedena";
  }
  function asJson(value) {
    try { return JSON.stringify(value, null, 2); }
    catch (_) { return String(value); }
  }
  function makeReportPages() {
    var pages = [{ title: "Souhrn", items: [], summary: true }];
    var emeGenericAdded = false;
    var sections = [
      { title: "Prostředí a HTTPS", test: function (item) { return item.group.indexOf("Prohl") >= 0 || item.group.indexOf("prost") >= 0; } },
      { title: "MSE a HTML5 video", test: function (item) { return item.group.indexOf("MSE") >= 0; } },
      { title: "HLS", test: function (item) { return item.group.indexOf("HLS") >= 0; } },
      { title: "Widevine EME", test: function (item) {
        if (!(item.group.indexOf("EME / DRM") >= 0)) return false;
        if (item.data && item.data.keySystem) return item.data.keySystem === "com.widevine.alpha";
        if (!emeGenericAdded) { emeGenericAdded = true; return true; }
        return false;
      } },
      { title: "PlayReady EME", test: function (item) { return item.group.indexOf("EME / DRM") >= 0 && !!(item.data && item.data.keySystem && item.data.keySystem.indexOf("com.microsoft.playready") === 0); } },
      { title: "MediaCapabilities", test: function (item) { return item.group.indexOf("MediaCapabilities") >= 0; } }
    ];
    sections.forEach(function (section) {
      var matched = results.filter(section.test);
      if (!matched.length) {
        pages.push({ title: section.title, items: [], empty: true });
        return;
      }
      for (var start = 0; start < matched.length; start += 6) {
        pages.push({ title: section.title, items: matched.slice(start, start + 6) });
      }
    });
    var assigned = [];
    pages.forEach(function (page) { (page.items || []).forEach(function (item) { assigned.push(item); }); });
    var leftovers = results.filter(function (item) { return assigned.indexOf(item) < 0; });
    for (var extra = 0; extra < leftovers.length; extra += 6) {
      pages.push({ title: "Ostatní výsledky", items: leftovers.slice(extra, extra + 6) });
    }
    return pages;
  }
  function renderReportItem(item) {
    var data = item.data || {};
    var card = document.createElement("article");
    card.className = "report-item " + (item.status || "warn");
    var heading = document.createElement("h3"); heading.textContent = item.name; card.appendChild(heading);
    var status = document.createElement("p"); status.className = "report-status"; status.textContent = reportStatusLabel(item); card.appendChild(status);
    var fields = document.createElement("dl"); fields.className = "report-fields";
    function field(label, value, preformatted) {
      var dt = document.createElement("dt"); dt.textContent = label; fields.appendChild(dt);
      var dd = document.createElement("dd");
      if (preformatted) { var pre = document.createElement("pre"); pre.textContent = value; dd.appendChild(pre); }
      else dd.textContent = value;
      fields.appendChild(dd);
    }
    var requested = data.requestedConfiguration || data.configuration || (data.mime ? { mime: data.mime } : null);
    field("Key system", data.keySystem || "—", false);
    field("Režim", data.mode || "—", false);
    field("Požadovaná robustness", reportRobustness(data.requestedConfiguration), false);
    field("Požadovaná konfigurace", requested ? asJson(requested) : "—", !!requested);
    field("Přijatá konfigurace", data.acceptedConfiguration ? asJson(data.acceptedConfiguration) : "—", !!data.acceptedConfiguration);
    field("Přesná chyba", data.error ? (data.error.name ? data.error.name + (data.error.message ? ": " + data.error.message : "") : asJson(data.error)) : "—", !!data.error);
    if (item.detail) field("Poznámka", item.detail, false);
    card.appendChild(fields);
    return card;
  }
  function renderReport() {
    if (!reportPages.length) reportPages = makeReportPages();
    reportPageIndex = Math.max(0, Math.min(reportPageIndex, reportPages.length - 1));
    var page = reportPages[reportPageIndex];
    document.getElementById("report-title").textContent = page.title;
    document.getElementById("report-position").textContent = "Stránka " + (reportPageIndex + 1) + " / " + reportPages.length + " · " + results.length + " výsledků celkem";
    var counts = { accepted: 0, ok: 0, warn: 0, na: 0, bad: 0 };
    results.forEach(function (item) {
      if (item.data && item.data.classification === "configuration-accepted") counts.accepted += 1;
      else if (item.status === "ok") counts.ok += 1;
      if (item.status === "warn") counts.warn += 1;
      if (item.status === "na") counts.na += 1;
      if (item.status === "bad") counts.bad += 1;
    });
    document.getElementById("report-counts").textContent = "";
    [
      ["EME konfigurace přijaty", counts.accepted],
      ["API hlásí podporu", counts.ok],
      ["Varování", counts.warn],
      ["Nedostupné / netestováno", counts.na],
      ["API hlásí nepodporu", counts.bad]
    ].forEach(function (entry) {
      var chip = document.createElement("strong"); chip.textContent = entry[0] + ": " + entry[1];
      document.getElementById("report-counts").appendChild(chip);
    });
    var content = document.getElementById("report-content"); content.textContent = "";
    if (page.summary) {
      var summary = document.createElement("p"); summary.className = "report-empty";
      summary.textContent = "Report obsahuje " + results.length + " výsledků. Každá další stránka zobrazuje nejvýše 6 výsledků. Hodnoty pocházejí z dokončené Etapy A; diagnostika se při procházení reportu neopakuje.";
      content.appendChild(summary);
    } else if (page.empty) {
      var empty = document.createElement("p"); empty.className = "report-empty";
      empty.textContent = "Pro tuto oblast nejsou v aktuálním běhu žádné samostatné výsledky.";
      content.appendChild(empty);
    } else {
      var list = document.createElement("div"); list.className = "report-list";
      page.items.forEach(function (item) { list.appendChild(renderReportItem(item)); });
      content.appendChild(list);
    }
    document.getElementById("report-prev").disabled = reportPageIndex === 0;
    document.getElementById("report-next").disabled = reportPageIndex === reportPages.length - 1;
  }
  function showReport() {
    if (!results.length || !runFinishedAt) return;
    reportPages = makeReportPages();
    reportPageIndex = 0;
    document.getElementById("results").hidden = true;
    document.getElementById("full-log").hidden = true;
    document.getElementById("report-mode").hidden = false;
    document.getElementById("show-report").textContent = "Zpět k výsledkům";
    renderReport();
    document.getElementById("report-prev").focus();
  }
  function hideReport() {
    document.getElementById("report-mode").hidden = true;
    document.getElementById("results").hidden = false;
    document.getElementById("show-report").textContent = "Zobrazit report";
    document.getElementById("run-all").focus();
  }
  function exportObject() {
    return {
      app: { name: "VIDAA DRM & Player Lab", version: APP_VERSION },
      schema: "vidaa-player-lab-stage-a/2",
      testedAt: { started: runStartedAt, finished: runFinishedAt },
      environment: environment(),
      results: results
    };
  }
  function plannedTestCount(env) {
    var envCount = Object.keys(env).length;
    var mediaCount = 1 + (mediaTypes.length * 2) + hlsTypes.length;
    var emeCount = env.requestMediaKeySystemAccess && env.isSecureContext === true ? buildEmeCases().length : 1;
    var capabilitiesCount = env.mediaCapabilitiesDecodingInfo ? 12 : 1;
    return envCount + mediaCount + emeCount + capabilitiesCount;
  }
  async function runAll() {
    results = [];
    reportPages = [];
    reportPageIndex = 0;
    document.getElementById("report-mode").hidden = true;
    document.getElementById("results").hidden = false;
    document.getElementById("show-report").hidden = true;
    document.getElementById("show-report").disabled = true;
    runStartedAt = now();
    runFinishedAt = null;
    var button = document.getElementById("run-all");
    button.disabled = true;
    var env = null;
    progressTotal = 1;
    updateProgress();
    try {
      env = environment();
      progressTotal = plannedTestCount(env);
      updateProgress();
      runEnvironment(env);
      runMseAndCodecs();
      render();
      await runEmE(env);
      render();
      await runMediaCapabilities();
    } catch (error) {
      addResult("Diagnostika", "Neočekávaná chyba běhu", "warn", "Běh skončil neočekávanou chybou; zachován je přesný popis.", { error: errorInfo(error) });
    } finally {
      runFinishedAt = now();
      button.disabled = false;
      var progress = document.getElementById("run-progress");
      progress.value = progressTotal;
      progress.hidden = true;
      render();
      document.getElementById("show-report").hidden = results.length === 0;
      document.getElementById("show-report").disabled = results.length === 0;
      document.getElementById("run-status").textContent = "Etapa A dokončena: " + results.length + " výsledků. Přehrávání nebylo spuštěno.";
    }
  }
  document.getElementById("run-all").addEventListener("click", runAll);
  document.getElementById("export-json").addEventListener("click", function () {
    var blob = new Blob([JSON.stringify(exportObject(), null, 2)], { type: "application/json" });
    var url = URL.createObjectURL(blob);
    var link = document.createElement("a"); link.href = url; link.download = "vidaa-player-lab-results.json";
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  });
  document.getElementById("toggle-log").addEventListener("click", function () {
    var panel = document.getElementById("full-log");
    var shown = panel.hidden;
    panel.hidden = !shown;
    this.setAttribute("aria-expanded", String(shown));
    this.textContent = shown ? "Skrýt kompletní protokol" : "Zobrazit kompletní protokol";
  });
  document.getElementById("show-report").addEventListener("click", function () {
    if (document.getElementById("report-mode").hidden) showReport();
    else hideReport();
  });
  document.getElementById("hide-report").addEventListener("click", hideReport);
  document.getElementById("report-prev").addEventListener("click", function () {
    if (reportPageIndex > 0) { reportPageIndex -= 1; renderReport(); }
  });
  document.getElementById("report-next").addEventListener("click", function () {
    if (reportPageIndex < reportPages.length - 1) { reportPageIndex += 1; renderReport(); }
  });
  render();
}());
