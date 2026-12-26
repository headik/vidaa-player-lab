# Etapa B · diagnostika Widevine (0.4.3)

Etapa B je samostatný modul `stage-b.js`. Nenačítá Shaka ani média automaticky; práce začne až po kliknutí na tlačítko **Spustit přehrávací testy · Etapa B**.

## Postup

1. Aplikace načte připnutý Shaka Player 4.16.61 přes HTTPS a připraví nechráněný DASH manifest `angel-one/dash.mpd`.
2. Stiskni **Přehrát** na stránce nebo použij ovladač. Report ověří skutečný postup obrazu přes `currentTime`, `videoWidth` a `videoHeight`.
3. Teprve potom se zpřístupní **Spustit Widevine test**. Tento samostatný klik načte `sintel-widevine/dash.mpd` a nastaví standardní licenční endpoint `https://cwip-shaka-proxy.appspot.com/no_auth`.
4. Po načtení DRM manifestu zůstává tlačítko **Přehrát** zakázané. Povolí se až po události `drmsessionupdate`, která potvrzuje, že Shaka/CDM přijalo odpověď licence.
5. Test lze kdykoli zastavit tlačítkem **Test zastavit**. Při dalším spuštění se starý přehrávač zruší a posluchače HTML video elementu se znovu nepřidávají.

## Stavy licence a chyby

UI odděluje přípravu requestu v Shaka filteru, dostupné HTTP události a přijetí licence CDM. Vyvolání request filteru samo o sobě nedokazuje, že požadavek opustil browser. Odpověď v události `downloadheadersreceived` potvrzuje, že odpovědní hlavičky dorazily; `downloadcompleted` a response filter poskytují bezpečnější stav kompletní odpovědi. HTTP status a `Content-Type` se zobrazí jen pokud je Shaka zpřístupní; query parametry URL se odstraňují.

Download události se filtrují podle `event.requestType`, jak Shaka událost dokumentuje. Samotný `event.request` je objekt požadavku a nemá být považován za nositele typu události. Diagnostické request/response filtry mají ochranný `try/catch`, aby chyba zobrazování metadat nezrušila licenční přenos.

Vybraný EME key system se čte pouze přes veřejnou metodu `shaka.Player.keySystem()`. Pokud není dostupná nebo vrátí prázdný řetězec, UI ji označí jako neprůkaznou; nepoužívá interní `getKeySystem()` ani z nedostupného getteru nevyvozuje chybu Widevine. CDM je označeno jako úspěšné pouze po `drmsessionupdate`. Stav HTTP odpovědi sám o sobě přijetí licence nepotvrzuje; za odmítnutí CDM se označí jen skutečná chyba Shaka 6008 `LICENSE_RESPONSE_REJECTED`.

Síťová chyba bez statusu se označí jako neprůhledná; aplikace netvrdí, že jde o CORS, DNS nebo TLS, pokud to browser/Shaka spolehlivě neposkytne. Chyba Shaka 6007 s vnořeným 1006 se označí jako chyba request filteru, ale nelze určit, který filter ji vyhodil. Pro Shaka 1002/1003 se zachová bezpečně dostupná příčina nebo timeout. HTTP odpověď a CDM přijetí jsou samostatné stavy.

Fatální chyba uloží fázi selhání a zablokuje pozdější přepis chybového stavu; následně pozastaví video a zničí Shaka přehrávač. Stop během načítání zneplatní staré události a uklidí přehrávač. Challenge, session ID, initData, odpověď licence, cookies a autorizační hlavičky se neukládají ani nevypisují. Zaznamená se pouze délka payloadu a bezpečný allowlist metadat. Žádné diagnostické výsledky se neodesílají.

Timeout pro síťové požadavky je 20 sekund a Shaka má jeden pokus. V implementaci není zvláštní watchdog na 12 sekund; samotná uživatelem pozorovaná délka kolem 12 sekund proto neurčuje příčinu.

## MSE a skutečné přehrání

`MediaSource.isTypeSupported('video/mp4; codecs="avc1.4D401F"')` je pouze předběžná MIME/codec kontrola. Výsledek se zobrazuje jako varovná/předběžná informace, neblokuje test a nepotvrzuje podporu konkrétního streamu. Skutečné připojení MSE se reportuje zvlášť při načtení manifestu.

## Ověření a omezení

Oficiální Shaka dokumentace uvádí veřejný Sintel Widevine manifest s `no_auth` endpointem jako testovací dvojici. Živá dostupnost endpointů nebyla ověřena z pracovního prostředí; aplikace ji zjistí až při ručním spuštění na TV. Shaka označuje podporu Widevine na Hisense jako neotestovanou. `Player.isBrowserSupported()` tedy není zárukou DRM kompatibility tohoto modelu.

Používají se veřejné testovací zdroje, žádný Vodafone endpoint ani účet. Aplikace neobchází DRM, nezískává ani neukládá klíče a nemění systém televizoru. Cloudflare Pages nejsou nasazeny a změny nejsou commitnuty do `main`.

Lokální simulace (bez sítě a bez skutečného DRM) spustíš příkazem `node --test tests/stage-b.test.js`. Pokrývá HTTP 200/403/500, síťovou chybu, timeout, odmítnutí CDM, chybějící veřejnou metodu pro key system, diagnostickou TypeError po HTTP odpovědi, chybu před license requestem / při výběru systému, chybu 6007/1006, Stop během požadavku a opožděné události starého běhu.
