# VIDAA DRM & Player Lab

Statická diagnostická aplikace. Etapa A zůstává beze změny. Etapa B je samostatný modul `stage-b.js`; spustí se až kliknutím na tlačítko přehrávacích testů. Diagnostické opravy Stage B jsou ve větvi `stage-b-v0.4.3`.

## Etapa A · diagnostika

- Zaznamenává prostředí browseru včetně `isSecureContext` a původu URL bez cesty, query a fragmentu.
- MSE a HTML5 video vyhodnocuje odděleně: `MediaSource.isTypeSupported()` a `HTMLVideoElement.canPlayType()` mají samostatné výsledky.
- HLS testuje pouze jako nativní HTML5 video přes `canPlayType()`.
- fMP4 položka je MIME/codec probe pro MP4 segmenty; netestuje DASH manifest ani přehrávání.
- EME testuje `requestMediaKeySystemAccess()`; nevytváří MediaKeys ani session, nežádá licenci a nepřehrává média.
- Widevine a PlayReady konfigurace zahrnují oddělené audio-only, video-only a combined případy. Robustness požadavky jsou u audio a videa oddělené.
- Při chybějícím secure contextu EME testy přeskočí s varováním. Přijatá konfigurace nedokazuje funkční DRM ani bezpečnostní úroveň.
- Výsledky lze zobrazit v Report Mode, exportovat lokálně jako JSON nebo otevřít v kompletním protokolu.

## Etapa B · přehrávání

Etapa B nejprve načte veřejné nechráněné DASH video Shaka `angel-one`. Po ručním stisku Přehrát a ověření skutečného postupu obrazu se zpřístupní samostatné tlačítko Widevine. Teprve jeho stisk spustí Widevine manifest a standardní EME licenci.

Používá se připnutý Shaka Player `4.16.61` z HTTPS CDN a `Player.isBrowserSupported()`. Předběžná kontrola `avc1.4D401F` je označena jako MIME/codec probe a sama neblokuje přehrání ani nepotvrzuje podporu streamu. Skutečné použití MSE se vyhodnocuje samostatně při načtení.

Report rozlišuje:

- přípravu license requestu v Shaka NetworkingEngine;
- síťovou/HTTP odpověď, pokud ji Shaka zpřístupní, včetně statusu a `Content-Type`;
- výběr key systemu přes veřejnou metodu `shaka.Player.keySystem()`;
- potvrzení licence událostí `drmsessionupdate`; samotná HTTP odpověď není důkazem přijetí CDM.

Tlačítko Přehrát zůstává u DRM videa vypnuté až do potvrzení CDM. Pokud test selže, zobrazí se fáze a přesná chyba. Fatální chyba se nepřepíše pozdějšími událostmi. Požadavky mají jeden pokus a timeout 20 sekund; aplikace je automaticky neopakuje.

Challenge, odpověď licence, session ID, initData, cookies ani autorizační hlavičky se neukládají ani nevypisují; zaznamenávají se pouze délky payloadů a bezpečná metadata. Žádné diagnostické výsledky se neodesílají. Používají se pouze veřejné testovací zdroje Shaka; nejsou použity Vodafone endpointy ani účty.

Lokální mock testy Stage B spustíš příkazem `node --test tests/stage-b.test.js`. Testy nevytvářejí síťový provoz ani skutečné DRM session.

## Spuštění a omezení

Otevřít `index.html` na HTTPS hostingu. Shaka knihovna se načte až po kliknutí na Etapu B. Testy vyžadují internetové připojení televizoru; domácí server není potřeba. Podpora DRM na konkrétním modelu Hisense není zaručena a musí se ověřit přímo na zařízení.

Tato složka a odpovídající ZIP jsou pouze návrh. Cloudflare Pages nebyly aktualizovány a commit do `main` nebyl proveden.
