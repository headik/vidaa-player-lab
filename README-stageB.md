# Etapa B · přehrávání Widevine (návrh 0.4.0)

Etapa B je samostatný modul `stage-b.js`. Nenačítá Shaka ani média automaticky; práce začne až po kliknutí na tlačítko **Spustit přehrávací testy · Etapa B**.

## Postup

1. Aplikace načte připnutý Shaka Player 4.16.61 přes HTTPS a připraví nechráněný DASH manifest `angel-one/dash.mpd`.
2. Stiskni **Přehrát** na stránce nebo použij ovladač. Report ověří skutečný postup obrazu přes `currentTime`, `videoWidth` a `videoHeight`.
3. Teprve potom se zpřístupní **Spustit Widevine test**. Tento samostatný klik načte `sintel-widevine/dash.mpd` a nastaví standardní licenční endpoint `https://cwip-shaka-proxy.appspot.com/no_auth`.
4. Po načtení DRM manifestu zůstává tlačítko **Přehrát** zakázané. Povolí se až po události `drmsessionupdate`, která potvrzuje, že Shaka/CDM přijalo odpověď licence.
5. Test lze kdykoli zastavit tlačítkem **Test zastavit**. Při dalším spuštění se starý přehrávač zruší a posluchače HTML video elementu se znovu nepřidávají.

## Stavy licence a chyby

UI zobrazuje zvlášť předání license challenge do Shaka NetworkingEngine, HTTP odpověď endpointu a přijetí licence Widevine CDM. Dokud NetworkingEngine nedostane skutečný LICENSE požadavek, challenge zůstává ve stavu „zatím nezačal“. Pokud požadavek skončí bez potvrzené odpovědi, report to výslovně označí jako nepotvrzenou HTTP odpověď a uvede přesnou chybu Shaka. HTTP chybu rozlišuje, je-li k dispozici její status.

Fatální chyba uloží fázi selhání a zablokuje pozdější přepis chybového stavu událostmi přehrávače. Zastavení během načítání zneplatní staré události, počká na dokončení připojování přehrávače a následně ho zničí.

Challenge ani obsah licenční odpovědi se neukládají ani nevypisují; zaznamená se pouze jejich délka. Neprobíhá upload diagnostických výsledků. Pro manifest, segmenty a licenci je nastaven jeden pokus s 20sekundovým timeoutem.

## MSE a skutečné přehrání

`MediaSource.isTypeSupported('video/mp4; codecs="avc1.4D401F"')` je pouze předběžná MIME/codec kontrola. Výsledek se zobrazuje jako varovná/předběžná informace, neblokuje test a nepotvrzuje podporu konkrétního streamu. Skutečné připojení MSE se reportuje zvlášť při načtení manifestu.

## Ověření a omezení

Oficiální Shaka dokumentace uvádí veřejný Sintel Widevine manifest s `no_auth` endpointem jako testovací dvojici. Živá dostupnost endpointů nebyla ověřena z pracovního prostředí; aplikace ji zjistí až při ručním spuštění na TV. Shaka označuje podporu Widevine na Hisense jako neotestovanou. `Player.isBrowserSupported()` tedy není zárukou DRM kompatibility tohoto modelu.

Používají se veřejné testovací zdroje, žádný Vodafone endpoint ani účet. Aplikace neobchází DRM, nezískává ani neukládá klíče a nemění systém televizoru. Cloudflare Pages nejsou nasazeny a změny nejsou commitnuty do `main`.
